"""Unit tests for Stratus Weather pure-Python CSV-only modules."""

import math
import unittest

from app import PUBLIC_DIR, resolve_confined_file
from weather_math import (
    aggregate_owm_forecast_to_daily,
    calculate_dew_point_c,
    celsius_to_fahrenheit,
    fahrenheit_to_celsius,
    format_pressure,
    format_temp,
    format_visibility,
    format_wind_speed,
    get_uv_category,
    predict_realtime_weather_at,
    render_dataset_svg_chart,
    render_seven_day_svg_chart,
    train_and_evaluate_ridge_forecaster,
    train_realtime_csv_models,
    wind_degrees_to_compass,
)
from weather_service import build_csv_dashboard_payload, load_kaggle_weather_dataset


class TestWeatherCSV(unittest.TestCase):
    def test_temperature_conversions(self) -> None:
        self.assertEqual(celsius_to_fahrenheit(0), 32.0)
        self.assertEqual(celsius_to_fahrenheit(100), 212.0)
        self.assertEqual(round(fahrenheit_to_celsius(68)), 20)
        self.assertEqual(format_temp(20, "C"), "20°C")
        self.assertEqual(format_temp(20, "F"), "68°F")
        self.assertEqual(format_temp(20, "F", include_unit=False), "68°")

    def test_metrics_and_units(self) -> None:
        self.assertEqual(format_wind_speed(10, "C"), ("36", "km/h"))
        self.assertEqual(format_wind_speed(10, "F"), ("22", "mph"))
        self.assertEqual(wind_degrees_to_compass(0), "N")
        self.assertEqual(wind_degrees_to_compass(225), "SW")
        self.assertEqual(format_pressure(1013.25, "C"), ("1013", "hPa"))
        self.assertEqual(format_pressure(1013.25, "F"), ("29.92", "inHg"))
        self.assertEqual(format_visibility(10000, "C"), ("10", "km"))
        self.assertEqual(format_visibility(16093.44, "F"), ("10", "mi"))
        dp = calculate_dew_point_c(20, 50)
        self.assertTrue(9.0 < dp < 10.0)
        self.assertEqual(get_uv_category(1.5)["label"], "Low")
        self.assertEqual(get_uv_category(6.5)["label"], "High")
        self.assertEqual(get_uv_category(11.5)["label"], "Extreme")

    def test_daily_aggregation_cross_platform(self) -> None:
        base_unix = 1795672800
        slots = [
            {
                "dt": base_unix + i * 3 * 3600,
                "main": {
                    "temp": 14 + math.sin(i / 4) * 5,
                    "temp_min": 11,
                    "temp_max": 19,
                    "humidity": 64,
                    "pressure": 1015,
                },
                "wind": {"speed": 5.5},
                "pop": 0.4,
                "rain": {"3h": 1.2},
                "weather": [{"id": 500, "description": "light rain"}],
            }
            for i in range(40)
        ]
        daily = aggregate_owm_forecast_to_daily(slots, 0)
        self.assertEqual(len(daily), 7)
        self.assertEqual(daily[0]["dayName"], "Today")
        self.assertGreaterEqual(daily[0]["tempMaxC"], daily[0]["tempMinC"])

    def test_csv_dataset_dashboard_and_ml_forecaster(self) -> None:
        ds = load_kaggle_weather_dataset()
        self.assertTrue(ds["available"])
        self.assertEqual(ds["totalRows"], 1000)
        self.assertEqual(ds["validRows"], 999)
        self.assertEqual(ds["skippedCount"], 1)
        self.assertEqual(ds["skippedRows"][0]["time"], "27/07/23 15:31")
        self.assertEqual(len(ds["dates"]), 9)

        payload = build_csv_dashboard_payload()
        self.assertTrue(payload["available"])
        self.assertEqual(payload["activeDate"], "2023-07-27")
        self.assertEqual(payload["overview"]["time"], "27/07/23 17:21")
        self.assertEqual(len(payload["daily"]), 9)

        ml = train_and_evaluate_ridge_forecaster(ds["records"])
        self.assertTrue(ml["available"])
        self.assertEqual(ml["trainCount"] + ml["testCount"], 955)
        self.assertLess(ml["ridgeMaeC"], ml["persistenceMaeC"])
        self.assertGreater(ml["improvementPct"], 30.0)

        rt = train_realtime_csv_models(ds["records"])
        self.assertTrue(rt["available"])
        self.assertEqual(rt["trainedRows"], 999)
        self.assertEqual(rt["validPressureRows"], 400)
        from datetime import datetime
        pred_day = predict_realtime_weather_at(rt, datetime(2026, 12, 11, 14, 0))
        pred_night = predict_realtime_weather_at(rt, datetime(2026, 12, 11, 2, 0))
        self.assertGreater(pred_day["tem"], pred_night["tem"])
        self.assertGreater(pred_day["tsr"], pred_night["tsr"])
        self.assertGreaterEqual(pred_day["pressure"], 950.0)
        self.assertTrue(payload["live"])
        self.assertEqual(len(payload["live"]["hourly"]), 24)
        self.assertEqual(len(payload["live"]["daily"]), 7)

        svg_daily = render_seven_day_svg_chart(payload["daily"], unit="F", location_name="Test <script>")
        self.assertIn("<svg", svg_daily)
        self.assertIn("°F", svg_daily)
        self.assertNotIn("<script>", svg_daily)

        svg_ds = render_dataset_svg_chart(ds["records"][:20], unit="C", title="Test <script>")
        self.assertIn('data-testid="dataset-svg-chart"', svg_ds)
        self.assertNotIn("<script>", svg_ds)
        self.assertIsNone(resolve_confined_file(PUBLIC_DIR, "../app.py"))

    def test_http_server_csv_only_and_no_api_endpoints(self) -> None:
        import http.client
        import threading
        from app import ReusableThreadingHTTPServer, StratusRequestHandler

        srv = ReusableThreadingHTTPServer(("127.0.0.1", 0), StratusRequestHandler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/")
            res = conn.getresponse()
            home_html = res.read().decode("utf-8")
            self.assertEqual(res.status, 200)
            self.assertIn('id="sensor-dataset"', home_html)
            self.assertIn('id="ml-forecast"', home_html)
            self.assertIn("Experimental CSV Model Estimate", home_html)
            self.assertIn("Weather-selected-columns.csv", home_html)
            self.assertNotIn("Forecast &amp; CSV Views", home_html)

            # Confirm all legacy /api/* endpoints are removed
            for endpoint in ("/api/health", "/api/weather", "/api/dataset", "/api/geocode", "/api/tiles/temp_new/1/1/1"):
                conn.request("GET", endpoint)
                api_res = conn.getresponse()
                api_res.read()
                self.assertEqual(api_res.status, 404, msg=f"{endpoint} should be 404")

            conn.request("GET", "/dev-sw.js")
            res = conn.getresponse()
            body = res.read().decode("utf-8")
            self.assertEqual(res.status, 200)
            self.assertIn("unregister", body)
            conn.close()
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()

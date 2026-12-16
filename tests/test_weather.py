"""Comprehensive test suite for the STRATUS Offline Meteorological Intelligence System."""

from __future__ import annotations

import http.client
import json
import math
import os
import tempfile
import threading
import unittest
from datetime import datetime, timezone

from app import PUBLIC_DIR, ReusableThreadingHTTPServer, StratusRequestHandler, resolve_confined_file
from stratus.alerts import generate_scientific_advisories
from stratus.geospatial import haversine_km, match_nearest_city, resolve_location, search_locations, select_stations_for_location
from stratus.ml_engine import generate_location_forecast, train_and_evaluate_station_suite
from stratus.physics import (
    calculate_apparent_temperature_c,
    calculate_dew_point_c,
    calculate_heat_index_c,
    calculate_wind_chill_c,
    classify_weather_condition,
    validate_atmospheric_state,
)
from stratus.spatial import evaluate_held_out_stations
from stratus.timezone_engine import classify_season, compute_solar_position, compute_sunrise_sunset, resolve_local_time_info
from stratus.warehouse import ingest_dataset_file
from weather_math import (
    celsius_to_fahrenheit,
    fahrenheit_to_celsius,
    format_pressure,
    format_temp,
    format_visibility,
    format_wind_speed,
    render_dataset_svg_chart,
    render_seven_day_svg_chart,
    wind_degrees_to_compass,
)
from weather_service import build_stratus_state


def _make_seasonal_station_csv(path: str, *, lat: float, lon: float, winter_base: float, summer_base: float) -> None:
    """Creates a synthetic deterministic test fixture (strictly inside unit tests) with 2 seasons."""
    lines = ["time,station_id,station_name,lat,lon,elevation,timezone,tem,hum,pressure,wind_speed,wind_direction_angle,tsr"]
    from datetime import timedelta

    # 5 days in December + 5 days in May (hourly = 240 rows)
    for start_dt, base_t in (
        (datetime(2026, 12, 10, 0, 0, tzinfo=timezone.utc), winter_base),
        (datetime(2026, 5, 10, 0, 0, tzinfo=timezone.utc), summer_base),
    ):
        for h in range(120):
            dt = start_dt + timedelta(hours=h)
            hr = dt.hour
            diurnal = -4.5 * math.cos(2 * math.pi * (hr - 2) / 24.0)
            tem = round(base_t + diurnal, 2)
            hum = round(max(25.0, min(95.0, 68.0 - diurnal * 2.5)), 1)
            sol = compute_solar_position(lat, lon, dt)
            tsr = round(sol["clearSkyMaxWm2"] * 0.75, 1) if not sol["isNight"] else 0.0
            lines.append(
                f"{dt.isoformat()},PAT-TEST,Patiala Test,{lat},{lon},251,Asia/Kolkata,{tem},{hum},1014.2,2.1,290.0,{tsr}"
            )
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))


class TestStratusOverhaul(unittest.TestCase):
    def test_temperature_and_unit_conversions(self) -> None:
        self.assertEqual(celsius_to_fahrenheit(0), 32.0)
        self.assertEqual(celsius_to_fahrenheit(100), 212.0)
        self.assertAlmostEqual(fahrenheit_to_celsius(68), 20.0, places=5)
        self.assertEqual(format_temp(20, "C"), "20°C")
        self.assertEqual(format_temp(20, "F"), "68°F")
        self.assertEqual(format_temp(None, "C"), "—")
        self.assertEqual(format_wind_speed(10, "C"), ("36", "km/h"))
        self.assertEqual(format_wind_speed(10, "F"), ("22", "mph"))
        self.assertEqual(wind_degrees_to_compass(0), "N")
        self.assertEqual(wind_degrees_to_compass(225), "SW")
        self.assertEqual(format_pressure(1013.25, "C"), ("1013", "hPa"))
        self.assertEqual(format_pressure(1013.25, "F"), ("29.92", "inHg"))
        self.assertEqual(format_visibility(10000, "C"), ("10", "km"))
        self.assertEqual(format_visibility(16093.44, "F"), ("10", "mi"))

    def test_rajpura_offline_location_and_indian_timezone(self) -> None:
        loc = resolve_location("Rajpura")
        self.assertTrue(loc["found"])
        self.assertEqual(loc["name"], "Rajpura")
        self.assertEqual(loc["district"], "Patiala")
        self.assertEqual(loc["state"], "Punjab")
        self.assertEqual(loc["country"], "IN")
        self.assertAlmostEqual(loc["lat"], 30.4833, places=3)
        self.assertAlmostEqual(loc["lon"], 76.5940, places=3)
        self.assertEqual(loc["elevationM"], 269)
        self.assertEqual(loc["timezone"], "Asia/Kolkata")

        # 2026-12-15 17:34:32 UTC == 2026-12-15 23:04:32 IST (UTC+05:30)
        utc_instant = datetime(2026, 12, 15, 17, 34, 32, tzinfo=timezone.utc)
        tz_info = resolve_local_time_info(loc["timezone"], utc_instant)
        self.assertEqual(tz_info["timezone"], "Asia/Kolkata")
        self.assertEqual(tz_info["utcOffsetLabel"], "UTC+05:30")
        self.assertFalse(tz_info["isDst"])
        self.assertEqual(tz_info["localDateIso"], "2026-12-15")
        self.assertTrue(tz_info["localTime24"].startswith("23:04:32"))

        # Haversine distance Rajpura -> Patiala (~25 km)
        patiala = resolve_location("Patiala")
        dist = haversine_km(loc["lat"], loc["lon"], patiala["lat"], patiala["lon"])
        self.assertTrue(15.0 < dist < 35.0)

        # Nearest city GPS match near Rajpura
        gps = match_nearest_city(30.48, 76.60)
        self.assertEqual(gps["name"], "Rajpura")
        self.assertTrue(len(search_locations("Raj")) >= 1)

    def test_nighttime_solar_radiation_and_physics_validation(self) -> None:
        # Dec 15 2026 23:04 IST in Rajpura -> deep nighttime
        utc_night = datetime(2026, 12, 15, 17, 34, 32, tzinfo=timezone.utc)
        sol_night = compute_solar_position(30.4833, 76.5940, utc_night)
        self.assertTrue(sol_night["isNight"])
        self.assertLess(sol_night["solarElevationDeg"], -50.0)
        self.assertEqual(sol_night["clearSkyMaxWm2"], 0.0)

        sun = compute_sunrise_sunset(30.4833, 76.5940, "Asia/Kolkata", utc_night)
        self.assertEqual(sun["polarState"], "normal")
        self.assertIsNotNone(sun["sunriseLocal"])
        self.assertIsNotNone(sun["sunsetLocal"])
        season = classify_season(30.4833, datetime(2026, 12, 15, 23, 4))
        self.assertEqual(season["meteorologicalSeason"], "Winter")

        # Validate that 436.4 W/m2 at night is caught as a physics error
        v_bad = validate_atmospheric_state({"tem": 31.0, "hum": 85.9, "tsr": 436.4}, solar_elevation_deg=sol_night["solarElevationDeg"])
        self.assertFalse(v_bad["valid"])
        self.assertTrue(any(f["code"] == "NIGHTTIME_SOLAR_INCONSISTENCY" for f in v_bad["flags"]))

        # Bounds checks: RH > 100, negative precip, negative wind, Tmax < Tmin, Td > T
        v_bounds = validate_atmospheric_state({
            "tem": 10.0, "hum": 105.0, "wind_speed": -2.0, "precip_mm": -1.0,
            "dew_point": 15.0, "temp_min": 20.0, "temp_max": 12.0, "pressure": 600.0,
        })
        self.assertFalse(v_bounds["valid"])
        codes = {f["code"] for f in v_bounds["flags"]}
        self.assertIn("HUMIDITY_OUT_OF_BOUNDS", codes)
        self.assertIn("NEGATIVE_WIND", codes)
        self.assertIn("NEGATIVE_PRECIPITATION", codes)
        self.assertIn("DEWPOINT_EXCEEDS_TEMP", codes)
        self.assertIn("TMAX_LESS_THAN_TMIN", codes)
        self.assertIn("PRESSURE_ANOMALY", codes)

        # Applicability limits for Heat Index & Wind Chill
        self.assertFalse(calculate_heat_index_c(15.0, 80.0)["applicable"])
        self.assertTrue(calculate_heat_index_c(34.0, 70.0)["applicable"])
        self.assertFalse(calculate_wind_chill_c(20.0, 5.0)["applicable"])
        self.assertTrue(calculate_wind_chill_c(2.0, 5.0)["applicable"])
        self.assertIsInstance(calculate_apparent_temperature_c(12.0, 65.0, 2.0), float)
        self.assertLessEqual(calculate_dew_point_c(12.0, 100.0), 12.0)

        # Nighttime classification must not return High Solar
        night_cls = classify_weather_condition(solar_elevation_deg=sol_night["solarElevationDeg"], tsr_wm2=0.0, humidity_pct=70.0, temp_c=9.0)
        self.assertNotIn("Solar", night_cls["label"])

    def test_unsupported_location_and_rajpura_incident_fix(self) -> None:
        # With only Weather-selected-columns.csv (unlocated May/July 2023), Rajpura Dec 15 23:04 IST MUST be Insufficient Coverage
        utc_incident = datetime(2026, 12, 15, 17, 34, 32, tzinfo=timezone.utc)
        state = build_stratus_state(location_query="Rajpura", now_utc=utc_incident)
        self.assertTrue(state["available"])
        fc = state["forecast"]
        self.assertIsNotNone(fc)
        self.assertFalse(fc["supported"])
        self.assertEqual(fc["status"], "insufficient_coverage")
        self.assertEqual(fc["time"]["timezone"], "Asia/Kolkata")
        self.assertEqual(fc["time"]["utcOffsetLabel"], "UTC+05:30")
        self.assertTrue(fc["astronomy"]["isNight"])
        self.assertEqual(fc["astronomy"]["clearSkyMaxWm2"], 0.0)

        # Alerts must NOT fire a High Heat Advisory for Rajpura
        events = [a["event"] for a in state["alerts"]]
        self.assertTrue(any("Disabled" in e for e in events))
        self.assertFalse(any("High Heat" in e for e in events))

        # Unknown city is never hashed into fake coordinates/timezones
        unk = build_stratus_state(location_query="ZzzNonExistentTown123", now_utc=utc_incident)
        self.assertFalse(unk["location"]["found"])
        self.assertFalse(unk["forecast"]["supported"])

    def test_dataset_quality_and_multi_model_evaluation(self) -> None:
        state = build_stratus_state()
        q = state["quality"]
        self.assertEqual(q["totalRawRows"], 1000)
        self.assertEqual(q["validRows"], 999)
        self.assertEqual(q["emptyCoreRows"], 1)
        self.assertEqual(q["anomalies"]["pressureFloorCount"], 599)
        self.assertFalse(q["geographicCoverage"]["hasCoordinates"])
        self.assertFalse(q["seasonalCoverage"]["winterCovered"])
        self.assertEqual(q["seasonalCoverage"]["monthsCovered"], [5, 7])
        self.assertLess(q["qualityScore"], 70.0)

        ml = state["mlReport"]
        self.assertTrue(ml["available"])
        tem_1h = ml["evaluations"]["tem"]["1"]
        model_names = {r["modelName"] for r in tem_1h["leaderboard"]}
        for expected in (
            "Persistence", "Climatology", "LinearRegression", "RidgeRegression",
            "RandomForest", "GradientBoosting", "HistGradientBoosting",
        ):
            self.assertIn(expected, model_names)
        # Selected model should have finite metrics and empirical 80% PI
        sel_row = next(r for r in tem_1h["leaderboard"] if r["selected"])
        self.assertGreater(sel_row["pi80HalfWidth"], 0.0)
        self.assertGreater(sel_row["pi80CoveragePct"], 40.0)

        svg_daily = render_seven_day_svg_chart(state["dates"], unit="F", location_name="<script>")
        self.assertIn("<svg", svg_daily)
        self.assertNotIn("<script>", svg_daily)
        svg_ds = render_dataset_svg_chart(state["records"][:20], unit="C", title="<script>")
        self.assertIn('data-testid="dataset-svg-chart"', svg_ds)
        self.assertNotIn("<script>", svg_ds)

    def test_winter_and_summer_prediction_and_held_out_station(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            p1 = os.path.join(tmpdir, "patiala_station.csv")
            p2 = os.path.join(tmpdir, "ambala_station.csv")
            _make_seasonal_station_csv(p1, lat=30.34, lon=76.39, winter_base=11.0, summer_base=34.0)
            _make_seasonal_station_csv(p2, lat=30.38, lon=76.78, winter_base=11.5, summer_base=34.5)

            ds1 = ingest_dataset_file(p1, write_processed=False)
            ds2 = ingest_dataset_file(p2, write_processed=False)
            self.assertTrue(ds1["quality"]["seasonalCoverage"]["winterCovered"])
            self.assertTrue(ds1["quality"]["seasonalCoverage"]["summerCovered"])
            self.assertTrue(ds1["quality"]["geographicCoverage"]["hasCoordinates"])

            suite1 = train_and_evaluate_station_suite(ds1)
            rajpura = resolve_location("Rajpura")

            # Winter night check (Dec 15 23:04 IST)
            utc_winter_night = datetime(2026, 12, 15, 17, 34, 32, tzinfo=timezone.utc)
            sel_w = select_stations_for_location(rajpura, [ds1["station"]], target_month=12)
            self.assertTrue(sel_w["supported"])
            fc_winter = generate_location_forecast(rajpura, sel_w, ds1, suite1, now_utc=utc_winter_night)
            self.assertTrue(fc_winter["supported"])
            self.assertEqual(fc_winter["currentEstimate"]["tsr"], 0.0)
            self.assertLess(fc_winter["currentEstimate"]["tempC"], 18.0)

            # Summer afternoon check (May 15 14:00 IST -> 08:30 UTC)
            utc_summer_day = datetime(2026, 5, 15, 8, 30, 0, tzinfo=timezone.utc)
            sel_s = select_stations_for_location(rajpura, [ds1["station"]], target_month=5)
            self.assertTrue(sel_s["supported"])
            fc_summer = generate_location_forecast(rajpura, sel_s, ds1, suite1, now_utc=utc_summer_day)
            self.assertTrue(fc_summer["supported"])
            self.assertGreater(fc_summer["currentEstimate"]["tempC"], fc_winter["currentEstimate"]["tempC"] + 15.0)
            self.assertGreater(fc_summer["currentEstimate"]["tsr"], 100.0)

            # Held-out station spatial validation
            held = evaluate_held_out_stations([ds1, ds2])
            self.assertTrue(held["available"])
            self.assertEqual(held["evaluatedStations"], 2)
            self.assertLess(held["spatialMaeC"], 1.5)

            # Advisories on valid station are explicitly labeled non-official
            advs = generate_scientific_advisories(fc_winter, ds1)
            for a in advs:
                self.assertFalse(a.get("isOfficialWarning", True))

    def test_invalid_json_and_duplicate_rows_handling(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            bad_csv = os.path.join(tmpdir, "noisy.csv")
            with open(bad_csv, "w", encoding="utf-8") as fh:
                fh.write(
                    "time,tem,hum,pressure,wind_speed\n"
                    "2026-01-01 00:00,280.15,60,101300,2.5\n"  # Kelvin + Pa
                    "2026-01-01 00:00,280.15,60,101300,2.5\n"  # Duplicate timestamp
                    "not-a-timestamp,10,50,1010,1.0\n"        # Invalid timestamp
                    "2026-01-01 01:00,,,,\n"                  # Empty core row
                )
            ds = ingest_dataset_file(bad_csv, write_processed=False)
            self.assertEqual(ds["validRows"], 1)
            self.assertEqual(ds["quality"]["duplicateTimestamps"], 1)
            self.assertEqual(ds["quality"]["invalidTimestampRows"], 1)
            self.assertEqual(ds["quality"]["emptyCoreRows"], 1)
            self.assertAlmostEqual(ds["records"][0]["tem"], 7.0, places=1)
            self.assertAlmostEqual(ds["records"][0]["pressure"], 1013.0, places=1)

    def test_offline_http_server_and_zero_external_apis(self) -> None:
        self.assertIsNone(resolve_confined_file(PUBLIC_DIR, "../app.py"))
        srv = ReusableThreadingHTTPServer(("127.0.0.1", 0), StratusRequestHandler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/?location=Rajpura")
            res = conn.getresponse()
            body = res.read().decode("utf-8")
            self.assertEqual(res.status, 200)
            self.assertIn("STRATUS", body)
            self.assertIn("warehouse-quality", body)
            self.assertNotIn("LIVE ML", body)

            conn.request("GET", "/local/geocode?q=Rajpura")
            g_res = conn.getresponse()
            g_data = json.loads(g_res.read().decode("utf-8"))
            self.assertEqual(g_res.status, 200)
            self.assertEqual(g_data["results"][0]["timezone"], "Asia/Kolkata")

            conn.request("GET", "/local/state?location=Rajpura")
            s_res = conn.getresponse()
            s_data = json.loads(s_res.read().decode("utf-8"))
            self.assertEqual(s_res.status, 200)
            self.assertFalse(s_data["forecast"]["supported"])
            self.assertEqual(s_data["forecast"]["time"]["utcOffsetLabel"], "UTC+05:30")

            conn.request("GET", "/data/geo/world_india_land.geojson")
            geo_res = conn.getresponse()
            geo_data = json.loads(geo_res.read().decode("utf-8"))
            self.assertEqual(geo_res.status, 200)
            self.assertEqual(geo_data["type"], "FeatureCollection")

            # Confirm all /api/* routes stay 404
            for ep in ("/api/health", "/api/weather", "/api/geocode", "/api/tiles/temp_new/1/1/1"):
                conn.request("GET", ep)
                r = conn.getresponse()
                r.read()
                self.assertEqual(r.status, 404)
            conn.close()
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()

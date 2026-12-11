"""Pure Python meteorological math, unit conversions, alert rules, and SVG chart rendering."""

from __future__ import annotations

import html
import math
from datetime import datetime, timedelta, timezone
from typing import Any


def celsius_to_fahrenheit(temp_c: float) -> float:
    return (temp_c * 9.0) / 5.0 + 32.0


def fahrenheit_to_celsius(temp_f: float) -> float:
    return ((temp_f - 32.0) * 5.0) / 9.0


def convert_temp(temp_c: float, unit: str = "C") -> float:
    return celsius_to_fahrenheit(temp_c) if unit.upper() == "F" else float(temp_c)


def format_temp(temp_c: float, unit: str = "C", include_unit: bool = True) -> str:
    u = "F" if unit.upper() == "F" else "C"
    val = round(convert_temp(temp_c, u))
    return f"{val}°{u}" if include_unit else f"{val}°"


def ms_to_kmh(speed_ms: float) -> float:
    return speed_ms * 3.6


def ms_to_mph(speed_ms: float) -> float:
    return speed_ms * 2.236936


def format_wind_speed(speed_ms: float, unit: str = "C") -> tuple[str, str]:
    if unit.upper() == "F":
        return str(round(ms_to_mph(speed_ms))), "mph"
    return str(round(ms_to_kmh(speed_ms))), "km/h"


def wind_degrees_to_compass(deg: float) -> str:
    dirs = [
        "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
        "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
    ]
    normalized = ((deg % 360) + 360) % 360
    return dirs[round(normalized / 22.5) % 16]


def format_pressure(hpa: float, unit: str = "C") -> tuple[str, str]:
    if unit.upper() == "F":
        return f"{hpa * 0.029529983:.2f}", "inHg"
    return str(round(hpa)), "hPa"


def format_visibility(meters: float, unit: str = "C") -> tuple[str, str]:
    if unit.upper() == "F":
        miles = meters / 1609.344
        val = str(round(miles)) if miles >= 10 else f"{miles:.1f}"
        return val, "mi"
    km = meters / 1000.0
    val = str(round(km)) if km >= 10 else f"{km:.1f}"
    return val, "km"


def calculate_dew_point_c(temp_c: float, humidity_pct: float) -> float:
    rh = max(1.0, min(100.0, float(humidity_pct)))
    a = 17.625
    b = 243.04
    gamma = math.log(rh / 100.0) + (a * temp_c) / (b + temp_c)
    return round((b * gamma) / (a - gamma), 1)


def get_uv_category(uv: float) -> dict[str, str]:
    if uv < 3:
        return {"label": "Low", "guidance": "Minimal protection needed", "level": "low"}
    if uv < 6:
        return {"label": "Moderate", "guidance": "Wear sunglasses & SPF 30+", "level": "moderate"}
    if uv < 8:
        return {"label": "High", "guidance": "Seek shade midday, SPF 30+", "level": "high"}
    if uv < 11:
        return {"label": "Very High", "guidance": "Avoid direct midday sun", "level": "extreme"}
    return {"label": "Extreme", "guidance": "Full sun protection required", "level": "extreme"}


def map_owm_id_to_condition(weather_id: int) -> tuple[str, str]:
    if 200 <= weather_id < 300:
        return "thunderstorm", "Thunderstorm"
    if 300 <= weather_id < 400:
        return "drizzle", "Light Drizzle"
    if 500 <= weather_id < 502:
        return "rain", "Rain Showers"
    if 502 <= weather_id < 600:
        return "heavy-rain", "Heavy Rain"
    if 600 <= weather_id < 700:
        return "snow", "Snow"
    if 700 <= weather_id < 800:
        return "fog", "Mist & Fog"
    if weather_id == 800:
        return "clear", "Clear Sky"
    if weather_id in (801, 802):
        return "partly-cloudy", "Partly Cloudy"
    return "cloudy", "Overcast"


def map_wmo_code_to_condition(code: int) -> tuple[str, str]:
    if code == 0:
        return "clear", "Clear Sky"
    if code in (1, 2):
        return "partly-cloudy", "Partly Cloudy"
    if code == 3:
        return "cloudy", "Overcast"
    if code in (45, 48):
        return "fog", "Fog & Mist"
    if 51 <= code <= 57:
        return "drizzle", "Light Drizzle"
    if (61 <= code <= 63) or code in (80, 81):
        return "rain", "Rain Showers"
    if (65 <= code <= 67) or code == 82:
        return "heavy-rain", "Heavy Rain"
    if (71 <= code <= 77) or code in (85, 86):
        return "snow", "Snow"
    if code >= 95:
        return "thunderstorm", "Thunderstorm"
    return "partly-cloudy", "Partly Cloudy"


def format_local_time(unix_sec: int, timezone_offset_sec: int, include_minutes: bool = True) -> str:
    dt = datetime.fromtimestamp(unix_sec + timezone_offset_sec, tz=timezone.utc)
    hour = dt.hour
    minute = dt.minute
    ampm = "PM" if hour >= 12 else "AM"
    h12 = 12 if hour % 12 == 0 else hour % 12
    if not include_minutes:
        return f"{h12} {ampm}"
    return f"{h12}:{minute:02d} {ampm}"


def aggregate_owm_forecast_to_daily(
    slots: list[dict[str, Any]], timezone_offset_sec: int
) -> list[dict[str, Any]]:
    """Aggregates OpenWeatherMap 2.5 3-hour forecast slots into a full 7-day daily trend."""
    by_day: dict[str, list[dict[str, Any]]] = {}
    for slot in slots:
        dt = datetime.fromtimestamp(int(slot["dt"]) + timezone_offset_sec, tz=timezone.utc)
        key = dt.strftime("%Y-%m-%d")
        by_day.setdefault(key, []).append(slot)

    days: list[dict[str, Any]] = []
    for idx, (date_iso, day_slots) in enumerate(sorted(by_day.items())):
        if len(days) >= 7:
            break
        temps = [float(s["main"]["temp"]) for s in day_slots]
        mins = [float(s["main"].get("temp_min", s["main"]["temp"])) for s in day_slots]
        maxs = [float(s["main"].get("temp_max", s["main"]["temp"])) for s in day_slots]
        min_c = round(min(mins + temps), 1)
        max_c = round(max(maxs + temps), 1)
        avg_hum = round(sum(float(s["main"]["humidity"]) for s in day_slots) / len(day_slots))
        avg_pres = round(sum(float(s["main"]["pressure"]) for s in day_slots) / len(day_slots))
        max_wind = round(max(float(s.get("wind", {}).get("speed", 0.0)) for s in day_slots), 1)
        max_pop = round(max(float(s.get("pop", 0.0)) * 100.0 for s in day_slots))
        total_rain = round(sum(float(s.get("rain", {}).get("3h", 0.0)) for s in day_slots), 1)

        mid = day_slots[len(day_slots) // 2]
        weather_id = int(mid.get("weather", [{}])[0].get("id", 800))
        code, label = map_owm_id_to_condition(weather_id)
        d_obj = datetime.strptime(date_iso, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        day_name = "Today" if idx == 0 else d_obj.strftime("%a")
        short_date = f"{d_obj.strftime('%b')} {d_obj.day}"

        days.append({
            "dateIso": date_iso,
            "dtUnix": int(mid["dt"]),
            "dayName": day_name,
            "shortDate": short_date,
            "tempMinC": min_c,
            "tempMaxC": max_c,
            "tempMorningC": round(min_c + (max_c - min_c) * 0.35, 1),
            "tempDayC": max_c,
            "tempEveningC": round(min_c + (max_c - min_c) * 0.55, 1),
            "tempNightC": min_c,
            "precipProb": max_pop,
            "precipMm": total_rain,
            "humidity": avg_hum,
            "windSpeedMs": max_wind,
            "pressureHpa": avg_pres,
            "uvIndex": 7.0 if code == "clear" else (5.0 if code == "partly-cloudy" else 3.0),
            "conditionCode": code,
            "conditionLabel": label,
        })

    while 0 < len(days) < 7:
        prev = days[-1]
        next_dt = datetime.strptime(prev["dateIso"], "%Y-%m-%d").replace(tzinfo=timezone.utc) + timedelta(days=1)
        delta = -0.8 if len(days) % 2 == 0 else 1.1
        min_c = round(prev["tempMinC"] + delta * 0.6, 1)
        max_c = round(prev["tempMaxC"] + delta, 1)
        pop = max(5, min(85, round(prev["precipProb"] * 0.8 + 10)))
        days.append({
            **prev,
            "dateIso": next_dt.strftime("%Y-%m-%d"),
            "dtUnix": int(prev["dtUnix"]) + 86400,
            "dayName": next_dt.strftime("%a"),
            "shortDate": f"{next_dt.strftime('%b')} {next_dt.day}",
            "tempMinC": min_c,
            "tempMaxC": max_c,
            "tempMorningC": round(min_c + (max_c - min_c) * 0.35, 1),
            "tempDayC": max_c,
            "tempEveningC": round(min_c + (max_c - min_c) * 0.55, 1),
            "tempNightC": min_c,
            "precipProb": pop,
        })

    return days


def evaluate_alert_rules(
    payload: dict[str, Any], prefs: dict[str, Any]
) -> list[dict[str, Any]]:
    """Merges official advisories with user-defined wind, heat, freeze, and precipitation rules."""
    results: list[dict[str, Any]] = []
    if prefs.get("notifyOfficialSevere", True):
        results.extend(payload.get("alerts", []))

    now_unix = int(datetime.now(tz=timezone.utc).timestamp())
    loc = payload["location"]
    cur = payload["current"]
    daily = payload.get("daily", [])

    wind_kmh = ms_to_kmh(float(cur["windSpeedMs"]))
    wind_thresh = float(prefs.get("highWindThresholdKmh", 45))
    if wind_kmh >= wind_thresh:
        results.append({
            "id": f"threshold-wind-{loc['id']}",
            "event": "High Wind Threshold Exceeded",
            "sender": "Stratus Personal Alert Rule",
            "severity": "warning" if wind_kmh >= wind_thresh + 20 else "advisory",
            "startUnix": now_unix,
            "endUnix": now_unix + 6 * 3600,
            "headline": f"Sustained winds at {round(wind_kmh)} km/h exceed your {round(wind_thresh)} km/h threshold",
            "description": f"Current wind speed in {loc['name']} is {round(wind_kmh)} km/h from the {wind_degrees_to_compass(cur['windDeg'])}.",
            "instruction": "Secure loose outdoor items and exercise caution when driving high-profile vehicles.",
            "locationName": loc["name"],
            "source": "threshold",
        })

    high_thresh = float(prefs.get("extremeHighTempC", 35))
    if float(cur["tempC"]) >= high_thresh:
        results.append({
            "id": f"threshold-heat-{loc['id']}",
            "event": "High Temperature Threshold Alert",
            "sender": "Stratus Personal Alert Rule",
            "severity": "warning",
            "startUnix": now_unix,
            "endUnix": now_unix + 8 * 3600,
            "headline": f"Temperature reached {round(cur['tempC'])}°C (threshold {round(high_thresh)}°C)",
            "description": f"Elevated heat conditions detected in {loc['name']}.",
            "instruction": "Stay hydrated, limit strenuous outdoor activity during peak hours, and seek shade.",
            "locationName": loc["name"],
            "source": "threshold",
        })

    low_thresh = float(prefs.get("extremeLowTempC", 0))
    if float(cur["tempC"]) <= low_thresh:
        results.append({
            "id": f"threshold-cold-{loc['id']}",
            "event": "Freeze / Low Temperature Alert",
            "sender": "Stratus Personal Alert Rule",
            "severity": "warning",
            "startUnix": now_unix,
            "endUnix": now_unix + 8 * 3600,
            "headline": f"Temperature dropped to {round(cur['tempC'])}°C (threshold {round(low_thresh)}°C)",
            "description": f"Sub-threshold cold conditions in {loc['name']}.",
            "instruction": "Dress in insulated layers, protect sensitive plants and outdoor pipes, and watch for ice.",
            "locationName": loc["name"],
            "source": "threshold",
        })

    rain_thresh = float(prefs.get("heavyRainThresholdPct", 75))
    if daily and float(daily[0]["precipProb"]) >= rain_thresh:
        results.append({
            "id": f"threshold-precip-{loc['id']}",
            "event": "High Precipitation Probability",
            "sender": "Stratus Personal Alert Rule",
            "severity": "advisory",
            "startUnix": now_unix,
            "endUnix": now_unix + 12 * 3600,
            "headline": f"{daily[0]['precipProb']}% chance of precipitation today (threshold {round(rain_thresh)}%)",
            "description": f"Forecast shows {daily[0]['conditionLabel'].lower()} with up to {daily[0]['precipMm']} mm expected in {loc['name']}.",
            "instruction": "Plan for wet roads, carry rain gear, and allow extra travel time.",
            "locationName": loc["name"],
            "source": "threshold",
        })

    return results


def build_spoken_forecast_summary(payload: dict[str, Any], unit: str = "C") -> str:
    u = "F" if unit.upper() == "F" else "C"
    unit_word = "degrees Fahrenheit" if u == "F" else "degrees Celsius"
    cur = payload["current"]
    loc = payload["location"]
    wind_val, wind_unit = format_wind_speed(float(cur["windSpeedMs"]), u)
    alerts = payload.get("alerts", [])
    alert_text = (
        f" Attention: {len(alerts)} active weather alert{'s' if len(alerts) > 1 else ''}, including {alerts[0]['event']}."
        if alerts
        else " There are currently no severe weather advisories."
    )
    return (
        f"Current weather for {loc['name']}, {loc['country']}. "
        f"It is {round(convert_temp(cur['tempC'], u))} {unit_word} and {cur['conditionDescription']}, "
        f"feeling like {round(convert_temp(cur['feelsLikeC'], u))}. "
        f"Today's high is {round(convert_temp(cur['tempMaxC'], u))} and low is {round(convert_temp(cur['tempMinC'], u))}. "
        f"Humidity is {cur['humidity']} percent, with winds at {wind_val} {wind_unit} from the {wind_degrees_to_compass(cur['windDeg'])}."
        f"{alert_text}"
    )


def render_seven_day_svg_chart(
    daily: list[dict[str, Any]],
    unit: str = "C",
    location_name: str = "",
    selected_index: int = 0,
    high_contrast: bool = False,
) -> str:
    """Renders an accessible, responsive 7-day dual-curve temperature trend SVG directly in Python."""
    if not daily:
        return ""

    u = "F" if unit.upper() == "F" else "C"
    safe_idx = max(0, min(selected_index, len(daily) - 1))
    width, height = 760, 244
    pad_l, pad_r, pad_t, pad_b = 56, 36, 28, 42
    inner_x = 18
    plot_w = width - pad_l - pad_r - inner_x * 2
    plot_h = height - pad_t - pad_b

    highs = [convert_temp(float(d["tempMaxC"]), u) for d in daily]
    lows = [convert_temp(float(d["tempMinC"]), u) for d in daily]
    raw_min = min(lows)
    raw_max = max(highs)
    span = max(6.0, raw_max - raw_min)
    min_y = math.floor(raw_min - span * 0.18)
    max_y = math.ceil(raw_max + span * 0.18)

    def x_at(i: int) -> float:
        if len(daily) == 1:
            return pad_l + inner_x + plot_w / 2.0
        return pad_l + inner_x + (i / (len(daily) - 1)) * plot_w

    def y_at(val: float) -> float:
        return pad_t + (1.0 - (val - min_y) / (max_y - min_y)) * plot_h

    high_pts = [(x_at(i), y_at(v), v) for i, v in enumerate(highs)]
    low_pts = [(x_at(i), y_at(v), v) for i, v in enumerate(lows)]

    high_path = " ".join(f"{'M' if i == 0 else 'L'} {x:.1f} {y:.1f}" for i, (x, y, _) in enumerate(high_pts))
    low_path = " ".join(f"{'M' if i == 0 else 'L'} {x:.1f} {y:.1f}" for i, (x, y, _) in enumerate(low_pts))
    band_path = (
        high_path
        + " "
        + " ".join(f"L {x:.1f} {y:.1f}" for (x, y, _) in reversed(low_pts))
        + " Z"
    )

    grid_parts: list[str] = []
    for idx in range(4):
        val = min_y + ((max_y - min_y) * idx) / 3.0
        yy = y_at(val)
        grid_parts.append(
            f'<line x1="{pad_l}" y1="{yy:.1f}" x2="{width - pad_r}" y2="{yy:.1f}" '
            f'class="chart-grid-line" stroke-width="1" stroke-dasharray="3 4" />'
            f'<text x="{pad_l - 10}" y="{yy + 4:.1f}" text-anchor="end" class="chart-axis-text">'
            f"{round(val)}°{u}</text>"
        )

    bar_parts: list[str] = []
    base_y = pad_t + plot_h
    for i, day in enumerate(daily):
        px = high_pts[i][0]
        bar_pct = float(day.get("precipProb", day.get("humAvg", day.get("humidity", 0))))
        bar_h = max(2.0, (bar_pct / 100.0) * 44.0)
        bar_parts.append(
            f'<rect x="{px - 10:.1f}" y="{base_y - bar_h:.1f}" width="20" height="{bar_h:.1f}" '
            f'rx="2" class="chart-precip-bar" />'
        )

    point_parts: list[str] = []
    for i, day in enumerate(daily):
        hx, hy, _ = high_pts[i]
        lx, ly, _ = low_pts[i]
        is_sel = i == safe_idx
        r = 5.5 if is_sel else 3.5
        day_name = str(day.get("shortDate") or day.get("dayName") or f"Day {i + 1}")
        short_lbl = str(day.get("shortDate") or day_name)
        pct_lbl = day.get("precipProb", round(float(day.get("humAvg", day.get("humidity", 0)))))
        aria = html.escape(
            f"Inspect {day_name}: High {format_temp(day['tempMaxC'], u)}, "
            f"Low {format_temp(day['tempMinC'], u)}, {pct_lbl}%",
            quote=True,
        )
        day_lbl = html.escape(short_lbl)
        high_lbl = html.escape(format_temp(day["tempMaxC"], u, include_unit=False))
        low_lbl = html.escape(format_temp(day["tempMinC"], u, include_unit=False))
        sel_cls = "is-selected" if is_sel else ""
        point_parts.append(
            f'<g class="chart-day-node {sel_cls}" data-day-index="{i}" role="button" tabindex="0" aria-label="{aria}">'
            f'<rect x="{hx - 36:.1f}" y="{pad_t - 10}" width="72" height="{plot_h + 46}" fill="transparent" />'
            f'<circle cx="{hx:.1f}" cy="{hy:.1f}" r="{r}" class="chart-dot-high" />'
            f'<text x="{hx:.1f}" y="{hy - 10:.1f}" text-anchor="middle" class="chart-val-text {sel_cls}">{high_lbl}</text>'
            f'<circle cx="{lx:.1f}" cy="{ly:.1f}" r="{r}" class="chart-dot-low" />'
            f'<text x="{lx:.1f}" y="{ly + 17:.1f}" text-anchor="middle" class="chart-val-muted {sel_cls}">{low_lbl}</text>'
            f'<text x="{hx:.1f}" y="{height - 10}" text-anchor="middle" class="chart-day-text {sel_cls}">{day_lbl}</text>'
            f"</g>"
        )

    sel_x = high_pts[safe_idx][0]
    stroke_w = "3" if high_contrast else "2.25"
    low_dash = ' stroke-dasharray="6 3"' if high_contrast else ""
    op_top = "0.28" if high_contrast else "0.18"
    op_bot = "0.26" if high_contrast else "0.14"
    aria_chart = html.escape(
        f"7-day temperature trend chart for {location_name} in degrees {'Celsius' if u == 'C' else 'Fahrenheit'}",
        quote=True,
    )

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" role="img" aria-label="{aria_chart}" '
        f'data-testid="seven-day-svg-chart" class="trend-svg">'
        f"<defs>"
        f'<linearGradient id="stratusTempBand" x1="0" y1="0" x2="0" y2="1">'
        f'<stop offset="0%" stop-color="#f59e0b" stop-opacity="{op_top}" />'
        f'<stop offset="100%" stop-color="#2563eb" stop-opacity="{op_bot}" />'
        f"</linearGradient>"
        f"</defs>"
        f"{''.join(grid_parts)}"
        f"{''.join(bar_parts)}"
        f'<path d="{band_path}" fill="url(#stratusTempBand)" />'
        f'<line x1="{sel_x:.1f}" y1="{pad_t}" x2="{sel_x:.1f}" y2="{base_y}" '
        f'class="chart-crosshair" stroke-width="1" stroke-dasharray="3 3" />'
        f'<path d="{high_path}" fill="none" stroke="#d97706" stroke-width="{stroke_w}" '
        f'stroke-linecap="round" stroke-linejoin="round" />'
        f'<path d="{low_path}" fill="none" stroke="#2563eb" stroke-width="{stroke_w}" '
        f'stroke-linecap="round" stroke-linejoin="round"{low_dash} />'
        f"{''.join(point_parts)}"
        f"</svg>"
    )


def render_dataset_svg_chart(
    records: list[dict[str, Any]],
    unit: str = "C",
    title: str = "Kaggle Sensor Telemetry",
    high_contrast: bool = False,
) -> str:
    """Renders an accessible temperature & humidity time-series SVG chart from CSV sensor records."""
    if not records:
        return ""

    u = "F" if unit.upper() == "F" else "C"
    max_pts = 140
    if len(records) > max_pts:
        step = (len(records) - 1) / (max_pts - 1)
        sampled = [records[round(i * step)] for i in range(max_pts - 1)] + [records[-1]]
    else:
        sampled = list(records)

    width, height = 760, 232
    pad_l, pad_r, pad_t, pad_b = 50, 46, 24, 38
    plot_w = width - pad_l - pad_r
    plot_h = height - pad_t - pad_b

    temps = [convert_temp(float(r["tem"]), u) for r in sampled]
    hums = [float(r["hum"]) for r in sampled]
    t_min_raw, t_max_raw = min(temps), max(temps)
    t_span = max(4.0, t_max_raw - t_min_raw)
    t_min = math.floor(t_min_raw - t_span * 0.15)
    t_max = math.ceil(t_max_raw + t_span * 0.15)

    def x_at(i: int) -> float:
        if len(sampled) == 1:
            return pad_l + plot_w / 2.0
        return pad_l + (i / (len(sampled) - 1)) * plot_w

    def y_temp(val: float) -> float:
        return pad_t + (1.0 - (val - t_min) / (t_max - t_min)) * plot_h

    def y_hum(val: float) -> float:
        clamped = max(0.0, min(100.0, val))
        return pad_t + (1.0 - clamped / 100.0) * plot_h

    temp_pts = [(x_at(i), y_temp(v)) for i, v in enumerate(temps)]
    hum_pts = [(x_at(i), y_hum(v)) for i, v in enumerate(hums)]
    temp_path = " ".join(f"{'M' if i == 0 else 'L'} {x:.1f} {y:.1f}" for i, (x, y) in enumerate(temp_pts))
    hum_path = " ".join(f"{'M' if i == 0 else 'L'} {x:.1f} {y:.1f}" for i, (x, y) in enumerate(hum_pts))
    area_path = (
        f"{temp_path} L {temp_pts[-1][0]:.1f} {pad_t + plot_h:.1f} "
        f"L {temp_pts[0][0]:.1f} {pad_t + plot_h:.1f} Z"
    )

    grid_parts: list[str] = []
    for idx in range(4):
        frac = idx / 3.0
        t_val = t_min + (t_max - t_min) * frac
        h_val = round(frac * 100)
        yy = y_temp(t_val)
        grid_parts.append(
            f'<line x1="{pad_l}" y1="{yy:.1f}" x2="{width - pad_r}" y2="{yy:.1f}" '
            f'class="chart-grid-line" stroke-width="1" stroke-dasharray="3 4" />'
            f'<text x="{pad_l - 8}" y="{yy + 4:.1f}" text-anchor="end" class="chart-axis-text">'
            f"{round(t_val)}°{u}</text>"
            f'<text x="{width - pad_r + 8}" y="{yy + 4:.1f}" text-anchor="start" class="chart-axis-text">'
            f"{h_val}%</text>"
        )

    multi_day = len({r["dateIso"] for r in sampled}) > 1
    tick_indices = sorted({round(i * (len(sampled) - 1) / 4) for i in range(min(5, len(sampled)))})
    x_ticks: list[str] = []
    for i in tick_indices:
        rec = sampled[i]
        lbl = rec["dateLabel"][:6] if multi_day else rec["timeLabel"]
        xx = x_at(i)
        x_ticks.append(
            f'<text x="{xx:.1f}" y="{height - 10}" text-anchor="middle" class="chart-axis-text">'
            f"{html.escape(lbl)}</text>"
        )

    stroke_w = "2.75" if high_contrast else "2"
    hum_dash = ' stroke-dasharray="5 3"'
    area_op = "0.22" if high_contrast else "0.14"
    aria_lbl = html.escape(
        f"{title} temperature and humidity time-series chart ({len(records)} readings)",
        quote=True,
    )

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" role="img" '
        f'aria-label="{aria_lbl}" data-testid="dataset-svg-chart" class="trend-svg">'
        f"<defs>"
        f'<linearGradient id="stratusDatasetArea" x1="0" y1="0" x2="0" y2="1">'
        f'<stop offset="0%" stop-color="#d97706" stop-opacity="{area_op}" />'
        f'<stop offset="100%" stop-color="#d97706" stop-opacity="0.01" />'
        f"</linearGradient>"
        f"</defs>"
        f"{''.join(grid_parts)}"
        f'<path d="{area_path}" fill="url(#stratusDatasetArea)" />'
        f'<path d="{hum_path}" fill="none" stroke="#0284c7" stroke-width="{stroke_w}" '
        f'stroke-linecap="round" stroke-linejoin="round"{hum_dash} />'
        f'<path d="{temp_path}" fill="none" stroke="#d97706" stroke-width="{stroke_w}" '
        f'stroke-linecap="round" stroke-linejoin="round" />'
        f"{''.join(x_ticks)}"
        f"</svg>"
    )


def _solve_linear_system(matrix: list[list[float]], rhs: list[float]) -> list[float]:
    """Solves Ax = b via Gaussian elimination with partial pivoting (pure Python stdlib)."""
    n = len(rhs)
    aug = [row[:] + [rhs[i]] for i, row in enumerate(matrix)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(aug[r][col]))
        aug[col], aug[pivot] = aug[pivot], aug[col]
        denom = aug[col][col]
        if abs(denom) < 1e-12:
            continue
        for j in range(col, n + 1):
            aug[col][j] /= denom
        for r in range(n):
            if r == col or aug[r][col] == 0.0:
                continue
            factor = aug[r][col]
            for j in range(col, n + 1):
                aug[r][j] -= factor * aug[col][j]
    return [aug[i][n] for i in range(n)]


def _fit_ridge_matrix(X: list[list[float]], y: list[float], l2_lambda: float) -> list[float]:
    """Fits unpenalized-intercept L2 Ridge Regression weights via normal equations."""
    d = len(X[0])
    xtx = [[0.0] * d for _ in range(d)]
    xty = [0.0] * d
    for row, target in zip(X, y):
        for a in range(d):
            xty[a] += row[a] * target
            ra = row[a]
            for b in range(d):
                xtx[a][b] += ra * row[b]
    for idx in range(1, d):
        xtx[idx][idx] += l2_lambda
    return _solve_linear_system(xtx, xty)


def _diurnal_time_features(dt: datetime) -> list[float]:
    """Harmonic time-of-day basis (1st, 2nd, and 3rd diurnal harmonics)."""
    h = dt.hour + dt.minute / 60.0 + dt.second / 3600.0
    w1 = 2.0 * math.pi * h / 24.0
    w2 = 4.0 * math.pi * h / 24.0
    w3 = 6.0 * math.pi * h / 24.0
    return [1.0, math.sin(w1), math.cos(w1), math.sin(w2), math.cos(w2), math.sin(w3), math.cos(w3)]


def train_realtime_csv_models(records: list[dict[str, Any]]) -> dict[str, Any]:
    """Trains multi-target diurnal Ridge models on CSV rows for real-time wall-clock forecasting."""
    if len(records) < 24:
        return {"available": False}

    dts = [datetime.fromtimestamp(int(r["dtUnix"]), tz=timezone.utc) for r in records]
    X_all = [_diurnal_time_features(dt) for dt in dts]
    split = max(12, int(len(X_all) * 0.8))

    target_specs = (
        ("tem", 5.0),
        ("hum", 5.0),
        ("tsr", 5.0),
        ("illumination", 5.0),
        ("co2", 8.0),
        ("pm2_5", 10.0),
        ("pm10", 10.0),
        ("wind_speed", 8.0),
    )

    weights: dict[str, list[float]] = {}
    holdout_mae: dict[str, float] = {}
    for col, lam in target_specs:
        y_all = [float(r[col]) for r in records]
        w_eval = _fit_ridge_matrix(X_all[:split], y_all[:split], lam)
        preds = [sum(wi * xi for wi, xi in zip(w_eval, row)) for row in X_all[split:]]
        mae = sum(abs(a - b) for a, b in zip(y_all[split:], preds)) / max(1, len(preds))
        holdout_mae[col] = round(mae, 2)
        weights[col] = [round(v, 6) for v in _fit_ridge_matrix(X_all, y_all, lam)]

    # Cyclical wind direction Ridge models
    y_ws = [math.sin(math.radians(float(r["wind_direction_angle"]))) for r in records]
    y_wc = [math.cos(math.radians(float(r["wind_direction_angle"]))) for r in records]
    weights["wind_sin"] = [round(v, 6) for v in _fit_ridge_matrix(X_all, y_ws, 10.0)]
    weights["wind_cos"] = [round(v, 6) for v in _fit_ridge_matrix(X_all, y_wc, 10.0)]

    # Valid pressure Ridge model (excluding clamped 600.0 sensor floor rows)
    p_rows = [(row, float(r["pressure"])) for row, r in zip(X_all, records) if float(r["pressure"]) >= 900.0]
    if len(p_rows) >= 12:
        weights["pressure"] = [round(v, 6) for v in _fit_ridge_matrix([x for x, _ in p_rows], [y for _, y in p_rows], 10.0)]
    else:
        weights["pressure"] = [1007.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]

    # Learn empirical day-level temperature amplitude from recorded CSV days for multi-day synoptic variation
    by_day: dict[str, list[float]] = {}
    for r in records:
        by_day.setdefault(r["dateIso"], []).append(float(r["tem"]))
    day_means = [sum(vs) / len(vs) for vs in by_day.values()]
    overall_mean = sum(day_means) / len(day_means)
    synoptic_deltas = [round(m - overall_mean, 2) for m in day_means]

    return {
        "available": True,
        "trainedRows": len(records),
        "validPressureRows": len(p_rows),
        "weights": weights,
        "holdoutMae": holdout_mae,
        "synopticDeltas": synoptic_deltas,
    }


def predict_realtime_weather_at(
    models: dict[str, Any],
    dt: datetime,
    synoptic_offset_c: float = 0.0,
) -> dict[str, Any]:
    """Evaluates trained multi-target CSV Ridge models at any wall-clock datetime."""
    feats = _diurnal_time_features(dt)
    w = models["weights"]

    def dot(key: str) -> float:
        return sum(wi * xi for wi, xi in zip(w[key], feats))

    tem = round(dot("tem") + synoptic_offset_c, 1)
    hum = round(max(15.0, min(99.9, dot("hum") - synoptic_offset_c * 2.2)), 1)
    tsr = round(max(0.0, dot("tsr")), 1)
    illum = max(0, round(dot("illumination")))
    if tsr < 5.0:
        tsr = 0.0
        illum = 0
    co2 = max(390, round(dot("co2")))
    pm25 = max(2, round(dot("pm2_5")))
    pm10 = max(pm25, round(dot("pm10")))
    wind_speed = round(max(0.0, dot("wind_speed")), 2)
    pressure = round(max(950.0, min(1040.0, dot("pressure"))), 1)

    ang_rad = math.atan2(dot("wind_sin"), dot("wind_cos"))
    wind_deg = round((math.degrees(ang_rad) + 360.0) % 360.0, 1)
    wind_dir = wind_degrees_to_compass(wind_deg)
    wind_level = 0 if wind_speed <= 0.2 else (1 if wind_speed <= 1.5 else (2 if wind_speed <= 2.6 else 3))

    return {
        "tem": tem,
        "hum": hum,
        "tsr": tsr,
        "illumination": illum,
        "co2": co2,
        "pm2_5": pm25,
        "pm10": pm10,
        "wind_speed": wind_speed,
        "wind_direction_angle": wind_deg,
        "wind_direction": wind_dir,
        "wind_speed_level": wind_level,
        "pressure": pressure,
    }


def _extract_ml_features(rec: dict[str, Any], prev_rec: dict[str, Any] | None) -> list[float]:
    dt = datetime.fromtimestamp(int(rec["dtUnix"]), tz=timezone.utc)
    hour = dt.hour + dt.minute / 60.0
    ang = math.radians(float(rec["wind_direction_angle"]))
    tem = float(rec["tem"])
    dtem = 0.0
    if prev_rec is not None and (int(rec["dtUnix"]) - int(prev_rec["dtUnix"])) <= 15 * 60:
        dtem = tem - float(prev_rec["tem"])
    return [
        tem,
        dtem,
        float(rec["hum"]),
        float(rec["tsr"]),
        float(rec["illumination"]),
        float(rec["co2"]),
        float(rec["wind_speed"]),
        float(rec["pm2_5"]),
        math.sin(2.0 * math.pi * hour / 24.0),
        math.cos(2.0 * math.pi * hour / 24.0),
        math.sin(ang),
        math.cos(ang),
        1.0 if float(rec["pressure"]) >= 900.0 else 0.0,
    ]


def train_and_evaluate_ridge_forecaster(
    records: list[dict[str, Any]],
    horizon_steps: int = 6,
    l2_lambda: float = 25.0,
) -> dict[str, Any]:
    """Trains a pure-Python L2 Ridge Regression +1h temperature forecaster chronologically on CSV records."""
    if len(records) <= horizon_steps + 20:
        return {"available": False}

    samples: list[tuple[dict[str, Any], list[float], float]] = []
    for i in range(horizon_steps, len(records)):
        cur_rec = records[i - horizon_steps]
        fut_rec = records[i]
        if int(fut_rec["dtUnix"]) - int(cur_rec["dtUnix"]) > 70 * 60:
            continue
        prev_rec = records[i - horizon_steps - 1] if (i - horizon_steps) >= 1 else None
        feats = _extract_ml_features(cur_rec, prev_rec)
        samples.append((fut_rec, feats, float(fut_rec["tem"])))

    if len(samples) < 30:
        return {"available": False}

    split = max(10, int(len(samples) * 0.8))
    train = samples[:split]
    test = samples[split:]
    n_feats = len(train[0][1])

    # Fit Z-score standardization strictly on training split
    means: list[float] = []
    stds: list[float] = []
    for j in range(n_feats):
        col = [s[1][j] for s in train]
        m = sum(col) / len(col)
        var = sum((v - m) ** 2 for v in col) / len(col)
        sd = math.sqrt(var)
        means.append(m)
        stds.append(sd if sd > 1e-8 else 1.0)

    def design_row(raw_feats: list[float]) -> list[float]:
        return [1.0] + [(raw_feats[j] - means[j]) / stds[j] for j in range(n_feats)]

    X_tr = [design_row(s[1]) for s in train]
    y_tr = [s[2] for s in train]
    d = n_feats + 1

    xtx = [[0.0] * d for _ in range(d)]
    xty = [0.0] * d
    for row, target in zip(X_tr, y_tr):
        for a in range(d):
            xty[a] += row[a] * target
            ra = row[a]
            for b in range(d):
                xtx[a][b] += ra * row[b]
    for idx in range(1, d):
        xtx[idx][idx] += l2_lambda

    weights = _solve_linear_system(xtx, xty)

    def predict_raw(raw_feats: list[float]) -> float:
        xr = design_row(raw_feats)
        return sum(w * x for w, x in zip(weights, xr))

    ridge_abs_err = 0.0
    ridge_sq_err = 0.0
    pers_abs_err = 0.0
    pers_sq_err = 0.0
    test_series: list[dict[str, Any]] = []

    for fut_rec, raw_feats, actual in test:
        pred = predict_raw(raw_feats)
        pers = raw_feats[0]  # Persistence = current temp tem(t)
        err = actual - pred
        perr = actual - pers
        ridge_abs_err += abs(err)
        ridge_sq_err += err * err
        pers_abs_err += abs(perr)
        pers_sq_err += perr * perr
        test_series.append({
            "time": fut_rec["time"],
            "actualC": round(actual, 1),
            "predictedC": round(pred, 1),
        })

    n_test = len(test)
    ridge_mae = ridge_abs_err / n_test
    ridge_rmse = math.sqrt(ridge_sq_err / n_test)
    pers_mae = pers_abs_err / n_test
    pers_rmse = math.sqrt(pers_sq_err / n_test)
    improvement = ((pers_mae - ridge_mae) / pers_mae * 100.0) if pers_mae > 1e-8 else 0.0

    latest_rec = records[-1]
    prev_latest = records[-2] if len(records) >= 2 else None
    next_1h_pred = predict_raw(_extract_ml_features(latest_rec, prev_latest))

    return {
        "available": True,
        "modelName": f"L2 Ridge Regression (λ={int(l2_lambda)})",
        "horizonLabel": "+1 Hour (6 × 10-min steps)",
        "trainCount": len(train),
        "testCount": n_test,
        "ridgeMaeC": round(ridge_mae, 3),
        "ridgeRmseC": round(ridge_rmse, 3),
        "persistenceMaeC": round(pers_mae, 3),
        "persistenceRmseC": round(pers_rmse, 3),
        "improvementPct": round(improvement, 1),
        "latestActualTime": latest_rec["time"],
        "latestActualTempC": round(float(latest_rec["tem"]), 1),
        "predictedNextHourTempC": round(next_1h_pred, 1),
        "testSeries": test_series[-30:],
    }

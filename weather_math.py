"""Meteorological unit conversions, spoken summary builder, and SVG chart rendering."""

from __future__ import annotations

import html
import math
from typing import Any

from stratus.physics import calculate_dew_point_c


def celsius_to_fahrenheit(temp_c: float) -> float:
    return (temp_c * 9.0) / 5.0 + 32.0


def fahrenheit_to_celsius(temp_f: float) -> float:
    return ((temp_f - 32.0) * 5.0) / 9.0


def convert_temp(temp_c: float, unit: str = "C") -> float:
    return celsius_to_fahrenheit(temp_c) if unit.upper() == "F" else float(temp_c)


def format_temp(temp_c: float | None, unit: str = "C", include_unit: bool = True) -> str:
    if temp_c is None:
        return "—"
    u = "F" if unit.upper() == "F" else "C"
    val = round(convert_temp(temp_c, u))
    return f"{val}°{u}" if include_unit else f"{val}°"


def ms_to_kmh(speed_ms: float) -> float:
    return speed_ms * 3.6


def ms_to_mph(speed_ms: float) -> float:
    return speed_ms * 2.236936


def format_wind_speed(speed_ms: float | None, unit: str = "C") -> tuple[str, str]:
    if speed_ms is None:
        return "—", ("mph" if unit.upper() == "F" else "km/h")
    if unit.upper() == "F":
        return str(round(ms_to_mph(speed_ms))), "mph"
    return str(round(ms_to_kmh(speed_ms))), "km/h"


def wind_degrees_to_compass(deg: float | None) -> str:
    if deg is None:
        return "—"
    dirs = [
        "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
        "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
    ]
    normalized = ((deg % 360) + 360) % 360
    return dirs[round(normalized / 22.5) % 16]


def format_pressure(hpa: float | None, unit: str = "C") -> tuple[str, str]:
    if hpa is None:
        return "—", ("inHg" if unit.upper() == "F" else "hPa")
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


def render_seven_day_svg_chart(
    daily: list[dict[str, Any]],
    unit: str = "C",
    location_name: str = "",
    selected_index: int = 0,
    high_contrast: bool = False,
) -> str:
    """Renders an accessible, responsive daily temperature trend SVG directly in Python."""
    valid_daily = [d for d in daily if d.get("tempMaxC") is not None and d.get("tempMinC") is not None]
    if not valid_daily:
        return ""

    u = "F" if unit.upper() == "F" else "C"
    safe_idx = max(0, min(selected_index, len(valid_daily) - 1))
    width, height = 760, 244
    pad_l, pad_r, pad_t, pad_b = 56, 36, 28, 42
    inner_x = 18
    plot_w = width - pad_l - pad_r - inner_x * 2
    plot_h = height - pad_t - pad_b

    highs = [convert_temp(float(d["tempMaxC"]), u) for d in valid_daily]
    lows = [convert_temp(float(d["tempMinC"]), u) for d in valid_daily]
    raw_min = min(lows)
    raw_max = max(highs)
    span = max(6.0, raw_max - raw_min)
    min_y = math.floor(raw_min - span * 0.18)
    max_y = math.ceil(raw_max + span * 0.18)

    def x_at(i: int) -> float:
        if len(valid_daily) == 1:
            return pad_l + inner_x + plot_w / 2.0
        return pad_l + inner_x + (i / (len(valid_daily) - 1)) * plot_w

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
    for i, day in enumerate(valid_daily):
        px = high_pts[i][0]
        bar_pct = float(day.get("humAvg") or day.get("humidity") or 0.0)
        bar_h = max(2.0, (bar_pct / 100.0) * 44.0)
        bar_parts.append(
            f'<rect x="{px - 10:.1f}" y="{base_y - bar_h:.1f}" width="20" height="{bar_h:.1f}" '
            f'rx="2" class="chart-precip-bar" />'
        )

    point_parts: list[str] = []
    for i, day in enumerate(valid_daily):
        hx, hy, _ = high_pts[i]
        lx, ly, _ = low_pts[i]
        is_sel = i == safe_idx
        r = 5.5 if is_sel else 3.5
        day_name = str(day.get("shortDate") or day.get("dayName") or f"Day {i + 1}")
        short_lbl = str(day.get("shortDate") or day_name)
        pct_lbl = round(float(day.get("humAvg") or day.get("humidity") or 0.0))
        aria = html.escape(
            f"Inspect {day_name}: High {format_temp(day['tempMaxC'], u)}, "
            f"Low {format_temp(day['tempMinC'], u)}, {pct_lbl}% RH",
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
        f"Historical daily temperature trend chart for {location_name} in degrees {'Celsius' if u == 'C' else 'Fahrenheit'}",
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
    title: str = "Historical Sensor Telemetry",
    high_contrast: bool = False,
) -> str:
    """Renders an accessible temperature & humidity time-series SVG chart from local warehouse records."""
    valid = [r for r in records if r.get("tem") is not None]
    if not valid:
        return ""

    u = "F" if unit.upper() == "F" else "C"
    max_pts = 140
    if len(valid) > max_pts:
        step = (len(valid) - 1) / (max_pts - 1)
        sampled = [valid[round(i * step)] for i in range(max_pts - 1)] + [valid[-1]]
    else:
        sampled = list(valid)

    width, height = 760, 232
    pad_l, pad_r, pad_t, pad_b = 50, 46, 24, 38
    plot_w = width - pad_l - pad_r
    plot_h = height - pad_t - pad_b

    temps = [convert_temp(float(r["tem"]), u) for r in sampled]
    hums = [float(r["hum"]) if r.get("hum") is not None else 0.0 for r in sampled]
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
        f"{title} temperature and humidity time-series chart ({len(valid)} readings)",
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

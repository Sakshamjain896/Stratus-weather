"""Pure Python HTML renderer for Stratus Weather (100% CSV-driven, zero API endpoints)."""

from __future__ import annotations

import html
import json
from typing import Any

from weather_math import (
    format_pressure,
    format_temp,
    format_wind_speed,
    render_dataset_svg_chart,
    render_seven_day_svg_chart,
    wind_degrees_to_compass,
)


def condition_svg(code: str, size: int = 24) -> str:
    """Returns a crisp inline SVG weather icon rendered on the Python server."""
    if code == "clear":
        return (
            f'<svg width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
            f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="wx-icon wx-sun" aria-hidden="true">'
            f'<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/>'
            f'<path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/>'
            f'<path d="M2 12h2"/><path d="M20 12h2"/>'
            f'<path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>'
        )
    if code == "partly-cloudy":
        return (
            f'<svg width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
            f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="wx-icon wx-sun" aria-hidden="true">'
            f'<path d="M12 2v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="M20 12h2"/>'
            f'<path d="m19.07 4.93-1.41 1.41"/><path d="M15.947 12.65a4 4 0 0 0-5.925-4.128"/>'
            f'<path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z"/></svg>'
        )
    return (
        f'<svg width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
        f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="wx-icon wx-cloud" aria-hidden="true">'
        f'<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>'
    )


def _render_ml_section(
    ml_report: dict[str, Any] | None,
    realtime_models: dict[str, Any] | None,
    u: str,
) -> str:
    if not ml_report or not ml_report.get("available"):
        return (
            '<section id="ml-forecast" aria-labelledby="ml-heading" class="panel" data-surface="panel">'
            '<div class="panel-header-wrap"><div><h2 id="ml-heading" class="panel-title">ML Temperature Forecast</h2>'
            '<p class="muted-xs">Not enough continuous CSV rows to train the Ridge Regression forecaster.</p>'
            '</div></div></section>'
        )

    series = ml_report.get("testSeries", [])[-10:]
    rows_html = []
    for pt in reversed(series):
        diff = pt["actualC"] - pt["predictedC"]
        rows_html.append(
            "<tr>"
            f'<td class="mono">{html.escape(pt["time"])}</td>'
            f'<td class="num mono">{html.escape(format_temp(pt["actualC"], u))} ({pt["actualC"]:.1f}°C)</td>'
            f'<td class="num mono">{html.escape(format_temp(pt["predictedC"], u))} ({pt["predictedC"]:.1f}°C)</td>'
            f'<td class="num mono">{diff:+.1f}°C</td>'
            "</tr>"
        )

    mae_map = (realtime_models or {}).get("holdoutMae") or {}
    multi_target_note = ""
    if mae_map:
        multi_target_note = (
            f" · Diurnal Ridge holdout MAE: Temp {mae_map.get('tem', 0):.2f}°C, "
            f"Hum {mae_map.get('hum', 0):.1f}%, Wind {mae_map.get('wind_speed', 0):.2f} m/s, "
            f"PM2.5 {mae_map.get('pm2_5', 0):.1f} µg/m³"
        )

    return f"""
    <section id="ml-forecast" aria-labelledby="ml-heading" class="panel" data-surface="panel">
      <div class="panel-header-wrap">
        <div>
          <h2 id="ml-heading" class="panel-title">Trained ML Models ({html.escape(str(ml_report['modelName']))} + Diurnal Ridge)</h2>
          <p class="muted-xs" data-muted="true">
            Pure-Python chronological 80/20 validation ({int(ml_report['trainCount'])} train / {int(ml_report['testCount'])} holdout test){html.escape(multi_target_note)}
          </p>
        </div>
        <span class="badge-chip mono" id="ml-improvement-badge">-{ml_report['improvementPct']:.1f}% MAE vs Persistence</span>
      </div>

      <div class="metrics-grid" id="ml-metrics-grid">
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Latest CSV Reading</span>
          <div class="metric-val"><span class="mono metric-num" id="ml-latest-temp">{html.escape(format_temp(ml_report['latestActualTempC'], u, False))}</span> <span class="mono metric-unit" id="ml-latest-unit">{u}</span></div>
          <span class="mono muted-xs">{html.escape(str(ml_report['latestActualTime']))}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Predicted +1h Temp</span>
          <div class="metric-val"><span class="mono metric-num" id="ml-next-temp">{html.escape(format_temp(ml_report['predictedNextHourTempC'], u, False))}</span> <span class="mono metric-unit" id="ml-next-unit">{u}</span></div>
          <span class="mono muted-xs" id="ml-next-exact">{ml_report['predictedNextHourTempC']:.1f}°C model output</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Ridge Holdout MAE</span>
          <div class="metric-val"><span class="mono metric-num">{ml_report['ridgeMaeC']:.3f}</span> <span class="mono metric-unit">°C</span></div>
          <span class="mono muted-xs">RMSE {ml_report['ridgeRmseC']:.3f} °C</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Persistence Baseline</span>
          <div class="metric-val"><span class="mono metric-num">{ml_report['persistenceMaeC']:.3f}</span> <span class="mono metric-unit">°C</span></div>
          <span class="mono muted-xs">RMSE {ml_report['persistenceRmseC']:.3f} °C</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Training Samples</span>
          <div class="metric-val"><span class="mono metric-num">{int(ml_report['trainCount'])}</span> <span class="mono metric-unit">rows</span></div>
          <span class="mono muted-xs">First 80% chronological</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Test Samples</span>
          <div class="metric-val"><span class="mono metric-num">{int(ml_report['testCount'])}</span> <span class="mono metric-unit">rows</span></div>
          <span class="mono muted-xs">Final 20% untouched</span>
        </div>
      </div>

      <div class="table-scroll dataset-table-wrap">
        <table class="forecast-table dataset-table" aria-label="Latest holdout test predictions vs actual CSV temperatures">
          <thead>
            <tr>
              <th>Holdout Timestamp</th>
              <th class="num">Actual CSV Temp</th>
              <th class="num">Ridge Predicted (+1h)</th>
              <th class="num">Residual (Actual - Pred)</th>
            </tr>
          </thead>
          <tbody id="ml-test-table-body">{''.join(rows_html)}</tbody>
        </table>
      </div>
    </section>
    """


def _render_dataset_section(csv_state: dict[str, Any], u: str) -> str:
    """Renders the CSV Sensor Telemetry Explorer section server-side."""
    if not csv_state.get("available") or not csv_state.get("stats"):
        return (
            '<section id="sensor-dataset" aria-labelledby="dataset-heading" class="panel" data-surface="panel">'
            '<div class="panel-header-wrap">'
            '<div><h2 id="dataset-heading" class="panel-title">CSV Weather Dataset</h2>'
            '<p class="muted-xs" data-muted="true">Place Weather-selected-columns.csv in the project root to view telemetry.</p>'
            '</div></div></section>'
        )

    st = csv_state["stats"]
    fname = html.escape(str(csv_state["filename"]))
    valid_n = int(csv_state["validRows"])
    total_n = int(csv_state["totalRows"])
    skipped_n = int(csv_state.get("skippedCount", 0))
    start_t = html.escape(str(csv_state.get("startTime", "")))
    end_t = html.escape(str(csv_state.get("endTime", "")))
    records = csv_state.get("records", [])

    initial_chart_svg = render_dataset_svg_chart(records, unit=u, title=fname, high_contrast=False)

    date_options = [f'<option value="all">All Dates ({valid_n} rows)</option>']
    for d in csv_state.get("dates", []):
        d_iso = html.escape(str(d["dateIso"]), quote=True)
        d_lbl = html.escape(str(d["label"]))
        date_options.append(f'<option value="{d_iso}">{d_lbl} ({int(d["count"])})</option>')

    w_avg_val, w_unit = format_wind_speed(st["windAvgMs"], u)
    w_max_val, _ = format_wind_speed(st["windMaxMs"], u)
    p_avg_val, p_unit = format_pressure(st["pressureAvgHpa"], u)
    p_min_val, _ = format_pressure(st["pressureMinHpa"], u)
    p_max_val, _ = format_pressure(st["pressureMaxHpa"], u)

    page_size = 15
    initial_rows = list(reversed(records))[:page_size]
    total_pages = max(1, (len(records) + page_size - 1) // page_size)
    row_html: list[str] = []
    for r in initial_rows:
        p_note = " (floor)" if r["pressure"] < 900 else ""
        p_disp_v, p_disp_u = format_pressure(r["pressure"], u)
        ws_disp_v, ws_disp_u = format_wind_speed(r["wind_speed"], u)
        row_html.append(
            "<tr>"
            f'<td class="mono">{html.escape(r["time"])}</td>'
            f'<td class="num mono">{html.escape(format_temp(r["tem"], u))}</td>'
            f'<td class="num mono">{r["hum"]:.1f}%</td>'
            f'<td class="num mono">{int(r["co2"])} ppm</td>'
            f'<td class="num mono">{int(r["pm2_5"])} / {int(r["pm10"])}</td>'
            f'<td class="num mono">{int(r["illumination"]):,} lx</td>'
            f'<td class="num mono">{r["tsr"]:.1f} W/m²</td>'
            f'<td class="num mono">{html.escape(p_disp_v)} {html.escape(p_disp_u)}{p_note}</td>'
            f'<td class="num mono">{html.escape(ws_disp_v)} {html.escape(ws_disp_u)}</td>'
            f'<td class="mono">{html.escape(r["wind_direction"])} ({r["wind_direction_angle"]:.1f}°)</td>'
            f'<td class="num mono">L{int(r["wind_speed_level"])}</td>'
            "</tr>"
        )

    skipped_note = f" · {skipped_n} incomplete battery-only row skipped" if skipped_n > 0 else ""

    return f"""
    <section id="sensor-dataset" aria-labelledby="dataset-heading" class="panel" data-surface="panel">
      <div class="panel-header-wrap">
        <div>
          <h2 id="dataset-heading" class="panel-title">CSV Sensor Dataset Explorer ({fname})</h2>
          <p id="dataset-subtitle" class="muted-xs" data-muted="true">
            {valid_n:,} valid observations out of {total_n:,} rows · {start_t} to {end_t}{skipped_note}
          </p>
        </div>
        <div class="dataset-controls">
          <label for="dataset-search-input" class="sr-only">Filter CSV rows</label>
          <input id="dataset-search-input" type="text" placeholder="Filter CSV time or wind..." class="dataset-search" />
          <label for="dataset-date-select" class="sr-only">Filter dataset by date</label>
          <select id="dataset-date-select" class="dataset-select">{''.join(date_options)}</select>
          <button type="button" id="btn-dataset-sort" class="btn-outline" data-sort="desc">Newest First</button>
        </div>
      </div>

      <div class="metrics-grid" id="dataset-stats-grid">
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Sensor Temp Avg</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-temp-avg">{html.escape(format_temp(st['tempAvgC'], u, False))}</span> <span class="mono metric-unit" id="ds-temp-unit">{u}</span></div>
          <span class="mono muted-xs" id="ds-temp-range">Min {html.escape(format_temp(st['tempMinC'], u))} · Max {html.escape(format_temp(st['tempMaxC'], u))}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Humidity Avg</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-hum-avg">{st['humAvg']:.1f}</span> <span class="mono metric-unit">%</span></div>
          <span class="mono muted-xs" id="ds-hum-range">Min {st['humMin']:.1f}% · Max {st['humMax']:.1f}%</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Particulates (PM2.5)</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-pm25-avg">{st['pm25Avg']:.1f}</span> <span class="mono metric-unit">µg/m³</span></div>
          <span class="mono muted-xs" id="ds-pm-sub">Peak PM2.5 {st['pm25Max']} · PM10 avg {st['pm10Avg']:.1f}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">CO₂ Concentration</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-co2-avg">{int(st['co2Avg'])}</span> <span class="mono metric-unit">ppm</span></div>
          <span class="mono muted-xs" id="ds-co2-range">Min {int(st['co2Min'])} · Max {int(st['co2Max'])} ppm</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Solar Radiation (TSR)</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-tsr-avg">{st['tsrAvg']:.1f}</span> <span class="mono metric-unit">W/m²</span></div>
          <span class="mono muted-xs" id="ds-solar-sub">Max {st['tsrMax']:.1f} W/m² · {int(st['illumMax']):,} lx</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Wind &amp; Pressure</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-wind-avg">{html.escape(w_avg_val)}</span> <span class="mono metric-unit" id="ds-wind-unit">{html.escape(w_unit)} {html.escape(st['dominantWindDir'])}</span></div>
          <span class="mono muted-xs" id="ds-press-sub">Max {html.escape(w_max_val)} {html.escape(w_unit)} · {html.escape(p_avg_val)} {html.escape(p_unit)} ({html.escape(p_min_val)}–{html.escape(p_max_val)})</span>
        </div>
      </div>

      <div class="panel-pad dataset-chart-wrap">
        <div class="dataset-chart-head">
          <span class="section-subhead">Temperature &amp; Humidity Telemetry Series</span>
          <div class="chart-legend" style="display:flex">
            <span><i class="swatch-high"></i>Temp (°{u})</span>
            <span><i class="swatch-low"></i>Humidity (%)</span>
          </div>
        </div>
        <div id="dataset-chart-container" class="chart-scroll">{initial_chart_svg}</div>
      </div>

      <div class="table-scroll dataset-table-wrap">
        <table class="forecast-table dataset-table" aria-label="Weather-selected-columns.csv sensor rows">
          <thead>
            <tr>
              <th>Time (DD/MM/YY)</th>
              <th class="num">Temp</th>
              <th class="num">Hum</th>
              <th class="num">CO₂</th>
              <th class="num">PM2.5 / PM10</th>
              <th class="num">Illumination</th>
              <th class="num">Solar (TSR)</th>
              <th class="num">Pressure</th>
              <th class="num">Wind Speed</th>
              <th>Direction</th>
              <th class="num">Level</th>
            </tr>
          </thead>
          <tbody id="dataset-table-body">{''.join(row_html)}</tbody>
        </table>
      </div>

      <div class="dataset-footer">
        <span id="dataset-page-info" class="mono muted-xs">
          Page 1 of {total_pages} · Showing {len(initial_rows)} of {valid_n} rows
        </span>
        <div class="dataset-pager">
          <button type="button" id="btn-dataset-prev" class="btn-outline" disabled>Previous</button>
          <button type="button" id="btn-dataset-next" class="btn-outline" {'disabled' if total_pages <= 1 else ''}>Next</button>
        </div>
      </div>
    </section>
    """


def render_dashboard_html(
    csv_state: dict[str, Any],
    ml_report: dict[str, Any] | None = None,
    unit: str = "C",
) -> str:
    """Renders the full Stratus Weather page server-side in Python from CSV + trained ML models."""
    u = "F" if unit.upper() == "F" else "C"
    live = csv_state.get("live")
    use_live = bool(live and live.get("overview"))
    ov = live["overview"] if use_live else csv_state.get("overview")
    daily = live["daily"] if use_live else csv_state.get("daily", [])

    if not ov:
        return (
            "<!doctype html><html lang='en'><head><meta charset='UTF-8'><title>Stratus Weather — CSV Missing</title>"
            "<link rel='stylesheet' href='/static/styles.css'></head><body><main class='container main-stack'>"
            "<section class='panel panel-pad'><h1>Stratus Weather (CSV Mode)</h1>"
            "<p>No valid rows found in Weather-selected-columns.csv.</p></section></main></body></html>"
        )

    wind_val, wind_unit = format_wind_speed(ov["windSpeedMs"], u)
    press_val, press_unit = format_pressure(ov["pressureHpa"], u)
    compass = wind_degrees_to_compass(ov["windDeg"])
    initial_svg = render_seven_day_svg_chart(
        daily, u, ov["filename"], 0 if use_live else max(0, len(daily) - 1), False
    )

    intervals_source = ov.get("intervals", [])
    if not use_live:
        intervals_source = list(reversed(intervals_source))
    intervals_html = []
    for idx, slot in enumerate(intervals_source):
        lbl = ("Now" if use_live else "Latest") if idx == 0 else slot["timeLabel"]
        intervals_html.append(
            f'<div class="hourly-cell {"is-now" if idx == 0 else ""}" role="listitem">'
            f'<span class="mono muted-xs">{html.escape(lbl)}</span>'
            f'<div class="hourly-icon">{condition_svg(slot["conditionCode"], 20)}</div>'
            f'<span class="mono hourly-temp">{html.escape(format_temp(slot["tempC"], u, False))}</span>'
            f'<span class="mono hourly-pop">{slot["hum"]:.0f}% RH</span>'
            f"</div>"
        )

    ml_section_html = _render_ml_section(ml_report, csv_state.get("realtimeModels"), u)
    dataset_section_html = _render_dataset_section(csv_state, u)

    bootstrap_payload = {
        "available": csv_state.get("available", False),
        "filename": csv_state.get("filename"),
        "totalRows": csv_state.get("totalRows", 0),
        "validRows": csv_state.get("validRows", 0),
        "skippedCount": csv_state.get("skippedCount", 0),
        "startTime": csv_state.get("startTime"),
        "endTime": csv_state.get("endTime"),
        "activeDate": csv_state.get("activeDate"),
        "mode": "live" if use_live else "historical",
        "dates": csv_state.get("dates", []),
        "stats": csv_state.get("stats"),
        "overview": csv_state.get("overview"),
        "alerts": csv_state.get("alerts", []),
        "mlReport": ml_report,
        "realtimeModels": csv_state.get("realtimeModels"),
        "live": live,
        "records": csv_state.get("records", []),
    }
    bootstrap_json = json.dumps(bootstrap_payload).replace("</", "<\\/")

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Stratus Weather — Local CSV Telemetry &amp; ML Forecast</title>
  <meta name="description" content="Pure Python weather telemetry dashboard powered exclusively by local CSV sensor data and Ridge Regression forecasting." />
  <meta name="theme-color" content="#0f172a" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="Stratus" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <link rel="stylesheet" href="/static/styles.css" />
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to main content</a>
  <div id="live-announcer" class="sr-only" aria-live="polite" aria-atomic="true"></div>

  <!-- Top Bar -->
  <header class="topbar">
    <div class="container topbar-inner">
      <a href="#overview" class="brand">Stratus · CSV</a>
      <nav class="nav-links" aria-label="Primary navigation">
        <a href="#overview">Overview</a>
        <a href="#trends">Daily Trend</a>
        <a href="#live-gps-map">Live Map</a>
        <a href="#ml-forecast">ML Forecast</a>
        <a href="#sensor-dataset">Dataset</a>
        <a href="#alerts" id="nav-alerts-link">Alerts</a>
      </nav>
      <div class="topbar-actions">
        <button type="button" id="btn-reload-csv" class="btn-primary">Reload CSV</button>
        <button type="button" id="btn-mobile-menu" class="btn-icon mobile-only" aria-label="Open navigation menu" aria-expanded="false">☰</button>
      </div>
    </div>
    <nav id="mobile-nav" class="mobile-nav hidden" aria-label="Mobile navigation">
      <a href="#overview">Overview</a>
      <a href="#trends">Daily Trend</a>
      <a href="#live-gps-map">Live Map</a>
      <a href="#ml-forecast">ML Forecast</a>
      <a href="#sensor-dataset">Dataset</a>
      <a href="#alerts">Alerts</a>
    </nav>
  </header>

  <!-- Workspace Controls Bar -->
  <section class="toolbar" aria-label="Location search and display controls">
    <div class="container toolbar-inner">
      <form id="location-search-form" class="search-wrap search-form" autocomplete="off">
        <label for="location-search-input" class="sr-only">Enter any city or location for live ML weather</label>
        <input
          id="location-search-input"
          type="text"
          role="combobox"
          aria-expanded="false"
          aria-controls="location-search-listbox"
          aria-autocomplete="list"
          placeholder="Enter any location (e.g. Jaipur, Tokyo, London, New York)..."
          class="search-input"
        />
        <button type="submit" id="btn-location-search" class="btn-outline">Go</button>
        <button type="button" id="btn-location-reset" class="btn-subtle hidden">Reset</button>
        <ul id="location-search-listbox" role="listbox" class="search-listbox hidden"></ul>
      </form>

      <div class="toolbar-controls">
        <div class="segmented" role="group" aria-label="Temperature unit">
          <button type="button" id="btn-unit-c" class="seg-btn {'active' if u == 'C' else ''}" aria-pressed="{'true' if u == 'C' else 'false'}">°C</button>
          <button type="button" id="btn-unit-f" class="seg-btn {'active' if u == 'F' else ''}" aria-pressed="{'true' if u == 'F' else 'false'}">°F</button>
        </div>

        <button type="button" id="btn-theme" class="btn-outline" aria-label="Switch to dark mode" aria-pressed="false">
          Dark
        </button>

        <button type="button" id="btn-a11y" class="btn-outline">
          Accessibility
        </button>
      </div>
    </div>
  </section>

  <main id="main-content" class="container main-stack">
    <div id="severe-alert-banner" role="status" data-testid="severe-alert-banner" class="alert-banner alert-banner-slim hidden">
      <div class="alert-banner-left">
        <span class="alert-dot" aria-hidden="true"></span>
        <span id="severe-banner-title" class="alert-banner-title"></span>
        <span id="severe-banner-body" class="alert-banner-body muted-xs"></span>
      </div>
      <div class="banner-actions">
        <a href="#alerts" class="link-btn">View Alerts</a>
        <button type="button" id="btn-dismiss-banner" class="btn-icon-sm" aria-label="Dismiss alert summary">✕</button>
      </div>
    </div>

    <!-- Row 1: CSV Station Overview -->
    <section id="overview" aria-labelledby="current-weather-heading" class="panel" data-surface="panel">
        <div class="panel-pad">
          <div class="hero-head">
            <div>
              <h1 id="current-weather-heading" class="hero-title">{html.escape(ov['title'])}</h1>
              <p id="hero-meta" class="meta-line" data-muted="true">
                {html.escape(ov['filename'])} · Trained on {int(csv_state['validRows'])} rows · <span class="mono">{html.escape(ov['time'])}</span> · {'Experimental CSV model estimate · not live weather' if use_live else 'Historical CSV Day'}
              </p>
            </div>
            <div class="hero-actions">
              <span class="live-pill mono" id="live-mode-badge">{'MODEL DEMO' if use_live else 'HISTORICAL'}</span>
              <button type="button" id="btn-read-aloud" class="btn-subtle" aria-pressed="false">Read Aloud</button>
            </div>
          </div>

          <div class="hero-readout">
            <div class="hero-temp-group">
              <div id="hero-icon-slot">{condition_svg(ov['conditionCode'], 58)}</div>
              <div>
                <div class="hero-temp-line">
                  <span id="current-temp-value" data-testid="current-temperature" class="mono hero-temp-num">{html.escape(format_temp(ov['tempC'], u, False))}</span>
                  <span id="current-temp-unit" class="mono hero-temp-unit">{u}</span>
                </div>
                <p id="hero-condition-desc" class="hero-desc">{html.escape(ov['conditionLabel'])}</p>
              </div>
            </div>

            <div class="hero-secondary">
              <div id="hero-feels-hl" class="hero-feels-line">
                Dew point <strong class="mono">{html.escape(format_temp(ov['dewPointC'], u))}</strong> ·
                Day High <strong class="mono">{html.escape(format_temp(ov['tempMaxC'], u))}</strong>
                Low <strong class="mono">{html.escape(format_temp(ov['tempMinC'], u))}</strong>
              </div>
              <div id="hero-sun-line" class="mono muted-xs">
                {int(ov['readingCount'])} observations on {html.escape(ov['dateLabel'])} · Latest at {html.escape(ov['timeLabel'])}
              </div>
            </div>
          </div>
        </div>

        <!-- 6-Metric Sensor Grid -->
        <div class="metrics-grid" id="metrics-grid">
          <div class="metric-cell">
            <span class="metric-label" data-muted="true">Wind</span>
            <div class="metric-val"><span class="mono metric-num" id="m-wind-val">{wind_val}</span> <span class="mono metric-unit" id="m-wind-unit">{wind_unit} {html.escape(compass)}</span></div>
            <span class="mono muted-xs" id="m-wind-sub">{ov['windDeg']:.1f}° · Level L{int(ov['windLevel'])}</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label" data-muted="true">Humidity</span>
            <div class="metric-val"><span class="mono metric-num" id="m-hum-val">{ov['humidity']:.1f}</span> <span class="mono metric-unit">%</span></div>
            <span class="mono muted-xs" id="m-hum-sub">Dew point {html.escape(format_temp(ov['dewPointC'], u))}</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label" data-muted="true">Pressure</span>
            <div class="metric-val"><span class="mono metric-num" id="m-pres-val">{press_val}</span> <span class="mono metric-unit" id="m-pres-unit">{press_unit}</span></div>
            <span class="muted-xs" id="m-pres-sub">{'Sensor floor (600 hPa)' if ov['pressureClamped'] else 'Atmospheric reading'}</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label" data-muted="true">Solar (TSR)</span>
            <div class="metric-val"><span class="mono metric-num" id="m-tsr-val">{ov['tsr']:.1f}</span> <span class="metric-unit">W/m²</span></div>
            <span class="muted-xs truncate" id="m-tsr-sub">{int(ov['illumination']):,} lx illumination</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label" data-muted="true">Particulates</span>
            <div class="metric-val"><span class="mono metric-num" id="m-pm25-val">{int(ov['pm2_5'])}</span> <span class="mono metric-unit">µg/m³</span></div>
            <span class="muted-xs" id="m-pm10-sub">PM10: {int(ov['pm10'])} µg/m³</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label" data-muted="true">CO₂ Level</span>
            <div class="metric-val"><span class="mono metric-num" id="m-co2-val">{int(ov['co2'])}</span> <span class="mono metric-unit">ppm</span></div>
            <span class="muted-xs" id="m-co2-sub">{'Elevated (>500)' if ov['co2'] >= 500 else 'Ambient baseline'}</span>
          </div>
        </div>

        <!-- Recent Sensor Intervals -->
        <div class="hourly-section">
          <div class="hourly-head">
            <h2 id="intervals-heading" class="section-subhead">{'Next 24 Hours (Experimental CSV Estimate)' if use_live else f"Recorded Sensor Intervals ({html.escape(ov['dateLabel'])})"}</h2>
            <span id="intervals-sub" class="muted-xs" data-muted="true">{'Predicted hourly conditions from trained CSV Ridge models' if use_live else '10-minute CSV readings (newest first)'}</span>
          </div>
          <div id="hourly-strip" class="hourly-strip" role="list" aria-label="Recent CSV sensor readings">
            {''.join(intervals_html)}
          </div>
        </div>
      </section>

    <!-- Row 2: CSV Model Estimate or Daily CSV Trend -->
    <section id="trends" aria-labelledby="seven-day-heading" class="panel" data-surface="panel">
      <div class="panel-header-wrap">
        <div>
          <h2 id="seven-day-heading" class="panel-title">{'7-Day CSV Model Estimate' if use_live else 'Daily CSV Temperature Trend'}</h2>
          {'<p class="muted-xs">Experimental pattern inferred from historical sensor rows; this is not a city weather forecast.</p>' if use_live else ''}
          <p id="trend-subtitle" class="muted-xs" data-muted="true">{'Predicted highs, lows, and humidity across the next 7 days from trained CSV Ridge models' if use_live else f"Daily highs, lows, and average humidity across {len(daily)} recorded days in {html.escape(ov['filename'])}"}</p>
        </div>
        <div class="trend-controls">
          <div class="chart-legend">
            <span><i class="swatch-high"></i>High</span>
            <span><i class="swatch-low"></i>Low</span>
            <span><i class="swatch-precip"></i>Avg RH %</span>
          </div>
          <div class="segmented" role="group" aria-label="Trend display format">
            <button type="button" id="btn-view-chart" class="seg-btn active" aria-pressed="true">Trend Chart</button>
            <button type="button" id="btn-view-table" class="seg-btn" aria-pressed="false">Data Table</button>
          </div>
        </div>
      </div>

      <div class="panel-pad">
        <div id="trend-chart-container" class="chart-scroll">{initial_svg}</div>
        <div id="trend-table-container" class="table-scroll hidden"></div>
      </div>

      <div class="trend-bottom-grid">
        <div id="daily-rows-list" class="daily-rows"></div>
        <div id="day-detail-inspector" class="day-inspector"></div>
      </div>
    </section>

    <!-- Row 2.5: 100% Offline Real-Time User GPS Trail Map -->
    <section id="live-gps-map" aria-labelledby="gps-map-heading" class="panel" data-surface="panel">
      <div class="panel-header-wrap">
        <div>
          <h2 id="gps-map-heading" class="panel-title">Real-Time User Location Tracker (Offline GPS Map)</h2>
          <p id="gps-map-subtitle" class="muted-xs" data-muted="true">
            Traces your live browser GPS coordinates and movement trail locally with zero external map requests
          </p>
        </div>
        <div class="gps-map-actions">
          <span id="gps-status-pill" class="live-pill mono">READY</span>
          <button type="button" id="btn-gps-start" class="btn-primary">Start Live Trace</button>
          <button type="button" id="btn-gps-stop" class="btn-outline hidden">Stop</button>
          <button type="button" id="btn-gps-center" class="btn-outline">Center</button>
          <button type="button" id="btn-gps-clear" class="btn-subtle">Clear Trail</button>
          <button type="button" id="btn-gps-demo" class="btn-subtle" title="Preview trail if device has no GPS">Demo Walk</button>
        </div>
      </div>

      <div class="gps-canvas-wrap">
        <canvas id="gps-map-canvas" class="gps-canvas" aria-label="Offline real-time GPS coordinate and trail map"></canvas>
        <div class="gps-zoom-pad" aria-label="Map zoom controls">
          <button type="button" id="btn-gps-zoom-in" class="btn-icon-sm gps-zoom-btn" aria-label="Zoom in map">+</button>
          <button type="button" id="btn-gps-zoom-out" class="btn-icon-sm gps-zoom-btn" aria-label="Zoom out map">−</button>
        </div>
        <div id="gps-overlay-hint" class="gps-overlay-hint mono muted-xs">
          Click "Start Live Trace" to plot your real-time GPS location &amp; path (drag to pan, scroll/buttons to zoom).
        </div>
      </div>

      <div class="metrics-grid gps-metrics-grid">
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Coordinates</span>
          <div class="metric-val"><span class="mono metric-num gps-coord-num" id="gps-coords-val">—</span></div>
          <span class="mono muted-xs" id="gps-last-fix">Waiting for GPS fix</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">GPS Accuracy</span>
          <div class="metric-val"><span class="mono metric-num" id="gps-acc-val">—</span> <span class="mono metric-unit">m</span></div>
          <span class="mono muted-xs" id="gps-alt-sub">Altitude —</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Speed &amp; Heading</span>
          <div class="metric-val"><span class="mono metric-num" id="gps-speed-val">0.0</span> <span class="mono metric-unit" id="gps-heading-unit">km/h</span></div>
          <span class="mono muted-xs" id="gps-bearing-sub">Heading —</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Distance Traveled</span>
          <div class="metric-val"><span class="mono metric-num" id="gps-dist-val">0</span> <span class="mono metric-unit" id="gps-dist-unit">m</span></div>
          <span class="mono muted-xs" id="gps-points-sub">0 waypoints logged</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Map Scale</span>
          <div class="metric-val"><span class="mono metric-num" id="gps-scale-val">500</span> <span class="mono metric-unit" id="gps-scale-unit">m</span></div>
          <span class="mono muted-xs" id="gps-grid-sub">Offline graticule</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Local Clock</span>
          <div class="metric-val"><span class="mono metric-num" id="gps-clock-val">—</span></div>
          <span class="mono muted-xs" id="gps-mode-sub">Geolocation API</span>
        </div>
      </div>
    </section>

    <!-- Row 3: Pure-Python Ridge Regression ML Forecaster -->
    {ml_section_html}

    <!-- Row 4: Full CSV Sensor Dataset Explorer -->
    {dataset_section_html}

    <!-- Row 5: Organized Advisories & Threshold Rules -->
    <section id="alerts" aria-labelledby="alerts-heading" class="panel" data-surface="panel">
      <div class="panel-header-wrap">
        <div>
          <h2 id="alerts-heading" class="panel-title">Advisories &amp; Alert Rules</h2>
          <p id="alerts-subtitle" class="muted-xs" data-muted="true">Threshold notifications for the active location &amp; CSV ML forecast</p>
        </div>
        <div class="hero-actions">
          <div class="segmented" role="group" aria-label="Filter alerts by severity">
            <button type="button" class="seg-btn active alert-filter-btn" data-filter="all" aria-pressed="true">All</button>
            <button type="button" class="seg-btn alert-filter-btn" data-filter="warning" aria-pressed="false">Warnings</button>
            <button type="button" class="seg-btn alert-filter-btn" data-filter="advisory" aria-pressed="false">Advisories</button>
          </div>
          <button type="button" id="btn-test-alert" class="btn-subtle">Test Toast</button>
        </div>
      </div>

      <div class="alerts-grid">
        <div class="panel-pad">
          <div class="alerts-col-head">
            <h3 id="active-alerts-count" class="section-subhead">Active Advisories (0)</h3>
            <span id="alerts-summary-chip" class="muted-xs mono"></span>
          </div>
          <div id="active-alerts-list" class="alerts-list"></div>
          <div id="alert-history-wrap" class="alert-history hidden">
            <div class="alerts-col-head">
              <h3 class="section-subhead">Recent Notifications</h3>
              <button type="button" id="btn-clear-history" class="link-btn">Clear</button>
            </div>
            <ul id="alert-history-list" data-testid="alert-history-list" class="history-list"></ul>
          </div>
        </div>

        <div class="panel-pad alerts-rules-col">
          <div class="alerts-col-head">
            <h3 class="section-subhead">Threshold Rules</h3>
            <button type="button" id="btn-reset-rules" class="link-btn">Reset Defaults</button>
          </div>
          <p class="muted-xs" data-muted="true">Customize when warnings and advisories appear.</p>

          <div class="rules-stack">
            <label class="toggle-row">
              <span>
                <strong>CSV Sensor Advisories</strong>
                <small class="muted-xs block">High temp, elevated PM2.5/CO₂, and sensor floor warnings</small>
              </span>
              <input type="checkbox" id="rule-official" checked />
            </label>

            <div class="range-row">
              <div class="range-head">
                <label for="rule-wind">High Wind Threshold</label>
                <span id="rule-wind-val" class="mono">10 km/h</span>
              </div>
              <input id="rule-wind" type="range" min="2" max="30" step="1" value="10" />
            </div>

            <div class="range-row">
              <div class="range-head">
                <label for="rule-heat">Extreme Heat Alert Above</label>
                <span id="rule-heat-val" class="mono">35°C</span>
              </div>
              <input id="rule-heat" type="range" min="25" max="45" step="1" value="35" />
            </div>

            <div class="range-row">
              <div class="range-head">
                <label for="rule-freeze">Low Temperature Below</label>
                <span id="rule-freeze-val" class="mono">25°C</span>
              </div>
              <input id="rule-freeze" type="range" min="0" max="30" step="1" value="25" />
            </div>

            <div class="range-row">
              <div class="range-head">
                <label for="rule-pm25">PM2.5 Particulate Threshold</label>
                <span id="rule-pm25-val" class="mono">55 µg/m³</span>
              </div>
              <input id="rule-pm25" type="range" min="15" max="150" step="5" value="55" />
            </div>
          </div>
        </div>
      </div>
    </section>
  </main>

  <footer class="footer">
    <div class="container footer-inner">
      <p>Stratus Weather · Pure Python CSV-only dashboard (no external APIs) powered by {html.escape(ov['filename'])}.</p>
      <div class="footer-links">
        <button type="button" id="btn-footer-a11y" class="link-btn">Accessibility</button>
        <a href="#ml-forecast">ML Forecast</a>
        <a href="#sensor-dataset">Dataset</a>
      </div>
    </div>
  </footer>

  <!-- Alert Toast -->
  <div id="alert-toast" role="alert" aria-live="assertive" data-testid="alert-toast" class="toast hidden">
    <div class="toast-body">
      <strong id="toast-title"></strong>
      <p id="toast-desc"></p>
      <span id="toast-meta" class="mono muted-xs"></span>
    </div>
    <button type="button" id="btn-dismiss-toast" class="btn-icon-sm" aria-label="Dismiss weather alert notification">✕</button>
  </div>

  <!-- Accessibility Drawer -->
  <div id="a11y-drawer" role="dialog" aria-modal="true" aria-labelledby="a11y-drawer-title" class="drawer-backdrop hidden">
    <div class="drawer-panel">
      <div class="drawer-head">
        <div>
          <h2 id="a11y-drawer-title" class="section-subhead">Display &amp; Accessibility</h2>
          <p class="muted-xs">Tailor legibility, motion, and text scale</p>
        </div>
        <button type="button" id="btn-close-a11y" class="btn-icon-sm" aria-label="Close accessibility settings">✕</button>
      </div>

      <div class="drawer-body">
        <h3 class="drawer-label">Visual &amp; Cognitive Accessibility</h3>
        <div class="rules-stack">
          <label class="toggle-row">
            <span>
              <strong>High Contrast Mode</strong>
              <small class="muted-xs block">Boosts border contrast, text legibility, and chart stroke patterns</small>
            </span>
            <input type="checkbox" id="a11y-hc" />
          </label>

          <label class="toggle-row">
            <span>
              <strong>Reduce Motion</strong>
              <small class="muted-xs block">Disables smooth scrolling and UI transition animations</small>
            </span>
            <input type="checkbox" id="a11y-motion" />
          </label>

          <label class="toggle-row">
            <span>
              <strong>Default to Accessible Data Table</strong>
              <small class="muted-xs block">Show structured daily table rows instead of SVG chart by default</small>
            </span>
            <input type="checkbox" id="a11y-table" />
          </label>

          <div>
            <span class="field-label">Text Size Scale</span>
            <div class="scale-grid" role="radiogroup" aria-label="Text size scale">
              <button type="button" class="scale-btn active" role="radio" aria-checked="true" data-scale="standard">Standard (100%)</button>
              <button type="button" class="scale-btn" role="radio" aria-checked="false" data-scale="large">Large (112%)</button>
              <button type="button" class="scale-btn" role="radio" aria-checked="false" data-scale="xlarge">Extra Large (125%)</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <script id="stratus-bootstrap" type="application/json">{bootstrap_json}</script>
  <script src="/static/app.js" defer></script>
  <script src="/static/gps_map.js" defer></script>
</body>
</html>
"""

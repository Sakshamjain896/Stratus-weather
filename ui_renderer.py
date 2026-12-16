"""Pure Python HTML Renderer for STRATUS Offline Meteorological Intelligence System."""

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
    if code in ("clear", "hot"):
        return (
            f'<svg width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
            f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="wx-icon wx-sun" aria-hidden="true">'
            f'<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/>'
            f'<path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/>'
            f'<path d="M2 12h2"/><path d="M20 12h2"/>'
            f'<path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>'
        )
    if code == "clear-night":
        return (
            f'<svg width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
            f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="wx-icon wx-cloud" aria-hidden="true">'
            f'<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>'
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


def _render_ml_section(ml_report: dict[str, Any] | None, u: str) -> str:
    if not ml_report or not ml_report.get("available"):
        return (
            '<section id="ml-forecast" aria-labelledby="ml-heading" class="panel" data-surface="panel">'
            '<div class="panel-header-wrap"><div><h2 id="ml-heading" class="panel-title">Multi-Model Walk-Forward Evaluation</h2>'
            '<p class="muted-xs" id="ml-subtitle">Insufficient continuous observations in active dataset to train horizon models.</p>'
            '</div></div><div id="ml-dynamic-body"></div></section>'
        )

    summary = ml_report.get("summary") or []
    evals = ml_report.get("evaluations") or {}
    tem_1h = (evals.get("tem") or {}).get("1") or {}
    leaderboard = tem_1h.get("leaderboard") or []
    held_out = ml_report.get("heldOutStationValidation") or {}

    summary_rows = []
    for row in summary:
        summary_rows.append(
            "<tr>"
            f'<td class="mono">{html.escape(str(row["target"]))}</td>'
            f'<td class="num mono">+{int(row["horizonHours"])}h</td>'
            f'<td class="mono"><strong>{html.escape(str(row["selectedModel"]))}</strong></td>'
            f'<td class="num mono">{row["mae"]:.3f}</td>'
            f'<td class="num mono">{row["rmse"]:.3f}</td>'
            f'<td class="num mono">{row["bias"]:+.3f}</td>'
            f'<td class="num mono">±{row["pi80HalfWidth"]:.2f} ({row["pi80CoveragePct"]:.1f}%)</td>'
            f'<td class="num mono">{row["improvementVsPersistencePct"]:+.1f}%</td>'
            "</tr>"
        )

    lb_rows = []
    for r in leaderboard:
        sel_tag = ' <span class="badge-chip mono">SELECTED</span>' if r.get("selected") else ""
        lb_rows.append(
            f'<tr class="{"is-selected" if r.get("selected") else ""}">'
            f'<td class="mono">{html.escape(str(r["modelName"]))}{sel_tag}</td>'
            f'<td class="num mono">{r["valMae"]:.3f}</td>'
            f'<td class="num mono">{r["mae"]:.3f}</td>'
            f'<td class="num mono">{r["rmse"]:.3f}</td>'
            f'<td class="num mono">{r["bias"]:+.3f}</td>'
            f'<td class="num mono">{r["pi80CoveragePct"]:.1f}%</td>'
            f'<td class="num mono">{r["improvementVsPersistencePct"]:+.1f}%</td>'
            "</tr>"
        )

    held_note = (
        f"Held-out station spatial MAE: {held_out['spatialMaeC']}°C across {held_out['evaluatedStations']} located stations."
        if held_out.get("available")
        else html.escape(str(held_out.get("reason") or "Held-out station testing inactive (single/unlocated dataset)."))
    )

    return f"""
    <section id="ml-forecast" aria-labelledby="ml-heading" class="panel" data-surface="panel">
      <div class="panel-header-wrap">
        <div>
          <h2 id="ml-heading" class="panel-title">Multi-Model Chronological Walk-Forward Benchmarks</h2>
          <p id="ml-subtitle" class="muted-xs" data-muted="true">
            Dataset: {html.escape(str(ml_report.get('datasetName')))} · {int(ml_report.get('trainedRows', 0))} rows · Simplicity-preserving selection · {held_note}
          </p>
        </div>
        <span class="badge-chip mono" id="ml-heldout-chip">{'Multi-Station Active' if held_out.get('available') else 'Single/Unlocated Station'}</span>
      </div>

      <div id="ml-dynamic-body">
        <div class="panel-pad" style="padding-bottom:0.25rem">
          <h3 class="section-subhead">+1h Temperature Model Leaderboard (Chronological Holdout Test)</h3>
        </div>
        <div class="table-scroll dataset-table-wrap">
          <table class="forecast-table dataset-table" aria-label="Model benchmark leaderboard for +1h temperature">
            <thead>
              <tr>
                <th>Model Family</th>
                <th class="num">Walk-Fwd Val MAE</th>
                <th class="num">Test MAE (°C)</th>
                <th class="num">Test RMSE (°C)</th>
                <th class="num">Mean Bias (°C)</th>
                <th class="num">80% PI Cov</th>
                <th class="num">vs Persistence</th>
              </tr>
            </thead>
            <tbody id="ml-leaderboard-body">{''.join(lb_rows)}</tbody>
          </table>
        </div>

        <div class="panel-pad" style="padding-bottom:0.25rem">
          <h3 class="section-subhead">Selected Models Across Supported Variables &amp; Horizons (+1h, +6h, +12h, +24h)</h3>
        </div>
        <div class="table-scroll dataset-table-wrap">
          <table class="forecast-table dataset-table" aria-label="Selected best models across variables and horizons">
            <thead>
              <tr>
                <th>Variable</th>
                <th class="num">Horizon</th>
                <th>Selected Model</th>
                <th class="num">Test MAE</th>
                <th class="num">Test RMSE</th>
                <th class="num">Bias</th>
                <th class="num">80% PI (± / Cov)</th>
                <th class="num">vs Persistence</th>
              </tr>
            </thead>
            <tbody id="ml-horizon-summary-body">{''.join(summary_rows)}</tbody>
          </table>
        </div>
      </div>
    </section>
    """


def _render_warehouse_quality_section(state: dict[str, Any]) -> str:
    q = state.get("quality") or {}
    reqs = state.get("additionalDatasetRequirements") or []
    ds_list = state.get("warehouseDatasets") or []

    lim_items = "".join(f"<li>{html.escape(str(item))}</li>" for item in (q.get("limitations") or []))
    req_rows = "".join(
        "<tr>"
        f"<td><strong>{html.escape(r['source'])}</strong></td>"
        f"<td class='mono'>{html.escape(r['dataType'])}</td>"
        f"<td>{html.escape(r['coverageNeeded'])}</td>"
        f"<td>{html.escape(r['variables'])}</td>"
        f"<td>{html.escape(r['ingestion'])}</td>"
        "</tr>"
        for r in reqs
    )
    ds_options = "".join(
        f'<option value="{html.escape(d["station"]["stationId"], quote=True)}" '
        f'{"selected" if d["station"]["stationId"] == state.get("activeDatasetId") else ""}>'
        f'{html.escape(d["filename"])} ({int(d["validRows"])} rows · Q:{d["quality"]["qualityScore"]}/100)</option>'
        for d in ds_list
    )

    sc = q.get("seasonalCoverage") or {}
    samp = q.get("sampling") or {}
    anom = q.get("anomalies") or {}
    geo = q.get("geographicCoverage") or {}

    return f"""
    <section id="warehouse-quality" aria-labelledby="wq-heading" class="panel" data-surface="panel">
      <div class="panel-header-wrap">
        <div>
          <h2 id="wq-heading" class="panel-title">Local Data Warehouse &amp; Data Quality Intelligence</h2>
          <p class="muted-xs" data-muted="true">
            Raw source files are preserved separately from cleaned warehouse records · Zero external APIs
          </p>
        </div>
        <div class="dataset-controls">
          <label for="warehouse-dataset-select" class="sr-only">Active warehouse dataset</label>
          <select id="warehouse-dataset-select" class="dataset-select">{ds_options}</select>
        </div>
      </div>

      <div class="metrics-grid" id="quality-metrics-grid">
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Quality Score</span>
          <div class="metric-val"><span class="mono metric-num" id="dq-score">{q.get('qualityScore', 0):.1f}</span> <span class="mono metric-unit">/100 ({html.escape(str(q.get('grade', 'Unknown')))})</span></div>
          <span class="mono muted-xs" id="dq-rows">{int(q.get('validRows', 0))} valid / {int(q.get('totalRawRows', 0))} raw rows</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Geographic Coverage</span>
          <div class="metric-val"><span class="mono metric-num" style="font-size:1.1rem" id="dq-geo-status">{html.escape(str(geo.get('status', 'Unlocated')))}</span></div>
          <span class="mono muted-xs" id="dq-geo-sub">{html.escape(str(geo.get('summary', '')))}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Seasonal Coverage</span>
          <div class="metric-val"><span class="mono metric-num" id="dq-months">{int(sc.get('monthCount', 0))}</span> <span class="mono metric-unit">/12 months</span></div>
          <span class="mono muted-xs" id="dq-months-sub">Winter: {'Yes' if sc.get('winterCovered') else 'No'} · Months: {html.escape(str(sc.get('monthsCovered', [])))}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Sampling &amp; Gaps</span>
          <div class="metric-val"><span class="mono metric-num" id="dq-interval">{samp.get('medianIntervalMin') if samp.get('medianIntervalMin') is not None else '—'}</span> <span class="mono metric-unit">min</span></div>
          <span class="mono muted-xs" id="dq-gaps-sub">Max gap {samp.get('maxGapHours', 0)}h · {int(samp.get('irregularCount', 0))} irregular</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Sensor Anomalies</span>
          <div class="metric-val"><span class="mono metric-num" id="dq-floor">{int(anom.get('pressureFloorCount', 0))}</span> <span class="mono metric-unit">floor rows</span></div>
          <span class="mono muted-xs" id="dq-dup-sub">Dups: {int(q.get('duplicateTimestamps', 0))} · Empty: {int(q.get('emptyCoreRows', 0))}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Missing Variables</span>
          <div class="metric-val"><span class="mono metric-num" id="dq-missing-cnt">{len(q.get('missingColumns', []))}</span> <span class="mono metric-unit">absent</span></div>
          <span class="mono muted-xs truncate" id="dq-missing-sub">{html.escape(', '.join(q.get('missingColumns', [])[:3])) or 'All core fields present'}</span>
        </div>
      </div>

      <div class="panel-pad quality-split">
        <div>
          <h3 class="section-subhead">Detected Limitations &amp; Coverage Diagnostics</h3>
          <ul id="dq-limitations-list" class="limitations-list">{lim_items}</ul>
        </div>

        <form id="warehouse-import-form" class="import-box">
          <h3 class="section-subhead">Import Local Dataset into Warehouse (Offline)</h3>
          <p class="muted-xs">Add manually downloaded CSV, JSON, or Parquet station files into <code>data/raw/</code>.</p>
          <div class="import-grid">
            <input type="file" id="import-file-input" accept=".csv,.json,.parquet" class="dataset-search" required />
            <input type="text" id="import-station-name" placeholder="Station Name (e.g. Patiala IMD)" class="dataset-search" />
            <input type="number" step="0.0001" id="import-lat" placeholder="Latitude (e.g. 30.3398)" class="dataset-search" />
            <input type="number" step="0.0001" id="import-lon" placeholder="Longitude (e.g. 76.3869)" class="dataset-search" />
            <input type="number" step="1" id="import-elev" placeholder="Elevation m (e.g. 251)" class="dataset-search" />
            <input type="text" id="import-tz" placeholder="IANA Timezone (e.g. Asia/Kolkata)" class="dataset-search" />
          </div>
          <div style="display:flex;gap:0.6rem;align-items:center;margin-top:0.6rem">
            <button type="submit" class="btn-primary" id="btn-import-dataset">Import to Warehouse</button>
            <span id="import-status-msg" class="mono muted-xs"></span>
          </div>
        </form>
      </div>

      <div class="panel-pad" style="padding-top:0">
        <h3 class="section-subhead" style="margin-bottom:0.5rem">Additional Historical Datasets Required for Full Regional Coverage (Manual Download Only)</h3>
        <div class="table-scroll dataset-table-wrap">
          <table class="forecast-table dataset-table" aria-label="Recommended offline meteorological datasets">
            <thead>
              <tr>
                <th>Dataset Source</th>
                <th>Data Type</th>
                <th>Coverage Needed (e.g. Rajpura / Punjab)</th>
                <th>Variables</th>
                <th>Offline Ingestion</th>
              </tr>
            </thead>
            <tbody>{req_rows}</tbody>
          </table>
        </div>
      </div>
    </section>
    """


def _render_dataset_section(state: dict[str, Any], u: str) -> str:
    if not state.get("available") or not state.get("stats"):
        return (
            '<section id="sensor-dataset" aria-labelledby="dataset-heading" class="panel" data-surface="panel">'
            '<div class="panel-header-wrap"><div><h2 id="dataset-heading" class="panel-title">Warehouse Observation Explorer</h2>'
            '<p class="muted-xs">No valid records in warehouse.</p></div></div></section>'
        )

    st = state["stats"]
    fname = html.escape(str(state["filename"]))
    valid_n = int(state["validRows"])
    total_n = int(state["totalRows"])
    skipped_n = int(state.get("skippedCount", 0))
    start_t = html.escape(str(state.get("startTime", "")))
    end_t = html.escape(str(state.get("endTime", "")))
    records = state.get("records", [])

    initial_chart_svg = render_dataset_svg_chart(records, unit=u, title=fname, high_contrast=False)
    date_options = [f'<option value="all">All Dates ({valid_n} rows)</option>']
    for d in state.get("dates", []):
        d_iso = html.escape(str(d["dateIso"]), quote=True)
        d_lbl = html.escape(str(d["label"]))
        date_options.append(f'<option value="{d_iso}">{d_lbl} ({int(d["count"])})</option>')

    w_avg_val, w_unit = format_wind_speed(st.get("windAvgMs"), u)
    w_max_val, _ = format_wind_speed(st.get("windMaxMs"), u)
    p_avg_val, p_unit = format_pressure(st.get("pressureAvgHpa"), u)

    page_size = 15
    initial_rows = list(reversed(records))[:page_size]
    total_pages = max(1, (len(records) + page_size - 1) // page_size)
    row_html: list[str] = []
    for r in initial_rows:
        p_note = " (floor)" if (r.get("pressure") is not None and not r.get("pressureValid", True)) else ""
        p_disp_v, p_disp_u = format_pressure(r.get("pressure"), u)
        ws_disp_v, ws_disp_u = format_wind_speed(r.get("wind_speed"), u)
        hum_txt = f"{r['hum']:.1f}%" if r.get("hum") is not None else "—"
        co2_txt = f"{int(r['co2'])} ppm" if r.get("co2") is not None else "—"
        pm_txt = f"{r['pm2_5']} / {r.get('pm10', '—')}" if r.get("pm2_5") is not None else "—"
        il_txt = f"{int(r['illumination']):,} lx" if r.get("illumination") is not None else "—"
        tsr_txt = f"{r['tsr']:.1f} W/m²" if r.get("tsr") is not None else "—"
        dir_txt = (
            f"{html.escape(str(r.get('wind_direction') or ''))} ({r['wind_direction_angle']:.1f}°)"
            if r.get("wind_direction_angle") is not None
            else (html.escape(str(r.get("wind_direction") or "—")))
        )
        row_html.append(
            "<tr>"
            f'<td class="mono">{html.escape(r["time"])}</td>'
            f'<td class="num mono">{html.escape(format_temp(r.get("tem"), u))}</td>'
            f'<td class="num mono">{hum_txt}</td>'
            f'<td class="num mono">{co2_txt}</td>'
            f'<td class="num mono">{pm_txt}</td>'
            f'<td class="num mono">{il_txt}</td>'
            f'<td class="num mono">{tsr_txt}</td>'
            f'<td class="num mono">{html.escape(p_disp_v)} {html.escape(p_disp_u)}{p_note}</td>'
            f'<td class="num mono">{html.escape(ws_disp_v)} {html.escape(ws_disp_u)}</td>'
            f'<td class="mono">{dir_txt}</td>'
            f'<td class="num mono">{html.escape(format_temp(r.get("dew_point"), u))}</td>'
            "</tr>"
        )

    skipped_note = f" · {skipped_n} incomplete/duplicate row(s) excluded" if skipped_n > 0 else ""

    return f"""
    <section id="sensor-dataset" aria-labelledby="dataset-heading" class="panel" data-surface="panel">
      <div class="panel-header-wrap">
        <div>
          <h2 id="dataset-heading" class="panel-title">Warehouse Observation Explorer ({fname})</h2>
          <p id="dataset-subtitle" class="muted-xs" data-muted="true">
            {valid_n:,} valid observations out of {total_n:,} raw rows · {start_t} to {end_t}{skipped_note}
          </p>
        </div>
        <div class="dataset-controls">
          <label for="dataset-search-input" class="sr-only">Filter rows</label>
          <input id="dataset-search-input" type="text" placeholder="Filter time or wind..." class="dataset-search" />
          <label for="dataset-date-select" class="sr-only">Filter dataset by date</label>
          <select id="dataset-date-select" class="dataset-select">{''.join(date_options)}</select>
          <button type="button" id="btn-dataset-sort" class="btn-outline" data-sort="desc">Newest First</button>
        </div>
      </div>

      <div class="metrics-grid" id="dataset-stats-grid">
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Observed Temp Avg</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-temp-avg">{html.escape(format_temp(st.get('tempAvgC'), u, False))}</span> <span class="mono metric-unit" id="ds-temp-unit">{u}</span></div>
          <span class="mono muted-xs" id="ds-temp-range">Min {html.escape(format_temp(st.get('tempMinC'), u))} · Max {html.escape(format_temp(st.get('tempMaxC'), u))}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Humidity Avg</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-hum-avg">{f"{st['humAvg']:.1f}" if st.get('humAvg') is not None else '—'}</span> <span class="mono metric-unit">%</span></div>
          <span class="mono muted-xs" id="ds-hum-range">Min {st.get('humMin', '—')}% · Max {st.get('humMax', '—')}%</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Particulates (PM2.5)</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-pm25-avg">{f"{st['pm25Avg']:.1f}" if st.get('pm25Avg') is not None else '—'}</span> <span class="mono metric-unit">µg/m³</span></div>
          <span class="mono muted-xs" id="ds-pm-sub">Peak PM2.5 {st.get('pm25Max', '—')} · PM10 avg {st.get('pm10Avg', '—')}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">CO₂ Concentration</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-co2-avg">{st.get('co2Avg') if st.get('co2Avg') is not None else '—'}</span> <span class="mono metric-unit">ppm</span></div>
          <span class="mono muted-xs" id="ds-co2-range">Min {st.get('co2Min', '—')} · Max {st.get('co2Max', '—')} ppm</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Solar Radiation (TSR)</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-tsr-avg">{f"{st['tsrAvg']:.1f}" if st.get('tsrAvg') is not None else '—'}</span> <span class="mono metric-unit">W/m²</span></div>
          <span class="mono muted-xs" id="ds-solar-sub">Max {st.get('tsrMax', '—')} W/m² · {f"{int(st['illumMax']):,}" if st.get('illumMax') is not None else '—'} lx</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Wind &amp; Valid Pressure</span>
          <div class="metric-val"><span class="mono metric-num" id="ds-wind-avg">{html.escape(w_avg_val)}</span> <span class="mono metric-unit" id="ds-wind-unit">{html.escape(w_unit)} {html.escape(str(st.get('dominantWindDir') or ''))}</span></div>
          <span class="mono muted-xs" id="ds-press-sub">Max {html.escape(w_max_val)} {html.escape(w_unit)} · {html.escape(p_avg_val)} {html.escape(p_unit)}</span>
        </div>
      </div>

      <div class="panel-pad dataset-chart-wrap">
        <div class="dataset-chart-head">
          <span class="section-subhead">Historical Temperature &amp; Humidity Series</span>
          <div class="chart-legend" style="display:flex">
            <span><i class="swatch-high"></i>Temp (°{u})</span>
            <span><i class="swatch-low"></i>Humidity (%)</span>
          </div>
        </div>
        <div id="dataset-chart-container" class="chart-scroll">{initial_chart_svg}</div>
      </div>

      <div class="table-scroll dataset-table-wrap">
        <table class="forecast-table dataset-table" aria-label="Warehouse observation rows">
          <thead>
            <tr>
              <th>Timestamp</th>
              <th class="num">Temp</th>
              <th class="num">Hum</th>
              <th class="num">CO₂</th>
              <th class="num">PM2.5 / PM10</th>
              <th class="num">Illumination</th>
              <th class="num">Solar (TSR)</th>
              <th class="num">Pressure</th>
              <th class="num">Wind Speed</th>
              <th>Direction</th>
              <th class="num">Dew Point</th>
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


def render_dashboard_html(state: dict[str, Any], unit: str = "C") -> str:
    u = "F" if unit.upper() == "F" else "C"
    ov = state.get("historicalOverview")
    daily = state.get("dates") or []

    if not state.get("available") or not ov:
        return (
            "<!doctype html><html lang='en'><head><meta charset='UTF-8'><title>Stratus — Warehouse Empty</title>"
            "<link rel='stylesheet' href='/static/styles.css'></head><body><main class='container main-stack'>"
            "<section class='panel panel-pad'><h1>Stratus Meteorological System</h1>"
            "<p>No valid local datasets found in the warehouse.</p></section></main></body></html>"
        )

    wind_val, wind_unit = format_wind_speed(ov.get("windSpeedMs"), u)
    press_val, press_unit = format_pressure(ov.get("pressureHpa"), u)
    compass = wind_degrees_to_compass(ov.get("windDeg"))
    initial_svg = render_seven_day_svg_chart(daily, u, ov["filename"], max(0, len(daily) - 1), False)

    intervals_html = []
    for idx, slot in enumerate(reversed(ov.get("intervals", []))):
        lbl = "Latest" if idx == 0 else slot["timeLabel"]
        hum_s = f"{slot['hum']:.0f}% RH" if slot.get("hum") is not None else "—"
        intervals_html.append(
            f'<div class="hourly-cell {"is-now" if idx == 0 else ""}" role="listitem">'
            f'<span class="mono muted-xs">{html.escape(lbl)}</span>'
            f'<span class="mono hourly-temp">{html.escape(format_temp(slot.get("tempC"), u, False))}</span>'
            f'<span class="mono hourly-pop">{hum_s}</span>'
            f"</div>"
        )

    ml_section_html = _render_ml_section(state.get("mlReport"), u)
    wq_section_html = _render_warehouse_quality_section(state)
    dataset_section_html = _render_dataset_section(state, u)

    bootstrap_json = json.dumps(state).replace("</", "<\\/")

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>STRATUS — Offline Data-Driven Meteorological Intelligence</title>
  <meta name="description" content="Independent offline meteorological intelligence system powered exclusively by local datasets, atmospheric physics validation, and CPU machine learning." />
  <meta name="theme-color" content="#0f172a" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <link rel="stylesheet" href="/static/styles.css" />
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to main content</a>
  <div id="live-announcer" class="sr-only" aria-live="polite" aria-atomic="true"></div>

  <header class="topbar">
    <div class="container topbar-inner">
      <a href="#overview" class="brand">STRATUS · Offline Met</a>
      <nav class="nav-links" aria-label="Primary navigation">
        <a href="#overview">Overview</a>
        <a href="#trends">Daily Trend</a>
        <a href="#offline-map">Offline Map</a>
        <a href="#ml-forecast">ML Benchmarks</a>
        <a href="#warehouse-quality">Warehouse &amp; Quality</a>
        <a href="#sensor-dataset">Dataset</a>
        <a href="#alerts" id="nav-alerts-link">Advisories</a>
      </nav>
      <div class="topbar-actions">
        <button type="button" id="btn-reload-csv" class="btn-primary">Reload Warehouse</button>
        <button type="button" id="btn-mobile-menu" class="btn-icon mobile-only" aria-label="Open navigation menu" aria-expanded="false">☰</button>
      </div>
    </div>
    <nav id="mobile-nav" class="mobile-nav hidden" aria-label="Mobile navigation">
      <a href="#overview">Overview</a>
      <a href="#trends">Daily Trend</a>
      <a href="#offline-map">Offline Map</a>
      <a href="#ml-forecast">ML Benchmarks</a>
      <a href="#warehouse-quality">Warehouse &amp; Quality</a>
      <a href="#sensor-dataset">Dataset</a>
      <a href="#alerts">Advisories</a>
    </nav>
  </header>

  <section class="toolbar" aria-label="Offline location search and display controls">
    <div class="container toolbar-inner">
      <form id="location-search-form" class="search-wrap search-form" autocomplete="off">
        <label for="location-search-input" class="sr-only">Search offline city gazetteer</label>
        <input
          id="location-search-input"
          type="text"
          role="combobox"
          aria-expanded="false"
          aria-controls="location-search-listbox"
          aria-autocomplete="list"
          placeholder="Search offline gazetteer (e.g. Rajpura, Patiala, New Delhi, London)..."
          class="search-input"
        />
        <button type="submit" id="btn-location-search" class="btn-outline">Go</button>
        <button type="button" id="btn-use-gps" class="btn-outline" title="Match nearest city using browser GPS offline">Use GPS</button>
        <button type="button" id="btn-location-reset" class="btn-subtle hidden">Reset</button>
        <ul id="location-search-listbox" role="listbox" class="search-listbox hidden"></ul>
      </form>

      <div class="toolbar-controls">
        <div class="segmented" role="group" aria-label="Temperature unit">
          <button type="button" id="btn-unit-c" class="seg-btn {'active' if u == 'C' else ''}" aria-pressed="{'true' if u == 'C' else 'false'}">°C</button>
          <button type="button" id="btn-unit-f" class="seg-btn {'active' if u == 'F' else ''}" aria-pressed="{'true' if u == 'F' else 'false'}">°F</button>
        </div>
        <button type="button" id="btn-theme" class="btn-outline" aria-label="Switch to dark mode" aria-pressed="false">Dark</button>
        <button type="button" id="btn-a11y" class="btn-outline">Accessibility</button>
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
        <a href="#alerts" class="link-btn">View Advisories</a>
        <button type="button" id="btn-dismiss-banner" class="btn-icon-sm" aria-label="Dismiss advisory banner">✕</button>
      </div>
    </div>

    <!-- Row 1: Transparent Current Weather Estimate / Coverage Card -->
    <section id="overview" aria-labelledby="current-weather-heading" class="panel" data-surface="panel">
      <div class="panel-pad">
        <div class="hero-head">
          <div>
            <h1 id="current-weather-heading" class="hero-title">{html.escape(ov['title'])}</h1>
            <p id="hero-meta" class="meta-line" data-muted="true">
              Origin: Historical Observation · Dataset: {html.escape(ov['filename'])} · Station coords: Unlocated · Last obs: {html.escape(ov['time'])}
            </p>
          </div>
          <div class="hero-actions">
            <span class="origin-pill mono" id="origin-mode-badge">Historical Observation</span>
            <button type="button" id="btn-read-aloud" class="btn-subtle" aria-pressed="false">Read Aloud</button>
          </div>
        </div>

        <div id="insufficient-coverage-panel" class="coverage-callout hidden"></div>

        <div id="hero-readout-wrap" class="hero-readout">
          <div class="hero-temp-group">
            <div id="hero-icon-slot">{condition_svg(ov['conditionCode'], 58)}</div>
            <div>
              <div class="hero-temp-line">
                <span id="current-temp-value" data-testid="current-temperature" class="mono hero-temp-num">{html.escape(format_temp(ov.get('tempC'), u, False))}</span>
                <span id="current-temp-unit" class="mono hero-temp-unit">{u}</span>
              </div>
              <p id="hero-condition-desc" class="hero-desc">{html.escape(ov['conditionLabel'])}</p>
            </div>
          </div>

          <div class="hero-secondary">
            <div id="hero-feels-hl" class="hero-feels-line">
              Dew point <strong class="mono">{html.escape(format_temp(ov.get('dewPointC'), u))}</strong> ·
              Day High <strong class="mono">{html.escape(format_temp(ov.get('tempMaxC'), u))}</strong>
              Low <strong class="mono">{html.escape(format_temp(ov.get('tempMinC'), u))}</strong>
            </div>
            <div id="hero-sun-line" class="mono muted-xs">
              {int(ov['readingCount'])} observations on {html.escape(ov['dateLabel'])} · Latest at {html.escape(ov['timeLabel'])}
            </div>
            <div id="hero-transparency-line" class="mono muted-xs" style="margin-top:0.25rem"></div>
          </div>
        </div>
      </div>

      <div id="astronomy-strip" class="astronomy-strip hidden"></div>

      <div class="metrics-grid" id="metrics-grid">
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Wind <small class="origin-tag" id="tag-wind">Obs</small></span>
          <div class="metric-val"><span class="mono metric-num" id="m-wind-val">{wind_val}</span> <span class="mono metric-unit" id="m-wind-unit">{wind_unit} {html.escape(compass)}</span></div>
          <span class="mono muted-xs" id="m-wind-sub">{f"{ov['windDeg']:.1f}°" if ov.get('windDeg') is not None else '—'}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Humidity <small class="origin-tag" id="tag-hum">Obs</small></span>
          <div class="metric-val"><span class="mono metric-num" id="m-hum-val">{f"{ov['humidity']:.1f}" if ov.get('humidity') is not None else '—'}</span> <span class="mono metric-unit">%</span></div>
          <span class="mono muted-xs" id="m-hum-sub">Dew point {html.escape(format_temp(ov.get('dewPointC'), u))}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Pressure <small class="origin-tag" id="tag-pres">Obs</small></span>
          <div class="metric-val"><span class="mono metric-num" id="m-pres-val">{press_val}</span> <span class="mono metric-unit" id="m-pres-unit">{press_unit}</span></div>
          <span class="muted-xs" id="m-pres-sub">{'Sensor floor (600 hPa)' if ov.get('pressureClamped') else 'Valid barometric reading'}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Solar (TSR) <small class="origin-tag" id="tag-tsr">Obs</small></span>
          <div class="metric-val"><span class="mono metric-num" id="m-tsr-val">{f"{ov['tsr']:.1f}" if ov.get('tsr') is not None else '—'}</span> <span class="metric-unit">W/m²</span></div>
          <span class="muted-xs truncate" id="m-tsr-sub">{f"{int(ov['illumination']):,} lx" if ov.get('illumination') is not None else 'No lux channel'}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Derived Thermal / Density</span>
          <div class="metric-val"><span class="mono metric-num" id="m-pm25-val">—</span> <span class="mono metric-unit" id="m-derived-unit"></span></div>
          <span class="muted-xs" id="m-pm10-sub">Apparent Temp &amp; Air Density</span>
        </div>
        <div class="metric-cell">
          <span class="metric-label" data-muted="true">Physics &amp; Uncertainty</span>
          <div class="metric-val"><span class="mono metric-num" id="m-co2-val">Valid</span> <span class="mono metric-unit" id="m-phys-unit"></span></div>
          <span class="muted-xs" id="m-co2-sub">Atmospheric bounds check</span>
        </div>
      </div>

      <div id="horizon-cards-wrap" class="horizon-strip hidden"></div>

      <div class="hourly-section">
        <div class="hourly-head">
          <h2 id="intervals-heading" class="section-subhead">Recorded Sensor Intervals ({html.escape(ov['dateLabel'])})</h2>
          <span id="intervals-sub" class="muted-xs" data-muted="true">Historical observations (newest first)</span>
        </div>
        <div id="hourly-strip" class="hourly-strip" role="list" aria-label="Hourly weather intervals">
          {''.join(intervals_html)}
        </div>
      </div>
    </section>

    <!-- Row 2: Historical Daily Trend -->
    <section id="trends" aria-labelledby="seven-day-heading" class="panel" data-surface="panel">
      <div class="panel-header-wrap">
        <div>
          <h2 id="seven-day-heading" class="panel-title">Historical Daily Observation Trend</h2>
          <p id="trend-subtitle" class="muted-xs" data-muted="true">Daily observed highs, lows, and humidity across {len(daily)} recorded day(s) in {html.escape(ov['filename'])}</p>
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

    <!-- Row 3: Offline GeoJSON Weather & Station Coverage Map -->
    <section id="offline-map" aria-labelledby="offline-map-heading" class="panel" data-surface="panel">
      <div class="panel-header-wrap">
        <div>
          <h2 id="offline-map-heading" class="panel-title">Offline Meteorological Station &amp; Coverage Map</h2>
          <p class="muted-xs" data-muted="true">
            Locally rendered GeoJSON vectors (zero external map tiles) · Shows registered stations, coverage radii, wind vectors, and spatial interpolation eligibility
          </p>
        </div>
        <div class="gps-map-actions">
          <div class="segmented" role="group" aria-label="Map layer">
            <button type="button" class="seg-btn active map-layer-btn" data-layer="coverage" aria-pressed="true">Coverage</button>
            <button type="button" class="seg-btn map-layer-btn" data-layer="temp" aria-pressed="false">Temp</button>
            <button type="button" class="seg-btn map-layer-btn" data-layer="hum" aria-pressed="false">Humidity</button>
            <button type="button" class="seg-btn map-layer-btn" data-layer="pressure" aria-pressed="false">Pressure</button>
            <button type="button" class="seg-btn map-layer-btn" data-layer="wind" aria-pressed="false">Wind</button>
          </div>
          <button type="button" id="btn-map-center" class="btn-outline">Center</button>
        </div>
      </div>
      <div class="gps-canvas-wrap">
        <canvas id="offline-weather-canvas" class="gps-canvas" aria-label="Offline meteorological station coverage map"></canvas>
        <div class="gps-zoom-pad" aria-label="Map zoom controls">
          <button type="button" id="btn-map-zoom-in" class="btn-icon-sm gps-zoom-btn" aria-label="Zoom in map">+</button>
          <button type="button" id="btn-map-zoom-out" class="btn-icon-sm gps-zoom-btn" aria-label="Zoom out map">−</button>
        </div>
      </div>
    </section>

    {ml_section_html}
    {wq_section_html}
    {dataset_section_html}

    <!-- Row 7: Model-Generated / Dataset-Derived Advisories -->
    <section id="alerts" aria-labelledby="alerts-heading" class="panel" data-surface="panel">
      <div class="panel-header-wrap">
        <div>
          <h2 id="alerts-heading" class="panel-title">Model-Generated &amp; Dataset-Derived Advisories</h2>
          <p id="alerts-subtitle" class="muted-xs" data-muted="true">Scientifically validated indicators only (not official government weather warnings; disabled when coverage is insufficient)</p>
        </div>
        <div class="hero-actions">
          <div class="segmented" role="group" aria-label="Filter advisories">
            <button type="button" class="seg-btn active alert-filter-btn" data-filter="all" aria-pressed="true">All</button>
            <button type="button" class="seg-btn alert-filter-btn" data-filter="warning" aria-pressed="false">Warnings</button>
            <button type="button" class="seg-btn alert-filter-btn" data-filter="advisory" aria-pressed="false">Advisories</button>
          </div>
        </div>
      </div>
      <div class="alerts-grid">
        <div class="panel-pad">
          <div class="alerts-col-head">
            <h3 id="active-alerts-count" class="section-subhead">Active Advisories (0)</h3>
            <span id="alerts-summary-chip" class="muted-xs mono"></span>
          </div>
          <div id="active-alerts-list" class="alerts-list"></div>
        </div>
        <div class="panel-pad alerts-rules-col">
          <div class="alerts-col-head">
            <h3 class="section-subhead">Advisory Thresholds</h3>
            <button type="button" id="btn-reset-rules" class="link-btn">Reset Defaults</button>
          </div>
          <div class="rules-stack">
            <div class="range-row">
              <div class="range-head"><label for="rule-wind">Strong Wind</label><span id="rule-wind-val" class="mono">35 km/h</span></div>
              <input id="rule-wind" type="range" min="10" max="80" step="5" value="35" />
            </div>
            <div class="range-row">
              <div class="range-head"><label for="rule-heat">Heat Stress</label><span id="rule-heat-val" class="mono">38°C</span></div>
              <input id="rule-heat" type="range" min="30" max="48" step="1" value="38" />
            </div>
            <div class="range-row">
              <div class="range-head"><label for="rule-freeze">Cold Stress</label><span id="rule-freeze-val" class="mono">4°C</span></div>
              <input id="rule-freeze" type="range" min="-15" max="15" step="1" value="4" />
            </div>
            <div class="range-row">
              <div class="range-head"><label for="rule-pm25">PM2.5 Advisory</label><span id="rule-pm25-val" class="mono">60 µg/m³</span></div>
              <input id="rule-pm25" type="range" min="25" max="200" step="5" value="60" />
            </div>
          </div>
        </div>
      </div>
    </section>
  </main>

  <footer class="footer">
    <div class="container footer-inner">
      <p>STRATUS Offline Meteorological Intelligence · Zero external APIs · Local datasets + CPU ML only.</p>
      <div class="footer-links">
        <button type="button" id="btn-footer-a11y" class="link-btn">Accessibility</button>
        <a href="#ml-forecast">ML Benchmarks</a>
        <a href="#warehouse-quality">Warehouse</a>
      </div>
    </div>
  </footer>

  <div id="a11y-drawer" role="dialog" aria-modal="true" aria-labelledby="a11y-drawer-title" class="drawer-backdrop hidden">
    <div class="drawer-panel">
      <div class="drawer-head">
        <div><h2 id="a11y-drawer-title" class="section-subhead">Display &amp; Accessibility</h2></div>
        <button type="button" id="btn-close-a11y" class="btn-icon-sm" aria-label="Close accessibility settings">✕</button>
      </div>
      <div class="drawer-body">
        <div class="rules-stack">
          <label class="toggle-row"><span><strong>High Contrast Mode</strong></span><input type="checkbox" id="a11y-hc" /></label>
          <label class="toggle-row"><span><strong>Reduce Motion</strong></span><input type="checkbox" id="a11y-motion" /></label>
          <label class="toggle-row"><span><strong>Default to Data Table</strong></span><input type="checkbox" id="a11y-table" /></label>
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
  <script src="/static/offline_map.js" defer></script>
</body>
</html>
"""

"""Leak-Free Meteorological Feature Engineering.

Constructs causal forecasting samples strictly from observations available at
issue time t0 and deterministic astronomical/calendar attributes at target time t0 + h.
"""

from __future__ import annotations

import bisect
import math
from datetime import datetime, timezone
from typing import Any

from stratus.timezone_engine import compute_solar_position, resolve_local_time_info


def _find_past_record(
    records: list[dict[str, Any]],
    timestamps: list[int],
    target_unix: int,
    max_tol_sec: int,
) -> dict[str, Any] | None:
    """Finds the closest record <= target_unix (or within small tolerance) strictly without future leakage."""
    idx = bisect.bisect_right(timestamps, target_unix) - 1
    if idx < 0:
        return None
    rec = records[idx]
    if target_unix - int(rec["dtUnix"]) <= max_tol_sec:
        return rec
    return None


def _rolling_window_values(
    records: list[dict[str, Any]],
    timestamps: list[int],
    end_unix: int,
    window_sec: int,
    field: str,
) -> list[float]:
    start_idx = bisect.bisect_left(timestamps, end_unix - window_sec)
    end_idx = bisect.bisect_right(timestamps, end_unix)
    vals: list[float] = []
    for k in range(start_idx, end_idx):
        v = records[k].get(field)
        if v is not None:
            if field == "pressure" and not records[k].get("pressureValid", True):
                continue
            vals.append(float(v))
    return vals


def build_supervised_samples(
    records: list[dict[str, Any]],
    *,
    target_col: str,
    horizon_hours: int,
    station_meta: dict[str, Any],
) -> dict[str, Any]:
    """Builds leak-free supervised learning rows (X, y, persistence, metadata) for a horizon."""
    if len(records) < 20:
        return {"available": False, "reason": "Fewer than 20 records.", "samples": []}

    timestamps = [int(r["dtUnix"]) for r in records]
    horizon_sec = horizon_hours * 3600
    match_tol_sec = max(1800, min(5400, int(horizon_sec * 0.25) + 1200))

    lat = station_meta.get("lat")
    lon = station_meta.get("lon")
    elev = station_meta.get("elevationM")
    tz_name = station_meta.get("ianaTimezone") or "UTC"
    has_coords = lat is not None and lon is not None

    feature_names = [
        "cur_val",
        "lag_1h",
        "lag_3h",
        "lag_6h",
        "roll_mean_3h",
        "roll_mean_6h",
        "diurnal_range_24h",
        "temp_now",
        "hum_now",
        "hum_lag_1h",
        "pressure_tend_1h",
        "pressure_tend_3h",
        "wind_u",
        "wind_v",
        "wind_speed",
        "precip_3h_sum",
        "precip_24h_sum",
        "tsr_now",
        "target_sin_h1",
        "target_cos_h1",
        "target_sin_h2",
        "target_cos_h2",
        "target_sin_doy",
        "target_cos_doy",
        "target_solar_sin",
        "station_lat",
        "station_lon",
        "station_elev",
    ]

    samples: list[dict[str, Any]] = []
    for i, issue_rec in enumerate(records):
        cur_val = issue_rec.get(target_col)
        if cur_val is None:
            continue
        if target_col == "pressure" and not issue_rec.get("pressureValid", True):
            continue

        issue_unix = int(issue_rec["dtUnix"])
        target_unix = issue_unix + horizon_sec

        # Find future ground truth close to issue_unix + horizon_sec
        fut_idx = bisect.bisect_left(timestamps, target_unix - match_tol_sec)
        best_fut = None
        best_diff = 10**9
        while fut_idx < len(records) and timestamps[fut_idx] <= target_unix + match_tol_sec:
            cand = records[fut_idx]
            cand_y = cand.get(target_col)
            if cand_y is not None and not (target_col == "pressure" and not cand.get("pressureValid", True)):
                diff = abs(timestamps[fut_idx] - target_unix)
                if diff < best_diff:
                    best_diff = diff
                    best_fut = cand
            fut_idx += 1

        if best_fut is None:
            continue

        # Strictly causal past lookups (<= issue_unix)
        r_1h = _find_past_record(records, timestamps, issue_unix - 3600, 2400)
        r_3h = _find_past_record(records, timestamps, issue_unix - 3 * 3600, 3600)
        r_6h = _find_past_record(records, timestamps, issue_unix - 6 * 3600, 5400)

        def _val(rec: dict[str, Any] | None, col: str, fallback: float) -> float:
            if rec is None:
                return fallback
            v = rec.get(col)
            if v is None:
                return fallback
            if col == "pressure" and not rec.get("pressureValid", True):
                return fallback
            return float(v)

        cur_f = float(cur_val)
        lag_1h = _val(r_1h, target_col, cur_f)
        lag_3h = _val(r_3h, target_col, lag_1h)
        lag_6h = _val(r_6h, target_col, lag_3h)

        roll_3h = _rolling_window_values(records, timestamps, issue_unix, 3 * 3600, target_col)
        roll_6h = _rolling_window_values(records, timestamps, issue_unix, 6 * 3600, target_col)
        roll_t24 = _rolling_window_values(records, timestamps, issue_unix, 24 * 3600, "tem")

        roll_mean_3h = sum(roll_3h) / len(roll_3h) if roll_3h else cur_f
        roll_mean_6h = sum(roll_6h) / len(roll_6h) if roll_6h else cur_f
        diurnal_range_24h = (max(roll_t24) - min(roll_t24)) if len(roll_t24) >= 2 else 0.0

        temp_now = float(issue_rec["tem"]) if issue_rec.get("tem") is not None else cur_f
        hum_now = float(issue_rec["hum"]) if issue_rec.get("hum") is not None else 50.0
        hum_lag_1h = _val(r_1h, "hum", hum_now)

        p_now = float(issue_rec["pressure"]) if (issue_rec.get("pressure") is not None and issue_rec.get("pressureValid", True)) else None
        p_1h = float(r_1h["pressure"]) if (r_1h and r_1h.get("pressure") is not None and r_1h.get("pressureValid", True)) else None
        p_3h = float(r_3h["pressure"]) if (r_3h and r_3h.get("pressure") is not None and r_3h.get("pressureValid", True)) else None
        p_tend_1h = (p_now - p_1h) if (p_now is not None and p_1h is not None) else 0.0
        p_tend_3h = (p_now - p_3h) if (p_now is not None and p_3h is not None) else 0.0

        ws = float(issue_rec["wind_speed"]) if issue_rec.get("wind_speed") is not None else 0.0
        wd = float(issue_rec["wind_direction_angle"]) if issue_rec.get("wind_direction_angle") is not None else 0.0
        wd_rad = math.radians(wd)
        wind_u = -ws * math.sin(wd_rad)
        wind_v = -ws * math.cos(wd_rad)

        pr_3h = _rolling_window_values(records, timestamps, issue_unix, 3 * 3600, "precip_mm")
        pr_24h = _rolling_window_values(records, timestamps, issue_unix, 24 * 3600, "precip_mm")
        precip_3h_sum = sum(pr_3h) if pr_3h else 0.0
        precip_24h_sum = sum(pr_24h) if pr_24h else 0.0
        tsr_now = float(issue_rec["tsr"]) if issue_rec.get("tsr") is not None else 0.0

        # Deterministic calendar & solar geometry at target_unix
        fut_utc = datetime.fromtimestamp(int(best_fut["dtUnix"]), tz=timezone.utc)
        fut_local = resolve_local_time_info(tz_name, fut_utc)["localDatetime"]
        f_hour = fut_local.hour + fut_local.minute / 60.0
        f_doy = fut_local.timetuple().tm_yday
        w1 = 2.0 * math.pi * f_hour / 24.0
        w2 = 4.0 * math.pi * f_hour / 24.0
        yd = 2.0 * math.pi * f_doy / 365.25

        if has_coords:
            sol = compute_solar_position(float(lat), float(lon), fut_utc)
            solar_sin = max(0.0, math.sin(math.radians(sol["solarElevationDeg"])))
        else:
            solar_sin = max(0.0, math.sin(math.pi * (f_hour - 6.0) / 12.0)) if 6.0 <= f_hour <= 18.0 else 0.0

        feats = [
            cur_f,
            lag_1h,
            lag_3h,
            lag_6h,
            roll_mean_3h,
            roll_mean_6h,
            diurnal_range_24h,
            temp_now,
            hum_now,
            hum_lag_1h,
            p_tend_1h,
            p_tend_3h,
            wind_u,
            wind_v,
            ws,
            precip_3h_sum,
            precip_24h_sum,
            tsr_now,
            math.sin(w1),
            math.cos(w1),
            math.sin(w2),
            math.cos(w2),
            math.sin(yd),
            math.cos(yd),
            solar_sin,
            float(lat) if lat is not None else 0.0,
            float(lon) if lon is not None else 0.0,
            float(elev) if elev is not None else 0.0,
        ]

        samples.append({
            "issueUnix": issue_unix,
            "issueTime": issue_rec["time"],
            "targetUnix": int(best_fut["dtUnix"]),
            "targetTime": best_fut["time"],
            "targetHour": fut_local.hour,
            "targetMonth": fut_local.month,
            "x": feats,
            "y": float(best_fut[target_col]),
            "persistence": cur_f,
        })

    if len(samples) < 24:
        return {
            "available": False,
            "reason": f"Only {len(samples)} valid causal +{horizon_hours}h sample(s) found (need >= 24).",
            "samples": samples,
        }

    return {
        "available": True,
        "featureNames": feature_names,
        "samples": samples,
    }


def build_inference_feature_vector(
    records: list[dict[str, Any]],
    *,
    target_col: str,
    target_utc: datetime,
    station_meta: dict[str, Any],
) -> dict[str, Any] | None:
    """Builds a single inference feature vector from the latest valid observation for target_utc."""
    if not records:
        return None
    timestamps = [int(r["dtUnix"]) for r in records]
    # Use the latest record with valid target_col
    issue_rec = None
    for r in reversed(records):
        if r.get(target_col) is not None and not (target_col == "pressure" and not r.get("pressureValid", True)):
            issue_rec = r
            break
    if issue_rec is None:
        return None

    issue_unix = int(issue_rec["dtUnix"])
    cur_f = float(issue_rec[target_col])
    r_1h = _find_past_record(records, timestamps, issue_unix - 3600, 2400)
    r_3h = _find_past_record(records, timestamps, issue_unix - 3 * 3600, 3600)
    r_6h = _find_past_record(records, timestamps, issue_unix - 6 * 3600, 5400)

    def _val(rec: dict[str, Any] | None, col: str, fallback: float) -> float:
        if rec is None:
            return fallback
        v = rec.get(col)
        if v is None or (col == "pressure" and not rec.get("pressureValid", True)):
            return fallback
        return float(v)

    lag_1h = _val(r_1h, target_col, cur_f)
    lag_3h = _val(r_3h, target_col, lag_1h)
    lag_6h = _val(r_6h, target_col, lag_3h)
    roll_3h = _rolling_window_values(records, timestamps, issue_unix, 3 * 3600, target_col)
    roll_6h = _rolling_window_values(records, timestamps, issue_unix, 6 * 3600, target_col)
    roll_t24 = _rolling_window_values(records, timestamps, issue_unix, 24 * 3600, "tem")

    roll_mean_3h = sum(roll_3h) / len(roll_3h) if roll_3h else cur_f
    roll_mean_6h = sum(roll_6h) / len(roll_6h) if roll_6h else cur_f
    diurnal_range_24h = (max(roll_t24) - min(roll_t24)) if len(roll_t24) >= 2 else 0.0

    temp_now = float(issue_rec["tem"]) if issue_rec.get("tem") is not None else cur_f
    hum_now = float(issue_rec["hum"]) if issue_rec.get("hum") is not None else 50.0
    hum_lag_1h = _val(r_1h, "hum", hum_now)

    p_now = float(issue_rec["pressure"]) if (issue_rec.get("pressure") is not None and issue_rec.get("pressureValid", True)) else None
    p_1h = float(r_1h["pressure"]) if (r_1h and r_1h.get("pressure") is not None and r_1h.get("pressureValid", True)) else None
    p_3h = float(r_3h["pressure"]) if (r_3h and r_3h.get("pressure") is not None and r_3h.get("pressureValid", True)) else None
    p_tend_1h = (p_now - p_1h) if (p_now is not None and p_1h is not None) else 0.0
    p_tend_3h = (p_now - p_3h) if (p_now is not None and p_3h is not None) else 0.0

    ws = float(issue_rec["wind_speed"]) if issue_rec.get("wind_speed") is not None else 0.0
    wd = float(issue_rec["wind_direction_angle"]) if issue_rec.get("wind_direction_angle") is not None else 0.0
    wd_rad = math.radians(wd)
    wind_u = -ws * math.sin(wd_rad)
    wind_v = -ws * math.cos(wd_rad)
    pr_3h = _rolling_window_values(records, timestamps, issue_unix, 3 * 3600, "precip_mm")
    pr_24h = _rolling_window_values(records, timestamps, issue_unix, 24 * 3600, "precip_mm")
    tsr_now = float(issue_rec["tsr"]) if issue_rec.get("tsr") is not None else 0.0

    lat = station_meta.get("lat")
    lon = station_meta.get("lon")
    elev = station_meta.get("elevationM")
    tz_name = station_meta.get("ianaTimezone") or "UTC"
    fut_local = resolve_local_time_info(tz_name, target_utc)["localDatetime"]
    f_hour = fut_local.hour + fut_local.minute / 60.0
    f_doy = fut_local.timetuple().tm_yday
    w1 = 2.0 * math.pi * f_hour / 24.0
    w2 = 4.0 * math.pi * f_hour / 24.0
    yd = 2.0 * math.pi * f_doy / 365.25
    if lat is not None and lon is not None:
        sol = compute_solar_position(float(lat), float(lon), target_utc)
        solar_sin = max(0.0, math.sin(math.radians(sol["solarElevationDeg"])))
    else:
        solar_sin = max(0.0, math.sin(math.pi * (f_hour - 6.0) / 12.0)) if 6.0 <= f_hour <= 18.0 else 0.0

    return {
        "issueUnix": issue_unix,
        "issueTime": issue_rec["time"],
        "persistence": cur_f,
        "targetHour": fut_local.hour,
        "targetMonth": fut_local.month,
        "x": [
            cur_f, lag_1h, lag_3h, lag_6h, roll_mean_3h, roll_mean_6h, diurnal_range_24h,
            temp_now, hum_now, hum_lag_1h, p_tend_1h, p_tend_3h, wind_u, wind_v, ws,
            sum(pr_3h) if pr_3h else 0.0, sum(pr_24h) if pr_24h else 0.0, tsr_now,
            math.sin(w1), math.cos(w1), math.sin(w2), math.cos(w2), math.sin(yd), math.cos(yd),
            solar_sin, float(lat) if lat is not None else 0.0, float(lon) if lon is not None else 0.0,
            float(elev) if elev is not None else 0.0,
        ],
    }

"""Automated Meteorological Data Quality Intelligence Engine.

Audits local datasets for missing values, duplicate timestamps, invalid
timestamps, unit anomalies, sensor floors/stuck values, statistical outliers,
sampling irregularities, seasonal/geographic coverage gaps, and physical
inconsistencies. Never fabricates missing weather sequences.
"""

from __future__ import annotations

import math
import statistics
from datetime import datetime, timezone
from typing import Any

from stratus.physics import validate_atmospheric_state
from stratus.timezone_engine import compute_solar_position


def _robust_outliers(values: list[float], z_thresh: float = 4.5) -> int:
    """Counts robust outliers using Median Absolute Deviation (MAD)."""
    if len(values) < 12:
        return 0
    med = statistics.median(values)
    abs_devs = [abs(v - med) for v in values]
    mad = statistics.median(abs_devs)
    if mad < 1e-6:
        return 0
    scale = 1.4826 * mad
    return sum(1 for v in values if abs(v - med) / scale > z_thresh)


def assess_dataset_quality(
    records: list[dict[str, Any]],
    *,
    total_raw_rows: int,
    invalid_timestamp_rows: int,
    duplicate_timestamp_count: int,
    empty_core_rows: int,
    station_meta: dict[str, Any],
    unit_warnings: list[str] | None = None,
) -> dict[str, Any]:
    """Produces a comprehensive scientific data quality & coverage audit."""
    unit_warnings = list(unit_warnings or [])
    if not records:
        return {
            "qualityScore": 0.0,
            "grade": "Insufficient",
            "totalRawRows": total_raw_rows,
            "validRows": 0,
            "invalidTimestampRows": invalid_timestamp_rows,
            "duplicateTimestamps": duplicate_timestamp_count,
            "emptyCoreRows": empty_core_rows,
            "geographicCoverage": {
                "hasCoordinates": False,
                "status": "Unlocated",
                "summary": "No valid observations available.",
            },
            "seasonalCoverage": {
                "monthsCovered": [],
                "monthCount": 0,
                "coveragePct": 0.0,
                "winterCovered": False,
                "summerCovered": False,
                "gaps": [],
            },
            "sampling": {"medianIntervalMin": None, "irregularCount": 0, "maxGapHours": 0.0},
            "anomalies": {"pressureFloorCount": 0, "physicsErrorRows": 0, "physicsWarningRows": 0, "outliers": {}},
            "missingColumns": [],
            "unitWarnings": unit_warnings,
            "limitations": ["No valid meteorological rows found in dataset."],
        }

    # Sampling intervals
    dts = sorted(int(r["dtUnix"]) for r in records)
    diffs_min = [(dts[i] - dts[i - 1]) / 60.0 for i in range(1, len(dts)) if dts[i] > dts[i - 1]]
    median_interval = round(statistics.median(diffs_min), 1) if diffs_min else None
    irregular_count = 0
    max_gap_hours = 0.0
    large_gaps: list[dict[str, Any]] = []
    if median_interval and median_interval > 0:
        for i in range(1, len(dts)):
            gap_min = (dts[i] - dts[i - 1]) / 60.0
            if gap_min > max_gap_hours * 60.0:
                max_gap_hours = round(gap_min / 60.0, 1)
            if gap_min > max(median_interval * 2.5, 90.0):
                irregular_count += 1
                if gap_min >= 12.0 * 60.0:
                    t1 = datetime.fromtimestamp(dts[i - 1], tz=timezone.utc).strftime("%Y-%m-%d %H:%M")
                    t2 = datetime.fromtimestamp(dts[i], tz=timezone.utc).strftime("%Y-%m-%d %H:%M")
                    large_gaps.append({"from": t1, "to": t2, "gapHours": round(gap_min / 60.0, 1)})

    # Seasonal & temporal span
    months = sorted({int(r["month"]) for r in records if r.get("month")})
    unique_days = sorted({str(r["dateIso"]) for r in records if r.get("dateIso")})
    span_days = max(1, round((dts[-1] - dts[0]) / 86400.0) + 1) if len(dts) > 1 else 1

    # Core variable availability & missingness
    tracked_fields = [
        ("tem", "Air Temperature (°C)"),
        ("hum", "Relative Humidity (%)"),
        ("pressure", "Atmospheric Pressure (hPa)"),
        ("wind_speed", "Wind Speed (m/s)"),
        ("wind_direction_angle", "Wind Direction (°)"),
        ("precip_mm", "Precipitation (mm)"),
        ("tsr", "Solar Radiation (W/m²)"),
        ("cloud_cover", "Cloud Coverage (%)"),
        ("dew_point", "Dew Point (°C)"),
        ("pm2_5", "PM2.5 (µg/m³)"),
        ("pm10", "PM10 (µg/m³)"),
        ("co2", "CO₂ (ppm)"),
    ]
    missing_rates: dict[str, float] = {}
    missing_columns: list[str] = []
    available_variables: list[str] = []
    for key, label in tracked_fields:
        present = sum(1 for r in records if r.get(key) is not None)
        if present == 0:
            missing_columns.append(label)
        else:
            available_variables.append(key)
            missing_rates[key] = round((1.0 - present / len(records)) * 100.0, 2)

    # Sensor anomalies & physical consistency
    has_coords = station_meta.get("lat") is not None and station_meta.get("lon") is not None
    elev_m = station_meta.get("elevationM")
    lat = float(station_meta["lat"]) if has_coords else None
    lon = float(station_meta["lon"]) if has_coords else None

    pressure_floor_count = 0
    saturated_hum_count = 0
    physics_error_rows = 0
    physics_warning_rows = 0
    nighttime_solar_errors = 0

    for r in records:
        p = r.get("pressure")
        if p is not None and p <= 605.0 and (elev_m is None or elev_m < 2500.0):
            pressure_floor_count += 1
        h = r.get("hum")
        if h is not None and h >= 99.8:
            saturated_hum_count += 1

        sol_elev = None
        if lat is not None and lon is not None:
            dt_utc = datetime.fromtimestamp(int(r["dtUnix"]), tz=timezone.utc)
            sol_elev = compute_solar_position(lat, lon, dt_utc)["solarElevationDeg"]

        val_res = validate_atmospheric_state(r, solar_elevation_deg=sol_elev, elevation_m=elev_m)
        if not val_res["valid"]:
            physics_error_rows += 1
            if any(f["code"] == "NIGHTTIME_SOLAR_INCONSISTENCY" for f in val_res["flags"]):
                nighttime_solar_errors += 1
        elif val_res["warningCount"] > 0:
            physics_warning_rows += 1

    # Outliers per numeric column
    outliers: dict[str, int] = {}
    for col in ("tem", "hum", "wind_speed", "pm2_5", "co2", "tsr"):
        vals = [float(r[col]) for r in records if r.get(col) is not None]
        if vals:
            cnt = _robust_outliers(vals)
            if cnt > 0:
                outliers[col] = cnt

    # Quality scoring (transparent weighted deduction)
    score = 100.0
    if not has_coords:
        score -= 22.0
    if len(months) < 12:
        score -= min(25.0, (12 - len(months)) * 2.2)
    if len(records) < 500:
        score -= 12.0
    if pressure_floor_count > 0:
        score -= min(18.0, (pressure_floor_count / len(records)) * 25.0)
    if empty_core_rows > 0:
        score -= min(5.0, (empty_core_rows / max(1, total_raw_rows)) * 20.0)
    if duplicate_timestamp_count > 0:
        score -= min(8.0, (duplicate_timestamp_count / max(1, total_raw_rows)) * 25.0)
    if invalid_timestamp_rows > 0:
        score -= min(10.0, (invalid_timestamp_rows / max(1, total_raw_rows)) * 30.0)
    if physics_error_rows > 0:
        score -= min(20.0, (physics_error_rows / len(records)) * 40.0)
    if large_gaps:
        score -= min(12.0, len(large_gaps) * 4.0)
    if "precip_mm" not in available_variables:
        score -= 4.0
    score = round(max(0.0, min(100.0, score)), 1)

    grade = (
        "High" if score >= 80.0
        else ("Moderate" if score >= 60.0 else ("Limited" if score >= 35.0 else "Poor"))
    )

    limitations: list[str] = []
    if not has_coords:
        limitations.append("Station coordinates (latitude/longitude/elevation) are missing; geographical extrapolation is disabled.")
    if len(months) < 12:
        limitations.append(
            f"Incomplete seasonal coverage: dataset only covers {len(months)}/12 month(s) ({months}); "
            "models trained here cannot predict unseen seasons."
        )
    if pressure_floor_count > 0:
        limitations.append(
            f"Barometric floor fault: {pressure_floor_count}/{len(records)} rows ({pressure_floor_count/len(records)*100:.1f}%) "
            "report <=605 hPa (sensor floor 600 hPa) and are excluded from pressure modeling."
        )
    if large_gaps:
        limitations.append(
            f"Detected {len(large_gaps)} major temporal gap(s) >= 12h (max gap {max_gap_hours}h), "
            f"spanning {len(unique_days)} active day(s) across {span_days} calendar days."
        )
    if "precip_mm" not in available_variables:
        limitations.append("No precipitation column present; rain conditions and rainfall forecasts cannot be modeled.")
    if "cloud_cover" not in available_variables:
        limitations.append("No cloud-cover column present; sky cover can only be loosely bounded during daytime via solar irradiance.")
    if nighttime_solar_errors > 0:
        limitations.append(f"{nighttime_solar_errors} row(s) had nonzero nighttime solar irradiance (>5 W/m² while sun < -2°).")
    if duplicate_timestamp_count > 0:
        limitations.append(f"Removed {duplicate_timestamp_count} duplicate timestamp row(s) during cleaning.")
    if empty_core_rows > 0:
        limitations.append(f"Skipped {empty_core_rows} incomplete row(s) missing core meteorological fields.")
    limitations.extend(unit_warnings)

    return {
        "qualityScore": score,
        "grade": grade,
        "totalRawRows": total_raw_rows,
        "validRows": len(records),
        "uniqueDays": len(unique_days),
        "calendarSpanDays": span_days,
        "invalidTimestampRows": invalid_timestamp_rows,
        "duplicateTimestamps": duplicate_timestamp_count,
        "emptyCoreRows": empty_core_rows,
        "availableVariables": available_variables,
        "missingColumns": missing_columns,
        "missingRatesPct": missing_rates,
        "geographicCoverage": {
            "hasCoordinates": has_coords,
            "lat": lat,
            "lon": lon,
            "elevationM": elev_m,
            "status": "Station-Located" if has_coords else "Unlocated",
            "summary": (
                f"Located at {lat:.4f}°, {lon:.4f}° (elev {elev_m if elev_m is not None else 'unknown'} m)"
                if has_coords
                else "No station coordinates in source dataset."
            ),
        },
        "seasonalCoverage": {
            "monthsCovered": months,
            "monthCount": len(months),
            "coveragePct": round((len(months) / 12.0) * 100.0, 1),
            "winterCovered": any(m in months for m in (12, 1, 2)),
            "summerCovered": any(m in months for m in (5, 6, 7, 8)),
            "gaps": large_gaps,
        },
        "sampling": {
            "medianIntervalMin": median_interval,
            "irregularCount": irregular_count,
            "maxGapHours": max_gap_hours,
        },
        "anomalies": {
            "pressureFloorCount": pressure_floor_count,
            "saturatedHumidityCount": saturated_hum_count,
            "physicsErrorRows": physics_error_rows,
            "physicsWarningRows": physics_warning_rows,
            "nighttimeSolarErrors": nighttime_solar_errors,
            "outliers": outliers,
        },
        "unitWarnings": unit_warnings,
        "limitations": limitations,
    }

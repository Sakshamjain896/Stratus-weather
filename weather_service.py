"""Pure Python CSV-only weather data service backed exclusively by Weather-selected-columns.csv."""

from __future__ import annotations

import csv
import math
import os
from datetime import datetime, timedelta, timezone
from typing import Any

from weather_math import (
    calculate_dew_point_c,
    predict_realtime_weather_at,
    train_realtime_csv_models,
)

BASE_DIR = os.path.dirname(os.path.realpath(__file__))
DEFAULT_DATASET_FILENAMES = ("Weather-selected-columns.csv", "Weather.csv")
_dataset_cache: dict[str, tuple[float, dict[str, Any]]] = {}


def resolve_dataset_csv_path(csv_path: str | None = None) -> str | None:
    """Finds the local weather CSV file in the project workspace."""
    if csv_path:
        return csv_path if os.path.isfile(csv_path) else None
    for fname in DEFAULT_DATASET_FILENAMES:
        candidate = os.path.join(BASE_DIR, fname)
        if os.path.isfile(candidate):
            return candidate
    return None


def _safe_float(raw: str | None) -> float | None:
    if raw is None:
        return None
    text = raw.strip()
    if not text:
        return None
    try:
        val = float(text)
        return val if math.isfinite(val) else None
    except ValueError:
        return None


def _safe_int(raw: str | None) -> int | None:
    val = _safe_float(raw)
    return int(round(val)) if val is not None else None


def _classify_solar_state(tsr: float, illum: int) -> tuple[str, str]:
    """Maps measured solar radiation (TSR) and illumination to an icon code and label."""
    if tsr >= 350.0 or illum >= 55000:
        return "clear", "High Solar"
    if tsr >= 40.0 or illum >= 5000:
        return "partly-cloudy", "Moderate Light"
    return "cloudy", "Low Light / Night"


def _compute_dataset_summary(
    records: list[dict[str, Any]],
    total_rows: int,
    skipped_rows: list[dict[str, Any]],
    filename: str,
) -> dict[str, Any]:
    if not records:
        return {
            "available": False,
            "filename": filename,
            "totalRows": total_rows,
            "validRows": 0,
            "skippedCount": len(skipped_rows),
            "skippedRows": skipped_rows,
            "dates": [],
            "stats": None,
        }

    temps = [r["tem"] for r in records]
    hums = [r["hum"] for r in records]
    co2s = [r["co2"] for r in records]
    pm25s = [r["pm2_5"] for r in records]
    pm10s = [r["pm10"] for r in records]
    illums = [r["illumination"] for r in records]
    tsrs = [r["tsr"] for r in records]
    winds = [r["wind_speed"] for r in records]
    all_pressures = [r["pressure"] for r in records]
    valid_pressures = [p for p in all_pressures if p >= 900.0]
    clamped_pressure_count = len(all_pressures) - len(valid_pressures)

    dir_counts: dict[str, int] = {}
    day_buckets: dict[str, list[dict[str, Any]]] = {}
    for r in records:
        d = r["wind_direction"] or "N"
        dir_counts[d] = dir_counts.get(d, 0) + 1
        day_buckets.setdefault(r["dateIso"], []).append(r)

    dominant_dir = max(dir_counts.items(), key=lambda item: item[1])[0]
    dates_meta = []
    for date_iso in sorted(day_buckets.keys()):
        bucket = day_buckets[date_iso]
        b_temps = [x["tem"] for x in bucket]
        b_hums = [x["hum"] for x in bucket]
        b_winds = [x["wind_speed"] for x in bucket]
        b_pm25 = [x["pm2_5"] for x in bucket]
        b_co2 = [x["co2"] for x in bucket]
        b_tsr = [x["tsr"] for x in bucket]
        b_illum = [x["illumination"] for x in bucket]
        b_valid_p = [x["pressure"] for x in bucket if x["pressure"] >= 900.0]
        b_all_p = [x["pressure"] for x in bucket]
        p_src = b_valid_p or b_all_p
        mid_rec = bucket[len(bucket) // 2]
        code, label = _classify_solar_state(max(b_tsr), max(b_illum))
        dt_obj = datetime.strptime(date_iso, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        dates_meta.append({
            "dateIso": date_iso,
            "dtUnix": int(mid_rec["dtUnix"]),
            "dayName": dt_obj.strftime("%a"),
            "shortDate": f"{dt_obj.strftime('%b')} {dt_obj.day}",
            "label": bucket[0]["dateLabel"],
            "count": len(bucket),
            "tempMinC": round(min(b_temps), 1),
            "tempMaxC": round(max(b_temps), 1),
            "tempAvgC": round(sum(b_temps) / len(b_temps), 1),
            "tempMorningC": round(b_temps[0], 1),
            "tempDayC": round(max(b_temps), 1),
            "tempEveningC": round(b_temps[-1], 1),
            "tempNightC": round(min(b_temps), 1),
            "humAvg": round(sum(b_hums) / len(b_hums), 1),
            "humidity": round(sum(b_hums) / len(b_hums)),
            "windSpeedMs": round(sum(b_winds) / len(b_winds), 2),
            "windMaxMs": round(max(b_winds), 1),
            "pressureHpa": round(sum(p_src) / len(p_src), 1),
            "pressureClamped": len(b_valid_p) == 0,
            "pm25Avg": round(sum(b_pm25) / len(b_pm25), 1),
            "pm25Max": max(b_pm25),
            "co2Avg": round(sum(b_co2) / len(b_co2)),
            "tsrMax": round(max(b_tsr), 1),
            "conditionCode": code,
            "conditionLabel": label,
            "latestTime": bucket[-1]["time"],
        })

    press_source = valid_pressures or all_pressures
    return {
        "available": True,
        "filename": filename,
        "totalRows": total_rows,
        "validRows": len(records),
        "skippedCount": len(skipped_rows),
        "skippedRows": skipped_rows,
        "startTime": records[0]["time"],
        "endTime": records[-1]["time"],
        "dates": dates_meta,
        "stats": {
            "tempAvgC": round(sum(temps) / len(temps), 1),
            "tempMinC": round(min(temps), 1),
            "tempMaxC": round(max(temps), 1),
            "humAvg": round(sum(hums) / len(hums), 1),
            "humMin": round(min(hums), 1),
            "humMax": round(max(hums), 1),
            "co2Avg": round(sum(co2s) / len(co2s)),
            "co2Min": min(co2s),
            "co2Max": max(co2s),
            "pm25Avg": round(sum(pm25s) / len(pm25s), 1),
            "pm25Max": max(pm25s),
            "pm10Avg": round(sum(pm10s) / len(pm10s), 1),
            "pm10Max": max(pm10s),
            "illumMax": max(illums),
            "illumAvg": round(sum(illums) / len(illums)),
            "tsrAvg": round(sum(tsrs) / len(tsrs), 1),
            "tsrMax": round(max(tsrs), 1),
            "windAvgMs": round(sum(winds) / len(winds), 2),
            "windMaxMs": round(max(winds), 1),
            "dominantWindDir": dominant_dir,
            "pressureAvgHpa": round(sum(press_source) / len(press_source), 1),
            "pressureMinHpa": round(min(press_source), 1),
            "pressureMaxHpa": round(max(press_source), 1),
            "clampedPressureCount": clamped_pressure_count,
        },
    }


def load_kaggle_weather_dataset(csv_path: str | None = None) -> dict[str, Any]:
    """Loads and normalizes the local weather CSV dataset using only stdlib csv."""
    resolved = resolve_dataset_csv_path(csv_path)
    if not resolved:
        return {
            "available": False,
            "filename": DEFAULT_DATASET_FILENAMES[0],
            "totalRows": 0,
            "validRows": 0,
            "skippedCount": 0,
            "skippedRows": [],
            "dates": [],
            "stats": None,
            "records": [],
        }

    try:
        mtime = os.path.getmtime(resolved)
    except OSError:
        mtime = 0.0

    cached = _dataset_cache.get(resolved)
    if cached and cached[0] == mtime:
        return cached[1]

    records: list[dict[str, Any]] = []
    skipped_rows: list[dict[str, Any]] = []
    total_rows = 0

    with open(resolved, "r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            total_rows += 1
            raw_time = (row.get("time") or "").strip()
            tem = _safe_float(row.get("tem"))
            hum = _safe_float(row.get("hum"))
            co2 = _safe_int(row.get("co2"))
            illum = _safe_int(row.get("illumination"))
            pressure = _safe_float(row.get("pressure"))
            pm25 = _safe_int(row.get("pm2_5"))
            pm10 = _safe_int(row.get("pm10"))
            tsr = _safe_float(row.get("tsr"))
            wind_speed = _safe_float(row.get("wind_speed"))
            wind_dir = (row.get("wind_direction") or "").strip()
            wind_deg = _safe_float(row.get("wind_direction_angle"))
            wind_level = _safe_int(row.get("wind_speed_level"))
            bat = _safe_float(row.get("bat"))

            if (
                not raw_time
                or tem is None
                or hum is None
                or co2 is None
                or illum is None
                or pressure is None
                or pm25 is None
                or pm10 is None
                or tsr is None
                or wind_speed is None
                or wind_deg is None
            ):
                skipped_rows.append({"time": raw_time or f"Row {total_rows}", "bat": bat})
                continue

            try:
                dt = datetime.strptime(raw_time, "%d/%m/%y %H:%M").replace(tzinfo=timezone.utc)
            except ValueError:
                skipped_rows.append({"time": raw_time, "bat": bat})
                continue

            records.append({
                "time": raw_time,
                "dateIso": dt.strftime("%Y-%m-%d"),
                "dateLabel": dt.strftime("%d %b %Y"),
                "timeLabel": dt.strftime("%H:%M"),
                "dtUnix": int(dt.timestamp()),
                "tem": round(tem, 1),
                "hum": round(hum, 1),
                "co2": co2,
                "illumination": illum,
                "pressure": round(pressure, 2),
                "pm2_5": pm25,
                "pm10": pm10,
                "tsr": round(tsr, 1),
                "wind_speed": round(wind_speed, 2),
                "wind_direction": wind_dir or "N",
                "wind_direction_angle": round(wind_deg, 1),
                "wind_speed_level": wind_level if wind_level is not None else 0,
                "bat": bat,
            })

    records.sort(key=lambda r: r["dtUnix"])
    summary = _compute_dataset_summary(
        records=records,
        total_rows=total_rows,
        skipped_rows=skipped_rows,
        filename=os.path.basename(resolved),
    )
    dataset = {**summary, "records": records}
    _dataset_cache[resolved] = (mtime, dataset)
    return dataset


def _build_csv_advisories(
    day_records: list[dict[str, Any]],
    latest: dict[str, Any],
    day_label: str,
) -> list[dict[str, Any]]:
    """Derives sensor alerts strictly from observed CSV thresholds."""
    alerts: list[dict[str, Any]] = []
    max_tem = max(r["tem"] for r in day_records)
    max_pm25 = max(r["pm2_5"] for r in day_records)
    max_pm10 = max(r["pm10"] for r in day_records)
    max_co2 = max(r["co2"] for r in day_records)
    clamped_n = sum(1 for r in day_records if r["pressure"] < 900.0)

    if max_tem >= 35.0:
        alerts.append({
            "id": f"csv-heat-{latest['dateIso']}",
            "event": "High Sensor Temperature Recorded",
            "sender": "CSV Telemetry Monitor",
            "severity": "warning",
            "headline": f"Peak sensor temperature reached {max_tem:.1f}°C on {day_label}",
            "description": f"Recorded temperatures ranged up to {max_tem:.1f}°C across {len(day_records)} observations.",
            "instruction": "Monitor thermal stress and compare against Ridge Regression forecast.",
            "locationName": day_label,
        })
    if max_pm25 >= 55 or max_pm10 >= 100:
        alerts.append({
            "id": f"csv-aqi-{latest['dateIso']}",
            "event": "Elevated Particulate Matter (PM2.5 / PM10)",
            "sender": "CSV Air Quality Sensor",
            "severity": "watch",
            "headline": f"PM2.5 peaked at {max_pm25} µg/m³ (PM10 peak {max_pm10} µg/m³) on {day_label}",
            "description": "Air quality sensor readings exceeded elevated particulate thresholds during this window.",
            "instruction": "Review hourly rows in the dataset table for peak pollution timestamps.",
            "locationName": day_label,
        })
    if max_co2 >= 500:
        alerts.append({
            "id": f"csv-co2-{latest['dateIso']}",
            "event": "Elevated CO₂ Concentration",
            "sender": "CSV Gas Sensor",
            "severity": "advisory",
            "headline": f"CO₂ peaked at {max_co2} ppm on {day_label}",
            "description": "CO₂ concentration crossed 500 ppm in recorded sensor logs.",
            "instruction": "Check ventilation / ambient air-exchange trends for this period.",
            "locationName": day_label,
        })
    if clamped_n > 0:
        alerts.append({
            "id": f"csv-pressure-floor-{latest['dateIso']}",
            "event": "Barometric Sensor Floor (600 hPa)",
            "sender": "CSV Data Quality Check",
            "severity": "advisory",
            "headline": f"{clamped_n} of {len(day_records)} readings on {day_label} report clamped 600 hPa",
            "description": "The barometer sensor logged its 600.0 floor value; ML features treat these as invalid pressure.",
            "instruction": "Use the pressure validity flag rather than raw 600.0 values in modeling.",
            "locationName": day_label,
        })
    return alerts


def build_csv_dashboard_payload(
    date_iso: str | None = None,
    csv_path: str | None = None,
) -> dict[str, Any]:
    """Builds the entire Stratus Weather dashboard state exclusively from the local CSV file."""
    dataset = load_kaggle_weather_dataset(csv_path)
    records = dataset["records"]
    if not dataset["available"] or not records:
        return {
            "available": False,
            "filename": dataset["filename"],
            "totalRows": 0,
            "validRows": 0,
            "skippedCount": 0,
            "skippedRows": [],
            "dates": [],
            "activeDate": "all",
            "stats": None,
            "records": [],
            "overview": None,
            "daily": [],
            "alerts": [],
        }

    target_date = date_iso if date_iso and any(r["dateIso"] == date_iso for r in records) else records[-1]["dateIso"]
    day_records = [r for r in records if r["dateIso"] == target_date]
    latest = day_records[-1]
    cond_code, cond_label = _classify_solar_state(latest["tsr"], latest["illumination"])
    day_temps = [r["tem"] for r in day_records]

    overview = {
        "title": f"Sensor Station · {latest['dateLabel']}",
        "filename": dataset["filename"],
        "dateIso": target_date,
        "dateLabel": latest["dateLabel"],
        "time": latest["time"],
        "timeLabel": latest["timeLabel"],
        "readingCount": len(day_records),
        "tempC": latest["tem"],
        "tempMinC": round(min(day_temps), 1),
        "tempMaxC": round(max(day_temps), 1),
        "dewPointC": calculate_dew_point_c(latest["tem"], latest["hum"]),
        "humidity": latest["hum"],
        "pressureHpa": latest["pressure"],
        "pressureClamped": latest["pressure"] < 900.0,
        "windSpeedMs": latest["wind_speed"],
        "windDeg": latest["wind_direction_angle"],
        "windDir": latest["wind_direction"],
        "windLevel": latest["wind_speed_level"],
        "co2": latest["co2"],
        "pm2_5": latest["pm2_5"],
        "pm10": latest["pm10"],
        "illumination": latest["illumination"],
        "tsr": latest["tsr"],
        "conditionCode": cond_code,
        "conditionLabel": cond_label,
        "intervals": [
            {
                "time": r["time"],
                "timeLabel": r["timeLabel"],
                "tempC": r["tem"],
                "hum": r["hum"],
                "pm2_5": r["pm2_5"],
                "tsr": r["tsr"],
                "conditionCode": _classify_solar_state(r["tsr"], r["illumination"])[0],
                "conditionLabel": _classify_solar_state(r["tsr"], r["illumination"])[1],
            }
            for r in day_records[-16:]
        ],
    }

    alerts = _build_csv_advisories(day_records, latest, latest["dateLabel"])
    realtime_models = train_realtime_csv_models(records)
    live_payload = _build_realtime_ml_section(realtime_models, dataset["filename"])

    return {
        "available": True,
        "filename": dataset["filename"],
        "totalRows": dataset["totalRows"],
        "validRows": dataset["validRows"],
        "skippedCount": dataset["skippedCount"],
        "skippedRows": dataset["skippedRows"],
        "startTime": dataset["startTime"],
        "endTime": dataset["endTime"],
        "dates": dataset["dates"],
        "activeDate": target_date,
        "stats": dataset["stats"],
        "records": records,
        "overview": overview,
        "daily": dataset["dates"],
        "alerts": alerts,
        "realtimeModels": realtime_models,
        "live": live_payload,
    }


def _build_realtime_ml_section(
    models: dict[str, Any],
    filename: str,
    now_dt: datetime | None = None,
) -> dict[str, Any] | None:
    """Evaluates trained CSV ML models at current wall-clock time for live + 24h + 7-day forecasts."""
    if not models.get("available"):
        return None

    now = now_dt or datetime.now()
    deltas = models.get("synopticDeltas") or [0.0]
    today_delta = float(deltas[now.timetuple().tm_yday % len(deltas)])

    cur_pred = predict_realtime_weather_at(models, now, synoptic_offset_c=today_delta)
    cur_code, cur_label = _classify_solar_state(cur_pred["tsr"], cur_pred["illumination"])

    # Compute Today's 24h range + Next 24 Hours strip
    today_24h = [
        predict_realtime_weather_at(
            models,
            now.replace(hour=hr, minute=0, second=0, microsecond=0),
            synoptic_offset_c=today_delta,
        )
        for hr in range(24)
    ]
    today_temps = [p["tem"] for p in today_24h]

    hourly_slots: list[dict[str, Any]] = []
    for offset_h in range(24):
        slot_dt = now + timedelta(hours=offset_h)
        d_idx = (slot_dt.timetuple().tm_yday) % len(deltas)
        pred = cur_pred if offset_h == 0 else predict_realtime_weather_at(models, slot_dt, synoptic_offset_c=float(deltas[d_idx]))
        s_code, s_label = _classify_solar_state(pred["tsr"], pred["illumination"])
        h12 = 12 if slot_dt.hour % 12 == 0 else slot_dt.hour % 12
        ampm = "PM" if slot_dt.hour >= 12 else "AM"
        hourly_slots.append({
            "timeLabel": "Now" if offset_h == 0 else f"{h12} {ampm}",
            "isoTime": slot_dt.strftime("%Y-%m-%d %H:%M"),
            "tempC": pred["tem"],
            "hum": pred["hum"],
            "pm2_5": pred["pm2_5"],
            "tsr": pred["tsr"],
            "conditionCode": s_code,
            "conditionLabel": s_label,
        })

    daily_forecast: list[dict[str, Any]] = []
    for day_off in range(7):
        day_dt = now + timedelta(days=day_off)
        delta_c = float(deltas[day_dt.timetuple().tm_yday % len(deltas)])
        samples = [
            predict_realtime_weather_at(
                models,
                day_dt.replace(hour=hr, minute=0, second=0, microsecond=0),
                synoptic_offset_c=delta_c,
            )
            for hr in range(0, 24, 2)
        ]
        temps = [s["tem"] for s in samples]
        hums = [s["hum"] for s in samples]
        winds = [s["wind_speed"] for s in samples]
        pm25s = [s["pm2_5"] for s in samples]
        co2s = [s["co2"] for s in samples]
        tsrs = [s["tsr"] for s in samples]
        illums = [s["illumination"] for s in samples]
        presss = [s["pressure"] for s in samples]
        s_code, s_label = _classify_solar_state(max(tsrs), max(illums))
        daily_forecast.append({
            "dateIso": day_dt.strftime("%Y-%m-%d"),
            "dtUnix": int(day_dt.timestamp()),
            "dayName": "Today" if day_off == 0 else day_dt.strftime("%a"),
            "shortDate": f"{day_dt.strftime('%b')} {day_dt.day}",
            "label": "Today" if day_off == 0 else day_dt.strftime("%d %b %Y"),
            "count": 24,
            "tempMinC": round(min(temps), 1),
            "tempMaxC": round(max(temps), 1),
            "tempAvgC": round(sum(temps) / len(temps), 1),
            "tempMorningC": round(samples[3]["tem"], 1),   # 06:00
            "tempDayC": round(max(temps), 1),
            "tempEveningC": round(samples[9]["tem"], 1),   # 18:00
            "tempNightC": round(min(temps), 1),
            "humAvg": round(sum(hums) / len(hums), 1),
            "humidity": round(sum(hums) / len(hums)),
            "windSpeedMs": round(sum(winds) / len(winds), 2),
            "windMaxMs": round(max(winds), 1),
            "pressureHpa": round(sum(presss) / len(presss), 1),
            "pressureClamped": False,
            "pm25Avg": round(sum(pm25s) / len(pm25s), 1),
            "pm25Max": max(pm25s),
            "co2Avg": round(sum(co2s) / len(co2s)),
            "tsrMax": round(max(tsrs), 1),
            "conditionCode": s_code,
            "conditionLabel": s_label,
        })

    h12_now = 12 if now.hour % 12 == 0 else now.hour % 12
    ampm_now = "PM" if now.hour >= 12 else "AM"
    live_overview = {
        "title": "Experimental CSV Model Estimate",
        "filename": filename,
        "dateIso": now.strftime("%Y-%m-%d"),
        "dateLabel": now.strftime("%d %b %Y"),
        "time": now.strftime("%d/%m/%y %H:%M:%S"),
        "timeLabel": f"{h12_now}:{now.minute:02d}:{now.second:02d} {ampm_now}",
        "readingCount": models["trainedRows"],
        "tempC": cur_pred["tem"],
        "tempMinC": round(min(today_temps), 1),
        "tempMaxC": round(max(today_temps), 1),
        "dewPointC": calculate_dew_point_c(cur_pred["tem"], cur_pred["hum"]),
        "humidity": cur_pred["hum"],
        "pressureHpa": cur_pred["pressure"],
        "pressureClamped": False,
        "windSpeedMs": cur_pred["wind_speed"],
        "windDeg": cur_pred["wind_direction_angle"],
        "windDir": cur_pred["wind_direction"],
        "windLevel": cur_pred["wind_speed_level"],
        "co2": cur_pred["co2"],
        "pm2_5": cur_pred["pm2_5"],
        "pm10": cur_pred["pm10"],
        "illumination": cur_pred["illumination"],
        "tsr": cur_pred["tsr"],
        "conditionCode": cur_code,
        "conditionLabel": cur_label,
        "intervals": hourly_slots,
    }

    return {
        "overview": live_overview,
        "hourly": hourly_slots,
        "daily": daily_forecast,
    }

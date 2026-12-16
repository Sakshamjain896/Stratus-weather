"""Local Meteorological Data Warehouse.

Separates immutable raw source files (root CSV and data/raw/) from cleaned/
normalized warehouse records (data/processed/) and trained model caches.
Supports CSV, JSON, and optional Parquet ingestion without inventing missing
columns or measurements.
"""

from __future__ import annotations

import csv
import hashlib
import json
import math
import os
from datetime import datetime, timezone
from typing import Any

from stratus.data_quality import assess_dataset_quality
from stratus.physics import calculate_dew_point_c
from stratus.timezone_engine import parse_timestamp_to_utc, resolve_local_time_info

BASE_DIR = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
RAW_DIR = os.path.join(DATA_DIR, "raw")
PROCESSED_DIR = os.path.join(DATA_DIR, "processed")
MODEL_CACHE_DIR = os.path.join(DATA_DIR, "models_cache")
MANIFEST_PATH = os.path.join(DATA_DIR, "warehouse_manifest.json")

_warehouse_cache: dict[str, tuple[float, dict[str, Any]]] = {}

# Flexible column aliases for CSV/JSON/Parquet ingestion (NOAA, NASA POWER, ERA5, IoT sensor)
COLUMN_ALIASES: dict[str, tuple[str, ...]] = {
    "timestamp": ("time", "timestamp", "datetime", "date_time", "valid_time", "date", "utc_time", "obs_time"),
    "station_id": ("station_id", "station", "id", "wmo_id", "site_id"),
    "station_name": ("station_name", "site_name", "name", "location"),
    "lat": ("lat", "latitude", "station_lat"),
    "lon": ("lon", "lng", "longitude", "station_lon"),
    "elevation": ("elevation", "elev", "elevation_m", "altitude", "alt_m"),
    "timezone": ("timezone", "tz", "iana_timezone"),
    "tem": ("tem", "temp", "temp_c", "temperature", "air_temperature", "t2m", "t_c", "tas"),
    "hum": ("hum", "humidity", "rh", "relative_humidity", "rh2m"),
    "pressure": ("pressure", "pres", "pressure_hpa", "msl", "sp", "slp", "surface_pressure"),
    "wind_speed": ("wind_speed", "wind", "wind_ms", "wind_speed_ms", "ws", "ws10m", "ff"),
    "wind_direction": ("wind_direction", "wind_dir", "wd_cardinal"),
    "wind_direction_angle": ("wind_direction_angle", "wind_deg", "wd", "wd10m", "wind_dir_deg"),
    "wind_speed_level": ("wind_speed_level", "wind_level", "beaufort"),
    "precip_mm": ("precip_mm", "precipitation", "precip", "rain", "rain_mm", "prcp", "tp"),
    "tsr": ("tsr", "solar_radiation", "shortwave_radiation", "ghi", "ssrd", "allsky_sfc_sw_dwn", "radiation"),
    "illumination": ("illumination", "lux", "illuminance"),
    "cloud_cover": ("cloud_cover", "cloud_coverage", "clouds", "tcc", "cloud_pct"),
    "dew_point": ("dew_point", "dew_point_c", "dewpoint", "td", "d2m"),
    "pm2_5": ("pm2_5", "pm25", "pm2.5"),
    "pm10": ("pm10", "pm_10"),
    "co2": ("co2", "co2_ppm"),
    "bat": ("bat", "battery", "battery_v"),
}


def ensure_warehouse_dirs() -> None:
    for d in (DATA_DIR, RAW_DIR, PROCESSED_DIR, MODEL_CACHE_DIR):
        os.makedirs(d, exist_ok=True)


def _safe_float(raw: Any) -> float | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        val = float(raw)
        return val if math.isfinite(val) else None
    text = str(raw).strip()
    if not text or text.lower() in ("na", "nan", "null", "none", "-999", "-9999"):
        return None
    try:
        val = float(text)
        return val if math.isfinite(val) else None
    except ValueError:
        return None


def _pick(row: dict[str, Any], canonical: str) -> Any:
    lower_map = {str(k).strip().lower(): v for k, v in row.items()}
    for alias in COLUMN_ALIASES.get(canonical, (canonical,)):
        if alias in lower_map and lower_map[alias] not in (None, ""):
            return lower_map[alias]
    return None


def _read_raw_rows(file_path: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Reads raw rows and optional companion metadata from CSV, JSON, or Parquet."""
    ext = os.path.splitext(file_path)[1].lower()
    meta_sidecar: dict[str, Any] = {}
    sidecar_path = file_path + ".meta.json"
    if os.path.isfile(sidecar_path):
        try:
            with open(sidecar_path, "r", encoding="utf-8") as mf:
                meta_sidecar = json.load(mf)
        except (OSError, json.JSONDecodeError):
            meta_sidecar = {}

    if ext == ".csv":
        with open(file_path, "r", encoding="utf-8-sig", newline="") as fh:
            reader = csv.DictReader(fh)
            return list(reader), meta_sidecar

    if ext == ".json":
        with open(file_path, "r", encoding="utf-8") as fh:
            payload = json.load(fh)
        if isinstance(payload, list):
            return [r for r in payload if isinstance(r, dict)], meta_sidecar
        if isinstance(payload, dict):
            station_hdr = {k: v for k, v in payload.items() if k not in ("observations", "records", "data")}
            if isinstance(payload.get("station"), dict):
                station_hdr.update(payload["station"])
            rows = payload.get("observations") or payload.get("records") or payload.get("data") or []
            merged_meta = {**station_hdr, **meta_sidecar}
            return [r for r in rows if isinstance(r, dict)], merged_meta
        raise ValueError("Unsupported JSON structure; expected array or {station, observations} object.")

    if ext == ".parquet":
        for mod_name in ("pyarrow.parquet", "fastparquet"):
            try:
                if mod_name == "pyarrow.parquet":
                    import pyarrow.parquet as pq  # type: ignore

                    table = pq.read_table(file_path)
                    return table.to_pylist(), meta_sidecar
                else:
                    import fastparquet  # type: ignore

                    pf = fastparquet.ParquetFile(file_path)
                    df = pf.to_pandas()
                    return df.to_dict(orient="records"), meta_sidecar
            except ImportError:
                continue
        raise RuntimeError(
            "Parquet import requires 'pyarrow' or 'fastparquet' installed locally. "
            "Convert the file to CSV/JSON or install pyarrow offline."
        )

    raise ValueError(f"Unsupported dataset format '{ext}'. Supported: .csv, .json, .parquet")


def _file_sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while chunk := fh.read(65536):
            h.update(chunk)
    return h.hexdigest()[:16]


def ingest_dataset_file(
    file_path: str,
    *,
    metadata_override: dict[str, Any] | None = None,
    write_processed: bool = True,
) -> dict[str, Any]:
    """Ingests, validates, normalizes, and caches a local dataset without altering raw data."""
    ensure_warehouse_dirs()
    real_path = os.path.realpath(file_path)
    mtime = os.path.getmtime(real_path) if os.path.isfile(real_path) else 0.0
    cache_key = f"{real_path}|{json.dumps(metadata_override or {}, sort_keys=True)}"
    cached = _warehouse_cache.get(cache_key)
    if cached and cached[0] == mtime:
        return cached[1]

    raw_rows, sidecar = _read_raw_rows(real_path)
    meta_in = {**sidecar, **(metadata_override or {})}
    filename = os.path.basename(real_path)

    # Extract station-level metadata if present in override, sidecar, or first valid row
    station_id = str(meta_in.get("station_id") or meta_in.get("stationId") or "").strip()
    station_name = str(meta_in.get("station_name") or meta_in.get("stationName") or "").strip()
    source_type = str(meta_in.get("source_type") or meta_in.get("sourceType") or "Local Dataset").strip()
    source_tz = str(meta_in.get("timezone") or "").strip() or None
    climate_zone = str(meta_in.get("climate_zone") or meta_in.get("climateZone") or "").strip()
    lat_val = _safe_float(meta_in.get("lat") if meta_in.get("lat") is not None else meta_in.get("latitude"))
    lon_val = _safe_float(meta_in.get("lon") if meta_in.get("lon") is not None else meta_in.get("longitude"))
    elev_val = _safe_float(meta_in.get("elevation_m") if meta_in.get("elevation_m") is not None else meta_in.get("elevation"))

    unit_warnings: list[str] = []
    kelvin_converted = 0
    pa_converted = 0
    invalid_ts = 0
    empty_core = 0
    dup_ts = 0
    seen_unix: set[int] = set()
    skipped_rows: list[dict[str, Any]] = []
    records: list[dict[str, Any]] = []

    for idx, row in enumerate(raw_rows, start=1):
        if not station_id:
            sid = _pick(row, "station_id")
            if sid:
                station_id = str(sid).strip()
        if not station_name:
            sname = _pick(row, "station_name")
            if sname:
                station_name = str(sname).strip()
        if lat_val is None:
            lat_val = _safe_float(_pick(row, "lat"))
        if lon_val is None:
            lon_val = _safe_float(_pick(row, "lon"))
        if elev_val is None:
            elev_val = _safe_float(_pick(row, "elevation"))
        if not source_tz:
            rtz = _pick(row, "timezone")
            if rtz:
                source_tz = str(rtz).strip()

        raw_ts = str(_pick(row, "timestamp") or "").strip()
        tem = _safe_float(_pick(row, "tem"))
        hum = _safe_float(_pick(row, "hum"))
        pressure = _safe_float(_pick(row, "pressure"))
        wind_speed = _safe_float(_pick(row, "wind_speed"))
        wind_deg = _safe_float(_pick(row, "wind_direction_angle"))
        wind_dir = str(_pick(row, "wind_direction") or "").strip() or None
        wind_lvl_f = _safe_float(_pick(row, "wind_speed_level"))
        precip = _safe_float(_pick(row, "precip_mm"))
        tsr = _safe_float(_pick(row, "tsr"))
        illum_f = _safe_float(_pick(row, "illumination"))
        cloud = _safe_float(_pick(row, "cloud_cover"))
        dew_pt = _safe_float(_pick(row, "dew_point"))
        pm25_f = _safe_float(_pick(row, "pm2_5"))
        pm10_f = _safe_float(_pick(row, "pm10"))
        co2_f = _safe_float(_pick(row, "co2"))
        bat = _safe_float(_pick(row, "bat"))

        # Must have timestamp and at least one primary meteorological observation
        if not raw_ts:
            invalid_ts += 1
            skipped_rows.append({"row": idx, "time": f"Row {idx}", "reason": "Missing timestamp", "bat": bat})
            continue
        if all(v is None for v in (tem, hum, pressure, wind_speed, precip, tsr)):
            empty_core += 1
            skipped_rows.append({"row": idx, "time": raw_ts, "reason": "No meteorological fields (e.g. battery-only)", "bat": bat})
            continue

        # Note: if source_tz is unknown (unlocated station), treat naive timestamp consistently as local wall time marked UTC
        utc_dt = parse_timestamp_to_utc(raw_ts, source_tz_name=source_tz or "UTC")
        if utc_dt is None:
            invalid_ts += 1
            skipped_rows.append({"row": idx, "time": raw_ts, "reason": "Unparseable timestamp", "bat": bat})
            continue

        dt_unix = int(utc_dt.timestamp())
        if dt_unix in seen_unix:
            dup_ts += 1
            skipped_rows.append({"row": idx, "time": raw_ts, "reason": "Duplicate timestamp", "bat": bat})
            continue
        seen_unix.add(dt_unix)

        # Unit normalization checks (only convert unambiguous physical units like Kelvin or Pascals)
        if tem is not None and 170.0 <= tem <= 340.0:
            tem = tem - 273.15
            kelvin_converted += 1
        if pressure is not None and 50000.0 <= pressure <= 110000.0:
            pressure = pressure / 100.0
            pa_converted += 1

        local_info = resolve_local_time_info(source_tz or "UTC", utc_dt)
        local_dt: datetime = local_info["localDatetime"]

        # Derive dew point ONLY if both tem and hum exist and dew_point wasn't provided
        dew_origin = "Observed" if dew_pt is not None else None
        if dew_pt is None and tem is not None and hum is not None and 0.0 <= hum <= 100.0:
            dew_pt = calculate_dew_point_c(tem, hum)
            dew_origin = "Derived Atmospheric Value"

        pressure_valid = (
            pressure is not None
            and not (pressure <= 605.0 and (elev_val is None or elev_val < 2500.0))
            and 500.0 <= pressure <= 1100.0
        )

        rec: dict[str, Any] = {
            "time": raw_ts,
            "dtUnix": dt_unix,
            "utcIso": utc_dt.isoformat(),
            "dateIso": local_dt.strftime("%Y-%m-%d"),
            "dateLabel": local_dt.strftime("%d %b %Y"),
            "timeLabel": local_dt.strftime("%H:%M"),
            "month": local_dt.month,
            "hour": local_dt.hour + local_dt.minute / 60.0,
            "tem": round(tem, 2) if tem is not None else None,
            "hum": round(hum, 1) if hum is not None else None,
            "pressure": round(pressure, 2) if pressure is not None else None,
            "pressureValid": pressure_valid,
            "wind_speed": round(wind_speed, 2) if wind_speed is not None else None,
            "wind_direction": wind_dir,
            "wind_direction_angle": round(wind_deg, 1) if wind_deg is not None else None,
            "wind_speed_level": int(round(wind_lvl_f)) if wind_lvl_f is not None else None,
            "precip_mm": round(precip, 2) if precip is not None else None,
            "tsr": round(tsr, 1) if tsr is not None else None,
            "illumination": int(round(illum_f)) if illum_f is not None else None,
            "cloud_cover": round(cloud, 1) if cloud is not None else None,
            "dew_point": round(dew_pt, 1) if dew_pt is not None else None,
            "dewPointOrigin": dew_origin,
            "pm2_5": int(round(pm25_f)) if pm25_f is not None else None,
            "pm10": int(round(pm10_f)) if pm10_f is not None else None,
            "co2": int(round(co2_f)) if co2_f is not None else None,
            "bat": bat,
        }
        records.append(rec)

    if kelvin_converted > 0:
        unit_warnings.append(f"Converted {kelvin_converted} temperature value(s) from Kelvin to °C.")
    if pa_converted > 0:
        unit_warnings.append(f"Converted {pa_converted} pressure value(s) from Pascals (Pa) to hPa.")

    records.sort(key=lambda r: r["dtUnix"])

    if not station_id:
        station_id = f"station-{os.path.splitext(filename)[0].lower()}"
    if not station_name:
        station_name = os.path.splitext(filename)[0]

    has_coords = lat_val is not None and lon_val is not None
    if source_type == "Local Dataset" and filename == "Weather-selected-columns.csv":
        source_type = "Unlocated Historical IoT Sensor CSV"

    station_meta = {
        "stationId": station_id,
        "stationName": station_name,
        "datasetName": filename,
        "sourcePath": real_path,
        "sourceHash": _file_sha256(real_path),
        "sourceType": source_type,
        "lat": round(lat_val, 4) if lat_val is not None else None,
        "lon": round(lon_val, 4) if lon_val is not None else None,
        "elevationM": round(elev_val, 1) if elev_val is not None else None,
        "timezone": source_tz or ("UTC (Unverified Local Sensor Clock)" if not has_coords else "UTC"),
        "ianaTimezone": source_tz,
        "climateZone": climate_zone,
    }

    quality = assess_dataset_quality(
        records,
        total_raw_rows=len(raw_rows),
        invalid_timestamp_rows=invalid_ts,
        duplicate_timestamp_count=dup_ts,
        empty_core_rows=empty_core,
        station_meta=station_meta,
        unit_warnings=unit_warnings,
    )
    station_meta["qualityScore"] = quality["qualityScore"]
    station_meta["monthsCovered"] = quality["seasonalCoverage"]["monthsCovered"]

    # Daily aggregations strictly from observed records
    daily = _summarize_daily(records)
    stats = _summarize_overall(records, quality)

    processed_payload = {
        "available": len(records) > 0,
        "station": station_meta,
        "filename": filename,
        "totalRows": len(raw_rows),
        "validRows": len(records),
        "skippedCount": len(skipped_rows),
        "skippedRows": skipped_rows[:50],
        "startTime": records[0]["time"] if records else None,
        "endTime": records[-1]["time"] if records else None,
        "startIso": records[0]["dateIso"] if records else None,
        "endIso": records[-1]["dateIso"] if records else None,
        "quality": quality,
        "stats": stats,
        "dates": daily,
        "records": records,
    }

    if write_processed:
        proc_file = os.path.join(PROCESSED_DIR, f"{station_meta['stationId']}__{station_meta['sourceHash']}.json")
        try:
            with open(proc_file, "w", encoding="utf-8") as pf:
                json.dump(
                    {
                        "station": station_meta,
                        "quality": quality,
                        "stats": stats,
                        "dates": daily,
                        "recordCount": len(records),
                    },
                    pf,
                    indent=2,
                )
        except OSError:
            pass

    _warehouse_cache[cache_key] = (mtime, processed_payload)
    return processed_payload


def _summarize_daily(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_day: dict[str, list[dict[str, Any]]] = {}
    for r in records:
        by_day.setdefault(r["dateIso"], []).append(r)

    daily: list[dict[str, Any]] = []
    for date_iso in sorted(by_day.keys()):
        bucket = by_day[date_iso]
        temps = [r["tem"] for r in bucket if r.get("tem") is not None]
        hums = [r["hum"] for r in bucket if r.get("hum") is not None]
        winds = [r["wind_speed"] for r in bucket if r.get("wind_speed") is not None]
        valid_p = [r["pressure"] for r in bucket if r.get("pressureValid") and r.get("pressure") is not None]
        all_p = [r["pressure"] for r in bucket if r.get("pressure") is not None]
        pm25s = [r["pm2_5"] for r in bucket if r.get("pm2_5") is not None]
        co2s = [r["co2"] for r in bucket if r.get("co2") is not None]
        tsrs = [r["tsr"] for r in bucket if r.get("tsr") is not None]
        precips = [r["precip_mm"] for r in bucket if r.get("precip_mm") is not None]
        dt_obj = datetime.strptime(date_iso, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        mid = bucket[len(bucket) // 2]

        daily.append({
            "dateIso": date_iso,
            "dtUnix": int(mid["dtUnix"]),
            "dayName": dt_obj.strftime("%a"),
            "shortDate": f"{dt_obj.strftime('%b')} {dt_obj.day}",
            "label": bucket[0]["dateLabel"],
            "count": len(bucket),
            "tempMinC": round(min(temps), 1) if temps else None,
            "tempMaxC": round(max(temps), 1) if temps else None,
            "tempAvgC": round(sum(temps) / len(temps), 1) if temps else None,
            "tempMorningC": round(temps[0], 1) if temps else None,
            "tempDayC": round(max(temps), 1) if temps else None,
            "tempEveningC": round(temps[-1], 1) if temps else None,
            "tempNightC": round(min(temps), 1) if temps else None,
            "humAvg": round(sum(hums) / len(hums), 1) if hums else None,
            "windSpeedMs": round(sum(winds) / len(winds), 2) if winds else None,
            "windMaxMs": round(max(winds), 1) if winds else None,
            "pressureHpa": round(sum(valid_p) / len(valid_p), 1) if valid_p else (round(sum(all_p) / len(all_p), 1) if all_p else None),
            "pressureClamped": bool(all_p) and not valid_p,
            "pm25Avg": round(sum(pm25s) / len(pm25s), 1) if pm25s else None,
            "pm25Max": max(pm25s) if pm25s else None,
            "co2Avg": round(sum(co2s) / len(co2s)) if co2s else None,
            "tsrMax": round(max(tsrs), 1) if tsrs else None,
            "precipMm": round(sum(precips), 1) if precips else None,
            "latestTime": bucket[-1]["time"],
        })
    return daily


def _summarize_overall(records: list[dict[str, Any]], quality: dict[str, Any]) -> dict[str, Any] | None:
    if not records:
        return None
    temps = [r["tem"] for r in records if r.get("tem") is not None]
    hums = [r["hum"] for r in records if r.get("hum") is not None]
    winds = [r["wind_speed"] for r in records if r.get("wind_speed") is not None]
    valid_p = [r["pressure"] for r in records if r.get("pressureValid") and r.get("pressure") is not None]
    all_p = [r["pressure"] for r in records if r.get("pressure") is not None]
    pm25s = [r["pm2_5"] for r in records if r.get("pm2_5") is not None]
    pm10s = [r["pm10"] for r in records if r.get("pm10") is not None]
    co2s = [r["co2"] for r in records if r.get("co2") is not None]
    tsrs = [r["tsr"] for r in records if r.get("tsr") is not None]
    illums = [r["illumination"] for r in records if r.get("illumination") is not None]
    precips = [r["precip_mm"] for r in records if r.get("precip_mm") is not None]

    dir_counts: dict[str, int] = {}
    for r in records:
        d = r.get("wind_direction")
        if d:
            dir_counts[d] = dir_counts.get(d, 0) + 1
    dom_dir = max(dir_counts.items(), key=lambda x: x[1])[0] if dir_counts else None

    p_src = valid_p or all_p
    return {
        "tempAvgC": round(sum(temps) / len(temps), 1) if temps else None,
        "tempMinC": round(min(temps), 1) if temps else None,
        "tempMaxC": round(max(temps), 1) if temps else None,
        "humAvg": round(sum(hums) / len(hums), 1) if hums else None,
        "humMin": round(min(hums), 1) if hums else None,
        "humMax": round(max(hums), 1) if hums else None,
        "windAvgMs": round(sum(winds) / len(winds), 2) if winds else None,
        "windMaxMs": round(max(winds), 1) if winds else None,
        "dominantWindDir": dom_dir,
        "pressureAvgHpa": round(sum(p_src) / len(p_src), 1) if p_src else None,
        "pressureMinHpa": round(min(p_src), 1) if p_src else None,
        "pressureMaxHpa": round(max(p_src), 1) if p_src else None,
        "clampedPressureCount": quality["anomalies"]["pressureFloorCount"],
        "pm25Avg": round(sum(pm25s) / len(pm25s), 1) if pm25s else None,
        "pm25Max": max(pm25s) if pm25s else None,
        "pm10Avg": round(sum(pm10s) / len(pm10s), 1) if pm10s else None,
        "pm10Max": max(pm10s) if pm10s else None,
        "co2Avg": round(sum(co2s) / len(co2s)) if co2s else None,
        "co2Min": min(co2s) if co2s else None,
        "co2Max": max(co2s) if co2s else None,
        "tsrAvg": round(sum(tsrs) / len(tsrs), 1) if tsrs else None,
        "tsrMax": round(max(tsrs), 1) if tsrs else None,
        "illumAvg": round(sum(illums) / len(illums)) if illums else None,
        "illumMax": max(illums) if illums else None,
        "precipTotalMm": round(sum(precips), 1) if precips else None,
    }


def discover_warehouse_datasets(primary_csv_path: str | None = None) -> list[dict[str, Any]]:
    """Loads all datasets in the local warehouse: root CSV + any files in data/raw/."""
    ensure_warehouse_dirs()
    candidates: list[str] = []

    if primary_csv_path and os.path.isfile(primary_csv_path):
        candidates.append(os.path.realpath(primary_csv_path))
    else:
        for fname in ("Weather-selected-columns.csv", "Weather.csv"):
            p = os.path.join(BASE_DIR, fname)
            if os.path.isfile(p):
                candidates.append(os.path.realpath(p))
                break

    if os.path.isdir(RAW_DIR):
        for fname in sorted(os.listdir(RAW_DIR)):
            if fname.lower().endswith((".csv", ".json", ".parquet")):
                rp = os.path.realpath(os.path.join(RAW_DIR, fname))
                if rp not in candidates:
                    candidates.append(rp)

    datasets: list[dict[str, Any]] = []
    manifest_entries: list[dict[str, Any]] = []
    for path in candidates:
        try:
            ds = ingest_dataset_file(path)
            datasets.append(ds)
            manifest_entries.append(ds["station"])
        except Exception as exc:
            manifest_entries.append({
                "stationId": os.path.basename(path),
                "datasetName": os.path.basename(path),
                "sourcePath": path,
                "error": str(exc),
            })

    try:
        with open(MANIFEST_PATH, "w", encoding="utf-8") as mf:
            json.dump({"updatedUtc": datetime.now(timezone.utc).isoformat(), "stations": manifest_entries}, mf, indent=2)
    except OSError:
        pass

    return datasets


def save_uploaded_raw_dataset(filename: str, content: bytes, metadata: dict[str, Any] | None = None) -> dict[str, Any]:
    """Saves a user-provided local dataset into data/raw/ (preserving raw immutability) and ingests it."""
    ensure_warehouse_dirs()
    safe_name = os.path.basename(filename).replace("..", "_")
    if not safe_name.lower().endswith((".csv", ".json", ".parquet")):
        raise ValueError("Only .csv, .json, and .parquet datasets are supported.")
    target_path = os.path.join(RAW_DIR, safe_name)
    with open(target_path, "wb") as fh:
        fh.write(content)
    if metadata:
        with open(target_path + ".meta.json", "w", encoding="utf-8") as mf:
            json.dump(metadata, mf, indent=2)
    return ingest_dataset_file(target_path, metadata_override=metadata)

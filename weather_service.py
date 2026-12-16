"""STRATUS Meteorological Orchestration Service.

Connects the local Data Warehouse, Offline Geospatial & Timezone Engines,
Data Quality Intelligence, Physics Validation, Multi-Model ML Engine, Spatial
Validation, and Scientific Advisory Engine with zero external API dependencies.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from stratus.alerts import generate_scientific_advisories
from stratus.geospatial import load_gazetteer, resolve_location, select_stations_for_location
from stratus.ml_engine import generate_location_forecast, train_and_evaluate_station_suite
from stratus.physics import classify_weather_condition, compute_derived_quantities, validate_atmospheric_state
from stratus.spatial import evaluate_held_out_stations
from stratus.timezone_engine import resolve_local_time_info
from stratus.warehouse import discover_warehouse_datasets

ADDITIONAL_DATASET_SOURCES = [
    {
        "source": "NOAA Integrated Surface Database (ISD)",
        "dataType": "Actual Station Observations (Sub-hourly / Hourly)",
        "coverageNeeded": "Patiala / Chandigarh (VICG) / Ambala / Ludhiana stations for >= 2 full years",
        "variables": "Air temperature, dew point, SLP/station pressure, wind speed/dir, precipitation, sky cover",
        "ingestion": "Download CSV offline from NOAA NCEI and drop into data/raw/ with station lat/lon/elev.",
    },
    {
        "source": "NOAA Global Historical Climatology Network (GHCN-Daily)",
        "dataType": "Actual Station Observations (Daily Tmax/Tmin/Precip)",
        "coverageNeeded": "Northern India / Punjab stations spanning all 12 months",
        "variables": "TMAX, TMIN, PRCP, TAVG",
        "ingestion": "Download station CSV offline and import via Warehouse Importer.",
    },
    {
        "source": "IMD Historical Data (India Meteorological Department)",
        "dataType": "Official Regional Station Observations (where accessible & permitted)",
        "coverageNeeded": "Punjab & Haryana stations (Patiala, Chandigarh, Ambala, Amritsar, Ludhiana)",
        "variables": "Hourly/daily temperature, RH, rainfall, wind, MSLP",
        "ingestion": "Export licensed local CSV/JSON and place in data/raw/.",
    },
    {
        "source": "Copernicus ERA5 Historical Reanalysis",
        "dataType": "Historical Reanalysis (Gridded Model-Assimilated, NOT raw station obs)",
        "coverageNeeded": "Punjab grid cell (30.5°N, 76.6°E) multi-year hourly series",
        "variables": "2m temp, 2m dewpoint, surface pressure, 10m u/v wind, total precip, SSRD solar",
        "ingestion": "Convert manually downloaded NetCDF/CSV to CSV/JSON/Parquet with explicit sourceType='Reanalysis'.",
    },
    {
        "source": "NASA POWER Downloadable Datasets",
        "dataType": "Satellite/Reanalysis Derived Historical Data",
        "coverageNeeded": "Point download for Rajpura (30.48°N, 76.59°E), multi-year hourly/daily",
        "variables": "T2M, RH2M, PS, WS10M, WD10M, PRECTOTCORR, ALLSKY_SFC_SW_DWN",
        "ingestion": "Download CSV manually from NASA POWER Data Access Viewer and drop into data/raw/.",
    },
    {
        "source": "GeoNames & Natural Earth Offline Datasets",
        "dataType": "Offline Geographical Gazetteer & Coastline/Boundary Vectors",
        "coverageNeeded": "IN.txt / cities500.txt + Natural Earth 50m/110m GeoJSON",
        "variables": "City coords, elevation, district/state, IANA timezone, borders",
        "ingestion": "Place GeoNames .txt files into data/geo/ (zero API calls).",
    },
]

_suite_memory_cache: dict[str, dict[str, Any]] = {}


def _get_or_train_suite(ds: dict[str, Any]) -> dict[str, Any]:
    st = ds.get("station") or {}
    key = f"{st.get('stationId')}|{st.get('sourceHash')}"
    if key not in _suite_memory_cache:
        _suite_memory_cache[key] = train_and_evaluate_station_suite(ds)
    return _suite_memory_cache[key]


def build_stratus_state(
    *,
    location_query: str | None = None,
    dataset_id: str | None = None,
    date_iso: str | None = None,
    csv_path: str | None = None,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Builds the full, scientifically transparent STRATUS application payload."""
    ref_utc = now_utc or datetime.now(timezone.utc)
    datasets = discover_warehouse_datasets(primary_csv_path=csv_path)

    if not datasets or not any(d.get("available") for d in datasets):
        return {
            "available": False,
            "datasets": [],
            "activeDataset": None,
            "location": None,
            "forecast": None,
            "alerts": [],
            "additionalDatasetRequirements": ADDITIONAL_DATASET_SOURCES,
            "gazetteerCount": len(load_gazetteer()),
        }

    # Pick active dataset for Dataset Explorer & Model Benchmark
    active_ds = next(
        (d for d in datasets if dataset_id and d["station"]["stationId"] == dataset_id),
        datasets[0],
    )
    active_suite = _get_or_train_suite(active_ds)

    # Summarize all warehouse stations for selector & offline map
    station_summaries = [d["station"] for d in datasets if d.get("available")]
    held_out = evaluate_held_out_stations(datasets)

    # Resolve target location if provided
    location = resolve_location(location_query) if (location_query and location_query.strip()) else None
    station_selection = None
    forecast = None

    if location is not None:
        if location.get("found"):
            tz_info = resolve_local_time_info(location["timezone"], ref_utc)
            target_month = tz_info["localDatetime"].month
            station_selection = select_stations_for_location(
                location,
                station_summaries,
                target_month=target_month,
            )
            matched_ds = None
            matched_suite = None
            if station_selection.get("supported") and station_selection.get("selectedStation"):
                sel_id = station_selection["selectedStation"]["stationId"]
                matched_ds = next((d for d in datasets if d["station"]["stationId"] == sel_id), None)
                if matched_ds:
                    matched_suite = _get_or_train_suite(matched_ds)
                    active_ds = matched_ds
                    active_suite = matched_suite
            forecast = generate_location_forecast(
                location,
                station_selection,
                matched_ds,
                matched_suite,
                now_utc=ref_utc,
            )
        else:
            station_selection = {
                "supported": False,
                "reason": location.get("error"),
                "selectedStation": None,
                "candidateStations": [],
                "rejectedStations": [],
            }
            forecast = generate_location_forecast(
                location,
                station_selection,
                None,
                None,
                now_utc=ref_utc,
            )

    # Historical dataset overview (for active dataset explorer / default unlocated view)
    records = active_ds["records"]
    target_date = date_iso if (date_iso and any(r["dateIso"] == date_iso for r in records)) else records[-1]["dateIso"]
    day_records = [r for r in records if r["dateIso"] == target_date]
    latest = day_records[-1]
    day_temps = [r["tem"] for r in day_records if r.get("tem") is not None]
    cond = classify_weather_condition(
        tsr_wm2=latest.get("tsr"),
        humidity_pct=latest.get("hum"),
        dew_point_depression_c=(
            round(latest["tem"] - latest["dew_point"], 1)
            if (latest.get("tem") is not None and latest.get("dew_point") is not None)
            else None
        ),
        wind_speed_ms=latest.get("wind_speed"),
        precip_mm=latest.get("precip_mm"),
        cloud_cover_pct=latest.get("cloud_cover"),
        temp_c=latest.get("tem"),
    )
    derived_hist = (
        compute_derived_quantities(
            latest["tem"],
            latest.get("hum"),
            latest.get("wind_speed"),
            latest.get("pressure") if latest.get("pressureValid") else None,
        )
        if latest.get("tem") is not None
        else {}
    )
    phys_hist = validate_atmospheric_state(
        latest,
        elevation_m=active_ds["station"].get("elevationM"),
    )

    historical_overview = {
        "origin": "Historical Observation",
        "title": f"{active_ds['station']['stationName']} · Historical Record ({latest['dateLabel']})",
        "filename": active_ds["filename"],
        "station": active_ds["station"],
        "dateIso": target_date,
        "dateLabel": latest["dateLabel"],
        "time": latest["time"],
        "timeLabel": latest["timeLabel"],
        "readingCount": len(day_records),
        "tempC": latest.get("tem"),
        "tempMinC": round(min(day_temps), 1) if day_temps else None,
        "tempMaxC": round(max(day_temps), 1) if day_temps else None,
        "dewPointC": latest.get("dew_point"),
        "dewPointOrigin": latest.get("dewPointOrigin"),
        "humidity": latest.get("hum"),
        "pressureHpa": latest.get("pressure"),
        "pressureValid": latest.get("pressureValid", True),
        "pressureClamped": not latest.get("pressureValid", True),
        "windSpeedMs": latest.get("wind_speed"),
        "windDeg": latest.get("wind_direction_angle"),
        "windDir": latest.get("wind_direction"),
        "windLevel": latest.get("wind_speed_level"),
        "co2": latest.get("co2"),
        "pm2_5": latest.get("pm2_5"),
        "pm10": latest.get("pm10"),
        "illumination": latest.get("illumination"),
        "tsr": latest.get("tsr"),
        "precipMm": latest.get("precip_mm"),
        "cloudCover": latest.get("cloud_cover"),
        "conditionCode": cond["code"],
        "conditionLabel": cond["label"],
        "derived": derived_hist,
        "physicsValidation": phys_hist,
        "intervals": [
            {
                "time": r["time"],
                "timeLabel": r["timeLabel"],
                "tempC": r.get("tem"),
                "hum": r.get("hum"),
                "tsr": r.get("tsr"),
                "pm2_5": r.get("pm2_5"),
                "origin": "Historical Observation",
            }
            for r in day_records[-16:]
        ],
    }

    alerts = generate_scientific_advisories(forecast, active_ds)

    # Prepare serializable ML report (strip private _finalModels)
    serializable_evals: dict[str, dict[str, Any]] = {}
    for var, horizons_map in (active_suite.get("evaluations") or {}).items():
        serializable_evals[var] = {}
        for h, ev in horizons_map.items():
            serializable_evals[var][str(h)] = {k: v for k, v in ev.items() if not k.startswith("_")}

    ml_report = {
        "available": active_suite.get("available", False),
        "stationId": active_suite.get("stationId"),
        "datasetName": active_suite.get("datasetName"),
        "trainedRows": active_suite.get("trainedRows", 0),
        "summary": active_suite.get("summary", []),
        "evaluations": serializable_evals,
        "heldOutStationValidation": held_out,
    }

    # Build station markers for offline weather map
    map_stations = []
    for ds in datasets:
        if not ds.get("available"):
            continue
        st = ds["station"]
        rec_last = ds["records"][-1]
        map_stations.append({
            **st,
            "latestTime": rec_last["time"],
            "latestTempC": rec_last.get("tem"),
            "latestHum": rec_last.get("hum"),
            "latestPressureHpa": rec_last.get("pressure") if rec_last.get("pressureValid") else None,
            "latestWindMs": rec_last.get("wind_speed"),
            "latestWindDeg": rec_last.get("wind_direction_angle"),
        })

    return {
        "available": True,
        "generatedUtc": ref_utc.isoformat(),
        "warehouseDatasets": [
            {
                "station": d["station"],
                "filename": d["filename"],
                "validRows": d["validRows"],
                "totalRows": d["totalRows"],
                "skippedCount": d["skippedCount"],
                "startTime": d["startTime"],
                "endTime": d["endTime"],
                "quality": d["quality"],
            }
            for d in datasets
        ],
        "activeDatasetId": active_ds["station"]["stationId"],
        "filename": active_ds["filename"],
        "totalRows": active_ds["totalRows"],
        "validRows": active_ds["validRows"],
        "skippedCount": active_ds["skippedCount"],
        "skippedRows": active_ds["skippedRows"],
        "startTime": active_ds["startTime"],
        "endTime": active_ds["endTime"],
        "quality": active_ds["quality"],
        "stats": active_ds["stats"],
        "dates": active_ds["dates"],
        "activeDate": target_date,
        "records": records,
        "historicalOverview": historical_overview,
        "location": location,
        "stationSelection": station_selection,
        "forecast": forecast,
        "mlReport": ml_report,
        "alerts": alerts,
        "mapStations": map_stations,
        "gazetteer": load_gazetteer(),
        "additionalDatasetRequirements": ADDITIONAL_DATASET_SOURCES,
    }

"""Scientifically Justified Dataset-Derived & Model-Generated Weather Advisory Engine.

Replaces misleading alerts with physically grounded advisories labeled explicitly
as Model-Generated / Dataset-Derived (never official government warnings).
Disables forecast advisories when geographical/seasonal coverage is insufficient.
"""

from __future__ import annotations

from typing import Any


def generate_scientific_advisories(
    forecast: dict[str, Any] | None,
    station_dataset: dict[str, Any] | None,
    prefs: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Generates validated advisories from forecast/observations with strict coverage gating."""
    prefs = prefs or {}
    alerts: list[dict[str, Any]] = []

    if forecast and not forecast.get("supported"):
        alerts.append({
            "id": "coverage-disabled",
            "event": "Forecast Advisories Disabled (Insufficient Coverage)",
            "sourceType": "Dataset Coverage Check",
            "severity": "info",
            "isOfficialWarning": False,
            "headline": f"No weather alerts issued for {forecast.get('location', {}).get('name', 'selected location')}",
            "description": forecast.get("reason") or "Location lacks compatible local meteorological observations for the current season.",
            "instruction": "Import local historical station observations (e.g. NOAA ISD/GHCN, NASA POWER, ERA5, or IMD CSV/JSON) into data/raw/.",
        })
        return alerts

    if forecast and forecast.get("supported") and forecast.get("currentEstimate"):
        cur = forecast["currentEstimate"]
        loc_name = forecast["location"]["name"]
        origin = forecast.get("origin", "Model-Generated")
        temp_c = cur.get("tempC")
        tmax = cur.get("tempMax24hC")
        tmin = cur.get("tempMin24hC")
        hum = cur.get("hum")
        dew = cur.get("dewPointC")
        wind_ms = cur.get("windSpeedMs")
        precip = cur.get("precipMm")
        pm25 = cur.get("pm2_5")
        derived = cur.get("derived") or {}
        hi = (derived.get("heatIndex") or {}).get("valueC")
        wc = (derived.get("windChill") or {}).get("valueC")

        high_thresh = float(prefs.get("extremeHighTempC", 38.0))
        low_thresh = float(prefs.get("extremeLowTempC", 4.0))
        wind_thresh_kmh = float(prefs.get("highWindThresholdKmh", 35.0))
        pm25_thresh = float(prefs.get("pm25Threshold", 60.0))

        # Heat stress (requires actual high temp or applicable Heat Index >= 38 C)
        if (tmax is not None and tmax >= high_thresh) or (hi is not None and hi >= 38.0):
            metric_txt = f"Heat Index {hi:.1f}°C" if hi is not None else f"24h max {tmax:.1f}°C"
            alerts.append({
                "id": "model-heat-stress",
                "event": f"Model-Generated Heat Stress Advisory ({origin})",
                "sourceType": f"Model-Generated · {origin}",
                "severity": "warning",
                "isOfficialWarning": False,
                "headline": f"Elevated thermal load estimated for {loc_name} ({metric_txt})",
                "description": f"Derived from {forecast['stationMeta']['datasetName']} (not an official meteorological agency warning).",
                "instruction": "Verify against local official meteorological bulletins before taking safety action.",
            })

        # Cold / frost stress
        if (tmin is not None and tmin <= low_thresh) or (wc is not None and wc <= 0.0):
            metric_txt = f"Wind Chill {wc:.1f}°C" if wc is not None else f"24h min {tmin:.1f}°C"
            alerts.append({
                "id": "model-cold-stress",
                "event": f"Model-Generated Cold Conditions Advisory ({origin})",
                "sourceType": f"Model-Generated · {origin}",
                "severity": "warning" if (tmin is not None and tmin <= 0.0) else "advisory",
                "isOfficialWarning": False,
                "headline": f"Cold conditions estimated for {loc_name} ({metric_txt})",
                "description": f"Derived from {forecast['stationMeta']['datasetName']} (not an official meteorological agency warning).",
                "instruction": "Plan cold-weather protection if corroborated by local station observations.",
            })

        # Radiation fog risk: small dew-point depression + high RH + light winds
        if (
            temp_c is not None
            and dew is not None
            and hum is not None
            and (temp_c - dew) <= 2.0
            and hum >= 90.0
            and (wind_ms is None or wind_ms <= 3.0)
        ):
            alerts.append({
                "id": "model-fog-risk",
                "event": f"Dataset-Derived Fog Risk ({origin})",
                "sourceType": f"Model-Generated · {origin}",
                "severity": "advisory",
                "isOfficialWarning": False,
                "headline": f"Near-saturated air in {loc_name} (RH {hum:.1f}%, dew-point spread {temp_c - dew:.1f}°C)",
                "description": "Low dew-point depression with light wind favors mist/fog formation.",
                "instruction": "Monitor visibility if traveling during late night or early morning.",
            })

        # Strong wind risk
        if wind_ms is not None and wind_ms * 3.6 >= wind_thresh_kmh:
            alerts.append({
                "id": "model-strong-wind",
                "event": f"Model-Generated Wind Advisory ({origin})",
                "sourceType": f"Model-Generated · {origin}",
                "severity": "advisory",
                "isOfficialWarning": False,
                "headline": f"Estimated wind {wind_ms * 3.6:.0f} km/h exceeds {wind_thresh_kmh:.0f} km/h threshold",
                "description": f"Derived from {forecast['stationMeta']['datasetName']}.",
                "instruction": "Account for gusty conditions in outdoor planning.",
            })

        # Heavy rainfall risk (only when precipitation is supported in dataset)
        if precip is not None and precip >= 15.0:
            alerts.append({
                "id": "model-heavy-rain",
                "event": f"Model-Generated Heavy Rainfall Risk ({origin})",
                "sourceType": f"Model-Generated · {origin}",
                "severity": "warning",
                "isOfficialWarning": False,
                "headline": f"Estimated rainfall {precip:.1f} mm/h in {loc_name}",
                "description": "Derived from precipitation-capable local dataset.",
                "instruction": "Monitor drainage and travel conditions.",
            })

        # Air quality (only when PM2.5 is supported)
        if pm25 is not None and pm25 >= pm25_thresh:
            alerts.append({
                "id": "model-pm25",
                "event": f"Dataset-Derived Elevated PM2.5 ({origin})",
                "sourceType": f"Model-Generated · {origin}",
                "severity": "warning",
                "isOfficialWarning": False,
                "headline": f"Estimated PM2.5 {pm25} µg/m³ exceeds {pm25_thresh:.0f} µg/m³",
                "description": "Derived from particulate sensor history.",
                "instruction": "Consider reducing prolonged outdoor exertion.",
            })

    # Always append dataset-level sensor anomaly notices when viewing raw warehouse quality
    if station_dataset and station_dataset.get("quality"):
        q = station_dataset["quality"]
        p_floor = q["anomalies"]["pressureFloorCount"]
        if p_floor > 0:
            alerts.append({
                "id": "dq-pressure-floor",
                "event": "Dataset Quality Notice: Barometer Floor (600 hPa)",
                "sourceType": "Data Quality Intelligence",
                "severity": "info",
                "isOfficialWarning": False,
                "headline": f"{p_floor} of {q['validRows']} rows in {station_dataset['filename']} report clamped 600.0 hPa",
                "description": "Clamped sensor floor rows are flagged invalid and excluded from pressure modeling and air density calculations.",
                "instruction": "Inspect the Data Quality report before using pressure features.",
            })

    return alerts

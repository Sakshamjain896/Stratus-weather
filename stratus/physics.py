"""Centralized Meteorological Physics Validation & Derived Quantities Engine.

Enforces physical bounds, validates predictions against solar geometry and
thermodynamic constraints, and computes derived atmospheric quantities while
strictly respecting formula applicability limits.
"""

from __future__ import annotations

import math
from typing import Any


def calculate_dew_point_c(temp_c: float, humidity_pct: float) -> float:
    """Magnus-Tetens dew point (C), bounded so Td <= T."""
    rh = max(0.5, min(100.0, float(humidity_pct)))
    a = 17.625
    b = 243.04
    gamma = math.log(rh / 100.0) + (a * temp_c) / (b + temp_c)
    td = (b * gamma) / (a - gamma)
    return round(min(float(temp_c), td), 1)


def calculate_vapor_pressure_hpa(temp_c: float, humidity_pct: float | None = None) -> dict[str, float | None]:
    """Computes saturation vapor pressure es(T) and actual vapor pressure e(T, RH) in hPa."""
    es = 6.112 * math.exp((17.67 * temp_c) / (temp_c + 243.5))
    e = None
    if humidity_pct is not None:
        rh = max(0.0, min(100.0, float(humidity_pct)))
        e = es * (rh / 100.0)
    return {
        "saturationVaporPressureHpa": round(es, 2),
        "actualVaporPressureHpa": round(e, 2) if e is not None else None,
    }


def calculate_heat_index_c(temp_c: float, humidity_pct: float) -> dict[str, Any]:
    """NOAA Rothfusz Heat Index. Valid only when T >= 26.7 C (80 F) and RH >= 40%."""
    if temp_c < 26.7 or humidity_pct < 40.0:
        return {
            "valueC": None,
            "applicable": False,
            "reason": "Heat Index requires T >= 26.7°C and RH >= 40%",
        }
    t_f = temp_c * 9.0 / 5.0 + 32.0
    rh = max(0.0, min(100.0, float(humidity_pct)))
    hi_f = (
        -42.379
        + 2.04901523 * t_f
        + 10.14333127 * rh
        - 0.22475541 * t_f * rh
        - 0.00683783 * t_f * t_f
        - 0.05481717 * rh * rh
        + 0.00122874 * t_f * t_f * rh
        + 0.00085282 * t_f * rh * rh
        - 0.00000199 * t_f * t_f * rh * rh
    )
    if rh < 13.0 and 80.0 <= t_f <= 112.0:
        hi_f -= ((13.0 - rh) / 4.0) * math.sqrt((17.0 - abs(t_f - 95.0)) / 17.0)
    elif rh > 85.0 and 80.0 <= t_f <= 87.0:
        hi_f += ((rh - 85.0) / 10.0) * ((87.0 - t_f) / 5.0)
    hi_c = (hi_f - 32.0) * 5.0 / 9.0
    return {"valueC": round(hi_c, 1), "applicable": True, "reason": "NOAA Rothfusz regression"}


def calculate_wind_chill_c(temp_c: float, wind_speed_ms: float) -> dict[str, Any]:
    """Environment Canada / NWS Wind Chill. Valid only when T <= 10 C and wind > 4.8 km/h."""
    wind_kmh = max(0.0, float(wind_speed_ms)) * 3.6
    if temp_c > 10.0 or wind_kmh <= 4.8:
        return {
            "valueC": None,
            "applicable": False,
            "reason": "Wind Chill requires T <= 10°C and wind > 4.8 km/h",
        }
    v_pow = wind_kmh ** 0.16
    wc = 13.12 + 0.6215 * temp_c - 11.37 * v_pow + 0.3965 * temp_c * v_pow
    return {"valueC": round(wc, 1), "applicable": True, "reason": "NWS/Environment Canada formula"}


def calculate_apparent_temperature_c(
    temp_c: float,
    humidity_pct: float,
    wind_speed_ms: float,
) -> float:
    """Australian Bureau of Meteorology Apparent Temperature (Steadman)."""
    vp = calculate_vapor_pressure_hpa(temp_c, humidity_pct)["actualVaporPressureHpa"] or 0.0
    at = temp_c + 0.33 * vp - 0.70 * max(0.0, float(wind_speed_ms)) - 4.00
    return round(at, 1)


def calculate_air_density_kg_m3(
    temp_c: float,
    pressure_hpa: float | None,
    humidity_pct: float | None = None,
) -> float | None:
    """Computes moist air density (kg/m3) using ideal gas law for dry air + water vapor."""
    if pressure_hpa is None or pressure_hpa < 500.0 or pressure_hpa > 1100.0:
        return None
    t_k = temp_c + 273.15
    if t_k <= 0.0:
        return None
    p_pa = pressure_hpa * 100.0
    e_pa = 0.0
    if humidity_pct is not None:
        e_hpa = calculate_vapor_pressure_hpa(temp_c, humidity_pct)["actualVaporPressureHpa"] or 0.0
        e_pa = min(p_pa * 0.2, e_hpa * 100.0)
    pd_pa = p_pa - e_pa
    r_d = 287.058
    r_v = 461.495
    rho = (pd_pa / (r_d * t_k)) + (e_pa / (r_v * t_k))
    return round(rho, 4)


def validate_atmospheric_state(
    state: dict[str, Any],
    solar_elevation_deg: float | None = None,
    elevation_m: float | None = None,
) -> dict[str, Any]:
    """Validates physical consistency of an observation or forecast, returning flags (never hiding errors)."""
    flags: list[dict[str, str]] = []

    tem = state.get("tem")
    hum = state.get("hum")
    pressure = state.get("pressure")
    wind_speed = state.get("wind_speed")
    wind_deg = state.get("wind_direction_angle")
    precip = state.get("precip_mm")
    tsr = state.get("tsr")
    dew_point = state.get("dew_point")
    temp_min = state.get("temp_min")
    temp_max = state.get("temp_max")

    if tem is not None and (tem < -90.0 or tem > 60.0):
        flags.append({"code": "TEMP_OUT_OF_RANGE", "severity": "error", "message": f"Air temperature {tem}°C outside [-90, 60]°C"})

    if hum is not None and (hum < 0.0 or hum > 100.0):
        flags.append({"code": "HUMIDITY_OUT_OF_BOUNDS", "severity": "error", "message": f"Relative humidity {hum}% outside [0, 100]%"})

    if wind_speed is not None and wind_speed < 0.0:
        flags.append({"code": "NEGATIVE_WIND", "severity": "error", "message": f"Negative wind speed {wind_speed} m/s"})

    if wind_deg is not None and (wind_deg < 0.0 or wind_deg >= 360.0):
        flags.append({"code": "INVALID_WIND_DIRECTION", "severity": "warning", "message": f"Wind direction {wind_deg}° outside [0, 360)°"})

    if precip is not None and precip < 0.0:
        flags.append({"code": "NEGATIVE_PRECIPITATION", "severity": "error", "message": f"Negative precipitation {precip} mm"})

    if pressure is not None:
        # Approximate expected min surface pressure accounting for elevation
        elev = elevation_m if elevation_m is not None else 0.0
        expected_std = 1013.25 * ((1.0 - 2.25577e-5 * max(0.0, elev)) ** 5.25588)
        if pressure == 600.0 or pressure < expected_std - 120.0 or pressure > expected_std + 60.0:
            flags.append({
                "code": "PRESSURE_ANOMALY",
                "severity": "warning",
                "message": f"Pressure {pressure} hPa inconsistent with elevation {round(elev)} m (std ~{round(expected_std)} hPa)",
            })

    if dew_point is not None and tem is not None and dew_point > tem + 0.1:
        flags.append({"code": "DEWPOINT_EXCEEDS_TEMP", "severity": "error", "message": f"Dew point {dew_point}°C > air temperature {tem}°C"})

    if temp_min is not None and temp_max is not None and temp_max < temp_min:
        flags.append({"code": "TMAX_LESS_THAN_TMIN", "severity": "error", "message": f"Daily max {temp_max}°C < daily min {temp_min}°C"})

    if tsr is not None:
        if tsr < 0.0:
            flags.append({"code": "NEGATIVE_SOLAR", "severity": "error", "message": f"Negative solar radiation {tsr} W/m²"})
        elif tsr > 1361.0:
            flags.append({"code": "SOLAR_EXCEEDS_CONSTANT", "severity": "error", "message": f"Solar radiation {tsr} W/m² exceeds solar constant 1361 W/m²"})
        elif solar_elevation_deg is not None and solar_elevation_deg < -2.0 and tsr > 5.0:
            flags.append({
                "code": "NIGHTTIME_SOLAR_INCONSISTENCY",
                "severity": "error",
                "message": f"Shortwave solar radiation {tsr} W/m² predicted/observed at night (solar elevation {solar_elevation_deg:.1f}°)",
            })

    return {
        "valid": not any(f["severity"] == "error" for f in flags),
        "flags": flags,
        "errorCount": sum(1 for f in flags if f["severity"] == "error"),
        "warningCount": sum(1 for f in flags if f["severity"] == "warning"),
    }


def compute_derived_quantities(
    temp_c: float,
    humidity_pct: float | None = None,
    wind_speed_ms: float | None = None,
    pressure_hpa: float | None = None,
) -> dict[str, Any]:
    """Computes physically grounded derived quantities with origin and applicability metadata."""
    dew_c = calculate_dew_point_c(temp_c, humidity_pct) if humidity_pct is not None else None
    vp = calculate_vapor_pressure_hpa(temp_c, humidity_pct)
    heat_idx = calculate_heat_index_c(temp_c, humidity_pct) if humidity_pct is not None else {
        "valueC": None, "applicable": False, "reason": "Humidity unavailable"
    }
    wind_chill = calculate_wind_chill_c(temp_c, wind_speed_ms) if wind_speed_ms is not None else {
        "valueC": None, "applicable": False, "reason": "Wind speed unavailable"
    }
    apparent_c = (
        calculate_apparent_temperature_c(temp_c, humidity_pct, wind_speed_ms)
        if (humidity_pct is not None and wind_speed_ms is not None)
        else None
    )
    air_density = calculate_air_density_kg_m3(temp_c, pressure_hpa, humidity_pct)
    return {
        "origin": "Derived Atmospheric Value",
        "dewPointC": dew_c,
        "dewPointDepressionC": round(temp_c - dew_c, 1) if dew_c is not None else None,
        "saturationVaporPressureHpa": vp["saturationVaporPressureHpa"],
        "actualVaporPressureHpa": vp["actualVaporPressureHpa"],
        "heatIndex": heat_idx,
        "windChill": wind_chill,
        "apparentTempC": apparent_c,
        "airDensityKgM3": air_density,
    }


def classify_weather_condition(
    *,
    solar_elevation_deg: float | None = None,
    tsr_wm2: float | None = None,
    humidity_pct: float | None = None,
    dew_point_depression_c: float | None = None,
    wind_speed_ms: float | None = None,
    precip_mm: float | None = None,
    cloud_cover_pct: float | None = None,
    temp_c: float | None = None,
) -> dict[str, str]:
    """Rule-based weather classification using strictly available features (never inferring rain/clouds from temp alone)."""
    is_night = solar_elevation_deg is not None and solar_elevation_deg < -0.833

    if precip_mm is not None and precip_mm >= 0.2:
        if precip_mm >= 7.5:
            return {"code": "heavy-rain", "label": "Heavy Rain"}
        return {"code": "rain", "label": "Rain"}

    if (
        humidity_pct is not None
        and dew_point_depression_c is not None
        and humidity_pct >= 92.0
        and dew_point_depression_c <= 2.0
        and (wind_speed_ms is None or wind_speed_ms <= 3.0)
    ):
        return {"code": "fog", "label": "Fog / Mist Risk"}

    if wind_speed_ms is not None and wind_speed_ms >= 10.8:
        return {"code": "windy", "label": "Strong Winds"}

    if cloud_cover_pct is not None:
        if cloud_cover_pct >= 80.0:
            return {"code": "cloudy", "label": "Overcast"}
        if cloud_cover_pct >= 30.0:
            return {"code": "partly-cloudy", "label": "Partly Cloudy"}
        return {"code": "clear-night" if is_night else "clear", "label": "Clear Night" if is_night else "Clear Sky"}

    if is_night:
        if temp_c is not None and temp_c <= 5.0:
            return {"code": "clear-night", "label": "Cold Night"}
        return {"code": "clear-night", "label": "Nighttime"}

    if tsr_wm2 is not None and solar_elevation_deg is not None and solar_elevation_deg > 5.0:
        sin_e = math.sin(math.radians(solar_elevation_deg))
        clear_est = max(50.0, 1098.0 * sin_e * math.exp(-0.057 / max(0.05, sin_e)))
        ratio = tsr_wm2 / clear_est
        if ratio >= 0.65:
            return {"code": "clear", "label": "Clear / High Insolation"}
        if ratio >= 0.30:
            return {"code": "partly-cloudy", "label": "Partly Cloudy"}
        return {"code": "cloudy", "label": "Overcast / Low Insolation"}

    if tsr_wm2 is not None:
        if tsr_wm2 >= 350.0:
            return {"code": "clear", "label": "Clear / High Insolation"}
        if tsr_wm2 >= 40.0:
            return {"code": "partly-cloudy", "label": "Moderate Solar"}
        return {"code": "cloudy", "label": "Low Light"}

    if temp_c is not None:
        if temp_c >= 38.0:
            return {"code": "hot", "label": "High Temperature"}
        if temp_c <= 4.0:
            return {"code": "cold", "label": "Low Temperature"}

    return {"code": "unknown", "label": "Observed Conditions"}

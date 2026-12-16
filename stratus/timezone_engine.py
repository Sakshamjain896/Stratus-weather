"""Offline Timezone & Solar Astronomy Intelligence Engine.

Uses local IANA timezone rules via pytz (with zero external API calls) and
NOAA spherical astronomy formulas for solar elevation, sunrise/sunset, day/night
detection, and seasonal classification.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any

import pytz


def get_iana_timezone(tz_name: str | None) -> pytz.BaseTzInfo:
    """Resolves an IANA timezone identifier strictly from local tzdata."""
    if tz_name:
        try:
            return pytz.timezone(tz_name.strip())
        except pytz.UnknownTimeZoneError:
            pass
    return pytz.UTC


def format_utc_offset(offset_seconds: float) -> str:
    """Formats a UTC offset in seconds as UTC+HH:MM / UTC-HH:MM."""
    sign = "+" if offset_seconds >= 0 else "-"
    total_min = int(round(abs(offset_seconds) / 60.0))
    hh, mm = divmod(total_min, 60)
    return f"UTC{sign}{hh:02d}:{mm:02d}"


def resolve_local_time_info(
    tz_name: str | None,
    utc_dt: datetime | None = None,
) -> dict[str, Any]:
    """Converts a UTC instant to local IANA calendar time with DST & offset metadata."""
    base_utc = utc_dt or datetime.now(timezone.utc)
    if base_utc.tzinfo is None:
        base_utc = base_utc.replace(tzinfo=timezone.utc)
    else:
        base_utc = base_utc.astimezone(timezone.utc)

    tz = get_iana_timezone(tz_name)
    local_dt = base_utc.astimezone(tz)
    offset = local_dt.utcoffset() or timedelta(0)
    dst = local_dt.dst() or timedelta(0)
    offset_sec = int(offset.total_seconds())
    return {
        "timezone": tz.zone or "UTC",
        "utcIso": base_utc.isoformat(),
        "localIso": local_dt.isoformat(),
        "localDateIso": local_dt.strftime("%Y-%m-%d"),
        "localDateLabel": local_dt.strftime("%d %b %Y"),
        "localTime24": local_dt.strftime("%H:%M:%S"),
        "localTime12": local_dt.strftime("%I:%M:%S %p").lstrip("0"),
        "utcOffsetSeconds": offset_sec,
        "utcOffsetLabel": format_utc_offset(offset_sec),
        "isDst": dst.total_seconds() != 0,
        "abbreviation": local_dt.tzname() or format_utc_offset(offset_sec),
        "localDatetime": local_dt,
    }


def parse_timestamp_to_utc(raw: str, source_tz_name: str | None = None) -> datetime | None:
    """Parses ISO-8601, DD/MM/YY HH:MM, or YYYY-MM-DD HH:MM timestamps into UTC."""
    text = (raw or "").strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
        if dt.tzinfo is None:
            tz = get_iana_timezone(source_tz_name)
            dt = tz.localize(dt) if hasattr(tz, "localize") else dt.replace(tzinfo=tz)
        return dt.astimezone(timezone.utc)
    except ValueError:
        pass

    for fmt in (
        "%d/%m/%y %H:%M",
        "%d/%m/%Y %H:%M",
        "%d/%m/%y %H:%M:%S",
        "%d/%m/%Y %H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y/%m/%d %H:%M",
        "%Y-%m-%d",
    ):
        try:
            naive = datetime.strptime(text, fmt)
            tz = get_iana_timezone(source_tz_name)
            localized = tz.localize(naive) if hasattr(tz, "localize") else naive.replace(tzinfo=tz)
            return localized.astimezone(timezone.utc)
        except ValueError:
            continue
    return None


def classify_season(lat: float, dt_local: datetime) -> dict[str, str]:
    """Classifies meteorological season (and Indian climatological season when applicable)."""
    month = dt_local.month
    if lat >= 0:
        if month in (12, 1, 2):
            met_season = "Winter"
        elif month in (3, 4, 5):
            met_season = "Spring"
        elif month in (6, 7, 8):
            met_season = "Summer"
        else:
            met_season = "Autumn"
    else:
        if month in (12, 1, 2):
            met_season = "Summer"
        elif month in (3, 4, 5):
            met_season = "Autumn"
        elif month in (6, 7, 8):
            met_season = "Winter"
        else:
            met_season = "Spring"

    if 6.0 <= lat <= 37.5:
        if month in (1, 2):
            sub_season = "Winter (Jan-Feb)"
        elif month in (3, 4, 5):
            sub_season = "Pre-Monsoon / Summer (Mar-May)"
        elif month in (6, 7, 8, 9):
            sub_season = "Monsoon (Jun-Sep)"
        else:
            sub_season = "Post-Monsoon / Early Winter (Oct-Dec)"
    else:
        sub_season = met_season

    return {
        "meteorologicalSeason": met_season,
        "regionalSeason": sub_season,
        "hemisphere": "Northern" if lat >= 0 else "Southern",
    }


def _julian_day(utc_dt: datetime) -> float:
    """Computes Julian Day from a UTC datetime."""
    if utc_dt.tzinfo is None:
        utc_dt = utc_dt.replace(tzinfo=timezone.utc)
    else:
        utc_dt = utc_dt.astimezone(timezone.utc)
    y = utc_dt.year
    m = utc_dt.month
    d = utc_dt.day + (utc_dt.hour + utc_dt.minute / 60.0 + utc_dt.second / 3600.0) / 24.0
    if m <= 2:
        y -= 1
        m += 12
    a = y // 100
    b = 2 - a + (a // 4)
    return int(365.25 * (y + 4716)) + int(30.6001 * (m + 1)) + d + b - 1524.5


def compute_solar_position(lat: float, lon: float, utc_dt: datetime) -> dict[str, Any]:
    """Computes solar elevation, azimuth, clear-sky irradiance bound, and day/night flag."""
    if utc_dt.tzinfo is None:
        utc_dt = utc_dt.replace(tzinfo=timezone.utc)
    else:
        utc_dt = utc_dt.astimezone(timezone.utc)

    jd = _julian_day(utc_dt)
    jc = (jd - 2451545.0) / 36525.0

    geom_mean_long = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360.0
    geom_mean_anom = 357.52911 + jc * (35999.05029 - 0.0001537 * jc)
    eccent = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc)

    rad_anom = math.radians(geom_mean_anom)
    sun_eq_ctr = (
        math.sin(rad_anom) * (1.914602 - jc * (0.004817 + 0.000014 * jc))
        + math.sin(2.0 * rad_anom) * (0.019993 - 0.000101 * jc)
        + math.sin(3.0 * rad_anom) * 0.000289
    )
    sun_true_long = geom_mean_long + sun_eq_ctr
    sun_app_long = sun_true_long - 0.00569 - 0.00478 * math.sin(math.radians(125.04 - 1934.136 * jc))

    mean_obliq = 23.0 + (26.0 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60.0) / 60.0
    obliq_corr = mean_obliq + 0.00256 * math.cos(math.radians(125.04 - 1934.136 * jc))

    declination_rad = math.asin(
        math.sin(math.radians(obliq_corr)) * math.sin(math.radians(sun_app_long))
    )

    var_y = math.tan(math.radians(obliq_corr / 2.0)) ** 2
    rad_long = math.radians(geom_mean_long)
    eq_of_time_min = 4.0 * math.degrees(
        var_y * math.sin(2.0 * rad_long)
        - 2.0 * eccent * math.sin(rad_anom)
        + 4.0 * eccent * var_y * math.sin(rad_anom) * math.cos(2.0 * rad_long)
        - 0.5 * var_y * var_y * math.sin(4.0 * rad_long)
        - 1.25 * eccent * eccent * math.sin(2.0 * rad_anom)
    )

    utc_minutes = utc_dt.hour * 60.0 + utc_dt.minute + utc_dt.second / 60.0
    true_solar_time_min = (utc_minutes + eq_of_time_min + 4.0 * lon) % 1440.0
    hour_angle_deg = true_solar_time_min / 4.0 - 180.0
    if hour_angle_deg < -180.0:
        hour_angle_deg += 360.0

    lat_rad = math.radians(lat)
    ha_rad = math.radians(hour_angle_deg)
    cos_zenith = max(
        -1.0,
        min(
            1.0,
            math.sin(lat_rad) * math.sin(declination_rad)
            + math.cos(lat_rad) * math.cos(declination_rad) * math.cos(ha_rad),
        ),
    )
    zenith_deg = math.degrees(math.acos(cos_zenith))
    elevation_deg = 90.0 - zenith_deg

    # Atmospheric refraction correction near horizon
    if elevation_deg > 85.0:
        refraction_deg = 0.0
    elif elevation_deg > 5.0:
        te = math.tan(math.radians(elevation_deg))
        refraction_deg = (58.1 / te - 0.07 / (te ** 3) + 0.000086 / (te ** 5)) / 3600.0
    elif elevation_deg > -0.575:
        refraction_deg = (
            1735.0
            + elevation_deg * (-518.2 + elevation_deg * (103.4 + elevation_deg * (-12.79 + elevation_deg * 0.711)))
        ) / 3600.0
    else:
        refraction_deg = -20.772 / math.tan(math.radians(elevation_deg)) / 3600.0 if abs(elevation_deg) > 0.1 else 0.0

    apparent_elevation_deg = elevation_deg + refraction_deg

    # Azimuth
    sin_zen = math.sin(math.radians(zenith_deg))
    if abs(sin_zen) < 1e-6:
        azimuth_deg = 180.0
    else:
        denom = math.cos(lat_rad) * sin_zen
        val = max(-1.0, min(1.0, (math.sin(lat_rad) * cos_zenith - math.sin(declination_rad)) / denom))
        ang = math.degrees(math.acos(val))
        azimuth_deg = (ang + 180.0) % 360.0 if hour_angle_deg > 0 else (540.0 - ang) % 360.0

    # Extraterrestrial and simple clear-sky surface irradiance upper bound (Haurwitz/Kasten-like)
    if apparent_elevation_deg <= 0.0:
        clear_sky_wm2 = 0.0
    else:
        sin_e = math.sin(math.radians(apparent_elevation_deg))
        clear_sky_wm2 = round(1098.0 * sin_e * math.exp(-0.057 / max(0.05, sin_e)), 1)

    return {
        "solarElevationDeg": round(apparent_elevation_deg, 2),
        "geometricElevationDeg": round(elevation_deg, 2),
        "solarAzimuthDeg": round(azimuth_deg, 1),
        "solarDeclinationDeg": round(math.degrees(declination_rad), 2),
        "isDaylight": apparent_elevation_deg > -0.833,
        "isCivilTwilight": -6.0 <= apparent_elevation_deg <= -0.833,
        "isNight": apparent_elevation_deg < -0.833,
        "clearSkyMaxWm2": clear_sky_wm2,
    }


def compute_sunrise_sunset(
    lat: float,
    lon: float,
    tz_name: str | None,
    utc_dt: datetime | None = None,
) -> dict[str, Any]:
    """Calculates local sunrise, sunset, solar noon, and daylight duration for a location."""
    tz_info = resolve_local_time_info(tz_name, utc_dt)
    local_dt: datetime = tz_info["localDatetime"]
    noon_local = local_dt.replace(hour=12, minute=0, second=0, microsecond=0)
    noon_utc = noon_local.astimezone(timezone.utc)

    jd = _julian_day(noon_utc)
    jc = (jd - 2451545.0) / 36525.0
    geom_mean_long = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360.0
    geom_mean_anom = 357.52911 + jc * (35999.05029 - 0.0001537 * jc)
    eccent = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc)
    rad_anom = math.radians(geom_mean_anom)
    sun_eq_ctr = (
        math.sin(rad_anom) * (1.914602 - jc * (0.004817 + 0.000014 * jc))
        + math.sin(2.0 * rad_anom) * (0.019993 - 0.000101 * jc)
        + math.sin(3.0 * rad_anom) * 0.000289
    )
    sun_app_long = (geom_mean_long + sun_eq_ctr) - 0.00569 - 0.00478 * math.sin(math.radians(125.04 - 1934.136 * jc))
    mean_obliq = 23.0 + (26.0 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60.0) / 60.0
    obliq_corr = mean_obliq + 0.00256 * math.cos(math.radians(125.04 - 1934.136 * jc))
    decl_rad = math.asin(math.sin(math.radians(obliq_corr)) * math.sin(math.radians(sun_app_long)))

    var_y = math.tan(math.radians(obliq_corr / 2.0)) ** 2
    rad_long = math.radians(geom_mean_long)
    eq_of_time_min = 4.0 * math.degrees(
        var_y * math.sin(2.0 * rad_long)
        - 2.0 * eccent * math.sin(rad_anom)
        + 4.0 * eccent * var_y * math.sin(rad_anom) * math.cos(2.0 * rad_long)
        - 0.5 * var_y * var_y * math.sin(4.0 * rad_long)
        - 1.25 * eccent * eccent * math.sin(2.0 * rad_anom)
    )

    lat_rad = math.radians(lat)
    cos_ha = (
        math.cos(math.radians(90.833)) / (math.cos(lat_rad) * math.cos(decl_rad))
        - math.tan(lat_rad) * math.tan(decl_rad)
    )

    tz_offset_min = tz_info["utcOffsetSeconds"] / 60.0
    solar_noon_min = 720.0 - 4.0 * lon - eq_of_time_min + tz_offset_min

    if cos_ha > 1.0:
        return {
            "polarState": "polar_night",
            "sunriseLocal": None,
            "sunsetLocal": None,
            "solarNoonLocal": _minutes_to_hhmm(solar_noon_min),
            "daylightHours": 0.0,
        }
    if cos_ha < -1.0:
        return {
            "polarState": "midnight_sun",
            "sunriseLocal": None,
            "sunsetLocal": None,
            "solarNoonLocal": _minutes_to_hhmm(solar_noon_min),
            "daylightHours": 24.0,
        }

    ha_deg = math.degrees(math.acos(cos_ha))
    sunrise_min = solar_noon_min - ha_deg * 4.0
    sunset_min = solar_noon_min + ha_deg * 4.0
    return {
        "polarState": "normal",
        "sunriseLocal": _minutes_to_hhmm(sunrise_min),
        "sunsetLocal": _minutes_to_hhmm(sunset_min),
        "solarNoonLocal": _minutes_to_hhmm(solar_noon_min),
        "daylightHours": round((ha_deg * 8.0) / 60.0, 2),
    }


def _minutes_to_hhmm(minutes: float) -> str:
    m = int(round(minutes)) % 1440
    hh, mm = divmod(m, 60)
    return f"{hh:02d}:{mm:02d}"

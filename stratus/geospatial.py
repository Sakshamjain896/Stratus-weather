"""Offline Location Intelligence Engine.

Uses local GeoNames-compatible geographical datasets (cities_gazetteer.json plus
optional local GeoNames TSV files in data/geo/) for city search, autocomplete,
coordinate/elevation/timezone resolution, GPS nearest-city matching, Haversine
distance, and scientifically valid weather station selection.
"""

from __future__ import annotations

import json
import math
import os
from typing import Any

BASE_DIR = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
GEO_DIR = os.path.join(BASE_DIR, "data", "geo")
GAZETTEER_PATH = os.path.join(GEO_DIR, "cities_gazetteer.json")

EARTH_RADIUS_KM = 6371.0088

_gazetteer_cache: tuple[float, list[dict[str, Any]]] | None = None


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Computes great-circle distance in kilometers using the Haversine formula."""
    r_lat1 = math.radians(lat1)
    r_lon1 = math.radians(lon1)
    r_lat2 = math.radians(lat2)
    r_lon2 = math.radians(lon2)
    dlat = r_lat2 - r_lat1
    dlon = r_lon2 - r_lon1
    a = (
        math.sin(dlat / 2.0) ** 2
        + math.cos(r_lat1) * math.cos(r_lat2) * (math.sin(dlon / 2.0) ** 2)
    )
    return 2.0 * EARTH_RADIUS_KM * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _load_geonames_tsv(path: str) -> list[dict[str, Any]]:
    """Parses standard GeoNames cities500/cities1000/country.txt TSV files offline."""
    entries: list[dict[str, Any]] = []
    with open(path, "r", encoding="utf-8", errors="ignore") as fh:
        for line in fh:
            parts = line.rstrip("\r\n").split("\t")
            if len(parts) < 18:
                continue
            try:
                lat = float(parts[4])
                lon = float(parts[5])
            except ValueError:
                continue
            elev_raw = parts[15] or parts[16]
            try:
                elev = int(round(float(elev_raw))) if elev_raw else None
            except ValueError:
                elev = None
            try:
                pop = int(parts[14]) if parts[14] else 0
            except ValueError:
                pop = 0
            entries.append({
                "name": parts[1],
                "ascii_name": parts[2] or parts[1],
                "district": parts[11] or "",
                "state": parts[10] or "",
                "country": parts[8] or "",
                "lat": round(lat, 4),
                "lon": round(lon, 4),
                "elevation_m": elev,
                "timezone": parts[17] or "UTC",
                "population": pop,
                "climate": "",
            })
    return entries


def load_gazetteer(force_reload: bool = False) -> list[dict[str, Any]]:
    """Loads the offline gazetteer JSON and any local GeoNames TSV files in data/geo/."""
    global _gazetteer_cache
    try:
        mtime = os.path.getmtime(GAZETTEER_PATH) if os.path.isfile(GAZETTEER_PATH) else 0.0
    except OSError:
        mtime = 0.0

    if not force_reload and _gazetteer_cache is not None and _gazetteer_cache[0] == mtime:
        return _gazetteer_cache[1]

    cities: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, str, str]] = set()

    if os.path.isfile(GAZETTEER_PATH):
        with open(GAZETTEER_PATH, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
        for item in raw:
            key = (
                str(item.get("name", "")).strip().lower(),
                str(item.get("state", "")).strip().lower(),
                str(item.get("country", "")).strip().lower(),
            )
            if key[0] and key not in seen_keys:
                seen_keys.add(key)
                cities.append(item)

    if os.path.isdir(GEO_DIR):
        for fname in sorted(os.listdir(GEO_DIR)):
            if fname.endswith(".txt"):
                tsv_path = os.path.join(GEO_DIR, fname)
                for item in _load_geonames_tsv(tsv_path):
                    key = (
                        item["name"].strip().lower(),
                        item["state"].strip().lower(),
                        item["country"].strip().lower(),
                    )
                    if key[0] and key not in seen_keys:
                        seen_keys.add(key)
                        cities.append(item)

    _gazetteer_cache = (mtime, cities)
    return cities


def _format_location(entry: dict[str, Any], distance_km: float | None = None) -> dict[str, Any]:
    parts = [p for p in (entry.get("district"), entry.get("state"), entry.get("country")) if p]
    region_label = ", ".join(dict.fromkeys(parts))
    out = {
        "found": True,
        "name": entry["name"],
        "asciiName": entry.get("ascii_name") or entry["name"],
        "district": entry.get("district") or "",
        "state": entry.get("state") or "",
        "country": entry.get("country") or "",
        "regionLabel": region_label,
        "lat": float(entry["lat"]),
        "lon": float(entry["lon"]),
        "elevationM": entry.get("elevation_m"),
        "timezone": entry.get("timezone") or "UTC",
        "population": int(entry.get("population") or 0),
        "climateZone": entry.get("climate") or "",
    }
    if distance_km is not None:
        out["distanceKm"] = round(distance_km, 2)
    return out


def search_locations(query: str, limit: int = 8) -> list[dict[str, Any]]:
    """Offline autocomplete search across city, district, state, and country."""
    q = (query or "").strip().lower()
    if not q:
        return []
    cities = load_gazetteer()
    scored: list[tuple[int, int, dict[str, Any]]] = []
    for c in cities:
        name = str(c.get("name", "")).lower()
        asc = str(c.get("ascii_name", "")).lower()
        dist = str(c.get("district", "")).lower()
        state = str(c.get("state", "")).lower()
        country = str(c.get("country", "")).lower()
        full = f"{name} {asc} {dist} {state} {country}"

        if name == q or asc == q:
            rank = 0
        elif name.startswith(q) or asc.startswith(q):
            rank = 1
        elif q in name or q in asc:
            rank = 2
        elif q in full:
            rank = 3
        else:
            continue
        scored.append((rank, -int(c.get("population") or 0), c))

    scored.sort(key=lambda t: (t[0], t[1]))
    return [_format_location(item[2]) for item in scored[:limit]]


def resolve_location(query: str) -> dict[str, Any]:
    """Resolves a city query strictly from the offline gazetteer (never fabricates coordinates or timezones)."""
    cleaned = (query or "").strip()
    if not cleaned:
        return {"found": False, "query": "", "error": "Empty location query."}

    # Support explicit "lat, lon" coordinate lookup offline
    if "," in cleaned:
        parts = [p.strip() for p in cleaned.split(",")]
        if len(parts) == 2:
            try:
                lat = float(parts[0])
                lon = float(parts[1])
                if -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0:
                    return match_nearest_city(lat, lon)
            except ValueError:
                pass

    matches = search_locations(cleaned, limit=5)
    if not matches:
        return {
            "found": False,
            "query": cleaned,
            "error": (
                f"Location '{cleaned}' was not found in the local offline gazetteer. "
                "Import a GeoNames extract into data/geo/ or select a nearby supported city / GPS coordinate."
            ),
        }
    return matches[0]


def match_nearest_city(lat: float, lon: float) -> dict[str, Any]:
    """Matches GPS coordinates to the nearest city in the offline gazetteer via Haversine."""
    cities = load_gazetteer()
    if not cities:
        return {
            "found": False,
            "query": f"{lat:.4f}, {lon:.4f}",
            "error": "Offline gazetteer is empty.",
        }
    best_city = None
    best_dist = float("inf")
    for c in cities:
        d = haversine_km(lat, lon, float(c["lat"]), float(c["lon"]))
        if d < best_dist:
            best_dist = d
            best_city = c
    assert best_city is not None
    res = _format_location(best_city, distance_km=best_dist)
    res["matchedFromGps"] = True
    res["queryLat"] = round(lat, 4)
    res["queryLon"] = round(lon, 4)
    return res


def _climatic_similarity_score(
    target_lat: float,
    target_climate: str,
    station_lat: float,
    station_climate: str,
) -> float:
    """Returns a [0, 1] climatic similarity score based on latitude belt and Köppen class."""
    lat_diff = abs(target_lat - station_lat)
    lat_score = max(0.0, 1.0 - lat_diff / 25.0)
    if target_climate and station_climate:
        if target_climate == station_climate:
            koppen_score = 1.0
        elif target_climate[0] == station_climate[0]:
            koppen_score = 0.75
        else:
            koppen_score = 0.35
        return 0.55 * lat_score + 0.45 * koppen_score
    return lat_score


def select_stations_for_location(
    location: dict[str, Any],
    stations: list[dict[str, Any]],
    target_month: int,
    max_distance_km: float = 250.0,
    max_elevation_diff_m: float = 800.0,
) -> dict[str, Any]:
    """Selects compatible weather stations using distance, elevation, climate similarity, seasonal coverage, and quality.

    Refuses to select stations with missing coordinates, incompatible climate/elevation,
    or zero seasonal coverage for the target month.
    """
    if not location.get("found"):
        return {
            "supported": False,
            "reason": location.get("error") or "Target location could not be resolved offline.",
            "selectedStation": None,
            "candidateStations": [],
            "rejectedStations": [],
        }

    t_lat = float(location["lat"])
    t_lon = float(location["lon"])
    t_elev = location.get("elevationM")
    t_clim = str(location.get("climateZone") or "")

    candidates: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []

    for st in stations:
        st_id = st.get("stationId", "unknown")
        st_lat = st.get("lat")
        st_lon = st.get("lon")
        if st_lat is None or st_lon is None:
            rejected.append({
                "stationId": st_id,
                "datasetName": st.get("datasetName"),
                "reason": "Missing station latitude/longitude coordinates (unlocated dataset)",
            })
            continue

        dist_km = haversine_km(t_lat, t_lon, float(st_lat), float(st_lon))
        st_elev = st.get("elevationM")
        elev_diff = abs(float(t_elev) - float(st_elev)) if (t_elev is not None and st_elev is not None) else None
        months_covered = set(st.get("monthsCovered") or [])
        has_season = target_month in months_covered or (
            # Adjacent month fallback only if multi-month seasonal coverage exists
            len(months_covered) >= 3 and any(((target_month - 1 + d) % 12) + 1 in months_covered for d in (-1, 0, 1))
        )
        quality_score = float(st.get("qualityScore", 0.0))

        reasons: list[str] = []
        if dist_km > max_distance_km:
            reasons.append(f"Distance {dist_km:.1f} km exceeds {max_distance_km:.0f} km limit")
        if elev_diff is not None and elev_diff > max_elevation_diff_m:
            reasons.append(f"Elevation delta {elev_diff:.0f} m exceeds {max_elevation_diff_m:.0f} m limit")
        if not has_season:
            reasons.append(f"No historical observations for month {target_month:02d} (covered months: {sorted(months_covered) or 'none'})")
        if quality_score < 25.0:
            reasons.append(f"Dataset quality score too low ({quality_score:.1f}/100)")

        clim_sim = _climatic_similarity_score(t_lat, t_clim, float(st_lat), str(st.get("climateZone") or ""))
        if clim_sim < 0.4:
            reasons.append(f"Climatic similarity too low ({clim_sim:.2f})")

        entry = {
            "stationId": st_id,
            "stationName": st.get("stationName") or st_id,
            "datasetName": st.get("datasetName"),
            "sourceType": st.get("sourceType"),
            "lat": float(st_lat),
            "lon": float(st_lon),
            "elevationM": st_elev,
            "distanceKm": round(dist_km, 2),
            "elevationDiffM": round(elev_diff, 1) if elev_diff is not None else None,
            "climaticSimilarity": round(clim_sim, 3),
            "qualityScore": round(quality_score, 1),
            "monthsCovered": sorted(months_covered),
            "hasTargetMonth": target_month in months_covered,
        }

        if reasons:
            entry["rejectionReasons"] = reasons
            rejected.append(entry)
            continue

        # Composite suitability score (lower distance, lower elev diff, higher climate sim, higher quality)
        dist_score = max(0.0, 1.0 - dist_km / max_distance_km)
        elev_score = max(0.0, 1.0 - (elev_diff or 0.0) / max_elevation_diff_m)
        month_bonus = 1.0 if target_month in months_covered else 0.65
        composite = 0.40 * dist_score + 0.15 * elev_score + 0.25 * clim_sim + 0.20 * (quality_score / 100.0)
        entry["suitabilityScore"] = round(composite * month_bonus, 3)
        candidates.append(entry)

    candidates.sort(key=lambda c: c["suitabilityScore"], reverse=True)
    if not candidates:
        return {
            "supported": False,
            "reason": (
                f"Insufficient geographical and seasonal coverage for {location['name']} "
                f"({location['regionLabel']}) in month {target_month:02d}. "
                "No local station dataset meets distance, elevation, climate, and seasonal requirements."
            ),
            "selectedStation": None,
            "candidateStations": [],
            "rejectedStations": rejected,
        }

    return {
        "supported": True,
        "reason": f"Matched {len(candidates)} compatible station(s) for {location['name']}.",
        "selectedStation": candidates[0],
        "candidateStations": candidates,
        "rejectedStations": rejected,
    }

"""Spatial Interpolation & Held-Out Station Cross-Validation Engine.

Only activates spatial interpolation or held-out station testing when multiple
geographically located weather stations exist in the local warehouse.
"""

from __future__ import annotations

import math
from typing import Any

from stratus.geospatial import haversine_km


def evaluate_held_out_stations(datasets: list[dict[str, Any]], max_distance_km: float = 500.0) -> dict[str, Any]:
    """Performs Leave-One-Station-Out spatial validation when >= 2 located stations exist."""
    located = [
        ds for ds in datasets
        if ds.get("available")
        and ds.get("station", {}).get("lat") is not None
        and ds.get("station", {}).get("lon") is not None
        and ds.get("stats", {}).get("tempAvgC") is not None
    ]
    if len(located) < 2:
        return {
            "available": False,
            "locatedStationCount": len(located),
            "reason": (
                f"Held-out station testing requires >= 2 geographically located stations in the warehouse "
                f"(currently {len(located)})."
            ),
            "results": [],
        }

    results: list[dict[str, Any]] = []
    abs_errs: list[float] = []
    sq_errs: list[float] = []

    for i, target_ds in enumerate(located):
        t_st = target_ds["station"]
        t_lat, t_lon = float(t_st["lat"]), float(t_st["lon"])
        t_elev = float(t_st.get("elevationM") or 0.0)
        actual_t = float(target_ds["stats"]["tempAvgC"])

        neighbors: list[tuple[float, dict[str, Any]]] = []
        for j, other_ds in enumerate(located):
            if i == j:
                continue
            o_st = other_ds["station"]
            d_km = haversine_km(t_lat, t_lon, float(o_st["lat"]), float(o_st["lon"]))
            if d_km <= max_distance_km:
                neighbors.append((max(1.0, d_km), other_ds))

        if not neighbors:
            results.append({
                "stationId": t_st["stationId"],
                "stationName": t_st["stationName"],
                "actualMeanTempC": actual_t,
                "predictedMeanTempC": None,
                "errorC": None,
                "note": f"No neighbor within {max_distance_km:.0f} km",
            })
            continue

        weights = [1.0 / (d ** 2) for d, _ in neighbors]
        w_sum = sum(weights)
        pred_t = 0.0
        for w, (_, nb) in zip(weights, neighbors):
            nb_elev = float(nb["station"].get("elevationM") or 0.0)
            lapse_adj = -0.0065 * (t_elev - nb_elev)
            pred_t += (w / w_sum) * (float(nb["stats"]["tempAvgC"]) + lapse_adj)

        err = actual_t - pred_t
        abs_errs.append(abs(err))
        sq_errs.append(err * err)
        results.append({
            "stationId": t_st["stationId"],
            "stationName": t_st["stationName"],
            "actualMeanTempC": round(actual_t, 2),
            "predictedMeanTempC": round(pred_t, 2),
            "errorC": round(err, 2),
            "neighborCount": len(neighbors),
        })

    if not abs_errs:
        return {
            "available": False,
            "locatedStationCount": len(located),
            "reason": f"Located stations are all > {max_distance_km:.0f} km apart; no spatial neighbor pairs available.",
            "results": results,
        }

    return {
        "available": True,
        "locatedStationCount": len(located),
        "evaluatedStations": len(abs_errs),
        "spatialMaeC": round(sum(abs_errs) / len(abs_errs), 3),
        "spatialRmseC": round(math.sqrt(sum(sq_errs) / len(sq_errs)), 3),
        "results": results,
    }


def interpolate_station_field(
    datasets: list[dict[str, Any]],
    variable: str,
    target_lat: float,
    target_lon: float,
    target_elev_m: float | None = None,
    max_distance_km: float = 350.0,
) -> dict[str, Any]:
    """Computes IDW spatial interpolation only when >= 3 located stations support the variable."""
    pts: list[tuple[float, float, float | None]] = []
    for ds in datasets:
        st = ds.get("station") or {}
        if st.get("lat") is None or st.get("lon") is None or not ds.get("records"):
            continue
        latest = ds["records"][-1]
        val = latest.get(variable)
        if val is None:
            continue
        if variable == "pressure" and not latest.get("pressureValid", True):
            continue
        d_km = haversine_km(target_lat, target_lon, float(st["lat"]), float(st["lon"]))
        if d_km <= max_distance_km:
            pts.append((max(0.5, d_km), float(val), st.get("elevationM")))

    if len(pts) < 3:
        return {
            "available": False,
            "stationCount": len(pts),
            "reason": f"Spatial interpolation requires >= 3 distributed stations within {max_distance_km:.0f} km (found {len(pts)}).",
        }

    weights = [1.0 / (d ** 2) for d, _, _ in pts]
    w_sum = sum(weights)
    est = 0.0
    for w, (_, v, st_elev) in zip(weights, pts):
        adj = 0.0
        if variable == "tem" and target_elev_m is not None and st_elev is not None:
            adj = -0.0065 * (float(target_elev_m) - float(st_elev))
        est += (w / w_sum) * (v + adj)
    return {
        "available": True,
        "stationCount": len(pts),
        "value": round(est, 2),
        "origin": "Statistical Estimate (IDW Spatial Interpolation)",
    }

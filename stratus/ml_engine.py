"""CPU-Efficient Multi-Model Meteorological Forecasting, Validation & Uncertainty Engine.

Evaluates 7 distinct models (Persistence, Climatology, Linear Regression,
Ridge Regression, Random Forest, Gradient Boosting, Histogram-based Gradient
Boosting) plus an optional validated Top-2 Ensemble using strictly chronological
walk-forward validation on NumPy arrays.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import pickle
from datetime import datetime, timedelta, timezone
from typing import Any

import numpy as np

from stratus.features import build_inference_feature_vector, build_supervised_samples
from stratus.physics import calculate_dew_point_c, classify_weather_condition, validate_atmospheric_state
from stratus.timezone_engine import compute_solar_position, resolve_local_time_info
from stratus.warehouse import MODEL_CACHE_DIR, ensure_warehouse_dirs

MODEL_COMPLEXITY_ORDER = {
    "Persistence": 0,
    "Climatology": 1,
    "LinearRegression": 2,
    "RidgeRegression": 3,
    "RandomForest": 4,
    "GradientBoosting": 5,
    "HistGradientBoosting": 6,
    "Top2Ensemble": 7,
}


# ---------------------------------------------------------------------------
# Lightweight CPU-only NumPy Tree & Regression Implementations
# ---------------------------------------------------------------------------

class _DecisionTreeRegressor:
    """Fast vectorized CART regression tree in pure NumPy (supports histogram binning)."""

    def __init__(self, max_depth: int = 4, min_samples_leaf: int = 5, max_features: int | None = None, n_bins: int = 0, rng: np.random.Generator | None = None):
        self.max_depth = max_depth
        self.min_samples_leaf = min_samples_leaf
        self.max_features = max_features
        self.n_bins = n_bins
        self.rng = rng or np.random.default_rng(42)
        self.tree: dict[str, Any] | None = None

    def fit(self, X: np.ndarray, y: np.ndarray) -> "_DecisionTreeRegressor":
        self.tree = self._build(X, y, depth=0)
        return self

    def _build(self, X: np.ndarray, y: np.ndarray, depth: int) -> dict[str, Any]:
        n, p = X.shape
        mean_val = float(np.mean(y))
        if depth >= self.max_depth or n < self.min_samples_leaf * 2 or float(np.var(y)) < 1e-9:
            return {"leaf": True, "value": mean_val}

        feat_indices = np.arange(p)
        if self.max_features is not None and self.max_features < p:
            feat_indices = self.rng.choice(p, size=self.max_features, replace=False)

        best_gain = 1e-9
        best_feat = -1
        best_thresh = 0.0
        parent_sse = float(np.sum((y - mean_val) ** 2))
        total_sum = float(np.sum(y))

        for f in feat_indices:
            col = X[:, f]
            if float(np.max(col) - np.min(col)) < 1e-9:
                continue

            if self.n_bins > 0:
                qs = np.linspace(0.0, 1.0, self.n_bins + 2)[1:-1]
                thresholds = np.unique(np.quantile(col, qs))
                if len(thresholds) == 0:
                    continue
                b_idx = np.searchsorted(thresholds, col, side="left")
                n_b = len(thresholds) + 1
                cnt_b = np.bincount(b_idx, minlength=n_b)
                sum_b = np.bincount(b_idx, weights=y, minlength=n_b)
                cum_cnt = np.cumsum(cnt_b[:-1])
                cum_sum = np.cumsum(sum_b[:-1])
                right_cnt = n - cum_cnt
                valid_b = (cum_cnt >= self.min_samples_leaf) & (right_cnt >= self.min_samples_leaf)
                if not np.any(valid_b):
                    continue
                sum_l = cum_sum[valid_b]
                sum_r = total_sum - sum_l
                score = (sum_l * sum_l) / cum_cnt[valid_b] + (sum_r * sum_r) / right_cnt[valid_b]
                best_pos = int(np.argmax(score))
                gain = float(score[best_pos] - (total_sum * total_sum) / n)
                if gain > best_gain:
                    best_gain = gain
                    best_feat = int(f)
                    best_thresh = float(thresholds[np.where(valid_b)[0][best_pos]])
            else:
                order = np.argsort(col, kind="mergesort")
                sc = col[order]
                sy = y[order]
                csum = np.cumsum(sy)
                # Valid split positions avoiding equal adjacent values and tiny leaves
                lo = self.min_samples_leaf - 1
                hi = n - self.min_samples_leaf - 1
                if hi < lo:
                    continue
                valid = np.where(sc[lo : hi + 1] < sc[lo + 1 : hi + 2] - 1e-12)[0] + lo
                if len(valid) == 0:
                    continue
                left_n = valid + 1
                right_n = n - left_n
                sum_l = csum[valid]
                sum_r = total_sum - sum_l
                score = (sum_l * sum_l) / left_n + (sum_r * sum_r) / right_n
                best_pos = int(np.argmax(score))
                gain = float(score[best_pos] - (total_sum * total_sum) / n)
                if gain > best_gain:
                    best_gain = gain
                    best_feat = int(f)
                    v_idx = int(valid[best_pos])
                    best_thresh = float(0.5 * (sc[v_idx] + sc[v_idx + 1]))

        if best_feat == -1:
            return {"leaf": True, "value": mean_val}

        mask = X[:, best_feat] <= best_thresh
        n_l = int(np.sum(mask))
        if n_l < self.min_samples_leaf or (n - n_l) < self.min_samples_leaf:
            return {"leaf": True, "value": mean_val}
        return {
            "leaf": False,
            "feat": best_feat,
            "thresh": best_thresh,
            "left": self._build(X[mask], y[mask], depth + 1),
            "right": self._build(X[~mask], y[~mask], depth + 1),
        }

    def _predict_node(self, node: dict[str, Any], X: np.ndarray, idx: np.ndarray, out: np.ndarray) -> None:
        if len(idx) == 0:
            return
        if node["leaf"]:
            out[idx] = node["value"]
            return
        mask = X[idx, node["feat"]] <= node["thresh"]
        self._predict_node(node["left"], X, idx[mask], out)
        self._predict_node(node["right"], X, idx[~mask], out)

    def predict(self, X: np.ndarray) -> np.ndarray:
        assert self.tree is not None
        out = np.empty(X.shape[0], dtype=np.float64)
        self._predict_node(self.tree, X, np.arange(X.shape[0]), out)
        return out


class _ModelWrapper:
    """Unified CPU-friendly model wrapper for all 7 model families."""

    def __init__(self, name: str, params: dict[str, Any] | None = None):
        self.name = name
        self.params = params or {}
        self.mean: np.ndarray | None = None
        self.std: np.ndarray | None = None
        self.weights: np.ndarray | None = None
        self.trees: list[_DecisionTreeRegressor] = []
        self.base_val: float = 0.0
        self.lr: float = 0.08
        self.clim_table: dict[tuple[int, int], float] = {}
        self.clim_hour: dict[int, float] = {}
        self.clim_global: float = 0.0

    def fit(self, X: np.ndarray, y: np.ndarray, meta: list[dict[str, Any]]) -> "_ModelWrapper":
        if self.name == "Persistence":
            return self

        if self.name == "Climatology":
            self.clim_global = float(np.mean(y))
            by_mh: dict[tuple[int, int], list[float]] = {}
            by_h: dict[int, list[float]] = {}
            for row_m, val in zip(meta, y):
                mh = (int(row_m["targetMonth"]), int(row_m["targetHour"]))
                by_mh.setdefault(mh, []).append(float(val))
                by_h.setdefault(int(row_m["targetHour"]), []).append(float(val))
            self.clim_table = {k: sum(v) / len(v) for k, v in by_mh.items()}
            self.clim_hour = {k: sum(v) / len(v) for k, v in by_h.items()}
            return self

        if self.name in ("LinearRegression", "RidgeRegression"):
            self.mean = np.mean(X, axis=0)
            sd = np.std(X, axis=0)
            self.std = np.where(sd > 1e-8, sd, 1.0)
            Xs = (X - self.mean) / self.std
            # Zero out constant columns so OLS/Ridge never amplify noise on missing/constant metadata
            const_mask = sd <= 1e-8
            if np.any(const_mask):
                Xs[:, const_mask] = 0.0
            Xd = np.column_stack([np.ones(Xs.shape[0]), Xs])
            if self.name == "LinearRegression":
                self.weights, *_ = np.linalg.lstsq(Xd, y, rcond=1e-3)
            else:
                lam = float(self.params.get("alpha", 15.0))
                eye = np.eye(Xd.shape[1])
                eye[0, 0] = 0.0
                a_mat = Xd.T @ Xd + lam * eye
                b_vec = Xd.T @ y
                try:
                    self.weights = np.linalg.solve(a_mat, b_vec)
                except np.linalg.LinAlgError:
                    self.weights, *_ = np.linalg.lstsq(Xd, y, rcond=1e-3)
            return self

        if self.name == "RandomForest":
            rng = np.random.default_rng(42)
            n, p = X.shape
            n_trees = int(self.params.get("n_estimators", 10))
            max_feat = max(2, int(math.sqrt(p)))
            self.trees = []
            for _ in range(n_trees):
                idx = rng.integers(0, n, size=n)
                t = _DecisionTreeRegressor(max_depth=4, min_samples_leaf=6, max_features=max_feat, n_bins=16, rng=rng)
                t.fit(X[idx], y[idx])
                self.trees.append(t)
            return self

        if self.name in ("GradientBoosting", "HistGradientBoosting"):
            rng = np.random.default_rng(42)
            n = X.shape[0]
            n_est = int(self.params.get("n_estimators", 12))
            self.lr = float(self.params.get("learning_rate", 0.12))
            n_bins = 16 if self.name == "HistGradientBoosting" else 0
            self.base_val = float(np.mean(y))
            pred = np.full(n, self.base_val, dtype=np.float64)
            self.trees = []
            for _ in range(n_est):
                resid = y - pred
                sub_n = max(16, int(n * 0.8))
                idx = rng.choice(n, size=sub_n, replace=False) if n > 24 else np.arange(n)
                t = _DecisionTreeRegressor(max_depth=3, min_samples_leaf=6, n_bins=n_bins, rng=rng)
                t.fit(X[idx], resid[idx])
                pred += self.lr * t.predict(X)
                self.trees.append(t)
            return self

        raise ValueError(f"Unknown model {self.name}")

    def predict(self, X: np.ndarray, meta: list[dict[str, Any]]) -> np.ndarray:
        if self.name == "Persistence":
            return np.array([float(m["persistence"]) for m in meta], dtype=np.float64)
        if self.name == "Climatology":
            out = []
            for m in meta:
                mh = (int(m["targetMonth"]), int(m["targetHour"]))
                if mh in self.clim_table:
                    out.append(self.clim_table[mh])
                elif int(m["targetHour"]) in self.clim_hour:
                    out.append(self.clim_hour[int(m["targetHour"])])
                else:
                    out.append(self.clim_global)
            return np.array(out, dtype=np.float64)
        if self.name in ("LinearRegression", "RidgeRegression"):
            assert self.mean is not None and self.std is not None and self.weights is not None
            Xs = (X - self.mean) / self.std
            Xd = np.column_stack([np.ones(Xs.shape[0]), Xs])
            return Xd @ self.weights
        if self.name == "RandomForest":
            preds = np.mean([t.predict(X) for t in self.trees], axis=0)
            return preds
        if self.name in ("GradientBoosting", "HistGradientBoosting"):
            pred = np.full(X.shape[0], self.base_val, dtype=np.float64)
            for t in self.trees:
                pred += self.lr * t.predict(X)
            return pred
        raise ValueError(f"Unknown model {self.name}")


def _compute_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    pi80_half: float,
    pi90_half: float,
    persistence_mae: float,
    climatology_mae: float,
) -> dict[str, Any]:
    err = y_true - y_pred
    mae = float(np.mean(np.abs(err)))
    rmse = float(np.sqrt(np.mean(err ** 2)))
    bias = float(np.mean(y_pred - y_true))
    cov80 = float(np.mean(np.abs(err) <= pi80_half) * 100.0) if pi80_half > 0 else 0.0
    cov90 = float(np.mean(np.abs(err) <= pi90_half) * 100.0) if pi90_half > 0 else 0.0
    imp_pers = ((persistence_mae - mae) / persistence_mae * 100.0) if persistence_mae > 1e-8 else 0.0
    imp_clim = ((climatology_mae - mae) / climatology_mae * 100.0) if climatology_mae > 1e-8 else 0.0
    return {
        "mae": round(mae, 3),
        "rmse": round(rmse, 3),
        "bias": round(bias, 3),
        "pi80HalfWidth": round(pi80_half, 2),
        "pi90HalfWidth": round(pi90_half, 2),
        "pi80CoveragePct": round(cov80, 1),
        "pi90CoveragePct": round(cov90, 1),
        "improvementVsPersistencePct": round(imp_pers, 1),
        "improvementVsClimatologyPct": round(imp_clim, 1),
    }


def evaluate_variable_horizon(
    records: list[dict[str, Any]],
    *,
    target_col: str,
    horizon_hours: int,
    station_meta: dict[str, Any],
) -> dict[str, Any]:
    """Runs walk-forward chronological validation + holdout test across 7 models for one variable & horizon."""
    sup = build_supervised_samples(
        records,
        target_col=target_col,
        horizon_hours=horizon_hours,
        station_meta=station_meta,
    )
    if not sup.get("available"):
        return {
            "available": False,
            "target": target_col,
            "horizonHours": horizon_hours,
            "reason": sup.get("reason", "Insufficient samples"),
        }

    samples = sup["samples"]
    n = len(samples)
    X_all = np.array([s["x"] for s in samples], dtype=np.float64)
    y_all = np.array([s["y"] for s in samples], dtype=np.float64)

    # Chronological 60% initial train / 20% walk-forward val / 20% untouched final test
    n_train = max(12, int(n * 0.60))
    n_val_end = max(n_train + 6, int(n * 0.80))
    if n_val_end >= n - 4:
        n_val_end = n - max(4, n // 5)
        n_train = max(10, int(n_val_end * 0.75))

    # Walk-forward expanding folds inside [0 .. n_val_end)
    val_span = max(4, n_val_end - n_train)
    n_folds = 2 if val_span >= 10 else 1
    fold_bounds: list[tuple[int, int]] = []
    step = max(1, val_span // n_folds)
    for f_idx in range(n_folds):
        tr_end = n_train + f_idx * step
        va_end = n_val_end if f_idx == n_folds - 1 else min(n_val_end, tr_end + step)
        if va_end > tr_end:
            fold_bounds.append((tr_end, va_end))

    model_specs = [
        ("Persistence", {}),
        ("Climatology", {}),
        ("LinearRegression", {}),
        ("RidgeRegression", {"alpha": 15.0}),
        ("RandomForest", {"n_estimators": 10}),
        ("GradientBoosting", {"n_estimators": 12, "learning_rate": 0.12}),
        ("HistGradientBoosting", {"n_estimators": 12, "learning_rate": 0.12}),
    ]

    val_results: dict[str, dict[str, Any]] = {}
    val_preds_map: dict[str, np.ndarray] = {}
    val_y_concat = np.concatenate([y_all[tr_e:va_e] for tr_e, va_e in fold_bounds])

    for m_name, m_params in model_specs:
        fold_preds: list[np.ndarray] = []
        for tr_e, va_e in fold_bounds:
            mdl = _ModelWrapper(m_name, m_params)
            mdl.fit(X_all[:tr_e], y_all[:tr_e], samples[:tr_e])
            fold_preds.append(mdl.predict(X_all[tr_e:va_e], samples[tr_e:va_e]))
        preds_cat = np.concatenate(fold_preds)
        val_preds_map[m_name] = preds_cat
        abs_res = np.abs(val_y_concat - preds_cat)
        val_results[m_name] = {
            "valMae": float(np.mean(abs_res)),
            "valRmse": float(np.sqrt(np.mean((val_y_concat - preds_cat) ** 2))),
            "pi80Half": float(np.quantile(abs_res, 0.80)),
            "pi90Half": float(np.quantile(abs_res, 0.90)),
        }

    # Check if top-2 non-baseline models form a better ensemble on validation
    ranked_single = sorted(model_specs, key=lambda s: val_results[s[0]]["valMae"])
    best_single_name = ranked_single[0][0]
    non_base = [s[0] for s in ranked_single if s[0] not in ("Persistence", "Climatology")]
    ens_pair = non_base[:2] if len(non_base) >= 2 else []
    if len(ens_pair) == 2:
        ens_val_pred = 0.5 * (val_preds_map[ens_pair[0]] + val_preds_map[ens_pair[1]])
        ens_abs = np.abs(val_y_concat - ens_val_pred)
        val_results["Top2Ensemble"] = {
            "valMae": float(np.mean(ens_abs)),
            "valRmse": float(np.sqrt(np.mean((val_y_concat - ens_val_pred) ** 2))),
            "pi80Half": float(np.quantile(ens_abs, 0.80)),
            "pi90Half": float(np.quantile(ens_abs, 0.90)),
            "members": ens_pair,
        }

    # Simplicity-preserving selection: choose simplest model within 0.5% of best validation MAE
    min_val_mae = min(v["valMae"] for v in val_results.values())
    tolerance = max(0.01, min_val_mae * 0.005)
    candidates_within_tol = [
        name for name, info in val_results.items() if info["valMae"] <= min_val_mae + tolerance
    ]
    selected_name = min(candidates_within_tol, key=lambda nm: MODEL_COMPLEXITY_ORDER.get(nm, 99))

    # Evaluate ALL models on untouched chronological test set [n_val_end : n]
    X_tr_full, y_tr_full = X_all[:n_val_end], y_all[:n_val_end]
    meta_tr_full = samples[:n_val_end]
    X_te, y_te = X_all[n_val_end:], y_all[n_val_end:]
    meta_te = samples[n_val_end:]

    trained_models: dict[str, _ModelWrapper] = {}
    test_preds: dict[str, np.ndarray] = {}
    for m_name, m_params in model_specs:
        mdl = _ModelWrapper(m_name, m_params).fit(X_tr_full, y_tr_full, meta_tr_full)
        trained_models[m_name] = mdl
        test_preds[m_name] = mdl.predict(X_te, meta_te)

    if "Top2Ensemble" in val_results:
        m_a, m_b = val_results["Top2Ensemble"]["members"]
        test_preds["Top2Ensemble"] = 0.5 * (test_preds[m_a] + test_preds[m_b])

    pers_test_mae = float(np.mean(np.abs(y_te - test_preds["Persistence"])))
    clim_test_mae = float(np.mean(np.abs(y_te - test_preds["Climatology"])))

    leaderboard: list[dict[str, Any]] = []
    for name, preds in test_preds.items():
        vinfo = val_results[name]
        metrics = _compute_metrics(
            y_te, preds, vinfo["pi80Half"], vinfo["pi90Half"], pers_test_mae, clim_test_mae
        )
        leaderboard.append({
            "modelName": name,
            "valMae": round(vinfo["valMae"], 3),
            "valRmse": round(vinfo["valRmse"], 3),
            **metrics,
            "selected": name == selected_name,
            "members": vinfo.get("members"),
        })
    leaderboard.sort(key=lambda r: (0 if r["selected"] else 1, r["mae"]))

    sel_metrics = next(r for r in leaderboard if r["selected"])

    # Seasonal breakdown on test set
    seasonal_test: dict[str, float] = {}
    by_month: dict[int, list[float]] = {}
    sel_te_preds = test_preds[selected_name]
    for m_item, yt, yp in zip(meta_te, y_te, sel_te_preds):
        by_month.setdefault(int(m_item["targetMonth"]), []).append(abs(float(yt) - float(yp)))
    for mo, errs in sorted(by_month.items()):
        seasonal_test[f"month_{mo:02d}_mae"] = round(sum(errs) / len(errs), 3)

    # Fit final production model(s) on 100% of samples for issuing forecasts from latest obs
    final_models: dict[str, _ModelWrapper] = {}
    for m_name, m_params in model_specs:
        final_models[m_name] = _ModelWrapper(m_name, m_params).fit(X_all, y_all, samples)

    test_series = [
        {
            "time": m["targetTime"],
            "actual": round(float(yt), 2),
            "predicted": round(float(yp), 2),
            "persistence": round(float(m["persistence"]), 2),
            "pi80Low": round(float(yp) - sel_metrics["pi80HalfWidth"], 2),
            "pi80High": round(float(yp) + sel_metrics["pi80HalfWidth"], 2),
        }
        for m, yt, yp in zip(meta_te[-24:], y_te[-24:], sel_te_preds[-24:])
    ]

    return {
        "available": True,
        "target": target_col,
        "horizonHours": horizon_hours,
        "totalSamples": n,
        "trainSamples": n_val_end,
        "testSamples": len(y_te),
        "walkForwardFolds": len(fold_bounds),
        "selectedModel": selected_name,
        "ensembleMembers": val_results.get("Top2Ensemble", {}).get("members") if selected_name == "Top2Ensemble" else None,
        "metrics": sel_metrics,
        "leaderboard": leaderboard,
        "seasonalTestMae": seasonal_test,
        "testSeries": test_series,
        "_finalModels": final_models,
        "_valInfo": val_results,
    }


def _bundle_cache_path(station_meta: dict[str, Any]) -> str:
    key = f"{station_meta.get('stationId', 'unknown')}_{station_meta.get('sourceHash', 'nohash')}_v4"
    digest = hashlib.sha1(key.encode("utf-8")).hexdigest()[:12]
    return os.path.join(MODEL_CACHE_DIR, f"models_{digest}.json")


def _suite_pickle_path(station_meta: dict[str, Any]) -> str:
    key = f"{station_meta.get('stationId', 'unknown')}_{station_meta.get('sourceHash', 'nohash')}_v4"
    digest = hashlib.sha1(key.encode("utf-8")).hexdigest()[:12]
    return os.path.join(MODEL_CACHE_DIR, f"suite_{digest}.pkl")


def train_and_evaluate_station_suite(
    dataset: dict[str, Any],
    *,
    force_retrain: bool = False,
) -> dict[str, Any]:
    """Trains & evaluates multi-model forecasters across supported targets and horizons for a station.

    Uses disk pickle + JSON caching so location switches, refreshes, or restarts never retrain.
    """
    ensure_warehouse_dirs()
    records = dataset.get("records") or []
    station_meta = dataset.get("station") or {}
    if len(records) < 30:
        return {"available": False, "reason": "Fewer than 30 valid observations."}

    pkl_path = _suite_pickle_path(station_meta)
    if not force_retrain and os.path.isfile(pkl_path):
        try:
            with open(pkl_path, "rb") as pf:
                return pickle.load(pf)
        except Exception:
            pass

    available_vars = set((dataset.get("quality") or {}).get("availableVariables") or [])
    candidate_targets = [t for t in ("tem", "hum", "wind_speed", "pressure", "tsr", "pm2_5", "precip_mm") if t in available_vars]
    horizons = [1, 6, 12, 24]

    evaluations: dict[str, dict[int, dict[str, Any]]] = {}
    summary_rows: list[dict[str, Any]] = []
    for target in candidate_targets:
        evaluations[target] = {}
        for h in horizons:
            ev = evaluate_variable_horizon(
                records,
                target_col=target,
                horizon_hours=h,
                station_meta=station_meta,
            )
            evaluations[target][h] = ev
            if ev.get("available"):
                m = ev["metrics"]
                summary_rows.append({
                    "target": target,
                    "horizonHours": h,
                    "selectedModel": ev["selectedModel"],
                    "samples": ev["totalSamples"],
                    "mae": m["mae"],
                    "rmse": m["rmse"],
                    "bias": m["bias"],
                    "pi80HalfWidth": m["pi80HalfWidth"],
                    "pi80CoveragePct": m["pi80CoveragePct"],
                    "improvementVsPersistencePct": m["improvementVsPersistencePct"],
                    "improvementVsClimatologyPct": m["improvementVsClimatologyPct"],
                })

    suite = {
        "available": len(summary_rows) > 0,
        "stationId": station_meta.get("stationId"),
        "datasetName": station_meta.get("datasetName"),
        "trainedRows": len(records),
        "summary": summary_rows,
        "evaluations": evaluations,
    }

    # Write evaluation summary + pickled model suite to disk cache
    cache_path = _bundle_cache_path(station_meta)
    try:
        with open(cache_path, "w", encoding="utf-8") as cf:
            json.dump(
                {
                    "stationId": station_meta.get("stationId"),
                    "sourceHash": station_meta.get("sourceHash"),
                    "generatedUtc": datetime.now(timezone.utc).isoformat(),
                    "summary": summary_rows,
                },
                cf,
                indent=2,
            )
        with open(pkl_path, "wb") as pf:
            pickle.dump(suite, pf)
    except OSError:
        pass

    return suite


def _nearest_evaluated_horizon(evals_for_var: dict[int, dict[str, Any]], horizon_h: int) -> dict[str, Any] | None:
    avail = [(h, ev) for h, ev in evals_for_var.items() if ev.get("available")]
    if not avail:
        return None
    avail.sort(key=lambda item: abs(item[0] - horizon_h))
    return avail[0][1]


def generate_location_forecast(
    location: dict[str, Any],
    station_selection: dict[str, Any],
    station_dataset: dict[str, Any] | None,
    station_suite: dict[str, Any] | None,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Generates a scientifically transparent, physically validated forecast for a resolved location.

    Strictly checks geographical coverage, seasonal coverage, observation freshness,
    and nighttime solar geometry. Refuses deterministic forecasting when unsupported.
    """
    ref_utc = now_utc or datetime.now(timezone.utc)
    if not location.get("found"):
        return {
            "status": "unresolved_location",
            "supported": False,
            "reason": location.get("error") or "Location not found in offline gazetteer.",
            "location": location,
            "generatedUtc": ref_utc.isoformat(),
        }

    tz_name = location.get("timezone") or "UTC"
    local_info = resolve_local_time_info(tz_name, ref_utc)
    local_dt: datetime = local_info["localDatetime"]
    lat = float(location["lat"])
    lon = float(location["lon"])
    solar_now = compute_solar_position(lat, lon, ref_utc)

    from stratus.timezone_engine import classify_season, compute_sunrise_sunset

    sun_times = compute_sunrise_sunset(lat, lon, tz_name, ref_utc)
    season_info = classify_season(lat, local_dt)

    if not station_selection.get("supported") or station_dataset is None or station_suite is None:
        return {
            "status": "insufficient_coverage",
            "supported": False,
            "origin": "Insufficient Data",
            "reason": station_selection.get("reason") or "No compatible local weather station dataset covers this location and season.",
            "location": location,
            "time": {
                "timezone": local_info["timezone"],
                "utcOffsetLabel": local_info["utcOffsetLabel"],
                "abbreviation": local_info["abbreviation"],
                "isDst": local_info["isDst"],
                "localDateIso": local_info["localDateIso"],
                "localDateLabel": local_info["localDateLabel"],
                "localTime24": local_info["localTime24"],
                "localTime12": local_info["localTime12"],
                "utcIso": local_info["utcIso"],
            },
            "astronomy": {**solar_now, **sun_times, **season_info},
            "stationSelection": station_selection,
            "currentEstimate": None,
            "hourly": [],
            "daily": [],
            "physicsValidation": {
                "valid": True,
                "flags": [],
                "nighttimeSolarEnforced": solar_now["isNight"],
                "expectedMaxClearSkyWm2": solar_now["clearSkyMaxWm2"],
            },
            "generatedUtc": ref_utc.isoformat(),
        }

    records = station_dataset["records"]
    station_meta = station_dataset["station"]
    last_obs = records[-1]
    last_obs_unix = int(last_obs["dtUnix"])
    raw_age_hours = (ref_utc.timestamp() - last_obs_unix) / 3600.0
    obs_age_hours = max(0.0, raw_age_hours)
    is_recent_obs = 0.0 <= raw_age_hours <= 12.0

    # Determine forecast mode based on observation freshness
    if is_recent_obs:
        forecast_mode = "ML Forecast"
        validity_note = f"Short-term ML forecast initialized from observation {obs_age_hours:.1f}h ago"
    else:
        forecast_mode = "Climatological Estimate"
        age_desc = (
            "target timestamp precedes latest observation"
            if raw_age_hours < 0.0
            else f"{obs_age_hours/24.0:.0f} days ago"
        )
        validity_note = (
            f"Historical dataset last observed {last_obs['dateLabel']} ({age_desc}); "
            "showing seasonal climatological & statistical estimate (7-day deterministic forecast disabled)."
        )

    evals = station_suite.get("evaluations", {})

    def _predict_var_at(col: str, target_dt_utc: datetime, horizon_h: int) -> dict[str, Any] | None:
        col_evals = evals.get(col)
        if not col_evals:
            return None
        ev = _nearest_evaluated_horizon(col_evals, horizon_h)
        if not ev:
            return None
        vec = build_inference_feature_vector(records, target_col=col, target_utc=target_dt_utc, station_meta=station_meta)
        if vec is None:
            return None

        sel_name = ev["selectedModel"]
        final_models: dict[str, _ModelWrapper] = ev["_finalModels"]
        X_one = np.array([vec["x"]], dtype=np.float64)
        meta_one = [vec]

        if is_recent_obs:
            if sel_name == "Top2Ensemble" and ev.get("ensembleMembers"):
                m_a, m_b = ev["ensembleMembers"]
                pa = float(final_models[m_a].predict(X_one, meta_one)[0])
                pb = float(final_models[m_b].predict(X_one, meta_one)[0])
                val = 0.5 * (pa + pb)
                spread = abs(pa - pb) * 0.5
            else:
                val = float(final_models[sel_name].predict(X_one, meta_one)[0])
                spread = 0.0
            origin = "ML Forecast"
        else:
            # Stale observations -> use Climatology baseline for target month/hour (never propagate old lags as live!)
            val = float(final_models["Climatology"].predict(X_one, meta_one)[0])
            spread = 0.0
            sel_name = "Climatology (Historical Seasonal Mean)"
            origin = "Climatological Estimate"

        pi80 = float(ev["metrics"]["pi80HalfWidth"])
        # Elevation lapse-rate adjustment (-6.5 C per 1000 m) when station & target elevations differ
        t_elev = location.get("elevationM")
        s_elev = station_meta.get("elevationM")
        if col == "tem" and t_elev is not None and s_elev is not None:
            val -= 0.0065 * (float(t_elev) - float(s_elev))

        # Physical bounds enforcement for specific variables
        if col == "hum":
            val = max(0.0, min(100.0, val))
        elif col in ("wind_speed", "precip_mm", "pm2_5"):
            val = max(0.0, val)
        elif col == "tsr":
            sol_t = compute_solar_position(lat, lon, target_dt_utc)
            if sol_t["isNight"]:
                val = 0.0
            else:
                val = max(0.0, min(sol_t["clearSkyMaxWm2"] * 1.15 if sol_t["clearSkyMaxWm2"] > 20 else 1200.0, val))

        return {
            "value": round(val, 2 if col in ("wind_speed", "precip_mm") else 1),
            "origin": origin,
            "modelName": sel_name,
            "pi80Low": round(val - (pi80 + spread), 1),
            "pi80High": round(val + (pi80 + spread), 1),
            "valMae": ev["metrics"]["mae"],
            "valRmse": ev["metrics"]["rmse"],
            "pi80CoveragePct": ev["metrics"]["pi80CoveragePct"],
        }

    # Build hourly forecast (next 24h if recent obs; 24h diurnal climatology cycle if stale)
    hourly_slots: list[dict[str, Any]] = []
    for h_off in range(0, 25):
        slot_utc = ref_utc + timedelta(hours=h_off)
        slot_local = resolve_local_time_info(tz_name, slot_utc)
        slot_sol = compute_solar_position(lat, lon, slot_utc)
        t_p = _predict_var_at("tem", slot_utc, max(1, h_off))
        h_p = _predict_var_at("hum", slot_utc, max(1, h_off))
        w_p = _predict_var_at("wind_speed", slot_utc, max(1, h_off))
        p_p = _predict_var_at("pressure", slot_utc, max(1, h_off))
        s_p = _predict_var_at("tsr", slot_utc, max(1, h_off))
        pm_p = _predict_var_at("pm2_5", slot_utc, max(1, h_off))
        pr_p = _predict_var_at("precip_mm", slot_utc, max(1, h_off))

        t_val = t_p["value"] if t_p else None
        h_val = h_p["value"] if h_p else None
        dew_val = calculate_dew_point_c(t_val, h_val) if (t_val is not None and h_val is not None) else None
        dpd = round(t_val - dew_val, 1) if (t_val is not None and dew_val is not None) else None

        cond = classify_weather_condition(
            solar_elevation_deg=slot_sol["solarElevationDeg"],
            tsr_wm2=s_p["value"] if s_p else None,
            humidity_pct=h_val,
            dew_point_depression_c=dpd,
            wind_speed_ms=w_p["value"] if w_p else None,
            precip_mm=pr_p["value"] if pr_p else None,
            temp_c=t_val,
        )

        hr = slot_local["localDatetime"].hour
        h12 = 12 if hr % 12 == 0 else hr % 12
        ap = "PM" if hr >= 12 else "AM"
        hourly_slots.append({
            "horizonHours": h_off,
            "timeLabel": "Now" if h_off == 0 else f"{h12} {ap}",
            "localIso": slot_local["localIso"],
            "tempC": t_val,
            "tempRange": [t_p["pi80Low"], t_p["pi80High"]] if t_p else None,
            "hum": h_val,
            "dewPointC": dew_val,
            "windSpeedMs": w_p["value"] if w_p else None,
            "pressureHpa": p_p["value"] if p_p else None,
            "tsr": s_p["value"] if s_p else (0.0 if slot_sol["isNight"] else None),
            "pm2_5": round(pm_p["value"]) if pm_p else None,
            "precipMm": pr_p["value"] if pr_p else None,
            "solarElevationDeg": slot_sol["solarElevationDeg"],
            "isNight": slot_sol["isNight"],
            "conditionCode": cond["code"],
            "conditionLabel": cond["label"],
            "origin": forecast_mode,
        })

    cur = hourly_slots[0]
    cur_t = cur["tempC"]
    cur_h = cur["hum"]
    cur_w = cur["windSpeedMs"]
    cur_p = cur["pressureHpa"]
    today_temps = [s["tempC"] for s in hourly_slots if s["tempC"] is not None]

    from stratus.physics import compute_derived_quantities

    derived = compute_derived_quantities(cur_t, cur_h, cur_w, cur_p) if cur_t is not None else {}
    phys_val = validate_atmospheric_state(
        {
            "tem": cur_t,
            "hum": cur_h,
            "pressure": cur_p,
            "wind_speed": cur_w,
            "tsr": cur["tsr"],
            "dew_point": cur["dewPointC"],
            "temp_min": min(today_temps) if today_temps else None,
            "temp_max": max(today_temps) if today_temps else None,
        },
        solar_elevation_deg=solar_now["solarElevationDeg"],
        elevation_m=location.get("elevationM"),
    )

    # Horizon summaries (+1h, +6h, +12h, +24h)
    horizon_cards = [
        {
            "horizonHours": h,
            "slot": hourly_slots[h],
            "metrics": (evals.get("tem", {}).get(h) or {}).get("metrics"),
            "modelName": (evals.get("tem", {}).get(h) or {}).get("selectedModel"),
        }
        for h in (1, 6, 12, 24)
    ]

    tem_1h = _predict_var_at("tem", ref_utc, 1)

    return {
        "status": "ok",
        "supported": True,
        "origin": forecast_mode,
        "validityNote": validity_note,
        "isRecentObservationInitialized": is_recent_obs,
        "observationAgeHours": round(obs_age_hours, 1),
        "location": location,
        "time": {
            "timezone": local_info["timezone"],
            "utcOffsetLabel": local_info["utcOffsetLabel"],
            "abbreviation": local_info["abbreviation"],
            "isDst": local_info["isDst"],
            "localDateIso": local_info["localDateIso"],
            "localDateLabel": local_info["localDateLabel"],
            "localTime24": local_info["localTime24"],
            "localTime12": local_info["localTime12"],
            "utcIso": local_info["utcIso"],
        },
        "astronomy": {**solar_now, **sun_times, **season_info},
        "stationSelection": station_selection,
        "stationMeta": {
            "stationId": station_meta.get("stationId"),
            "stationName": station_meta.get("stationName"),
            "datasetName": station_meta.get("datasetName"),
            "sourceType": station_meta.get("sourceType"),
            "lastObservationTime": last_obs["time"],
            "lastObservationUtc": last_obs["utcIso"],
        },
        "currentEstimate": {
            **cur,
            "tempMin24hC": round(min(today_temps), 1) if today_temps else None,
            "tempMax24hC": round(max(today_temps), 1) if today_temps else None,
            "modelInfo": tem_1h,
            "derived": derived,
        },
        "horizonCards": horizon_cards,
        "hourly": hourly_slots[:24],
        "physicsValidation": phys_val,
        "generatedUtc": ref_utc.isoformat(),
    }

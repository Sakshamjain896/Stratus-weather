# STRATUS — Offline Data-Driven Meteorological Intelligence System

An independent, geographically aware, scientifically validated offline meteorological intelligence platform powered exclusively by local datasets, atmospheric physics constraints, and CPU-compatible machine learning models (**zero external APIs, zero API keys, zero cloud inference**).

## Architecture

- `app.py` — Pure Python offline HTTP server (`/` SSR HTML, `/local/state`, `/local/geocode`, `/local/gps-match`, `/local/import-dataset`, `/data/geo/*`; all `/api/*` external-proxy paths return `404`).
- `weather_service.py` — End-to-end meteorological orchestration service.
- `weather_math.py` — Meteorological unit conversions and pure-Python SVG chart renderers.
- `ui_renderer.py` — Scientifically transparent SSR HTML renderer with explicit data-origin labeling.
- `stratus/`:
  - `geospatial.py` — Offline GeoNames gazetteer resolver, Haversine distance, GPS nearest-city matching, and multi-criteria station selection.
  - `timezone_engine.py` — IANA timezone resolution (`pytz`) + NOAA spherical solar geometry (elevation, azimuth, sunrise/sunset, day/night, season, clear-sky irradiance upper bound).
  - `physics.py` — Atmospheric bounds validation, Magnus dew point, vapor pressure, Rothfusz Heat Index, NWS Wind Chill, Apparent Temperature, moist air density, and rule-based weather classification.
  - `data_quality.py` — Automated dataset quality scoring, sensor floor detection, outlier detection, sampling regularity, and seasonal/geographic coverage diagnostics.
  - `warehouse.py` — Local data warehouse separating immutable raw files (`Weather-selected-columns.csv`, `data/raw/`) from processed caches (`data/processed/`) and model evaluation caches (`data/models_cache/`). Supports `.csv`, `.json`, and `.parquet` (with local `pyarrow`/`fastparquet`).
  - `features.py` — Causal, leak-free lag, rolling, pressure tendency, wind vector, astronomical, and cyclical feature engineering.
  - `ml_engine.py` — Walk-forward chronological validation across 7 CPU-efficient models (Persistence, Climatology, Linear, Ridge, Random Forest, Gradient Boosting, HistGradientBoosting) + empirical prediction intervals and out-of-distribution / coverage gating.
  - `spatial.py` — Multi-station IDW spatial interpolation and Leave-One-Station-Out held-out validation.
  - `alerts.py` — Coverage-gated, strictly labeled model-generated / dataset-derived advisories.
- `data/geo/` — Offline GeoNames-compatible gazetteer (`cities_gazetteer.json`) and offline continent/India/Punjab GeoJSON (`world_india_land.geojson`).
- `static/` — Offline client JS (`app.js`, `offline_map.js`), Service Worker (`sw.js`), and styles (`styles.css`).
- `tests/test_weather.py` — Comprehensive automated verification suite.

## Running Locally (Windows 11 / PowerShell)

Requires Python 3.10+ with `numpy` and `pytz` (no GPU or API keys needed):

```powershell
python app.py --host 127.0.0.1 --port 3000
```

Open `http://127.0.0.1:3000` in your browser.

### Running Tests & Compilation Check

```powershell
npm run build
python -m unittest discover -s tests -v
```

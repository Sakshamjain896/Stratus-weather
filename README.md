# Stratus Weather (Python 3 · CSV-Only Edition)

A pure Python 3 weather telemetry dashboard powered **exclusively by local CSV sensor data** (`Weather-selected-columns.csv`) using **only the Python standard library** (zero external `pip` dependencies and zero external weather APIs).

## Project Structure

- `app.py` — Pure Python `ThreadingHTTPServer` serving the SSR dashboard (`/`), static assets (`/static/*`), and PWA files (all `/api/*` endpoints removed).
- `weather_service.py` — Pure-Python CSV loader (`Weather-selected-columns.csv` / `Weather.csv`), daily aggregation, and sensor threshold advisories.
- `weather_math.py` — Meteorological unit conversions, pure-Python SVG trend/telemetry chart renderers, and chronological **L2 Ridge Regression** `+1h` temperature forecaster.
- `ui_renderer.py` — Server-side HTML and inline SVG weather icon renderer.
- `static/` — Client-side CSV explorer (`app.js`), Service Worker (`sw.js`), and styles (`styles.css`).
- `tests/test_weather.py` — Python `unittest` suite.

## How to Run (Windows PowerShell / Unix)

Requires **Python 3.10+** (no `pip install` needed):

```powershell
python app.py --host 127.0.0.1 --port 3000
```

Open `http://127.0.0.1:3000` in your browser.

### Run Unit Tests

```powershell
python -m unittest discover -s tests -v
```

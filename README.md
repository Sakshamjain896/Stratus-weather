# Stratus WF

Stratus WF is a live weather dashboard backed by Open-Meteo, with optional OpenWeatherMap support when an API key is configured. The separate Python dashboard explores historical sensor readings from `Weather-selected-columns.csv`; its CSV-trained model is experimental and must not be treated as a live forecast.

## Project Structure

- `server.ts` — Express API and Vite development server for live geocoding, forecasts, and map tiles.
- `src/` — React live weather dashboard.
- `app.py` — Separate Python server for the historical CSV sensor dashboard (not live city weather).
- `weather_service.py` — Pure-Python CSV loader (`Weather-selected-columns.csv` / `Weather.csv`), daily aggregation, and sensor threshold advisories.
- `weather_math.py` — Meteorological unit conversions, pure-Python SVG trend/telemetry chart renderers, and chronological **L2 Ridge Regression** `+1h` temperature forecaster.
- `ui_renderer.py` — Server-side HTML and inline SVG weather icon renderer.
- `static/` — Client-side CSV explorer (`app.js`), Service Worker (`sw.js`), and styles (`styles.css`).
- `tests/test_weather.py` — Python `unittest` suite.

## How to Run (Windows PowerShell / Unix)

Requires Node.js and the project dependencies:

```powershell
npm install
npm run dev
```

Open `http://127.0.0.1:3001` in your browser. Set `PORT` if you need to use another port.

The live forecast uses Open-Meteo by default. To enable the optional OpenWeatherMap provider, set `OPENWEATHER_API_KEY` in the server environment. If both providers are unavailable, the app reports the failure instead of manufacturing forecast values. Run the historical CSV dashboard separately with `python app.py --host 127.0.0.1 --port 3002`.

### Historical CSV dashboard

The Python dashboard and its Ridge models describe the supplied sensor dataset. The included CSV contains readings from 2023 and does not provide current weather for searched cities.

### Run Python Unit Tests

```powershell
python -m unittest discover -s tests -v
```

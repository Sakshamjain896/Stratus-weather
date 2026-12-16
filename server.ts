import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import type {
  DailyForecastItem,
  GeocodeResult,
  HourlyForecastItem,
  SavedLocation,
  WeatherAlert,
  WeatherDataPayload,
} from './src/types/weather';
import {
  aggregateOwmForecastToDaily,
  calculateDewPointC,
  mapOwmIdToCondition,
  mapWmoCodeToCondition,
  type OwmForecastSlot,
} from './src/utils/weatherMath';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3001);
const ALLOWED_TILE_LAYERS = new Set([
  'precipitation_new',
  'temp_new',
  'wind_new',
  'clouds_new',
  'pressure_new',
]);

// Lightweight server-side in-memory cache to protect API rate limits
const weatherResponseCache = new Map<string, { expiresAt: number; data: WeatherDataPayload }>();
const geocodeCache = new Map<string, { expiresAt: number; data: GeocodeResult[] }>();

const SEED_CITIES: GeocodeResult[] = [
  { name: 'San Francisco', region: 'California', country: 'US', lat: 37.7749, lon: -122.4194 },
  { name: 'New York', region: 'New York', country: 'US', lat: 40.7128, lon: -74.006 },
  { name: 'London', region: 'England', country: 'GB', lat: 51.5074, lon: -0.1278 },
  { name: 'Tokyo', region: 'Tokyo', country: 'JP', lat: 35.6762, lon: 139.6503 },
  { name: 'Miami', region: 'Florida', country: 'US', lat: 25.7617, lon: -80.1918 },
  { name: 'Reykjavik', region: 'Capital Region', country: 'IS', lat: 64.1466, lon: -21.9426 },
  { name: 'Seattle', region: 'Washington', country: 'US', lat: 47.6062, lon: -122.3321 },
  { name: 'Sydney', region: 'New South Wales', country: 'AU', lat: -33.8688, lon: 151.2093 },
  { name: 'Paris', region: 'Ile-de-France', country: 'FR', lat: 48.8566, lon: 2.3522 },
  { name: 'Singapore', region: 'Central', country: 'SG', lat: 1.3521, lon: 103.8198 },
  { name: 'Berlin', region: 'Berlin', country: 'DE', lat: 52.52, lon: 13.405 },
  { name: 'Toronto', region: 'Ontario', country: 'CA', lat: 43.6532, lon: -79.3832 },
  { name: 'Mumbai', region: 'Maharashtra', country: 'IN', lat: 19.076, lon: 72.8777 },
  { name: 'Jaipur', region: 'Rajasthan', country: 'IN', lat: 26.9124, lon: 75.7873 },
  { name: 'Denver', region: 'Colorado', country: 'US', lat: 39.7392, lon: -104.9903 },
  { name: 'Chicago', region: 'Illinois', country: 'US', lat: 41.8781, lon: -87.6298 },
  { name: 'Zurich', region: 'Zurich', country: 'CH', lat: 47.3769, lon: 8.5417 },
  { name: 'Seoul', region: 'Seoul', country: 'KR', lat: 37.5665, lon: 126.978 },
  { name: 'Dubai', region: 'Dubai', country: 'AE', lat: 25.2048, lon: 55.2708 },
];

function parseCoordinate(raw: unknown, min: number, max: number): number | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

function slugifyLocation(name: string, country: string): string {
  return `${name}-${country}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

async function fetchFromOpenWeatherMap(
  lat: number,
  lon: number,
  apiKey: string,
  labelOverride?: Partial<SavedLocation>
): Promise<WeatherDataPayload> {
  // Attempt One Call 3.0 first for true 7-day + official severe alerts
  const oneCallUrl = new URL('https://api.openweathermap.org/data/3.0/onecall');
  oneCallUrl.searchParams.set('lat', lat.toString());
  oneCallUrl.searchParams.set('lon', lon.toString());
  oneCallUrl.searchParams.set('units', 'metric');
  oneCallUrl.searchParams.set('exclude', 'minutely');
  oneCallUrl.searchParams.set('appid', apiKey);

  const oneCallRes = await fetch(oneCallUrl, { signal: AbortSignal.timeout(6000) });
  if (oneCallRes.ok) {
    const data = (await oneCallRes.json()) as any;
    const rev = await reverseGeocodeName(lat, lon, apiKey);
    const locName = labelOverride?.name || rev.name;
    const country = labelOverride?.country || rev.country;
    const region = labelOverride?.region || rev.region;
    const curMapped = mapOwmIdToCondition(data.current.weather?.[0]?.id ?? 800);
    const tzOffset = data.timezone_offset ?? 0;

    const hourly: HourlyForecastItem[] = (data.hourly ?? []).slice(0, 24).map((h: any) => {
      const m = mapOwmIdToCondition(h.weather?.[0]?.id ?? 800);
      return {
        dtUnix: h.dt,
        tempC: Number(h.temp.toFixed(1)),
        feelsLikeC: Number(h.feels_like.toFixed(1)),
        precipProb: Math.round((h.pop ?? 0) * 100),
        windSpeedMs: Number((h.wind_speed ?? 0).toFixed(1)),
        humidity: h.humidity ?? 50,
        conditionCode: m.code,
        conditionLabel: m.label,
      };
    });

    const daily: DailyForecastItem[] = (data.daily ?? []).slice(0, 7).map((d: any, idx: number) => {
      const m = mapOwmIdToCondition(d.weather?.[0]?.id ?? 800);
      const localDate = new Date((d.dt + tzOffset) * 1000);
      const dateIso = localDate.toISOString().slice(0, 10);
      return {
        dateIso,
        dtUnix: d.dt,
        dayName: idx === 0 ? 'Today' : localDate.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
        shortDate: localDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
        tempMinC: Number(d.temp.min.toFixed(1)),
        tempMaxC: Number(d.temp.max.toFixed(1)),
        tempMorningC: Number(d.temp.morn.toFixed(1)),
        tempDayC: Number(d.temp.day.toFixed(1)),
        tempEveningC: Number(d.temp.eve.toFixed(1)),
        tempNightC: Number(d.temp.night.toFixed(1)),
        precipProb: Math.round((d.pop ?? 0) * 100),
        precipMm: Number((d.rain ?? 0).toFixed(1)),
        humidity: d.humidity ?? 50,
        windSpeedMs: Number((d.wind_speed ?? 0).toFixed(1)),
        pressureHpa: d.pressure ?? 1013,
        uvIndex: Number((d.uvi ?? 0).toFixed(1)),
        conditionCode: m.code,
        conditionLabel: m.label,
        summary: d.summary || `${m.label} with highs near ${Math.round(d.temp.max)}°C.`,
      };
    });

    const alerts: WeatherAlert[] = (data.alerts ?? []).map((a: any, idx: number) => ({
      id: `owm-alert-${idx}-${a.start}`,
      event: a.event || 'Severe Weather Alert',
      sender: a.sender_name || 'National Weather Service',
      severity: /warning|extreme|hurricane|tornado/i.test(a.event ?? '') ? 'warning' : 'watch',
      startUnix: a.start,
      endUnix: a.end,
      headline: a.event || 'Active meteorological advisory',
      description: a.description || 'Monitor local meteorological updates.',
      instruction: 'Follow official local emergency guidance and stay alert to changing conditions.',
      locationName: locName,
      source: 'official',
    }));

    return {
      location: {
        id: labelOverride?.id || slugifyLocation(locName, country),
        name: locName,
        region,
        country,
        lat,
        lon,
      },
      current: {
        tempC: Number(data.current.temp.toFixed(1)),
        feelsLikeC: Number(data.current.feels_like.toFixed(1)),
        tempMinC: daily[0]?.tempMinC ?? data.current.temp - 3,
        tempMaxC: daily[0]?.tempMaxC ?? data.current.temp + 3,
        humidity: data.current.humidity,
        pressureHpa: data.current.pressure,
        windSpeedMs: Number((data.current.wind_speed ?? 0).toFixed(1)),
        windGustMs: data.current.wind_gust ? Number(data.current.wind_gust.toFixed(1)) : undefined,
        windDeg: data.current.wind_deg ?? 0,
        visibilityMeters: data.current.visibility ?? 10000,
        uvIndex: Number((data.current.uvi ?? 0).toFixed(1)),
        dewPointC: Number((data.current.dew_point ?? calculateDewPointC(data.current.temp, data.current.humidity)).toFixed(1)),
        cloudsPct: data.current.clouds ?? 0,
        conditionCode: curMapped.code,
        conditionLabel: curMapped.label,
        conditionDescription: data.current.weather?.[0]?.description || curMapped.label.toLowerCase(),
        sunriseUnix: data.current.sunrise,
        sunsetUnix: data.current.sunset,
        timezoneOffsetSec: tzOffset,
        observedAtUnix: data.current.dt,
      },
      hourly,
      daily,
      alerts,
      provider: 'openweathermap',
      owmTilesAvailable: true,
      fetchedAtIso: new Date().toISOString(),
    };
  }

  // Fallback to OpenWeatherMap 2.5 free-tier endpoints (/weather + /forecast)
  const curUrl = new URL('https://api.openweathermap.org/data/2.5/weather');
  curUrl.searchParams.set('lat', lat.toString());
  curUrl.searchParams.set('lon', lon.toString());
  curUrl.searchParams.set('units', 'metric');
  curUrl.searchParams.set('appid', apiKey);

  const fcUrl = new URL('https://api.openweathermap.org/data/2.5/forecast');
  fcUrl.searchParams.set('lat', lat.toString());
  fcUrl.searchParams.set('lon', lon.toString());
  fcUrl.searchParams.set('units', 'metric');
  fcUrl.searchParams.set('appid', apiKey);

  const [curRes, fcRes] = await Promise.all([
    fetch(curUrl, { signal: AbortSignal.timeout(6000) }),
    fetch(fcUrl, { signal: AbortSignal.timeout(6000) }),
  ]);

  if (!curRes.ok || !fcRes.ok) {
    throw new Error(`OpenWeatherMap 2.5 error (${curRes.status}/${fcRes.status})`);
  }

  const cur = (await curRes.json()) as any;
  const fc = (await fcRes.json()) as any;
  const tzOffset = cur.timezone ?? 0;
  const locName = labelOverride?.name || cur.name || `Location ${lat.toFixed(2)}, ${lon.toFixed(2)}`;
  const country = labelOverride?.country || cur.sys?.country || 'INTL';
  const mapped = mapOwmIdToCondition(cur.weather?.[0]?.id ?? 800);
  const daily = aggregateOwmForecastToDaily((fc.list ?? []) as OwmForecastSlot[], tzOffset);

  const hourly: HourlyForecastItem[] = (fc.list ?? []).slice(0, 12).map((s: any) => {
    const m = mapOwmIdToCondition(s.weather?.[0]?.id ?? 800);
    return {
      dtUnix: s.dt,
      tempC: Number(s.main.temp.toFixed(1)),
      feelsLikeC: Number(s.main.feels_like.toFixed(1)),
      precipProb: Math.round((s.pop ?? 0) * 100),
      windSpeedMs: Number((s.wind?.speed ?? 0).toFixed(1)),
      humidity: s.main.humidity,
      conditionCode: m.code,
      conditionLabel: m.label,
    };
  });

  // The 2.5 endpoints do not provide official alerts. Never synthesize official warnings.
  const alerts: WeatherAlert[] = [];

  return {
    location: {
      id: labelOverride?.id || slugifyLocation(locName, country),
      name: locName,
      region: labelOverride?.region,
      country,
      lat,
      lon,
    },
    current: {
      tempC: Number(cur.main.temp.toFixed(1)),
      feelsLikeC: Number(cur.main.feels_like.toFixed(1)),
      tempMinC: daily[0]?.tempMinC ?? Number(cur.main.temp_min.toFixed(1)),
      tempMaxC: daily[0]?.tempMaxC ?? Number(cur.main.temp_max.toFixed(1)),
      humidity: cur.main.humidity,
      pressureHpa: cur.main.pressure,
      windSpeedMs: Number((cur.wind?.speed ?? 0).toFixed(1)),
      windGustMs: cur.wind?.gust ? Number(cur.wind.gust.toFixed(1)) : undefined,
      windDeg: cur.wind?.deg ?? 0,
      visibilityMeters: cur.visibility ?? 10000,
      uvIndex: mapped.code === 'clear' ? 6 : 3,
      dewPointC: calculateDewPointC(cur.main.temp, cur.main.humidity),
      cloudsPct: cur.clouds?.all ?? 0,
      conditionCode: mapped.code,
      conditionLabel: mapped.label,
      conditionDescription: cur.weather?.[0]?.description || mapped.label.toLowerCase(),
      sunriseUnix: cur.sys?.sunrise ?? Math.floor(Date.now() / 1000) - 10800,
      sunsetUnix: cur.sys?.sunset ?? Math.floor(Date.now() / 1000) + 21600,
      timezoneOffsetSec: tzOffset,
      observedAtUnix: cur.dt,
    },
    hourly,
    daily,
    alerts,
    provider: 'openweathermap',
    owmTilesAvailable: true,
    fetchedAtIso: new Date().toISOString(),
  };
}

async function fetchFromOpenMeteo(
  lat: number,
  lon: number,
  labelOverride?: Partial<SavedLocation>
): Promise<WeatherDataPayload> {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', lat.toString());
  url.searchParams.set('longitude', lon.toString());
  url.searchParams.set(
    'current',
    'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m'
  );
  url.searchParams.set(
    'hourly',
    'temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m,relative_humidity_2m,surface_pressure,visibility,uv_index'
  );
  url.searchParams.set(
    'daily',
    'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_sum,precipitation_probability_max,wind_speed_10m_max'
  );
  url.searchParams.set('wind_speed_unit', 'ms');
  url.searchParams.set('timeformat', 'unixtime');
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('forecast_days', '7');

  const res = await fetch(url, { signal: AbortSignal.timeout(5500) });
  if (!res.ok) {
    throw new Error(`Open-Meteo HTTP ${res.status}`);
  }
  const data = (await res.json()) as any;
  const tzOffset = data.utc_offset_seconds ?? 0;

  const nearest = SEED_CITIES.reduce((best, city) => {
    const d1 = Math.hypot(city.lat - lat, city.lon - lon);
    const d2 = Math.hypot(best.lat - lat, best.lon - lon);
    return d1 < d2 ? city : best;
  }, SEED_CITIES[0]);
  const isNearSeed = Math.hypot(nearest.lat - lat, nearest.lon - lon) < 1.0;

  const locName = labelOverride?.name || (isNearSeed ? nearest.name : `Coords ${lat.toFixed(2)}, ${lon.toFixed(2)}`);
  const country = labelOverride?.country || (isNearSeed ? nearest.country : 'INTL');
  const region = labelOverride?.region || (isNearSeed ? nearest.region : undefined);

  const curMapped = mapWmoCodeToCondition(data.current.weather_code ?? 1);
  const nowUnix = data.current.time ?? Math.floor(Date.now() / 1000);

  // Align hourly slice to start from current hour
  const hourlyTimes: number[] = data.hourly.time ?? [];
  let startIdx = hourlyTimes.findIndex((t) => t >= nowUnix - 1800);
  if (startIdx < 0) startIdx = 0;

  const hourly: HourlyForecastItem[] = hourlyTimes.slice(startIdx, startIdx + 24).map((dtUnix, offset) => {
    const i = startIdx + offset;
    const m = mapWmoCodeToCondition(data.hourly.weather_code?.[i] ?? 1);
    return {
      dtUnix,
      tempC: Number((data.hourly.temperature_2m?.[i] ?? data.current.temperature_2m).toFixed(1)),
      feelsLikeC: Number((data.hourly.apparent_temperature?.[i] ?? data.current.apparent_temperature).toFixed(1)),
      precipProb: Math.round(data.hourly.precipitation_probability?.[i] ?? 0),
      windSpeedMs: Number((data.hourly.wind_speed_10m?.[i] ?? 0).toFixed(1)),
      humidity: Math.round(data.hourly.relative_humidity_2m?.[i] ?? 50),
      conditionCode: m.code,
      conditionLabel: m.label,
    };
  });

  const dailyTimes: number[] = data.daily.time ?? [];
  const hourlyByLocalDay = new Map<string, Array<{ hour: number; humidity: number; pressure: number; temp: number }>>();
  for (let i = 0; i < hourlyTimes.length; i += 1) {
    const localDate = new Date((hourlyTimes[i] + tzOffset) * 1000);
    const key = localDate.toISOString().slice(0, 10);
    const entries = hourlyByLocalDay.get(key) ?? [];
    entries.push({
      hour: localDate.getUTCHours(),
      humidity: Number(data.hourly.relative_humidity_2m?.[i] ?? 55),
      pressure: Number(data.hourly.surface_pressure?.[i] ?? data.current.surface_pressure ?? 1013),
      temp: Number(data.hourly.temperature_2m?.[i] ?? data.current.temperature_2m),
    });
    hourlyByLocalDay.set(key, entries);
  }

  const nearestHourlyValue = (entries: Array<{ hour: number; humidity: number; pressure: number; temp: number }>, hour: number, key: 'temp') =>
    entries.reduce((best, item) => (Math.abs(item.hour - hour) < Math.abs(best.hour - hour) ? item : best), entries[0])?.[key];

  const daily: DailyForecastItem[] = dailyTimes.slice(0, 7).map((dtUnix, i) => {
    const m = mapWmoCodeToCondition(data.daily.weather_code?.[i] ?? 1);
    const localDate = new Date((dtUnix + tzOffset) * 1000);
    const dateIso = localDate.toISOString().slice(0, 10);
    const minC = Number((data.daily.temperature_2m_min?.[i] ?? 10).toFixed(1));
    const maxC = Number((data.daily.temperature_2m_max?.[i] ?? 20).toFixed(1));
    const pop = Math.round(data.daily.precipitation_probability_max?.[i] ?? 0);
    const precipMm = Number((data.daily.precipitation_sum?.[i] ?? 0).toFixed(1));
    const dayHours = hourlyByLocalDay.get(dateIso) ?? [];
    const avgHumidity = dayHours.length
      ? Math.round(dayHours.reduce((sum, item) => sum + item.humidity, 0) / dayHours.length)
      : Math.round(data.current.relative_humidity_2m ?? 55);
    const avgPressure = dayHours.length
      ? Math.round(dayHours.reduce((sum, item) => sum + item.pressure, 0) / dayHours.length)
      : Math.round(data.current.surface_pressure ?? 1013);
    return {
      dateIso,
      dtUnix,
      dayName: i === 0 ? 'Today' : localDate.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      shortDate: localDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      tempMinC: minC,
      tempMaxC: maxC,
      tempMorningC: Number((nearestHourlyValue(dayHours, 6, 'temp') ?? (minC + (maxC - minC) * 0.35)).toFixed(1)),
      tempDayC: maxC,
      tempEveningC: Number((nearestHourlyValue(dayHours, 18, 'temp') ?? (minC + (maxC - minC) * 0.55)).toFixed(1)),
      tempNightC: Number((nearestHourlyValue(dayHours, 0, 'temp') ?? minC).toFixed(1)),
      precipProb: pop,
      precipMm,
      humidity: avgHumidity,
      windSpeedMs: Number((data.daily.wind_speed_10m_max?.[i] ?? 4).toFixed(1)),
      pressureHpa: avgPressure,
      uvIndex: Number((data.daily.uv_index_max?.[i] ?? 4).toFixed(1)),
      conditionCode: m.code,
      conditionLabel: m.label,
      summary: `${m.label} with highs near ${Math.round(maxC)}°C and ${pop}% chance of precipitation.`,
    };
  });

  const curTemp = Number(data.current.temperature_2m.toFixed(1));
  const curHumidity = Math.round(data.current.relative_humidity_2m ?? 55);
  const curWind = Number((data.current.wind_speed_10m ?? 0).toFixed(1));
  const curVis = Number(data.hourly.visibility?.[startIdx] ?? 10000);
  const curUv = Number((data.hourly.uv_index?.[startIdx] ?? daily[0]?.uvIndex ?? 3).toFixed(1));

  // Open-Meteo forecast responses do not include official government alerts.
  const alerts: WeatherAlert[] = [];

  return {
    location: {
      id: labelOverride?.id || slugifyLocation(locName, country),
      name: locName,
      region,
      country,
      lat,
      lon,
    },
    current: {
      tempC: curTemp,
      feelsLikeC: Number((data.current.apparent_temperature ?? curTemp).toFixed(1)),
      tempMinC: daily[0]?.tempMinC ?? curTemp - 4,
      tempMaxC: daily[0]?.tempMaxC ?? curTemp + 4,
      humidity: curHumidity,
      pressureHpa: Math.round(data.current.surface_pressure ?? 1013),
      windSpeedMs: curWind,
      windGustMs: data.current.wind_gusts_10m ? Number(data.current.wind_gusts_10m.toFixed(1)) : undefined,
      windDeg: Math.round(data.current.wind_direction_10m ?? 0),
      visibilityMeters: curVis,
      uvIndex: curUv,
      dewPointC: calculateDewPointC(curTemp, curHumidity),
      cloudsPct: Math.round(data.current.cloud_cover ?? 0),
      conditionCode: curMapped.code,
      conditionLabel: curMapped.label,
      conditionDescription: curMapped.label.toLowerCase(),
      sunriseUnix: data.daily.sunrise?.[0] ?? nowUnix - 14400,
      sunsetUnix: data.daily.sunset?.[0] ?? nowUnix + 21600,
      timezoneOffsetSec: tzOffset,
      observedAtUnix: nowUnix,
    },
    hourly,
    daily,
    alerts,
    provider: 'open-meteo',
    owmTilesAvailable: Boolean(process.env.OPENWEATHER_API_KEY),
    fetchedAtIso: new Date().toISOString(),
  };
}

async function reverseGeocodeName(
  lat: number,
  lon: number,
  owmKey?: string
): Promise<{ name: string; region?: string; country: string }> {
  if (owmKey) {
    try {
      const url = new URL('https://api.openweathermap.org/geo/1.0/reverse');
      url.searchParams.set('lat', lat.toString());
      url.searchParams.set('lon', lon.toString());
      url.searchParams.set('limit', '1');
      url.searchParams.set('appid', owmKey);
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const list = (await res.json()) as any[];
        if (list[0]) {
          return {
            name: list[0].name,
            region: list[0].state,
            country: list[0].country,
          };
        }
      }
    } catch {
      // Fall through to nearest seed / coordinate label
    }
  }

  const nearest = SEED_CITIES.reduce((best, city) => {
    const d1 = Math.hypot(city.lat - lat, city.lon - lon);
    const d2 = Math.hypot(best.lat - lat, best.lon - lon);
    return d1 < d2 ? city : best;
  }, SEED_CITIES[0]);
  if (Math.hypot(nearest.lat - lat, nearest.lon - lon) < 1.0) {
    return { name: nearest.name, region: nearest.region, country: nearest.country };
  }
  return { name: `Location (${lat.toFixed(2)}, ${lon.toFixed(2)})`, country: 'INTL' };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      owmConfigured: Boolean(process.env.OPENWEATHER_API_KEY),
    });
  });

  app.get('/api/weather', async (req, res) => {
    const lat = parseCoordinate(req.query.lat, -90, 90);
    const lon = parseCoordinate(req.query.lon, -180, 180);
    if (lat === null || lon === null) {
      res.status(400).json({ error: 'Valid lat (-90..90) and lon (-180..180) parameters are required.' });
      return;
    }

    const rawName = typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 80) : undefined;
    const rawRegion = typeof req.query.region === 'string' ? req.query.region.trim().slice(0, 80) : undefined;
    const rawCountry = typeof req.query.country === 'string' ? req.query.country.trim().slice(0, 16) : undefined;
    const forceRefresh = req.query.refresh === '1';

    const cacheKey = `${lat.toFixed(2)},${lon.toFixed(2)},${rawName ?? ''}`;
    const cached = weatherResponseCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    const labelOverride: Partial<SavedLocation> | undefined = rawName
      ? { name: rawName, region: rawRegion, country: rawCountry || 'INTL' }
      : undefined;

    const apiKey = process.env.OPENWEATHER_API_KEY?.trim();
    let payload: WeatherDataPayload | null = null;

    if (apiKey && apiKey !== 'MY_OPENWEATHER_API_KEY') {
      try {
        payload = await fetchFromOpenWeatherMap(lat, lon, apiKey, labelOverride);
      } catch {
        // Try the live Open-Meteo provider if the optional OpenWeatherMap request fails.
      }
    }

    if (!payload) {
      try {
        payload = await fetchFromOpenMeteo(lat, lon, labelOverride);
      } catch {
        res.status(503).json({
          error: 'Live weather providers are unavailable. Please retry when the connection is restored.',
        });
        return;
      }
    }

    weatherResponseCache.set(cacheKey, {
      expiresAt: Date.now() + 5 * 60 * 1000,
      data: payload,
    });
    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json(payload);
  });

  app.get('/api/weather-grid', async (req, res) => {
    const parseCoordinates = (raw: unknown, min: number, max: number): number[] | null => {
      if (typeof raw !== 'string') return null;
      const values = raw.split(',').map((part) => Number(part));
      if (
        values.length < 4 ||
        values.length > 49 ||
        values.some((value) => !Number.isFinite(value) || value < min || value > max)
      ) {
        return null;
      }
      return values;
    };

    const latitudes = parseCoordinates(req.query.latitudes, -90, 90);
    const longitudes = parseCoordinates(req.query.longitudes, -180, 180);
    if (!latitudes || !longitudes || latitudes.length !== longitudes.length) {
      res.status(400).json({ error: 'Matching lists of 4–49 valid latitudes and longitudes are required.' });
      return;
    }

    try {
      const url = new URL('https://api.open-meteo.com/v1/forecast');
      url.searchParams.set('latitude', latitudes.join(','));
      url.searchParams.set('longitude', longitudes.join(','));
      url.searchParams.set(
        'current',
        'temperature_2m,precipitation,wind_speed_10m,cloud_cover,surface_pressure'
      );
      url.searchParams.set('wind_speed_unit', 'ms');
      url.searchParams.set('timezone', 'GMT');
      const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`Open-Meteo returned ${response.status}`);

      const body = (await response.json()) as any | any[];
      const locations = Array.isArray(body) ? body : [body];
      const points = locations.flatMap((item: any) => {
        const current = item.current;
        if (!current) return [];
        return [{
          lat: Number(item.latitude),
          lon: Number(item.longitude),
          time: String(current.time ?? ''),
          temperatureC: Number(current.temperature_2m),
          precipitationMm: Number(current.precipitation),
          windSpeedMs: Number(current.wind_speed_10m),
          cloudCoverPct: Number(current.cloud_cover),
          pressureHpa: Number(current.surface_pressure),
        }];
      });

      if (points.length !== latitudes.length) throw new Error('Open-Meteo returned an incomplete weather grid.');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ points });
    } catch {
      res.status(503).json({ error: 'Current map weather values are temporarily unavailable.' });
    }
  });

  app.get('/api/geocode', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    if (q.length < 2) {
      res.json({ results: SEED_CITIES.slice(0, 6) });
      return;
    }

    const cacheKey = q.normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
    const cached = geocodeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json({ results: cached.data });
      return;
    }

    const apiKey = process.env.OPENWEATHER_API_KEY?.trim();
    let results: GeocodeResult[] = [];

    if (apiKey && apiKey !== 'MY_OPENWEATHER_API_KEY') {
      try {
        const url = new URL('https://api.openweathermap.org/geo/1.0/direct');
        url.searchParams.set('q', q);
        url.searchParams.set('limit', '6');
        url.searchParams.set('appid', apiKey);
        const r = await fetch(url, { signal: AbortSignal.timeout(4500) });
        if (r.ok) {
          const list = (await r.json()) as any[];
          results = list.map((item) => ({
            name: String(item.name),
            region: item.state ? String(item.state) : undefined,
            country: String(item.country),
            lat: Number(item.lat),
            lon: Number(item.lon),
          }));
        }
      } catch {
        // Fallback below
      }
    }

    if (results.length === 0) {
      try {
        const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
        url.searchParams.set('name', q);
        url.searchParams.set('count', '6');
        url.searchParams.set('language', 'en');
        url.searchParams.set('format', 'json');
        const r = await fetch(url, { signal: AbortSignal.timeout(4500) });
        if (r.ok) {
          const body = (await r.json()) as any;
          results = (body.results ?? []).map((item: any) => ({
            name: String(item.name),
            region: item.admin1 ? String(item.admin1) : undefined,
            country: String(item.country_code || item.country || 'INTL'),
            lat: Number(item.latitude),
            lon: Number(item.longitude),
          }));
        }
      } catch {
        // Fallback to seed index
      }
    }

    if (results.length === 0) {
      const lower = q.toLowerCase();
      results = SEED_CITIES.filter(
        (c) =>
          c.name.toLowerCase().includes(lower) ||
          (c.region && c.region.toLowerCase().includes(lower)) ||
          c.country.toLowerCase().includes(lower)
      ).slice(0, 6);
    }

    // Cache successful lookups longer, but keep empty results brief so a transient
    // provider failure never makes a place appear permanently unsearchable.
    if (results.length > 0) {
      geocodeCache.set(cacheKey, { expiresAt: Date.now() + 30 * 60 * 1000, data: results });
    } else {
      geocodeCache.delete(cacheKey);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ results });
  });

  app.get('/api/reverse-geocode', async (req, res) => {
    const lat = parseCoordinate(req.query.lat, -90, 90);
    const lon = parseCoordinate(req.query.lon, -180, 180);
    if (lat === null || lon === null) {
      res.status(400).json({ error: 'Valid lat and lon parameters are required.' });
      return;
    }
    const apiKey = process.env.OPENWEATHER_API_KEY?.trim();
    const result = await reverseGeocodeName(lat, lon, apiKey && apiKey !== 'MY_OPENWEATHER_API_KEY' ? apiKey : undefined);
    res.json({ ...result, lat, lon });
  });

  // Server-side proxy for OpenWeatherMap map overlay tiles (keeps API key strictly server-side)
  app.get('/api/tiles/:layer/:z/:x/:y', async (req, res) => {
    const { layer, z, x, y } = req.params;
    if (!ALLOWED_TILE_LAYERS.has(layer)) {
      res.status(400).json({ error: 'Unsupported weather tile layer.' });
      return;
    }
    const zn = Number.parseInt(z, 10);
    const xn = Number.parseInt(x, 10);
    const yn = Number.parseInt(y, 10);
    const maxTile = 2 ** Math.min(18, Math.max(0, zn)) - 1;
    if (
      !Number.isInteger(zn) || zn < 0 || zn > 18 ||
      !Number.isInteger(xn) || xn < 0 || xn > maxTile ||
      !Number.isInteger(yn) || yn < 0 || yn > maxTile
    ) {
      res.status(400).json({ error: 'Invalid tile coordinates.' });
      return;
    }

    const apiKey = process.env.OPENWEATHER_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_OPENWEATHER_API_KEY') {
      res.status(204).end();
      return;
    }

    try {
      const tileUrl = `https://tile.openweathermap.org/map/${layer}/${zn}/${xn}/${yn}.png?appid=${encodeURIComponent(apiKey)}`;
      const tileRes = await fetch(tileUrl, { signal: AbortSignal.timeout(5000) });
      if (!tileRes.ok) {
        res.status(204).end();
        return;
      }
      const buf = Buffer.from(await tileRes.arrayBuffer());
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.send(buf);
    } catch {
      res.status(204).end();
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Stratus Weather server running on http://localhost:${PORT}`);
  });
}

startServer();

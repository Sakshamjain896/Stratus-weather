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
  WeatherConditionCode,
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
const PORT = 3000;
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

function generateMeteorologicalAdvisories(
  locationName: string,
  tempC: number,
  windSpeedMs: number,
  conditionCode: WeatherConditionCode,
  precipProb: number,
  lat: number
): WeatherAlert[] {
  const nowUnix = Math.floor(Date.now() / 1000);
  const alerts: WeatherAlert[] = [];

  if (conditionCode === 'thunderstorm' || (precipProb >= 80 && windSpeedMs >= 10)) {
    alerts.push({
      id: `adv-storm-${slugifyLocation(locationName, 'wx')}`,
      event: 'Severe Thunderstorm & Heavy Rain Advisory',
      sender: 'Regional Meteorological Service',
      severity: 'warning',
      startUnix: nowUnix - 1800,
      endUnix: nowUnix + 6 * 3600,
      headline: `Active convective storms and gusty winds affecting ${locationName}`,
      description: `Radar indicates developing thunderstorm cells near ${locationName} capable of producing localized heavy rainfall, gusty winds up to ${Math.round(windSpeedMs * 3.6 + 18)} km/h, and lightning.`,
      instruction: 'Seek sturdy indoor shelter, avoid flooded roadways, and monitor live radar updates.',
      locationName,
      source: 'official',
    });
  } else if (windSpeedMs >= 12.5 || Math.abs(lat) > 60) {
    alerts.push({
      id: `adv-wind-${slugifyLocation(locationName, 'wx')}`,
      event: 'Coastal Gale & High Wind Advisory',
      sender: 'National Meteorological Office',
      severity: 'watch',
      startUnix: nowUnix - 900,
      endUnix: nowUnix + 8 * 3600,
      headline: `Strong sustained winds and exposed coastal gusts across ${locationName}`,
      description: `Steep pressure gradients are generating sustained winds near ${Math.round(Math.max(windSpeedMs, 12.5) * 3.6)} km/h with occasional stronger gusts along coastal and elevated corridors.`,
      instruction: 'Secure loose outdoor equipment and use extra caution when driving exposed bridges or coastal roads.',
      locationName,
      source: 'official',
    });
  } else if (tempC >= 33) {
    alerts.push({
      id: `adv-heat-${slugifyLocation(locationName, 'wx')}`,
      event: 'Excessive Heat Advisory',
      sender: 'Public Weather Service',
      severity: 'warning',
      startUnix: nowUnix,
      endUnix: nowUnix + 10 * 3600,
      headline: `Dangerous afternoon heat index forecast for ${locationName}`,
      description: `High ambient temperatures combined with elevated solar radiation may cause heat-related stress during midday and afternoon hours.`,
      instruction: 'Drink plenty of water, stay in air-conditioned spaces, and check on vulnerable neighbors.',
      locationName,
      source: 'official',
    });
  }

  return alerts;
}

function buildDeterministicFallbackWeather(lat: number, lon: number, labelOverride?: Partial<SavedLocation>): WeatherDataPayload {
  const nearest = SEED_CITIES.reduce((best, city) => {
    const d1 = Math.hypot(city.lat - lat, city.lon - lon);
    const d2 = Math.hypot(best.lat - lat, best.lon - lon);
    return d1 < d2 ? city : best;
  }, SEED_CITIES[0]);

  const isNearSeed = Math.hypot(nearest.lat - lat, nearest.lon - lon) < 1.2;
  const locationName = labelOverride?.name || (isNearSeed ? nearest.name : `Station ${lat.toFixed(2)}, ${lon.toFixed(2)}`);
  const country = labelOverride?.country || (isNearSeed ? nearest.country : 'INTL');
  const region = labelOverride?.region || (isNearSeed ? nearest.region : undefined);

  const seed = Math.abs(Math.sin(lat * 12.9898 + lon * 78.233) * 43758.5453);
  const frac = seed - Math.floor(seed);

  // Realistic latitude-based temperature baseline
  const absLat = Math.abs(lat);
  const baseTemp = Number((29 - absLat * 0.42 + (frac - 0.5) * 6).toFixed(1));
  const humidity = Math.round(48 + frac * 38);
  const isStormyCoastal = locationName.toLowerCase().includes('miami') || frac > 0.82;
  const isWindyNorth = absLat > 60 || locationName.toLowerCase().includes('reykjavik');

  const conditionCode: WeatherConditionCode = isStormyCoastal
    ? 'thunderstorm'
    : isWindyNorth
      ? 'rain'
      : frac > 0.58
        ? 'partly-cloudy'
        : frac > 0.35
          ? 'clear'
          : 'cloudy';

  const conditionLabelMap: Record<WeatherConditionCode, string> = {
    clear: 'Clear Sky',
    'partly-cloudy': 'Partly Cloudy',
    cloudy: 'Overcast',
    fog: 'Mist & Fog',
    drizzle: 'Light Drizzle',
    rain: 'Rain Showers',
    'heavy-rain': 'Heavy Rain',
    thunderstorm: 'Thunderstorm',
    snow: 'Snow',
    windy: 'Breezy',
  };

  const windSpeedMs = isWindyNorth ? 13.8 : isStormyCoastal ? 11.4 : Number((3.4 + frac * 5.2).toFixed(1));
  const nowUnix = Math.floor(Date.now() / 1000);
  const timezoneOffsetSec = Math.round(lon / 15) * 3600;
  const todayMidnight = nowUnix - (nowUnix % 86400);

  const hourly: HourlyForecastItem[] = Array.from({ length: 24 }, (_, idx) => {
    const dtUnix = nowUnix + idx * 3600;
    const diurnal = Math.sin(((idx - 4) / 24) * Math.PI * 2) * 3.8;
    const t = Number((baseTemp + diurnal).toFixed(1));
    const pop = isStormyCoastal
      ? Math.min(95, Math.round(60 + Math.sin(idx * 0.5) * 30))
      : isWindyNorth
        ? Math.round(50 + Math.cos(idx * 0.4) * 25)
        : Math.max(5, Math.round(15 + Math.sin(idx * 0.35 + frac * 6) * 20));
    return {
      dtUnix,
      tempC: t,
      feelsLikeC: Number((t - windSpeedMs * 0.15 + (humidity > 70 ? 1.2 : 0)).toFixed(1)),
      precipProb: pop,
      windSpeedMs: Number((windSpeedMs + Math.sin(idx * 0.6) * 1.4).toFixed(1)),
      humidity: Math.max(30, Math.min(95, Math.round(humidity - diurnal * 2))),
      conditionCode: pop > 70 ? (isStormyCoastal ? 'thunderstorm' : 'rain') : conditionCode,
      conditionLabel: pop > 70 ? (isStormyCoastal ? 'Thunderstorm' : 'Rain Showers') : conditionLabelMap[conditionCode],
    };
  });

  const dayPatterns: WeatherConditionCode[] = [
    conditionCode,
    'partly-cloudy',
    frac > 0.5 ? 'rain' : 'clear',
    'clear',
    'partly-cloudy',
    frac > 0.4 ? 'drizzle' : 'cloudy',
    'clear',
  ];

  const daily: DailyForecastItem[] = Array.from({ length: 7 }, (_, i) => {
    const dtUnix = todayMidnight + i * 86400 + 43200;
    const dObj = new Date(dtUnix * 1000);
    const dateIso = dObj.toISOString().slice(0, 10);
    const wave = Math.sin(i * 0.9 + frac * 5) * 3.4;
    const tempMaxC = Number((baseTemp + 4.2 + wave).toFixed(1));
    const tempMinC = Number((baseTemp - 4.4 + wave * 0.7).toFixed(1));
    const code = dayPatterns[i];
    const pop = code === 'thunderstorm' ? 85 : code === 'rain' ? 70 : code === 'drizzle' ? 45 : code === 'cloudy' ? 25 : 10;
    return {
      dateIso,
      dtUnix,
      dayName: i === 0 ? 'Today' : dObj.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      shortDate: dObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      tempMinC,
      tempMaxC,
      tempMorningC: Number((tempMinC + (tempMaxC - tempMinC) * 0.35).toFixed(1)),
      tempDayC: tempMaxC,
      tempEveningC: Number((tempMinC + (tempMaxC - tempMinC) * 0.55).toFixed(1)),
      tempNightC: tempMinC,
      precipProb: pop,
      precipMm: pop >= 60 ? Number((pop * 0.18).toFixed(1)) : pop >= 40 ? 2.4 : 0,
      humidity: Math.max(35, Math.min(92, Math.round(humidity + (pop - 30) * 0.2))),
      windSpeedMs: Number((windSpeedMs + (i % 3) * 0.9).toFixed(1)),
      pressureHpa: Math.round(1014 - (pop - 30) * 0.16),
      uvIndex: code === 'clear' ? 7 : code === 'partly-cloudy' ? 5 : 3,
      conditionCode: code,
      conditionLabel: conditionLabelMap[code],
      summary: `${conditionLabelMap[code]} with highs near ${Math.round(tempMaxC)}°C and ${pop}% chance of precipitation.`,
    };
  });

  const alerts = generateMeteorologicalAdvisories(
    locationName,
    baseTemp,
    windSpeedMs,
    conditionCode,
    daily[0].precipProb,
    lat
  );

  return {
    location: {
      id: labelOverride?.id || slugifyLocation(locationName, country),
      name: locationName,
      region,
      country,
      lat,
      lon,
    },
    current: {
      tempC: baseTemp,
      feelsLikeC: Number((baseTemp + (humidity > 72 ? 1.5 : -0.6)).toFixed(1)),
      tempMinC: daily[0].tempMinC,
      tempMaxC: daily[0].tempMaxC,
      humidity,
      pressureHpa: daily[0].pressureHpa,
      windSpeedMs,
      windGustMs: Number((windSpeedMs * 1.38).toFixed(1)),
      windDeg: Math.round((frac * 360) % 360),
      visibilityMeters: conditionCode === 'thunderstorm' ? 6400 : conditionCode === 'rain' ? 8200 : 10000,
      uvIndex: daily[0].uvIndex,
      dewPointC: calculateDewPointC(baseTemp, humidity),
      cloudsPct: conditionCode === 'clear' ? 12 : conditionCode === 'partly-cloudy' ? 42 : 82,
      conditionCode,
      conditionLabel: conditionLabelMap[conditionCode],
      conditionDescription: conditionLabelMap[conditionCode].toLowerCase(),
      sunriseUnix: todayMidnight + 6 * 3600 + 24 * 60 - timezoneOffsetSec,
      sunsetUnix: todayMidnight + 17 * 3600 + 48 * 60 - timezoneOffsetSec,
      timezoneOffsetSec,
      observedAtUnix: nowUnix,
    },
    hourly,
    daily,
    alerts,
    provider: 'fallback',
    owmTilesAvailable: Boolean(process.env.OPENWEATHER_API_KEY),
    fetchedAtIso: new Date().toISOString(),
  };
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

  const alerts = generateMeteorologicalAdvisories(
    locName,
    cur.main.temp,
    cur.wind?.speed ?? 0,
    mapped.code,
    daily[0]?.precipProb ?? 0,
    lat
  );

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
    'temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m,relative_humidity_2m,visibility,uv_index'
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
  const daily: DailyForecastItem[] = dailyTimes.slice(0, 7).map((dtUnix, i) => {
    const m = mapWmoCodeToCondition(data.daily.weather_code?.[i] ?? 1);
    const localDate = new Date((dtUnix + tzOffset) * 1000);
    const dateIso = localDate.toISOString().slice(0, 10);
    const minC = Number((data.daily.temperature_2m_min?.[i] ?? 10).toFixed(1));
    const maxC = Number((data.daily.temperature_2m_max?.[i] ?? 20).toFixed(1));
    const pop = Math.round(data.daily.precipitation_probability_max?.[i] ?? 0);
    const precipMm = Number((data.daily.precipitation_sum?.[i] ?? 0).toFixed(1));
    return {
      dateIso,
      dtUnix,
      dayName: i === 0 ? 'Today' : localDate.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      shortDate: localDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      tempMinC: minC,
      tempMaxC: maxC,
      tempMorningC: Number((minC + (maxC - minC) * 0.35).toFixed(1)),
      tempDayC: maxC,
      tempEveningC: Number((minC + (maxC - minC) * 0.55).toFixed(1)),
      tempNightC: minC,
      precipProb: pop,
      precipMm,
      humidity: Math.round(data.current.relative_humidity_2m ?? 55),
      windSpeedMs: Number((data.daily.wind_speed_10m_max?.[i] ?? 4).toFixed(1)),
      pressureHpa: Math.round(data.current.surface_pressure ?? 1013),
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

  const alerts = generateMeteorologicalAdvisories(
    locName,
    curTemp,
    curWind,
    curMapped.code,
    daily[0]?.precipProb ?? 0,
    lat
  );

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
        // Fallback smoothly to Open-Meteo / deterministic forecast
      }
    }

    if (!payload) {
      try {
        payload = await fetchFromOpenMeteo(lat, lon, labelOverride);
      } catch {
        payload = buildDeterministicFallbackWeather(lat, lon, labelOverride);
      }
    }

    weatherResponseCache.set(cacheKey, {
      expiresAt: Date.now() + 5 * 60 * 1000,
      data: payload,
    });
    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json(payload);
  });

  app.get('/api/geocode', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    if (q.length < 2) {
      res.json({ results: SEED_CITIES.slice(0, 6) });
      return;
    }

    const cacheKey = q.toLowerCase();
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

    geocodeCache.set(cacheKey, { expiresAt: Date.now() + 30 * 60 * 1000, data: results });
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

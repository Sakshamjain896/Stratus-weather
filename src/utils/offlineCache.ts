import type {
  AccessibilityPreferences,
  AlertPreferences,
  SavedLocation,
  TempUnit,
  ThemeMode,
  WeatherDataPayload,
} from '../types/weather';

const WEATHER_CACHE_KEY = 'stratus_weather_cache_v1';
const SAVED_LOCATIONS_KEY = 'stratus_saved_locations_v1';
const UNIT_KEY = 'stratus_unit_v1';
const THEME_KEY = 'stratus_theme_v1';
const ALERT_PREFS_KEY = 'stratus_alert_prefs_v1';
const A11Y_PREFS_KEY = 'stratus_a11y_prefs_v1';

export const DEFAULT_LOCATIONS: SavedLocation[] = [
  { id: 'san-francisco-us', name: 'San Francisco', region: 'California', country: 'US', lat: 37.7749, lon: -122.4194 },
  { id: 'london-gb', name: 'London', region: 'England', country: 'GB', lat: 51.5074, lon: -0.1278 },
  { id: 'tokyo-jp', name: 'Tokyo', region: 'Tokyo', country: 'JP', lat: 35.6762, lon: 139.6503 },
  { id: 'miami-us', name: 'Miami', region: 'Florida', country: 'US', lat: 25.7617, lon: -80.1918 },
  { id: 'reykjavik-is', name: 'Reykjavik', region: 'Capital Region', country: 'IS', lat: 64.1466, lon: -21.9426 },
];

export const DEFAULT_ALERT_PREFERENCES: AlertPreferences = {
  pushEnabled: false,
  notifyOfficialSevere: true,
  highWindThresholdKmh: 45,
  extremeHighTempC: 35,
  extremeLowTempC: 0,
  heavyRainThresholdPct: 75,
};

export const DEFAULT_A11Y_PREFERENCES: AccessibilityPreferences = {
  highContrast: false,
  textScale: 'standard',
  reducedMotion: false,
  showDataTableDefault: false,
};

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getSafeStorage(adapter?: StorageAdapter): StorageAdapter | null {
  if (adapter) return adapter;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function buildLocationCacheKey(lat: number, lon: number): string {
  return `${lat.toFixed(2)},${lon.toFixed(2)}`;
}

export function readWeatherCacheMap(adapter?: StorageAdapter): Record<string, WeatherDataPayload> {
  const store = getSafeStorage(adapter);
  if (!store) return {};
  try {
    const raw = store.getItem(WEATHER_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, WeatherDataPayload>;
  } catch {
    return {};
  }
}

export function saveWeatherToCache(payload: WeatherDataPayload, adapter?: StorageAdapter): void {
  const store = getSafeStorage(adapter);
  if (!store) return;
  try {
    const existing = readWeatherCacheMap(store);
    const key = buildLocationCacheKey(payload.location.lat, payload.location.lon);
    existing[key] = { ...payload, isFromCache: false };
    // Keep at most 20 most recently cached cities
    const entries = Object.entries(existing)
      .sort(([, a], [, b]) => new Date(b.fetchedAtIso).getTime() - new Date(a.fetchedAtIso).getTime())
      .slice(0, 20);
    store.setItem(WEATHER_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function getCachedWeather(lat: number, lon: number, adapter?: StorageAdapter): WeatherDataPayload | null {
  const map = readWeatherCacheMap(adapter);
  const key = buildLocationCacheKey(lat, lon);
  const hit = map[key];
  if (!hit) return null;
  return { ...hit, isFromCache: true };
}

export function listCachedWeatherEntries(adapter?: StorageAdapter): WeatherDataPayload[] {
  const map = readWeatherCacheMap(adapter);
  return Object.values(map).sort(
    (a, b) => new Date(b.fetchedAtIso).getTime() - new Date(a.fetchedAtIso).getTime()
  );
}

export function clearWeatherCache(adapter?: StorageAdapter): void {
  const store = getSafeStorage(adapter);
  if (!store) return;
  store.removeItem(WEATHER_CACHE_KEY);
}

export function loadSavedLocations(adapter?: StorageAdapter): SavedLocation[] {
  const store = getSafeStorage(adapter);
  if (!store) return DEFAULT_LOCATIONS;
  try {
    const raw = store.getItem(SAVED_LOCATIONS_KEY);
    if (!raw) return DEFAULT_LOCATIONS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as SavedLocation[];
    }
    return DEFAULT_LOCATIONS;
  } catch {
    return DEFAULT_LOCATIONS;
  }
}

export function persistSavedLocations(locations: SavedLocation[], adapter?: StorageAdapter): void {
  const store = getSafeStorage(adapter);
  if (!store) return;
  try {
    store.setItem(SAVED_LOCATIONS_KEY, JSON.stringify(locations));
  } catch {
    // Ignore quota errors
  }
}

export function loadTempUnit(adapter?: StorageAdapter): TempUnit {
  const store = getSafeStorage(adapter);
  if (!store) return 'C';
  const val = store.getItem(UNIT_KEY);
  return val === 'F' ? 'F' : 'C';
}

export function persistTempUnit(unit: TempUnit, adapter?: StorageAdapter): void {
  const store = getSafeStorage(adapter);
  if (!store) return;
  store.setItem(UNIT_KEY, unit);
}

export function loadThemeMode(adapter?: StorageAdapter): ThemeMode {
  const store = getSafeStorage(adapter);
  if (!store) return 'light';
  const val = store.getItem(THEME_KEY);
  if (val === 'dark' || val === 'light' || val === 'system') return val;
  return 'light';
}

export function persistThemeMode(mode: ThemeMode, adapter?: StorageAdapter): void {
  const store = getSafeStorage(adapter);
  if (!store) return;
  store.setItem(THEME_KEY, mode);
}

export function loadAlertPreferences(adapter?: StorageAdapter): AlertPreferences {
  const store = getSafeStorage(adapter);
  if (!store) return DEFAULT_ALERT_PREFERENCES;
  try {
    const raw = store.getItem(ALERT_PREFS_KEY);
    if (!raw) return DEFAULT_ALERT_PREFERENCES;
    return { ...DEFAULT_ALERT_PREFERENCES, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_ALERT_PREFERENCES;
  }
}

export function persistAlertPreferences(prefs: AlertPreferences, adapter?: StorageAdapter): void {
  const store = getSafeStorage(adapter);
  if (!store) return;
  store.setItem(ALERT_PREFS_KEY, JSON.stringify(prefs));
}

export function loadAccessibilityPreferences(adapter?: StorageAdapter): AccessibilityPreferences {
  const store = getSafeStorage(adapter);
  if (!store) return DEFAULT_A11Y_PREFERENCES;
  try {
    const raw = store.getItem(A11Y_PREFS_KEY);
    if (!raw) return DEFAULT_A11Y_PREFERENCES;
    return { ...DEFAULT_A11Y_PREFERENCES, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_A11Y_PREFERENCES;
  }
}

export function persistAccessibilityPreferences(prefs: AccessibilityPreferences, adapter?: StorageAdapter): void {
  const store = getSafeStorage(adapter);
  if (!store) return;
  store.setItem(A11Y_PREFS_KEY, JSON.stringify(prefs));
}

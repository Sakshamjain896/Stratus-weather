import type { AlertPreferences, SavedLocation, TempUnit, ThemeMode } from '../types/weather';

const ACTIVE_LOCATION_KEY = 'stratus_active_location_v1';
const LEGACY_LOCATIONS_KEY = 'stratus_saved_locations_v1';
const UNIT_KEY = 'stratus_unit_v1';
const THEME_KEY = 'stratus_theme_v1';
const ALERT_PREFS_KEY = 'stratus_alert_prefs_v1';

const DEFAULT_LOCATION: SavedLocation = {
  id: 'new-delhi-in', name: 'New Delhi', region: 'Delhi', country: 'IN', lat: 28.6139, lon: 77.209,
};

function normalizeActiveLocation(location: SavedLocation): SavedLocation {
  return location.id.startsWith('map-') ? { ...location, isMapPoint: true } : location;
}

export const DEFAULT_ALERT_PREFERENCES: AlertPreferences = {
  pushEnabled: false,
  notifyOfficialSevere: true,
  highWindThresholdKmh: 45,
  extremeHighTempC: 35,
  extremeLowTempC: 0,
  heavyRainThresholdPct: 75,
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

export function loadActiveLocation(adapter?: StorageAdapter): SavedLocation {
  const store = getSafeStorage(adapter);
  if (!store) return DEFAULT_LOCATION;
  try {
    const saved = store.getItem(ACTIVE_LOCATION_KEY);
    if (saved) return normalizeActiveLocation(JSON.parse(saved) as SavedLocation);
    const legacy = store.getItem(LEGACY_LOCATIONS_KEY);
    if (legacy) {
      const previousLocations = JSON.parse(legacy);
      if (Array.isArray(previousLocations) && previousLocations.length > 0) {
        const location = normalizeActiveLocation(previousLocations[0] as SavedLocation);
        return location.isCurrentGps && /^Location \(-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?\)$/.test(location.name)
          ? { ...location, name: 'Current Location' }
          : location;
      }
    }
    return DEFAULT_LOCATION;
  } catch {
    return DEFAULT_LOCATION;
  }
}

export function persistActiveLocation(location: SavedLocation, adapter?: StorageAdapter): void {
  const store = getSafeStorage(adapter);
  if (!store) return;
  try {
    store.setItem(ACTIVE_LOCATION_KEY, JSON.stringify(location));
    store.removeItem(LEGACY_LOCATIONS_KEY);
  } catch {
    // Ignore storage errors.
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


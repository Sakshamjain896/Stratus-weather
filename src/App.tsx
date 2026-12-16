import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BellRing, ShieldAlert, X } from 'lucide-react';
import type {
  AlertPreferences,
  GeocodeResult,
  SavedLocation,
  TempUnit,
  ThemeMode,
  WeatherAlert,
  WeatherDataPayload,
} from './types/weather';
import { evaluateAlertRules } from './utils/weatherMath';
import {
  loadAlertPreferences,
  loadActiveLocation,
  loadTempUnit,
  loadThemeMode,
  persistAlertPreferences,
  persistActiveLocation,
  persistTempUnit,
  persistThemeMode,
} from './utils/localPreferences';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useNotifications } from './hooks/useNotifications';
import { Header } from './components/Header';
import { WorkspaceToolbar } from './components/WorkspaceToolbar';
import { CurrentWeatherHero } from './components/CurrentWeatherHero';
import { SevenDayTrendChart } from './components/SevenDayTrendChart';
import { InteractiveWeatherMap } from './components/InteractiveWeatherMap';
import { SevereAlertsHub } from './components/SevereAlertsHub';

interface CurrentPlaceResult {
  name: string;
  region?: string;
  country: string;
}

async function resolveCurrentPlaceName(
  lat: number,
  lon: number,
  fallback: CurrentPlaceResult
): Promise<CurrentPlaceResult> {
  const isCoordinateFallback = /^Location \(-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?\)$/.test(fallback.name);
  const needsLookup =
    isCoordinateFallback ||
    fallback.name === 'Current Location' ||
    fallback.country === 'INTL' ||
    fallback.country === 'LOCAL';
  if (!needsLookup) return fallback;

  try {
    // This free endpoint is intended for browser geolocation and returns a city,
    // locality, region, and country when the weather provider has no place name.
    const url = new URL('https://api.bigdatacloud.net/data/reverse-geocode-client');
    url.searchParams.set('latitude', String(lat));
    url.searchParams.set('longitude', String(lon));
    url.searchParams.set('localityLanguage', 'en');
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) return fallback;
    const place = (await response.json()) as {
      locality?: string;
      city?: string;
      principalSubdivision?: string;
      countryCode?: string;
    };
    const name = place.locality?.trim() || place.city?.trim();
    return name
      ? {
          name,
          region: place.principalSubdivision?.trim() || undefined,
          country: place.countryCode?.trim() || fallback.country,
        }
      : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const isOnline = useOnlineStatus();
  const {
    permission,
    history: notificationHistory,
    latestToast,
    requestPermission,
    dispatchAlertNotification,
    dismissToast,
  } = useNotifications();

  const [activeLocation, setActiveLocation] = useState<SavedLocation>(() => loadActiveLocation());
  const [unit, setUnit] = useState<TempUnit>(() => loadTempUnit());
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => loadThemeMode());
  const [alertPrefs, setAlertPrefs] = useState<AlertPreferences>(() => loadAlertPreferences());
  const [weather, setWeather] = useState<WeatherDataPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(!weather);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [locating, setLocating] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');

  const resolvedDark = useMemo(() => {
    if (themeMode === 'dark') return true;
    if (themeMode === 'light') return false;
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }, [themeMode]);

  // Apply the selected color theme on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedDark);
  }, [resolvedDark]);

  // Clear an old bell-link fragment so the dashboard opens at the top after refresh.
  useEffect(() => {
    if (window.location.hash === '#alerts') {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, []);

  // Keep only the last selected place so the app remembers its starting point,
  // without maintaining a monitored locations list.
  useEffect(() => {
    persistActiveLocation(activeLocation);
  }, [activeLocation]);

  const announce = useCallback((msg: string) => {
    setLiveAnnouncement('');
    window.requestAnimationFrame(() => setLiveAnnouncement(msg));
  }, []);

  const fetchWeatherForLocation = useCallback(
    async (loc: SavedLocation, options?: { forceRefresh?: boolean }) => {
      setErrorMessage(null);
      if (weather) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      const params = new URLSearchParams({
        lat: loc.lat.toString(),
        lon: loc.lon.toString(),
        name: loc.name,
        country: loc.country,
      });
      if (loc.region) params.set('region', loc.region);
      if (options?.forceRefresh) params.set('refresh', '1');

      try {
        const res = await fetch(`/api/weather?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as WeatherDataPayload;
        const normalized: WeatherDataPayload = {
          ...data,
          location: {
            ...data.location,
            name:
              loc.isCurrentGps && /^Location \(-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?\)$/.test(loc.name)
                ? 'Current Location'
                : data.location.name,
            id: loc.id || data.location.id,
            isCurrentGps: loc.isCurrentGps,
            isMapPoint: loc.isMapPoint,
          },
        };
        setWeather(normalized);
        setLoading(false);
        setRefreshing(false);
        return normalized;
      } catch {
        setErrorMessage(`Unable to load live weather for ${loc.name}. Check your connection and try again.`);
        setLoading(false);
        setRefreshing(false);
        return null;
      }
    },
    [weather]
  );

  // Load weather whenever active location changes
  useEffect(() => {
    void fetchWeatherForLocation(activeLocation);
  }, [activeLocation.id, activeLocation.lat, activeLocation.lon]);

  // Periodic real-time auto-refresh every 5 minutes when online
  useEffect(() => {
    if (!isOnline) return;
    const interval = window.setInterval(() => {
      void fetchWeatherForLocation(activeLocation, { forceRefresh: true });
    }, 5 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [activeLocation, isOnline, fetchWeatherForLocation]);

  // Show official severe weather advisories supplied by the weather provider.
  const activeAlerts = useMemo<WeatherAlert[]>(() => {
    if (!weather) return [];
    return evaluateAlertRules(weather, alertPrefs);
  }, [weather, alertPrefs]);

  // Notify for every newly active official alert.
  useEffect(() => {
    if (!weather || weather.location.isMapPoint || !alertPrefs.pushEnabled || activeAlerts.length === 0) return;
    activeAlerts.forEach((alert) => {
      void dispatchAlertNotification(alert, { allowBrowserPush: permission === 'granted' });
    });
  }, [activeAlerts, weather?.location.id, weather?.location.isMapPoint, alertPrefs.pushEnabled, permission, dispatchAlertNotification]);

  const handleUnitChange = (next: TempUnit) => {
    setUnit(next);
    persistTempUnit(next);
    announce(`Temperature unit switched to degrees ${next === 'C' ? 'Celsius' : 'Fahrenheit'}.`);
  };

  const handleToggleTheme = () => {
    const next: ThemeMode = resolvedDark ? 'light' : 'dark';
    setThemeMode(next);
    persistThemeMode(next);
    announce(`Switched to ${next} mode.`);
  };

  const handleUpdateAlertPrefs = (next: AlertPreferences) => {
    setAlertPrefs(next);
    persistAlertPreferences(next);
  };

  const handleSelectSearchResult = (res: GeocodeResult) => {
    const id = `${res.name}-${res.country}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const newLoc: SavedLocation = {
      id,
      name: res.name,
      region: res.region,
      country: res.country,
      lat: res.lat,
      lon: res.lon,
    };
    setActiveLocation(newLoc);
    announce(`Selected ${res.name}, ${res.country}.`);
  };

  const handleMapSelectCoords = async (lat: number, lon: number) => {
    try {
      const res = await fetch(`/api/reverse-geocode?lat=${lat}&lon=${lon}`);
      const geo = res.ok
        ? ((await res.json()) as { name: string; region?: string; country: string })
        : { name: `Map Point (${lat.toFixed(2)}, ${lon.toFixed(2)})`, country: 'INTL' };
      const id = `map-${lat.toFixed(2)}-${lon.toFixed(2)}`;
      const loc: SavedLocation = {
        id,
        name: geo.name,
        region: geo.region,
        country: geo.country,
        lat,
        lon,
        isMapPoint: true,
      };
      setActiveLocation(loc);
      announce(`Inspecting weather at ${loc.name}.`);
    } catch {
      const loc = {
        id: `map-${lat.toFixed(2)}-${lon.toFixed(2)}`,
        name: `Coords ${lat.toFixed(2)}, ${lon.toFixed(2)}`,
        country: 'INTL',
        lat,
        lon,
        isMapPoint: true,
      };
      setActiveLocation(loc);
    }
  };

  const handleLocateMe = () => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setErrorMessage('Geolocation is not supported in this browser. Use the city search bar instead.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lon = Number(pos.coords.longitude.toFixed(4));
        try {
          const res = await fetch(`/api/reverse-geocode?lat=${lat}&lon=${lon}`);
          const initialGeo = res.ok
            ? ((await res.json()) as { name: string; region?: string; country: string })
            : { name: 'Current Location', country: 'LOCAL' };
          const geo = await resolveCurrentPlaceName(lat, lon, initialGeo);
          // Reverse geocoders may only return their raw coordinate fallback.
          // Keep those coordinates in the details, but use a readable label in the UI.
          const locationName = /^Location \(-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?\)$/.test(geo.name)
            ? 'Current Location'
            : geo.name;
          const gpsLoc: SavedLocation = {
            id: 'current-gps-location',
            name: locationName,
            region: geo.region,
            country: geo.country,
            lat,
            lon,
            isCurrentGps: true,
          };
          setActiveLocation(gpsLoc);
          announce(`Updated forecast to your current location: ${gpsLoc.name}.`);
        } finally {
          setLocating(false);
        }
      },
      () => {
        setLocating(false);
        setErrorMessage(
          'Location permission was denied or unavailable. Search for any city or click a point on the map.'
        );
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  };

  const handleRequestNotificationPermission = async () => {
    const result = await requestPermission();
    if (result === 'granted') {
      handleUpdateAlertPrefs({ ...alertPrefs, pushEnabled: true });
      announce('Push notifications enabled for severe weather alerts.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
      {/* Screen-reader polite live announcements */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Top Navigation Bar (Strict 3-Zone Contract) */}
      <Header
        onLocateMe={handleLocateMe}
        locating={locating}
        activeAlertCount={activeAlerts.length}
      />

      {/* Workspace controls: search, temperature units, and theme */}
      <WorkspaceToolbar
        unit={unit}
        onUnitChange={handleUnitChange}
        resolvedDark={resolvedDark}
        onToggleTheme={handleToggleTheme}
        onSelectSearchResult={handleSelectSearchResult}
      />

      {/* Main Content Container */}
      <main id="main-content" className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Error Notice */}
        {errorMessage && (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-xl border border-rose-300 bg-rose-50 px-5 py-4 text-sm text-rose-900 sm:flex-row sm:items-center sm:justify-between dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void fetchWeatherForLocation(activeLocation, { forceRefresh: true })}
                className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-800"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                aria-label="Dismiss error message"
                className="rounded-lg p-1.5 hover:bg-rose-200/60 dark:hover:bg-rose-900/60"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Prominent Severe Weather Alert Banner when advisories are active */}
        {activeAlerts.length > 0 && (
          <div
            role="alert"
            data-testid="severe-alert-banner"
            className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-amber-800 dark:bg-amber-950/40"
          >
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-5 w-5 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {activeAlerts[0].event}
                  {activeAlerts.length > 1 ? ` (+${activeAlerts.length - 1} more)` : ''}
                </p>
                <p className="mt-0.5 text-xs text-slate-700 dark:text-slate-300">
                  Official alert ·{' '}
                  {activeAlerts[0].headline}
                </p>
              </div>
            </div>
            <a
              href="#alerts"
              className="inline-flex min-h-[36px] items-center justify-center rounded-lg border border-amber-400 bg-white px-3.5 py-1.5 text-xs font-medium text-amber-950 transition-colors hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-950 whitespace-nowrap shrink-0"
            >
              Inspect Alerts &amp; Push Settings
            </a>
          </div>
        )}

        {/* Keep forecast and map visible if the live feed is temporarily unavailable. */}
        {loading && !weather ? (
          <div aria-busy="true" aria-label="Loading weather forecast" className="grid grid-cols-1 gap-6">
            <div className="h-52 rounded-2xl border border-slate-200 bg-white p-6 animate-pulse dark:border-slate-800 dark:bg-slate-900" />
          </div>
        ) : weather ? (
          <CurrentWeatherHero
            weather={weather}
            unit={unit}
            refreshing={refreshing}
            onRefresh={() => void fetchWeatherForLocation(activeLocation, { forceRefresh: true })}
            isOnline={isOnline}
          />
        ) : (
          <section data-surface="panel" className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-white">Weather for {activeLocation.name}</h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Current conditions are unavailable right now. The forecast and map remain below.</p>
            <button type="button" onClick={() => void fetchWeatherForLocation(activeLocation, { forceRefresh: true })} className="mt-4 min-h-[40px] rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">Retry weather</button>
          </section>
        )}

        <SevenDayTrendChart
          daily={weather?.daily ?? []}
          unit={unit}
          locationName={weather?.location.name ?? activeLocation.name}
          loading={loading && !weather}
          onRetry={() => void fetchWeatherForLocation(activeLocation, { forceRefresh: true })}
        />

        <InteractiveWeatherMap
          weather={weather}
          location={weather?.location ?? activeLocation}
          unit={unit}
          resolvedDark={resolvedDark}
          onMapSelectCoords={handleMapSelectCoords}
        />

        {weather && (
          <SevereAlertsHub
            alerts={activeAlerts}
            locationName={weather.location.name}
            timezoneOffsetSec={weather.current.timezoneOffsetSec}
            prefs={alertPrefs}
            weatherProvider={weather.provider}
            onUpdatePrefs={handleUpdateAlertPrefs}
            permission={permission}
            onRequestPermission={handleRequestNotificationPermission}
            notificationHistory={notificationHistory}
          />
        )}
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="mt-10 border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8 dark:text-slate-400">
          <p>
            Stratus Weather · Live local forecasts, hourly and weekly outlooks, interactive radar, and weather alerts.
          </p>
          <div className="flex items-center gap-4">
            <a href="#alerts" className="hover:text-slate-900 hover:underline dark:hover:text-white">
              Weather Alerts
            </a>
          </div>
        </div>
      </footer>

      {/* Live Alert Toast */}
      {latestToast && (
        <div
          role="alert"
          aria-live="assertive"
          data-testid="alert-toast"
          className="fixed bottom-4 inset-x-4 z-50 rounded-xl border border-slate-300 bg-white p-4 shadow-xl sm:left-auto sm:right-4 sm:w-full sm:max-w-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex items-start gap-3">
            <BellRing className="mt-0.5 h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">{latestToast.title}</p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{latestToast.body}</p>
              <p className="mt-1.5 font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                Delivered via {latestToast.deliveredVia === 'browser-push' ? 'Browser Push' : 'In-App Alert'}
              </p>
            </div>
            <button
              type="button"
              onClick={dismissToast}
              aria-label="Dismiss weather alert notification"
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

    </div>
  );
}

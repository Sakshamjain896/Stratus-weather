import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BellRing, ShieldAlert, WifiOff, X } from 'lucide-react';
import type {
  AccessibilityPreferences,
  AlertPreferences,
  GeocodeResult,
  SavedLocation,
  TempUnit,
  ThemeMode,
  WeatherAlert,
  WeatherDataPayload,
} from './types/weather';
import { evaluateAlertRules, formatCacheAge } from './utils/weatherMath';
import {
  clearWeatherCache,
  getCachedWeather,
  listCachedWeatherEntries,
  loadAccessibilityPreferences,
  loadAlertPreferences,
  loadSavedLocations,
  loadTempUnit,
  loadThemeMode,
  persistAccessibilityPreferences,
  persistAlertPreferences,
  persistSavedLocations,
  persistTempUnit,
  persistThemeMode,
  readWeatherCacheMap,
  saveWeatherToCache,
} from './utils/offlineCache';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { useNotifications } from './hooks/useNotifications';
import { Header } from './components/Header';
import { WorkspaceToolbar } from './components/WorkspaceToolbar';
import { CurrentWeatherHero } from './components/CurrentWeatherHero';
import { SavedLocationsPanel } from './components/SavedLocationsPanel';
import { SevenDayTrendChart } from './components/SevenDayTrendChart';
import { InteractiveWeatherMap } from './components/InteractiveWeatherMap';
import { SevereAlertsHub } from './components/SevereAlertsHub';
import { AccessibilityOfflineDrawer } from './components/AccessibilityOfflineDrawer';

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

  const [savedLocations, setSavedLocations] = useState<SavedLocation[]>(() => loadSavedLocations());
  const [activeLocation, setActiveLocation] = useState<SavedLocation>(() => loadSavedLocations()[0]);
  const [unit, setUnit] = useState<TempUnit>(() => loadTempUnit());
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => loadThemeMode());
  const [alertPrefs, setAlertPrefs] = useState<AlertPreferences>(() => loadAlertPreferences());
  const [a11yPrefs, setA11yPrefs] = useState<AccessibilityPreferences>(() => loadAccessibilityPreferences());

  const [weather, setWeather] = useState<WeatherDataPayload | null>(() =>
    getCachedWeather(loadSavedLocations()[0].lat, loadSavedLocations()[0].lon)
  );
  const [cachedByKey, setCachedByKey] = useState<Record<string, WeatherDataPayload>>(() =>
    readWeatherCacheMap()
  );
  const [loading, setLoading] = useState<boolean>(!weather);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [locating, setLocating] = useState<boolean>(false);
  const [precaching, setPrecaching] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [a11yDrawerOpen, setA11yDrawerOpen] = useState<boolean>(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');

  const resolvedDark = useMemo(() => {
    if (themeMode === 'dark') return true;
    if (themeMode === 'light') return false;
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }, [themeMode]);

  // Apply Dark Mode & Accessibility classes on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedDark);
    root.classList.toggle('high-contrast', a11yPrefs.highContrast);
    root.classList.toggle('reduce-motion', a11yPrefs.reducedMotion);
    const scaleValue =
      a11yPrefs.textScale === 'xlarge' ? '1.25' : a11yPrefs.textScale === 'large' ? '1.12' : '1';
    root.style.setProperty('--text-scale', scaleValue);
  }, [resolvedDark, a11yPrefs]);

  const announce = useCallback((msg: string) => {
    setLiveAnnouncement('');
    window.requestAnimationFrame(() => setLiveAnnouncement(msg));
  }, []);

  const fetchWeatherForLocation = useCallback(
    async (loc: SavedLocation, options?: { forceRefresh?: boolean; silent?: boolean }) => {
      if (!options?.silent) {
        setErrorMessage(null);
        if (weather) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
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
            id: loc.id || data.location.id,
            isCurrentGps: loc.isCurrentGps,
          },
          isFromCache: false,
        };
        saveWeatherToCache(normalized);
        setCachedByKey(readWeatherCacheMap());
        if (!options?.silent) {
          setWeather(normalized);
          setLoading(false);
          setRefreshing(false);
        }
        return normalized;
      } catch {
        const fallbackCached = getCachedWeather(loc.lat, loc.lon);
        if (!options?.silent) {
          if (fallbackCached) {
            setWeather(fallbackCached);
            setErrorMessage(null);
          } else {
            setErrorMessage(
              `Unable to fetch live weather for ${loc.name}. Connect to the internet or choose a previously cached city.`
            );
          }
          setLoading(false);
          setRefreshing(false);
        }
        return fallbackCached;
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

  // Gently hydrate saved cities in background so sidebar & map pins have live offline-ready snapshots
  useEffect(() => {
    if (!isOnline) return;
    const timer = window.setTimeout(async () => {
      for (const loc of savedLocations.slice(0, 5)) {
        const key = `${loc.lat.toFixed(2)},${loc.lon.toFixed(2)}`;
        if (!readWeatherCacheMap()[key]) {
          await fetchWeatherForLocation(loc, { silent: true });
        }
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [isOnline, savedLocations, fetchWeatherForLocation]);

  // Evaluate official severe weather advisories + user custom alert thresholds
  const activeAlerts = useMemo<WeatherAlert[]>(() => {
    if (!weather) return [];
    return evaluateAlertRules(weather, alertPrefs);
  }, [weather, alertPrefs]);

  // Dispatch severe weather alert notifications when location updates reveal severe warnings
  useEffect(() => {
    if (!weather || activeAlerts.length === 0) return;
    const severe = activeAlerts.find(
      (a) => a.severity === 'warning' || a.severity === 'extreme' || a.severity === 'watch'
    );
    if (severe && (alertPrefs.pushEnabled || permission === 'granted')) {
      void dispatchAlertNotification(severe, { allowBrowserPush: permission === 'granted' });
    }
  }, [activeAlerts, weather?.location.id, alertPrefs.pushEnabled, permission, dispatchAlertNotification]);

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

  const handleUpdateA11yPrefs = (next: AccessibilityPreferences) => {
    setA11yPrefs(next);
    persistAccessibilityPreferences(next);
  };

  const handleSelectLocation = (loc: SavedLocation) => {
    setActiveLocation(loc);
    announce(`Loading weather for ${loc.name}, ${loc.country}.`);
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
    setSavedLocations((prev) => {
      if (prev.some((l) => l.id === id)) return prev;
      const next = [newLoc, ...prev].slice(0, 8);
      persistSavedLocations(next);
      return next;
    });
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
      };
      setActiveLocation(loc);
      announce(`Inspecting weather at ${loc.name}.`);
    } catch {
      setActiveLocation({
        id: `map-${lat.toFixed(2)}-${lon.toFixed(2)}`,
        name: `Coords ${lat.toFixed(2)}, ${lon.toFixed(2)}`,
        country: 'INTL',
        lat,
        lon,
      });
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
          const geo = res.ok
            ? ((await res.json()) as { name: string; region?: string; country: string })
            : { name: 'Current Location', country: 'LOCAL' };
          const gpsLoc: SavedLocation = {
            id: 'current-gps-location',
            name: geo.name,
            region: geo.region,
            country: geo.country,
            lat,
            lon,
            isCurrentGps: true,
          };
          setActiveLocation(gpsLoc);
          setSavedLocations((prev) => {
            const filtered = prev.filter((l) => !l.isCurrentGps);
            const next = [gpsLoc, ...filtered].slice(0, 8);
            persistSavedLocations(next);
            return next;
          });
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

  const handleRemoveLocation = (id: string) => {
    setSavedLocations((prev) => {
      const next = prev.filter((l) => l.id !== id);
      if (next.length === 0) return prev;
      persistSavedLocations(next);
      if (activeLocation.id === id) {
        setActiveLocation(next[0]);
      }
      return next;
    });
  };

  const handleSaveCurrentLocation = () => {
    if (!weather) return;
    setSavedLocations((prev) => {
      if (prev.some((l) => l.id === weather.location.id)) return prev;
      const next = [weather.location, ...prev].slice(0, 8);
      persistSavedLocations(next);
      return next;
    });
    announce(`Saved ${weather.location.name} to monitored locations.`);
  };

  const handleRequestNotificationPermission = async () => {
    const result = await requestPermission();
    if (result === 'granted') {
      handleUpdateAlertPrefs({ ...alertPrefs, pushEnabled: true });
      announce('Push notifications enabled for severe weather alerts.');
    }
  };

  const handleSendTestAlert = async () => {
    const locName = weather?.location.name || activeLocation.name;
    const nowUnix = Math.floor(Date.now() / 1000);
    const testAlert: WeatherAlert = {
      id: `test-alert-${Date.now()}`,
      event: 'Test Severe Weather Alert',
      sender: 'Stratus Alert System',
      severity: 'warning',
      startUnix: nowUnix,
      endUnix: nowUnix + 3600,
      headline: `Severe weather push notifications are active for ${locName}.`,
      description: `This is a verification alert confirming that location-specific severe advisories will reach you for ${locName}.`,
      instruction: 'No action required — this is a system test notification.',
      locationName: locName,
      source: 'test',
    };
    await dispatchAlertNotification(testAlert, { force: true, allowBrowserPush: permission === 'granted' });
    announce(`Test severe weather alert dispatched for ${locName}.`);
  };

  const handlePrecacheAll = async () => {
    setPrecaching(true);
    try {
      for (const loc of savedLocations) {
        await fetchWeatherForLocation(loc, { silent: true, forceRefresh: true });
      }
      setCachedByKey(readWeatherCacheMap());
      announce(`Cached forecasts for all ${savedLocations.length} saved locations.`);
    } finally {
      setPrecaching(false);
    }
  };

  const handleClearCache = () => {
    clearWeatherCache();
    setCachedByKey({});
    announce('Cleared offline weather cache.');
  };

  const cachedEntries = useMemo(() => listCachedWeatherEntries(), [cachedByKey]);
  const isCurrentSaved = savedLocations.some((l) => l.id === activeLocation.id);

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

      {/* Workspace Control Bar (Search, °C/°F Toggle, Dark Mode, Accessibility & PWA Install) */}
      <WorkspaceToolbar
        unit={unit}
        onUnitChange={handleUnitChange}
        themeMode={themeMode}
        resolvedDark={resolvedDark}
        onToggleTheme={handleToggleTheme}
        onSelectSearchResult={handleSelectSearchResult}
        onOpenAccessibility={() => setA11yDrawerOpen(true)}
        highContrastActive={a11yPrefs.highContrast}
      />

      {/* Offline Status Banner */}
      {(!isOnline || weather?.isFromCache) && (
        <div
          role="status"
          className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200"
        >
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 sm:px-2 lg:px-4">
            <div className="flex items-center gap-2">
              <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>Offline cache active:</strong> Showing stored forecast for{' '}
                {weather?.location.name ?? activeLocation.name}
                {weather ? ` (${formatCacheAge(weather.fetchedAtIso)})` : ''}.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setA11yDrawerOpen(true)}
              className="font-medium underline underline-offset-2 whitespace-nowrap shrink-0"
            >
              Manage Cache
            </button>
          </div>
        </div>
      )}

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

        {/* Loading Skeleton vs Full Populated Dashboard */}
        {loading && !weather ? (
          <div aria-busy="true" aria-label="Loading weather forecast" className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="h-96 rounded-xl border border-slate-200 bg-white p-6 animate-pulse lg:col-span-8 dark:border-slate-800 dark:bg-slate-900" />
            <div className="h-96 rounded-xl border border-slate-200 bg-white p-6 animate-pulse lg:col-span-4 dark:border-slate-800 dark:bg-slate-900" />
          </div>
        ) : weather ? (
          <>
            {/* Row 1: Current Weather Hero (8 cols) + Monitored Locations Rail (4 cols) */}
            <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
              <div className="lg:col-span-8">
                <CurrentWeatherHero
                  weather={weather}
                  unit={unit}
                  refreshing={refreshing}
                  onRefresh={() => void fetchWeatherForLocation(activeLocation, { forceRefresh: true })}
                  isOnline={isOnline}
                />
              </div>
              <div className="lg:col-span-4 flex flex-col">
                <SavedLocationsPanel
                  locations={savedLocations}
                  activeLocationId={activeLocation.id}
                  cachedByKey={cachedByKey}
                  unit={unit}
                  onSelectLocation={handleSelectLocation}
                  onRemoveLocation={handleRemoveLocation}
                  onSaveCurrentLocation={handleSaveCurrentLocation}
                  isCurrentSaved={isCurrentSaved}
                  currentLocationName={weather.location.name}
                />
              </div>
            </div>

            {/* Row 2: 7-Day Temperature Trend Chart & Breakdown */}
            <SevenDayTrendChart
              daily={weather.daily}
              unit={unit}
              locationName={weather.location.name}
              preferTableView={a11yPrefs.showDataTableDefault}
              highContrast={a11yPrefs.highContrast}
            />

            {/* Row 3: Interactive Weather Map */}
            <InteractiveWeatherMap
              weather={weather}
              savedLocations={savedLocations}
              cachedByKey={cachedByKey}
              unit={unit}
              resolvedDark={resolvedDark}
              onMapSelectCoords={handleMapSelectCoords}
            />

            {/* Row 4: Severe Weather Alerts & Push Notification Hub */}
            <SevereAlertsHub
              alerts={activeAlerts}
              locationName={weather.location.name}
              timezoneOffsetSec={weather.current.timezoneOffsetSec}
              unit={unit}
              prefs={alertPrefs}
              onUpdatePrefs={handleUpdateAlertPrefs}
              permission={permission}
              onRequestPermission={handleRequestNotificationPermission}
              onSendTestAlert={() => void handleSendTestAlert()}
              notificationHistory={notificationHistory}
            />
          </>
        ) : null}
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="mt-10 border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8 dark:text-slate-400">
          <p>
            Stratus Weather · OpenWeatherMap API ready with offline PWA caching and WCAG AA/AAA accessibility controls.
          </p>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setA11yDrawerOpen(true)}
              className="hover:text-slate-900 hover:underline dark:hover:text-white"
            >
              Accessibility &amp; Cache
            </button>
            <a href="#alerts" className="hover:text-slate-900 hover:underline dark:hover:text-white">
              Alert Rules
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

      {/* Accessibility & Offline Caching Drawer */}
      <AccessibilityOfflineDrawer
        open={a11yDrawerOpen}
        onClose={() => setA11yDrawerOpen(false)}
        prefs={a11yPrefs}
        onUpdatePrefs={handleUpdateA11yPrefs}
        isOnline={isOnline}
        cachedEntries={cachedEntries}
        onPrecacheAll={() => void handlePrecacheAll()}
        precaching={precaching}
        onClearCache={handleClearCache}
      />
    </div>
  );
}

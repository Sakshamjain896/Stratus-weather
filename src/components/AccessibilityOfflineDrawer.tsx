import React from 'react';
import { CloudDownload, Database, Trash2, Wifi, WifiOff, X } from 'lucide-react';
import type { AccessibilityPreferences, TextScaleOption, WeatherDataPayload } from '../types/weather';
import { formatCacheAge } from '../utils/weatherMath';
import { PWAInstallButton } from './PWAInstallButton';

interface AccessibilityOfflineDrawerProps {
  open: boolean;
  onClose: () => void;
  prefs: AccessibilityPreferences;
  onUpdatePrefs: (next: AccessibilityPreferences) => void;
  isOnline: boolean;
  cachedEntries: WeatherDataPayload[];
  onPrecacheAll: () => void;
  precaching: boolean;
  onClearCache: () => void;
}

export const AccessibilityOfflineDrawer: React.FC<AccessibilityOfflineDrawerProps> = ({
  open,
  onClose,
  prefs,
  onUpdatePrefs,
  isOnline,
  cachedEntries,
  onPrecacheAll,
  precaching,
  onClearCache,
}) => {
  if (!open) return null;

  const textScales: Array<{ value: TextScaleOption; label: string }> = [
    { value: 'standard', label: 'Standard (100%)' },
    { value: 'large', label: 'Large (112%)' },
    { value: 'xlarge', label: 'Extra Large (125%)' },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="a11y-drawer-title"
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 id="a11y-drawer-title" className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Accessibility &amp; Offline Caching
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Tailor legibility, motion, and local forecast storage
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close accessibility and offline settings"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-7">
          {/* Accessibility Controls */}
          <section aria-labelledby="a11y-options-heading">
            <h3 id="a11y-options-heading" className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Visual &amp; Cognitive Accessibility
            </h3>

            <div className="mt-4 space-y-4">
              <label className="flex items-start justify-between gap-4 cursor-pointer">
                <div>
                  <span className="block text-sm font-medium text-slate-900 dark:text-white">
                    High Contrast Mode
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Boosts border contrast, text legibility, and chart stroke patterns
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={prefs.highContrast}
                  onChange={(e) => onUpdatePrefs({ ...prefs, highContrast: e.target.checked })}
                  className="mt-1 h-4 w-4 accent-blue-600"
                />
              </label>

              <label className="flex items-start justify-between gap-4 cursor-pointer">
                <div>
                  <span className="block text-sm font-medium text-slate-900 dark:text-white">
                    Reduce Motion
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Disables smooth scrolling and UI transition animations
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={prefs.reducedMotion}
                  onChange={(e) => onUpdatePrefs({ ...prefs, reducedMotion: e.target.checked })}
                  className="mt-1 h-4 w-4 accent-blue-600"
                />
              </label>

              <label className="flex items-start justify-between gap-4 cursor-pointer">
                <div>
                  <span className="block text-sm font-medium text-slate-900 dark:text-white">
                    Default to Accessible Data Table
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Show structured 7-day tabular rows instead of the SVG chart by default
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={prefs.showDataTableDefault}
                  onChange={(e) => onUpdatePrefs({ ...prefs, showDataTableDefault: e.target.checked })}
                  className="mt-1 h-4 w-4 accent-blue-600"
                />
              </label>

              <div className="pt-1">
                <span className="block text-sm font-medium text-slate-900 dark:text-white">
                  Text Size Scale
                </span>
                <div role="radiogroup" aria-label="Text size scale" className="mt-2 grid grid-cols-3 gap-2">
                  {textScales.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={prefs.textScale === opt.value}
                      onClick={() => onUpdatePrefs({ ...prefs, textScale: opt.value })}
                      className={`min-h-[40px] rounded-lg border px-2 py-2 text-xs font-medium transition-colors ${
                        prefs.textScale === opt.value
                          ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-400 dark:bg-blue-950/60 dark:text-blue-200'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Offline Cache & PWA Storage */}
          <section aria-labelledby="offline-cache-heading" className="border-t border-slate-200 pt-6 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 id="offline-cache-heading" className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Offline Cache &amp; Connectivity
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                  isOnline ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {isOnline ? (
                  <>
                    <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                    Online
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                    Offline Mode
                  </>
                )}
              </span>
            </div>

            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
              Stratus caches forecast data and service-worker assets on your device so saved locations remain accessible without an internet connection.
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onPrecacheAll}
                disabled={precaching || !isOnline}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
              >
                <CloudDownload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{precaching ? 'Caching Saved Cities...' : 'Pre-cache All Saved Cities'}</span>
              </button>

              <button
                type="button"
                onClick={onClearCache}
                disabled={cachedEntries.length === 0}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Clear Cache</span>
              </button>
            </div>

            <div className="mt-4">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <Database className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cached Forecasts ({cachedEntries.length})</span>
              </div>
              {cachedEntries.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  No cached cities stored yet.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {cachedEntries.slice(0, 8).map((entry) => (
                    <li
                      key={`${entry.location.lat.toFixed(2)},${entry.location.lon.toFixed(2)}`}
                      className="flex items-center justify-between px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {entry.location.name}, {entry.location.country}
                      </span>
                      <span className="font-mono-tabular text-slate-500 dark:text-slate-400">
                        {formatCacheAge(entry.fetchedAtIso)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="mt-5">
              <PWAInstallButton />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

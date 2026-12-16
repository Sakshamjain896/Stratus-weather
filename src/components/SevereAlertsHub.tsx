import React from 'react';
import { AlertTriangle, Bell, BellOff, BellRing, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { AlertPreferences, TempUnit, WeatherAlert } from '../types/weather';
import type { DispatchedNotification, NotificationPermissionState } from '../hooks/useNotifications';
import { convertTemp, formatLocalTime } from '../utils/weatherMath';

interface SevereAlertsHubProps {
  alerts: WeatherAlert[];
  locationName: string;
  timezoneOffsetSec: number;
  unit: TempUnit;
  prefs: AlertPreferences;
  onUpdatePrefs: (next: AlertPreferences) => void;
  permission: NotificationPermissionState;
  onRequestPermission: () => void;
  onSendTestAlert: () => void;
  notificationHistory: DispatchedNotification[];
}

export const SevereAlertsHub: React.FC<SevereAlertsHubProps> = ({
  alerts,
  locationName,
  timezoneOffsetSec,
  unit,
  prefs,
  onUpdatePrefs,
  permission,
  onRequestPermission,
  onSendTestAlert,
  notificationHistory,
}) => {
  const highTempDisplay = Math.round(convertTemp(prefs.extremeHighTempC, unit));
  const lowTempDisplay = Math.round(convertTemp(prefs.extremeLowTempC, unit));
  const windDisplay = unit === 'F' ? Math.round(prefs.highWindThresholdKmh * 0.621371) : prefs.highWindThresholdKmh;
  const windUnit = unit === 'F' ? 'mph' : 'km/h';

  return (
    <section
      id="alerts"
      aria-labelledby="alerts-heading"
      data-surface="panel"
      className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        <div>
          <h2 id="alerts-heading" className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Severe Weather Alerts &amp; Push Notifications
          </h2>
          <p data-muted="true" className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Location-specific meteorological advisories and custom threshold alerts for {locationName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permission !== 'granted' ? (
            <button
              type="button"
              onClick={onRequestPermission}
              disabled={permission === 'unsupported'}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {permission === 'denied'
                  ? 'Notifications Blocked in Browser'
                  : permission === 'unsupported'
                    ? 'Browser Push Unsupported'
                    : 'Enable Push Alerts'}
              </span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Browser push notifications active</span>
            </span>
          )}

          <button
            type="button"
            onClick={onSendTestAlert}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <BellRing className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Send Test Alert</span>
          </button>
        </div>
      </div>

      {/* Main Split: Active Alerts Feed + User Threshold Rules */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
        {/* Left: Active Advisories + Recent Push Log */}
        <div className="lg:col-span-7 p-6">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Active Advisories ({alerts.length})
          </h3>

          {alerts.length === 0 ? (
            <div className="mt-4 flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  No severe advisories active for {locationName}
                </p>
                <p data-muted="true" className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Official advisories and your personal thresholds are monitored automatically whenever you switch or update locations. Use &ldquo;Send Test Alert&rdquo; to verify notification delivery.
                </p>
              </div>
            </div>
          ) : (
            <ul className="mt-4 space-y-3">
              {alerts.map((alert) => {
                const isSevere = alert.severity === 'warning' || alert.severity === 'extreme';
                return (
                  <li
                    key={alert.id}
                    className={`rounded-lg border p-4 ${
                      isSevere
                        ? 'border-rose-300 bg-rose-50/70 dark:border-rose-900 dark:bg-rose-950/30'
                        : 'border-amber-300 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/30'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {isSevere ? (
                        <ShieldAlert className="mt-0.5 h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-semibold text-slate-900 dark:text-white">
                            {alert.event}
                          </span>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span
                            className={`text-xs font-semibold capitalize ${
                              isSevere ? 'text-rose-700 dark:text-rose-300' : 'text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {alert.severity}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-700 dark:text-slate-200">
                          {alert.description}
                        </p>
                        <p className="mt-2 text-xs font-medium text-slate-900 dark:text-slate-100">
                          Guidance: {alert.instruction}
                        </p>
                        <p data-muted="true" className="mt-2 font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                          {alert.sender} · Effective {formatLocalTime(alert.startUnix, timezoneOffsetSec)} –{' '}
                          {formatLocalTime(alert.endUnix, timezoneOffsetSec)}
                        </p>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Dispatched Notification History */}
          {notificationHistory.length > 0 && (
            <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-800">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Recent Alert Notifications
              </h3>
              <ul data-testid="alert-history-list" className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                {notificationHistory.slice(0, 4).map((item) => (
                  <li key={item.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 dark:text-white">
                        {item.title}
                      </p>
                      <p data-muted="true" className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                        {item.body}
                      </p>
                    </div>
                    <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                      {item.deliveredVia === 'browser-push' ? 'Push' : 'In-App'} ·{' '}
                      {new Date(item.sentAtIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Right: User-Specific Alert Threshold Preferences */}
        <div className="lg:col-span-5 p-6">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Custom Location Alert Rules
          </h3>
          <p data-muted="true" className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Receive automatic alerts whenever your active location exceeds these thresholds.
          </p>

          <div className="mt-5 space-y-5">
            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <span className="block text-sm font-medium text-slate-900 dark:text-white">
                  Official Severe Advisories
                </span>
                <span data-muted="true" className="block text-xs text-slate-500 dark:text-slate-400">
                  Storm watches, gale warnings, and heat advisories
                </span>
              </div>
              <input
                type="checkbox"
                checked={prefs.notifyOfficialSevere}
                onChange={(e) => onUpdatePrefs({ ...prefs, notifyOfficialSevere: e.target.checked })}
                className="mt-1 h-4 w-4 rounded accent-blue-600"
              />
            </label>

            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="wind-threshold-range" className="font-medium text-slate-800 dark:text-slate-200">
                  High Wind Threshold
                </label>
                <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                  {windDisplay} {windUnit}
                </span>
              </div>
              <input
                id="wind-threshold-range"
                type="range"
                min="20"
                max="90"
                step="5"
                value={prefs.highWindThresholdKmh}
                onChange={(e) => onUpdatePrefs({ ...prefs, highWindThresholdKmh: Number(e.target.value) })}
                className="mt-2 w-full accent-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="heat-threshold-range" className="font-medium text-slate-800 dark:text-slate-200">
                  Extreme Heat Alert Above
                </label>
                <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                  {highTempDisplay}°{unit}
                </span>
              </div>
              <input
                id="heat-threshold-range"
                type="range"
                min="25"
                max="45"
                step="1"
                value={prefs.extremeHighTempC}
                onChange={(e) => onUpdatePrefs({ ...prefs, extremeHighTempC: Number(e.target.value) })}
                className="mt-2 w-full accent-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="freeze-threshold-range" className="font-medium text-slate-800 dark:text-slate-200">
                  Freeze Warning Below
                </label>
                <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                  {lowTempDisplay}°{unit}
                </span>
              </div>
              <input
                id="freeze-threshold-range"
                type="range"
                min="-15"
                max="8"
                step="1"
                value={prefs.extremeLowTempC}
                onChange={(e) => onUpdatePrefs({ ...prefs, extremeLowTempC: Number(e.target.value) })}
                className="mt-2 w-full accent-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="rain-threshold-range" className="font-medium text-slate-800 dark:text-slate-200">
                  Heavy Precipitation Probability
                </label>
                <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                  {prefs.heavyRainThresholdPct}%
                </span>
              </div>
              <input
                id="rain-threshold-range"
                type="range"
                min="40"
                max="95"
                step="5"
                value={prefs.heavyRainThresholdPct}
                onChange={(e) => onUpdatePrefs({ ...prefs, heavyRainThresholdPct: Number(e.target.value) })}
                className="mt-2 w-full accent-blue-600"
              />
            </div>

            {permission === 'denied' && (
              <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <BellOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Browser push notifications are currently blocked. Alerts will still appear in-app and in the alert log above.
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

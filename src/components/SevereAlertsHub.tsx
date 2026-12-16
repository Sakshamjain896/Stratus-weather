import React from 'react';
import { AlertTriangle, Bell, BellOff, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { AlertPreferences, WeatherAlert } from '../types/weather';
import type { DispatchedNotification, NotificationPermissionState } from '../hooks/useNotifications';
import { formatLocalTime } from '../utils/weatherMath';

interface SevereAlertsHubProps {
  alerts: WeatherAlert[];
  locationName: string;
  timezoneOffsetSec: number;
  weatherProvider: 'openweathermap' | 'open-meteo';
  prefs: AlertPreferences;
  onUpdatePrefs: (next: AlertPreferences) => void;
  permission: NotificationPermissionState;
  onRequestPermission: () => void;
  notificationHistory: DispatchedNotification[];
}

export const SevereAlertsHub: React.FC<SevereAlertsHubProps> = ({
  alerts,
  locationName,
  timezoneOffsetSec,
  weatherProvider,
  prefs,
  onUpdatePrefs,
  permission,
  onRequestPermission,
  notificationHistory,
}) => {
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
            Weather Alerts
          </h2>
          <p data-muted="true" className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Official weather advisories for {locationName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permission === 'granted' ? (
            <label className="inline-flex min-h-[40px] items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={prefs.pushEnabled}
                onChange={(e) => onUpdatePrefs({ ...prefs, pushEnabled: e.target.checked })}
                className="h-4 w-4 rounded accent-blue-600"
              />
              <span>Browser notifications</span>
              <span data-muted="true" className="text-slate-500 dark:text-slate-400">
                {prefs.pushEnabled ? 'on while app is open' : 'off'}
              </span>
            </label>
          ) : (
            <button
              type="button"
              onClick={onRequestPermission}
              disabled={permission === 'unsupported' || permission === 'denied'}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {permission === 'denied'
                  ? 'Notifications blocked in browser'
                  : permission === 'unsupported'
                    ? 'Browser notifications unsupported'
                    : 'Enable browser notifications'}
              </span>
            </button>
          )}

        </div>
      </div>

      {/* Main Split: Active Advisories + Notification Options */}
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
                  No official advisories are active for {locationName}
                </p>
                <p data-muted="true" className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  New advisories will appear here when the weather provider reports them.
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
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            Official alert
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

        {/* Right: Official alert options */}
        <div className="lg:col-span-5 p-6">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Alert options
          </h3>
          <p data-muted="true" className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Browser notifications are sent when this feed provides an active official alert.
          </p>

          <div className="mt-5 space-y-5">
            {weatherProvider === 'openweathermap' ? (
              <label className="flex items-start justify-between gap-3 cursor-pointer">
                <div>
                  <span className="block text-sm font-medium text-slate-900 dark:text-white">
                    Official Severe Advisories
                  </span>
                  <span data-muted="true" className="block text-xs text-slate-500 dark:text-slate-400">
                    Show official warnings supplied with this weather feed
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={prefs.notifyOfficialSevere}
                  onChange={(e) => onUpdatePrefs({ ...prefs, notifyOfficialSevere: e.target.checked })}
                  className="mt-1 h-4 w-4 rounded accent-blue-600"
                />
              </label>
            ) : (
              <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
                <span className="block text-sm font-medium text-slate-900 dark:text-white">
                  Official advisories unavailable
                </span>
                <span data-muted="true" className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">
                  The current weather feed provides forecasts but no official government alerts.
                </span>
              </div>
            )}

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

import React, { useState } from 'react';
import { RefreshCw, Volume2, VolumeX } from 'lucide-react';
import type { TempUnit, WeatherDataPayload } from '../types/weather';
import {
  buildSpokenForecastSummary,
  formatUpdateAge,
  formatLocalTime,
  formatPressure,
  formatTemp,
  formatVisibility,
  formatWindSpeed,
  getUvCategory,
  windDegreesToCompass,
} from '../utils/weatherMath';
import { WeatherIcon } from './WeatherIcon';

interface CurrentWeatherHeroProps {
  weather: WeatherDataPayload;
  unit: TempUnit;
  refreshing: boolean;
  onRefresh: () => void;
  isOnline: boolean;
}

export const CurrentWeatherHero: React.FC<CurrentWeatherHeroProps> = ({
  weather,
  unit,
  refreshing,
  onRefresh,
  isOnline,
}) => {
  const [speaking, setSpeaking] = useState(false);

  const { current, location, hourly } = weather;
  const wind = formatWindSpeed(current.windSpeedMs, unit);
  const gust = current.windGustMs ? formatWindSpeed(current.windGustMs, unit) : null;
  const pressure = formatPressure(current.pressureHpa, unit);
  const visibility = formatVisibility(current.visibilityMeters, unit);
  const uv = getUvCategory(current.uvIndex);
  const compass = windDegreesToCompass(current.windDeg);

  const handleToggleSpeech = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(buildSpokenForecastSummary(weather, unit));
    utterance.rate = 0.98;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  const providerLabel =
    weather.provider === 'openweathermap'
      ? !isOnline
        ? 'Source: OpenWeatherMap'
        : 'OpenWeatherMap live'
      : weather.provider === 'open-meteo'
        ? !isOnline
          ? 'Source: Open-Meteo'
          : 'Open-Meteo live'
        : 'Offline forecast';

  return (
    <section
      id="overview"
      aria-labelledby="current-weather-heading"
      data-surface="panel"
      className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Top Location & Real-Time Readout */}
      <div className="p-6 sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1
              id="current-weather-heading"
              className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white"
            >
              {location.name}
              {location.region ? `, ${location.region}` : ''}
            </h1>
            <p
              data-muted="true"
              className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400"
            >
              <span>{location.country}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                {location.lat.toFixed(2)}°, {location.lon.toFixed(2)}°
              </span>
              <span aria-hidden="true">·</span>
              <span>Local {formatLocalTime(current.observedAtUnix, current.timezoneOffsetSec)}</span>
              <span aria-hidden="true">·</span>
              <span role="status">
                {!isOnline
                  ? `Last update · ${formatUpdateAge(weather.fetchedAtIso)}`
                  : `Live · ${formatUpdateAge(weather.fetchedAtIso)}`}
              </span>
              <span aria-hidden="true">·</span>
              <span>{providerLabel}</span>
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleSpeech}
              aria-pressed={speaking}
              aria-label={speaking ? 'Stop reading forecast aloud' : 'Read current forecast aloud'}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {speaking ? (
                <VolumeX className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{speaking ? 'Stop Audio' : 'Read Aloud'}</span>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing || !isOnline}
              aria-label={`Refresh weather for ${location.name}`}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Focal Hero Temperature Anchor */}
        <div className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex items-center gap-5">
            <WeatherIcon
              code={current.conditionCode}
              className="h-14 w-14 sm:h-16 sm:w-16 shrink-0"
              label={current.conditionLabel}
            />
            <div>
              <div className="flex items-baseline gap-0.5">
                <span
                  data-testid="current-temperature"
                  className="font-mono-tabular text-5xl font-semibold tracking-tight text-slate-950 sm:text-6xl dark:text-white"
                >
                  {formatTemp(current.tempC, unit, false)}
                </span>
                <span className="font-mono-tabular text-2xl font-medium text-slate-500 dark:text-slate-400">
                  {unit}
                </span>
              </div>
              <p className="mt-1 text-base font-medium text-slate-700 capitalize dark:text-slate-200">
                {current.conditionDescription}
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-1.5 sm:items-end text-sm text-slate-600 dark:text-slate-300">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                <span data-muted="true" className="text-slate-500 dark:text-slate-400">Feels like </span>
                <span className="font-mono-tabular font-medium text-slate-900 dark:text-white">
                  {formatTemp(current.feelsLikeC, unit)}
                </span>
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span>
                <span data-muted="true" className="text-slate-500 dark:text-slate-400">High </span>
                <span className="font-mono-tabular font-medium text-slate-900 dark:text-white">
                  {formatTemp(current.tempMaxC, unit)}
                </span>
                <span data-muted="true" className="ml-2.5 text-slate-500 dark:text-slate-400">Low </span>
                <span className="font-mono-tabular font-medium text-slate-900 dark:text-white">
                  {formatTemp(current.tempMinC, unit)}
                </span>
              </span>
            </div>
            <div className="font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
              Sunrise {formatLocalTime(current.sunriseUnix, current.timezoneOffsetSec)} · Sunset{' '}
              {formatLocalTime(current.sunsetUnix, current.timezoneOffsetSec)}
            </div>
          </div>
        </div>
      </div>

      {/* 6-Metric Precision Atmospheric Strip (Hairline Grid — No Nested Cards) */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 border-t border-slate-200 sm:grid-cols-3 sm:divide-y-0 lg:grid-cols-6 dark:divide-slate-800 dark:border-slate-800">
        <div className="p-4 sm:border-r sm:border-slate-200 dark:sm:border-slate-800">
          <p data-muted="true" className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Wind
          </p>
          <p className="mt-1.5 flex items-baseline gap-1">
            <span className="font-mono-tabular text-xl font-semibold text-slate-900 dark:text-white">
              {wind.value}
            </span>
            <span className="font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
              {wind.unitLabel} {compass}
            </span>
          </p>
          {gust && (
            <p data-muted="true" className="mt-0.5 font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
              Gusts {gust.value} {gust.unitLabel}
            </p>
          )}
        </div>

        <div className="p-4 border-l border-slate-200 sm:border-l-0 sm:border-r dark:border-slate-800">
          <p data-muted="true" className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Humidity
          </p>
          <p className="mt-1.5 flex items-baseline gap-1">
            <span className="font-mono-tabular text-xl font-semibold text-slate-900 dark:text-white">
              {current.humidity}
            </span>
            <span className="font-mono-tabular text-xs text-slate-500 dark:text-slate-400">%</span>
          </p>
          <p data-muted="true" className="mt-0.5 font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
            Dew point {formatTemp(current.dewPointC, unit)}
          </p>
        </div>

        <div className="p-4 sm:border-r sm:border-slate-200 dark:sm:border-slate-800">
          <p data-muted="true" className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Pressure
          </p>
          <p className="mt-1.5 flex items-baseline gap-1">
            <span className="font-mono-tabular text-xl font-semibold text-slate-900 dark:text-white">
              {pressure.value}
            </span>
            <span className="font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
              {pressure.unitLabel}
            </span>
          </p>
          <p data-muted="true" className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {current.pressureHpa >= 1018 ? 'High pressure' : current.pressureHpa <= 1006 ? 'Low pressure' : 'Steady'}
          </p>
        </div>

        <div className="p-4 border-l border-slate-200 sm:border-l-0 lg:border-r dark:border-slate-800">
          <p data-muted="true" className="text-xs font-medium text-slate-500 dark:text-slate-400">
            UV Index
          </p>
          <p className="mt-1.5 flex items-baseline gap-1.5">
            <span className="font-mono-tabular text-xl font-semibold text-slate-900 dark:text-white">
              {current.uvIndex.toFixed(1)}
            </span>
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {uv.label}
            </span>
          </p>
          <p data-muted="true" className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
            {uv.guidance}
          </p>
        </div>

        <div className="p-4 sm:border-r sm:border-t lg:border-t-0 sm:border-slate-200 dark:sm:border-slate-800">
          <p data-muted="true" className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Visibility
          </p>
          <p className="mt-1.5 flex items-baseline gap-1">
            <span className="font-mono-tabular text-xl font-semibold text-slate-900 dark:text-white">
              {visibility.value}
            </span>
            <span className="font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
              {visibility.unitLabel}
            </span>
          </p>
          <p data-muted="true" className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {current.visibilityMeters >= 9000 ? 'Clear range' : 'Reduced range'}
          </p>
        </div>

        <div className="p-4 border-l border-slate-200 sm:border-l-0 sm:border-t lg:border-t-0 dark:border-slate-800">
          <p data-muted="true" className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Cloud Cover
          </p>
          <p className="mt-1.5 flex items-baseline gap-1">
            <span className="font-mono-tabular text-xl font-semibold text-slate-900 dark:text-white">
              {current.cloudsPct}
            </span>
            <span className="font-mono-tabular text-xs text-slate-500 dark:text-slate-400">%</span>
          </p>
          <p data-muted="true" className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {current.cloudsPct < 25 ? 'Mostly clear' : current.cloudsPct < 70 ? 'Partly cloudy' : 'Mostly cloudy'}
          </p>
        </div>
      </div>

      {/* Next 24 Hours Strip */}
      {hourly.length > 0 && (
        <div className="border-t border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Next 24 Hours
            </h2>
            <span data-muted="true" className="text-xs text-slate-500 dark:text-slate-400">
              Scroll horizontally for hourly intervals
            </span>
          </div>
          <div
            role="list"
            aria-label="Hourly weather forecast"
            className="mt-3 flex gap-1 overflow-x-auto pb-1"
          >
            {hourly.slice(0, 14).map((slot, idx) => (
              <div
                key={slot.dtUnix}
                role="listitem"
                className={`flex min-w-[74px] flex-col items-center rounded-lg px-2.5 py-2.5 text-center ${
                  idx === 0
                    ? 'bg-slate-100 dark:bg-slate-800/90'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <span className="font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
                  {idx === 0 ? 'Now' : formatLocalTime(slot.dtUnix, current.timezoneOffsetSec, false)}
                </span>
                <div className="my-2">
                  <WeatherIcon code={slot.conditionCode} className="h-5 w-5" />
                </div>
                <span className="font-mono-tabular text-sm font-semibold text-slate-900 dark:text-white">
                  {formatTemp(slot.tempC, unit, false)}
                </span>
                <span className="mt-0.5 font-mono-tabular text-[11px] text-blue-600 dark:text-blue-400">
                  {slot.precipProb > 0 ? `${slot.precipProb}%` : '—'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};

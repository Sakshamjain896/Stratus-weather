import React, { useMemo, useState } from 'react';
import { BarChart3, Droplets, Table2, Wind } from 'lucide-react';
import type { DailyForecastItem, TempUnit } from '../types/weather';
import { convertTemp, formatPressure, formatTemp, formatWindSpeed } from '../utils/weatherMath';
import { WeatherIcon } from './WeatherIcon';

interface SevenDayTrendChartProps {
  daily: DailyForecastItem[];
  unit: TempUnit;
  locationName: string;
  loading?: boolean;
  onRetry?: () => void;
}

export const SevenDayTrendChart: React.FC<SevenDayTrendChartProps> = ({
  daily,
  unit,
  locationName,
  loading = false,
  onRetry,
}) => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');

  const safeIndex = Math.min(selectedIndex, Math.max(0, daily.length - 1));
  const selectedDay = daily[safeIndex];

  const chartGeometry = useMemo(() => {
    if (daily.length === 0) return null;
    const width = 760;
    const height = 240;
    const padLeft = 48;
    const padRight = 28;
    const padTop = 26;
    const padBottom = 42;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const highs = daily.map((d) => convertTemp(d.tempMaxC, unit));
    const lows = daily.map((d) => convertTemp(d.tempMinC, unit));
    const rawMin = Math.min(...lows);
    const rawMax = Math.max(...highs);
    const span = Math.max(6, rawMax - rawMin);
    const minY = Math.floor(rawMin - span * 0.18);
    const maxY = Math.ceil(rawMax + span * 0.18);

    const xAt = (i: number) =>
      daily.length === 1 ? padLeft + plotW / 2 : padLeft + (i / (daily.length - 1)) * plotW;
    const yAt = (val: number) => padTop + (1 - (val - minY) / (maxY - minY)) * plotH;

    const highPts = highs.map((val, i) => ({ x: xAt(i), y: yAt(val), val }));
    const lowPts = lows.map((val, i) => ({ x: xAt(i), y: yAt(val), val }));

    const highPath = highPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const lowPath = lowPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const bandPath = [
      ...highPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`),
      ...[...lowPts].reverse().map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`),
      'Z',
    ].join(' ');

    const ticks = Array.from({ length: 4 }, (_, idx) => {
      const val = minY + ((maxY - minY) * idx) / 3;
      return { val: Math.round(val), y: yAt(val) };
    });

    return { width, height, padLeft, padRight, padTop, padBottom, plotH, highPts, lowPts, highPath, lowPath, bandPath, ticks, minY, maxY };
  }, [daily, unit]);

  if (daily.length === 0 || !selectedDay) {
    return (
      <section
        id="trends"
        aria-labelledby="seven-day-heading"
        data-surface="panel"
        className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="seven-day-heading" className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              7-Day Forecast
            </h2>
            <p data-muted="true" className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {loading ? `Loading forecast for ${locationName}…` : `Forecast data for ${locationName} is temporarily unavailable.`}
            </p>
          </div>
          {onRetry && !loading && (
            <button type="button" onClick={onRetry} className="min-h-[40px] rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
              Try again
            </button>
          )}
        </div>
      </section>
    );
  }

  const weekMinC = Math.min(...daily.map((d) => d.tempMinC));
  const weekMaxC = Math.max(...daily.map((d) => d.tempMaxC));
  const weekRangeC = Math.max(1, weekMaxC - weekMinC);
  const selectedWind = formatWindSpeed(selectedDay.windSpeedMs, unit);
  const selectedPressure = formatPressure(selectedDay.pressureHpa, unit);

  return (
    <section
      id="trends"
      aria-labelledby="seven-day-heading"
      data-surface="panel"
      className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Header Row */}
      <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        <div>
          <h2 id="seven-day-heading" className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            {daily.length}-Day Temperature Forecast
          </h2>
          <p data-muted="true" className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Daily highs, lows, and precipitation outlook for {locationName}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {/* Legend */}
          <div className="hidden sm:flex items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 bg-amber-500" aria-hidden="true" />
              High
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 bg-blue-600 dark:bg-blue-400" aria-hidden="true" />
              Low
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-sky-500/35 border border-sky-500/50" aria-hidden="true" />
              Precip %
            </span>
          </div>

          {/* Chart / Accessible Table Toggle */}
          <div
            role="group"
            aria-label="Forecast display format"
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-800 dark:bg-slate-950"
          >
            <button
              type="button"
              onClick={() => setViewMode('chart')}
              aria-pressed={viewMode === 'chart'}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'chart'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Trend Chart</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-pressed={viewMode === 'table'}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'table'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Data Table</span>
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Chart or Accessible Data Table */}
      <div className="p-6">
        {viewMode === 'chart' && chartGeometry ? (
          <div>
            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                role="img"
                aria-label={`7-day temperature trend chart for ${locationName} in degrees ${unit === 'C' ? 'Celsius' : 'Fahrenheit'}`}
                data-testid="seven-day-svg-chart"
                className="h-auto w-full min-w-[540px]"
              >
                <defs>
                  <linearGradient id="tempBandGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="#2563eb" stopOpacity="0.14" />
                  </linearGradient>
                </defs>

                {/* Horizontal Y-Axis Gridlines */}
                {chartGeometry.ticks.map((tick) => (
                  <g key={tick.val}>
                    <line
                      x1={chartGeometry.padLeft}
                      y1={tick.y}
                      x2={chartGeometry.width - chartGeometry.padRight}
                      y2={tick.y}
                      className="stroke-slate-200 dark:stroke-slate-800"
                      strokeWidth="1"
                      strokeDasharray="3 4"
                    />
                    <text
                      x={chartGeometry.padLeft - 10}
                      y={tick.y + 4}
                      textAnchor="end"
                      className="fill-slate-500 dark:fill-slate-400 font-mono-tabular text-[11px]"
                    >
                      {tick.val}°{unit}
                    </text>
                  </g>
                ))}

                {/* Precipitation Probability Bars along Baseline */}
                {daily.map((day, i) => {
                  const pt = chartGeometry.highPts[i];
                  const barH = (day.precipProb / 100) * 44;
                  const baseY = chartGeometry.padTop + chartGeometry.plotH;
                  return (
                    <rect
                      key={`bar-${day.dateIso}`}
                      x={pt.x - 10}
                      y={baseY - barH}
                      width="20"
                      height={Math.max(2, barH)}
                      rx="2"
                      className="fill-sky-500/25 dark:fill-sky-400/25"
                    />
                  );
                })}

                {/* Thermal Range Shaded Band */}
                <path d={chartGeometry.bandPath} fill="url(#tempBandGrad)" />

                {/* Selected Day Vertical Crosshair */}
                <line
                  x1={chartGeometry.highPts[safeIndex].x}
                  y1={chartGeometry.padTop}
                  x2={chartGeometry.highPts[safeIndex].x}
                  y2={chartGeometry.padTop + chartGeometry.plotH}
                  className="stroke-slate-400 dark:stroke-slate-500"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />

                {/* High & Low Trend Lines */}
                <path
                  d={chartGeometry.highPath}
                  fill="none"
                  stroke="#d97706"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={chartGeometry.lowPath}
                  fill="none"
                  stroke="#2563eb"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray="6 3"
                />

                {/* Interactive Data Points */}
                {daily.map((day, i) => {
                  const hp = chartGeometry.highPts[i];
                  const lp = chartGeometry.lowPts[i];
                  const isSel = i === safeIndex;
                  return (
                    <g
                      key={day.dateIso}
                      role="button"
                      tabIndex={0}
                      aria-label={`Inspect ${day.dayName} ${day.shortDate}: High ${formatTemp(day.tempMaxC, unit)}, Low ${formatTemp(day.tempMinC, unit)}, ${day.precipProb}% precipitation`}
                      onClick={() => setSelectedIndex(i)}
                      onMouseEnter={() => setSelectedIndex(i)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedIndex(i);
                        }
                      }}
                      className="cursor-pointer focus:outline-none"
                    >
                      {/* Invisible hit column */}
                      <rect
                        x={hp.x - 36}
                        y={chartGeometry.padTop - 10}
                        width="72"
                        height={chartGeometry.plotH + 44}
                        fill="transparent"
                      />

                      <circle
                        cx={hp.x}
                        cy={hp.y}
                        r={isSel ? 5.5 : 3.5}
                        fill="#f59e0b"
                        className="stroke-white dark:stroke-slate-900"
                        strokeWidth="2"
                      />
                      <text
                        x={hp.x}
                        y={hp.y - 10}
                        textAnchor="middle"
                        className={`font-mono-tabular text-[11px] ${
                          isSel
                            ? 'fill-slate-950 dark:fill-white font-semibold'
                            : 'fill-slate-600 dark:fill-slate-300'
                        }`}
                      >
                        {formatTemp(day.tempMaxC, unit, false)}
                      </text>

                      <circle
                        cx={lp.x}
                        cy={lp.y}
                        r={isSel ? 5.5 : 3.5}
                        fill="#2563eb"
                        className="stroke-white dark:stroke-slate-900"
                        strokeWidth="2"
                      />
                      <text
                        x={lp.x}
                        y={lp.y + 17}
                        textAnchor="middle"
                        className={`font-mono-tabular text-[11px] ${
                          isSel
                            ? 'fill-slate-950 dark:fill-white font-semibold'
                            : 'fill-slate-500 dark:fill-slate-400'
                        }`}
                      >
                        {formatTemp(day.tempMinC, unit, false)}
                      </text>

                      {/* X-Axis Day Label */}
                      <text
                        x={hp.x}
                        y={chartGeometry.height - 10}
                        textAnchor="middle"
                        className={`text-[12px] ${
                          isSel
                            ? 'fill-blue-700 dark:fill-blue-400 font-semibold'
                            : 'fill-slate-600 dark:fill-slate-400'
                        }`}
                      >
                        {day.dayName}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                7-day weather forecast table for {locationName}
              </caption>
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th scope="col" className="py-2.5 pr-4">Day</th>
                  <th scope="col" className="py-2.5 px-3">Condition</th>
                  <th scope="col" className="py-2.5 px-3 text-right">Low</th>
                  <th scope="col" className="py-2.5 px-3 text-right">High</th>
                  <th scope="col" className="py-2.5 px-3 text-right">Precip</th>
                  <th scope="col" className="py-2.5 px-3 text-right">Humidity</th>
                  <th scope="col" className="py-2.5 pl-3 text-right">Wind</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {daily.map((day, idx) => {
                  const w = formatWindSpeed(day.windSpeedMs, unit);
                  return (
                    <tr
                      key={day.dateIso}
                      onClick={() => setSelectedIndex(idx)}
                      className={`cursor-pointer transition-colors ${
                        idx === safeIndex
                          ? 'bg-blue-50/70 dark:bg-blue-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <th scope="row" className="py-3 pr-4 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        {day.dayName}{' '}
                        <span className="font-normal text-xs text-slate-500 dark:text-slate-400">{day.shortDate}</span>
                      </th>
                      <td className="py-3 px-3 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <WeatherIcon code={day.conditionCode} className="h-4 w-4" />
                          {day.conditionLabel}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                        {formatTemp(day.tempMinC, unit)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-slate-900 dark:text-white">
                        {formatTemp(day.tempMaxC, unit)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-tabular text-blue-700 dark:text-blue-400">
                        {day.precipProb}%
                      </td>
                      <td className="py-3 px-3 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                        {day.humidity}%
                      </td>
                      <td className="py-3 pl-3 text-right font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {w.value} {w.unitLabel}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bottom Split: 7-Day Selector List + Detailed Day Inspector */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 border-t border-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800">
        {/* 7-Day Interactive Strip */}
        <div className="lg:col-span-7 divide-y divide-slate-100 dark:divide-slate-800/80">
          {daily.map((day, idx) => {
            const leftPct = ((day.tempMinC - weekMinC) / weekRangeC) * 100;
            const widthPct = Math.max(10, ((day.tempMaxC - day.tempMinC) / weekRangeC) * 100);
            const isSel = idx === safeIndex;

            return (
              <button
                key={day.dateIso}
                type="button"
                onClick={() => setSelectedIndex(idx)}
                aria-pressed={isSel}
                className={`grid w-full grid-cols-[88px_1fr_60px_130px] items-center gap-3 px-6 py-3 text-left transition-colors ${
                  isSel
                    ? 'bg-blue-50/70 dark:bg-blue-950/40'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div>
                  <span className="block text-sm font-medium text-slate-900 dark:text-white">
                    {day.dayName}
                  </span>
                  <span data-muted="true" className="block text-xs text-slate-500 dark:text-slate-400">
                    {day.shortDate}
                  </span>
                </div>

                <div className="flex items-center gap-2 min-w-0">
                  <WeatherIcon code={day.conditionCode} className="h-4 w-4 shrink-0" />
                  <span className="truncate text-xs text-slate-600 dark:text-slate-300">
                    {day.conditionLabel}
                  </span>
                </div>

                <div className="flex items-center justify-end gap-1 font-mono-tabular text-xs text-blue-700 dark:text-blue-400">
                  <Droplets className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{day.precipProb}%</span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="w-8 text-right font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
                    {formatTemp(day.tempMinC, unit, false)}
                  </span>
                  <div className="relative h-1.5 flex-1 rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className="absolute top-0 h-1.5 rounded-full bg-gradient-to-r from-blue-500 to-amber-500"
                      style={{ left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                    />
                  </div>
                  <span className="w-8 font-mono-tabular text-xs font-semibold text-slate-900 dark:text-white">
                    {formatTemp(day.tempMaxC, unit, false)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Day Breakdown Inspector */}
        <div className="lg:col-span-5 p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {selectedDay.dayName}, {selectedDay.shortDate}
              </h3>
              <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">
                {selectedDay.conditionLabel} with highs near {formatTemp(selectedDay.tempMaxC, unit)}, lows near{' '}
                {formatTemp(selectedDay.tempMinC, unit)}, and {selectedDay.precipProb}% chance of precipitation.
              </p>
            </div>
            <WeatherIcon code={selectedDay.conditionCode} className="h-9 w-9 shrink-0" />
          </div>

          <div className="mt-5 grid grid-cols-4 gap-2 border-y border-slate-200 py-4 text-center dark:border-slate-800">
            <div>
              <span data-muted="true" className="block text-xs text-slate-500 dark:text-slate-400">Morning</span>
              <span className="mt-1 block font-mono-tabular text-sm font-semibold text-slate-900 dark:text-white">
                {formatTemp(selectedDay.tempMorningC, unit)}
              </span>
            </div>
            <div>
              <span data-muted="true" className="block text-xs text-slate-500 dark:text-slate-400">Afternoon</span>
              <span className="mt-1 block font-mono-tabular text-sm font-semibold text-slate-900 dark:text-white">
                {formatTemp(selectedDay.tempDayC, unit)}
              </span>
            </div>
            <div>
              <span data-muted="true" className="block text-xs text-slate-500 dark:text-slate-400">Evening</span>
              <span className="mt-1 block font-mono-tabular text-sm font-semibold text-slate-900 dark:text-white">
                {formatTemp(selectedDay.tempEveningC, unit)}
              </span>
            </div>
            <div>
              <span data-muted="true" className="block text-xs text-slate-500 dark:text-slate-400">Overnight</span>
              <span className="mt-1 block font-mono-tabular text-sm font-semibold text-slate-900 dark:text-white">
                {formatTemp(selectedDay.tempNightC, unit)}
              </span>
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
            <div className="flex items-center justify-between">
              <dt data-muted="true" className="text-slate-500 dark:text-slate-400">Precipitation</dt>
              <dd className="font-mono-tabular font-medium text-slate-900 dark:text-white">
                {selectedDay.precipProb}% ({selectedDay.precipMm} mm)
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt data-muted="true" className="text-slate-500 dark:text-slate-400">Humidity</dt>
              <dd className="font-mono-tabular font-medium text-slate-900 dark:text-white">
                {selectedDay.humidity}%
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt data-muted="true" className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                <Wind className="h-3 w-3" aria-hidden="true" />
                Max Wind
              </dt>
              <dd className="font-mono-tabular font-medium text-slate-900 dark:text-white">
                {selectedWind.value} {selectedWind.unitLabel}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt data-muted="true" className="text-slate-500 dark:text-slate-400">Pressure / UV</dt>
              <dd className="font-mono-tabular font-medium text-slate-900 dark:text-white">
                {selectedPressure.value} {selectedPressure.unitLabel} · UV {selectedDay.uvIndex}
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  );
};

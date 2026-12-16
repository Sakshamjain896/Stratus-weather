import React, { useEffect, useRef, useState } from 'react';
import { Accessibility, Moon, Search, Sun, X } from 'lucide-react';
import type { GeocodeResult, TempUnit, ThemeMode } from '../types/weather';
import { PWAInstallButton } from './PWAInstallButton';

interface WorkspaceToolbarProps {
  unit: TempUnit;
  onUnitChange: (unit: TempUnit) => void;
  themeMode: ThemeMode;
  resolvedDark: boolean;
  onToggleTheme: () => void;
  onSelectSearchResult: (result: GeocodeResult) => void;
  onOpenAccessibility: () => void;
  highContrastActive: boolean;
}

export const WorkspaceToolbar: React.FC<WorkspaceToolbarProps> = ({
  unit,
  onUnitChange,
  resolvedDark,
  onToggleTheme,
  onSelectSearchResult,
  onOpenAccessibility,
  highContrastActive,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as { results: GeocodeResult[] };
          setResults(data.results ?? []);
          setActiveIndex(data.results?.length ? 0 : -1);
          setOpen(true);
        }
      } catch {
        // Ignore abort / offline errors gracefully
      } finally {
        setLoading(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const choose = (item: GeocodeResult) => {
    onSelectSearchResult(item);
    setQuery('');
    setResults([]);
    setOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault();
      choose(results[activeIndex]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <section
      aria-label="Forecast controls and city search"
      className="border-b border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-900/50"
    >
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
        {/* City Search Combobox */}
        <div ref={containerRef} className="relative w-full md:max-w-md">
          <label htmlFor="city-search-input" className="sr-only">
            Search for a city or region
          </label>
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400 dark:text-slate-500"
              aria-hidden="true"
            />
            <input
              id="city-search-input"
              type="text"
              role="combobox"
              aria-expanded={open && results.length > 0}
              aria-controls="city-search-listbox"
              aria-autocomplete="list"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              onFocus={() => {
                if (results.length > 0) setOpen(true);
              }}
              onKeyDown={handleKeyDown}
              placeholder="Search city (e.g. Tokyo, London, Denver)..."
              className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white pl-9 pr-9 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setResults([]);
                  setOpen(false);
                }}
                aria-label="Clear city search"
                className="absolute right-2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {open && query.trim().length >= 2 && (
            <ul
              id="city-search-listbox"
              role="listbox"
              className="absolute left-0 right-0 top-full z-40 mt-1.5 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
            >
              {loading ? (
                <li className="px-3.5 py-2.5 text-sm text-slate-500 dark:text-slate-400">
                  Searching locations...
                </li>
              ) : results.length === 0 ? (
                <li className="px-3.5 py-2.5 text-sm text-slate-500 dark:text-slate-400">
                  No matching cities found for &ldquo;{query.trim()}&rdquo;.
                </li>
              ) : (
                results.map((item, idx) => (
                  <li key={`${item.name}-${item.lat}-${item.lon}`} role="option" aria-selected={idx === activeIndex}>
                    <button
                      type="button"
                      onClick={() => choose(item)}
                      className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left text-sm transition-colors ${
                        idx === activeIndex
                          ? 'bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-200'
                          : 'text-slate-800 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="font-medium">
                        {item.name}
                        {item.region ? `, ${item.region}` : ''}
                      </span>
                      <span className="font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
                        {item.country} · {item.lat.toFixed(2)}, {item.lon.toFixed(2)}
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          )}
        </div>

        {/* Utility Controls Row */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {/* Celsius / Fahrenheit Unit Toggle */}
          <div
            role="group"
            aria-label="Temperature unit"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-800 dark:bg-slate-950"
          >
            <button
              type="button"
              onClick={() => onUnitChange('C')}
              aria-pressed={unit === 'C'}
              className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                unit === 'C'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              °C
            </button>
            <button
              type="button"
              onClick={() => onUnitChange('F')}
              aria-pressed={unit === 'F'}
              className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                unit === 'F'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              °F
            </button>
          </div>

          {/* Dark Mode Toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={resolvedDark ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-pressed={resolvedDark}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {resolvedDark ? (
              <>
                <Sun className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                <span>Light</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-slate-600 shrink-0" aria-hidden="true" />
                <span>Dark</span>
              </>
            )}
          </button>

          {/* Accessibility & Offline Settings Drawer Trigger */}
          <button
            type="button"
            onClick={onOpenAccessibility}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              highContrastActive
                ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-400 dark:bg-blue-950/60 dark:text-blue-200'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Accessibility className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Accessibility &amp; Offline</span>
          </button>

          <PWAInstallButton compact />
        </div>
      </div>
    </section>
  );
};

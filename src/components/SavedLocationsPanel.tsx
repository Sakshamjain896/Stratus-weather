import React from 'react';
import { Bookmark, MapPin, Trash2 } from 'lucide-react';
import type { SavedLocation, TempUnit, WeatherDataPayload } from '../types/weather';
import { formatTemp } from '../utils/weatherMath';
import { WeatherIcon } from './WeatherIcon';

interface SavedLocationsPanelProps {
  locations: SavedLocation[];
  activeLocationId: string;
  cachedByKey: Record<string, WeatherDataPayload>;
  unit: TempUnit;
  onSelectLocation: (loc: SavedLocation) => void;
  onRemoveLocation: (id: string) => void;
  onSaveCurrentLocation: () => void;
  isCurrentSaved: boolean;
  currentLocationName: string;
}

export const SavedLocationsPanel: React.FC<SavedLocationsPanelProps> = ({
  locations,
  activeLocationId,
  cachedByKey,
  unit,
  onSelectLocation,
  onRemoveLocation,
  onSaveCurrentLocation,
  isCurrentSaved,
  currentLocationName,
}) => {
  return (
    <aside
      aria-labelledby="saved-locations-heading"
      data-surface="panel"
      className="flex h-full flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div>
          <h2 id="saved-locations-heading" className="text-sm font-semibold text-slate-900 dark:text-white">
            Monitored Locations
          </h2>
          <p data-muted="true" className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Cached locally for offline access
          </p>
        </div>

        {!isCurrentSaved && (
          <button
            type="button"
            onClick={onSaveCurrentLocation}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <Bookmark className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Save {currentLocationName}</span>
          </button>
        )}
      </div>

      <ul className="divide-y divide-slate-200 dark:divide-slate-800 flex-1">
        {locations.map((loc) => {
          const isActive = loc.id === activeLocationId;
          const cacheKey = `${loc.lat.toFixed(2)},${loc.lon.toFixed(2)}`;
          const cached = cachedByKey[cacheKey];
          const hasAlerts = (cached?.alerts?.length ?? 0) > 0;

          return (
            <li key={loc.id} className="group flex items-center justify-between gap-2 px-3 py-2">
              <button
                type="button"
                onClick={() => onSelectLocation(loc)}
                aria-current={isActive ? 'location' : undefined}
                className={`flex flex-1 items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors min-h-[48px] ${
                  isActive
                    ? 'bg-blue-50 text-blue-950 dark:bg-blue-950/50 dark:text-white'
                    : 'text-slate-800 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {loc.isCurrentGps && (
                      <MapPin className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate text-sm font-medium">{loc.name}</span>
                  </div>
                  <p
                    data-muted="true"
                    className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400"
                  >
                    {loc.country}
                    {cached ? ` · ${cached.current.conditionLabel}` : ' · Tap to load'}
                    {hasAlerts ? ' · Alert active' : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {cached ? (
                    <>
                      <WeatherIcon code={cached.current.conditionCode} className="h-4 w-4" />
                      <span className="font-mono-tabular text-sm font-semibold text-slate-900 dark:text-white">
                        {formatTemp(cached.current.tempC, unit)}
                      </span>
                    </>
                  ) : (
                    <span className="font-mono-tabular text-xs text-slate-400 dark:text-slate-500">—</span>
                  )}
                </div>
              </button>

              {locations.length > 1 && (
                <button
                  type="button"
                  onClick={() => onRemoveLocation(loc.id)}
                  aria-label={`Remove ${loc.name} from monitored locations`}
                  className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-rose-400 min-h-[40px] min-w-[40px] flex items-center justify-center shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </aside>
  );
};

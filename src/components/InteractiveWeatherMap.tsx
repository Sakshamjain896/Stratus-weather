import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, Layers } from 'lucide-react';
import type { SavedLocation, TempUnit, WeatherDataPayload, WeatherMapLayer } from '../types/weather';
import { formatPressure, formatTemp, formatWindSpeed } from '../utils/weatherMath';

interface InteractiveWeatherMapProps {
  weather: WeatherDataPayload;
  savedLocations: SavedLocation[];
  cachedByKey: Record<string, WeatherDataPayload>;
  unit: TempUnit;
  resolvedDark: boolean;
  onMapSelectCoords: (lat: number, lon: number) => void;
}

const LAYER_CONFIG: Record<
  WeatherMapLayer,
  {
    label: string;
    gradient: string;
    stops: [string, string, string];
    accentColor: string;
  }
> = {
  precipitation_new: {
    label: 'Precipitation',
    gradient: 'linear-gradient(to right, #bae6fd, #38bdf8, #2563eb, #4338ca)',
    stops: ['0 mm', '5 mm', '20+ mm'],
    accentColor: '#2563eb',
  },
  temp_new: {
    label: 'Temperature',
    gradient: 'linear-gradient(to right, #3b82f6, #10b981, #f59e0b, #dc2626)',
    stops: ['Cold', 'Mild', 'Hot'],
    accentColor: '#d97706',
  },
  wind_new: {
    label: 'Wind',
    gradient: 'linear-gradient(to right, #cbd5e1, #38bdf8, #6366f1, #7c3aed)',
    stops: ['Calm', 'Breezy', 'Gale'],
    accentColor: '#0284c7',
  },
  clouds_new: {
    label: 'Clouds',
    gradient: 'linear-gradient(to right, #f8fafc, #cbd5e1, #64748b, #334155)',
    stops: ['0%', '50%', '100%'],
    accentColor: '#64748b',
  },
  pressure_new: {
    label: 'Pressure',
    gradient: 'linear-gradient(to right, #6366f1, #06b6d4, #f59e0b, #ef4444)',
    stops: ['980 hPa', '1013 hPa', '1040 hPa'],
    accentColor: '#0891b2',
  },
};

export const InteractiveWeatherMap: React.FC<InteractiveWeatherMapProps> = ({
  weather,
  savedLocations,
  cachedByKey,
  unit,
  resolvedDark,
  onMapSelectCoords,
}) => {
  const [activeLayer, setActiveLayer] = useState<WeatherMapLayer>('precipitation_new');
  const [opacity, setOpacity] = useState(0.68);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const baseTileRef = useRef<L.TileLayer | null>(null);
  const weatherTileRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onMapSelectCoords);

  onSelectRef.current = onMapSelectCoords;

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [weather.location.lat, weather.location.lon],
      zoom: 8,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    const overlayGroup = L.layerGroup().addTo(map);
    overlayGroupRef.current = overlayGroup;
    mapInstanceRef.current = map;

    map.on('click', (ev: L.LeafletMouseEvent) => {
      onSelectRef.current(Number(ev.latlng.lat.toFixed(4)), Number(ev.latlng.lng.toFixed(4)));
    });

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      baseTileRef.current = null;
      weatherTileRef.current = null;
      overlayGroupRef.current = null;
    };
  }, []);

  // Sync base map tiles with Light / Dark mode
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (baseTileRef.current) {
      map.removeLayer(baseTileRef.current);
    }

    const url = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

    baseTileRef.current = L.tileLayer(url, {
      maxZoom: 19,
      className: resolvedDark ? 'stratus-dark-map-tiles' : 'stratus-light-map-tiles',
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
  }, [resolvedDark]);

  // Sync proxied OpenWeatherMap weather radar tiles when OWM key is configured
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (weatherTileRef.current) {
      map.removeLayer(weatherTileRef.current);
      weatherTileRef.current = null;
    }

    if (weather.owmTilesAvailable) {
      weatherTileRef.current = L.tileLayer(`/api/tiles/${activeLayer}/{z}/{x}/{y}`, {
        maxZoom: 18,
        opacity,
        attribution: 'Weather tiles &copy; OpenWeatherMap',
      }).addTo(map);
    }
  }, [activeLayer, opacity, weather.owmTilesAvailable]);

  // Pan map smoothly when active location changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.setView([weather.location.lat, weather.location.lon], map.getZoom(), { animate: true });
  }, [weather.location.lat, weather.location.lon]);

  // Render station spatial field rings and safe DOM popups for saved locations + active station
  useEffect(() => {
    const group = overlayGroupRef.current;
    if (!group) return;
    group.clearLayers();

    const layerMeta = LAYER_CONFIG[activeLayer];
    const { lat, lon } = weather.location;

    // Spatial telemetry contour rings representing active layer intensity around the station
    const intensityFactor =
      activeLayer === 'precipitation_new'
        ? Math.max(0.25, (weather.daily[0]?.precipProb ?? 20) / 100)
        : activeLayer === 'clouds_new'
          ? Math.max(0.2, weather.current.cloudsPct / 100)
          : activeLayer === 'wind_new'
            ? Math.min(1, Math.max(0.25, weather.current.windSpeedMs / 18))
            : 0.6;

    const radii = [22000, 52000, 95000];
    radii.forEach((radius, idx) => {
      L.circle([lat, lon], {
        radius,
        color: layerMeta.accentColor,
        weight: idx === 0 ? 1.5 : 1,
        opacity: Math.max(0.18, opacity * (0.75 - idx * 0.2)),
        fillColor: layerMeta.accentColor,
        fillOpacity: Math.max(0.05, opacity * intensityFactor * (0.28 - idx * 0.08)),
        interactive: false,
      }).addTo(group);
    });

    // Plot active station marker using safe DOM nodes (no raw HTML string interpolation)
    const activeMarker = L.circleMarker([lat, lon], {
      radius: 8,
      color: '#ffffff',
      weight: 2.5,
      fillColor: '#2563eb',
      fillOpacity: 1,
    });

    const popupEl = document.createElement('div');
    popupEl.style.fontFamily = 'var(--font-sans)';
    popupEl.style.minWidth = '150px';

    const titleEl = document.createElement('div');
    titleEl.style.fontWeight = '600';
    titleEl.style.fontSize = '13px';
    titleEl.textContent = `${weather.location.name}, ${weather.location.country}`;

    const summaryEl = document.createElement('div');
    summaryEl.style.fontSize = '12px';
    summaryEl.style.marginTop = '4px';
    const wind = formatWindSpeed(weather.current.windSpeedMs, unit);
    const press = formatPressure(weather.current.pressureHpa, unit);
    summaryEl.textContent = `${formatTemp(weather.current.tempC, unit)} · ${weather.current.conditionLabel}`;

    const metaEl = document.createElement('div');
    metaEl.style.fontSize = '11px';
    metaEl.style.marginTop = '4px';
    metaEl.style.opacity = '0.75';
    metaEl.textContent = `Wind ${wind.value} ${wind.unitLabel} · ${press.value} ${press.unitLabel}`;

    popupEl.appendChild(titleEl);
    popupEl.appendChild(summaryEl);
    popupEl.appendChild(metaEl);

    activeMarker.bindPopup(popupEl);
    activeMarker.addTo(group);

    // Plot other saved locations as subtle selectable station markers
    for (const loc of savedLocations) {
      if (Math.abs(loc.lat - lat) < 0.05 && Math.abs(loc.lon - lon) < 0.05) continue;
      const cached = cachedByKey[`${loc.lat.toFixed(2)},${loc.lon.toFixed(2)}`];
      const marker = L.circleMarker([loc.lat, loc.lon], {
        radius: 6,
        color: resolvedDark ? '#0f172a' : '#ffffff',
        weight: 2,
        fillColor: '#64748b',
        fillOpacity: 0.9,
      });

      const tipEl = document.createElement('div');
      tipEl.style.fontSize = '12px';
      tipEl.textContent = cached
        ? `${loc.name}: ${formatTemp(cached.current.tempC, unit)}`
        : loc.name;
      marker.bindTooltip(tipEl, { direction: 'top' });
      marker.on('click', () => {
        onSelectRef.current(loc.lat, loc.lon);
      });
      marker.addTo(group);
    }
  }, [weather, activeLayer, opacity, savedLocations, cachedByKey, unit, resolvedDark]);

  const handleRecenter = () => {
    mapInstanceRef.current?.setView([weather.location.lat, weather.location.lon], 8, { animate: true });
  };

  const layerMeta = LAYER_CONFIG[activeLayer];

  return (
    <section
      id="radar-map"
      aria-labelledby="weather-map-heading"
      data-surface="panel"
      className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Header & Layer Controls */}
      <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
        <div>
          <h2 id="weather-map-heading" className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Interactive Weather Radar &amp; Map
          </h2>
          <p data-muted="true" className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Click anywhere on the map to inspect real-time weather conditions at those coordinates
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Weather map overlay layer"
            className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-800 dark:bg-slate-950"
          >
            {(Object.keys(LAYER_CONFIG) as WeatherMapLayer[]).map((layerKey) => (
              <button
                key={layerKey}
                type="button"
                role="tab"
                aria-selected={activeLayer === layerKey}
                onClick={() => setActiveLayer(layerKey)}
                className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeLayer === layerKey
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {LAYER_CONFIG[layerKey].label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleRecenter}
            aria-label={`Recenter map on ${weather.location.name}`}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Recenter</span>
          </button>
        </div>
      </div>

      {/* Map Viewport */}
      <div className="relative">
        <div
          ref={mapContainerRef}
          data-testid="interactive-weather-map"
          aria-label={`Interactive ${layerMeta.label.toLowerCase()} weather map centered on ${weather.location.name}`}
          className="h-[380px] sm:h-[430px] w-full"
        />
      </div>

      {/* Map Legend & Opacity Controls Footer */}
      <div className="flex flex-col gap-3 border-t border-slate-200 px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
            <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span data-testid="active-map-layer-label">{layerMeta.label} Layer</span>
          </span>
          <div className="flex items-center gap-2">
            <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
              {layerMeta.stops[0]}
            </span>
            <div
              className="h-2 w-28 sm:w-36 rounded-full"
              style={{ background: layerMeta.gradient }}
              aria-hidden="true"
            />
            <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
              {layerMeta.stops[2]}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <label
            htmlFor="map-overlay-opacity"
            className="text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap"
          >
            Overlay opacity
          </label>
          <input
            id="map-overlay-opacity"
            type="range"
            min="0.2"
            max="1"
            step="0.05"
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
            className="w-24 accent-blue-600"
          />
          <span className="w-9 text-right font-mono-tabular text-xs text-slate-600 dark:text-slate-300">
            {Math.round(opacity * 100)}%
          </span>
        </div>
      </div>
    </section>
  );
};

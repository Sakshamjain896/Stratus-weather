import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, Layers } from 'lucide-react';
import type { SavedLocation, TempUnit, WeatherDataPayload, WeatherMapLayer } from '../types/weather';
import { formatPressure, formatTemp, formatWindSpeed } from '../utils/weatherMath';

interface InteractiveWeatherMapProps {
  weather: WeatherDataPayload | null;
  location: SavedLocation;
  unit: TempUnit;
  resolvedDark: boolean;
  onMapSelectCoords: (lat: number, lon: number) => void;
}

interface MapWeatherPoint {
  lat: number;
  lon: number;
  time: string;
  temperatureC: number;
  precipitationMm: number;
  windSpeedMs: number;
  cloudCoverPct: number;
  pressureHpa: number;
}

const LAYER_CONFIG: Record<
  WeatherMapLayer,
  {
    label: string;
    gradient: string;
    domain: [number, number];
    colors: [string, string, string, string];
  }
> = {
  precipitation_new: {
    label: 'Precipitation',
    gradient: 'linear-gradient(to right, #bae6fd, #38bdf8, #2563eb, #4338ca)',
    domain: [0, 20],
    colors: ['#dbeafe', '#38bdf8', '#2563eb', '#6d28d9'],
  },
  temp_new: {
    label: 'Temperature',
    gradient: 'linear-gradient(to right, #3b82f6, #10b981, #f59e0b, #dc2626)',
    domain: [-10, 40],
    colors: ['#2563eb', '#10b981', '#f59e0b', '#dc2626'],
  },
  wind_new: {
    label: 'Wind',
    gradient: 'linear-gradient(to right, #cbd5e1, #38bdf8, #6366f1, #7c3aed)',
    domain: [0, 30],
    colors: ['#cbd5e1', '#38bdf8', '#6366f1', '#7c3aed'],
  },
  clouds_new: {
    label: 'Clouds',
    gradient: 'linear-gradient(to right, #f8fafc, #cbd5e1, #64748b, #334155)',
    domain: [0, 100],
    colors: ['#f8fafc', '#cbd5e1', '#64748b', '#334155'],
  },
  pressure_new: {
    label: 'Pressure',
    gradient: 'linear-gradient(to right, #6366f1, #06b6d4, #f59e0b, #ef4444)',
    domain: [970, 1040],
    colors: ['#6366f1', '#06b6d4', '#f59e0b', '#ef4444'],
  },
};

function getLayerValue(point: MapWeatherPoint, layer: WeatherMapLayer): number {
  switch (layer) {
    case 'precipitation_new': return point.precipitationMm;
    case 'temp_new': return point.temperatureC;
    case 'wind_new': return point.windSpeedMs;
    case 'clouds_new': return point.cloudCoverPct;
    case 'pressure_new': return point.pressureHpa;
  }
}

function formatLayerValue(value: number, layer: WeatherMapLayer, unit: TempUnit): string {
  if (layer === 'temp_new') return formatTemp(value, unit);
  if (layer === 'wind_new') {
    const wind = formatWindSpeed(value, unit);
    return `${wind.value} ${wind.unitLabel}`;
  }
  if (layer === 'pressure_new') {
    const pressure = formatPressure(value, unit);
    return `${pressure.value} ${pressure.unitLabel}`;
  }
  if (layer === 'clouds_new') return `${Math.round(value)}%`;
  return `${value.toFixed(1)} mm`;
}

function colorAtValue(value: number, layer: WeatherMapLayer): string {
  const { domain, colors } = LAYER_CONFIG[layer];
  const progress = Math.max(0, Math.min(0.9999, (value - domain[0]) / (domain[1] - domain[0]))) * 3;
  const index = Math.floor(progress);
  const fraction = progress - index;
  const start = colors[index].match(/[\da-f]{2}/gi)!.map((part) => parseInt(part, 16));
  const end = colors[index + 1].match(/[\da-f]{2}/gi)!.map((part) => parseInt(part, 16));
  const rgb = start.map((channel, i) => Math.round(channel + (end[i] - channel) * fraction));
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

export const InteractiveWeatherMap: React.FC<InteractiveWeatherMapProps> = ({
  weather,
  location,
  unit,
  resolvedDark,
  onMapSelectCoords,
}) => {
  const mapLocation = weather?.location ?? location;
  const [activeLayer, setActiveLayer] = useState<WeatherMapLayer>('temp_new');
  const [opacity, setOpacity] = useState(0.68);
  const [gridPoints, setGridPoints] = useState<MapWeatherPoint[]>([]);
  const [gridBounds, setGridBounds] = useState<L.LatLngBounds | null>(null);
  const [gridLoading, setGridLoading] = useState(true);
  const [gridUpdatedAt, setGridUpdatedAt] = useState('');
  const [gridError, setGridError] = useState(false);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const baseTileRef = useRef<L.TileLayer | null>(null);
  const weatherTileRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onMapSelectCoords);
  const mapReadoutRef = useRef({ points: gridPoints, layer: activeLayer, unit });

  onSelectRef.current = onMapSelectCoords;
  mapReadoutRef.current = { points: gridPoints, layer: activeLayer, unit };

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [mapLocation.lat, mapLocation.lon],
      zoom: 8,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    const overlayGroup = L.layerGroup().addTo(map);
    overlayGroupRef.current = overlayGroup;
    mapInstanceRef.current = map;

    map.on('click', (ev: L.LeafletMouseEvent) => {
      const { points, layer, unit: currentUnit } = mapReadoutRef.current;
      if (points.length > 0) {
        const nearest = points.reduce((best, point) => {
          const bestDistance = (best.lat - ev.latlng.lat) ** 2 + (best.lon - ev.latlng.lng) ** 2;
          const pointDistance = (point.lat - ev.latlng.lat) ** 2 + (point.lon - ev.latlng.lng) ** 2;
          return pointDistance < bestDistance ? point : best;
        });
        const popupContent = document.createElement('div');
        popupContent.style.fontFamily = 'var(--font-sans)';
        popupContent.style.fontSize = '12px';
        popupContent.style.fontWeight = '600';
        popupContent.textContent = `${LAYER_CONFIG[layer].label}: ${formatLayerValue(
          getLayerValue(nearest, layer), layer, currentUnit
        )} · ${nearest.time} UTC`;
        L.popup().setLatLng(ev.latlng).setContent(popupContent).openOn(map);
      }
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

  // Keep the optional OpenWeatherMap raster overlay when a key is configured.
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (weatherTileRef.current) {
      map.removeLayer(weatherTileRef.current);
      weatherTileRef.current = null;
    }

    if (weather?.owmTilesAvailable) {
      weatherTileRef.current = L.tileLayer(`/api/tiles/${activeLayer}/{z}/{x}/{y}`, {
        maxZoom: 18,
        opacity,
        attribution: 'Weather tiles &copy; OpenWeatherMap',
      }).addTo(map);
    }
  }, [activeLayer, opacity, weather?.owmTilesAvailable]);

  // Pan map smoothly when active location changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.setView([mapLocation.lat, mapLocation.lon], map.getZoom(), { animate: true });
  }, [mapLocation.lat, mapLocation.lon]);

  // Fetch a grid of current model values over the visible map area. This gives
  // every map layer real values even when OpenWeatherMap tiles are not enabled.
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    let timer: number | undefined;
    let controller: AbortController | undefined;
    const loadGrid = async () => {
      controller?.abort();
      const requestController = new AbortController();
      controller = requestController;
      const bounds = map.getBounds();
      const requestedBounds = L.latLngBounds(bounds.getSouthWest(), bounds.getNorthEast());
      const rowCount = 7;
      const colCount = 7;
      const latitudes: number[] = [];
      const longitudes: number[] = [];
      for (let row = 0; row < rowCount; row += 1) {
        const lat = bounds.getSouth() + ((bounds.getNorth() - bounds.getSouth()) * row) / (rowCount - 1);
        for (let col = 0; col < colCount; col += 1) {
          latitudes.push(Number(lat.toFixed(3)));
          longitudes.push(Number((bounds.getWest() + ((bounds.getEast() - bounds.getWest()) * col) / (colCount - 1)).toFixed(3)));
        }
      }

      setGridLoading(true);
      try {
        const params = new URLSearchParams({
          latitudes: latitudes.join(','),
          longitudes: longitudes.join(','),
        });
        const response = await fetch(`/api/weather-grid?${params}`, {
          cache: 'no-store',
          signal: requestController.signal,
        });
        if (!response.ok) throw new Error('Weather grid request failed');
        const data = (await response.json()) as { points: MapWeatherPoint[] };
        setGridPoints(data.points);
        setGridBounds(requestedBounds);
        setGridUpdatedAt(data.points[0]?.time ?? '');
        setGridError(false);
      } catch {
        if (!requestController.signal.aborted) setGridError(true);
      } finally {
        if (!requestController.signal.aborted) setGridLoading(false);
      }
    };

    const scheduleGridLoad = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => void loadGrid(), 450);
    };
    map.on('moveend zoomend', scheduleGridLoad);
    void loadGrid();
    const refresh = window.setInterval(() => void loadGrid(), 10 * 60 * 1000);

    return () => {
      map.off('moveend zoomend', scheduleGridLoad);
      if (timer) window.clearTimeout(timer);
      window.clearInterval(refresh);
      controller?.abort();
    };
  }, [mapLocation.lat, mapLocation.lon]);

  // Render a smoothly interpolated weather field and the active station
  useEffect(() => {
    const group = overlayGroupRef.current;
    if (!group) return;
    group.clearLayers();

    const layerMeta = LAYER_CONFIG[activeLayer];
    const { lat, lon } = mapLocation;

    if (gridPoints.length === 49 && gridBounds) {
      const gridSize = 256;
      const gridWidth = 7;
      const canvas = document.createElement('canvas');
      canvas.width = gridSize;
      canvas.height = gridSize;
      const context = canvas.getContext('2d');
      if (context) {
        const pixels = context.createImageData(gridSize, gridSize);
        const { domain } = layerMeta;
        for (let y = 0; y < gridSize; y += 1) {
          const gridY = (y / (gridSize - 1)) * (gridWidth - 1);
          const y0 = Math.floor(gridY);
          const y1 = Math.min(gridWidth - 1, y0 + 1);
          const fy = gridY - y0;
          for (let x = 0; x < gridSize; x += 1) {
            const gridX = (x / (gridSize - 1)) * (gridWidth - 1);
            const x0 = Math.floor(gridX);
            const x1 = Math.min(gridWidth - 1, x0 + 1);
            const fx = gridX - x0;
            const valueAt = (row: number, col: number) => getLayerValue(gridPoints[row * gridWidth + col], activeLayer);
            const top = valueAt(y0, x0) * (1 - fx) + valueAt(y0, x1) * fx;
            const bottom = valueAt(y1, x0) * (1 - fx) + valueAt(y1, x1) * fx;
            const value = top * (1 - fy) + bottom * fy;
            const hex = colorAtValue(value, activeLayer);
            const pixel = (y * gridSize + x) * 4;
            pixels.data[pixel] = parseInt(hex.slice(1, 3), 16);
            pixels.data[pixel + 1] = parseInt(hex.slice(3, 5), 16);
            pixels.data[pixel + 2] = parseInt(hex.slice(5, 7), 16);
            const coverage = activeLayer === 'precipitation_new'
              ? Math.max(0, Math.min(1, value / Math.max(1, domain[1])))
              : 0.72;
            pixels.data[pixel + 3] = Math.round(210 * coverage);
          }
        }
        context.putImageData(pixels, 0, 0);
        L.imageOverlay(canvas.toDataURL(), gridBounds, {
          opacity,
          interactive: false,
          className: 'stratus-weather-gradient',
        }).addTo(group);
      }
    }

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
    titleEl.textContent = `${mapLocation.name}, ${mapLocation.country}`;
    popupEl.appendChild(titleEl);
    if (weather) {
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
      popupEl.appendChild(summaryEl);
      popupEl.appendChild(metaEl);
    } else {
      const statusEl = document.createElement('div');
      statusEl.style.fontSize = '12px';
      statusEl.style.marginTop = '4px';
      statusEl.textContent = 'Weather readings are temporarily unavailable.';
      popupEl.appendChild(statusEl);
    }

    activeMarker.bindPopup(popupEl);
    activeMarker.addTo(group);

  }, [weather, mapLocation, activeLayer, opacity, unit, resolvedDark, gridPoints, gridBounds]);

  const handleRecenter = () => {
    mapInstanceRef.current?.setView([mapLocation.lat, mapLocation.lon], 8, { animate: true });
  };

  const layerMeta = LAYER_CONFIG[activeLayer];
  const layerValues = gridPoints.map((point) => getLayerValue(point, activeLayer));
  const sortedLayerValues = [...layerValues].sort((a, b) => a - b);
  const legendValues = sortedLayerValues.length
    ? [sortedLayerValues[0], sortedLayerValues[Math.floor(sortedLayerValues.length / 2)], sortedLayerValues[sortedLayerValues.length - 1]]
    : [layerMeta.domain[0], (layerMeta.domain[0] + layerMeta.domain[1]) / 2, layerMeta.domain[1]];
  const gridStatus = gridError
    ? gridPoints.length === 0
      ? 'Map values unavailable'
      : `Update failed · last ${gridUpdatedAt.slice(11, 16)} UTC`
    : gridLoading
      ? gridPoints.length === 0
        ? 'Loading map values…'
        : `Updating · last ${gridUpdatedAt.slice(11, 16)} UTC`
      : gridUpdatedAt
        ? activeLayer === 'precipitation_new' && layerValues.every((value) => value === 0)
          ? `No precipitation · updated ${gridUpdatedAt.slice(11, 16)} UTC`
          : `Updated ${gridUpdatedAt.slice(11, 16)} UTC`
        : 'Waiting for map values';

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
            Interactive Weather Map &amp; Live Grid
          </h2>
          <p data-muted="true" className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Smooth colors show the latest Open-Meteo values. Click the map to see a reading.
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
            aria-label={`Recenter map on ${mapLocation.name}`}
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
          aria-label={`Interactive ${layerMeta.label.toLowerCase()} weather map centered on ${mapLocation.name}`}
          className="h-[380px] sm:h-[430px] w-full"
        />
      </div>

      {/* Map Legend & Opacity Controls Footer */}
      <div className="flex flex-col gap-3 border-t border-slate-200 px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
            <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span data-testid="active-map-layer-label">{layerMeta.label} · Open-Meteo</span>
          </span>
          <div className="flex items-center gap-2">
            <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
              {formatLayerValue(legendValues[0], activeLayer, unit)}
            </span>
            <div
              className="h-2 w-28 sm:w-36 rounded-full"
              style={{ background: layerMeta.gradient }}
              aria-hidden="true"
            />
            <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
              {formatLayerValue(legendValues[2], activeLayer, unit)}
            </span>
          </div>
          <span role="status" className="text-[11px] text-slate-500 dark:text-slate-400">
            {gridStatus}
          </span>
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

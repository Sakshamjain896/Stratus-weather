(() => {
  const canvas = document.getElementById('offline-weather-canvas');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');

  let geojson = null;
  const mapState = {
    centerLon: 76.594,
    centerLat: 30.483,
    zoom: 3.2, // degrees-per-pixel inverse scale factor
    dragging: false,
    lastX: 0,
    lastY: 0,
    layer: 'coverage', // coverage | temp | hum | pressure | wind
    stations: [],
    targetLocation: null,
    stationSelection: null,
    unit: 'C',
  };

  function cssVar(name, fallback) {
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.max(320, Math.round(rect.width * dpr));
    const targetH = Math.max(260, Math.round(rect.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    return { w: rect.width, h: rect.height, dpr };
  }

  function project(lon, lat, w, h) {
    const pxPerDeg = Math.min(w, h) / (130 / mapState.zoom);
    return {
      x: w / 2 + (lon - mapState.centerLon) * pxPerDeg,
      y: h / 2 - (lat - mapState.centerLat) * pxPerDeg * 1.12,
    };
  }

  function drawPolygons(w, h, fillCol, strokeCol, regionFill, regionStroke) {
    if (!geojson || !geojson.features) return;
    geojson.features.forEach((feat) => {
      const geom = feat.geometry;
      if (!geom) return;
      const kind = (feat.properties && feat.properties.kind) || 'continent';
      const rings = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
      rings.forEach((poly) => {
        poly.forEach((ring) => {
          ctx.beginPath();
          ring.forEach(([lon, lat], idx) => {
            const p = project(lon, lat, w, h);
            if (idx === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          });
          ctx.closePath();
          if (kind === 'region') {
            ctx.fillStyle = regionFill;
            ctx.strokeStyle = regionStroke;
            ctx.lineWidth = 1.4;
          } else if (kind === 'country') {
            ctx.fillStyle = fillCol;
            ctx.strokeStyle = regionStroke;
            ctx.lineWidth = 1.3;
          } else {
            ctx.fillStyle = fillCol;
            ctx.strokeStyle = strokeCol;
            ctx.lineWidth = 1.0;
          }
          ctx.fill();
          ctx.stroke();
        });
      });
    });
  }

  function drawWindArrow(x, y, deg, speedMs, color) {
    const rad = ((deg - 90) * Math.PI) / 180;
    const len = Math.max(12, Math.min(34, 10 + speedMs * 3.5));
    const ex = x + Math.cos(rad) * len;
    const ey = y + Math.sin(rad) * len;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - Math.cos(rad - 0.5) * 6, ey - Math.sin(rad - 0.5) * 6);
    ctx.lineTo(ex - Math.cos(rad + 0.5) * 6, ey - Math.sin(rad + 0.5) * 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function fmtTempSimple(c) {
    if (c === null || c === undefined) return '—';
    const v = mapState.unit === 'F' ? (c * 9) / 5 + 32 : c;
    return `${Math.round(v)}°${mapState.unit}`;
  }

  function drawMap() {
    const { w, h, dpr } = resizeCanvas();
    ctx.save();
    ctx.scale(dpr, dpr);

    const ocean = cssVar('--surface-subtle', '#f1f5f9');
    const land = cssVar('--surface', '#ffffff');
    const border = cssVar('--border-strong', '#cbd5e1');
    const textMain = cssVar('--text', '#0f172a');
    const textMuted = cssVar('--text-muted', '#64748b');
    const accent = cssVar('--accent', '#2563eb');

    ctx.fillStyle = ocean;
    ctx.fillRect(0, 0, w, h);

    // Lat/Lon Graticule
    ctx.strokeStyle = border;
    ctx.lineWidth = 0.6;
    ctx.globalAlpha = 0.45;
    for (let lon = -180; lon <= 180; lon += 15) {
      const p1 = project(lon, 85, w, h);
      const p2 = project(lon, -75, w, h);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }
    for (let lat = -60; lat <= 75; lat += 15) {
      const p1 = project(-180, lat, w, h);
      const p2 = project(180, lat, w, h);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    drawPolygons(w, h, land, border, 'rgba(37, 99, 235, 0.12)', accent);

    const locatedStations = mapState.stations.filter((s) => s.lat !== null && s.lon !== null);
    const unlocatedStations = mapState.stations.filter((s) => s.lat === null || s.lon === null);

    // Spatial interpolation notice / field only when >= 3 located stations exist
    if (locatedStations.length >= 3 && ['temp', 'hum', 'pressure'].includes(mapState.layer)) {
      locatedStations.forEach((st) => {
        const p = project(st.lon, st.lat, w, h);
        const grad = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, 70);
        const col = mapState.layer === 'temp' ? 'rgba(217,119,6,0.22)' : 'rgba(37,99,235,0.20)';
        grad.addColorStop(0, col);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 70, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Draw located stations
    locatedStations.forEach((st) => {
      const p = project(st.lon, st.lat, w, h);
      // Coverage radius (~250 km ≈ 2.25 deg)
      const edge = project(st.lon + 2.25, st.lat, w, h);
      const rPx = Math.max(18, Math.abs(edge.x - p.x));

      ctx.beginPath();
      ctx.arc(p.x, p.y, rPx, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(4, 120, 87, 0.10)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(4, 120, 87, 0.55)';
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.setLineDash([]);

      if (mapState.layer === 'wind' && st.latestWindDeg !== null && st.latestWindMs !== null) {
        drawWindArrow(p.x, p.y, st.latestWindDeg, st.latestWindMs, '#d97706');
      }

      ctx.beginPath();
      ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#047857';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      let valTxt = `${st.stationName}`;
      if (mapState.layer === 'temp') valTxt = `${st.stationName}: ${fmtTempSimple(st.latestTempC)}`;
      else if (mapState.layer === 'hum') valTxt = `${st.stationName}: ${st.latestHum !== null ? st.latestHum.toFixed(0) + '%' : '—'}`;
      else if (mapState.layer === 'pressure') valTxt = `${st.stationName}: ${st.latestPressureHpa !== null ? Math.round(st.latestPressureHpa) + ' hPa' : '—'}`;
      else if (mapState.layer === 'coverage') valTxt = `${st.stationName} (Q:${Math.round(st.qualityScore || 0)})`;

      ctx.fillStyle = textMain;
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.fillText(valTxt, p.x + 8, p.y + 4);
    });

    // Draw target location marker & coverage status
    if (mapState.targetLocation && mapState.targetLocation.found) {
      const loc = mapState.targetLocation;
      const tp = project(loc.lon, loc.lat, w, h);
      const isSupported = Boolean(mapState.stationSelection && mapState.stationSelection.supported);
      const markerCol = isSupported ? accent : '#e11d48';

      if (isSupported && mapState.stationSelection.selectedStation) {
        const sel = mapState.stationSelection.selectedStation;
        const sp = project(sel.lon, sel.lat, w, h);
        ctx.beginPath();
        ctx.moveTo(tp.x, tp.y);
        ctx.lineTo(sp.x, sp.y);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.8;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.beginPath();
        ctx.arc(tp.x, tp.y, 26, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(225, 29, 72, 0.55)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.beginPath();
      ctx.arc(tp.x, tp.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = markerCol;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = markerCol;
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.fillText(
        `${loc.name} (${isSupported ? 'Covered' : 'Insufficient Coverage'})`,
        tp.x + 10,
        tp.y - 6
      );
    }

    // Bottom info bar
    const interpNote = locatedStations.length < 3
      ? `Located stations: ${locatedStations.length} · Unlocated CSVs: ${unlocatedStations.length} · Spatial interpolation disabled (requires >=3 located stations)`
      : `Located stations: ${locatedStations.length} · Spatial layer: ${mapState.layer.toUpperCase()}`;

    ctx.fillStyle = land;
    ctx.globalAlpha = 0.9;
    ctx.fillRect(10, h - 30, w - 20, 22);
    ctx.globalAlpha = 1;
    ctx.fillStyle = textMuted;
    ctx.font = '500 11px ui-monospace, monospace';
    ctx.fillText(interpNote, 18, h - 15);

    ctx.restore();
  }

  function setMapState(opts) {
    if (opts.stations) mapState.stations = opts.stations;
    if (opts.targetLocation !== undefined) mapState.targetLocation = opts.targetLocation;
    if (opts.stationSelection !== undefined) mapState.stationSelection = opts.stationSelection;
    if (opts.unit) mapState.unit = opts.unit;
    if (opts.centerOnTarget && mapState.targetLocation && mapState.targetLocation.found) {
      mapState.centerLat = mapState.targetLocation.lat;
      mapState.centerLon = mapState.targetLocation.lon;
    }
    drawMap();
  }

  window.StratusOfflineMap = { setMapState, drawMap };

  // Wire map buttons
  document.querySelectorAll('.map-layer-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      mapState.layer = btn.dataset.layer || 'coverage';
      document.querySelectorAll('.map-layer-btn').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      drawMap();
    });
  });

  const btnIn = document.getElementById('btn-map-zoom-in');
  const btnOut = document.getElementById('btn-map-zoom-out');
  const btnCenter = document.getElementById('btn-map-center');
  if (btnIn) btnIn.addEventListener('click', () => { mapState.zoom = Math.min(18, mapState.zoom * 1.35); drawMap(); });
  if (btnOut) btnOut.addEventListener('click', () => { mapState.zoom = Math.max(0.5, mapState.zoom / 1.35); drawMap(); });
  if (btnCenter) {
    btnCenter.addEventListener('click', () => {
      if (mapState.targetLocation && mapState.targetLocation.found) {
        mapState.centerLat = mapState.targetLocation.lat;
        mapState.centerLon = mapState.targetLocation.lon;
        mapState.zoom = 4.0;
      } else {
        mapState.centerLat = 30.4833;
        mapState.centerLon = 76.5940;
        mapState.zoom = 2.8;
      }
      drawMap();
    });
  }

  canvas.addEventListener('mousedown', (e) => {
    mapState.dragging = true;
    mapState.lastX = e.clientX;
    mapState.lastY = e.clientY;
  });
  window.addEventListener('mousemove', (e) => {
    if (!mapState.dragging) return;
    const rect = canvas.getBoundingClientRect();
    const pxPerDeg = Math.min(rect.width, rect.height) / (130 / mapState.zoom);
    mapState.centerLon -= (e.clientX - mapState.lastX) / pxPerDeg;
    mapState.centerLat += (e.clientY - mapState.lastY) / (pxPerDeg * 1.12);
    mapState.lastX = e.clientX;
    mapState.lastY = e.clientY;
    drawMap();
  });
  window.addEventListener('mouseup', () => { mapState.dragging = false; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    mapState.zoom = e.deltaY < 0 ? Math.min(18, mapState.zoom * 1.18) : Math.max(0.5, mapState.zoom / 1.18);
    drawMap();
  }, { passive: false });

  window.addEventListener('resize', drawMap);
  new MutationObserver(drawMap).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  fetch('/data/geo/world_india_land.geojson')
    .then((r) => r.json())
    .then((gj) => { geojson = gj; drawMap(); })
    .catch(() => { drawMap(); });
})();

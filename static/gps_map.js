(() => {
  const canvas = document.getElementById('gps-map-canvas');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');

  const btnStart = document.getElementById('btn-gps-start');
  const btnStop = document.getElementById('btn-gps-stop');
  const btnCenter = document.getElementById('btn-gps-center');
  const btnClear = document.getElementById('btn-gps-clear');
  const btnDemo = document.getElementById('btn-gps-demo');
  const btnZoomIn = document.getElementById('btn-gps-zoom-in');
  const btnZoomOut = document.getElementById('btn-gps-zoom-out');
  const statusPill = document.getElementById('gps-status-pill');
  const hintEl = document.getElementById('gps-overlay-hint');

  const gpsState = {
    watchId: null,
    demoTimer: null,
    tracing: false,
    demoActive: false,
    points: [], // { lat, lon, accuracy, speed, heading, altitude, ts }
    centerLat: 26.9124,
    centerLon: 75.7873,
    metersPerPx: 4.0, // zoom scale: ~500m per 125px
    panOffsetPxX: 0,
    panOffsetPxY: 0,
    dragging: false,
    lastMouseX: 0,
    lastMouseY: 0,
    totalDistM: 0,
    pulsePhase: 0,
  };

  const EARTH_R = 6371000;

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLon = (lon2 - lon1) * toRad;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function bearingDeg(lat1, lon1, lat2, lon2) {
    const toRad = Math.PI / 180;
    const y = Math.sin((lon2 - lon1) * toRad) * Math.cos(lat2 * toRad);
    const x =
      Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) -
      Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos((lon2 - lon1) * toRad);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  function compassDir(deg) {
    const d = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return d[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
  }

  function latLonToCanvas(lat, lon, w, h) {
    const cosLat = Math.max(0.2, Math.cos((gpsState.centerLat * Math.PI) / 180));
    const dxMeters = ((lon - gpsState.centerLon) * Math.PI / 180) * EARTH_R * cosLat;
    const dyMeters = ((lat - gpsState.centerLat) * Math.PI / 180) * EARTH_R;
    return {
      x: w / 2 + gpsState.panOffsetPxX + dxMeters / gpsState.metersPerPx,
      y: h / 2 + gpsState.panOffsetPxY - dyMeters / gpsState.metersPerPx,
    };
  }

  function cssVar(name, fallback) {
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  }

  function niceScaleMeters(targetM) {
    const steps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 25000, 50000];
    return steps.find((s) => s >= targetM) || 50000;
  }

  function updateReadout() {
    const last = gpsState.points[gpsState.points.length - 1];
    const nowTxt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    document.getElementById('gps-clock-val').textContent = nowTxt;

    const scaleM = niceScaleMeters(gpsState.metersPerPx * 110);
    if (scaleM >= 1000) {
      document.getElementById('gps-scale-val').textContent = (scaleM / 1000).toFixed(scaleM % 1000 === 0 ? 0 : 1);
      document.getElementById('gps-scale-unit').textContent = 'km';
    } else {
      document.getElementById('gps-scale-val').textContent = String(scaleM);
      document.getElementById('gps-scale-unit').textContent = 'm';
    }

    if (!last) {
      document.getElementById('gps-coords-val').textContent = '—';
      document.getElementById('gps-last-fix').textContent = 'Waiting for GPS fix';
      document.getElementById('gps-acc-val').textContent = '—';
      document.getElementById('gps-alt-sub').textContent = 'Altitude —';
      document.getElementById('gps-speed-val').textContent = '0.0';
      document.getElementById('gps-bearing-sub').textContent = 'Heading —';
      document.getElementById('gps-dist-val').textContent = '0';
      document.getElementById('gps-dist-unit').textContent = 'm';
      document.getElementById('gps-points-sub').textContent = '0 waypoints logged';
      return;
    }

    const ns = last.lat >= 0 ? 'N' : 'S';
    const ew = last.lon >= 0 ? 'E' : 'W';
    document.getElementById('gps-coords-val').textContent =
      `${Math.abs(last.lat).toFixed(4)}°${ns}, ${Math.abs(last.lon).toFixed(4)}°${ew}`;
    document.getElementById('gps-last-fix').textContent =
      `Last fix ${new Date(last.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    document.getElementById('gps-acc-val').textContent = last.accuracy ? `±${Math.round(last.accuracy)}` : '—';
    document.getElementById('gps-alt-sub').textContent =
      last.altitude !== null && last.altitude !== undefined ? `Alt ${Math.round(last.altitude)} m` : 'Altitude unavailable';

    const kmh = last.speed ? last.speed * 3.6 : 0;
    document.getElementById('gps-speed-val').textContent = kmh.toFixed(1);
    document.getElementById('gps-bearing-sub').textContent =
      last.heading !== null && last.heading !== undefined && !Number.isNaN(last.heading)
        ? `Heading ${Math.round(last.heading)}° (${compassDir(last.heading)})`
        : 'Heading stationary';

    if (gpsState.totalDistM >= 1000) {
      document.getElementById('gps-dist-val').textContent = (gpsState.totalDistM / 1000).toFixed(2);
      document.getElementById('gps-dist-unit').textContent = 'km';
    } else {
      document.getElementById('gps-dist-val').textContent = String(Math.round(gpsState.totalDistM));
      document.getElementById('gps-dist-unit').textContent = 'm';
    }
    document.getElementById('gps-points-sub').textContent = `${gpsState.points.length} waypoint${gpsState.points.length === 1 ? '' : 's'} logged`;
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.max(300, Math.round(rect.width * dpr));
    const targetH = Math.max(240, Math.round(rect.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    return { w: rect.width, h: rect.height, dpr };
  }

  function drawMap() {
    const { w, h, dpr } = resizeCanvas();
    ctx.save();
    ctx.scale(dpr, dpr);

    const bg = cssVar('--surface-subtle', '#f1f5f9');
    const surface = cssVar('--surface', '#ffffff');
    const border = cssVar('--border-strong', '#cbd5e1');
    const textMuted = cssVar('--text-muted', '#64748b');
    const textMain = cssVar('--text', '#0f172a');
    const accent = cssVar('--accent', '#2563eb');

    // Background fill
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Offline graticule grid aligned to center + pan
    const gridPx = 64;
    const offX = ((w / 2 + gpsState.panOffsetPxX) % gridPx + gridPx) % gridPx;
    const offY = ((h / 2 + gpsState.panOffsetPxY) % gridPx + gridPx) % gridPx;

    ctx.strokeStyle = border;
    ctx.lineWidth = 0.75;
    ctx.globalAlpha = 0.55;
    for (let x = offX; x < w; x += gridPx) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = offY; y < h; y += gridPx) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Range rings around latest point or center
    const anchor = gpsState.points.length
      ? latLonToCanvas(gpsState.points[gpsState.points.length - 1].lat, gpsState.points[gpsState.points.length - 1].lon, w, h)
      : { x: w / 2 + gpsState.panOffsetPxX, y: h / 2 + gpsState.panOffsetPxY };

    [60, 130, 210].forEach((r) => {
      ctx.beginPath();
      ctx.arc(anchor.x, anchor.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = border;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // Draw GPS trail polyline & waypoints
    if (gpsState.points.length > 0) {
      const coords = gpsState.points.map((pt) => latLonToCanvas(pt.lat, pt.lon, w, h));

      if (coords.length > 1) {
        ctx.beginPath();
        coords.forEach((c, idx) => {
          if (idx === 0) ctx.moveTo(c.x, c.y);
          else ctx.lineTo(c.x, c.y);
        });
        ctx.strokeStyle = accent;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();

        // Start marker
        ctx.beginPath();
        ctx.arc(coords[0].x, coords[0].y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#047857';
        ctx.fill();
        ctx.strokeStyle = surface;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Intermediate dots
      for (let i = 1; i < coords.length - 1; i += 1) {
        ctx.beginPath();
        ctx.arc(coords[i].x, coords[i].y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.fill();
      }

      // Current user accuracy halo + live pulsing marker
      const lastPt = gpsState.points[gpsState.points.length - 1];
      const lastXY = coords[coords.length - 1];
      const accRadius = Math.max(10, Math.min(140, (lastPt.accuracy || 18) / gpsState.metersPerPx));
      ctx.beginPath();
      ctx.arc(lastXY.x, lastXY.y, accRadius, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.14;
      ctx.fill();
      ctx.globalAlpha = 0.45;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;

      const pulseR = 9 + Math.sin(gpsState.pulsePhase) * 3;
      ctx.beginPath();
      ctx.arc(lastXY.x, lastXY.y, pulseR, 0, Math.PI * 2);
      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.4;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Heading cone/arrow if moving
      if (lastPt.heading !== null && lastPt.heading !== undefined && !Number.isNaN(lastPt.heading)) {
        const rad = ((lastPt.heading - 90) * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(lastXY.x + Math.cos(rad) * 16, lastXY.y + Math.sin(rad) * 16);
        ctx.lineTo(lastXY.x + Math.cos(rad + 2.4) * 7, lastXY.y + Math.sin(rad + 2.4) * 7);
        ctx.lineTo(lastXY.x + Math.cos(rad - 2.4) * 7, lastXY.y + Math.sin(rad - 2.4) * 7);
        ctx.closePath();
        ctx.fillStyle = '#d97706';
        ctx.fill();
      }

      // Center live dot
      ctx.beginPath();
      ctx.arc(lastXY.x, lastXY.y, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Compass rose (top-left)
    ctx.fillStyle = surface;
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(32, 32, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = textMain;
    ctx.font = '600 11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', 32, 22);
    ctx.fillStyle = textMuted;
    ctx.font = '500 9px "IBM Plex Mono", monospace';
    ctx.fillText('+', 32, 34);

    // Scale bar (bottom-left)
    const niceM = niceScaleMeters(gpsState.metersPerPx * 110);
    const barPx = Math.max(40, Math.min(180, niceM / gpsState.metersPerPx));
    const scaleLabel = niceM >= 1000 ? `${(niceM / 1000).toFixed(niceM % 1000 === 0 ? 0 : 1)} km` : `${niceM} m`;
    ctx.fillStyle = surface;
    ctx.globalAlpha = 0.88;
    ctx.fillRect(14, h - 38, barPx + 20, 24);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = textMain;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(24, h - 22);
    ctx.lineTo(24, h - 18);
    ctx.lineTo(24 + barPx, h - 18);
    ctx.lineTo(24 + barPx, h - 22);
    ctx.stroke();
    ctx.fillStyle = textMain;
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(scaleLabel, 24, h - 28);

    ctx.restore();
  }

  function pushWaypoint(lat, lon, accuracy = 15, speed = 0, heading = null, altitude = null) {
    const prev = gpsState.points[gpsState.points.length - 1];
    let computedHeading = heading;
    if (prev) {
      const dist = haversineMeters(prev.lat, prev.lon, lat, lon);
      if (dist >= 1.0) {
        gpsState.totalDistM += dist;
        if (computedHeading === null || computedHeading === undefined || Number.isNaN(computedHeading)) {
          computedHeading = bearingDeg(prev.lat, prev.lon, lat, lon);
        }
      }
    } else {
      gpsState.centerLat = lat;
      gpsState.centerLon = lon;
      gpsState.panOffsetPxX = 0;
      gpsState.panOffsetPxY = 0;
    }

    gpsState.points.push({
      lat,
      lon,
      accuracy,
      speed: speed || 0,
      heading: computedHeading,
      altitude,
      ts: Date.now(),
    });
    if (gpsState.points.length > 500) gpsState.points.shift();
    if (hintEl) hintEl.classList.add('hidden');
    updateReadout();
    drawMap();
  }

  function stopTracing() {
    if (gpsState.watchId !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(gpsState.watchId);
      gpsState.watchId = null;
    }
    if (gpsState.demoTimer !== null) {
      clearInterval(gpsState.demoTimer);
      gpsState.demoTimer = null;
    }
    gpsState.tracing = false;
    gpsState.demoActive = false;
    btnStart.classList.remove('hidden');
    btnStop.classList.add('hidden');
    statusPill.textContent = gpsState.points.length ? 'PAUSED' : 'READY';
    document.getElementById('gps-mode-sub').textContent = 'Geolocation API';
  }

  function startLiveGps() {
    stopTracing();
    if (!('geolocation' in navigator)) {
      statusPill.textContent = 'UNSUPPORTED';
      if (hintEl) {
        hintEl.textContent = 'Browser Geolocation API is unavailable here. Click "Demo Walk" to preview the offline trail.';
        hintEl.classList.remove('hidden');
      }
      return;
    }

    gpsState.tracing = true;
    btnStart.classList.add('hidden');
    btnStop.classList.remove('hidden');
    statusPill.textContent = '● TRACING LIVE';
    document.getElementById('gps-mode-sub').textContent = 'navigator.geolocation.watchPosition';

    gpsState.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const c = pos.coords;
        pushWaypoint(c.latitude, c.longitude, c.accuracy, c.speed, c.heading, c.altitude);
      },
      (err) => {
        statusPill.textContent = err.code === 1 ? 'PERMISSION DENIED' : 'GPS UNAVAILABLE';
        if (hintEl) {
          hintEl.textContent = err.code === 1
            ? 'Location permission denied. Allow location access or click "Demo Walk" to test the offline trail.'
            : 'Unable to acquire a GPS fix right now. Try "Demo Walk" to preview the offline trail.';
          hintEl.classList.remove('hidden');
        }
        btnStart.classList.remove('hidden');
        btnStop.classList.add('hidden');
        gpsState.tracing = false;
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  }

  function startDemoWalk() {
    stopTracing();
    gpsState.demoActive = true;
    btnStart.classList.add('hidden');
    btnStop.classList.remove('hidden');
    statusPill.textContent = '● DEMO TRAIL';
    document.getElementById('gps-mode-sub').textContent = 'Offline simulated GPS walk';

    let step = 0;
    const baseLat = gpsState.points.length ? gpsState.points[gpsState.points.length - 1].lat : 26.9124;
    const baseLon = gpsState.points.length ? gpsState.points[gpsState.points.length - 1].lon : 75.7873;
    let curLat = baseLat;
    let curLon = baseLon;
    pushWaypoint(curLat, curLon, 12, 1.4, 45, 431);

    gpsState.demoTimer = setInterval(() => {
      step += 1;
      const angle = (step * 18) % 360;
      const rad = (angle * Math.PI) / 180;
      curLat += Math.cos(rad) * 0.00032;
      curLon += Math.sin(rad) * 0.00038;
      pushWaypoint(curLat, curLon, 10 + (step % 6), 1.6, angle, 431);
    }, 1500);
  }

  btnStart.addEventListener('click', startLiveGps);
  btnStop.addEventListener('click', stopTracing);
  btnDemo.addEventListener('click', startDemoWalk);

  btnCenter.addEventListener('click', () => {
    const last = gpsState.points[gpsState.points.length - 1];
    if (last) {
      gpsState.centerLat = last.lat;
      gpsState.centerLon = last.lon;
    }
    gpsState.panOffsetPxX = 0;
    gpsState.panOffsetPxY = 0;
    drawMap();
  });

  btnClear.addEventListener('click', () => {
    gpsState.points = [];
    gpsState.totalDistM = 0;
    gpsState.panOffsetPxX = 0;
    gpsState.panOffsetPxY = 0;
    if (hintEl && !gpsState.tracing && !gpsState.demoActive) {
      hintEl.textContent = 'Click "Start Live Trace" to plot your real-time GPS location & path (drag to pan, scroll/buttons to zoom).';
      hintEl.classList.remove('hidden');
    }
    updateReadout();
    drawMap();
  });

  btnZoomIn.addEventListener('click', () => {
    gpsState.metersPerPx = Math.max(0.4, gpsState.metersPerPx * 0.65);
    updateReadout();
    drawMap();
  });

  btnZoomOut.addEventListener('click', () => {
    gpsState.metersPerPx = Math.min(250, gpsState.metersPerPx * 1.5);
    updateReadout();
    drawMap();
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    gpsState.metersPerPx = e.deltaY < 0
      ? Math.max(0.4, gpsState.metersPerPx * 0.82)
      : Math.min(250, gpsState.metersPerPx * 1.22);
    updateReadout();
    drawMap();
  }, { passive: false });

  canvas.addEventListener('mousedown', (e) => {
    gpsState.dragging = true;
    gpsState.lastMouseX = e.clientX;
    gpsState.lastMouseY = e.clientY;
  });
  window.addEventListener('mousemove', (e) => {
    if (!gpsState.dragging) return;
    gpsState.panOffsetPxX += e.clientX - gpsState.lastMouseX;
    gpsState.panOffsetPxY += e.clientY - gpsState.lastMouseY;
    gpsState.lastMouseX = e.clientX;
    gpsState.lastMouseY = e.clientY;
    drawMap();
  });
  window.addEventListener('mouseup', () => { gpsState.dragging = false; });

  window.addEventListener('resize', drawMap);
  new MutationObserver(drawMap).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  setInterval(() => {
    gpsState.pulsePhase = (gpsState.pulsePhase + 0.35) % (Math.PI * 2);
    if (gpsState.points.length || gpsState.tracing || gpsState.demoActive) {
      updateReadout();
      drawMap();
    }
  }, 1000);

  updateReadout();
  drawMap();
})();

(() => {
  const UNIT_KEY = 'stratus_offline_unit_v3';
  const THEME_KEY = 'stratus_offline_theme_v3';
  const A11Y_KEY = 'stratus_offline_a11y_v3';

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch { /* ignore */ }
  }
  function loadJSON(key, fallback) {
    try {
      const raw = safeGet(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  let dataState = JSON.parse(document.getElementById('stratus-bootstrap').textContent);
  const gazetteer = dataState.gazetteer || [];

  const ui = {
    unit: safeGet(UNIT_KEY) === 'F' ? 'F' : 'C',
    dark: safeGet(THEME_KEY) === 'dark',
    selectedDayIdx: Math.max(0, (dataState.dates || []).length - 1),
    viewMode: 'chart',
    alertFilter: 'all',
    bannerDismissed: false,
    datasetQuery: { date: 'all', search: '', page: 1, pageSize: 15, sort: 'desc' },
    alertPrefs: {
      highWindThresholdKmh: 35,
      extremeHighTempC: 38,
      extremeLowTempC: 4,
      pm25Threshold: 60,
    },
    a11y: loadJSON(A11Y_KEY, { highContrast: false, reducedMotion: false, showTable: false, textScale: 'standard' }),
    speaking: false,
  };
  ui.viewMode = ui.a11y.showTable ? 'table' : 'chart';

  function convTemp(c) {
    if (c === null || c === undefined) return null;
    return ui.unit === 'F' ? (c * 9) / 5 + 32 : c;
  }

  function fmtTemp(c, withUnit = true) {
    if (c === null || c === undefined) return '—';
    const v = Math.round(convTemp(c));
    return withUnit ? `${v}°${ui.unit}` : `${v}°`;
  }

  function fmtWind(ms) {
    const unit = ui.unit === 'F' ? 'mph' : 'km/h';
    if (ms === null || ms === undefined) return { val: '—', unit };
    return ui.unit === 'F'
      ? { val: String(Math.round(ms * 2.236936)), unit }
      : { val: String(Math.round(ms * 3.6)), unit };
  }

  function fmtPress(hpa) {
    const unit = ui.unit === 'F' ? 'inHg' : 'hPa';
    if (hpa === null || hpa === undefined) return { val: '—', unit };
    return ui.unit === 'F'
      ? { val: (hpa * 0.029529983).toFixed(2), unit }
      : { val: String(Math.round(hpa)), unit };
  }

  function compass(deg) {
    if (deg === null || deg === undefined) return '—';
    const d = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return d[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
  }

  function announce(msg) {
    const el = document.getElementById('live-announcer');
    if (!el) return;
    el.textContent = '';
    requestAnimationFrame(() => { el.textContent = msg; });
  }

  function applyVisualPrefs() {
    const root = document.documentElement;
    root.classList.toggle('dark', ui.dark);
    root.classList.toggle('high-contrast', ui.a11y.highContrast);
    root.classList.toggle('reduce-motion', ui.a11y.reducedMotion);
    const sc = ui.a11y.textScale === 'xlarge' ? '1.25' : ui.a11y.textScale === 'large' ? '1.12' : '1';
    root.style.setProperty('--text-scale', sc);

    const themeBtn = document.getElementById('btn-theme');
    themeBtn.textContent = ui.dark ? 'Light' : 'Dark';
    themeBtn.setAttribute('aria-pressed', String(ui.dark));

    document.getElementById('btn-unit-c').classList.toggle('active', ui.unit === 'C');
    document.getElementById('btn-unit-f').classList.toggle('active', ui.unit === 'F');
    document.getElementById('a11y-hc').checked = ui.a11y.highContrast;
    document.getElementById('a11y-motion').checked = ui.a11y.reducedMotion;
    document.getElementById('a11y-table').checked = ui.a11y.showTable;
    document.querySelectorAll('.scale-btn').forEach((btn) => {
      const on = btn.dataset.scale === ui.a11y.textScale;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
  }

  function renderOverview() {
    const fc = dataState.forecast;
    const ov = dataState.historicalOverview;
    const resetBtn = document.getElementById('btn-location-reset');
    if (resetBtn) resetBtn.classList.toggle('hidden', !fc);

    const covPanel = document.getElementById('insufficient-coverage-panel');
    const readoutWrap = document.getElementById('hero-readout-wrap');
    const metricsGrid = document.getElementById('metrics-grid');
    const astroStrip = document.getElementById('astronomy-strip');
    const horizonWrap = document.getElementById('horizon-cards-wrap');
    const badge = document.getElementById('origin-mode-badge');

    // Mode A: Location selected (supported OR insufficient coverage)
    if (fc) {
      const loc = fc.location || {};
      const tInfo = fc.time || {};
      const astro = fc.astronomy || {};

      if (loc.found && astro.solarElevationDeg !== undefined) {
        astroStrip.classList.remove('hidden');
        astroStrip.innerHTML = `
          <span><strong>Timezone:</strong> <span class="mono">${tInfo.timezone} (${tInfo.utcOffsetLabel}${tInfo.isDst ? ' DST' : ''})</span></span>
          <span><strong>Local Time:</strong> <span class="mono">${tInfo.localTime12} · ${tInfo.localDateLabel}</span></span>
          <span><strong>Solar:</strong> <span class="mono">${astro.isNight ? 'Night' : 'Daylight'} (Elev ${astro.solarElevationDeg}°)</span></span>
          <span><strong>Sun:</strong> <span class="mono">${astro.sunriseLocal || '—'} / ${astro.sunsetLocal || '—'}</span></span>
          <span><strong>Season:</strong> <span class="mono">${astro.regionalSeason} (${astro.meteorologicalSeason})</span></span>
          <span><strong>Clear-Sky Max:</strong> <span class="mono">${astro.clearSkyMaxWm2} W/m²</span></span>
        `;
      } else {
        astroStrip.classList.add('hidden');
      }

      if (!fc.supported) {
        badge.textContent = 'Insufficient Data';
        badge.className = 'origin-pill mono is-insufficient';
        document.getElementById('current-weather-heading').textContent = loc.found
          ? `${loc.name} · ${loc.regionLabel}`
          : `Unresolved Location (${loc.query || 'Unknown'})`;
        document.getElementById('hero-meta').textContent = loc.found
          ? `Coords: ${loc.lat.toFixed(4)}°, ${loc.lon.toFixed(4)}° · Elev: ${loc.elevationM ?? '—'} m · Timezone: ${tInfo.timezone} (${tInfo.utcOffsetLabel})`
          : 'Not found in offline GeoNames gazetteer';

        const rejList = ((fc.stationSelection && fc.stationSelection.rejectedStations) || [])
          .slice(0, 5)
          .map((r) => `<li><strong>${r.datasetName || r.stationId}</strong>: ${(r.rejectionReasons || [r.reason]).join('; ')}</li>`)
          .join('');

        covPanel.classList.remove('hidden');
        covPanel.innerHTML = `
          <h3>Insufficient Geographical &amp; Seasonal Coverage — Forecast Disabled</h3>
          <p>${fc.reason}</p>
          <p class="mono" style="font-size:0.8rem">
            Nighttime &amp; astronomical physics verified: Solar elevation ${astro.solarElevationDeg ?? '—'}° → Clear-sky solar max = <strong>${astro.clearSkyMaxWm2 ?? 0} W/m²</strong>. Misleading heat/solar advisories are suppressed.
          </p>
          ${rejList ? `<ul>${rejList}</ul>` : ''}
          <div style="margin-top:0.65rem">
            <a href="#warehouse-quality" class="btn-outline" style="text-decoration:none;display:inline-block">Inspect Data Quality &amp; Import Local Station Data</a>
          </div>
        `;
        readoutWrap.classList.add('hidden');
        metricsGrid.classList.add('hidden');
        horizonWrap.classList.add('hidden');

        document.getElementById('intervals-heading').textContent = 'Forecast Intervals Unavailable';
        document.getElementById('intervals-sub').textContent = 'Import local historical station observations for this region to enable hourly/horizon forecasting.';
        document.getElementById('hourly-strip').replaceChildren();
        return;
      }

      // Supported location with verified station coverage
      covPanel.classList.add('hidden');
      readoutWrap.classList.remove('hidden');
      metricsGrid.classList.remove('hidden');

      const cur = fc.currentEstimate;
      const stMeta = fc.stationMeta;
      const selSt = fc.stationSelection.selectedStation;
      const mInfo = cur.modelInfo || {};
      const derived = cur.derived || {};
      const phys = fc.physicsValidation || {};

      badge.textContent = fc.origin;
      badge.className = 'origin-pill mono is-forecast';
      document.getElementById('current-weather-heading').textContent = `${loc.name} · Current Weather Estimate`;
      document.getElementById('hero-meta').textContent =
        `Origin: ${fc.origin} · Station: ${stMeta.stationName} (${selSt.distanceKm} km, elev ${selSt.elevationM ?? '—'} m) · Dataset: ${stMeta.datasetName} · Last obs: ${stMeta.lastObservationTime}`;

      document.getElementById('current-temp-value').textContent = fmtTemp(cur.tempC, false);
      document.getElementById('current-temp-unit').textContent = ui.unit;
      document.getElementById('hero-condition-desc').textContent = cur.conditionLabel;

      const piTxt = cur.tempRange ? ` · 80% PI [${fmtTemp(cur.tempRange[0])} .. ${fmtTemp(cur.tempRange[1])}]` : '';
      document.getElementById('hero-feels-hl').textContent =
        `Dew point ${fmtTemp(cur.dewPointC)} · 24h High ${fmtTemp(cur.tempMax24hC)} Low ${fmtTemp(cur.tempMin24hC)}${piTxt}`;
      document.getElementById('hero-sun-line').textContent = fc.validityNote;
      document.getElementById('hero-transparency-line').textContent =
        `Model: ${mInfo.modelName || 'Climatology'} · Val MAE: ${mInfo.valMae ?? '—'}°C · Generated: ${fc.generatedUtc.slice(0, 19)}Z`;

      const wind = fmtWind(cur.windSpeedMs);
      const press = fmtPress(cur.pressureHpa);
      document.getElementById('tag-wind').textContent = fc.origin === 'ML Forecast' ? 'ML' : 'Clim';
      document.getElementById('tag-hum').textContent = fc.origin === 'ML Forecast' ? 'ML' : 'Clim';
      document.getElementById('tag-pres').textContent = fc.origin === 'ML Forecast' ? 'ML' : 'Clim';
      document.getElementById('tag-tsr').textContent = astro.isNight ? 'Astron' : 'ML';

      document.getElementById('m-wind-val').textContent = wind.val;
      document.getElementById('m-wind-unit').textContent = wind.unit;
      document.getElementById('m-wind-sub').textContent = cur.windSpeedMs !== null ? `${cur.windSpeedMs.toFixed(1)} m/s` : 'Unavailable';
      document.getElementById('m-hum-val').textContent = cur.hum !== null ? cur.hum.toFixed(1) : '—';
      document.getElementById('m-hum-sub').textContent = `Dew point ${fmtTemp(cur.dewPointC)} (Derived)`;
      document.getElementById('m-pres-val').textContent = press.val;
      document.getElementById('m-pres-unit').textContent = press.unit;
      document.getElementById('m-pres-sub').textContent = cur.pressureHpa !== null ? 'Valid barometric estimate' : 'Excluded / unavailable';
      document.getElementById('m-tsr-val').textContent = cur.tsr !== null ? cur.tsr.toFixed(1) : '—';
      document.getElementById('m-tsr-sub').textContent = astro.isNight ? 'Nighttime (solar <= 0°)' : `Clear-sky bound ${astro.clearSkyMaxWm2} W/m²`;

      const appTxt = derived.apparentTempC !== null && derived.apparentTempC !== undefined ? fmtTemp(derived.apparentTempC) : '—';
      const rhoTxt = derived.airDensityKgM3 ? `${derived.airDensityKgM3} kg/m³` : 'Density —';
      document.getElementById('m-pm25-val').textContent = appTxt;
      document.getElementById('m-derived-unit').textContent = 'Apparent';
      document.getElementById('m-pm10-sub').textContent = `${rhoTxt} · ${(derived.heatIndex && derived.heatIndex.applicable) ? 'HI ' + fmtTemp(derived.heatIndex.valueC) : ((derived.windChill && derived.windChill.applicable) ? 'WC ' + fmtTemp(derived.windChill.valueC) : 'Derived')}`;

      document.getElementById('m-co2-val').textContent = phys.valid ? 'Consistent' : `${phys.errorCount} Flag(s)`;
      document.getElementById('m-phys-unit').textContent = '';
      document.getElementById('m-co2-sub').textContent = cur.tempRange ? `80% PI: ${fmtTemp(cur.tempRange[0])}–${fmtTemp(cur.tempRange[1])}` : 'Physics checked';

      // Horizon cards (+1h, +6h, +12h, +24h)
      horizonWrap.classList.remove('hidden');
      horizonWrap.innerHTML = (fc.horizonCards || []).map((hc) => {
        const sl = hc.slot;
        const m = hc.metrics || {};
        return `
          <div class="horizon-card">
            <div class="range-head"><strong class="mono">+${hc.horizonHours}h (${sl.timeLabel})</strong><span class="origin-tag">${fc.origin}</span></div>
            <div class="mono" style="font-size:1.25rem;font-weight:600;margin:0.2rem 0">${fmtTemp(sl.tempC)}</div>
            <div class="muted-xs mono">${sl.conditionLabel} · RH ${sl.hum !== null ? sl.hum.toFixed(0) + '%' : '—'}</div>
            <div class="muted-xs mono">Model: ${hc.modelName || 'Climatology'} · MAE ${m.mae ?? '—'}°C</div>
          </div>
        `;
      }).join('');

      document.getElementById('intervals-heading').textContent = `24-Hour Trajectory (${fc.origin})`;
      document.getElementById('intervals-sub').textContent = `Evaluated in ${tInfo.timezone} · Nighttime solar enforced at 0 W/m²`;
      const strip = document.getElementById('hourly-strip');
      strip.replaceChildren();
      (fc.hourly || []).forEach((sl, idx) => {
        const cell = document.createElement('div');
        cell.className = `hourly-cell${idx === 0 ? ' is-now' : ''}`;
        cell.setAttribute('role', 'listitem');
        cell.innerHTML = `
          <span class="mono muted-xs">${sl.timeLabel}</span>
          <span class="muted-xs" style="margin:0.3rem 0">${sl.conditionLabel.split(' ')[0]}</span>
          <span class="mono hourly-temp">${fmtTemp(sl.tempC, false)}</span>
          <span class="mono hourly-pop">${sl.hum !== null ? Math.round(sl.hum) + '% RH' : '—'}</span>
        `;
        strip.appendChild(cell);
      });
      return;
    }

    // Mode B: Default Warehouse Historical Overview
    if (!ov) return;
    covPanel.classList.add('hidden');
    astroStrip.classList.add('hidden');
    horizonWrap.classList.add('hidden');
    readoutWrap.classList.remove('hidden');
    metricsGrid.classList.remove('hidden');

    badge.textContent = 'Historical Observation';
    badge.className = 'origin-pill mono';
    document.getElementById('current-weather-heading').textContent = ov.title;
    document.getElementById('hero-meta').textContent =
      `Origin: Historical Observation · Dataset: ${ov.filename} · Coords: ${ov.station.lat !== null ? ov.station.lat + '°, ' + ov.station.lon + '°' : 'Unlocated Station'} · Observed: ${ov.time}`;
    document.getElementById('current-temp-value').textContent = fmtTemp(ov.tempC, false);
    document.getElementById('current-temp-unit').textContent = ui.unit;
    document.getElementById('hero-condition-desc').textContent = ov.conditionLabel;
    document.getElementById('hero-feels-hl').textContent =
      `Dew point ${fmtTemp(ov.dewPointC)} (${ov.dewPointOrigin || 'Derived'}) · Day High ${fmtTemp(ov.tempMaxC)} Low ${fmtTemp(ov.tempMinC)}`;
    document.getElementById('hero-sun-line').textContent =
      `${ov.readingCount} observations on ${ov.dateLabel} · Latest at ${ov.timeLabel}`;
    document.getElementById('hero-transparency-line').textContent =
      'Select any city above (e.g. Rajpura, Patiala, London) to run offline location resolution & station coverage checks.';

    const wind = fmtWind(ov.windSpeedMs);
    const press = fmtPress(ov.pressureHpa);
    document.getElementById('tag-wind').textContent = 'Obs';
    document.getElementById('tag-hum').textContent = 'Obs';
    document.getElementById('tag-pres').textContent = ov.pressureClamped ? 'Floor' : 'Obs';
    document.getElementById('tag-tsr').textContent = 'Obs';

    document.getElementById('m-wind-val').textContent = wind.val;
    document.getElementById('m-wind-unit').textContent = `${wind.unit} ${compass(ov.windDeg)}`;
    document.getElementById('m-wind-sub').textContent = ov.windDeg !== null ? `${ov.windDeg.toFixed(1)}°` : '—';
    document.getElementById('m-hum-val').textContent = ov.humidity !== null ? ov.humidity.toFixed(1) : '—';
    document.getElementById('m-hum-sub').textContent = `Dew point ${fmtTemp(ov.dewPointC)}`;
    document.getElementById('m-pres-val').textContent = press.val;
    document.getElementById('m-pres-unit').textContent = press.unit;
    document.getElementById('m-pres-sub').textContent = ov.pressureClamped ? 'Sensor floor (600 hPa flagged)' : 'Valid barometric reading';
    document.getElementById('m-tsr-val').textContent = ov.tsr !== null ? ov.tsr.toFixed(1) : '—';
    document.getElementById('m-tsr-sub').textContent = ov.illumination !== null ? `${Number(ov.illumination).toLocaleString()} lx` : 'Solar shortwave';

    const derived = ov.derived || {};
    document.getElementById('m-pm25-val').textContent = derived.apparentTempC !== null && derived.apparentTempC !== undefined ? fmtTemp(derived.apparentTempC) : '—';
    document.getElementById('m-derived-unit').textContent = 'Apparent';
    document.getElementById('m-pm10-sub').textContent = derived.airDensityKgM3 ? `Air density ${derived.airDensityKgM3} kg/m³` : 'Air density unavailable (floor pressure)';

    const phys = ov.physicsValidation || {};
    document.getElementById('m-co2-val').textContent = phys.valid ? (phys.warningCount ? `${phys.warningCount} Warn` : 'Valid') : `${phys.errorCount} Err`;
    document.getElementById('m-phys-unit').textContent = '';
    document.getElementById('m-co2-sub').textContent = phys.flags && phys.flags.length ? phys.flags[0].message : 'Physical bounds verified';

    document.getElementById('intervals-heading').textContent = `Recorded Sensor Intervals (${ov.dateLabel})`;
    document.getElementById('intervals-sub').textContent = 'Historical CSV readings (newest first)';
    const strip = document.getElementById('hourly-strip');
    strip.replaceChildren();
    [...(ov.intervals || [])].reverse().forEach((slot, idx) => {
      const cell = document.createElement('div');
      cell.className = `hourly-cell${idx === 0 ? ' is-now' : ''}`;
      cell.setAttribute('role', 'listitem');
      cell.innerHTML = `
        <span class="mono muted-xs">${idx === 0 ? 'Latest' : slot.timeLabel}</span>
        <span class="mono hourly-temp">${fmtTemp(slot.tempC, false)}</span>
        <span class="mono hourly-pop">${slot.hum !== null ? Math.round(slot.hum) + '% RH' : '—'}</span>
      `;
      strip.appendChild(cell);
    });
  }

  function svgEl(tag, attrs = {}, textContent = null) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, String(v)));
    if (textContent !== null) el.textContent = String(textContent);
    return el;
  }

  function renderDailyTrend() {
    const dailyList = (dataState.dates || []).filter((d) => d.tempMaxC !== null && d.tempMinC !== null);
    const container = document.getElementById('trend-chart-container');
    if (!container || !dailyList.length) return;
    ui.selectedDayIdx = Math.max(0, Math.min(ui.selectedDayIdx, dailyList.length - 1));

    const width = 760, height = 244, padL = 56, padR = 36, padT = 28, padB = 42, innerX = 18;
    const plotW = width - padL - padR - innerX * 2, plotH = height - padT - padB;
    const highs = dailyList.map((d) => convTemp(d.tempMaxC));
    const lows = dailyList.map((d) => convTemp(d.tempMinC));
    const rawMin = Math.min(...lows), rawMax = Math.max(...highs);
    const span = Math.max(6, rawMax - rawMin);
    const minY = Math.floor(rawMin - span * 0.18), maxY = Math.ceil(rawMax + span * 0.18);
    const xAt = (i) => (dailyList.length === 1 ? padL + innerX + plotW / 2 : padL + innerX + (i / (dailyList.length - 1)) * plotW);
    const yAt = (v) => padT + (1 - (v - minY) / (maxY - minY)) * plotH;

    const svg = svgEl('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${width} ${height}`, class: 'trend-svg' });
    for (let idx = 0; idx < 4; idx += 1) {
      const val = minY + ((maxY - minY) * idx) / 3;
      const yy = yAt(val);
      svg.appendChild(svgEl('line', { x1: padL, y1: yy.toFixed(1), x2: width - padR, y2: yy.toFixed(1), class: 'chart-grid-line', 'stroke-width': 1, 'stroke-dasharray': '3 4' }));
      svg.appendChild(svgEl('text', { x: padL - 10, y: (yy + 4).toFixed(1), 'text-anchor': 'end', class: 'chart-axis-text' }, `${Math.round(val)}°${ui.unit}`));
    }
    const highPts = highs.map((v, i) => [xAt(i), yAt(v)]);
    const lowPts = lows.map((v, i) => [xAt(i), yAt(v)]);
    svg.appendChild(svgEl('path', { d: highPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' '), fill: 'none', stroke: '#d97706', 'stroke-width': ui.a11y.highContrast ? '3' : '2.25' }));
    svg.appendChild(svgEl('path', { d: lowPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' '), fill: 'none', stroke: '#2563eb', 'stroke-width': ui.a11y.highContrast ? '3' : '2.25' }));

    dailyList.forEach((d, i) => {
      const isSel = i === ui.selectedDayIdx;
      const [hx, hy] = highPts[i];
      const [lx, ly] = lowPts[i];
      const g = svgEl('g', { class: `chart-day-node ${isSel ? 'is-selected' : ''}`, role: 'button', tabindex: 0 });
      g.appendChild(svgEl('circle', { cx: hx.toFixed(1), cy: hy.toFixed(1), r: isSel ? 5.5 : 3.5, class: 'chart-dot-high' }));
      g.appendChild(svgEl('text', { x: hx.toFixed(1), y: (hy - 10).toFixed(1), 'text-anchor': 'middle', class: 'chart-val-text' }, fmtTemp(d.tempMaxC, false)));
      g.appendChild(svgEl('circle', { cx: lx.toFixed(1), cy: ly.toFixed(1), r: isSel ? 5.5 : 3.5, class: 'chart-dot-low' }));
      g.appendChild(svgEl('text', { x: lx.toFixed(1), y: (ly + 17).toFixed(1), 'text-anchor': 'middle', class: 'chart-val-muted' }, fmtTemp(d.tempMinC, false)));
      g.appendChild(svgEl('text', { x: hx.toFixed(1), y: height - 10, 'text-anchor': 'middle', class: 'chart-day-text' }, d.shortDate));
      g.addEventListener('click', () => { ui.selectedDayIdx = i; renderDailyTrend(); });
      svg.appendChild(g);
    });
    container.replaceChildren(svg);

    const tableCont = document.getElementById('trend-table-container');
    const isTable = ui.viewMode === 'table';
    container.classList.toggle('hidden', isTable);
    tableCont.classList.toggle('hidden', !isTable);
    document.getElementById('btn-view-chart').classList.toggle('active', !isTable);
    document.getElementById('btn-view-table').classList.toggle('active', isTable);

    if (isTable) {
      const rows = dailyList.map((d, idx) => {
        const w = fmtWind(d.windSpeedMs);
        return `<tr class="${idx === ui.selectedDayIdx ? 'is-selected' : ''}"><td><strong>${d.label}</strong></td><td class="mono">${d.count} obs</td><td class="num mono">${fmtTemp(d.tempMinC)}</td><td class="num mono">${fmtTemp(d.tempMaxC)}</td><td class="num mono">${d.humAvg !== null ? d.humAvg.toFixed(1) + '%' : '—'}</td><td class="num mono">${w.val} ${w.unit}</td></tr>`;
      }).join('');
      tableCont.innerHTML = `<table class="forecast-table"><thead><tr><th>Date</th><th>Rows</th><th class="num">Low</th><th class="num">High</th><th class="num">Avg RH</th><th class="num">Avg Wind</th></tr></thead><tbody>${rows}</tbody></table>`;
    }

    const minAll = Math.min(...dailyList.map((d) => d.tempMinC));
    const maxAll = Math.max(...dailyList.map((d) => d.tempMaxC));
    const spanAll = Math.max(1, maxAll - minAll);
    const listEl = document.getElementById('daily-rows-list');
    listEl.replaceChildren();
    dailyList.forEach((d, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `day-row-btn${idx === ui.selectedDayIdx ? ' is-selected' : ''}`;
      btn.addEventListener('click', () => { ui.selectedDayIdx = idx; renderDailyTrend(); });
      const leftPct = ((d.tempMinC - minAll) / spanAll) * 100;
      const widthPct = Math.max(8, ((d.tempMaxC - d.tempMinC) / spanAll) * 100);
      btn.innerHTML = `
        <span style="font-weight:600">${d.shortDate}</span>
        <span class="muted-xs">${d.count} Historical rows</span>
        <span class="mono muted-xs">${d.humAvg !== null ? Math.round(d.humAvg) + '%' : '—'}</span>
        <div class="range-bar-wrap"><span class="mono muted-xs">${fmtTemp(d.tempMinC, false)}</span><div class="range-track"><div class="range-fill" style="left:${leftPct}%;width:${widthPct}%"></div></div><span class="mono" style="font-weight:600;font-size:.8rem">${fmtTemp(d.tempMaxC, false)}</span></div>
      `;
      listEl.appendChild(btn);
    });

    const sel = dailyList[ui.selectedDayIdx];
    const wMax = fmtWind(sel.windMaxMs);
    const pDay = fmtPress(sel.pressureHpa);
    document.getElementById('day-detail-inspector').innerHTML = `
      <div class="hero-head">
        <div><h3 class="panel-title">${sel.label}</h3><p class="muted-xs">${sel.count} historical observations</p></div>
        <span class="mono" style="font-size:1.15rem;font-weight:600">${fmtTemp(sel.tempMaxC)} / ${fmtTemp(sel.tempMinC)}</span>
      </div>
      <div class="quad-grid">
        <div><span class="muted-xs block">First Obs</span><strong class="mono">${fmtTemp(sel.tempMorningC)}</strong></div>
        <div><span class="muted-xs block">Peak</span><strong class="mono">${fmtTemp(sel.tempDayC)}</strong></div>
        <div><span class="muted-xs block">Last Obs</span><strong class="mono">${fmtTemp(sel.tempEveningC)}</strong></div>
        <div><span class="muted-xs block">Low</span><strong class="mono">${fmtTemp(sel.tempNightC)}</strong></div>
      </div>
      <div class="rules-stack" style="gap:.35rem;font-size:.82rem">
        <div class="range-head"><span class="muted-xs">Avg Humidity</span><strong class="mono">${sel.humAvg !== null ? sel.humAvg.toFixed(1) + '%' : '—'}</strong></div>
        <div class="range-head"><span class="muted-xs">Max Wind</span><strong class="mono">${wMax.val} ${wMax.unit}</strong></div>
        <div class="range-head"><span class="muted-xs">Pressure</span><strong class="mono">${pDay.val} ${pDay.unit}${sel.pressureClamped ? ' (floor)' : ''}</strong></div>
      </div>
    `;
  }

  function renderDatasetSection() {
    const records = dataState.records || [];
    const tbody = document.getElementById('dataset-table-body');
    if (!tbody || !records.length) return;
    const q = ui.datasetQuery.search.trim().toLowerCase();
    const filtered = records.filter((r) => {
      if (ui.datasetQuery.date !== 'all' && r.dateIso !== ui.datasetQuery.date) return false;
      if (q && !r.time.toLowerCase().includes(q) && !(r.wind_direction || '').toLowerCase().includes(q)) return false;
      return true;
    });
    const ordered = ui.datasetQuery.sort === 'asc' ? filtered : [...filtered].reverse();
    const totalPages = Math.max(1, Math.ceil(ordered.length / ui.datasetQuery.pageSize));
    ui.datasetQuery.page = Math.max(1, Math.min(totalPages, ui.datasetQuery.page));
    const start = (ui.datasetQuery.page - 1) * ui.datasetQuery.pageSize;
    const pageRows = ordered.slice(start, start + ui.datasetQuery.pageSize);

    tbody.replaceChildren();
    pageRows.forEach((r) => {
      const tr = document.createElement('tr');
      const pDisp = fmtPress(r.pressure);
      const wsDisp = fmtWind(r.wind_speed);
      const cols = [
        [r.time, 'mono'],
        [fmtTemp(r.tem), 'num mono'],
        [r.hum !== null ? `${r.hum.toFixed(1)}%` : '—', 'num mono'],
        [r.co2 !== null ? `${r.co2} ppm` : '—', 'num mono'],
        [r.pm2_5 !== null ? `${r.pm2_5} / ${r.pm10 ?? '—'}` : '—', 'num mono'],
        [r.illumination !== null ? `${Number(r.illumination).toLocaleString()} lx` : '—', 'num mono'],
        [r.tsr !== null ? `${r.tsr.toFixed(1)} W/m²` : '—', 'num mono'],
        [`${pDisp.val} ${pDisp.unit}${r.pressure !== null && !r.pressureValid ? ' (floor)' : ''}`, 'num mono'],
        [`${wsDisp.val} ${wsDisp.unit}`, 'num mono'],
        [r.wind_direction_angle !== null ? `${r.wind_direction || ''} (${r.wind_direction_angle.toFixed(1)}°)` : (r.wind_direction || '—'), 'mono'],
        [fmtTemp(r.dew_point), 'num mono'],
      ];
      cols.forEach(([txt, cls]) => {
        const td = document.createElement('td');
        td.className = cls;
        td.textContent = txt;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    document.getElementById('dataset-page-info').textContent =
      `Page ${ui.datasetQuery.page} of ${totalPages} · Showing ${pageRows.length} of ${ordered.length} rows`;
    document.getElementById('btn-dataset-prev').disabled = ui.datasetQuery.page <= 1;
    document.getElementById('btn-dataset-next').disabled = ui.datasetQuery.page >= totalPages;
  }

  function renderAlerts() {
    const allAlerts = dataState.alerts || [];
    const filtered = ui.alertFilter === 'all' ? allAlerts : allAlerts.filter((a) => a.severity === ui.alertFilter);
    document.getElementById('active-alerts-count').textContent = `Active Advisories (${filtered.length})`;
    document.getElementById('nav-alerts-link').textContent = allAlerts.length ? `Advisories (${allAlerts.length})` : 'Advisories';
    document.getElementById('alerts-summary-chip').textContent = `${allAlerts.length} item(s)`;

    const banner = document.getElementById('severe-alert-banner');
    if (allAlerts.length && !ui.bannerDismissed) {
      document.getElementById('severe-banner-title').textContent = allAlerts[0].event;
      document.getElementById('severe-banner-body').textContent = allAlerts[0].headline;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    const list = document.getElementById('active-alerts-list');
    list.replaceChildren();
    if (!filtered.length) {
      list.innerHTML = '<div class="empty-alerts">No active advisories in this category.</div>';
      return;
    }
    filtered.forEach((a) => {
      const sev = ['warning', 'advisory', 'info'].includes(a.severity) ? a.severity : 'info';
      const card = document.createElement('article');
      card.className = `alert-card is-${sev}`;
      card.innerHTML = `
        <div class="alert-head">
          <strong class="alert-card-title">${a.event}</strong>
          <span class="severity-pill is-${sev}">${sev.toUpperCase()}</span>
        </div>
        <p class="alert-card-headline">${a.headline}</p>
        <p class="alert-card-desc">${a.description} (${a.sourceType || 'Model-Generated'})</p>
      `;
      list.appendChild(card);
    });
  }

  function renderAll() {
    renderOverview();
    renderDailyTrend();
    renderDatasetSection();
    renderAlerts();
    if (window.StratusOfflineMap) {
      window.StratusOfflineMap.setMapState({
        stations: dataState.mapStations || [],
        targetLocation: dataState.location,
        stationSelection: dataState.stationSelection,
        unit: ui.unit,
        centerOnTarget: Boolean(dataState.location && dataState.location.found),
      });
    }
  }

  async function refreshFromServer(params) {
    const qs = new URLSearchParams();
    if (params.location) qs.set('location', params.location);
    if (params.dataset) qs.set('dataset', params.dataset);
    const res = await fetch(`/local/state?${qs.toString()}`);
    if (!res.ok) return;
    const nextState = await res.json();
    dataState = { ...nextState, gazetteer };
    ui.selectedDayIdx = Math.max(0, (dataState.dates || []).length - 1);
    ui.bannerDismissed = false;
    renderAll();
  }

  // Location Search & Offline Autocomplete
  const locInput = document.getElementById('location-search-input');
  const locList = document.getElementById('location-search-listbox');
  const locForm = document.getElementById('location-search-form');

  function renderSuggestions(q) {
    const cleaned = (q || '').trim().toLowerCase();
    locList.replaceChildren();
    if (!cleaned) {
      locList.classList.add('hidden');
      locInput.setAttribute('aria-expanded', 'false');
      return;
    }
    const matches = gazetteer.filter((c) => {
      const hay = `${c.name} ${c.ascii_name || ''} ${c.district || ''} ${c.state || ''} ${c.country || ''}`.toLowerCase();
      return hay.includes(cleaned);
    }).slice(0, 7);

    if (!matches.length) {
      locList.classList.add('hidden');
      locInput.setAttribute('aria-expanded', 'false');
      return;
    }
    matches.forEach((m) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-option';
      btn.innerHTML = `<strong>${m.name}</strong><span class="muted-xs">${[m.district, m.state, m.country].filter(Boolean).join(', ')} · ${m.timezone}</span>`;
      btn.addEventListener('click', () => {
        locInput.value = m.name;
        locList.classList.add('hidden');
        refreshFromServer({ location: m.name, dataset: dataState.activeDatasetId });
      });
      li.appendChild(btn);
      locList.appendChild(li);
    });
    locList.classList.remove('hidden');
    locInput.setAttribute('aria-expanded', 'true');
  }

  locInput.addEventListener('input', (e) => renderSuggestions(e.target.value));
  locForm.addEventListener('submit', (e) => {
    e.preventDefault();
    locList.classList.add('hidden');
    refreshFromServer({ location: locInput.value.trim(), dataset: dataState.activeDatasetId });
  });
  document.getElementById('btn-location-reset').addEventListener('click', () => {
    locInput.value = '';
    refreshFromServer({ location: '', dataset: dataState.activeDatasetId });
  });
  document.getElementById('btn-use-gps').addEventListener('click', () => {
    if (!('geolocation' in navigator)) {
      announce('Browser geolocation unavailable.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const res = await fetch(`/local/gps-match?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}`);
        const city = await res.json();
        if (city && city.found) {
          locInput.value = city.name;
          refreshFromServer({ location: city.name, dataset: dataState.activeDatasetId });
        }
      },
      () => announce('GPS permission denied or unavailable.'),
      { timeout: 10000 }
    );
  });

  // Warehouse Importer
  const impForm = document.getElementById('warehouse-import-form');
  if (impForm) {
    impForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fileEl = document.getElementById('import-file-input');
      const statusEl = document.getElementById('import-status-msg');
      if (!fileEl.files || !fileEl.files[0]) return;
      const file = fileEl.files[0];
      statusEl.textContent = 'Ingesting & auditing...';
      const buf = await file.arrayBuffer();
      let bin = '';
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
      const b64 = btoa(bin);
      const metadata = {};
      const stName = document.getElementById('import-station-name').value.trim();
      const lat = document.getElementById('import-lat').value.trim();
      const lon = document.getElementById('import-lon').value.trim();
      const elev = document.getElementById('import-elev').value.trim();
      const tz = document.getElementById('import-tz').value.trim();
      if (stName) metadata.station_name = stName;
      if (lat) metadata.lat = Number(lat);
      if (lon) metadata.lon = Number(lon);
      if (elev) metadata.elevation_m = Number(elev);
      if (tz) metadata.timezone = tz;

      const res = await fetch('/local/import-dataset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: file.name, contentBase64: b64, metadata }),
      });
      const out = await res.json();
      if (!res.ok) {
        statusEl.textContent = `Error: ${out.error}`;
        return;
      }
      statusEl.textContent = `Imported ${out.validRows} rows (Quality ${out.quality.qualityScore}/100). Reloading...`;
      window.location.reload();
    });
  }

  const dsSelect = document.getElementById('warehouse-dataset-select');
  if (dsSelect) {
    dsSelect.addEventListener('change', (e) => {
      window.location.href = `/?dataset=${encodeURIComponent(e.target.value)}`;
    });
  }

  document.getElementById('btn-unit-c').addEventListener('click', () => { ui.unit = 'C'; safeSet(UNIT_KEY, 'C'); applyVisualPrefs(); renderAll(); });
  document.getElementById('btn-unit-f').addEventListener('click', () => { ui.unit = 'F'; safeSet(UNIT_KEY, 'F'); applyVisualPrefs(); renderAll(); });
  document.getElementById('btn-theme').addEventListener('click', () => { ui.dark = !ui.dark; safeSet(THEME_KEY, ui.dark ? 'dark' : 'light'); applyVisualPrefs(); renderAll(); });
  document.getElementById('btn-reload-csv').addEventListener('click', () => window.location.reload());
  document.getElementById('btn-view-chart').addEventListener('click', () => { ui.viewMode = 'chart'; renderDailyTrend(); });
  document.getElementById('btn-view-table').addEventListener('click', () => { ui.viewMode = 'table'; renderDailyTrend(); });
  document.getElementById('btn-dismiss-banner').addEventListener('click', () => { ui.bannerDismissed = true; document.getElementById('severe-alert-banner').classList.add('hidden'); });
  document.querySelectorAll('.alert-filter-btn').forEach((btn) => btn.addEventListener('click', () => { ui.alertFilter = btn.dataset.filter || 'all'; renderAlerts(); }));

  document.getElementById('dataset-search-input').addEventListener('input', (e) => { ui.datasetQuery.search = e.target.value || ''; ui.datasetQuery.page = 1; renderDatasetSection(); });
  document.getElementById('dataset-date-select').addEventListener('change', (e) => { ui.datasetQuery.date = e.target.value || 'all'; ui.datasetQuery.page = 1; renderDatasetSection(); });
  document.getElementById('btn-dataset-sort').addEventListener('click', (e) => {
    ui.datasetQuery.sort = ui.datasetQuery.sort === 'desc' ? 'asc' : 'desc';
    e.target.textContent = ui.datasetQuery.sort === 'desc' ? 'Newest First' : 'Oldest First';
    renderDatasetSection();
  });
  document.getElementById('btn-dataset-prev').addEventListener('click', () => { if (ui.datasetQuery.page > 1) { ui.datasetQuery.page -= 1; renderDatasetSection(); } });
  document.getElementById('btn-dataset-next').addEventListener('click', () => { ui.datasetQuery.page += 1; renderDatasetSection(); });

  const openDrawer = () => document.getElementById('a11y-drawer').classList.remove('hidden');
  const closeDrawer = () => document.getElementById('a11y-drawer').classList.add('hidden');
  document.getElementById('btn-a11y').addEventListener('click', openDrawer);
  document.getElementById('btn-footer-a11y').addEventListener('click', openDrawer);
  document.getElementById('btn-close-a11y').addEventListener('click', closeDrawer);
  const saveA11y = () => {
    ui.a11y.highContrast = document.getElementById('a11y-hc').checked;
    ui.a11y.reducedMotion = document.getElementById('a11y-motion').checked;
    ui.a11y.showTable = document.getElementById('a11y-table').checked;
    ui.viewMode = ui.a11y.showTable ? 'table' : 'chart';
    safeSet(A11Y_KEY, JSON.stringify(ui.a11y));
    applyVisualPrefs();
    renderAll();
  };
  ['a11y-hc', 'a11y-motion', 'a11y-table'].forEach((id) => document.getElementById(id).addEventListener('change', saveA11y));
  document.querySelectorAll('.scale-btn').forEach((btn) => btn.addEventListener('click', () => {
    ui.a11y.textScale = btn.dataset.scale;
    safeSet(A11Y_KEY, JSON.stringify(ui.a11y));
    applyVisualPrefs();
  }));

  document.getElementById('btn-read-aloud').addEventListener('click', () => {
    if (!('speechSynthesis' in window)) return;
    if (ui.speaking) { window.speechSynthesis.cancel(); ui.speaking = false; return; }
    const txt = document.getElementById('current-weather-heading').textContent + '. ' + document.getElementById('hero-meta').textContent;
    const utt = new SpeechSynthesisUtterance(txt);
    utt.onend = () => { ui.speaking = false; };
    ui.speaking = true;
    window.speechSynthesis.speak(utt);
  });

  document.getElementById('btn-mobile-menu').addEventListener('click', () => {
    const nav = document.getElementById('mobile-nav');
    const hidden = nav.classList.toggle('hidden');
    document.getElementById('btn-mobile-menu').setAttribute('aria-expanded', String(!hidden));
  });

  function updateRuleLabels() {
    const p = ui.alertPrefs;
    const wEl = document.getElementById('rule-wind');
    const hEl = document.getElementById('rule-heat');
    const fEl = document.getElementById('rule-freeze');
    const pmEl = document.getElementById('rule-pm25');
    if (!wEl) return;
    wEl.value = String(p.highWindThresholdKmh);
    hEl.value = String(p.extremeHighTempC);
    fEl.value = String(p.extremeLowTempC);
    pmEl.value = String(p.pm25Threshold);
    document.getElementById('rule-wind-val').textContent = ui.unit === 'F' ? `${Math.round(p.highWindThresholdKmh * 0.621371)} mph` : `${p.highWindThresholdKmh} km/h`;
    document.getElementById('rule-heat-val').textContent = fmtTemp(p.extremeHighTempC);
    document.getElementById('rule-freeze-val').textContent = fmtTemp(p.extremeLowTempC);
    document.getElementById('rule-pm25-val').textContent = `${p.pm25Threshold} µg/m³`;
  }
  ['rule-wind', 'rule-heat', 'rule-freeze', 'rule-pm25'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => {
      ui.alertPrefs = {
        highWindThresholdKmh: Number(document.getElementById('rule-wind').value),
        extremeHighTempC: Number(document.getElementById('rule-heat').value),
        extremeLowTempC: Number(document.getElementById('rule-freeze').value),
        pm25Threshold: Number(document.getElementById('rule-pm25').value),
      };
      updateRuleLabels();
    });
  });
  const resetRulesBtn = document.getElementById('btn-reset-rules');
  if (resetRulesBtn) {
    resetRulesBtn.addEventListener('click', () => {
      ui.alertPrefs = { highWindThresholdKmh: 35, extremeHighTempC: 38, extremeLowTempC: 4, pm25Threshold: 60 };
      updateRuleLabels();
    });
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  if (dataState.location && dataState.location.found && locInput) {
    locInput.value = dataState.location.name;
  }
  applyVisualPrefs();
  updateRuleLabels();
  renderAll();
})();

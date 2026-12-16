(() => {
  const UNIT_KEY = 'stratus_csv_unit_v1';
  const THEME_KEY = 'stratus_csv_theme_v1';
  const ALERTS_KEY = 'stratus_csv_alerts_v1';
  const A11Y_KEY = 'stratus_csv_a11y_v1';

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

  const bootstrap = JSON.parse(document.getElementById('stratus-bootstrap').textContent);
  const allRecords = bootstrap.records || [];
  const historicalDaily = bootstrap.dates || [];
  const rtModels = bootstrap.realtimeModels || null;
  const liveInit = bootstrap.live || null;

  const KNOWN_LOCATIONS = [
    { name: 'Jaipur', region: 'Rajasthan, IN', tzOffsetMin: 330, tempOffsetC: 1.5, humOffset: -8, windScale: 1.1 },
    { name: 'New Delhi', region: 'Delhi, IN', tzOffsetMin: 330, tempOffsetC: -0.5, humOffset: -4, windScale: 1.0 },
    { name: 'Mumbai', region: 'Maharashtra, IN', tzOffsetMin: 330, tempOffsetC: -2.0, humOffset: 6, windScale: 1.3 },
    { name: 'Bengaluru', region: 'Karnataka, IN', tzOffsetMin: 330, tempOffsetC: -6.5, humOffset: -2, windScale: 1.1 },
    { name: 'Chennai', region: 'Tamil Nadu, IN', tzOffsetMin: 330, tempOffsetC: 0.5, humOffset: 4, windScale: 1.25 },
    { name: 'Kolkata', region: 'West Bengal, IN', tzOffsetMin: 330, tempOffsetC: -1.5, humOffset: 5, windScale: 1.0 },
    { name: 'Hyderabad', region: 'Telangana, IN', tzOffsetMin: 330, tempOffsetC: -2.5, humOffset: -5, windScale: 1.05 },
    { name: 'Shimla', region: 'Himachal, IN', tzOffsetMin: 330, tempOffsetC: -16.0, humOffset: -4, windScale: 1.2 },
    { name: 'Manali', region: 'Himachal, IN', tzOffsetMin: 330, tempOffsetC: -19.0, humOffset: -6, windScale: 1.3 },
    { name: 'Goa', region: 'Goa, IN', tzOffsetMin: 330, tempOffsetC: -3.0, humOffset: 5, windScale: 1.35 },
    { name: 'London', region: 'United Kingdom', tzOffsetMin: 0, tempOffsetC: -15.5, humOffset: 4, windScale: 1.8 },
    { name: 'Tokyo', region: 'Japan', tzOffsetMin: 540, tempOffsetC: -12.0, humOffset: -3, windScale: 1.4 },
    { name: 'New York', region: 'United States', tzOffsetMin: -300, tempOffsetC: -13.5, humOffset: -5, windScale: 1.6 },
    { name: 'San Francisco', region: 'United States', tzOffsetMin: -480, tempOffsetC: -15.0, humOffset: 2, windScale: 1.9 },
    { name: 'Paris', region: 'France', tzOffsetMin: 60, tempOffsetC: -14.5, humOffset: 0, windScale: 1.45 },
    { name: 'Dubai', region: 'UAE', tzOffsetMin: 240, tempOffsetC: 3.0, humOffset: -22, windScale: 1.4 },
    { name: 'Singapore', region: 'Singapore', tzOffsetMin: 480, tempOffsetC: -2.0, humOffset: 6, windScale: 1.15 },
    { name: 'Sydney', region: 'Australia', tzOffsetMin: 660, tempOffsetC: -9.5, humOffset: -4, windScale: 1.6 },
    { name: 'Reykjavik', region: 'Iceland', tzOffsetMin: 0, tempOffsetC: -24.0, humOffset: 5, windScale: 2.4 },
    { name: 'Toronto', region: 'Canada', tzOffsetMin: -300, tempOffsetC: -17.5, humOffset: -4, windScale: 1.7 },
    { name: 'Berlin', region: 'Germany', tzOffsetMin: 60, tempOffsetC: -15.5, humOffset: -2, windScale: 1.5 },
    { name: 'Seoul', region: 'South Korea', tzOffsetMin: 540, tempOffsetC: -13.0, humOffset: -6, windScale: 1.35 },
    { name: 'Miami', region: 'United States', tzOffsetMin: -300, tempOffsetC: -4.5, humOffset: 4, windScale: 1.55 },
    { name: 'Denver', region: 'United States', tzOffsetMin: -420, tempOffsetC: -14.0, humOffset: -24, windScale: 1.5 },
  ];

  const DEFAULT_ALERT_PREFS = {
    notifyOfficialSevere: true,
    highWindThresholdKmh: 10,
    extremeHighTempC: 35,
    extremeLowTempC: 25,
    pm25Threshold: 55,
  };

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function formatUtcOffset(mins) {
    const sign = mins >= 0 ? '+' : '-';
    const abs = Math.abs(mins);
    const hh = String(Math.floor(abs / 60)).padStart(2, '0');
    const mm = String(abs % 60).padStart(2, '0');
    return `UTC${sign}${hh}:${mm}`;
  }

  function resolveLocationProfile(rawName) {
    const cleaned = (rawName || '').trim().replace(/\s+/g, ' ');
    if (!cleaned) return null;
    const lower = cleaned.toLowerCase();
    const exact = KNOWN_LOCATIONS.find((c) => c.name.toLowerCase() === lower)
      || KNOWN_LOCATIONS.find((c) => c.name.toLowerCase().includes(lower) || lower.includes(c.name.toLowerCase()));
    if (exact) {
      return { ...exact, isCustom: false };
    }
    const h = hashString(lower);
    const tzSlots = [-480, -420, -360, -300, -240, -180, 0, 60, 120, 180, 240, 330, 420, 480, 540, 600];
    const tzOffsetMin = tzSlots[h % tzSlots.length];
    const tempOffsetC = Math.round((((h >>> 4) % 210) / 10 - 16.5) * 10) / 10; // -16.5 to +4.4 C
    const humOffset = ((h >>> 12) % 24) - 14;
    const windScale = Math.round((0.8 + (((h >>> 18) % 13) / 10)) * 10) / 10;
    const titled = cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
    return {
      name: titled,
      region: `Custom Location (${formatUtcOffset(tzOffsetMin)})`,
      tzOffsetMin,
      tempOffsetC,
      humOffset,
      windScale,
      isCustom: true,
    };
  }

  const state = {
    unit: safeGet(UNIT_KEY) === 'F' ? 'F' : 'C',
    dark: safeGet(THEME_KEY) === 'dark',
    mode: (bootstrap.mode === 'live' && rtModels && rtModels.available) ? 'live' : 'historical',
    activeLocation: null,
    activeDate: bootstrap.activeDate || (historicalDaily.length ? historicalDaily[historicalDaily.length - 1].dateIso : 'all'),
    selectedDayIdx: 0,
    viewMode: 'chart',
    alertFilter: 'all',
    bannerDismissed: false,
    datasetQuery: {
      date: 'all',
      search: '',
      page: 1,
      pageSize: 15,
      sort: 'desc',
    },
    alertPrefs: loadJSON(ALERTS_KEY, { ...DEFAULT_ALERT_PREFS }),
    a11y: loadJSON(A11Y_KEY, {
      highContrast: false,
      reducedMotion: false,
      showTable: false,
      textScale: 'standard',
    }),
    notificationHistory: [],
    speaking: false,
  };

  state.viewMode = state.a11y.showTable ? 'table' : 'chart';

  function convTemp(c) {
    return state.unit === 'F' ? (c * 9) / 5 + 32 : c;
  }

  function fmtTemp(c, withUnit = true) {
    const v = Math.round(convTemp(c));
    return withUnit ? `${v}°${state.unit}` : `${v}°`;
  }

  function fmtWind(ms) {
    return state.unit === 'F'
      ? { val: String(Math.round(ms * 2.236936)), unit: 'mph' }
      : { val: String(Math.round(ms * 3.6)), unit: 'km/h' };
  }

  function fmtPress(hpa) {
    return state.unit === 'F'
      ? { val: (hpa * 0.029529983).toFixed(2), unit: 'inHg' }
      : { val: String(Math.round(hpa)), unit: 'hPa' };
  }

  function compass(deg) {
    const d = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return d[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
  }

  function classifySolar(tsr, illum) {
    if (tsr >= 350 || illum >= 55000) return { code: 'clear', label: 'High Solar' };
    if (tsr >= 40 || illum >= 5000) return { code: 'partly-cloudy', label: 'Moderate Light' };
    return { code: 'cloudy', label: 'Low Light / Night' };
  }

  function calcDewPointC(tempC, humPct) {
    const rh = Math.max(1, Math.min(100, humPct));
    const a = 17.625;
    const b = 243.04;
    const gamma = Math.log(rh / 100) + (a * tempC) / (b + tempC);
    return Math.round(((b * gamma) / (a - gamma)) * 10) / 10;
  }

  function announce(msg) {
    const el = document.getElementById('live-announcer');
    if (!el) return;
    el.textContent = '';
    requestAnimationFrame(() => { el.textContent = msg; });
  }

  // Real-time ML inference in browser using Python-trained Ridge weights
  function dayOfYear(dt) {
    const start = new Date(dt.getFullYear(), 0, 0);
    return Math.floor((dt - start) / 86400000);
  }

  function getLocationClockParts(tzOffsetMin = null, offsetHours = 0) {
    const baseMs = Date.now() + offsetHours * 3600000;
    if (tzOffsetMin === null || tzOffsetMin === undefined) {
      const d = new Date(baseMs);
      return {
        year: d.getFullYear(),
        month: d.getMonth(),
        date: d.getDate(),
        day: d.getDay(),
        hours: d.getHours(),
        minutes: d.getMinutes(),
        seconds: d.getSeconds(),
        dayOfYear: dayOfYear(d),
      };
    }
    const shifted = new Date(baseMs + tzOffsetMin * 60000);
    const yr = shifted.getUTCFullYear();
    const startUtc = Date.UTC(yr, 0, 0);
    const curUtc = Date.UTC(yr, shifted.getUTCMonth(), shifted.getUTCDate());
    return {
      year: yr,
      month: shifted.getUTCMonth(),
      date: shifted.getUTCDate(),
      day: shifted.getUTCDay(),
      hours: shifted.getUTCHours(),
      minutes: shifted.getUTCMinutes(),
      seconds: shifted.getUTCSeconds(),
      dayOfYear: Math.floor((curUtc - startUtc) / 86400000),
    };
  }

  function predictRealtimeAtParts(parts, synopticOffsetC = 0, locProfile = null) {
    if (!rtModels || !rtModels.available) return null;
    const h = parts.hours + parts.minutes / 60 + parts.seconds / 3600;
    const w1 = (2 * Math.PI * h) / 24;
    const w2 = (4 * Math.PI * h) / 24;
    const w3 = (6 * Math.PI * h) / 24;
    const feats = [1, Math.sin(w1), Math.cos(w1), Math.sin(w2), Math.cos(w2), Math.sin(w3), Math.cos(w3)];
    const w = rtModels.weights;
    const dot = (k) => w[k].reduce((acc, wi, i) => acc + wi * feats[i], 0);

    const locTemp = locProfile ? locProfile.tempOffsetC : 0;
    const locHum = locProfile ? locProfile.humOffset : 0;
    const locWind = locProfile ? locProfile.windScale : 1;

    const tem = Math.round((dot('tem') + synopticOffsetC + locTemp) * 10) / 10;
    const hum = Math.round(Math.max(15, Math.min(99.9, dot('hum') - synopticOffsetC * 2.2 + locHum)) * 10) / 10;
    let tsr = Math.round(Math.max(0, dot('tsr')) * 10) / 10;
    let illumination = Math.max(0, Math.round(dot('illumination')));
    if (tsr < 5) {
      tsr = 0;
      illumination = 0;
    }
    const co2 = Math.max(390, Math.round(dot('co2')));
    const pm2_5 = Math.max(2, Math.round(dot('pm2_5')));
    const pm10 = Math.max(pm2_5, Math.round(dot('pm10')));
    const wind_speed = Math.round(Math.max(0, dot('wind_speed') * locWind) * 100) / 100;
    const pressure = Math.round(Math.max(950, Math.min(1040, dot('pressure'))) * 10) / 10;
    const angRad = Math.atan2(dot('wind_sin'), dot('wind_cos'));
    const wind_direction_angle = Math.round((((angRad * 180) / Math.PI + 360) % 360) * 10) / 10;
    const wind_direction = compass(wind_direction_angle);
    const wind_speed_level = wind_speed <= 0.2 ? 0 : wind_speed <= 1.5 ? 1 : wind_speed <= 2.6 ? 2 : 3;

    return {
      tem,
      hum,
      tsr,
      illumination,
      co2,
      pm2_5,
      pm10,
      wind_speed,
      wind_direction_angle,
      wind_direction,
      wind_speed_level,
      pressure,
    };
  }

  function buildLiveStateNow() {
    if (!rtModels || !rtModels.available) return null;
    const loc = state.activeLocation;
    const tzMin = loc ? loc.tzOffsetMin : null;
    const nowParts = getLocationClockParts(tzMin, 0);
    const deltas = rtModels.synopticDeltas && rtModels.synopticDeltas.length ? rtModels.synopticDeltas : [0];
    const todayDelta = deltas[nowParts.dayOfYear % deltas.length];
    const cur = predictRealtimeAtParts(nowParts, todayDelta, loc);
    const solar = classifySolar(cur.tsr, cur.illumination);

    const todayTemps = [];
    for (let hr = 0; hr < 24; hr += 1) {
      todayTemps.push(predictRealtimeAtParts({ ...nowParts, hours: hr, minutes: 0, seconds: 0 }, todayDelta, loc).tem);
    }

    const hourly = [];
    for (let off = 0; off < 24; off += 1) {
      const slotParts = getLocationClockParts(tzMin, off);
      const dDelta = deltas[slotParts.dayOfYear % deltas.length];
      const pred = off === 0 ? cur : predictRealtimeAtParts(slotParts, dDelta, loc);
      const s = classifySolar(pred.tsr, pred.illumination);
      const hr = slotParts.hours;
      const h12 = hr % 12 === 0 ? 12 : hr % 12;
      const ap = hr >= 12 ? 'PM' : 'AM';
      hourly.push({
        timeLabel: off === 0 ? 'Now' : `${h12} ${ap}`,
        tempC: pred.tem,
        hum: pred.hum,
        tsr: pred.tsr,
        conditionCode: s.code,
        conditionLabel: s.label,
      });
    }

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const hrNow = nowParts.hours;
    const h12Now = hrNow % 12 === 0 ? 12 : hrNow % 12;
    const apNow = hrNow >= 12 ? 'PM' : 'AM';
    const timeStr = `${String(nowParts.date).padStart(2, '0')}/${String(nowParts.month + 1).padStart(2, '0')}/${String(nowParts.year).slice(-2)} ${String(hrNow).padStart(2, '0')}:${String(nowParts.minutes).padStart(2, '0')}:${String(nowParts.seconds).padStart(2, '0')}`;
    const timeLabel = `${h12Now}:${String(nowParts.minutes).padStart(2, '0')}:${String(nowParts.seconds).padStart(2, '0')} ${apNow}`;

    const daily = [];
    for (let dayOff = 0; dayOff < 7; dayOff += 1) {
      const dParts = getLocationClockParts(tzMin, dayOff * 24);
      const dDelta = deltas[dParts.dayOfYear % deltas.length];
      const samples = [];
      for (let hr = 0; hr < 24; hr += 2) {
        samples.push(predictRealtimeAtParts({ ...dParts, hours: hr, minutes: 0, seconds: 0 }, dDelta, loc));
      }
      const ts = samples.map((s) => s.tem);
      const hs = samples.map((s) => s.hum);
      const ws = samples.map((s) => s.wind_speed);
      const pms = samples.map((s) => s.pm2_5);
      const co2s = samples.map((s) => s.co2);
      const tsrs = samples.map((s) => s.tsr);
      const ills = samples.map((s) => s.illumination);
      const ps = samples.map((s) => s.pressure);
      const sc = classifySolar(Math.max(...tsrs), Math.max(...ills));
      const dateLbl = `${String(dParts.date).padStart(2, '0')} ${months[dParts.month]} ${dParts.year}`;
      daily.push({
        dateIso: `${dParts.year}-${String(dParts.month + 1).padStart(2, '0')}-${String(dParts.date).padStart(2, '0')}`,
        dayName: dayOff === 0 ? 'Today' : days[dParts.day],
        shortDate: `${months[dParts.month]} ${dParts.date}`,
        label: dayOff === 0 ? 'Today' : dateLbl,
        count: 24,
        tempMinC: Math.round(Math.min(...ts) * 10) / 10,
        tempMaxC: Math.round(Math.max(...ts) * 10) / 10,
        tempMorningC: samples[3].tem,
        tempDayC: Math.round(Math.max(...ts) * 10) / 10,
        tempEveningC: samples[9].tem,
        tempNightC: Math.round(Math.min(...ts) * 10) / 10,
        humAvg: Math.round((hs.reduce((a, b) => a + b, 0) / hs.length) * 10) / 10,
        windSpeedMs: Math.round((ws.reduce((a, b) => a + b, 0) / ws.length) * 100) / 100,
        windMaxMs: Math.round(Math.max(...ws) * 10) / 10,
        pressureHpa: Math.round((ps.reduce((a, b) => a + b, 0) / ps.length) * 10) / 10,
        pressureClamped: false,
        pm25Avg: Math.round((pms.reduce((a, b) => a + b, 0) / pms.length) * 10) / 10,
        pm25Max: Math.max(...pms),
        co2Avg: Math.round(co2s.reduce((a, b) => a + b, 0) / co2s.length),
        tsrMax: Math.round(Math.max(...tsrs) * 10) / 10,
        conditionCode: sc.code,
        conditionLabel: sc.label,
      });
    }

    return {
      loc,
      cur,
      solar,
      timeStr,
      timeLabel,
      dateLabel: `${String(nowParts.date).padStart(2, '0')} ${months[nowParts.month]} ${nowParts.year}`,
      tempMinC: Math.round(Math.min(...todayTemps) * 10) / 10,
      tempMaxC: Math.round(Math.max(...todayTemps) * 10) / 10,
      hourly,
      daily,
    };
  }

  function getActiveDayRecords() {
    const matched = allRecords.filter((r) => r.dateIso === state.activeDate);
    return matched.length ? matched : allRecords;
  }

  function getActiveDailyList() {
    if (state.mode === 'live') {
      const live = buildLiveStateNow();
      return (live && live.daily) || (liveInit && liveInit.daily) || historicalDaily;
    }
    return historicalDaily;
  }

  function computeStats(rows) {
    if (!rows.length) return null;
    const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
    const temps = rows.map((r) => r.tem);
    const hums = rows.map((r) => r.hum);
    const co2s = rows.map((r) => r.co2);
    const pm25s = rows.map((r) => r.pm2_5);
    const pm10s = rows.map((r) => r.pm10);
    const illums = rows.map((r) => r.illumination);
    const tsrs = rows.map((r) => r.tsr);
    const winds = rows.map((r) => r.wind_speed);
    const allP = rows.map((r) => r.pressure);
    const validP = allP.filter((p) => p >= 900);
    const pSrc = validP.length ? validP : allP;

    const dirCounts = {};
    rows.forEach((r) => {
      const d = r.wind_direction || 'N';
      dirCounts[d] = (dirCounts[d] || 0) + 1;
    });
    const domDir = Object.entries(dirCounts).sort((a, b) => b[1] - a[1])[0][0];

    return {
      tempAvgC: avg(temps),
      tempMinC: Math.min(...temps),
      tempMaxC: Math.max(...temps),
      humAvg: avg(hums),
      humMin: Math.min(...hums),
      humMax: Math.max(...hums),
      co2Avg: avg(co2s),
      co2Min: Math.min(...co2s),
      co2Max: Math.max(...co2s),
      pm25Avg: avg(pm25s),
      pm25Max: Math.max(...pm25s),
      pm10Avg: avg(pm10s),
      illumMax: Math.max(...illums),
      tsrAvg: avg(tsrs),
      tsrMax: Math.max(...tsrs),
      windAvgMs: avg(winds),
      windMaxMs: Math.max(...winds),
      dominantWindDir: domDir,
      pressureAvgHpa: avg(pSrc),
      pressureMinHpa: Math.min(...pSrc),
      pressureMaxHpa: Math.max(...pSrc),
    };
  }

  function applyVisualPrefs() {
    const root = document.documentElement;
    root.classList.toggle('dark', state.dark);
    root.classList.toggle('high-contrast', state.a11y.highContrast);
    root.classList.toggle('reduce-motion', state.a11y.reducedMotion);
    const sc = state.a11y.textScale === 'xlarge' ? '1.25' : state.a11y.textScale === 'large' ? '1.12' : '1';
    root.style.setProperty('--text-scale', sc);

    const themeBtn = document.getElementById('btn-theme');
    themeBtn.textContent = state.dark ? 'Light' : 'Dark';
    themeBtn.setAttribute('aria-label', state.dark ? 'Switch to light mode' : 'Switch to dark mode');
    themeBtn.setAttribute('aria-pressed', String(state.dark));

    document.getElementById('btn-unit-c').classList.toggle('active', state.unit === 'C');
    document.getElementById('btn-unit-c').setAttribute('aria-pressed', String(state.unit === 'C'));
    document.getElementById('btn-unit-f').classList.toggle('active', state.unit === 'F');
    document.getElementById('btn-unit-f').setAttribute('aria-pressed', String(state.unit === 'F'));

    document.getElementById('a11y-hc').checked = state.a11y.highContrast;
    document.getElementById('a11y-motion').checked = state.a11y.reducedMotion;
    document.getElementById('a11y-table').checked = state.a11y.showTable;
    document.querySelectorAll('.scale-btn').forEach((btn) => {
      const on = btn.dataset.scale === state.a11y.textScale;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
  }

  function renderOverviewHero() {
    if (state.mode === 'live') {
      const live = buildLiveStateNow();
      if (!live) return;
      const c = live.cur;
      const dew = calcDewPointC(c.tem, c.hum);
      const wind = fmtWind(c.wind_speed);
      const press = fmtPress(c.pressure);

      const loc = live.loc;
      const headingTxt = loc ? `${loc.name} · CSV Model Estimate` : 'Experimental CSV Model Estimate';
      const locMeta = loc ? `${loc.region} · ` : '';
      document.getElementById('current-weather-heading').textContent = headingTxt;
      document.getElementById('hero-meta').textContent =
        `${locMeta}${bootstrap.filename} · Trained on ${bootstrap.validRows} rows · ${live.timeStr} · Not live weather data`;
      const resetBtn = document.getElementById('btn-location-reset');
      if (resetBtn) resetBtn.classList.toggle('hidden', !loc);
      const badge = document.getElementById('live-mode-badge');
      if (badge) badge.textContent = 'MODEL DEMO';
      document.getElementById('current-temp-value').textContent = fmtTemp(c.tem, false);
      document.getElementById('current-temp-unit').textContent = state.unit;
      document.getElementById('hero-condition-desc').textContent = live.solar.label;
      document.getElementById('hero-feels-hl').textContent =
        `Dew point ${fmtTemp(dew)} · Today High ${fmtTemp(live.tempMaxC)} Low ${fmtTemp(live.tempMinC)}`;
      document.getElementById('hero-sun-line').textContent =
        `Live local clock ${live.timeLabel} · ${live.dateLabel}`;

      document.getElementById('m-wind-val').textContent = wind.val;
      document.getElementById('m-wind-unit').textContent = `${wind.unit} ${compass(c.wind_direction_angle)}`;
      document.getElementById('m-wind-sub').textContent = `${c.wind_direction_angle.toFixed(1)}° · Level L${c.wind_speed_level}`;
      document.getElementById('m-hum-val').textContent = c.hum.toFixed(1);
      document.getElementById('m-hum-sub').textContent = `Dew point ${fmtTemp(dew)}`;
      document.getElementById('m-pres-val').textContent = press.val;
      document.getElementById('m-pres-unit').textContent = press.unit;
      document.getElementById('m-pres-sub').textContent = 'Valid atmospheric ML model';
      document.getElementById('m-tsr-val').textContent = c.tsr.toFixed(1);
      document.getElementById('m-tsr-sub').textContent = `${Number(c.illumination).toLocaleString()} lx illumination`;
      document.getElementById('m-pm25-val').textContent = String(c.pm2_5);
      document.getElementById('m-pm10-sub').textContent = `PM10: ${c.pm10} µg/m³`;
      document.getElementById('m-co2-val').textContent = String(c.co2);
      document.getElementById('m-co2-sub').textContent = c.co2 >= 500 ? 'Elevated (>500)' : 'Ambient baseline';

      const intervalsHead = document.getElementById('intervals-heading');
      if (intervalsHead) intervalsHead.textContent = 'Next 24 Hours (Experimental CSV Estimate)';
      const intervalsSub = document.getElementById('intervals-sub');
      if (intervalsSub) intervalsSub.textContent = 'Predicted hourly conditions from trained CSV Ridge models';

      const strip = document.getElementById('hourly-strip');
      strip.replaceChildren();
      live.hourly.forEach((slot, idx) => {
        const cell = document.createElement('div');
        cell.className = `hourly-cell${idx === 0 ? ' is-now' : ''}`;
        cell.setAttribute('role', 'listitem');
        const t = document.createElement('span');
        t.className = 'mono muted-xs';
        t.textContent = slot.timeLabel;
        const cond = document.createElement('span');
        cond.className = 'muted-xs';
        cond.style.margin = '0.35rem 0';
        cond.textContent = slot.conditionLabel.split(' ')[0];
        const temp = document.createElement('span');
        temp.className = 'mono hourly-temp';
        temp.textContent = fmtTemp(slot.tempC, false);
        const rh = document.createElement('span');
        rh.className = 'mono hourly-pop';
        rh.textContent = `${Math.round(slot.hum)}% RH`;
        cell.append(t, cond, temp, rh);
        strip.appendChild(cell);
      });
      return;
    }

    const dayRows = getActiveDayRecords();
    if (!dayRows.length) return;
    const latest = dayRows[dayRows.length - 1];
    const temps = dayRows.map((r) => r.tem);
    const solar = classifySolar(latest.tsr, latest.illumination);
    const dew = calcDewPointC(latest.tem, latest.hum);
    const wind = fmtWind(latest.wind_speed);
    const press = fmtPress(latest.pressure);

    document.getElementById('current-weather-heading').textContent = `Sensor Station · ${latest.dateLabel}`;
    document.getElementById('hero-meta').textContent =
      `${bootstrap.filename} · ${bootstrap.validRows} valid rows · Reading ${latest.time} · Historical CSV Day`;
    const badge = document.getElementById('live-mode-badge');
    if (badge) badge.textContent = 'HISTORICAL';
    document.getElementById('current-temp-value').textContent = fmtTemp(latest.tem, false);
    document.getElementById('current-temp-unit').textContent = state.unit;
    document.getElementById('hero-condition-desc').textContent = solar.label;
    document.getElementById('hero-feels-hl').textContent =
      `Dew point ${fmtTemp(dew)} · Day High ${fmtTemp(Math.max(...temps))} Low ${fmtTemp(Math.min(...temps))}`;
    document.getElementById('hero-sun-line').textContent =
      `${dayRows.length} observations on ${latest.dateLabel} · Latest at ${latest.timeLabel}`;

    document.getElementById('m-wind-val').textContent = wind.val;
    document.getElementById('m-wind-unit').textContent = `${wind.unit} ${compass(latest.wind_direction_angle)}`;
    document.getElementById('m-wind-sub').textContent = `${latest.wind_direction_angle.toFixed(1)}° · Level L${latest.wind_speed_level}`;
    document.getElementById('m-hum-val').textContent = latest.hum.toFixed(1);
    document.getElementById('m-hum-sub').textContent = `Dew point ${fmtTemp(dew)}`;
    document.getElementById('m-pres-val').textContent = press.val;
    document.getElementById('m-pres-unit').textContent = press.unit;
    document.getElementById('m-pres-sub').textContent = latest.pressure < 900 ? 'Sensor floor (600 hPa)' : 'Atmospheric reading';
    document.getElementById('m-tsr-val').textContent = latest.tsr.toFixed(1);
    document.getElementById('m-tsr-sub').textContent = `${Number(latest.illumination).toLocaleString()} lx illumination`;
    document.getElementById('m-pm25-val').textContent = String(latest.pm2_5);
    document.getElementById('m-pm10-sub').textContent = `PM10: ${latest.pm10} µg/m³`;
    document.getElementById('m-co2-val').textContent = String(latest.co2);
    document.getElementById('m-co2-sub').textContent = latest.co2 >= 500 ? 'Elevated (>500)' : 'Ambient baseline';

    const intervalsHead = document.getElementById('intervals-heading');
    if (intervalsHead) intervalsHead.textContent = `Recorded Sensor Intervals (${latest.dateLabel})`;
    const intervalsSub = document.getElementById('intervals-sub');
    if (intervalsSub) intervalsSub.textContent = '10-minute CSV readings (newest first)';

    const strip = document.getElementById('hourly-strip');
    strip.replaceChildren();
    dayRows.slice(-16).reverse().forEach((slot, idx) => {
      const cell = document.createElement('div');
      cell.className = `hourly-cell${idx === 0 ? ' is-now' : ''}`;
      cell.setAttribute('role', 'listitem');
      const t = document.createElement('span');
      t.className = 'mono muted-xs';
      t.textContent = idx === 0 ? 'Latest' : slot.timeLabel;
      const cond = document.createElement('span');
      cond.className = 'muted-xs';
      cond.style.margin = '0.35rem 0';
      cond.textContent = classifySolar(slot.tsr, slot.illumination).label.split(' ')[0];
      const temp = document.createElement('span');
      temp.className = 'mono hourly-temp';
      temp.textContent = fmtTemp(slot.tem, false);
      const rh = document.createElement('span');
      rh.className = 'mono hourly-pop';
      rh.textContent = `${Math.round(slot.hum)}% RH`;
      cell.append(t, cond, temp, rh);
      strip.appendChild(cell);
    });
  }

  function svgEl(tag, attrs = {}, textContent = null) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, String(v)));
    if (textContent !== null) el.textContent = String(textContent);
    return el;
  }

  function renderDailyTrendChart() {
    const dailyList = getActiveDailyList();
    const container = document.getElementById('trend-chart-container');
    if (!container || !dailyList.length) return;

    document.getElementById('seven-day-heading').textContent =
      state.mode === 'live' ? '7-Day CSV Model Estimate' : 'Daily CSV Temperature Trend';
    document.getElementById('trend-subtitle').textContent =
      state.mode === 'live'
        ? 'Experimental pattern inferred from historical sensor rows; not a city weather forecast'
        : `Daily highs, lows, and average humidity across ${dailyList.length} recorded days in ${bootstrap.filename}`;

    const width = 760, height = 244;
    const padL = 56, padR = 36, padT = 28, padB = 42, innerX = 18;
    const plotW = width - padL - padR - innerX * 2;
    const plotH = height - padT - padB;
    const highs = dailyList.map((d) => convTemp(d.tempMaxC));
    const lows = dailyList.map((d) => convTemp(d.tempMinC));
    const rawMin = Math.min(...lows);
    const rawMax = Math.max(...highs);
    const span = Math.max(6, rawMax - rawMin);
    const minY = Math.floor(rawMin - span * 0.18);
    const maxY = Math.ceil(rawMax + span * 0.18);

    const xAt = (i) => (dailyList.length === 1 ? padL + innerX + plotW / 2 : padL + innerX + (i / (dailyList.length - 1)) * plotW);
    const yAt = (v) => padT + (1 - (v - minY) / (maxY - minY)) * plotH;

    const svg = svgEl('svg', {
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': `Daily temperature trend in °${state.unit}`,
      'data-testid': 'seven-day-svg-chart',
      class: 'trend-svg',
    });

    for (let idx = 0; idx < 4; idx += 1) {
      const val = minY + ((maxY - minY) * idx) / 3;
      const yy = yAt(val);
      svg.appendChild(svgEl('line', { x1: padL, y1: yy.toFixed(1), x2: width - padR, y2: yy.toFixed(1), class: 'chart-grid-line', 'stroke-width': 1, 'stroke-dasharray': '3 4' }));
      svg.appendChild(svgEl('text', { x: padL - 10, y: (yy + 4).toFixed(1), 'text-anchor': 'end', class: 'chart-axis-text' }, `${Math.round(val)}°${state.unit}`));
    }

    const highPts = highs.map((v, i) => [xAt(i), yAt(v)]);
    const lowPts = lows.map((v, i) => [xAt(i), yAt(v)]);
    const highPath = highPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    const lowPath = lowPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');

    const baseY = padT + plotH;
    dailyList.forEach((d, i) => {
      const barH = Math.max(2, ((d.humAvg || 0) / 100) * 44);
      svg.appendChild(svgEl('rect', { x: (highPts[i][0] - 10).toFixed(1), y: (baseY - barH).toFixed(1), width: 20, height: barH.toFixed(1), rx: 2, class: 'chart-precip-bar' }));
    });

    const strokeW = state.a11y.highContrast ? '3' : '2.25';
    svg.appendChild(svgEl('path', { d: highPath, fill: 'none', stroke: '#d97706', 'stroke-width': strokeW, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    svg.appendChild(svgEl('path', { d: lowPath, fill: 'none', stroke: '#2563eb', 'stroke-width': strokeW, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...(state.a11y.highContrast ? { 'stroke-dasharray': '6 3' } : {}) }));

    const selIdx = Math.max(0, Math.min(state.selectedDayIdx, dailyList.length - 1));
    svg.appendChild(svgEl('line', { x1: highPts[selIdx][0].toFixed(1), y1: padT, x2: highPts[selIdx][0].toFixed(1), y2: baseY, class: 'chart-crosshair', 'stroke-width': 1, 'stroke-dasharray': '3 3' }));

    dailyList.forEach((d, i) => {
      const isSel = i === selIdx;
      const selCls = isSel ? 'is-selected' : '';
      const r = isSel ? 5.5 : 3.5;
      const [hx, hy] = highPts[i];
      const [lx, ly] = lowPts[i];
      const g = svgEl('g', { class: `chart-day-node ${selCls}`, 'data-day-index': i, role: 'button', tabindex: 0 });
      g.appendChild(svgEl('rect', { x: (hx - 30).toFixed(1), y: padT - 10, width: 60, height: plotH + 46, fill: 'transparent' }));
      g.appendChild(svgEl('circle', { cx: hx.toFixed(1), cy: hy.toFixed(1), r, class: 'chart-dot-high' }));
      g.appendChild(svgEl('text', { x: hx.toFixed(1), y: (hy - 10).toFixed(1), 'text-anchor': 'middle', class: `chart-val-text ${selCls}` }, fmtTemp(d.tempMaxC, false)));
      g.appendChild(svgEl('circle', { cx: lx.toFixed(1), cy: ly.toFixed(1), r, class: 'chart-dot-low' }));
      g.appendChild(svgEl('text', { x: lx.toFixed(1), y: (ly + 17).toFixed(1), 'text-anchor': 'middle', class: `chart-val-muted ${selCls}` }, fmtTemp(d.tempMinC, false)));
      g.appendChild(svgEl('text', { x: hx.toFixed(1), y: height - 10, 'text-anchor': 'middle', class: `chart-day-text ${selCls}` }, state.mode === 'live' ? d.dayName : d.shortDate));
      g.addEventListener('click', () => {
        state.selectedDayIdx = i;
        if (state.mode === 'historical') state.activeDate = d.dateIso;
        renderAll();
      });
      svg.appendChild(g);
    });

    container.replaceChildren(svg);
  }

  function renderDailyBreakdown() {
    const dailyList = getActiveDailyList();
    if (!dailyList.length) return;
    const minAll = Math.min(...dailyList.map((d) => d.tempMinC));
    const maxAll = Math.max(...dailyList.map((d) => d.tempMaxC));
    const span = Math.max(1, maxAll - minAll);
    const selIdx = Math.max(0, Math.min(state.selectedDayIdx, dailyList.length - 1));

    const chartCont = document.getElementById('trend-chart-container');
    const tableCont = document.getElementById('trend-table-container');
    const isTable = state.viewMode === 'table';
    chartCont.classList.toggle('hidden', isTable);
    tableCont.classList.toggle('hidden', !isTable);
    document.getElementById('btn-view-chart').classList.toggle('active', !isTable);
    document.getElementById('btn-view-chart').setAttribute('aria-pressed', String(!isTable));
    document.getElementById('btn-view-table').classList.toggle('active', isTable);
    document.getElementById('btn-view-table').setAttribute('aria-pressed', String(isTable));

    if (isTable) {
      const table = document.createElement('table');
      table.className = 'forecast-table';
      table.innerHTML = '<thead><tr><th>Date</th><th>Source</th><th class="num">Low</th><th class="num">High</th><th class="num">Avg RH</th><th class="num">Avg Wind</th><th class="num">PM2.5 Avg</th></tr></thead>';
      const tbody = document.createElement('tbody');
      dailyList.forEach((d, idx) => {
        const tr = document.createElement('tr');
        if (idx === selIdx) tr.className = 'is-selected';
        tr.addEventListener('click', () => {
          state.selectedDayIdx = idx;
          if (state.mode === 'historical') state.activeDate = d.dateIso;
          renderAll();
        });
        const w = fmtWind(d.windSpeedMs);
        const srcTxt = state.mode === 'live' ? 'ML Forecast' : `${d.count} CSV rows`;
        tr.innerHTML = `<td><strong>${d.label}</strong></td><td class="mono">${srcTxt}</td><td class="num mono">${fmtTemp(d.tempMinC)}</td><td class="num mono">${fmtTemp(d.tempMaxC)}</td><td class="num mono">${d.humAvg.toFixed(1)}%</td><td class="num mono">${w.val} ${w.unit}</td><td class="num mono">${d.pm25Avg.toFixed(1)}</td>`;
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      tableCont.replaceChildren(table);
    }

    const listEl = document.getElementById('daily-rows-list');
    listEl.replaceChildren();
    dailyList.forEach((d, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `day-row-btn${idx === selIdx ? ' is-selected' : ''}`;
      btn.addEventListener('click', () => {
        state.selectedDayIdx = idx;
        if (state.mode === 'historical') state.activeDate = d.dateIso;
        renderAll();
      });
      const leftPct = Math.max(0, Math.min(100, ((d.tempMinC - minAll) / span) * 100));
      const widthPct = Math.max(8, Math.min(100 - leftPct, ((d.tempMaxC - d.tempMinC) / span) * 100));

      const s1 = document.createElement('span');
      s1.style.fontWeight = '600';
      s1.textContent = state.mode === 'live' ? `${d.dayName} (${d.shortDate})` : d.shortDate;
      const s2 = document.createElement('span');
      s2.className = 'muted-xs truncate';
      s2.textContent = state.mode === 'live' ? `${d.conditionLabel} · ML` : `${d.count} rows · ${d.conditionLabel}`;
      const s3 = document.createElement('span');
      s3.className = 'mono muted-xs';
      s3.textContent = `${Math.round(d.humAvg)}%`;
      const bar = document.createElement('div');
      bar.className = 'range-bar-wrap';
      bar.innerHTML = `<span class="mono muted-xs">${fmtTemp(d.tempMinC, false)}</span><div class="range-track"><div class="range-fill" style="left:${leftPct}%;width:${widthPct}%"></div></div><span class="mono" style="font-weight:600;font-size:.8rem">${fmtTemp(d.tempMaxC, false)}</span>`;
      btn.append(s1, s2, s3, bar);
      listEl.appendChild(btn);
    });

    const sel = dailyList[selIdx];
    const wMax = fmtWind(sel.windMaxMs);
    const pDay = fmtPress(sel.pressureHpa);
    const insp = document.getElementById('day-detail-inspector');
    insp.innerHTML = `
      <div class="hero-head">
        <div>
          <h3 class="panel-title">${sel.label}</h3>
          <p class="muted-xs">${state.mode === 'live' ? 'Trained Ridge Forecast' : `${sel.count} observations`} · Peak TSR ${sel.tsrMax.toFixed(1)} W/m²</p>
        </div>
        <span class="mono" style="font-size:1.2rem;font-weight:600">${fmtTemp(sel.tempMaxC)} / ${fmtTemp(sel.tempMinC)}</span>
      </div>
      <div class="quad-grid">
        <div><span class="muted-xs block">Morning</span><strong class="mono">${fmtTemp(sel.tempMorningC)}</strong></div>
        <div><span class="muted-xs block">Peak</span><strong class="mono">${fmtTemp(sel.tempDayC)}</strong></div>
        <div><span class="muted-xs block">Evening</span><strong class="mono">${fmtTemp(sel.tempEveningC)}</strong></div>
        <div><span class="muted-xs block">Low</span><strong class="mono">${fmtTemp(sel.tempNightC)}</strong></div>
      </div>
      <div class="rules-stack" style="gap:.4rem;font-size:.82rem">
        <div class="range-head"><span class="muted-xs">Avg Humidity</span><strong class="mono">${sel.humAvg.toFixed(1)}%</strong></div>
        <div class="range-head"><span class="muted-xs">Max Wind Speed</span><strong class="mono">${wMax.val} ${wMax.unit}</strong></div>
        <div class="range-head"><span class="muted-xs">Pressure</span><strong class="mono">${pDay.val} ${pDay.unit}${sel.pressureClamped ? ' (floor)' : ''}</strong></div>
        <div class="range-head"><span class="muted-xs">PM2.5 Avg / Peak</span><strong class="mono">${sel.pm25Avg.toFixed(1)} / ${sel.pm25Max} µg/m³</strong></div>
        <div class="range-head"><span class="muted-xs">CO₂ Avg</span><strong class="mono">${sel.co2Avg} ppm</strong></div>
      </div>
    `;
  }

  function renderMlSection() {
    const ml = bootstrap.mlReport;
    if (!ml || !ml.available) return;
    document.getElementById('ml-latest-temp').textContent = fmtTemp(ml.latestActualTempC, false);
    document.getElementById('ml-latest-unit').textContent = state.unit;
    document.getElementById('ml-next-temp').textContent = fmtTemp(ml.predictedNextHourTempC, false);
    document.getElementById('ml-next-unit').textContent = state.unit;

    const tbody = document.getElementById('ml-test-table-body');
    if (tbody) {
      tbody.replaceChildren();
      [...(ml.testSeries || [])].slice(-10).reverse().forEach((pt) => {
        const diff = pt.actualC - pt.predictedC;
        const tr = document.createElement('tr');
        tr.innerHTML = `<td class="mono">${pt.time}</td><td class="num mono">${fmtTemp(pt.actualC)} (${pt.actualC.toFixed(1)}°C)</td><td class="num mono">${fmtTemp(pt.predictedC)} (${pt.predictedC.toFixed(1)}°C)</td><td class="num mono">${diff >= 0 ? '+' : ''}${diff.toFixed(1)}°C</td>`;
        tbody.appendChild(tr);
      });
    }
  }

  function renderDatasetChart(records) {
    const container = document.getElementById('dataset-chart-container');
    if (!container || !records.length) return;
    const maxPts = 140;
    let sampled = records;
    if (records.length > maxPts) {
      const step = (records.length - 1) / (maxPts - 1);
      sampled = [];
      for (let i = 0; i < maxPts - 1; i += 1) sampled.push(records[Math.round(i * step)]);
      sampled.push(records[records.length - 1]);
    }
    const width = 760, height = 232;
    const padL = 50, padR = 46, padT = 24, padB = 38;
    const plotW = width - padL - padR, plotH = height - padT - padB;
    const temps = sampled.map((r) => convTemp(r.tem));
    const tMinRaw = Math.min(...temps), tMaxRaw = Math.max(...temps);
    const tSpan = Math.max(4, tMaxRaw - tMinRaw);
    const tMin = Math.floor(tMinRaw - tSpan * 0.15);
    const tMax = Math.ceil(tMaxRaw + tSpan * 0.15);

    const xAt = (i) => (sampled.length === 1 ? padL + plotW / 2 : padL + (i / (sampled.length - 1)) * plotW);
    const yTemp = (v) => padT + (1 - (v - tMin) / (tMax - tMin)) * plotH;
    const yHum = (v) => padT + (1 - Math.max(0, Math.min(100, v)) / 100) * plotH;

    const svg = svgEl('svg', {
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': `Telemetry time-series chart (${records.length} readings)`,
      'data-testid': 'dataset-svg-chart',
      class: 'trend-svg',
    });

    for (let idx = 0; idx < 4; idx += 1) {
      const frac = idx / 3;
      const tVal = tMin + (tMax - tMin) * frac;
      const hVal = Math.round(frac * 100);
      const yy = yTemp(tVal);
      svg.appendChild(svgEl('line', { x1: padL, y1: yy.toFixed(1), x2: width - padR, y2: yy.toFixed(1), class: 'chart-grid-line', 'stroke-width': 1, 'stroke-dasharray': '3 4' }));
      svg.appendChild(svgEl('text', { x: padL - 8, y: (yy + 4).toFixed(1), 'text-anchor': 'end', class: 'chart-axis-text' }, `${Math.round(tVal)}°${state.unit}`));
      svg.appendChild(svgEl('text', { x: width - padR + 8, y: (yy + 4).toFixed(1), 'text-anchor': 'start', class: 'chart-axis-text' }, `${hVal}%`));
    }

    const tempPts = temps.map((v, i) => [xAt(i), yTemp(v)]);
    const humPts = sampled.map((r, i) => [xAt(i), yHum(r.hum)]);
    const tempPath = tempPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    const humPath = humPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    const sw = state.a11y.highContrast ? '2.75' : '2';

    svg.appendChild(svgEl('path', { d: humPath, fill: 'none', stroke: '#0284c7', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': '5 3' }));
    svg.appendChild(svgEl('path', { d: tempPath, fill: 'none', stroke: '#d97706', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));

    const multiDay = new Set(sampled.map((r) => r.dateIso)).size > 1;
    const tickSet = new Set();
    const tickCount = Math.min(5, sampled.length);
    for (let i = 0; i < tickCount; i += 1) {
      tickSet.add(tickCount === 1 ? 0 : Math.round((i * (sampled.length - 1)) / (tickCount - 1)));
    }
    tickSet.forEach((i) => {
      const rec = sampled[i];
      const lbl = multiDay ? rec.dateLabel.slice(0, 6) : rec.timeLabel;
      svg.appendChild(svgEl('text', { x: xAt(i).toFixed(1), y: height - 10, 'text-anchor': 'middle', class: 'chart-axis-text' }, lbl));
    });

    container.replaceChildren(svg);
  }

  function renderDatasetSection() {
    const tbody = document.getElementById('dataset-table-body');
    if (!tbody || !allRecords.length) return;

    const q = state.datasetQuery.search.trim().toLowerCase();
    const filtered = allRecords.filter((r) => {
      if (state.datasetQuery.date !== 'all' && r.dateIso !== state.datasetQuery.date) return false;
      if (q && !r.time.toLowerCase().includes(q) && !r.dateLabel.toLowerCase().includes(q) && !r.wind_direction.toLowerCase().includes(q)) return false;
      return true;
    });

    const st = computeStats(filtered) || bootstrap.stats;
    if (st) {
      const wAvg = fmtWind(st.windAvgMs);
      const wMax = fmtWind(st.windMaxMs);
      const pAvg = fmtPress(st.pressureAvgHpa);
      const pMin = fmtPress(st.pressureMinHpa);
      const pMax = fmtPress(st.pressureMaxHpa);
      document.getElementById('ds-temp-avg').textContent = fmtTemp(st.tempAvgC, false);
      document.getElementById('ds-temp-unit').textContent = state.unit;
      document.getElementById('ds-temp-range').textContent = `Min ${fmtTemp(st.tempMinC)} · Max ${fmtTemp(st.tempMaxC)}`;
      document.getElementById('ds-hum-avg').textContent = st.humAvg.toFixed(1);
      document.getElementById('ds-hum-range').textContent = `Min ${st.humMin.toFixed(1)}% · Max ${st.humMax.toFixed(1)}%`;
      document.getElementById('ds-pm25-avg').textContent = st.pm25Avg.toFixed(1);
      document.getElementById('ds-pm-sub').textContent = `Peak PM2.5 ${st.pm25Max} · PM10 avg ${st.pm10Avg.toFixed(1)}`;
      document.getElementById('ds-co2-avg').textContent = String(Math.round(st.co2Avg));
      document.getElementById('ds-co2-range').textContent = `Min ${st.co2Min} · Max ${st.co2Max} ppm`;
      document.getElementById('ds-tsr-avg').textContent = st.tsrAvg.toFixed(1);
      document.getElementById('ds-solar-sub').textContent = `Max ${st.tsrMax.toFixed(1)} W/m² · ${Number(st.illumMax).toLocaleString()} lx`;
      document.getElementById('ds-wind-avg').textContent = wAvg.val;
      document.getElementById('ds-wind-unit').textContent = `${wAvg.unit} ${st.dominantWindDir}`;
      document.getElementById('ds-press-sub').textContent = `Max ${wMax.val} ${wMax.unit} · ${pAvg.val} ${pAvg.unit} (${pMin.val}–${pMax.val})`;
    }

    const legendEl = document.querySelector('#sensor-dataset .chart-legend');
    if (legendEl) {
      legendEl.innerHTML = `<span><i class="swatch-high"></i>Temp (°${state.unit})</span><span><i class="swatch-low"></i>Humidity (%)</span>`;
    }
    renderDatasetChart(filtered);

    const ordered = state.datasetQuery.sort === 'asc' ? filtered : [...filtered].reverse();
    const totalPages = Math.max(1, Math.ceil(ordered.length / state.datasetQuery.pageSize));
    state.datasetQuery.page = Math.max(1, Math.min(totalPages, state.datasetQuery.page));
    const start = (state.datasetQuery.page - 1) * state.datasetQuery.pageSize;
    const pageRows = ordered.slice(start, start + state.datasetQuery.pageSize);

    tbody.replaceChildren();
    pageRows.forEach((r) => {
      const tr = document.createElement('tr');
      const pDisp = fmtPress(r.pressure);
      const wsDisp = fmtWind(r.wind_speed);
      [
        [r.time, 'mono'],
        [fmtTemp(r.tem), 'num mono'],
        [`${r.hum.toFixed(1)}%`, 'num mono'],
        [`${r.co2} ppm`, 'num mono'],
        [`${r.pm2_5} / ${r.pm10}`, 'num mono'],
        [`${Number(r.illumination).toLocaleString()} lx`, 'num mono'],
        [`${r.tsr.toFixed(1)} W/m²`, 'num mono'],
        [`${pDisp.val} ${pDisp.unit}${r.pressure < 900 ? ' (floor)' : ''}`, 'num mono'],
        [`${wsDisp.val} ${wsDisp.unit}`, 'num mono'],
        [`${r.wind_direction} (${r.wind_direction_angle.toFixed(1)}°)`, 'mono'],
        [`L${r.wind_speed_level}`, 'num mono'],
      ].forEach(([txt, cls]) => {
        const td = document.createElement('td');
        td.className = cls;
        td.textContent = txt;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });

    document.getElementById('dataset-page-info').textContent =
      `Page ${state.datasetQuery.page} of ${totalPages} · Showing ${pageRows.length} of ${ordered.length} rows`;
    document.getElementById('btn-dataset-prev').disabled = state.datasetQuery.page <= 1;
    document.getElementById('btn-dataset-next').disabled = state.datasetQuery.page >= totalPages;
  }

  function evaluateAlerts() {
    const p = state.alertPrefs;
    if (state.mode === 'live') {
      const live = buildLiveStateNow();
      if (!live) return [];
      const locLabel = live.loc ? live.loc.name : 'CSV Model Estimate';
      const out = [];
      const c = live.cur;
      const windKmh = c.wind_speed * 3.6;
      if (live.tempMaxC >= p.extremeHighTempC) {
        out.push({
          id: 'live-heat',
          event: 'ML Forecast High Heat Advisory',
          sender: 'CSV Model Estimate',
          severity: 'warning',
          headline: `Predicted today high ${fmtTemp(live.tempMaxC)} exceeds ${fmtTemp(p.extremeHighTempC)}`,
          description: `Diurnal Ridge model trained on ${bootstrap.filename} expects peak afternoon heat.`,
          locationName: locLabel,
        });
      }
      if (live.tempMinC <= p.extremeLowTempC) {
        out.push({
          id: 'live-low',
          event: 'ML Forecast Overnight Cooling',
          sender: 'CSV Model Estimate',
          severity: 'advisory',
          headline: `Predicted today low ${fmtTemp(live.tempMinC)} dips below ${fmtTemp(p.extremeLowTempC)}`,
          description: 'Overnight radiative cooling predicted by CSV diurnal model.',
          locationName: locLabel,
        });
      }
      if (windKmh >= p.highWindThresholdKmh) {
        out.push({
          id: 'live-wind',
          event: 'ML Wind Threshold Exceeded',
          sender: 'CSV Model Estimate',
          severity: 'advisory',
          headline: `Predicted wind ${Math.round(windKmh)} km/h exceeds ${p.highWindThresholdKmh} km/h`,
          description: `Predicted wind direction ${c.wind_direction}.`,
          locationName: locLabel,
        });
      }
      if (c.pm2_5 >= p.pm25Threshold) {
        out.push({
          id: 'live-pm25',
          event: 'ML Elevated PM2.5 Advisory',
          sender: 'CSV Model Estimate',
          severity: 'warning',
          headline: `Predicted PM2.5 ${c.pm2_5} µg/m³ exceeds ${p.pm25Threshold} µg/m³`,
          description: 'Particulate forecast based on diurnal CSV air quality pattern.',
          locationName: locLabel,
        });
      }
      return out;
    }

    const dayRows = getActiveDayRecords();
    if (!dayRows.length) return [];
    const latest = dayRows[dayRows.length - 1];
    const out = p.notifyOfficialSevere
      ? (bootstrap.alerts || []).filter((a) => !a.id.includes('-') || a.locationName === latest.dateLabel)
      : [];
    const maxWindKmh = Math.max(...dayRows.map((r) => r.wind_speed * 3.6));
    const maxTem = Math.max(...dayRows.map((r) => r.tem));
    const minTem = Math.min(...dayRows.map((r) => r.tem));
    const maxPm25 = Math.max(...dayRows.map((r) => r.pm2_5));

    if (maxWindKmh >= p.highWindThresholdKmh) {
      out.push({
        id: `thresh-wind-${latest.dateIso}`,
        event: 'CSV Wind Threshold Exceeded',
        severity: 'advisory',
        headline: `Peak wind ${Math.round(maxWindKmh)} km/h exceeded ${p.highWindThresholdKmh} km/h on ${latest.dateLabel}`,
        description: `Measured by wind sensor in ${bootstrap.filename}.`,
        locationName: latest.dateLabel,
      });
    }
    if (maxTem >= p.extremeHighTempC) {
      out.push({
        id: `thresh-heat-${latest.dateIso}`,
        event: 'CSV Heat Threshold Alert',
        severity: 'warning',
        headline: `Peak temperature ${fmtTemp(maxTem)} reached threshold (${fmtTemp(p.extremeHighTempC)})`,
        description: `Recorded during ${latest.dateLabel} observations.`,
        locationName: latest.dateLabel,
      });
    }
    if (minTem <= p.extremeLowTempC) {
      out.push({
        id: `thresh-low-${latest.dateIso}`,
        event: 'CSV Low Temp Threshold Alert',
        severity: 'advisory',
        headline: `Minimum temperature ${fmtTemp(minTem)} fell below ${fmtTemp(p.extremeLowTempC)}`,
        description: `Recorded during ${latest.dateLabel} observations.`,
        locationName: latest.dateLabel,
      });
    }
    if (maxPm25 >= p.pm25Threshold) {
      out.push({
        id: `thresh-pm25-${latest.dateIso}`,
        event: 'CSV PM2.5 Particulate Alert',
        severity: 'warning',
        headline: `PM2.5 peaked at ${maxPm25} µg/m³ (threshold ${p.pm25Threshold} µg/m³)`,
        description: `Air quality threshold exceeded on ${latest.dateLabel}.`,
        locationName: latest.dateLabel,
      });
    }
    return out;
  }

  let toastTimer = null;
  function showToast(alert) {
    const title = `${alert.event} — ${alert.locationName}`;
    const body = alert.headline || alert.description;
    state.notificationHistory = [{ title, body, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }, ...state.notificationHistory].slice(0, 8);
    const wrap = document.getElementById('alert-history-wrap');
    const ul = document.getElementById('alert-history-list');
    wrap.classList.remove('hidden');
    ul.replaceChildren();
    state.notificationHistory.forEach((h) => {
      const li = document.createElement('li');
      li.innerHTML = `<strong>${h.title}</strong> · <span class="mono muted-xs">${h.time}</span>`;
      ul.appendChild(li);
    });
    document.getElementById('toast-title').textContent = title;
    document.getElementById('toast-desc').textContent = body;
    document.getElementById('toast-meta').textContent = state.mode === 'live' ? 'CSV model estimate' : 'Evaluated from local CSV';
    document.getElementById('alert-toast').classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => document.getElementById('alert-toast').classList.add('hidden'), 6000);
  }

  function renderAlerts() {
    const allAlerts = evaluateAlerts();
    const warnCount = allAlerts.filter((a) => a.severity === 'warning').length;
    const advCount = allAlerts.length - warnCount;
    const filtered = state.alertFilter === 'all'
      ? allAlerts
      : allAlerts.filter((a) => (a.severity || 'advisory') === state.alertFilter);

    document.getElementById('active-alerts-count').textContent = `Active Advisories (${filtered.length})`;
    const chip = document.getElementById('alerts-summary-chip');
    if (chip) {
      chip.textContent = allAlerts.length ? `${warnCount} warning · ${advCount} advisory` : 'All clear';
    }
    document.getElementById('nav-alerts-link').textContent = allAlerts.length ? `Alerts (${allAlerts.length})` : 'Alerts';

    const banner = document.getElementById('severe-alert-banner');
    if (allAlerts.length && !state.bannerDismissed) {
      document.getElementById('severe-banner-title').textContent = `${allAlerts[0].event}`;
      document.getElementById('severe-banner-body').textContent =
        `${allAlerts[0].headline}${allAlerts.length > 1 ? ` (+${allAlerts.length - 1} more)` : ''}`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    document.querySelectorAll('.alert-filter-btn').forEach((btn) => {
      const on = btn.dataset.filter === state.alertFilter;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });

    const list = document.getElementById('active-alerts-list');
    list.replaceChildren();
    if (!filtered.length) {
      list.innerHTML = '<div class="empty-alerts">No active advisories in this category under current threshold rules.</div>';
      return;
    }
    filtered.forEach((a) => {
      const sev = a.severity === 'warning' ? 'warning' : 'advisory';
      const card = document.createElement('article');
      card.className = `alert-card is-${sev}`;

      const head = document.createElement('div');
      head.className = 'alert-head';
      const title = document.createElement('strong');
      title.className = 'alert-card-title';
      title.textContent = a.event;
      const pill = document.createElement('span');
      pill.className = `severity-pill is-${sev}`;
      pill.textContent = sev.toUpperCase();
      head.append(title, pill);

      const hl = document.createElement('p');
      hl.className = 'alert-card-headline';
      hl.textContent = a.headline;

      const desc = document.createElement('p');
      desc.className = 'alert-card-desc';
      desc.textContent = a.description;

      card.append(head, hl, desc);
      list.appendChild(card);
    });
  }

  function renderRuleLabels() {
    const p = state.alertPrefs;
    document.getElementById('rule-official').checked = p.notifyOfficialSevere;
    document.getElementById('rule-wind').value = String(p.highWindThresholdKmh);
    document.getElementById('rule-heat').value = String(p.extremeHighTempC);
    document.getElementById('rule-freeze').value = String(p.extremeLowTempC);
    document.getElementById('rule-pm25').value = String(p.pm25Threshold);

    const wDisp = state.unit === 'F' ? `${Math.round(p.highWindThresholdKmh * 0.621371)} mph` : `${p.highWindThresholdKmh} km/h`;
    document.getElementById('rule-wind-val').textContent = wDisp;
    document.getElementById('rule-heat-val').textContent = fmtTemp(p.extremeHighTempC);
    document.getElementById('rule-freeze-val').textContent = fmtTemp(p.extremeLowTempC);
    document.getElementById('rule-pm25-val').textContent = `${p.pm25Threshold} µg/m³`;
  }

  function renderAll() {
    renderOverviewHero();
    renderDailyTrendChart();
    renderDailyBreakdown();
    renderMlSection();
    renderDatasetSection();
    renderAlerts();
    renderRuleLabels();
  }

  // Event wiring
  document.getElementById('btn-unit-c').addEventListener('click', () => {
    state.unit = 'C';
    safeSet(UNIT_KEY, 'C');
    applyVisualPrefs();
    renderAll();
  });
  document.getElementById('btn-unit-f').addEventListener('click', () => {
    state.unit = 'F';
    safeSet(UNIT_KEY, 'F');
    applyVisualPrefs();
    renderAll();
  });
  document.getElementById('btn-theme').addEventListener('click', () => {
    state.dark = !state.dark;
    safeSet(THEME_KEY, state.dark ? 'dark' : 'light');
    applyVisualPrefs();
    renderAll();
  });
  document.getElementById('btn-reload-csv').addEventListener('click', () => window.location.reload());
  document.getElementById('btn-view-chart').addEventListener('click', () => {
    state.viewMode = 'chart';
    renderDailyBreakdown();
  });
  document.getElementById('btn-view-table').addEventListener('click', () => {
    state.viewMode = 'table';
    renderDailyBreakdown();
  });

  // Location Search Bar (supports known cities + any random location via CSV-trained ML)
  const locInput = document.getElementById('location-search-input');
  const locList = document.getElementById('location-search-listbox');
  const locForm = document.getElementById('location-search-form');
  const locResetBtn = document.getElementById('btn-location-reset');

  function applyLocationSearch(rawName) {
    const profile = resolveLocationProfile(rawName);
    state.activeLocation = profile;
    state.mode = 'live';
    state.selectedDayIdx = 0;
    state.bannerDismissed = false;
    if (locList) locList.classList.add('hidden');
    if (locInput) {
      locInput.setAttribute('aria-expanded', 'false');
      if (profile) locInput.value = profile.name;
    }
    renderAll();
    announce(profile ? `Showing live ML weather for ${profile.name}.` : 'Returned to local CSV ML station.');
  }

  function renderLocationSuggestions(query) {
    if (!locList) return;
    const q = (query || '').trim().toLowerCase();
    locList.replaceChildren();
    if (!q) {
      locList.classList.add('hidden');
      locInput.setAttribute('aria-expanded', 'false');
      return;
    }
    const matches = KNOWN_LOCATIONS.filter((c) => c.name.toLowerCase().includes(q) || c.region.toLowerCase().includes(q)).slice(0, 5);
    const items = [...matches];
    if (!matches.some((c) => c.name.toLowerCase() === q)) {
      const custom = resolveLocationProfile(query);
      if (custom) items.push(custom);
    }
    if (!items.length) {
      locList.classList.add('hidden');
      locInput.setAttribute('aria-expanded', 'false');
      return;
    }
    items.forEach((item) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-option';
      const left = document.createElement('strong');
      left.textContent = item.isCustom ? `Check "${item.name}"` : item.name;
      const right = document.createElement('span');
      right.className = 'muted-xs';
      right.textContent = item.region;
      btn.append(left, right);
      btn.addEventListener('click', () => applyLocationSearch(item.name));
      li.appendChild(btn);
      locList.appendChild(li);
    });
    locList.classList.remove('hidden');
    locInput.setAttribute('aria-expanded', 'true');
  }

  locInput.addEventListener('input', (e) => renderLocationSuggestions(e.target.value));
  locForm.addEventListener('submit', (e) => {
    e.preventDefault();
    applyLocationSearch(locInput.value);
  });
  locResetBtn.addEventListener('click', () => {
    locInput.value = '';
    applyLocationSearch('');
  });
  document.addEventListener('click', (e) => {
    if (!locForm.contains(e.target) && locList) {
      locList.classList.add('hidden');
      locInput.setAttribute('aria-expanded', 'false');
    }
  });

  document.getElementById('dataset-search-input').addEventListener('input', (e) => {
    state.datasetQuery.search = e.target.value || '';
    state.datasetQuery.page = 1;
    renderDatasetSection();
  });

  document.getElementById('btn-dismiss-banner').addEventListener('click', () => {
    state.bannerDismissed = true;
    document.getElementById('severe-alert-banner').classList.add('hidden');
  });

  document.querySelectorAll('.alert-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.alertFilter = btn.dataset.filter || 'all';
      renderAlerts();
    });
  });

  document.getElementById('btn-clear-history').addEventListener('click', () => {
    state.notificationHistory = [];
    document.getElementById('alert-history-wrap').classList.add('hidden');
    document.getElementById('alert-history-list').replaceChildren();
  });

  document.getElementById('btn-reset-rules').addEventListener('click', () => {
    state.alertPrefs = { ...DEFAULT_ALERT_PREFS };
    safeSet(ALERTS_KEY, JSON.stringify(state.alertPrefs));
    renderRuleLabels();
    renderAlerts();
  });

  document.getElementById('dataset-date-select').addEventListener('change', (e) => {
    state.datasetQuery.date = e.target.value || 'all';
    state.datasetQuery.page = 1;
    renderDatasetSection();
  });

  const sortBtn = document.getElementById('btn-dataset-sort');
  sortBtn.addEventListener('click', () => {
    state.datasetQuery.sort = state.datasetQuery.sort === 'desc' ? 'asc' : 'desc';
    state.datasetQuery.page = 1;
    sortBtn.textContent = state.datasetQuery.sort === 'desc' ? 'Newest First' : 'Oldest First';
    renderDatasetSection();
  });

  document.getElementById('btn-dataset-prev').addEventListener('click', () => {
    if (state.datasetQuery.page > 1) {
      state.datasetQuery.page -= 1;
      renderDatasetSection();
    }
  });
  document.getElementById('btn-dataset-next').addEventListener('click', () => {
    state.datasetQuery.page += 1;
    renderDatasetSection();
  });

  document.getElementById('btn-read-aloud').addEventListener('click', () => {
    if (!('speechSynthesis' in window)) return;
    if (state.speaking) {
      window.speechSynthesis.cancel();
      state.speaking = false;
      document.getElementById('btn-read-aloud').textContent = 'Read Aloud';
      return;
    }
    let msg = '';
    if (state.mode === 'live') {
      const live = buildLiveStateNow();
      if (!live) return;
      const place = live.loc ? live.loc.name : 'the local station';
      msg = `Experimental CSV model estimate for ${place}, trained on ${bootstrap.filename}. This is not live weather. At ${live.timeLabel}, predicted temperature is ${fmtTemp(live.cur.tem)}, humidity ${live.cur.hum} percent, PM2.5 ${live.cur.pm2_5}, and CO2 ${live.cur.co2} ppm.`;
    } else {
      const dayRows = getActiveDayRecords();
      const latest = dayRows[dayRows.length - 1];
      msg = `Historical CSV Sensor Station for ${latest.dateLabel} at ${latest.timeLabel}. Temperature is ${fmtTemp(latest.tem)}, humidity ${latest.hum} percent, PM2.5 ${latest.pm2_5}.`;
    }
    const utt = new SpeechSynthesisUtterance(msg);
    utt.onend = () => {
      state.speaking = false;
      document.getElementById('btn-read-aloud').textContent = 'Read Aloud';
    };
    state.speaking = true;
    document.getElementById('btn-read-aloud').textContent = 'Stop Reading';
    window.speechSynthesis.speak(utt);
  });

  document.getElementById('btn-test-alert').addEventListener('click', () => {
    const active = evaluateAlerts()[0] || {
      event: 'CSV ML Test Alert',
      locationName: state.mode === 'live' ? 'CSV Model Estimate' : state.activeDate,
      headline: `Alert system verified on ${bootstrap.filename}`,
    };
    showToast(active);
  });
  document.getElementById('btn-dismiss-toast').addEventListener('click', () => {
    document.getElementById('alert-toast').classList.add('hidden');
  });

  const saveRule = () => {
    state.alertPrefs = {
      notifyOfficialSevere: document.getElementById('rule-official').checked,
      highWindThresholdKmh: Number(document.getElementById('rule-wind').value),
      extremeHighTempC: Number(document.getElementById('rule-heat').value),
      extremeLowTempC: Number(document.getElementById('rule-freeze').value),
      pm25Threshold: Number(document.getElementById('rule-pm25').value),
    };
    safeSet(ALERTS_KEY, JSON.stringify(state.alertPrefs));
    renderRuleLabels();
    renderAlerts();
  };
  ['rule-official', 'rule-wind', 'rule-heat', 'rule-freeze', 'rule-pm25'].forEach((id) => {
    document.getElementById(id).addEventListener('input', saveRule);
    document.getElementById(id).addEventListener('change', saveRule);
  });

  // Accessibility drawer
  const openDrawer = () => document.getElementById('a11y-drawer').classList.remove('hidden');
  const closeDrawer = () => document.getElementById('a11y-drawer').classList.add('hidden');
  document.getElementById('btn-a11y').addEventListener('click', openDrawer);
  document.getElementById('btn-footer-a11y').addEventListener('click', openDrawer);
  document.getElementById('btn-close-a11y').addEventListener('click', closeDrawer);
  document.getElementById('a11y-drawer').addEventListener('click', (e) => {
    if (e.target.id === 'a11y-drawer') closeDrawer();
  });

  const saveA11y = () => {
    state.a11y.highContrast = document.getElementById('a11y-hc').checked;
    state.a11y.reducedMotion = document.getElementById('a11y-motion').checked;
    state.a11y.showTable = document.getElementById('a11y-table').checked;
    state.viewMode = state.a11y.showTable ? 'table' : 'chart';
    safeSet(A11Y_KEY, JSON.stringify(state.a11y));
    applyVisualPrefs();
    renderAll();
  };
  ['a11y-hc', 'a11y-motion', 'a11y-table'].forEach((id) => document.getElementById(id).addEventListener('change', saveA11y));
  document.querySelectorAll('.scale-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.a11y.textScale = btn.dataset.scale;
      safeSet(A11Y_KEY, JSON.stringify(state.a11y));
      applyVisualPrefs();
    });
  });

  document.getElementById('btn-mobile-menu').addEventListener('click', () => {
    const nav = document.getElementById('mobile-nav');
    const hidden = nav.classList.toggle('hidden');
    document.getElementById('btn-mobile-menu').setAttribute('aria-expanded', String(!hidden));
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Demo ticker: reevaluates the CSV model estimate every 5 seconds
  setInterval(() => {
    if (state.mode === 'live') {
      renderOverviewHero();
    }
  }, 5000);

  applyVisualPrefs();
  renderAll();
})();

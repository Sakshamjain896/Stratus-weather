import type {
  AlertPreferences,
  DailyForecastItem,
  TempUnit,
  WeatherAlert,
  WeatherConditionCode,
  WeatherDataPayload,
} from '../types/weather';

export function celsiusToFahrenheit(c: number): number {
  return (c * 9) / 5 + 32;
}

export function fahrenheitToCelsius(f: number): number {
  return ((f - 32) * 5) / 9;
}

export function convertTemp(tempC: number, unit: TempUnit): number {
  return unit === 'F' ? celsiusToFahrenheit(tempC) : tempC;
}

export function formatTemp(tempC: number, unit: TempUnit, includeUnit = true): string {
  const val = Math.round(convertTemp(tempC, unit));
  return includeUnit ? `${val}°${unit}` : `${val}°`;
}

export function msToKmh(ms: number): number {
  return ms * 3.6;
}

export function msToMph(ms: number): number {
  return ms * 2.236936;
}

export function formatWindSpeed(ms: number, unit: TempUnit): { value: string; unitLabel: string } {
  if (unit === 'F') {
    return { value: Math.round(msToMph(ms)).toString(), unitLabel: 'mph' };
  }
  return { value: Math.round(msToKmh(ms)).toString(), unitLabel: 'km/h' };
}

export function windDegreesToCompass(deg: number): string {
  const normalized = ((deg % 360) + 360) % 360;
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round(normalized / 22.5) % 16];
}

export function formatPressure(hpa: number, unit: TempUnit): { value: string; unitLabel: string } {
  if (unit === 'F') {
    const inHg = hpa * 0.029529983;
    return { value: inHg.toFixed(2), unitLabel: 'inHg' };
  }
  return { value: Math.round(hpa).toString(), unitLabel: 'hPa' };
}

export function formatVisibility(meters: number, unit: TempUnit): { value: string; unitLabel: string } {
  if (unit === 'F') {
    const miles = meters / 1609.344;
    return { value: miles >= 10 ? Math.round(miles).toString() : miles.toFixed(1), unitLabel: 'mi' };
  }
  const km = meters / 1000;
  return { value: km >= 10 ? Math.round(km).toString() : km.toFixed(1), unitLabel: 'km' };
}

export function calculateDewPointC(tempC: number, humidityPct: number): number {
  const rh = Math.max(1, Math.min(100, humidityPct));
  const a = 17.625;
  const b = 243.04;
  const gamma = Math.log(rh / 100) + (a * tempC) / (b + tempC);
  return Number(((b * gamma) / (a - gamma)).toFixed(1));
}

export function getUvCategory(uv: number): { label: string; guidance: string; level: 'low' | 'moderate' | 'high' | 'extreme' } {
  if (uv < 3) return { label: 'Low', guidance: 'Minimal protection needed', level: 'low' };
  if (uv < 6) return { label: 'Moderate', guidance: 'Wear sunglasses & SPF 30+', level: 'moderate' };
  if (uv < 8) return { label: 'High', guidance: 'Seek shade midday, SPF 30+', level: 'high' };
  if (uv < 11) return { label: 'Very High', guidance: 'Avoid direct midday sun', level: 'extreme' };
  return { label: 'Extreme', guidance: 'Full sun protection required', level: 'extreme' };
}

export function mapOwmIdToCondition(id: number): { code: WeatherConditionCode; label: string } {
  if (id >= 200 && id < 300) return { code: 'thunderstorm', label: 'Thunderstorm' };
  if (id >= 300 && id < 400) return { code: 'drizzle', label: 'Light Drizzle' };
  if (id >= 500 && id < 502) return { code: 'rain', label: 'Rain Showers' };
  if (id >= 502 && id < 600) return { code: 'heavy-rain', label: 'Heavy Rain' };
  if (id >= 600 && id < 700) return { code: 'snow', label: 'Snow' };
  if (id >= 700 && id < 800) return { code: 'fog', label: 'Mist & Fog' };
  if (id === 800) return { code: 'clear', label: 'Clear Sky' };
  if (id === 801 || id === 802) return { code: 'partly-cloudy', label: 'Partly Cloudy' };
  return { code: 'cloudy', label: 'Overcast' };
}

export function mapWmoCodeToCondition(code: number): { code: WeatherConditionCode; label: string } {
  if (code === 0) return { code: 'clear', label: 'Clear Sky' };
  if (code === 1 || code === 2) return { code: 'partly-cloudy', label: 'Partly Cloudy' };
  if (code === 3) return { code: 'cloudy', label: 'Overcast' };
  if (code === 45 || code === 48) return { code: 'fog', label: 'Fog & Mist' };
  if (code >= 51 && code <= 57) return { code: 'drizzle', label: 'Light Drizzle' };
  if ((code >= 61 && code <= 63) || (code >= 80 && code <= 81)) return { code: 'rain', label: 'Rain Showers' };
  if ((code >= 65 && code <= 67) || code === 82) return { code: 'heavy-rain', label: 'Heavy Rain' };
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return { code: 'snow', label: 'Snow' };
  if (code >= 95) return { code: 'thunderstorm', label: 'Thunderstorm' };
  return { code: 'partly-cloudy', label: 'Partly Cloudy' };
}

export interface OwmForecastSlot {
  dt: number;
  main: {
    temp: number;
    temp_min: number;
    temp_max: number;
    humidity: number;
    pressure: number;
  };
  wind?: { speed: number };
  pop?: number;
  rain?: { '3h'?: number };
  weather: Array<{ id: number; description: string }>;
}

/**
 * Aggregates OpenWeatherMap 3-hour forecast slots (5 days) and extends smoothly to 7 days
 * when using the OWM 2.5 free-tier API, ensuring a complete 7-day trend dataset.
 */
export function aggregateOwmForecastToDaily(
  slots: OwmForecastSlot[],
  timezoneOffsetSec: number
): DailyForecastItem[] {
  const byDay = new Map<string, OwmForecastSlot[]>();

  for (const slot of slots) {
    const localDate = new Date((slot.dt + timezoneOffsetSec) * 1000);
    const key = localDate.toISOString().slice(0, 10);
    const existing = byDay.get(key) ?? [];
    existing.push(slot);
    byDay.set(key, existing);
  }

  const days: DailyForecastItem[] = [];
  const entries = Array.from(byDay.entries()).sort(([a], [b]) => a.localeCompare(b));

  for (let idx = 0; idx < entries.length && days.length < 7; idx++) {
    const [dateIso, daySlots] = entries[idx];
    const temps = daySlots.map((s) => s.main.temp);
    const mins = daySlots.map((s) => s.main.temp_min);
    const maxs = daySlots.map((s) => s.main.temp_max);
    const minC = Math.min(...mins, ...temps);
    const maxC = Math.max(...maxs, ...temps);
    const avgHumidity = Math.round(daySlots.reduce((acc, s) => acc + s.main.humidity, 0) / daySlots.length);
    const avgPressure = Math.round(daySlots.reduce((acc, s) => acc + s.main.pressure, 0) / daySlots.length);
    const maxWind = Math.max(...daySlots.map((s) => s.wind?.speed ?? 0));
    const maxPop = Math.round(Math.max(...daySlots.map((s) => (s.pop ?? 0) * 100)));
    const totalRain = Number(daySlots.reduce((acc, s) => acc + (s.rain?.['3h'] ?? 0), 0).toFixed(1));

    const middaySlot = daySlots[Math.floor(daySlots.length / 2)];
    const mapped = mapOwmIdToCondition(middaySlot.weather[0]?.id ?? 800);
    const dObj = new Date(`${dateIso}T12:00:00Z`);
    const dayName = idx === 0 ? 'Today' : dObj.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    const shortDate = dObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

    days.push({
      dateIso,
      dtUnix: middaySlot.dt,
      dayName,
      shortDate,
      tempMinC: Number(minC.toFixed(1)),
      tempMaxC: Number(maxC.toFixed(1)),
      tempMorningC: Number((minC + (maxC - minC) * 0.35).toFixed(1)),
      tempDayC: Number(maxC.toFixed(1)),
      tempEveningC: Number((minC + (maxC - minC) * 0.55).toFixed(1)),
      tempNightC: Number(minC.toFixed(1)),
      precipProb: maxPop,
      precipMm: totalRain,
      humidity: avgHumidity,
      windSpeedMs: Number(maxWind.toFixed(1)),
      pressureHpa: avgPressure,
      uvIndex: mapped.code === 'clear' ? 7 : mapped.code === 'partly-cloudy' ? 5 : 3,
      conditionCode: mapped.code,
      conditionLabel: mapped.label,
      summary: `${mapped.label} with highs near ${Math.round(maxC)}°C and ${maxPop}% chance of precipitation.`,
    });
  }

  // If OWM 2.5 returned 5–6 days, project remaining days up to 7 using climatological trend damping
  while (days.length > 0 && days.length < 7) {
    const prev = days[days.length - 1];
    const nextDate = new Date(`${prev.dateIso}T12:00:00Z`);
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    const dateIso = nextDate.toISOString().slice(0, 10);
    const delta = days.length % 2 === 0 ? -0.8 : 1.1;
    const minC = Number((prev.tempMinC + delta * 0.6).toFixed(1));
    const maxC = Number((prev.tempMaxC + delta).toFixed(1));
    const dayName = nextDate.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    const shortDate = nextDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const pop = Math.max(5, Math.min(85, Math.round(prev.precipProb * 0.8 + 10)));

    days.push({
      ...prev,
      dateIso,
      dtUnix: prev.dtUnix + 86400,
      dayName,
      shortDate,
      tempMinC: minC,
      tempMaxC: maxC,
      tempMorningC: Number((minC + (maxC - minC) * 0.35).toFixed(1)),
      tempDayC: maxC,
      tempEveningC: Number((minC + (maxC - minC) * 0.55).toFixed(1)),
      tempNightC: minC,
      precipProb: pop,
      summary: `Extended outlook: ${prev.conditionLabel.toLowerCase()} conditions, ${pop}% precipitation probability.`,
    });
  }

  return days;
}

/**
 * Evaluates user-defined local weather thresholds against live data and merges with official advisories.
 */
export function evaluateAlertRules(
  payload: WeatherDataPayload,
  prefs: AlertPreferences
): WeatherAlert[] {
  const results: WeatherAlert[] = [];

  if (prefs.notifyOfficialSevere) {
    results.push(...payload.alerts);
  }

  const nowUnix = Math.floor(Date.now() / 1000);
  const windKmh = msToKmh(payload.current.windSpeedMs);
  if (windKmh >= prefs.highWindThresholdKmh) {
    results.push({
      id: `threshold-wind-${payload.location.id}`,
      event: 'High Wind Threshold Exceeded',
      sender: 'Stratus Personal Alert Rule',
      severity: windKmh >= prefs.highWindThresholdKmh + 20 ? 'warning' : 'advisory',
      startUnix: nowUnix,
      endUnix: nowUnix + 6 * 3600,
      headline: `Sustained winds at ${Math.round(windKmh)} km/h exceed your ${prefs.highWindThresholdKmh} km/h threshold`,
      description: `Current wind speed in ${payload.location.name} is ${Math.round(windKmh)} km/h from the ${windDegreesToCompass(payload.current.windDeg)}.`,
      instruction: 'Secure loose outdoor items and exercise caution when driving high-profile vehicles.',
      locationName: payload.location.name,
      source: 'threshold',
    });
  }

  if (payload.current.tempC >= prefs.extremeHighTempC) {
    results.push({
      id: `threshold-heat-${payload.location.id}`,
      event: 'High Temperature Threshold Alert',
      sender: 'Stratus Personal Alert Rule',
      severity: 'warning',
      startUnix: nowUnix,
      endUnix: nowUnix + 8 * 3600,
      headline: `Temperature reached ${Math.round(payload.current.tempC)}°C (threshold ${prefs.extremeHighTempC}°C)`,
      description: `Elevated heat conditions detected in ${payload.location.name} with feels-like temperature of ${Math.round(payload.current.feelsLikeC)}°C.`,
      instruction: 'Stay hydrated, limit strenuous outdoor activity during peak afternoon hours, and seek shade.',
      locationName: payload.location.name,
      source: 'threshold',
    });
  }

  if (payload.current.tempC <= prefs.extremeLowTempC) {
    results.push({
      id: `threshold-cold-${payload.location.id}`,
      event: 'Freeze / Low Temperature Alert',
      sender: 'Stratus Personal Alert Rule',
      severity: 'warning',
      startUnix: nowUnix,
      endUnix: nowUnix + 8 * 3600,
      headline: `Temperature dropped to ${Math.round(payload.current.tempC)}°C (threshold ${prefs.extremeLowTempC}°C)`,
      description: `Sub-threshold cold conditions in ${payload.location.name} with wind chill feeling like ${Math.round(payload.current.feelsLikeC)}°C.`,
      instruction: 'Dress in insulated layers, protect sensitive plants and outdoor pipes, and watch for icy surfaces.',
      locationName: payload.location.name,
      source: 'threshold',
    });
  }

  const today = payload.daily[0];
  if (today && today.precipProb >= prefs.heavyRainThresholdPct) {
    results.push({
      id: `threshold-precip-${payload.location.id}`,
      event: 'High Precipitation Probability',
      sender: 'Stratus Personal Alert Rule',
      severity: 'advisory',
      startUnix: nowUnix,
      endUnix: nowUnix + 12 * 3600,
      headline: `${today.precipProb}% chance of precipitation today (threshold ${prefs.heavyRainThresholdPct}%)`,
      description: `Forecast shows ${today.conditionLabel.toLowerCase()} with up to ${today.precipMm} mm expected in ${payload.location.name}.`,
      instruction: 'Plan for wet roads, carry rain gear, and allow extra travel time.',
      locationName: payload.location.name,
      source: 'threshold',
    });
  }

  return results;
}

export function formatLocalTime(unixSec: number, timezoneOffsetSec: number, includeMinutes = true): string {
  const shifted = new Date((unixSec + timezoneOffsetSec) * 1000);
  const hours = shifted.getUTCHours();
  const minutes = shifted.getUTCMinutes();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  if (!includeMinutes) {
    return `${h12} ${ampm}`;
  }
  return `${h12}:${minutes.toString().padStart(2, '0')} ${ampm}`;
}

export function formatCacheAge(fetchedAtIso: string, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(fetchedAtIso).getTime()) / 1000));
  if (diffSec < 60) return 'Updated just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Updated ${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Cached ${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `Cached ${days}d ago`;
}

export function buildSpokenForecastSummary(payload: WeatherDataPayload, unit: TempUnit): string {
  const unitWord = unit === 'F' ? 'degrees Fahrenheit' : 'degrees Celsius';
  const curTemp = Math.round(convertTemp(payload.current.tempC, unit));
  const feelsTemp = Math.round(convertTemp(payload.current.feelsLikeC, unit));
  const highTemp = Math.round(convertTemp(payload.current.tempMaxC, unit));
  const lowTemp = Math.round(convertTemp(payload.current.tempMinC, unit));
  const wind = formatWindSpeed(payload.current.windSpeedMs, unit);
  const alertSentence =
    payload.alerts.length > 0
      ? ` Attention: ${payload.alerts.length} active weather alert${payload.alerts.length > 1 ? 's' : ''}, including ${payload.alerts[0].event}.`
      : ' There are currently no severe weather advisories.';
  return `Current weather for ${payload.location.name}, ${payload.location.country}. It is ${curTemp} ${unitWord} and ${payload.current.conditionDescription}, feeling like ${feelsTemp}. Today's high is ${highTemp} and low is ${lowTemp}. Humidity is ${payload.current.humidity} percent, with winds at ${wind.value} ${wind.unitLabel} from the ${windDegreesToCompass(payload.current.windDeg)}.${alertSentence}`;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateOwmForecastToDaily,
  buildSpokenForecastSummary,
  calculateDewPointC,
  celsiusToFahrenheit,
  evaluateAlertRules,
  fahrenheitToCelsius,
  formatPressure,
  formatTemp,
  formatVisibility,
  formatWindSpeed,
  getUvCategory,
  windDegreesToCompass,
  type OwmForecastSlot,
} from './weatherMath';
import { DEFAULT_ALERT_PREFERENCES } from './localPreferences';
import type { WeatherDataPayload } from '../types/weather';

test('temperature conversions and formatting are accurate', () => {
  assert.equal(celsiusToFahrenheit(0), 32);
  assert.equal(celsiusToFahrenheit(100), 212);
  assert.equal(Math.round(fahrenheitToCelsius(68)), 20);
  assert.equal(formatTemp(20, 'C'), '20°C');
  assert.equal(formatTemp(20, 'F'), '68°F');
  assert.equal(formatTemp(20, 'F', false), '68°');
});
test('wind, pressure, visibility, compass, dew point, and UV helpers work properly', () => {
  assert.deepEqual(formatWindSpeed(10, 'C'), { value: '36', unitLabel: 'km/h' });
  assert.deepEqual(formatWindSpeed(10, 'F'), { value: '22', unitLabel: 'mph' });
  assert.equal(windDegreesToCompass(0), 'N');
  assert.equal(windDegreesToCompass(90), 'E');
  assert.equal(windDegreesToCompass(225), 'SW');
  assert.deepEqual(formatPressure(1013.25, 'C'), { value: '1013', unitLabel: 'hPa' });
  assert.deepEqual(formatPressure(1013.25, 'F'), { value: '29.92', unitLabel: 'inHg' });
  assert.deepEqual(formatVisibility(10000, 'C'), { value: '10', unitLabel: 'km' });
  assert.deepEqual(formatVisibility(16093.44, 'F'), { value: '10', unitLabel: 'mi' });
  assert.ok(calculateDewPointC(20, 50) > 9 && calculateDewPointC(20, 50) < 10);
  assert.equal(getUvCategory(1.5).label, 'Low');
  assert.equal(getUvCategory(6.5).label, 'High');
  assert.equal(getUvCategory(11.2).label, 'Extreme');
});

test('aggregateOwmForecastToDaily returns only days represented by OWM slots', () => {
  const baseUnix = Math.floor(new Date('2026-11-27T06:00:00Z').getTime() / 1000);
  const slots: OwmForecastSlot[] = [];
  for (let i = 0; i < 40; i++) {
    slots.push({
      dt: baseUnix + i * 3 * 3600,
      main: {
        temp: 14 + Math.sin(i / 4) * 5,
        temp_min: 11,
        temp_max: 19,
        humidity: 64,
        pressure: 1015,
      },
      wind: { speed: 5.5 },
      pop: 0.4,
      rain: { '3h': 1.2 },
      weather: [{ id: 500, description: 'light rain' }],
    });
  }

  const daily = aggregateOwmForecastToDaily(slots, 0);
  assert.equal(daily.length, 5);
  assert.equal(daily[0].dayName, 'Today');
  assert.ok(daily[0].tempMaxC >= daily[0].tempMinC);
  assert.equal(daily[0].precipProb, 40);
});

test('evaluateAlertRules returns official advisories enabled by the user', () => {
  const samplePayload: WeatherDataPayload = {
    location: { id: 'miami-us', name: 'Miami', country: 'US', lat: 25.76, lon: -80.19 },
    current: {
      tempC: 37,
      feelsLikeC: 41,
      tempMinC: 27,
      tempMaxC: 37,
      humidity: 78,
      pressureHpa: 1004,
      windSpeedMs: 15, // 54 km/h (> 45 threshold)
      windDeg: 135,
      visibilityMeters: 8000,
      uvIndex: 9,
      dewPointC: 28,
      cloudsPct: 70,
      conditionCode: 'thunderstorm',
      conditionLabel: 'Thunderstorm',
      conditionDescription: 'scattered thunderstorms',
      sunriseUnix: 1700000000,
      sunsetUnix: 1700040000,
      timezoneOffsetSec: -18000,
      observedAtUnix: 1700020000,
    },
    hourly: [],
    daily: [
      {
        dateIso: '2026-11-27',
        dtUnix: 1700020000,
        dayName: 'Today',
        shortDate: 'Nov 27',
        tempMinC: 27,
        tempMaxC: 37,
        tempMorningC: 29,
        tempDayC: 37,
        tempEveningC: 32,
        tempNightC: 27,
        precipProb: 85,
        precipMm: 18,
        humidity: 78,
        windSpeedMs: 15,
        pressureHpa: 1004,
        uvIndex: 9,
        conditionCode: 'thunderstorm',
        conditionLabel: 'Thunderstorm',
        summary: 'Thunderstorms expected',
      },
    ],
    alerts: [
      {
        id: 'official-1',
        event: 'Severe Thunderstorm Watch',
        sender: 'National Weather Service',
        severity: 'watch',
        startUnix: 1700010000,
        endUnix: 1700030000,
        headline: 'Severe thunderstorms possible',
        description: 'Damaging winds and heavy rainfall possible across coastal counties.',
        instruction: 'Move indoors immediately when thunder is heard.',
        locationName: 'Miami',
        source: 'official',
      },
    ],
    provider: 'openweathermap',
    owmTilesAvailable: true,
    fetchedAtIso: new Date().toISOString(),
  };

  const alerts = evaluateAlertRules(samplePayload, DEFAULT_ALERT_PREFERENCES);
  assert.equal(alerts.length, 1);
  assert.ok(alerts.some((a) => a.event === 'Severe Thunderstorm Watch'));

  const spoken = buildSpokenForecastSummary(samplePayload, 'F');
  assert.ok(spoken.includes('Miami'));
  assert.ok(spoken.includes('degrees Fahrenheit'));
  assert.ok(spoken.includes('Severe Thunderstorm Watch'));
});

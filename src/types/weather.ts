export type TempUnit = 'C' | 'F';
export type ThemeMode = 'light' | 'dark' | 'system';
export type TextScaleOption = 'standard' | 'large' | 'xlarge';
export type WeatherMapLayer = 'precipitation_new' | 'temp_new' | 'wind_new' | 'clouds_new' | 'pressure_new';

export type WeatherConditionCode =
  | 'clear'
  | 'partly-cloudy'
  | 'cloudy'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'heavy-rain'
  | 'thunderstorm'
  | 'snow'
  | 'windy';

export interface SavedLocation {
  id: string;
  name: string;
  region?: string;
  country: string;
  lat: number;
  lon: number;
  isCurrentGps?: boolean;
}

export interface CurrentWeather {
  tempC: number;
  feelsLikeC: number;
  tempMinC: number;
  tempMaxC: number;
  humidity: number; // %
  pressureHpa: number;
  windSpeedMs: number;
  windGustMs?: number;
  windDeg: number;
  visibilityMeters: number;
  uvIndex: number;
  dewPointC: number;
  cloudsPct: number;
  conditionCode: WeatherConditionCode;
  conditionLabel: string;
  conditionDescription: string;
  sunriseUnix: number;
  sunsetUnix: number;
  timezoneOffsetSec: number;
  observedAtUnix: number;
}

export interface HourlyForecastItem {
  dtUnix: number;
  tempC: number;
  feelsLikeC: number;
  precipProb: number; // 0-100
  windSpeedMs: number;
  humidity: number;
  conditionCode: WeatherConditionCode;
  conditionLabel: string;
}

export interface DailyForecastItem {
  dateIso: string; // YYYY-MM-DD
  dtUnix: number;
  dayName: string;
  shortDate: string;
  tempMinC: number;
  tempMaxC: number;
  tempMorningC: number;
  tempDayC: number;
  tempEveningC: number;
  tempNightC: number;
  precipProb: number; // 0-100
  precipMm: number;
  humidity: number;
  windSpeedMs: number;
  pressureHpa: number;
  uvIndex: number;
  conditionCode: WeatherConditionCode;
  conditionLabel: string;
  summary: string;
}

export type AlertSeverity = 'advisory' | 'watch' | 'warning' | 'extreme';

export interface WeatherAlert {
  id: string;
  event: string;
  sender: string;
  severity: AlertSeverity;
  startUnix: number;
  endUnix: number;
  headline: string;
  description: string;
  instruction: string;
  locationName: string;
  source: 'official' | 'threshold' | 'test';
}

export interface WeatherDataPayload {
  location: SavedLocation;
  current: CurrentWeather;
  hourly: HourlyForecastItem[];
  daily: DailyForecastItem[];
  alerts: WeatherAlert[];
  provider: 'openweathermap' | 'open-meteo' | 'fallback';
  owmTilesAvailable: boolean;
  fetchedAtIso: string;
  isFromCache?: boolean;
}

export interface AlertPreferences {
  pushEnabled: boolean;
  notifyOfficialSevere: boolean;
  highWindThresholdKmh: number;
  extremeHighTempC: number;
  extremeLowTempC: number;
  heavyRainThresholdPct: number;
}

export interface AccessibilityPreferences {
  highContrast: boolean;
  textScale: TextScaleOption;
  reducedMotion: boolean;
  showDataTableDefault: boolean;
}

export interface GeocodeResult {
  name: string;
  region?: string;
  country: string;
  lat: number;
  lon: number;
}

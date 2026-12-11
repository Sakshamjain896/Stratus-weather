import React from 'react';
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Sun,
  Wind,
} from 'lucide-react';
import type { WeatherConditionCode } from '../types/weather';

interface WeatherIconProps {
  code: WeatherConditionCode;
  className?: string;
  label?: string;
}

export const WeatherIcon: React.FC<WeatherIconProps> = ({ code, className = 'w-6 h-6', label }) => {
  const ariaProps = label
    ? { role: 'img' as const, 'aria-label': label }
    : { 'aria-hidden': true as const };

  switch (code) {
    case 'clear':
      return <Sun className={`${className} text-amber-500 dark:text-amber-400`} {...ariaProps} />;
    case 'partly-cloudy':
      return <CloudSun className={`${className} text-amber-500 dark:text-amber-300`} {...ariaProps} />;
    case 'cloudy':
      return <Cloud className={`${className} text-slate-500 dark:text-slate-400`} {...ariaProps} />;
    case 'fog':
      return <CloudFog className={`${className} text-slate-500 dark:text-slate-400`} {...ariaProps} />;
    case 'drizzle':
      return <CloudDrizzle className={`${className} text-sky-600 dark:text-sky-400`} {...ariaProps} />;
    case 'rain':
    case 'heavy-rain':
      return <CloudRain className={`${className} text-blue-600 dark:text-blue-400`} {...ariaProps} />;
    case 'thunderstorm':
      return <CloudLightning className={`${className} text-amber-600 dark:text-amber-400`} {...ariaProps} />;
    case 'snow':
      return <CloudSnow className={`${className} text-sky-500 dark:text-sky-300`} {...ariaProps} />;
    case 'windy':
      return <Wind className={`${className} text-slate-600 dark:text-slate-300`} {...ariaProps} />;
    default:
      return <CloudSun className={`${className} text-slate-500 dark:text-slate-400`} {...ariaProps} />;
  }
};

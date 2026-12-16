import 'leaflet/dist/leaflet.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  void (async () => {
    try {
      localStorage.removeItem('stratus_weather_cache_v1');
      localStorage.removeItem('stratus_a11y_prefs_v1');
    } catch {
      // Storage can be unavailable in private browsing modes.
    }
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations
          .filter((registration) =>
            [registration.active, registration.waiting, registration.installing].some((worker) =>
              worker?.scriptURL.endsWith('/sw.js')
            )
          )
          .map((registration) => registration.unregister())
      );
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) =>
            key.startsWith('stratus-weather-api-cache') ||
            key.startsWith('stratus-map-tiles-cache') ||
            key.startsWith('workbox-precache-') ||
            key === 'google-fonts-cache' ||
            key === 'gstatic-fonts-cache'
          )
          .map((key) => caches.delete(key))
      );
    }
  })();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

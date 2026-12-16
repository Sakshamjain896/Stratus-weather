import { useCallback, useEffect, useRef, useState } from 'react';
import type { WeatherAlert } from '../types/weather';

export type NotificationPermissionState = 'default' | 'granted' | 'denied' | 'unsupported';

export interface DispatchedNotification {
  id: string;
  title: string;
  body: string;
  locationName: string;
  severity: WeatherAlert['severity'];
  sentAtIso: string;
  deliveredVia: 'browser-push' | 'in-app';
}

export function useNotifications() {
  const [permission, setPermission] = useState<NotificationPermissionState>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return Notification.permission as NotificationPermissionState;
  });

  const [history, setHistory] = useState<DispatchedNotification[]>([]);
  const [latestToast, setLatestToast] = useState<DispatchedNotification | null>(null);
  const sentIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!latestToast) return;
    const timer = window.setTimeout(() => {
      setLatestToast(null);
    }, 6500);
    return () => window.clearTimeout(timer);
  }, [latestToast]);

  const requestPermission = useCallback(async (): Promise<NotificationPermissionState> => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPermission('unsupported');
      return 'unsupported';
    }
    try {
      const result = await Notification.requestPermission();
      setPermission(result as NotificationPermissionState);
      return result as NotificationPermissionState;
    } catch {
      return permission;
    }
  }, [permission]);

  const dispatchAlertNotification = useCallback(
    async (alert: WeatherAlert, options?: { force?: boolean; allowBrowserPush?: boolean }) => {
      // Include the active threshold/value so adjusting a slider can surface a
      // newly applicable alert even when the alert type was active before.
      const dedupeKey = `${alert.id}-${alert.locationName}-${alert.headline}`;
      if (!options?.force && sentIdsRef.current.has(dedupeKey)) {
        return;
      }
      sentIdsRef.current.add(dedupeKey);

      const title = `${alert.event} — ${alert.locationName}`;
      const body = alert.headline || alert.description;
      let deliveredVia: 'browser-push' | 'in-app' = 'in-app';

      const canPush =
        (options?.allowBrowserPush ?? true) &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted';

      if (canPush) {
        try {
          if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg && 'showNotification' in reg) {
              await reg.showNotification(title, {
                body,
                icon: '/pwa-192x192.png',
                badge: '/pwa-192x192.png',
                tag: dedupeKey,
                requireInteraction: alert.severity === 'warning' || alert.severity === 'extreme',
              });
              deliveredVia = 'browser-push';
            }
          }
          if (deliveredVia !== 'browser-push') {
            new Notification(title, {
              body,
              icon: '/pwa-192x192.png',
              tag: dedupeKey,
            });
            deliveredVia = 'browser-push';
          }
        } catch {
          deliveredVia = 'in-app';
        }
      }

      const record: DispatchedNotification = {
        id: `${alert.id}-${Date.now()}`,
        title,
        body,
        locationName: alert.locationName,
        severity: alert.severity,
        sentAtIso: new Date().toISOString(),
        deliveredVia,
      };

      setHistory((prev) => [record, ...prev].slice(0, 12));
      setLatestToast(record);
    },
    []
  );

  const dismissToast = useCallback(() => setLatestToast(null), []);

  return {
    permission,
    history,
    latestToast,
    requestPermission,
    dispatchAlertNotification,
    dismissToast,
  };
}

'use client';

import { useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import {
  isSecureContext,
  isPushSupported,
  registerServiceWorker,
  syncSubscription,
} from '@/lib/push-client';

/**
 * Registers the PWA service worker globally on mount and keeps Web Push
 * subscriptions synced whenever an authenticated user has already granted
 * notification permission.
 */
export default function PwaRegistrar() {
  const { user } = useAuth();

  useEffect(() => {
    if (!isSecureContext() || !isPushSupported()) return;
    void registerServiceWorker().catch(() => {});
  }, []);

  useEffect(() => {
    if (!user || !isSecureContext() || !isPushSupported()) return;
    if (Notification.permission === 'granted') {
      void syncSubscription();
    }
    // A tab left open survives deploys (its session refreshes silently) but its push
    // registration may not: the server can drop it, or bind it to an older session.
    // Re-sync when the tab comes back into view, at most every 15 minutes.
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Notification.permission !== 'granted') return;
      if (Date.now() - last < 15 * 60_000) return;
      last = Date.now();
      void syncSubscription();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [user]);

  return null;
}

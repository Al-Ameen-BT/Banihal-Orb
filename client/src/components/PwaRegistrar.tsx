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
  }, [user]);

  return null;
}

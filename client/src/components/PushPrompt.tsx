'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { getPermission, enablePush, vapidPublicKey } from '@/lib/push-client';

const DISMISSED = 'push-prompt-dismissed';

// Browsers only deliver push to a device that opted in, and until now the only switch
// was buried in My Profile. This asks once, right after sign-in, on this device.
export default function PushPrompt() {
  const { user } = useAuth();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user || getPermission() !== 'default' || localStorage.getItem(DISMISSED)) return;
    // Only offer it when the server can actually send (VAPID keys configured).
    void vapidPublicKey().then((key) => { if (key) setShow(true); });
  }, [user]);

  if (!show) return null;

  const dismiss = () => { localStorage.setItem(DISMISSED, '1'); setShow(false); };
  const enable = async () => {
    setBusy(true); setError('');
    const res = await enablePush(); // runs inside this click, as browsers require
    setBusy(false);
    if (res.ok) setShow(false);
    else if (res.reason === 'denied') dismiss(); // the browser now remembers the refusal
    else setError(res.message ?? 'Could not turn on notifications on this device.');
  };

  return (
    <div role="dialog" aria-label="Turn on notifications"
      className="fixed z-50 bottom-20 lg:bottom-6 left-4 right-4 sm:left-auto sm:right-6 sm:w-80 card bg-white p-4 shadow-lg space-y-2">
      <p className="text-sm font-semibold text-slate-900">Turn on notifications</p>
      <p className="text-xs text-slate-500">Get alerts for your tickets on this device, even when the app is closed.</p>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={dismiss} className="text-xs font-medium text-slate-500 hover:text-slate-800 px-2 py-1.5 cursor-pointer">Not now</button>
        <button type="button" onClick={() => void enable()} disabled={busy}
          className="text-xs font-semibold text-white bg-brand hover:bg-brand-700 rounded-lg px-3 py-1.5 cursor-pointer disabled:opacity-60">
          {busy ? 'Turning on…' : 'Turn on'}
        </button>
      </div>
    </div>
  );
}

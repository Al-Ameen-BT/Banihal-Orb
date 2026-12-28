// Browser-side Web Push helpers. Framework-agnostic; safe to import in a client
// component. Degrades gracefully on browsers without Push/ServiceWorker (e.g.
// Safari < 16.1) — every entry point feature-detects and never throws on those.

import api from '@/lib/api';

const SW_URL = '/sw.js';
const UNSUBSCRIBE_URL = '/api/push/unsubscribe';

// Persist the applicationServerKey so the service worker can recover it during a
// pushsubscriptionchange (kept in sync with sw.js: same DB/store/key).
const IDB_NAME = 'webpush';
const IDB_STORE = 'kv';
const KEY_APP_SERVER_KEY = 'applicationServerKey';

// A page cannot revoke the browser's notification permission, so "Turn off" is
// remembered per device here. Without it the permission stayed 'granted' and the
// next page load's syncSubscription silently subscribed the device again.
const OPT_OUT = 'push-opted-out';
export function isPushOptedOut(): boolean {
  try { return localStorage.getItem(OPT_OUT) === '1'; } catch { return false; }
}
function setPushOptedOut(on: boolean): void {
  try { if (on) localStorage.setItem(OPT_OUT, '1'); else localStorage.removeItem(OPT_OUT); } catch { /* storage blocked: best effort */ }
}

// ─── Feature detection ───────────────────────────────────────────────────────
// Service workers are gated on a secure context: browsers expose them over
// https:// and on localhost/127.0.0.1 ONLY. Reached over plain http:// on a LAN
// IP or hostname, `navigator.serviceWorker` is simply absent — indistinguishable
// from an old browser unless we check the context separately. Worth separating,
// because "serve it over HTTPS" and "use a different browser" are very different
// instructions to give a user.
export function isSecureContext(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext === true;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

// Current OS/browser permission, or why push can't run at all.
export type PushPermission = 'unsupported' | 'insecure-context' | NotificationPermission;
export function getPermission(): PushPermission {
  if (typeof window === 'undefined') return 'unsupported';
  // Check the context first: an insecure origin strips the very APIs that
  // isPushSupported() looks for, so testing in the other order always reports
  // 'unsupported' and hides the real cause.
  if (!isSecureContext()) return 'insecure-context';
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

// ─── VAPID public key ────────────────────────────────────────────────────────
// Fetched from the API at RUNTIME, deliberately — not read from
// NEXT_PUBLIC_VAPID_PUBLIC_KEY. That value is inlined into the JS bundle at
// `next build`, which put the public half inside the web image while the private
// half lives in the API's env file: two places that drift with nothing able to
// detect it. A web image built without the build arg (or one predating a key
// rotation) served an empty string, so push failed as "not configured" on a
// server that was configured. One source of truth, resolved per page load.
//
// Through `api`, so an expired access token is refreshed and retried like any other
// call (plain fetch took the 401 — routine right after a deploy — as "no key"). And a
// failure is NOT memoized: it used to pin "missing VAPID key" until a reload.
// Cached briefly, not for the page's lifetime: a tab left open across a key
// rotation must see the new key on its next re-sync, or it keeps a dead subscription.
const KEY_TTL_MS = 10 * 60_000;
let keyCache: { at: number; promise: Promise<string> } | null = null;
export function vapidPublicKey(): Promise<string> {
  if (keyCache && Date.now() - keyCache.at < KEY_TTL_MS) return keyCache.promise;
  const promise = api.get<{ publicKey?: string | null }>('/push/vapid-public-key')
    .then((r) => r.data.publicKey ?? '')
    .catch(() => '')   // offline / signed out — callers degrade via their 'no-key' path
    .then((key) => { if (!key) keyCache = null; return key; });
  keyCache = { at: Date.now(), promise };
  return promise;
}

// ─── applicationServerKey conversion (base64url → Uint8Array) ────────────────
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  // Back with an explicit ArrayBuffer so the result satisfies BufferSource
  // (applicationServerKey rejects SharedArrayBuffer-backed views under strict DOM types).
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

/** Was the existing subscription made with this VAPID key? Byte-for-byte compare. */
export function sameKey(current: ArrayBuffer | null, wanted: BufferSource): boolean {
  if (!current) return true; // browser doesn't expose the key — can't tell, so keep the subscription
  const a = new Uint8Array(current);
  const b = wanted instanceof ArrayBuffer ? new Uint8Array(wanted) : new Uint8Array(wanted.buffer, wanted.byteOffset, wanted.byteLength);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * The current subscription, or a fresh one. A subscription made under an OLD VAPID
 * key (the server's key was rotated) can never receive again — the push service
 * rejects the new signature — so it is dropped and replaced instead of re-posting a
 * dead endpoint forever.
 */
async function currentSubscription(reg: ServiceWorkerRegistration, applicationServerKey: BufferSource): Promise<PushSubscription> {
  const existing = await reg.pushManager.getSubscription();
  if (existing && sameKey(existing.options.applicationServerKey, applicationServerKey)) return existing;
  if (existing) await existing.unsubscribe().catch(() => false);
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }); // userVisibleOnly: required on every subscribe
}

// ─── IndexedDB (store the VAPID public key for the SW) ────────────────────────
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbSet(key: string, value: string): Promise<void> {
  try {
    const db = await idb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).put(value, key);
      tx.onsuccess = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* non-fatal: pushsubscriptionchange also tries oldSubscription's key */
  }
}
async function idbDel(key: string): Promise<void> {
  try {
    const db = await idb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).delete(key);
      tx.onsuccess = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* non-fatal */
  }
}

// ─── Service worker registration ─────────────────────────────────────────────
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  const existing = await navigator.serviceWorker.getRegistration();
  const reg = existing ?? (await navigator.serviceWorker.register(SW_URL));
  await navigator.serviceWorker.ready;
  return reg;
}

// Serialize a PushSubscription into the API's expected body shape.
function serialize(sub: PushSubscription): { endpoint: string; keys: { p256dh: string; auth: string }; userAgent: string } {
  const json = sub.toJSON();
  return {
    endpoint: sub.endpoint,
    keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
  };
}

// `api` for the same refresh-and-retry reason as the key; it throws on a non-2xx.
async function postSubscription(sub: PushSubscription): Promise<void> {
  await api.post('/push/subscribe', serialize(sub));
}

// ─── enablePush: request permission (must be called from a click handler) ────
export interface EnableResult {
  ok: boolean;
  reason?: 'unsupported' | 'insecure-context' | 'denied' | 'no-key' | 'error';
  message?: string;
}

export async function enablePush(): Promise<EnableResult> {
  if (!isSecureContext()) return { ok: false, reason: 'insecure-context' };
  if (!isPushSupported()) return { ok: false, reason: 'unsupported' };

  try {
    // Permission FIRST, then the key. requestPermission() must be reached inside
    // the caller's click handler, and an await before it costs the user gesture
    // in Safari — so the network fetch cannot come first.
    const permission = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    if (permission !== 'granted') return { ok: false, reason: 'denied' };

    const key = await vapidPublicKey();
    if (!key) return { ok: false, reason: 'no-key' };

    const reg = await registerServiceWorker();
    if (!reg) return { ok: false, reason: 'unsupported' };

    const applicationServerKey = urlBase64ToUint8Array(key) as BufferSource;
    const sub = await currentSubscription(reg, applicationServerKey);

    await idbSet(KEY_APP_SERVER_KEY, key); // let the SW recover it later
    await postSubscription(sub);
    setPushOptedOut(false);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: 'error', message: (err as Error).message };
  }
}

// ─── disablePush: unsubscribe locally + remove the server row ────────────────
// optOut: the user turned notifications off (remembered so nothing re-enables them).
// Logout passes nothing: signing out stops pushes, and the next sign-in resumes them.
export async function disablePush(optOut = false): Promise<{ ok: boolean; message?: string }> {
  if (optOut) setPushOptedOut(true); // first, so a failure below still can't be re-synced
  if (!isPushSupported()) return { ok: true };
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => {});
      await fetch(UNSUBSCRIBE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
    }
    await idbDel(KEY_APP_SERVER_KEY);
    return { ok: true };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

// ─── syncSubscription: idempotent refresh (Safari has no pushsubscriptionchange)
// Call on app load when permission is already granted: re-POST the current
// subscription (upsert), or create one if the browser dropped it. Safe to call
// repeatedly; no-op when unsupported or permission isn't granted.
export async function syncSubscription(): Promise<{ ok: boolean; synced: boolean; message?: string }> {
  if (!isPushSupported()) return { ok: true, synced: false };
  if (Notification.permission !== 'granted') return { ok: true, synced: false };
  if (isPushOptedOut()) return { ok: true, synced: false };

  try {
    const key = await vapidPublicKey();
    if (!key) return { ok: true, synced: false };

    const reg = await registerServiceWorker();
    if (!reg) return { ok: true, synced: false };

    const applicationServerKey = urlBase64ToUint8Array(key) as BufferSource;
    const sub = await currentSubscription(reg, applicationServerKey);

    await idbSet(KEY_APP_SERVER_KEY, key);
    await postSubscription(sub);
    return { ok: true, synced: true };
  } catch (err) {
    return { ok: false, synced: false, message: (err as Error).message };
  }
}

// ─── sendTestPush: one real notification to this device, with the reason if not ──
// Re-syncs first (so a stale or unbound subscription is fixed, not misreported),
// then asks the server to push to THIS endpoint and says where delivery stopped.
export async function sendTestPush(): Promise<{ ok: boolean; message: string }> {
  const sync = await syncSubscription();
  if (!sync.synced) return { ok: false, message: sync.message ?? 'This device is not subscribed. Turn notifications on first.' };
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  if (!sub) return { ok: false, message: 'This browser has no push subscription. Turn notifications off and on again.' };
  try {
    const { data } = await api.post<{ result: string; statusCode?: number | null; push?: string }>('/push/test', { endpoint: sub.endpoint });
    switch (data.result) {
      case 'sent':
        return { ok: true, message: 'Sent. If nothing appeared within a few seconds, your system is hiding it: check Do Not Disturb / Focus mode and that this browser may show notifications in the OS settings.' };
      case 'server_not_configured':
        return { ok: false, message: `Push is off on the server (VAPID keys ${data.push === 'invalid' ? 'invalid' : 'not set'}). Ask an administrator.` };
      case 'not_registered':
      case 'other_session':
        return { ok: false, message: 'The server has no live registration for this device. Reload the page and try again.' };
      case 'expired':
        return { ok: false, message: 'The browser’s push service says this subscription has expired. Turn notifications off and on again.' };
      default:
        return { ok: false, message: data.statusCode === 403 || data.statusCode === 401
          ? 'The push service rejected the server’s key (a key mismatch). Turn notifications off and on again; if it persists, the server’s VAPID keys changed.'
          : `The push service refused the notification (HTTP ${data.statusCode ?? 'unknown'}). Try again later.` };
    }
  } catch {
    return { ok: false, message: 'Could not reach the server to send a test.' };
  }
}

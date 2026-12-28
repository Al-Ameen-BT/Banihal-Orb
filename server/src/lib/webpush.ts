import { checkVapidKeys, type VapidCheck } from './vapidKeys';
import webpush from 'web-push';
import type { PushSubscription as PushSubscriptionRow } from '@prisma/client';
import { prisma } from '../config/database';
import { env } from '../config/env';

// ─── Web Push (RFC 8030) sending via VAPID (RFC 8292) ────────────────────────
// One standard path for every desktop browser (Chromium / Firefox / Safari 16.1+).
// The VAPID private key is a secret: it is read from env, handed only to the
// web-push library, and NEVER returned to a client or written to a log.

// The JSON body delivered to the service worker's `push` handler.
export interface PushPayload {
  title: string;
  body?: string;
  url?: string;          // where notificationclick should navigate/focus
  icon?: string;
  badge?: string;
  tag?: string;          // coalesces notifications with the same tag
  data?: Record<string, unknown>;
}

// The subset of a stored subscription web-push needs to deliver a message.
type Deliverable = Pick<PushSubscriptionRow, 'endpoint' | 'p256dh' | 'auth'>;

export type SendOutcome =
  | { endpoint: string; status: 'sent' }
  | { endpoint: string; status: 'gone' }   // 404/410 → subscription row deleted
  | { endpoint: string; status: 'error'; statusCode?: number; message: string };

export class PushNotConfiguredError extends Error {
  code = 'PUSH_NOT_CONFIGURED';
  statusCode = 503;
  constructor() {
    super('Web Push is not configured: set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY.');
    this.name = 'PushNotConfiguredError';
  }
}

// True when VAPID keys are present, so callers can degrade instead of throwing.
// The env never changes at runtime, so the pair is checked once. 'invalid' counts as
// NOT configured: handing browsers a public key the server can't sign for would
// create subscriptions that look live and never receive.
let vapidCheck: VapidCheck | null = null;
export function vapidStatus(): VapidCheck {
  return (vapidCheck ??= checkVapidKeys(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY));
}

// True when a valid VAPID pair is present, so callers can degrade instead of throwing.
export function isPushConfigured(): boolean {
  return vapidStatus().status === 'ok';
}

// setVapidDetails is idempotent but we only want to call it once, after verifying
// the keys exist. Throws PushNotConfiguredError when keys are missing.
let vapidReady = false;
function ensureVapid(): void {
  if (vapidReady) return;
  if (!isPushConfigured() || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) throw new PushNotConfiguredError();
  // NOTE: never log the arguments below — the second/third are the VAPID keys.
  webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  vapidReady = true;
}

// Deliver one notification. On a 404/410 (the push service reports the endpoint
// is gone), the matching row is deleted so we stop sending to dead devices.
export async function sendToSubscription(sub: Deliverable, payload: PushPayload): Promise<SendOutcome> {
  ensureVapid();
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
      // TTL 60s dropped every push for a device that was asleep, offline or had the
      // browser closed for a minute. A day covers that; `tag` collapses repeats.
      { TTL: 24 * 60 * 60, urgency: 'high' },
    );
    // Best-effort freshness bump; never fail the send because this update failed.
    await prisma.pushSubscription
      .updateMany({ where: { endpoint: sub.endpoint }, data: { lastUsedAt: new Date() } })
      .catch(() => {});
    return { endpoint: sub.endpoint, status: 'sent' };
  } catch (err) {
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (statusCode === 404 || statusCode === 410) {
      await prisma.pushSubscription.deleteMany({ where: { endpoint: sub.endpoint } }).catch(() => {});
      return { endpoint: sub.endpoint, status: 'gone' };
    }
    // Do NOT include the error's config/keys — only its message + status.
    return { endpoint: sub.endpoint, status: 'error', statusCode, message: (err as Error).message };
  }
}

export interface SendToUserArgs {
  userId: string;
  tenantId: string;
  payload: PushPayload;
}

export interface SendToUserResult {
  total: number;
  sent: number;
  removed: number;   // dead endpoints cleaned up (404/410)
  failed: number;
  outcomes: SendOutcome[];
}

// Fan out to every subscription a user has in this tenant. Uses Promise.allSettled
// so one failing/dead device can never abort delivery to the others.
export async function sendToUser({ userId, tenantId, payload }: SendToUserArgs): Promise<SendToUserResult> {
  ensureVapid();
  let subs = await prisma.pushSubscription.findMany({ where: { userId, tenantId } });

  // A saved device is not a signed-in user. Each subscription is bound to the session
  // that registered it, and only a device whose OWN session is still live gets the
  // push: with one session per user, a PC signed out (or replaced by a sign-in
  // elsewhere) must stop receiving the moment its session ends, not when the user's
  // last session does. Same gates as auth.middleware: session row exists and is
  // unexpired, organization not suspended and still approved.
  // Rows are kept, not deleted — token rotation leaves a momentary gap, and the
  // device's next sign-in rebinds its row to the new session (push.controller).
  if (subs.length) {
    const live = await prisma.refreshToken.findMany({
      where: { userId, expiresAt: { gt: new Date() }, user: { customer: { suspended: false, approved: true } } },
      select: { sessionId: true },
    });
    const liveSessions = new Set(live.map((s) => s.sessionId));
    // A row from before session binding (sessionId null) keeps the old per-user rule
    // until the device's next page load rebinds it.
    subs = subs.filter((s) => (s.sessionId ? liveSessions.has(s.sessionId) : liveSessions.size > 0));
  }

  const settled = await Promise.allSettled(subs.map((s) => sendToSubscription(s, payload)));

  const outcomes: SendOutcome[] = settled.map((r, i) =>
    r.status === 'fulfilled'
      ? r.value
      : { endpoint: subs[i]!.endpoint, status: 'error', message: (r.reason as Error)?.message ?? 'Unknown send error' },
  );

  return {
    total: outcomes.length,
    sent: outcomes.filter((o) => o.status === 'sent').length,
    removed: outcomes.filter((o) => o.status === 'gone').length,
    failed: outcomes.filter((o) => o.status === 'error').length,
    outcomes,
  };
}

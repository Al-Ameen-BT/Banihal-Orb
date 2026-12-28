import { Request, Response, NextFunction } from 'express';
import { prisma } from '../../config/database';
import { isPushConfigured, vapidStatus, sendToSubscription } from '../../lib/webpush';
import { env } from '../../config/env';
import { SubscribeSchema, UnsubscribeSchema } from './push.schema';

// GET /api/push/vapid-public-key — the client's ONLY source for the
// applicationServerKey. It used to be baked into the browser bundle as a
// NEXT_PUBLIC_* build arg, which meant the public half lived in the web image
// while the private half lived in the API's env: two copies that drifted with
// nothing able to detect it. The PUBLIC key only; the private key never leaves
// the server.
//
// The key is withheld unless BOTH halves are present. Handing out a public key
// whose private half is missing would let a browser subscribe successfully to a
// server that can never send to it — a dead subscription that looks live.
export async function getVapidPublicKey(_req: Request, res: Response): Promise<void> {
  const configured = isPushConfigured();
  res.json({ publicKey: configured ? env.VAPID_PUBLIC_KEY : null, configured });
}

// POST /api/push/subscribe — upsert on the unique endpoint. userId + tenantId are
// taken from the authenticated session (req.user), never from the request body.
export async function subscribe(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = SubscribeSchema.parse(req.body);
    // A borrowed session must not register the staff member's browser to the user.
    if (req.user.impersonatedBy) {
      res.json({ ok: true, skipped: 'impersonation' });
      return;
    }
    const userId = req.user.userId;
    const tenantId = req.user.customerId; // the app's tenant key
    const sessionId = req.user.sessionId ?? null; // pushes stop when this sign-in ends
    const userAgent = input.userAgent ?? (typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 512) : undefined);

    await prisma.pushSubscription.upsert({
      where: { endpoint: input.endpoint },
      create: {
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userId,
        tenantId,
        sessionId,
        userAgent: userAgent ?? null,
      },
      update: {
        // Re-bind the endpoint to the current owner + refresh keys/freshness. This
        // makes re-subscribe (and pushsubscriptionchange re-POST) idempotent.
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userId,
        tenantId,
        sessionId, // a re-sync after a new sign-in moves the device to that session
        userAgent: userAgent ?? null,
        lastUsedAt: new Date(),
      },
    });

    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// POST /api/push/unsubscribe — delete the row, scoped to the calling owner so one
// user can never remove another user's subscription by guessing an endpoint.
export async function unsubscribe(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = UnsubscribeSchema.parse(req.body);
    const result = await prisma.pushSubscription.deleteMany({
      where: { endpoint: input.endpoint, userId: req.user.userId },
    });
    res.json({ ok: true, removed: result.count });
  } catch (err) {
    next(err);
  }
}

// POST /api/push/test — send one notification to THIS device only, and say exactly
// where delivery stopped. Push fails silently by design, so without this nobody can
// tell "not registered" from "push service refused" from "the OS hid it".
// Scoped to the caller's own endpoint (and session): it can never reach anyone else.
export async function sendTest(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { endpoint } = UnsubscribeSchema.parse(req.body);
    if (!isPushConfigured()) {
      res.json({ result: 'server_not_configured', push: vapidStatus().status });
      return;
    }
    const row = await prisma.pushSubscription.findFirst({
      where: { endpoint, userId: req.user.userId },
      select: { endpoint: true, p256dh: true, auth: true, sessionId: true },
    });
    if (!row) {
      res.json({ result: 'not_registered' });
      return;
    }
    if (row.sessionId && row.sessionId !== req.user.sessionId) {
      res.json({ result: 'other_session' });
      return;
    }
    const outcome = await sendToSubscription(row, {
      title: 'Test notification',
      body: 'Push notifications are working on this device.',
      url: '/profile',
      tag: 'push-test',
    });
    if (outcome.status === 'sent') res.json({ result: 'sent' });
    else if (outcome.status === 'gone') res.json({ result: 'expired' });
    // Status code only: the message can echo push-service internals.
    else res.json({ result: 'rejected', statusCode: outcome.statusCode ?? null });
  } catch (err) {
    next(err);
  }
}

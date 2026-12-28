import { describe, it, expect, beforeEach, vi } from 'vitest';

// Both boundaries are mocked, deliberately: what is under test is the cleanup
// decision around a send — which failures retire a subscription and which must
// not — and neither RFC 8291 encryption nor a live database has an opinion on
// that. It also keeps this file runnable without the seeded test database.
const sendNotification = vi.fn();
vi.mock('web-push', () => ({
  default: { setVapidDetails: vi.fn(), sendNotification: (...a: unknown[]) => sendNotification(...a) },
}));

const findMany = vi.fn();
const deleteMany = vi.fn().mockResolvedValue({ count: 1 });
const updateMany = vi.fn().mockResolvedValue({ count: 1 });
const liveSessions = vi.fn().mockResolvedValue([{ sessionId: 's1' }]);
vi.mock('../src/config/database', () => ({
  prisma: { refreshToken: { findMany: (...a: unknown[]) => liveSessions(...a) }, pushSubscription: { findMany: (...a: unknown[]) => findMany(...a), deleteMany: (...a: unknown[]) => deleteMany(...a), updateMany: (...a: unknown[]) => updateMany(...a) } },
}));

// ensureVapid() throws unless both halves are set, so these must land before
// lib/webpush reads them through config/env.
// A REAL pair: lib/webpush validates it (lib/vapidKeys) and treats a bad one as unconfigured.
const realWebpush = await vi.importActual<typeof import('web-push')>('web-push');
const testKeys = realWebpush.generateVAPIDKeys();
process.env['VAPID_PUBLIC_KEY'] = testKeys.publicKey;
process.env['VAPID_PRIVATE_KEY'] = testKeys.privateKey;

const { sendToUser, isPushConfigured } = await import('../src/lib/webpush');

const sub = (endpoint: string, sessionId: string | null = 's1') => ({ endpoint, p256dh: 'p', auth: 'a', sessionId });
const send = () => sendToUser({ userId: 'u1', tenantId: 't1', payload: { title: 'x' } });

// A push service reports a dead subscription with 404/410; web-push surfaces
// that as an error carrying `statusCode`.
const httpError = (statusCode: number) => Object.assign(new Error(`push failed ${statusCode}`), { statusCode });

beforeEach(() => {
  sendNotification.mockReset();
  deleteMany.mockClear();
  findMany.mockReset();
});

describe('web push delivery', () => {
  it('reports configured when both VAPID halves are present', () => {
    expect(isPushConfigured()).toBe(true);
  });

  it('sends nothing to a signed-out or expired user, and keeps the row', async () => {
    findMany.mockResolvedValue([sub('https://push.example/stale')]);
    liveSessions.mockResolvedValueOnce([]);

    expect(await send()).toMatchObject({ total: 0, sent: 0 });
    expect(sendNotification).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
    const where = liveSessions.mock.calls[0]![0].where;
    expect(where.expiresAt.gt).toBeInstanceOf(Date);
    expect(where.user.customer).toEqual({ suspended: false, approved: true });
  });

  it("pushes only to devices whose OWN session is live, not every device of a signed-in user", async () => {
    // PC signed in as s-old, then the user signed in on a phone (s-new): one session per user.
    findMany.mockResolvedValue([sub('https://push.example/pc', 's-old'), sub('https://push.example/phone', 's-new')]);
    liveSessions.mockResolvedValueOnce([{ sessionId: 's-new' }]);
    sendNotification.mockResolvedValue(undefined);

    expect(await send()).toMatchObject({ total: 1, sent: 1 });
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification.mock.calls[0]![0].endpoint).toBe('https://push.example/phone');
    expect(deleteMany).not.toHaveBeenCalled(); // kept: the PC's next sign-in rebinds it
  });

  it('a row from before session binding follows the old per-user rule', async () => {
    findMany.mockResolvedValue([sub('https://push.example/legacy', null)]);
    sendNotification.mockResolvedValue(undefined);
    liveSessions.mockResolvedValueOnce([{ sessionId: 'anything' }]);
    expect(await send()).toMatchObject({ total: 1, sent: 1 });
    liveSessions.mockResolvedValueOnce([]);
    expect(await send()).toMatchObject({ total: 0 });
  });

  it('retires the subscription when the push service says the endpoint is gone (410)', async () => {
    findMany.mockResolvedValue([sub('https://push.example/gone')]);
    sendNotification.mockRejectedValueOnce(httpError(410));

    expect(await send()).toMatchObject({ total: 1, sent: 0, removed: 1, failed: 0 });
    expect(deleteMany).toHaveBeenCalledWith({ where: { endpoint: 'https://push.example/gone' } });
  });

  it('KEEPS the subscription on any other failure — a 403 is a key mismatch, not a dead device', async () => {
    findMany.mockResolvedValue([sub('https://push.example/keep')]);
    sendNotification.mockRejectedValueOnce(httpError(403));

    const result = await send();

    expect(result).toMatchObject({ total: 1, sent: 0, removed: 0, failed: 1 });
    expect(result.outcomes[0]).toMatchObject({ status: 'error', statusCode: 403 });
    // Retiring here would silently unsubscribe every browser on a mis-keyed deploy.
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('one dead device does not stop delivery to the others', async () => {
    findMany.mockResolvedValue([sub('https://push.example/dead'), sub('https://push.example/live')]);
    sendNotification.mockImplementation((s: { endpoint: string }) =>
      (s.endpoint.endsWith('/dead') ? Promise.reject(httpError(410)) : Promise.resolve()));

    expect(await send()).toMatchObject({ total: 2, sent: 1, removed: 1, failed: 0 });
    expect(deleteMany).toHaveBeenCalledTimes(1);
  });

  it('a failed freshness bump never fails an otherwise-delivered send', async () => {
    findMany.mockResolvedValue([sub('https://push.example/ok')]);
    sendNotification.mockResolvedValueOnce(undefined);
    updateMany.mockRejectedValueOnce(new Error('db blip'));

    expect(await send()).toMatchObject({ total: 1, sent: 1, removed: 0, failed: 0 });
  });
});

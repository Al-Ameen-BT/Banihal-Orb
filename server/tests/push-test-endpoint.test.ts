import { describe, it, expect, beforeEach, vi } from 'vitest';

const sendNotification = vi.fn();
vi.mock('web-push', () => ({
  default: { setVapidDetails: vi.fn(), sendNotification: (...a: unknown[]) => sendNotification(...a) },
}));
const findFirst = vi.fn();
vi.mock('../src/config/database', () => ({
  prisma: { pushSubscription: { findFirst: (...a: unknown[]) => findFirst(...a), updateMany: vi.fn().mockResolvedValue({}), deleteMany: vi.fn().mockResolvedValue({}) } },
}));

const real = await vi.importActual<typeof import('web-push')>('web-push');
const keys = real.generateVAPIDKeys();
process.env['VAPID_PUBLIC_KEY'] = keys.publicKey;
process.env['VAPID_PRIVATE_KEY'] = keys.privateKey;

const { sendTest } = await import('../src/modules/push/push.controller');

const ENDPOINT = 'https://push.example/me';
async function call(sessionId = 's1') {
  const req = { body: { endpoint: ENDPOINT }, user: { userId: 'u1', sessionId } } as never;
  const json = vi.fn();
  const next = vi.fn();
  await sendTest(req, { json } as never, next);
  return { body: json.mock.calls[0]?.[0], next };
}

beforeEach(() => { sendNotification.mockReset(); findFirst.mockReset(); });

describe('POST /api/push/test', () => {
  it("only ever looks up the caller's own endpoint", async () => {
    findFirst.mockResolvedValue(null);
    expect((await call()).body).toEqual({ result: 'not_registered' });
    expect(findFirst.mock.calls[0]![0].where).toEqual({ endpoint: ENDPOINT, userId: 'u1' });
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('refuses a row bound to another session', async () => {
    findFirst.mockResolvedValue({ endpoint: ENDPOINT, p256dh: 'p', auth: 'a', sessionId: 's-old' });
    expect((await call('s-new')).body).toEqual({ result: 'other_session' });
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('sends to this device and reports sent / expired / rejected', async () => {
    findFirst.mockResolvedValue({ endpoint: ENDPOINT, p256dh: 'p', auth: 'a', sessionId: 's1' });
    sendNotification.mockResolvedValueOnce(undefined);
    expect((await call()).body).toEqual({ result: 'sent' });

    sendNotification.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 410 }));
    expect((await call()).body).toEqual({ result: 'expired' });

    sendNotification.mockRejectedValueOnce(Object.assign(new Error('bad jwt'), { statusCode: 403 }));
    expect((await call()).body).toEqual({ result: 'rejected', statusCode: 403 });
  });

  it('validates the endpoint before touching the database', async () => {
    const req = { body: { endpoint: 'http://not-tls' }, user: { userId: 'u1' } } as never;
    const next = vi.fn();
    await sendTest(req, { json: vi.fn() } as never, next);
    expect(next).toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
  });
});

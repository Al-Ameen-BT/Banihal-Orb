import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
  send: vi.fn(),
  createTransport: vi.fn(),
  env: { SMTP_HOST: 'relay', MAIL_FROM: 'a@example.com', FRONTEND_URL: 'https://app.example.com', NODE_ENV: 'production' } as Record<string, string | undefined>,
  services: [] as Array<{ id: string; customerId: string; name: string; endDate: Date; lastRemindedAt: Date | null; customer: { name: string; mailId: string } }>,
}));
vi.mock('nodemailer', () => ({
  default: { createTransport: (o: unknown) => { h.createTransport(o); return { sendMail: h.send }; } },
}));
vi.mock('../src/config/env', () => ({ env: h.env }));
vi.mock('../src/config/database', () => ({
  prisma: {
    user: { findMany: async () => [] },
    customerService: {
      findMany: async ({ where: { endDate: w } }: { where: { endDate: { gte?: Date; lt?: Date } } }) =>
        h.services.filter((s) => (!w.gte || s.endDate >= w.gte) && (!w.lt || s.endDate < w.lt)),
      update: async ({ where, data }: { where: { id: string }; data: object }) =>
        Object.assign(h.services.find((s) => s.id === where.id)!, data),
    },
  },
}));

import { sendInviteEmail, sendMfaCodeEmail, sendPasswordResetEmail } from '../src/modules/mail/mail.service';
import { runExpiryReminders } from '../src/services/expiryReminders';

const at = (day: number, hour = 12) => new Date(2026, 5, day, hour);
const service = (endDate: Date, lastRemindedAt: Date | null = null) => {
  h.services = [{ id: 's', customerId: 'c', name: 'Proxy', endDate, lastRemindedAt, customer: { name: 'Org', mailId: 'org@example.com' } }];
};
let logged: string;

beforeEach(() => {
  h.send.mockReset().mockResolvedValue({});
  h.env['SMTP_HOST'] = 'relay';
  h.env['NODE_ENV'] = 'production';
  logged = '';
  for (const m of ['log', 'error'] as const) vi.spyOn(console, m).mockImplementation((...a) => { logged += a.join(' '); });
});
afterEach(() => vi.restoreAllMocks());

describe('SMTP configuration', () => {
  it('sends through a relay that needs no username, with time limits set', async () => {
    await sendMfaCodeEmail('u@example.com', '123456', 10);
    expect(h.send).toHaveBeenCalledOnce();
    expect(h.createTransport.mock.calls[0]![0]).toMatchObject({ auth: undefined, connectionTimeout: 10_000, socketTimeout: 30_000 });
  });

  it('never logs codes, links or passwords in production, and still prints them in development', async () => {
    h.env['SMTP_HOST'] = '';
    const all = async () => {
      await sendMfaCodeEmail('u@example.com', '123456', 10);
      await sendPasswordResetEmail('u@example.com', 'https://app/reset?token=tok');
      await sendInviteEmail('u@example.com', { name: 'U', tempPassword: 'Temp-pw', roleLabel: 'User', orgName: 'Org' });
    };
    await all();
    expect(logged).toContain('SMTP_HOST is not set');
    expect(logged).not.toMatch(/123456|tok|Temp-pw/);
    h.env['NODE_ENV'] = 'development';
    await all();
    expect(logged).toMatch(/123456.*token=tok.*Temp-pw/s);
  });
});

describe('expiry reminders', () => {
  it('retries a failed reminder the same day, then sends it once', async () => {
    service(at(20, 15));
    h.send.mockRejectedValueOnce(new Error('relay down'));
    expect(await runExpiryReminders(at(13, 9))).toBe(0);
    expect(await runExpiryReminders(at(13, 10))).toBe(1);
    // Past and before the end date's time of day: still the same single window.
    expect(await runExpiryReminders(at(13, 16))).toBe(0);
    expect(await runExpiryReminders(at(14, 1))).toBe(0);
    expect(h.send).toHaveBeenCalledTimes(2);
  });

  it('sends one expired notice even after earlier reminders', async () => {
    service(at(20), at(19));
    expect(await runExpiryReminders(at(21))).toBe(1);
    expect(h.send.mock.calls[0]![0].subject).toContain('has expired');
    expect(await runExpiryReminders(at(22))).toBe(0);
  });

  it('leaves services that ended more than a week ago alone', async () => {
    service(at(1), at(1, 0));
    expect(await runExpiryReminders(at(20))).toBe(0);
  });
});

import { prisma } from '../config/database';
import { env } from '../config/env';
import { sendServiceExpiryEmail } from '../modules/mail/mail.service';

// ─── Service expiry reminders (daily) ─────────────────────────────────────────
// Sent at a cadence of days before a service's end date. Each configured window
// fires exactly ONCE per service: a reminder is sent only when the whole
// remaining-days count equals one of the windows, and once sent the service is
// bookmarked with lastRemindedAt (today) so the same window cannot re-fire. As
// the count ticks down day by day each window hits exactly one day. The bookmark is
// set only once a mail went out, so a failed one is retried on the next pass.
//
// An expired service gets a single final notice, then is bookmarked too.

const DAY = 86_400_000;

export const DEFAULT_REMINDER_WINDOWS = [30, 14, 7, 3, 1];

export function reminderWindows(): number[] {
  const raw = env.SERVICE_EXPIRY_REMINDER_DAYS;
  if (!raw) return DEFAULT_REMINDER_WINDOWS;
  const parsed = raw.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n >= 0);
  return parsed.length ? parsed : DEFAULT_REMINDER_WINDOWS;
}

// Older expiries are left alone: nobody is told today about a service that ended months
// ago, and an address that always bounces is not retried forever.
const EXPIRED_NOTICE_DAYS = 7;

const startOfDay = (at: Date) => { const d = new Date(at); d.setHours(0, 0, 0, 0); return d; };

/** Send every due expiry reminder. Returns the number of services reminded. */
export async function runExpiryReminders(now = new Date()): Promise<number> {
  const today = startOfDay(now);
  const windows = new Set(reminderWindows());
  const services = await prisma.customerService.findMany({
    where: { endDate: { gte: today } },
    include: { customer: { select: { name: true, mailId: true } } },
  });

  // Expired services whose last reminder (if any) came before the end date.
  const expired = (await prisma.customerService.findMany({
    where: { endDate: { lt: today, gte: new Date(today.getTime() - EXPIRED_NOTICE_DAYS * DAY) } },
    include: { customer: { select: { name: true, mailId: true } } },
  })).filter((s) => !s.lastRemindedAt || startOfDay(s.lastRemindedAt) <= s.endDate);

  let reminded = 0;
  for (const s of [...services, ...expired]) {
    // Calendar days, not 24h blocks: this runs all day, and a count that changed at the
    // end date's time of day would hit one window on two dates and mail it twice.
    const daysLeft = Math.round((startOfDay(s.endDate).getTime() - today.getTime()) / DAY);
    const due = s.endDate.getTime() < today.getTime() || windows.has(daysLeft);
    if (!due) continue;
    if (s.lastRemindedAt && s.lastRemindedAt >= today) continue;

    const admins = await prisma.user.findMany({ where: { customerId: s.customerId, role: 'ORG_ADMIN' }, select: { email: true } });
    const recipients = new Set(admins.map((a) => a.email));
    if (s.customer.mailId) recipients.add(s.customer.mailId);

    let delivered = false;
    for (const email of recipients) {
      if (await sendServiceExpiryEmail(email, { orgName: s.customer.name, serviceName: s.name, endDate: s.endDate, daysLeft })) delivered = true;
    }
    if (!delivered) continue; // no bookmark, so the next pass tries again

    await prisma.customerService.update({ where: { id: s.id }, data: { lastRemindedAt: now } });
    reminded += 1;
  }
  return reminded;
}

/** Check every 30 minutes; the per-service bookmark keeps each reminder to one a day. */
export function startExpiryReminders(): void {
  let running = false;
  const tick = async () => {
    if (running) return; // a slow relay can make one pass outlast the interval
    running = true;
    try {
      const n = await runExpiryReminders();
      if (n > 0) console.log(`📧 Expiry reminders: ${n} service(s) mailed`);
    } catch (err) {
      console.error('⚠️  Expiry reminder pass failed:', err);
    } finally {
      running = false;
    }
  };
  void tick();
  const handle = setInterval(tick, 30 * 60_000);
  handle.unref();
}

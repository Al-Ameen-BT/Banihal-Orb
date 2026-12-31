import { describe, it, expect, vi } from 'vitest';

const send = vi.hoisted(() => {
  process.env['SMTP_HOST'] = 'relay.test'; // the suite blanks it; here the mails are the point
  return vi.fn(async (_m: { to: string; subject: string; text: string }) => ({}));
});
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: send }) } }));

import request from 'supertest';
import app from '../src/app';
import { createTestOrg, createTestUser, loginAs, ticketTestDbReady, ticketDbSkipReason } from './helpers';
import { prisma } from '../src/config/database';
import { adminTicketPrisma, ticketPrisma } from '../src/config/ticketDatabase';
import { CreateTicketSchema } from '../src/modules/ticketing/ticketing.schema';

describe('optional contact phone', () => {
  const ok = (optionalContactPhone: unknown) => CreateTicketSchema.safeParse({
    title: 't', description: 'd', projectId: '7f8d1f0e-6a5b-4c3d-9e2f-1a2b3c4d5e6f', optionalContactPhone,
  }).success;
  it('takes digits with an optional leading +, and nothing else', () => {
    for (const v of ['9876543210', '+919876543210', null, undefined]) expect(ok(v), String(v)).toBe(true);
    for (const v of ['98765 43210', 'call me', '98765abc10', '987+6543210', '123456', '1234567890123456', '']) expect(ok(v), v).toBe(false);
  });
});

const ready = ticketTestDbReady();
describe.skipIf(!ready)(`optional contact mail${ready ? '' : ` (SKIPPED: ${ticketDbSkipReason()})`}`, () => {
  it('is sent for every change, before and after escalation, and never twice', async () => {
    const now = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const contact = `contact-${now}@example.com`;
    const mails = () => send.mock.calls.map((c) => c[0]).filter((m) => m.to === contact);
    // Mails go out in the background: wait for the first, then a moment for any duplicate.
    const expectOne = async (what: string, ...texts: string[]) => {
      await vi.waitFor(() => expect(mails().length, what).toBeGreaterThan(0), { timeout: 5000 });
      await new Promise((r) => setTimeout(r, 300));
      expect(mails().map((m) => m.subject), what).toHaveLength(1);
      for (const t of texts) expect(`${mails()[0]!.subject}\n${mails()[0]!.text}`, what).toContain(t);
      send.mockClear();
    };

    const org = await createTestOrg(`Contact Org ${now}`);
    const admin = await createTestUser(org.id, `oc-admin-${now}@example.com`, 'ORG_ADMIN');
    const support = await createTestUser(org.id, `oc-support-${now}@example.com`, 'ADMINISTRATOR');
    await prisma.user.update({ where: { id: support.id }, data: { name: `AA0 ${now}` } });
    const ac = await loginAs(admin.email);
    const sc = await loginAs(support.email);
    const proj = await request(app).post('/api/ticketing/projects').set('Cookie', ac).send({ name: `Contact Proj ${now}` });
    const pool = (await request(app).get('/api/ticketing/assignees').set('Cookie', ac)).body.assignees as Array<{ id: string; email: string }>;
    const assigneeId = pool.find((a) => a.email === admin.email)!.id;
    const created = await request(app).post('/api/ticketing/tickets').set('Cookie', ac).send({
      title: 'VPN', description: 'down', projectId: proj.body.id, assigneeId, priority: 'low',
      optionalContactEmail: contact, optionalContactPhone: '+919876543210',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const number = created.body.ticketNumber as string;
    const url = `/api/ticketing/tickets/${created.body.id}`;
    const patch = (u: string, cookie: string[], body: object) => request(app).patch(u).set('Cookie', cookie).send(body).expect(200);
    await expectOne('created', 'Ticket received');

    await patch(url, ac, { title: 'VPN down', priority: 'high' });
    await expectOne('edited', 'Ticket updated', 'VPN → VPN down', 'Low priority → High priority');
    await patch(url, ac, { status: 'in_progress', priority: 'urgent' });
    await expectOne('status and priority', 'Status updated to In Progress', 'High priority → Urgent');
    await request(app).post(`${url}/comments`).set('Cookie', ac).field('content', 'Looking now').expect(201);
    await expectOne('comment', 'New comment', 'Looking now');

    expect((await request(app).post(`${url}/escalate`).set('Cookie', ac).send({})).status).toBeLessThan(300);
    await expectOne('escalated', number, 'Escalated: To Banihal Technologies');
    const source = await request(app).get(url).set('Cookie', ac).expect(200);
    expect(source.body).toMatchObject({ optionalContactEmail: contact, optionalContactPhone: '+919876543210' });

    const copy = await adminTicketPrisma.tickets.findFirstOrThrow({ where: { labels: { has: `src:${number}` } } });
    const copyUrl = `/api/ticketing/tickets/${copy.id}`;
    await patch(copyUrl, sc, { status: 'in_progress' });
    // The source was already in progress, so its own old → new still names the platform's change.
    await expectOne('platform status', `[${number}] Status updated`);
    await patch(copyUrl, sc, { priority: 'low' });
    await expectOne('platform priority', number, 'Urgent → Low priority');
    await patch(copyUrl, sc, { reasonForDelay: 'Waiting for parts' });
    await expectOne('delay reason', number, 'Waiting for parts');
    await request(app).post(`${copyUrl}/comments`).set('Cookie', sc).field('content', 'On it').expect(201);
    await expectOne('platform comment', number, 'On it');

    // Platform-only notes stay on the platform's side.
    await patch(copyUrl, sc, { resolvedMethods: 'internal note' });
    await new Promise((r) => setTimeout(r, 500));
    expect(mails()).toHaveLength(0);

    // Tickets escalated before the fix lost the contact; the copy still names it.
    const row = await ticketPrisma.tickets.findUniqueOrThrow({ where: { id: created.body.id } });
    await ticketPrisma.tickets.update({ where: { id: row.id }, data: { labels: row.labels.filter((l) => !l.startsWith('contact-')) } });
    await patch(copyUrl, sc, { status: 'completed' });
    await expectOne('already escalated', `[${number}] Status updated to Completed`);
  });

  it('survives an org admin opening an unassigned ticket', async () => {
    const now = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const org = await createTestOrg(`Claim Org ${now}`);
    const admin = await createTestUser(org.id, `cl-admin-${now}@example.com`, 'ORG_ADMIN');
    const ac = await loginAs(admin.email);
    const proj = await request(app).post('/api/ticketing/projects').set('Cookie', ac).send({ name: `Claim Proj ${now}` });
    const pool = (await request(app).get('/api/ticketing/assignees').set('Cookie', ac)).body.assignees as Array<{ id: string; email: string }>;
    const t = await request(app).post('/api/ticketing/tickets').set('Cookie', ac).send({
      title: 'Old', description: 'd', projectId: proj.body.id, assigneeId: pool.find((a) => a.email === admin.email)!.id, optionalContactEmail: 'c@example.com',
    }).expect(201);
    await ticketPrisma.tickets.update({ where: { id: t.body.id }, data: { assigneeId: null, labels: { push: 'pending:org-admin' } } });
    const opened = await request(app).get(`/api/ticketing/tickets/${t.body.id}`).set('Cookie', ac).expect(200);
    expect(opened.body).toMatchObject({ optionalContactEmail: 'c@example.com', assignee: { email: admin.email } });
  });
});

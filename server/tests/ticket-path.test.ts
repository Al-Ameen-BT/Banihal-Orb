import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { createTestOrg, createTestUser, loginAs, ticketTestDbReady, ticketDbSkipReason } from './helpers';
import { prisma } from '../src/config/database';
import { adminTicketPrisma } from '../src/config/ticketDatabase';
import { buildPath } from '../src/modules/ticketing/services/ticketPath';

type Step = { kind: string; person: { name: string } | null };
const read = (path: Step[]) => path.map((s) => [s.kind, s.person?.name ?? null]);

describe('buildPath on tickets older than the recorded first assignment', () => {
  const t = (n: number) => new Date(2026, 0, n);
  const ticket = { reporterId: 'u', createdBy: 'u', assigneeId: 'b', createdAt: t(1), labels: [] };
  const row = (r: object) => ({ type: 'assigned', field: 'assigneeId', oldValue: null, newValue: null, userId: 'u', ...r }) as never;
  const ids = (rows: never[], copy = false) => buildPath(ticket, rows, copy).map((s) => `${s.kind}:${s.userId}`);

  it('takes the first assignee from the first reassignment, or the current one when it never moved', () => {
    expect(ids([row({ oldValue: 'a', newValue: 'b', createdAt: t(2) })])).toEqual(['created:u', 'assigned:a', 'assigned:b']);
    expect(ids([])).toEqual(['created:u', 'assigned:b']);
  });
  it('escalated: the current assignee is the platform one, and an unprovable first assignee is left out', () => {
    expect(ids([row({ type: 'updated', field: 'escalated', userId: 'e', createdAt: t(3) })])).toEqual(['created:u', 'escalated:e', 'assigned:b']);
  });
  it('a platform copy whose source is gone starts at the escalation', () => {
    expect(ids([], true)).toEqual(['escalated:u', 'assigned:b']);
  });
});

const ready = ticketTestDbReady();
describe.skipIf(!ready)(`ticket path${ready ? '' : ` (SKIPPED: ${ticketDbSkipReason()})`}`, () => {
  it('create → assign → escalate reads the same on both copies, and not from another org', async () => {
    const now = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const org = await createTestOrg(`Path Org ${now}`);
    const named = async (orgId: string, email: string, role: 'USER' | 'ORG_ADMIN' | 'ADMINISTRATOR', name: string) => {
      const u = await createTestUser(orgId, email, role);
      await prisma.user.update({ where: { id: u.id }, data: { name } });
      return u;
    };
    // Sorts first, so the escalation picks this administrator.
    const support = await named(org.id, `path-support-${now}@example.com`, 'ADMINISTRATOR', `AA0 ${now}`);
    const admin = await named(org.id, `path-admin-${now}@example.com`, 'ORG_ADMIN', 'Anita Admin');
    const member = await named(org.id, `path-member-${now}@example.com`, 'USER', 'Rahul Member');
    const role = await prisma.orgRole.create({ data: { customerId: org.id, name: `Raisers ${now}`, permissions: ['tickets.create'] } });
    await prisma.user.update({ where: { id: member.id }, data: { orgRoleId: role.id } });

    const ac = await loginAs(admin.email);
    const proj = await request(app).post('/api/ticketing/projects').set('Cookie', ac).send({ name: `Path Proj ${now}` });
    const mc = await loginAs(member.email);
    const created = await request(app).post('/api/ticketing/tickets').set('Cookie', mc)
      .send({ title: 'Path', description: 'test', projectId: proj.body.id });
    expect(created.status).toBe(201);
    const url = `/api/ticketing/tickets/${created.body.id}`;

    const before = await request(app).get(`${url}/path`).set('Cookie', mc).expect(200);
    expect(read(before.body.path)).toEqual([['created', 'Rahul Member'], ['assigned', 'Anita Admin']]);

    const esc = await request(app).post(`${url}/escalate`).set('Cookie', ac).send({});
    expect(esc.status, JSON.stringify(esc.body)).toBeLessThan(300);
    const full = [['created', 'Rahul Member'], ['assigned', 'Anita Admin'], ['escalated', 'Anita Admin'], ['assigned', `AA0 ${now}`]];
    const orgView = await request(app).get(`${url}/path`).set('Cookie', ac).expect(200);
    expect(read(orgView.body.path)).toEqual(full);

    const copy = await adminTicketPrisma.tickets.findFirstOrThrow({ where: { labels: { has: `src:${created.body.ticketNumber}` } } });
    const sc = await loginAs(support.email);
    const platformView = await request(app).get(`/api/ticketing/tickets/${copy.id}/path`).set('Cookie', sc).expect(200);
    expect(read(platformView.body.path)).toEqual(full);

    const other = await createTestOrg(`Path Other ${now}`);
    const outsider = await createTestUser(other.id, `path-out-${now}@example.com`, 'ORG_ADMIN');
    await request(app).get(`${url}/path`).set('Cookie', await loginAs(outsider.email)).expect(404);
  });
});

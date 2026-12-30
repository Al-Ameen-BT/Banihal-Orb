import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { createTestOrg, createTestUser, loginAs, ticketTestDbReady, ticketDbSkipReason } from './helpers';
import { prisma } from '../src/config/database';
import { adminTicketPrisma } from '../src/config/ticketDatabase';

// Auto-assignment of organization-member tickets:
//   - a USER-created ticket (their org role must grant tickets.create) is assigned to
//     the org's admin at creation; org tickets can never be unassigned;
//   - an escalated ticket is ASSIGNED to the first active platform ADMINISTRATOR
//     ("Banihal Support") instead of being left for a manual claim.

// Org RBAC: a member raises tickets only when their org role grants tickets.create.
async function grantTicketCreate(orgId: string, userId: string) {
  const role = await prisma.orgRole.create({ data: { customerId: orgId, name: `Raisers ${userId}`, permissions: ['tickets.create'] } });
  await prisma.user.update({ where: { id: userId }, data: { orgRoleId: role.id } });
}

const ready = ticketTestDbReady();
describe.skipIf(!ready)(`org-admin auto-assignment${ready ? '' : ` (SKIPPED: ${ticketDbSkipReason()})`}`, () => {
  it('member ticket is assigned to the org admin at creation; org tickets never go unassigned', async () => {
    const now = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const org = await createTestOrg(`Auto Assign Org ${now}`);

    const admin = await createTestUser(org.id, `autoadmin-${now}@example.com`, 'ORG_ADMIN');
    const ac = await loginAs(admin.email);

    const proj = await request(app).post('/api/ticketing/projects').set('Cookie', ac)
      .send({ name: `Auto Assign Proj ${now}` });
    expect(proj.status).toBe(201);

    const member = await createTestUser(org.id, `member-${now}@example.com`, 'USER');
    await grantTicketCreate(org.id, member.id);
    const mc = await loginAs(member.email);

    const res = await request(app).post('/api/ticketing/tickets').set('Cookie', mc).send({
      title: 'Goes to org admin', description: 'test', projectId: proj.body.id,
    });
    expect(res.status).toBe(201);
    const ticketId = res.body.id as string;
    expect(res.body.labels).not.toContain('pending:org-admin');

    const pool = (await request(app).get('/api/ticketing/assignees').set('Cookie', ac).expect(200)).body.assignees as Array<{ id: string; email: string }>;
    const adminTicketUser = pool.find((a) => a.email === admin.email);
    expect(adminTicketUser, 'the org admin must be in the org assignee pool').toBeDefined();
    expect(res.body.assignee?.id, 'a member ticket goes straight to the org admin').toBe(adminTicketUser!.id);

    // A member cannot route a ticket outside their org's pool (e.g. to a platform admin).
    const outside = await request(app).post('/api/ticketing/tickets').set('Cookie', mc).send({
      title: 'Sneaky', description: 'test', projectId: proj.body.id, assigneeId: 'not-in-my-org',
    });
    expect(outside.status).toBe(403);
    expect(outside.body.code).toBe('ASSIGNEE_NOT_ALLOWED');

    // Nobody on the org side can clear the assignee.
    const cleared = await request(app).patch(`/api/ticketing/tickets/${ticketId}`).set('Cookie', ac).send({ assigneeId: null });
    expect(cleared.status).toBe(400);
    expect(cleared.body.code).toBe('ASSIGNEE_REQUIRED');
  });

  it('escalated copy is assigned to the first active platform administrator', async () => {
    const now = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const org = await createTestOrg(`Esc Support Org ${now}`);

    // Name-sorts before every fixture 'Test User' administrator, so it deterministically
    // wins the "first active ADMINISTRATOR" pick the escalation assigns to.
    const support = await createTestUser(org.id, `support-${now}@banihal.tech.test`, 'ADMINISTRATOR', 'administration');
    await prisma.user.update({ where: { id: support.id }, data: { name: `AA1 ${now}` } });

    const admin = await createTestUser(org.id, `escorgadmin-${now}@example.com`, 'ORG_ADMIN');
    const ac = await loginAs(admin.email);
    await request(app).get('/api/ticketing/tickets?mine=true').set('Cookie', ac).expect(200);

    const proj = await request(app).post('/api/ticketing/projects').set('Cookie', ac)
      .send({ name: `Esc Support Proj ${now}` });
    expect(proj.status).toBe(201);

    const res = await request(app).post('/api/ticketing/tickets').set('Cookie', ac).send({
      title: 'Escalate to support', description: 'test', projectId: proj.body.id, escalateToAdministrators: true,
    });
    expect(res.status).toBe(201);
    const srcNum = res.body.ticketNumber as string;

    const copy = await adminTicketPrisma.tickets.findFirst({
      where: { labels: { has: `src:${srcNum}` } },
      include: { Users_Tickets_assigneeIdToUsers: { select: { email: true, role: true, isActive: true } } },
    });
    expect(copy, 'the admin store must contain the escalated copy').toBeDefined();
    expect(copy!.Users_Tickets_assigneeIdToUsers, 'the escalated copy must be ASSIGNED').not.toBeNull();
    expect(copy!.Users_Tickets_assigneeIdToUsers!.email).toBe(support.email);
    expect(copy!.Users_Tickets_assigneeIdToUsers!.role).toBe('admin');
  });
});
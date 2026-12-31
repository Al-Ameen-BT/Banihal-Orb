import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

// ─── changeRole ends the target's session ────────────────────────────────────
const findUnique = vi.fn();
const deleteMany = vi.fn();
vi.mock('../src/config/database', () => ({
  prisma: {
    user: { findUnique: (...a: unknown[]) => findUnique(...a), update: vi.fn(async ({ data }) => ({ id: 'u2', name: 'Test', role: data.role })) },
    refreshToken: { deleteMany: (...a: unknown[]) => deleteMany(...a) },
  },
}));
vi.mock('../src/lib/audit', () => ({ audit: vi.fn() }));
vi.mock('../src/config/chatDatabase', () => ({ chatPrisma: {} }));
vi.mock('../src/modules/ticketing/ticketing.client', () => ({ deactivateUserInTicketStores: vi.fn() }));
vi.mock('../src/modules/mail/mail.service', () => ({ sendInviteEmail: vi.fn() }));
// Org RBAC decides who may raise a ticket; stub it per user id.
const grants: Record<string, string[]> = {};
vi.mock('../src/modules/org-roles/orgRoles.service', () => ({ orgPermissionsFor: async (id: string) => grants[id] ?? [] }));

const { changeRole } = await import('../src/modules/users/users.service');

beforeEach(() => { findUnique.mockReset(); deleteMany.mockReset().mockResolvedValue({ count: 1 }); });

describe('users.changeRole', () => {
  it('signs a promoted user out so their token cannot carry the old role', async () => {
    findUnique.mockResolvedValue({ customerId: 'c1', email: 'x@y.z', role: 'USER' });
    const res = await changeRole('u2', { role: 'ORG_ADMIN' }, 'admin');
    expect(deleteMany).toHaveBeenCalledWith({ where: { userId: 'u2' } });
    expect(res.sessionEnded).toBe(true);
  });

  it('leaves the session alone when the role does not change', async () => {
    findUnique.mockResolvedValue({ customerId: 'c1', email: 'x@y.z', role: 'ORG_ADMIN' });
    const res = await changeRole('u2', { role: 'ORG_ADMIN' }, 'admin');
    expect(deleteMany).not.toHaveBeenCalled();
    expect(res.sessionEnded).toBe(false);
  });
});

// ─── POST /ticketing/tickets is closed to org USERs ──────────────────────────
vi.mock('../src/modules/ticketing/ticketing.controller', () => Object.fromEntries(
  ('activityFeed addComment approveTicket claimTicket createProject createSla createTicket dashboardOverview declineTicket ' +
   'deleteProject deleteSla downloadAttachment escalateTicket escalationAlerts getActivity getAlerts getAnalytics getComments ' +
   'getReport getStats getTicket getTicketAttachments getTicketPath getWatchers listAssignees listCustomers listMentionCandidates listProjects ' +
   'listSlas listTickets myUpdates ticketSummary unwatchTicket updateProject updateSla updateTicket uploadTicketAttachments watchTicket')
    .split(' ').map((name) => [name, (_req: unknown, res: { json: (b: unknown) => void }) => res.json({ ok: name })]),
));
vi.mock('../src/modules/ticketing/uploads', () => ({ upload: { array: () => (_r: unknown, _s: unknown, n: () => void) => n() } }));
vi.mock('../src/config/ticketDatabase', () => ({ runWithTicketDb: (_s: string, fn: () => void) => fn() }));

const { default: ticketingRouter } = await import('../src/modules/ticketing/ticketing.routes');

function appAs(role: string, userId = 'u') {
  const app = express();
  // Platform staff reach ticketing only with tickets.view (router-level gate).
  const permissions = new Set(role === 'ADMINISTRATOR' ? ['tickets.view'] : []);
  app.use((req, _res, next) => { (req as unknown as { user: unknown }).user = { userId, customerId: 'c', role, permissions }; next(); });
  app.use(ticketingRouter);
  app.use((err: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(err.status ?? 500).json({}); });
  return app;
}

describe('POST /tickets (org RBAC: tickets.create)', () => {
  it('refuses an org USER whose role does not grant it', async () => {
    expect((await request(appAs('USER', 'plain')).post('/tickets').send({})).status).toBe(403);
  });
  it('allows a USER whose org role grants tickets.create', async () => {
    grants['helpdesk'] = ['tickets.create'];
    expect((await request(appAs('USER', 'helpdesk')).post('/tickets').send({})).body).toEqual({ ok: 'createTicket' });
  });
  it('allows an ORG_ADMIN', async () => {
    grants['admin'] = ['tickets.create', 'chat'];
    expect((await request(appAs('ORG_ADMIN', 'admin')).post('/tickets').send({})).body).toEqual({ ok: 'createTicket' });
  });
  it('lets platform staff through without an org lookup', async () => {
    expect((await request(appAs('ADMINISTRATOR', 'staff')).post('/tickets').send({})).status).toBe(200);
  });
  it('still lets a USER list their tickets', async () => {
    expect((await request(appAs('USER', 'plain')).get('/tickets')).status).toBe(200);
  });
});

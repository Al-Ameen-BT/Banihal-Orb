import { describe, it, expect, vi, beforeEach } from 'vitest';

// Org tickets are never unassigned, and org callers may only assign inside their own
// org's pool: a member can't hand a ticket to a platform administrator by raw id.
const COLLEAGUE = '22222222-2222-4222-8222-222222222222';
const PLATFORM_ADMIN = '33333333-3333-4333-8333-333333333333';
const ME = '44444444-4444-4444-8444-444444444444';
const created: Array<{ assigneeId: unknown }> = [];
const updated: unknown[] = [];
vi.mock('../src/modules/ticketing/ticketing.service', () => ({
  createTicket: vi.fn(async (_me: string, input: { assigneeId: unknown }) => { created.push(input); return { id: 't1', ticketNumber: 'TKT-1', title: 'x', labels: [] }; }),
  updateTicket: vi.fn(async (...a: unknown[]) => { updated.push(a); return { id: 't1', ticketNumber: 'TKT-1', status: 'todo' }; }),
  ticketAccessScope: vi.fn(async () => null),
  assertTicketAccess: vi.fn(async () => undefined),
  projectOwnerFor: vi.fn(() => null),
  addComment: vi.fn(async (_me: string, _t: string, _c: string, _f: unknown, extras: { mentions: string[] }) => { mentioned.push(...extras.mentions); return []; }),
}));
const mentioned: string[] = [];
let core: { reporterId: string; assigneeId: string | null } = { reporterId: ME, assigneeId: COLLEAGUE };
const platformMentionList = vi.fn(async () => [{ id: 'other-org-user', name: 'X', email: 'x@other' }]);
vi.mock('../src/modules/ticketing/services/mentionCandidates', () => ({ listMentionCandidates: () => platformMentionList() }));
vi.mock('../src/modules/ticketing/ticketing.client', async () => ({
  listOrgStaff: vi.fn(async () => [{ id: COLLEAGUE, name: 'C', email: 'c@x', role: 'developer' }]),
  getTicketCore: vi.fn(async () => ({ labels: [], status: 'todo', ...core })),
}));
vi.mock('../src/modules/ticketing/identity', () => ({ resolveTicketActor: vi.fn(async (id: string) => ({ id: id === 'me' ? ME : `tk-${id}`, role: 'developer' })) }));
vi.mock('../src/modules/ticketing/services/assigneeSettings', () => ({
  getAssigneeSettings: vi.fn(async () => ({ escalateOption: true })), dropHiddenStaff: (s: unknown) => s,
}));
vi.mock('../src/lib/cache', () => ({ cached: (_k: string, _t: number, fn: () => unknown) => fn(), cacheKey: (...a: string[]) => a.join(':'), TTL: { reference: 60 }, invalidate: vi.fn() }));
let perms: string[] = ['tickets.escalate'];
vi.mock('../src/modules/org-roles/orgRoles.service', () => ({ orgPermissionsFor: vi.fn(async () => perms) }));
vi.mock('../src/lib/audit', () => ({ audit: vi.fn(async () => undefined) }));
vi.mock('../src/config/database', () => ({ prisma: { user: { findFirst: vi.fn(async () => ({ id: 'org-admin-1' })), findUnique: vi.fn(async () => ({ name: 'Me', email: 'me@x' })) } } }));
vi.mock('../src/config/ticketDatabase', () => ({ getTicketDbScope: () => 'default' }));
vi.mock('../src/modules/external-api/external-webhooks', () => ({ emitOrgTicketEvent: vi.fn(async () => undefined) }));

const ctrl = await import('../src/modules/ticketing/ticketing.controller');

type Role = 'USER' | 'ORG_ADMIN' | 'ADMINISTRATOR';
async function call(fn: (req: never, res: never, next: never) => Promise<void>, role: Role, body: unknown) {
  let status = 200; let err: { status?: number; code?: string } | undefined;
  const req = { body, params: { id: 't1' }, user: { userId: 'me', role, customerId: 'org-a', permissions: new Set<string>() }, ip: '1.1.1.1', headers: {}, get: () => undefined };
  const res = { status(s: number) { status = s; return this; }, json() { return this; } };
  await fn(req as never, res as never, ((e: typeof err) => { err = e; }) as never);
  return err ? { status: err.status ?? 500, code: err.code } : { status };
}
const ticket = { title: 'T', description: 'd', projectId: '11111111-1111-1111-1111-111111111111' };

beforeEach(() => { created.length = 0; updated.length = 0; mentioned.length = 0; perms = ['tickets.escalate']; platformMentionList.mockClear(); core = { reporterId: ME, assigneeId: COLLEAGUE }; });

describe('org ticket assignment', () => {
  it('assigns a member ticket to the org admin at creation', async () => {
    expect((await call(ctrl.createTicket, 'USER', ticket)).status).toBe(201);
    expect(created[0]!.assigneeId).toBe('tk-org-admin-1');
  });

  it('lets anyone on the org side take their own ticket', async () => {
    for (const role of ['USER', 'ORG_ADMIN'] as const) {
      expect((await call(ctrl.createTicket, role, { ...ticket, assigneeId: ME })).status).toBe(201);
    }
    expect(created.map((c) => c.assigneeId)).toEqual([ME, ME]);
  });

  it('refuses an assignee outside the caller’s org pool', async () => {
    for (const role of ['USER', 'ORG_ADMIN'] as const) {
      const r = await call(ctrl.createTicket, role, { ...ticket, assigneeId: PLATFORM_ADMIN });
      expect(r).toEqual({ status: 403, code: 'ASSIGNEE_NOT_ALLOWED' });
    }
    expect(created).toHaveLength(0);
  });

  it('requires an org admin to pick an assignee, and accepts one from the pool', async () => {
    expect(await call(ctrl.createTicket, 'ORG_ADMIN', ticket)).toEqual({ status: 400, code: 'ASSIGNEE_REQUIRED' });
    expect((await call(ctrl.createTicket, 'ORG_ADMIN', { ...ticket, assigneeId: COLLEAGUE })).status).toBe(201);
  });

  it('keeps an escalated ticket’s org copy with the org admin who raised it', async () => {
    const escalation = await import('../src/modules/ticketing/services/escalation');
    vi.spyOn(escalation, 'escalateTicket').mockResolvedValue({ escalated: true, ticketNumber: 'TKT-1' });
    expect((await call(ctrl.createTicket, 'ORG_ADMIN', { ...ticket, escalateToAdministrators: true })).status).toBe(201);
    expect(created[0]!.assigneeId).toBe(ME);
    expect((await call(ctrl.createTicket, 'USER', { ...ticket, escalateToAdministrators: true })).code).toBe('FORBIDDEN');
  });

  it('hides and refuses "Banihal Support" once the platform turns escalation off for the org', async () => {
    perms = [];
    let body: { assignees: Array<{ id: string }> } | undefined;
    const req = { user: { userId: 'me', role: 'ORG_ADMIN', customerId: 'org-a' } };
    await ctrl.listAssignees(req as never, { json: (b: typeof body) => { body = b; } } as never, (() => undefined) as never);
    expect(body!.assignees.map((a) => a.id)).toEqual([COLLEAGUE, ME]); // no Banihal Support; the caller is always listed
    expect((await call(ctrl.createTicket, 'ORG_ADMIN', { ...ticket, escalateToAdministrators: true })).code).toBe('FORBIDDEN');
    expect(created).toHaveLength(0);
  });

  it('never lets the org side clear or re-route the assignee', async () => {
    expect(await call(ctrl.updateTicket, 'ORG_ADMIN', { assigneeId: null })).toEqual({ status: 400, code: 'ASSIGNEE_REQUIRED' });
    expect(await call(ctrl.updateTicket, 'ORG_ADMIN', { assigneeId: PLATFORM_ADMIN })).toEqual({ status: 403, code: 'ASSIGNEE_NOT_ALLOWED' });
    expect(updated).toHaveLength(0);
    expect((await call(ctrl.updateTicket, 'ORG_ADMIN', { status: 'in_progress' })).status).toBe(200);
  });

  it('lets a member edit only a ticket assigned to them, not one they handed to someone else', async () => {
    expect(await call(ctrl.updateTicket, 'USER', { status: 'in_progress' })).toEqual({ status: 403, code: 'TICKET_EDIT_FORBIDDEN' });
    core = { reporterId: COLLEAGUE, assigneeId: ME };
    expect((await call(ctrl.updateTicket, 'USER', { status: 'in_progress' })).status).toBe(200);
    core = { reporterId: ME, assigneeId: null }; // old unassigned ticket stays with its reporter
    expect((await call(ctrl.updateTicket, 'USER', { status: 'in_progress' })).status).toBe(200);
    expect(updated).toHaveLength(2);
  });

  it('org users can only @mention people in their own organization', async () => {
    let body: { candidates: Array<{ id: string }> } | undefined;
    const req = { user: { userId: 'me', role: 'USER', customerId: 'org-a' } };
    await ctrl.listMentionCandidates(req as never, { json: (b: typeof body) => { body = b; } } as never, (() => undefined) as never);
    expect(body!.candidates.map((c) => c.id)).toEqual([COLLEAGUE]);
    expect(platformMentionList).not.toHaveBeenCalled();

    expect((await call(ctrl.addComment, 'USER', { content: 'hi', mentions: [COLLEAGUE, PLATFORM_ADMIN] })).status).toBe(201);
    expect(mentioned).toEqual([COLLEAGUE]); // the other org's id is dropped, not notified
  });
});

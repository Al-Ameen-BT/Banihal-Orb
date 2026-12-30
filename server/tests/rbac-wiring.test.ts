import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import express from 'express';
import request from 'supertest';

// End-to-end wiring of both RBAC layers, through the REAL routers and middleware:
//   platform staff  → PlatformRole permission keys (requirePermission)
//   each org        → OrgRole feature permissions (requireOrgFeature), managed by
//                     platform staff only, always for the org named in the URL.

// Every saas-admin handler answers with its own name (names read from the router file).
vi.mock('../src/modules/saas-admin/saas-admin.controller', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/modules/saas-admin/saas-admin.routes.ts', import.meta.url), 'utf8');
  const names = [...new Set([...src.matchAll(/saasAdminController\.(\w+)/g)].map((m) => m[1]!))];
  return Object.fromEntries(names.map((n) => [n, (_req: unknown, res: { json: (b: unknown) => void }) => res.json({ ok: n })]));
});

const svc = {
  listRoles: vi.fn(async () => []),
  assertOrgExists: vi.fn(async () => undefined),
  createRole: vi.fn(async () => ({})),
  updateRole: vi.fn(async () => ({})),
  deleteRole: vi.fn(async () => ({})),
  assignRole: vi.fn(async () => ({})),
  delegationEnabled: vi.fn(async () => false),
};
const grants: Record<string, string[]> = {};
vi.mock('../src/modules/org-roles/orgRoles.service', () => ({
  ...svc,
  orgPermissionsFor: async (userId: string) => grants[userId] ?? [],
}));

const { default: saasAdminRoutes } = await import('../src/modules/saas-admin/saas-admin.routes');
const { default: usersRoutes } = await import('../src/modules/users/users.routes');
const { requireRole } = await import('../src/middleware/rbac.middleware');
const { requireOrgFeature } = await import('../src/middleware/feature.middleware');

type Caller = { userId: string; role: 'USER' | 'ORG_ADMIN' | 'ADMINISTRATOR'; customerId: string; permissions: Set<string> };
const staff = (...perms: string[]): Caller => ({ userId: 'staff', role: 'ADMINISTRATOR', customerId: 'provider', permissions: new Set(perms) });
const orgAdmin: Caller = { userId: 'oa', role: 'ORG_ADMIN', customerId: 'org-a', permissions: new Set() };

function withCaller(caller: Caller, mount: (app: express.Express) => void) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { user: Caller }).user = caller; next(); });
  mount(app);
  app.use((err: { status?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status ?? 500).json({ code: err.code });
  });
  return app;
}
// Exactly as app.ts mounts it.
const platformApp = (caller: Caller) =>
  withCaller(caller, (app) => app.use('/api/saas-admin', requireRole('ADMINISTRATOR'), saasAdminRoutes));

beforeEach(() => Object.values(svc).forEach((f) => f.mockClear()));

describe('org roles are managed by platform staff only', () => {
  it('refuses an org admin at the platform mount', async () => {
    expect((await request(platformApp(orgAdmin)).get('/api/saas-admin/orgs/org-a/roles')).status).toBe(403);
    expect((await request(platformApp(orgAdmin)).patch('/api/saas-admin/orgs/org-a/roles/users/u1').send({ orgRoleId: null })).status).toBe(403);
    expect(svc.listRoles).not.toHaveBeenCalled();
    expect(svc.assignRole).not.toHaveBeenCalled();
  });

  it('refuses platform staff without orgs.manage', async () => {
    const res = await request(platformApp(staff('tickets.view'))).get('/api/saas-admin/orgs/org-a/roles');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PERMISSION_DENIED');
  });

  it('acts on the org in the URL, never the caller org', async () => {
    const app = platformApp(staff('orgs.manage'));
    await request(app).get('/api/saas-admin/orgs/org-a/roles').expect(200);
    expect(svc.listRoles).toHaveBeenCalledWith('org-a');

    await request(app).patch('/api/saas-admin/orgs/org-b/roles/r1').send({ permissions: ['chat'] }).expect(200);
    expect(svc.updateRole).toHaveBeenCalledWith('org-b', 'r1', 'staff', { permissions: ['chat'] });

    await request(app).delete('/api/saas-admin/orgs/org-b/roles/r2').expect(200);
    expect(svc.deleteRole).toHaveBeenCalledWith('org-b', 'r2', 'staff');

    await request(app).patch('/api/saas-admin/orgs/org-a/roles/users/u9').send({ orgRoleId: 'r1' }).expect(200);
    expect(svc.assignRole).toHaveBeenCalledWith('org-a', 'u9', 'r1', 'staff');

    await request(app).post('/api/saas-admin/orgs/org-a/roles').send({ name: 'Helpdesk', permissions: ['tickets.create'] }).expect(201);
    expect(svc.assertOrgExists).toHaveBeenCalledWith('org-a');
  });

  it('rejects unknown permission keys before touching the service', async () => {
    const res = await request(platformApp(staff('orgs.manage'))).post('/api/saas-admin/orgs/org-a/roles').send({ name: 'Ops', permissions: ['orgs.delete'] });
    expect(res.status).not.toBe(201);
    expect(svc.createRole).not.toHaveBeenCalled();
  });
});

describe('org admins assign platform-defined roles only when the platform allows it', () => {
  // withTenant only sets the tenant store; the role and the org come from req.user.
  const usersApp = (caller: Caller) => withCaller(caller, (app) => app.use('/api/users', usersRoutes));
  const member: Caller = { ...orgAdmin, userId: 'm1', role: 'USER' };

  it('refuses the assignment while the switch is off', async () => {
    const res = await request(usersApp(orgAdmin)).patch('/api/users/u1/org-role').send({ orgRoleId: 'r1' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_ASSIGNMENT_DISABLED');
    expect((await request(usersApp(orgAdmin)).get('/api/users/org-roles')).body).toEqual({ enabled: false, roles: [] });
    expect(svc.assignRole).not.toHaveBeenCalled();
  });

  it('assigns within the caller’s own org once switched on', async () => {
    svc.delegationEnabled.mockResolvedValue(true);
    try {
      await request(usersApp(orgAdmin)).patch('/api/users/u1/org-role').send({ orgRoleId: 'r1' }).expect(200);
      expect(svc.delegationEnabled).toHaveBeenCalledWith('org-a');
      expect(svc.assignRole).toHaveBeenCalledWith('org-a', 'u1', 'r1', 'oa');
      await request(usersApp(orgAdmin)).get('/api/users/org-roles').expect(200);
      expect(svc.listRoles).toHaveBeenCalledWith('org-a');
    } finally { svc.delegationEnabled.mockResolvedValue(false); }
  });

  it('refuses members and platform staff on the org-admin path', async () => {
    for (const caller of [member, staff('orgs.manage')]) {
      expect((await request(usersApp(caller)).patch('/api/users/u1/org-role').send({ orgRoleId: null })).status).toBe(403);
    }
    expect(svc.assignRole).not.toHaveBeenCalled();
  });

  it('gives org admins no way to create, edit or delete a role', async () => {
    const app = usersApp(orgAdmin);
    for (const res of await Promise.all([
      request(app).post('/api/users/org-roles').send({ name: 'x', permissions: [] }),
      request(app).patch('/api/users/org-roles/r1').send({ permissions: ['chat'] }),
      request(app).delete('/api/users/org-roles/r1'),
    ])) expect(res.status).toBe(404);
    expect(svc.createRole).not.toHaveBeenCalled();
    expect(svc.updateRole).not.toHaveBeenCalled();
    expect(svc.deleteRole).not.toHaveBeenCalled();
  });
});

describe('platform staff permissions still gate the rest of the platform', () => {
  it('needs roles.manage for the platform roles matrix', async () => {
    expect((await request(platformApp(staff('orgs.manage'))).get('/api/saas-admin/roles')).status).toBe(403);
    expect((await request(platformApp(staff('roles.manage'))).get('/api/saas-admin/roles')).body).toEqual({ ok: 'listPlatformRoles' });
  });
});

describe('requireOrgFeature enforces each member’s org role', () => {
  const gated = (caller: Caller) => withCaller(caller, (app) => app.get('/x', requireOrgFeature('chat'), (_q, r) => { r.json({ ok: true }); }));

  it('lets a member through only when their role grants the feature', async () => {
    grants['m-yes'] = ['chat'];
    grants['m-no'] = ['services'];
    expect((await request(gated({ ...orgAdmin, userId: 'm-yes', role: 'USER' })).get('/x')).status).toBe(200);
    const denied = await request(gated({ ...orgAdmin, userId: 'm-no', role: 'USER' })).get('/x');
    expect(denied.status).toBe(403);
    // FEATURE_DISABLED, not FORBIDDEN: the client explains it in place instead of bouncing to /403.
    expect(denied.body.code).toBe('FEATURE_DISABLED');
  });

  it('lets platform staff through without an org lookup', async () => {
    expect((await request(gated(staff())).get('/x')).status).toBe(200);
  });
});

describe('every org feature surface carries its gate', () => {
  const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  it.each([
    ['app.ts', /app\.use\('\/api\/saas-admin', requireRole\('ADMINISTRATOR'\), saasAdminRoutes\)/],
    ['app.ts', /app\.use\('\/api\/chat', withTenant, requireOrgFeature\('chat'\)/],
    ['app.ts', /app\.use\('\/api\/ad-secrets', withTenant, requireOrgFeature\('credentials'\)/],
    ['app.ts', /app\.use\('\/api\/squid', withTenant, requireOrgFeature\('squid'\)/],
    ['modules/agent/agent.routes.ts', /router\.post\('\/chat', requireOrgFeature\('chat'\)/],
    ['modules/organizations/organizations.routes.ts', /router\.get\('\/me\/services', requireOrgFeature\('services'\)/],
    ['modules/requests/requests.routes.ts', /router\.post\('\/', requireOrgFeature\('services'\)/],
    ['modules/ticketing/ticketing.routes.ts', /router\.post\('\/tickets', requireOrgFeature\('tickets\.create'\)/],
    ['modules/ticketing/ticketing.routes.ts', /router\.post\('\/tickets\/:id\/escalate', requireRole\('USER', 'ORG_ADMIN'\), requireOrgFeature\('tickets\.escalate'\)/],
  ])('%s: %s', (file, pattern) => {
    expect(src(file)).toMatch(pattern);
  });
  it('no longer exposes org-role management outside the platform mount', () => {
    expect(src('app.ts')).not.toMatch(/org-roles/);
  });
});

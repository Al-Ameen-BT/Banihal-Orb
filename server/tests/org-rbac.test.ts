import { describe, it, expect, beforeEach, vi } from 'vitest';

const userFindFirst = vi.fn();
const roleFindFirst = vi.fn();
const roleDelete = vi.fn();
const userUpdate = vi.fn(async ({ data }) => ({ id: 'u2', orgRoleId: data.orgRoleId }));
vi.mock('../src/config/database', () => ({
  customerContext: { exit: (fn: () => unknown) => fn() },
  prisma: {
    user: { findFirst: (...a: unknown[]) => userFindFirst(...a), update: (...a: unknown[]) => userUpdate(...a) },
    orgRole: { findFirst: (...a: unknown[]) => roleFindFirst(...a), update: vi.fn(), delete: (...a: unknown[]) => roleDelete(...a) },
    $transaction: vi.fn(),
  },
}));
vi.mock('../src/lib/audit', () => ({ audit: vi.fn() }));

const { resolveOrgPermissions, assignRole, updateRole, deleteRole } = await import('../src/modules/org-roles/orgRoles.service');
const { CreateOrgRoleSchema } = await import('../src/modules/org-roles/orgRoles.schema');

const none = { rolePermissions: null, defaultPermissions: null, disabledFeatures: [] as string[] };

describe('resolveOrgPermissions', () => {
  it('a USER with no role and no org default gets the built-in default: everything but raising tickets', () => {
    expect(resolveOrgPermissions({ role: 'USER', ...none }).sort()).toEqual(['chat', 'credentials', 'services', 'squid']);
  });
  it("the org's default role applies to members without a role", () => {
    expect(resolveOrgPermissions({ role: 'USER', ...none, defaultPermissions: ['chat'] })).toEqual(['chat']);
  });
  it("a member's own role wins over the default, and can grant tickets.create", () => {
    expect(resolveOrgPermissions({ role: 'USER', ...none, rolePermissions: ['tickets.create'], defaultPermissions: ['chat'] }))
      .toEqual(['tickets.create']);
  });
  it('an empty role grants nothing (not the default)', () => {
    expect(resolveOrgPermissions({ role: 'USER', ...none, rolePermissions: [], defaultPermissions: ['chat'] })).toEqual([]);
  });
  it('ORG_ADMIN holds everything the org has switched on', () => {
    expect(resolveOrgPermissions({ role: 'ORG_ADMIN', ...none, disabledFeatures: ['squid'] })).not.toContain('squid');
    expect(resolveOrgPermissions({ role: 'ORG_ADMIN', ...none })).toContain('tickets.create');
  });
  it('an org-wide switch-off beats any role grant', () => {
    expect(resolveOrgPermissions({ role: 'USER', ...none, rolePermissions: ['chat', 'services'], disabledFeatures: ['chat'] }))
      .toEqual(['services']);
  });
  it('escalation: org admins by default, members only through a role, nobody once the org switch is off', () => {
    expect(resolveOrgPermissions({ role: 'ORG_ADMIN', ...none })).toContain('tickets.escalate');
    expect(resolveOrgPermissions({ role: 'USER', ...none })).not.toContain('tickets.escalate');
    expect(resolveOrgPermissions({ role: 'USER', ...none, rolePermissions: ['tickets.escalate'] })).toEqual(['tickets.escalate']);
    expect(resolveOrgPermissions({ role: 'ORG_ADMIN', ...none, disabledFeatures: ['tickets.escalate'] })).not.toContain('tickets.escalate');
  });
  it('drops keys the code no longer knows', () => {
    expect(resolveOrgPermissions({ role: 'USER', ...none, rolePermissions: ['chat', 'retired.key'] })).toEqual(['chat']);
  });
});

describe('assignRole', () => {
  beforeEach(() => { userFindFirst.mockReset(); roleFindFirst.mockReset(); userUpdate.mockClear(); });

  it('refuses a user outside the caller org (lookup is keyed on customerId)', async () => {
    userFindFirst.mockResolvedValue(null);
    await expect(assignRole('org-a', 'u-from-org-b', 'r1', 'admin')).rejects.toMatchObject({ status: 404 });
    expect(userFindFirst.mock.calls[0]![0].where).toEqual({ id: 'u-from-org-b', customerId: 'org-a' });
    expect(userUpdate).not.toHaveBeenCalled();
  });
  it("refuses another org's role", async () => {
    userFindFirst.mockResolvedValue({ role: 'USER', email: 'x', orgRoleId: null });
    roleFindFirst.mockResolvedValue(null);
    await expect(assignRole('org-a', 'u2', 'role-of-org-b', 'admin')).rejects.toMatchObject({ status: 404 });
    expect(roleFindFirst.mock.calls[0]![0].where).toEqual({ id: 'role-of-org-b', customerId: 'org-a' });
  });
  it('refuses to put an admin on a member role', async () => {
    userFindFirst.mockResolvedValue({ role: 'ORG_ADMIN', email: 'x', orgRoleId: null });
    await expect(assignRole('org-a', 'u2', 'r1', 'admin')).rejects.toMatchObject({ code: 'NOT_A_MEMBER' });
  });
  it('assigns, and null returns the member to the default', async () => {
    userFindFirst.mockResolvedValue({ role: 'USER', email: 'x', orgRoleId: 'r1' });
    roleFindFirst.mockResolvedValue({ id: 'r2' });
    expect(await assignRole('org-a', 'u2', 'r2', 'admin')).toEqual({ id: 'u2', orgRoleId: 'r2' });
    expect(await assignRole('org-a', 'u2', null, 'admin')).toEqual({ id: 'u2', orgRoleId: null });
  });
});

describe('CreateOrgRoleSchema', () => {
  it('rejects unknown permission keys', () => {
    expect(CreateOrgRoleSchema.safeParse({ name: 'Ops', permissions: ['tickets.manage'] }).success).toBe(false);
  });
  it('de-duplicates keys and trims the name', () => {
    expect(CreateOrgRoleSchema.parse({ name: '  Helpdesk ', permissions: ['chat', 'chat'] })).toMatchObject({ name: 'Helpdesk', permissions: ['chat'] });
  });
});

describe('a role is only reachable through its own org', () => {
  beforeEach(() => { roleFindFirst.mockReset().mockResolvedValue(null); roleDelete.mockReset(); });

  it("refuses to edit another org's role", async () => {
    await expect(updateRole('org-a', 'role-of-org-b', 'staff', { permissions: ['chat'] })).rejects.toMatchObject({ status: 404 });
    expect(roleFindFirst.mock.calls[0]![0].where).toEqual({ id: 'role-of-org-b', customerId: 'org-a' });
  });
  it("refuses to delete another org's role", async () => {
    await expect(deleteRole('org-a', 'role-of-org-b', 'staff')).rejects.toMatchObject({ status: 404 });
    expect(roleDelete).not.toHaveBeenCalled();
  });
});

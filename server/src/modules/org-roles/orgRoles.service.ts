import type { Role } from '@prisma/client';
import { prisma, customerContext } from '../../config/database';
import { audit } from '../../lib/audit';
import {
  ALL_ORG_PERMISSION_KEYS, BUILTIN_DEFAULT_PERMISSIONS, isOrgPermissionKey, type OrgPermissionKey,
} from '../../config/orgPermissions';
import type { CreateOrgRoleInput, UpdateOrgRoleInput } from './orgRoles.schema';

// ─── Resolution ──────────────────────────────────────────────────────────────
// Read fresh on every gated request (one indexed query, the same cost as the org
// feature lookup it replaces), so a role edit or reassignment applies on the user's
// next request: no cache to bust and no session to end.

/** Pure decision, kept separate so every branch is unit-testable. */
export function resolveOrgPermissions(s: {
  role: Role;
  rolePermissions: string[] | null;
  defaultPermissions: string[] | null;
  disabledFeatures: string[];
}): OrgPermissionKey[] {
  // Platform staff bypass org gates entirely (their access is config/permissions.ts).
  if (s.role === 'ADMINISTRATOR') return [...ALL_ORG_PERMISSION_KEYS];
  const granted = s.role === 'ORG_ADMIN'
    ? ALL_ORG_PERMISSION_KEYS
    : (s.rolePermissions ?? s.defaultPermissions ?? BUILTIN_DEFAULT_PERMISSIONS).filter(isOrgPermissionKey);
  // A feature the platform switched off for the org is off for every role in it.
  return granted.filter((k) => !s.disabledFeatures.includes(k));
}

export async function orgPermissionsFor(userId: string): Promise<OrgPermissionKey[]> {
  const u = await customerContext.exit(() => prisma.user.findUnique({
    where: { id: userId },
    select: {
      role: true,
      orgRole: { select: { permissions: true } },
      customer: { select: { disabledFeatures: true, orgRoles: { where: { isDefault: true }, select: { permissions: true }, take: 1 } } },
    },
  }));
  if (!u) return [];
  return resolveOrgPermissions({
    role: u.role,
    rolePermissions: u.orgRole?.permissions ?? null,
    defaultPermissions: u.customer.orgRoles[0]?.permissions ?? null,
    disabledFeatures: u.customer.disabledFeatures,
  });
}

// ─── Management (platform staff with orgs.manage, for the org in the URL) ────
const roleSelect = {
  id: true, name: true, description: true, permissions: true, isDefault: true, updatedAt: true,
  _count: { select: { users: true } },
} as const;

const notFound = () => Object.assign(new Error('Role not found'), { status: 404, code: 'NOT_FOUND' });
const nameTaken = () => Object.assign(new Error('A role with that name already exists'), { status: 409, code: 'ROLE_NAME_TAKEN' });
const isUniqueViolation = (err: unknown) => (err as { code?: string })?.code === 'P2002';

export async function assertOrgExists(customerId: string): Promise<void> {
  if (!(await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } }))) {
    throw Object.assign(new Error('Organization not found'), { status: 404, code: 'NOT_FOUND' });
  }
}

export async function listRoles(customerId: string) {
  return prisma.orgRole.findMany({ where: { customerId }, select: roleSelect, orderBy: { name: 'asc' } });
}

export async function createRole(customerId: string, actorId: string, input: CreateOrgRoleInput) {
  try {
    const role = await prisma.$transaction(async (tx) => {
      // One default per org: clear the old one in the same transaction (a partial unique index backs this).
      if (input.isDefault) await tx.orgRole.updateMany({ where: { customerId, isDefault: true }, data: { isDefault: false } });
      return tx.orgRole.create({
        data: { customerId, name: input.name, description: input.description ?? null, permissions: input.permissions, isDefault: !!input.isDefault },
        select: roleSelect,
      });
    });
    await audit({ action: 'ORG_ROLE_CREATED', performedById: actorId, targetId: role.id, customerId, metadata: { name: role.name, permissions: role.permissions, isDefault: role.isDefault } });
    return role;
  } catch (err) {
    if (isUniqueViolation(err)) throw nameTaken();
    throw err;
  }
}

export async function updateRole(customerId: string, id: string, actorId: string, input: UpdateOrgRoleInput) {
  const before = await prisma.orgRole.findFirst({ where: { id, customerId }, select: { name: true, permissions: true, isDefault: true } });
  if (!before) throw notFound();
  try {
    const role = await prisma.$transaction(async (tx) => {
      if (input.isDefault) await tx.orgRole.updateMany({ where: { customerId, isDefault: true, NOT: { id } }, data: { isDefault: false } });
      return tx.orgRole.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description ?? null } : {}),
          ...(input.permissions !== undefined ? { permissions: input.permissions } : {}),
          ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        },
        select: roleSelect,
      });
    });
    await audit({ action: 'ORG_ROLE_UPDATED', performedById: actorId, targetId: id, customerId, metadata: { before, after: { name: role.name, permissions: role.permissions, isDefault: role.isDefault } } });
    return role;
  } catch (err) {
    if (isUniqueViolation(err)) throw nameTaken();
    throw err;
  }
}

/** Members of a deleted role fall back to the org default (FK ON DELETE SET NULL). */
export async function deleteRole(customerId: string, id: string, actorId: string) {
  const role = await prisma.orgRole.findFirst({ where: { id, customerId }, select: { name: true, _count: { select: { users: true } } } });
  if (!role) throw notFound();
  await prisma.orgRole.delete({ where: { id } });
  await audit({ action: 'ORG_ROLE_DELETED', performedById: actorId, targetId: id, customerId, metadata: { name: role.name, members: role._count.users } });
  return { deleted: true, membersMovedToDefault: role._count.users };
}

/** Platform switch (Customer.orgAdminsAssignRoles): may this org's admins assign its roles? */
export async function delegationEnabled(customerId: string): Promise<boolean> {
  const org = await prisma.customer.findUnique({ where: { id: customerId }, select: { orgAdminsAssignRoles: true } });
  return org?.orgAdminsAssignRoles === true;
}

export async function assignRole(customerId: string, userId: string, orgRoleId: string | null, actorId: string) {
  const target = await prisma.user.findFirst({ where: { id: userId, customerId }, select: { role: true, email: true, orgRoleId: true } });
  if (!target) throw Object.assign(new Error('User not found'), { status: 404, code: 'NOT_FOUND' });
  // Only plain members are governed by org roles; admins hold everything already.
  if (target.role !== 'USER') {
    throw Object.assign(new Error('Organization roles apply to members only — org admins already have every permission.'), { status: 400, code: 'NOT_A_MEMBER' });
  }
  if (orgRoleId && !(await prisma.orgRole.findFirst({ where: { id: orgRoleId, customerId }, select: { id: true } }))) throw notFound();

  const updated = await prisma.user.update({ where: { id: userId }, data: { orgRoleId }, select: { id: true, orgRoleId: true } });
  if (target.orgRoleId !== orgRoleId) {
    await audit({ action: 'ORG_ROLE_ASSIGNED', performedById: actorId, targetId: userId, customerId, metadata: { targetEmail: target.email, from: target.orgRoleId, to: orgRoleId } });
  }
  return updated;
}

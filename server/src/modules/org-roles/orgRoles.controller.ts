import type { Request, Response, NextFunction } from 'express';
import { ORG_PERMISSIONS, BUILTIN_DEFAULT_PERMISSIONS } from '../../config/orgPermissions';
import * as service from './orgRoles.service';
import { CreateOrgRoleSchema, UpdateOrgRoleSchema, AssignOrgRoleSchema } from './orgRoles.schema';

const handle = (fn: (req: Request) => Promise<unknown>, status = 200) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try { res.status(status).json(await fn(req)); } catch (err) { next(err); }
  };

// The organization being managed comes from the URL (/saas-admin/orgs/:id/roles).
const orgOf = (req: Request) => req.params['id']!;

export const list = handle(async (req) => ({
  permissions: ORG_PERMISSIONS.map(({ key, label }) => ({ key, label })),
  builtinDefault: BUILTIN_DEFAULT_PERMISSIONS,
  roles: await service.listRoles(orgOf(req)),
}));

export const create = handle(async (req) => {
  await service.assertOrgExists(orgOf(req));
  return service.createRole(orgOf(req), req.user.userId, CreateOrgRoleSchema.parse(req.body));
}, 201);

export const update = handle((req) =>
  service.updateRole(orgOf(req), req.params['roleId']!, req.user.userId, UpdateOrgRoleSchema.parse(req.body)));

export const remove = handle((req) =>
  service.deleteRole(orgOf(req), req.params['roleId']!, req.user.userId));

export const assign = handle((req) =>
  service.assignRole(orgOf(req), req.params['userId']!, AssignOrgRoleSchema.parse(req.body).orgRoleId, req.user.userId));

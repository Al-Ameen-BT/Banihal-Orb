import type { Request, Response, NextFunction } from 'express';
import { ORG_PERMISSIONS, BUILTIN_DEFAULT_PERMISSIONS } from '../../config/orgPermissions';
import * as service from './orgRoles.service';
import { CreateOrgRoleSchema, UpdateOrgRoleSchema, AssignOrgRoleSchema } from './orgRoles.schema';

const handle = (fn: (req: Request) => Promise<unknown>, status = 200) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try { res.status(status).json(await fn(req)); } catch (err) { next(err); }
  };

export const list = handle(async (req) => ({
  permissions: ORG_PERMISSIONS.map(({ key, label }) => ({ key, label })),
  builtinDefault: BUILTIN_DEFAULT_PERMISSIONS,
  roles: await service.listRoles(req.user.customerId),
}));

export const create = handle((req) =>
  service.createRole(req.user.customerId, req.user.userId, CreateOrgRoleSchema.parse(req.body)), 201);

export const update = handle((req) =>
  service.updateRole(req.user.customerId, req.params['id']!, req.user.userId, UpdateOrgRoleSchema.parse(req.body)));

export const remove = handle((req) =>
  service.deleteRole(req.user.customerId, req.params['id']!, req.user.userId));

export const assign = handle((req) =>
  service.assignRole(req.user.customerId, req.params['userId']!, AssignOrgRoleSchema.parse(req.body).orgRoleId, req.user.userId));

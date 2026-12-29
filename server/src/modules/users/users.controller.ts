import { Request, Response, NextFunction } from 'express';
import { UpdateMeSchema, InviteUserSchema, ChangeRoleSchema, PaginationSchema, ChangePasswordSchema } from './users.schema';
import * as usersService from './users.service';
import * as orgRolesService from '../org-roles/orgRoles.service';
import { AssignOrgRoleSchema } from '../org-roles/orgRoles.schema';

export async function getMe(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await usersService.getMe(req.user.userId);
    res.json(user);
  } catch (err) { next(err); }
}

export async function updateMe(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = UpdateMeSchema.parse(req.body);
    const user = await usersService.updateMe(req.user.userId, input);
    res.json(user);
  } catch (err) { next(err); }
}

export async function changeMyPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = ChangePasswordSchema.parse(req.body);
    await usersService.changeMyPassword(req.user.userId, input);
    res.json({ message: 'Password updated successfully' });
  } catch (err) { next(err); }
}

export async function listUsers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const pagination = PaginationSchema.parse(req.query);
    const result = await usersService.listUsers(pagination);
    res.json(result);
  } catch (err) { next(err); }
}

export async function inviteUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = InviteUserSchema.parse(req.body);
    const user = await usersService.inviteUser(input, req.user.customerId, req.user.userId);
    res.status(201).json(user);
  } catch (err) { next(err); }
}

export async function changeRole(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = ChangeRoleSchema.parse(req.body);
    const user = await usersService.changeRole(req.params['id']!, input, req.user.userId);
    res.json(user);
  } catch (err) { next(err); }
}

export async function removeUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await usersService.removeUser(req.params['id']!, req.user.userId);
    res.status(200).json({ success: true });
  } catch (err) { next(err); }
}

// Org-admin role assignment. Platform staff define the roles and decide, per org, whether
// its admins may assign them; org admins can never create, edit or delete a role.
export async function listOrgRoles(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const customerId = req.user.customerId;
    const enabled = await orgRolesService.delegationEnabled(customerId);
    // Always listed: the role names are the members' titles (Employee, Branch manager…)
    // shown on the org's Users page. `enabled` only decides whether the admin may change them.
    const roles = (await orgRolesService.listRoles(customerId)).map(({ id, name, description, isDefault }) => ({ id, name, description, isDefault }));
    res.json({ enabled, roles });
  } catch (err) { next(err); }
}

export async function assignOrgRole(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { orgRoleId } = AssignOrgRoleSchema.parse(req.body);
    const customerId = req.user.customerId;
    if (!(await orgRolesService.delegationEnabled(customerId))) {
      throw Object.assign(new Error('Member access is managed by Banihal Technologies for your organization. Contact them to change it.'),
        { status: 403, code: 'ROLE_ASSIGNMENT_DISABLED' });
    }
    res.json(await orgRolesService.assignRole(customerId, req.params['id']!, orgRoleId, req.user.userId));
  } catch (err) { next(err); }
}

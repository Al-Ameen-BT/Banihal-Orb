import { z } from 'zod';
import { ALL_ORG_PERMISSION_KEYS, type OrgPermissionKey } from '../../config/orgPermissions';

const Permissions = z.array(z.enum(ALL_ORG_PERMISSION_KEYS as [OrgPermissionKey, ...OrgPermissionKey[]]))
  .max(ALL_ORG_PERMISSION_KEYS.length)
  .transform((keys) => [...new Set(keys)]);

export const CreateOrgRoleSchema = z.object({
  name: z.string().trim().min(2).max(50),
  description: z.string().trim().max(200).nullish(),
  permissions: Permissions,
  isDefault: z.boolean().optional(),
});

export const UpdateOrgRoleSchema = CreateOrgRoleSchema.partial();

export const AssignOrgRoleSchema = z.object({
  // null → back to the org's default role.
  orgRoleId: z.string().min(1).max(64).nullable(),
});

export type CreateOrgRoleInput = z.infer<typeof CreateOrgRoleSchema>;
export type UpdateOrgRoleInput = z.infer<typeof UpdateOrgRoleSchema>;

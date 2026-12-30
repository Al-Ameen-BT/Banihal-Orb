// ─── Organization permission registry (org RBAC) ─────────────────────────────
// What an organization's own roles (OrgRole) can grant to its USERs. The keys are
// CODE; which keys a role holds is DATA. Platform staff never use these — they
// have config/permissions.ts. ORG_ADMIN holds every key. Roles are defined and
// assigned by platform staff (orgs.manage), never by the organization itself.
//
// The feature keys (and tickets.escalate) match Customer.disabledFeatures, so a platform-level
// switch-off still wins: a feature off for the org is off for every role in it.

export const ORG_PERMISSIONS = [
  { key: 'tickets.create', label: 'Raise tickets',                 builtinDefault: false },
  // Org admins hold it unless the platform switches it off for the org; members only via a role.
  { key: 'tickets.escalate', label: 'Escalate to Banihal Support', builtinDefault: false },
  { key: 'chat',           label: 'AI assistant',                  builtinDefault: true },
  { key: 'services',       label: 'Services',                      builtinDefault: true },
  { key: 'credentials',    label: 'Credential deliveries',         builtinDefault: true },
  { key: 'squid',          label: 'Proxy (Squid) access requests', builtinDefault: true },
] as const;

export type OrgPermissionKey = (typeof ORG_PERMISSIONS)[number]['key'];

export const ALL_ORG_PERMISSION_KEYS: OrgPermissionKey[] = ORG_PERMISSIONS.map((p) => p.key);

/** A USER with no role, in an org with no default role: what USERs could always do, minus raising tickets. */
export const BUILTIN_DEFAULT_PERMISSIONS: OrgPermissionKey[] = ORG_PERMISSIONS.filter((p) => p.builtinDefault).map((p) => p.key);

const KEYS = new Set<string>(ALL_ORG_PERMISSION_KEYS);
export const isOrgPermissionKey = (k: string): k is OrgPermissionKey => KEYS.has(k);

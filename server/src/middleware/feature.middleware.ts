import type { Request, Response, NextFunction } from 'express';
import type { OrgPermissionKey } from '../config/orgPermissions';
import { orgPermissionsFor } from '../modules/org-roles/orgRoles.service';

/** The org-wide switches (Customer.disabledFeatures) — a subset of the org permissions. */
export type OrgFeature = 'squid' | 'credentials' | 'chat' | 'services';

/**
 * Gate an org permission: the caller's org role (org RBAC, managed by platform
 * staff) intersected with the
 * org's feature switches. Platform staff (`ADMINISTRATOR`) bypass it; `ORG_ADMIN`
 * holds every permission the org has switched on; a `USER` holds what their org
 * role (or the org default) grants. Refusals are 403 FEATURE_DISABLED, which the
 * client explains in place instead of bouncing to /403.
 */
export function requireOrgFeature(feature: OrgPermissionKey) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user || req.user.role === 'ADMINISTRATOR') {
        next();
        return;
      }
      if (!(await orgPermissionsFor(req.user.userId)).includes(feature)) {
        next(Object.assign(
          new Error(`"${feature}" isn't available to your account. Contact Banihal Technologies to change your access.`),
          { status: 403, code: 'FEATURE_DISABLED', feature },
        ));
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

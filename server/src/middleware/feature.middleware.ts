import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/database';

export type OrgFeature = 'squid' | 'credentials' | 'chat' | 'services';

/**
 * Gate an organization-level optional feature.
 * Platform staff (`ADMINISTRATOR`) bypass org feature toggles; customer accounts
 * (`USER`, `ORG_ADMIN`) are rejected with 403 if their org has the feature disabled.
 */
export function requireOrgFeature(feature: OrgFeature) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (req.user?.role === 'ADMINISTRATOR') {
        next();
        return;
      }
      const customerId = req.user?.customerId;
      if (!customerId) {
        next();
        return;
      }
      const org = await prisma.customer.findUnique({
        where: { id: customerId },
        select: { disabledFeatures: true },
      });
      if (org?.disabledFeatures.includes(feature)) {
        next(Object.assign(
          new Error(`The "${feature}" feature is disabled for your organization.`),
          { status: 403, code: 'FEATURE_DISABLED' },
        ));
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

import { Router } from 'express';
import * as requestsController from './requests.controller';
import { requireRole, requirePermissionIfPlatform } from '../../middleware/rbac.middleware';
import { requireOrgFeature } from '../../middleware/feature.middleware';

const router = Router();

// All routes are tenant-scoped (mounted under withTenant) and operate on the
// authenticated user's own tickets (createdById = req.user.userId).
// Raising a service request is part of Services: the org switch and the member's org role both apply.
router.post('/', requireOrgFeature('services'), requestsController.createRequest);
router.get('/', requestsController.listMyRequests);

// Org-admin view of every ticket in the organization (declared before /:id so it
// isn't captured as an id param).
router.get('/org', requireRole('ORG_ADMIN', 'ADMINISTRATOR'), requirePermissionIfPlatform('customer_services.manage'), requestsController.listOrgRequests);

router.get('/:id', requestsController.getMyRequest);
router.patch('/:id/close', requestsController.closeMyRequest);

export default router;

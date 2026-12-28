import { Router } from 'express';
import * as c from './orgRoles.controller';

// Org RBAC management is a PLATFORM function: mounted under
// /api/saas-admin/orgs/:id/roles (ADMINISTRATOR + orgs.manage, see saas-admin.routes).
// Organization admins cannot define roles or move members between them.
// No tenant context on this mount, so every query is keyed on the :id org explicitly.
const router = Router({ mergeParams: true });

router.get('/', c.list);
router.post('/', c.create);
router.patch('/users/:userId', c.assign);
router.patch('/:roleId', c.update);
router.delete('/:roleId', c.remove);

export default router;

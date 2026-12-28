import { Router } from 'express';
import { requireRole } from '../../middleware/rbac.middleware';
import * as c from './orgRoles.controller';

// Org RBAC management: an organization's own admins, for their own org only
// (every query is keyed on req.user.customerId, and the tenant extension scopes it too).
const router = Router();
router.use(requireRole('ORG_ADMIN'));

router.get('/', c.list);
router.post('/', c.create);
router.patch('/users/:userId', c.assign);
router.patch('/:id', c.update);
router.delete('/:id', c.remove);

export default router;

import { Router } from 'express';
import * as c from './bots.controller';
import { requirePermissionIfPlatform } from '../../middleware/rbac.middleware';

// Mounted at /api/bots WITH the tenant middleware — reads auto-scope to the
// caller's organization. Organizations can no longer assign tickets to a Slack bot.
const router = Router();

router.get('/', requirePermissionIfPlatform('bots.view'), c.list);

export default router;

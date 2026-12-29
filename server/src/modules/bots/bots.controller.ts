import { Request, Response, NextFunction } from 'express';
import * as service from './bots.service';

export async function list(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ bots: await service.listOrgBots() }); } catch (err) { next(err); }
}

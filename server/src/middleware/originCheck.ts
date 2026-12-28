import type { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// CSRF defence in depth (ZAP "Absence of Anti-CSRF Tokens"). Session cookies are
// SameSite=Lax and the API parses JSON only, so a cross-site form can't already
// act as the user; this closes the rest by refusing any state-changing request a
// browser marks as coming from another origin.
// Requests with no Origin pass: machine clients (external API, bot workers, squid
// agent, AD ingest) send none and authenticate with headers, not cookies.
export function originCheck(req: Request, res: Response, next: NextFunction): void {
  const origin = req.get('origin');
  if (!UNSAFE.has(req.method) || !origin) return next();

  const allowed = env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
  let sameHost = false;
  try { sameHost = new URL(origin).host === req.get('host'); } catch { /* "null" or junk: not same host */ }

  // Same host covers a deployment whose ALLOWED_ORIGINS was never set to its public URL.
  if (sameHost || allowed.includes('*') || allowed.includes(origin)) return next();

  console.warn(JSON.stringify({ level: 'warn', type: 'security', event: 'CSRF_ORIGIN_REJECTED', at: new Date().toISOString(), origin, method: req.method, path: req.path, ip: req.ip }));
  res.status(403).json({ error: 'Cross-origin request refused', code: 'CSRF_ORIGIN' });
}

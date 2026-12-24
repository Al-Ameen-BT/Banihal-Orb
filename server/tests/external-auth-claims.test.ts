import { describe, it, expect, vi } from 'vitest';
import jwt from 'jsonwebtoken';

// Security audit F-01 (defence in depth): with the signing secret leaked, a forged
// external token must still only reach what the KEY ROW grants — the token's own
// `store` / `orgs` claims are ignored.
const key = { id: 'k1', enabled: true, expiresAt: null, scopes: ['tickets.view'], ticketStore: 'default', customerIds: ['org_a'] };
vi.mock('../src/config/database', () => ({
  prisma: { externalApiKey: { findUnique: vi.fn(async () => key), update: vi.fn(async () => key) } },
}));

import { env } from '../src/config/env';
import { externalAuth } from '../src/modules/external-api/external-auth.middleware';
import { EXT_AUDIENCE } from '../src/modules/external-api/tokens';
import { JWT_ISSUER } from '../src/modules/auth/jwtClaims';

describe('external token claims (audit F-01)', () => {
  it('takes store and orgs from the key, not from a forged token', async () => {
    const forged = jwt.sign(
      { type: 'external', cid: 'ext_ck_1', kid: 'k1', scp: ['tickets.view'], store: 'admin', orgs: ['org_b', 'org_c'] },
      env.JWT_ACCESS_SECRET, { algorithm: 'HS256', issuer: JWT_ISSUER, audience: EXT_AUDIENCE, expiresIn: 60 },
    );
    const req = { headers: { authorization: `Bearer ${forged}` } } as never as { external?: { store: string; orgs: string[] } };
    const next = vi.fn();
    await externalAuth(req as never, { status: () => ({ json: () => undefined }) } as never, next);
    expect(next).toHaveBeenCalled();
    expect(req.external).toMatchObject({ store: 'default', orgs: ['org_a'] });
  });
});

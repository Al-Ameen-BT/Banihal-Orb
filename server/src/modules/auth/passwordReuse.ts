import crypto from 'crypto';
import { env } from '../../config/env';

// ─── Password-reuse detection ────────────────────────────────────────────────
// WHY a separate value instead of comparing passwordHash: bcrypt uses a random salt per
// hash, so two accounts with the SAME password store completely different hashes. Reuse
// is therefore undetectable from passwordHash alone.
//
// Instead we record a keyed fingerprint — HMAC-SHA256(pepper, password) — whenever the
// plaintext legitimately passes through (register / change / reset). Identical passwords
// produce an identical fingerprint, so reuse becomes a plain indexed lookup — used ONLY
// by the platform-admin reuse report (saas-admin.service). It is never used to reject a
// password a user types: telling a stranger "another account already uses this
// password" made /register a platform-wide password oracle (security audit F-03). The value is
// one-way and useless without the pepper, which lives in env (never in the database).
//
// Trade-off worth knowing: it IS deterministic. If both the database and the pepper leak,
// an attacker can group accounts that share a password. That is the unavoidable cost of
// being able to answer "is this password used by more than one user?" at all.

const PEPPER = env.PASSWORD_PEPPER ?? env.JWT_ACCESS_SECRET;

/** One-way, deterministic fingerprint used only for reuse detection. */
export function passwordFingerprint(password: string): string {
  return crypto.createHmac('sha256', PEPPER).update(password, 'utf8').digest('hex');
}

import crypto from 'crypto';
import { redis, redisReady } from '../../lib/redis';

// ─── Per-account sign-in throttle (security audit F-04, hardened) ────────────
// The IP limiter (authRateLimiter) does nothing against a spray spread over many
// IPs, so failures are ALSO counted per account. Wrong passwords and wrong MFA
// codes both count (resending an MFA code resets that challenge's own cap, so on
// its own it could be cycled forever). Two tiers:
//
//   account + IP  MAX_IP_FAILURES → THAT IP is blocked for that account. Stops a
//                 single source guessing, and a stranger can only block themselves.
//   account-wide  MAX_ACCOUNT_FAILURES across all IPs → the account is locked.
//                 Stops a distributed spray. A browser holding a valid
//                 trusted-device cookie (it passed MFA recently) is exempt, so the
//                 real user is not locked out by someone else's attack.
//
// Unknown emails are counted exactly like real ones and can never hold a trusted
// device, so a lock is never a "this account exists" signal. A password reset
// clears both tiers (resetPassword → clearLoginFailures).

export const MAX_IP_FAILURES = 10;
export const MAX_ACCOUNT_FAILURES = 50;
export const WINDOW_SECONDS = 15 * 60;

const norm = (email: string) => email.trim().toLowerCase();
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const accountKey = (email: string) => `b2b:loginfail:acct:${sha(norm(email))}`;
// IP keys sit under the account hash so a password reset can clear them all by prefix.
const ipPrefix = (email: string) => `b2b:loginfail:ip:${sha(norm(email))}:`;
const ipKey = (email: string, ip: string | undefined) => `${ipPrefix(email)}${sha(ip ?? 'unknown')}`;

// shortcut: per-process fallback when Redis is down — counters reset on restart and
// aren't shared between instances; Redis is the real store in production.
const memory = new Map<string, { count: number; expiresAt: number }>();

function memGet(key: string): number {
  const row = memory.get(key);
  if (!row || row.expiresAt <= Date.now()) { memory.delete(key); return 0; }
  return row.count;
}

async function read(key: string): Promise<number> {
  if (redis && redisReady()) {
    try { return Number(await redis.get(key)) || 0; } catch { /* fall through to memory */ }
  }
  return memGet(key);
}

async function bump(key: string): Promise<number> {
  if (redis && redisReady()) {
    try {
      // Fixed window from the first failure: SET…NX EX creates the key WITH its TTL only
      // when absent, and INCR keeps an existing TTL — works on every Redis version
      // (EXPIRE … NX needs Redis 7 and would otherwise leave a lock with no expiry).
      const res = await redis.multi().set(key, '0', 'EX', WINDOW_SECONDS, 'NX').incr(key).exec();
      const [err, count] = res?.[1] ?? [new Error('no reply'), 0];
      if (err) throw err;
      return Number(count);
    } catch { /* fall through to memory */ }
  }
  const count = memGet(key) + 1;
  const prev = memory.get(key);
  memory.set(key, { count, expiresAt: prev && prev.expiresAt > Date.now() ? prev.expiresAt : Date.now() + WINDOW_SECONDS * 1000 });
  if (memory.size > 50_000) for (const [k] of memory) { memGet(k); if (memory.size <= 25_000) break; }
  return count;
}

export type LockState = 'open' | 'ip-locked' | 'account-locked';

/** Pure decision, so both tiers and the trusted-device exemption are testable. */
export function lockDecision(s: { ipFailures: number; accountFailures: number; trustedDevice: boolean }): LockState {
  if (s.ipFailures >= MAX_IP_FAILURES) return 'ip-locked';
  if (s.accountFailures >= MAX_ACCOUNT_FAILURES && !s.trustedDevice) return 'account-locked';
  return 'open';
}

const locked = () => Object.assign(
  new Error('Too many failed sign-in attempts. Please wait 15 minutes and try again, or reset your password.'),
  { status: 429, code: 'ACCOUNT_TEMPORARILY_LOCKED', retryAfter: WINDOW_SECONDS },
);

/** Current state for this account from this IP (no side effects). */
export async function loginLockState(email: string, ip: string | undefined, opts: { trustedDevice?: boolean } = {}): Promise<LockState> {
  const [ipFailures, accountFailures] = await Promise.all([read(ipKey(email, ip)), read(accountKey(email))]);
  return lockDecision({ ipFailures, accountFailures, trustedDevice: opts.trustedDevice ?? false });
}

/** Throw 429 while this account is locked for this caller. One generic message for both tiers. */
export async function assertLoginAllowed(email: string, ip: string | undefined, opts: { trustedDevice?: boolean } = {}): Promise<void> {
  if ((await loginLockState(email, ip, opts)) !== 'open') throw locked();
}

/** Count one failed attempt on both tiers. Returns the totals within the window. */
export async function recordLoginFailure(email: string, ip: string | undefined): Promise<{ ip: number; account: number }> {
  const [ipCount, account] = await Promise.all([bump(ipKey(email, ip)), bump(accountKey(email))]);
  return { ip: ipCount, account };
}

/**
 * Reset after a fully successful sign-in: the account tier plus THIS ip's block
 * (other IPs keep theirs, so an attacker's source stays blocked after the real user
 * signs in). With `allIps` (password reset — the lock message promises a reset
 * unlocks the account) every IP block for the account goes too.
 */
export async function clearLoginFailures(email: string, opts: { ip?: string; allIps?: boolean } = {}): Promise<void> {
  const keys = [accountKey(email), ...(opts.ip !== undefined ? [ipKey(email, opts.ip)] : [])];
  const prefix = ipPrefix(email);
  for (const k of [...memory.keys()]) if (keys.includes(k) || (opts.allIps && k.startsWith(prefix))) memory.delete(k);
  if (!redis || !redisReady()) return;
  try {
    if (opts.allIps) {
      let cursor = '0';
      do {
        const [next, found] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100);
        keys.push(...found);
        cursor = next;
      } while (cursor !== '0');
    }
    await redis.del(...keys);
  } catch { /* best effort: keys expire within WINDOW_SECONDS anyway */ }
}

/** Test hook: forget in-process counters. */
export function resetLoginThrottleForTests(): void { memory.clear(); }

/**
 * Structured security event for a failed or blocked sign-in (security audit F-05).
 * One JSON line on stderr for the log pipeline to alert on. The email is reduced to
 * a stable hash prefix + domain, so repeated attacks correlate without logging PII.
 */
export function logAuthFailure(event: 'LOGIN_FAILED' | 'MFA_FAILED' | 'LOGIN_LOCKED', email: string, extra: Record<string, unknown> = {}): void {
  const e = norm(email);
  console.warn(JSON.stringify({
    level: 'warn', type: 'security', event, at: new Date().toISOString(),
    account: sha(e).slice(0, 16),
    domain: e.split('@')[1] ?? null,
    ...extra,
  }));
}

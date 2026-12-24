import { describe, it, expect, vi, beforeEach } from 'vitest';

// Redis down → the in-process fallback, which is what this suite exercises.
vi.mock('../src/lib/redis', () => ({ redis: null, redisReady: () => false }));

import {
  assertLoginAllowed, recordLoginFailure, clearLoginFailures, resetLoginThrottleForTests,
  loginLockState, lockDecision, MAX_IP_FAILURES, MAX_ACCOUNT_FAILURES,
} from '../src/modules/auth/loginThrottle';

const fail = async (email: string, ip: string, n: number) => { for (let i = 0; i < n; i++) await recordLoginFailure(email, ip); };

describe('lockDecision', () => {
  it('blocks the IP tier regardless of a trusted device', () => {
    expect(lockDecision({ ipFailures: MAX_IP_FAILURES, accountFailures: 0, trustedDevice: true })).toBe('ip-locked');
  });
  it('locks the account tier unless the browser is trusted', () => {
    expect(lockDecision({ ipFailures: 0, accountFailures: MAX_ACCOUNT_FAILURES, trustedDevice: false })).toBe('account-locked');
    expect(lockDecision({ ipFailures: 0, accountFailures: MAX_ACCOUNT_FAILURES, trustedDevice: true })).toBe('open');
  });
});

describe('two-tier sign-in throttle (audit F-04)', () => {
  beforeEach(() => resetLoginThrottleForTests());

  it('blocks one IP after MAX_IP_FAILURES, whatever the email casing, and leaves other IPs open', async () => {
    await fail('Victim@Corp.example', '1.1.1.1', MAX_IP_FAILURES - 1);
    await expect(assertLoginAllowed('victim@corp.example', '1.1.1.1')).resolves.toBeUndefined();
    await recordLoginFailure('victim@corp.example', '1.1.1.1');
    await expect(assertLoginAllowed(' VICTIM@corp.example ', '1.1.1.1')).rejects.toMatchObject({ status: 429, code: 'ACCOUNT_TEMPORARILY_LOCKED' });
    // The real user, elsewhere, is not affected by a single attacker.
    await expect(assertLoginAllowed('victim@corp.example', '2.2.2.2')).resolves.toBeUndefined();
  });

  it('locks the account after MAX_ACCOUNT_FAILURES spread over many IPs, except for a trusted device', async () => {
    for (let i = 0; i < MAX_ACCOUNT_FAILURES; i++) await recordLoginFailure('v@corp.example', `10.0.0.${i}`);
    expect(await loginLockState('v@corp.example', '9.9.9.9')).toBe('account-locked');
    expect(await loginLockState('v@corp.example', '9.9.9.9', { trustedDevice: true })).toBe('open');
  });

  it('keeps accounts independent', async () => {
    await fail('a@corp.example', '1.1.1.1', MAX_IP_FAILURES);
    await expect(assertLoginAllowed('b@corp.example', '1.1.1.1')).resolves.toBeUndefined();
  });

  it('a successful sign-in clears the account tier and its own IP, not an attacker IP', async () => {
    await fail('a@corp.example', '6.6.6.6', MAX_IP_FAILURES);
    await fail('a@corp.example', '1.1.1.1', 3);
    await clearLoginFailures('a@corp.example', { ip: '1.1.1.1' });
    expect(await loginLockState('a@corp.example', '1.1.1.1')).toBe('open');
    expect(await loginLockState('a@corp.example', '6.6.6.6')).toBe('ip-locked');
  });

  it('a password reset clears every block for the account', async () => {
    await fail('a@corp.example', '1.1.1.1', MAX_IP_FAILURES);
    await fail('a@corp.example', '6.6.6.6', MAX_IP_FAILURES);
    await clearLoginFailures('a@corp.example', { allIps: true });
    expect(await loginLockState('a@corp.example', '1.1.1.1')).toBe('open');
    expect(await loginLockState('a@corp.example', '6.6.6.6')).toBe('open');
  });

  it('unlocks when the window lapses', async () => {
    vi.useFakeTimers();
    try {
      await fail('a@corp.example', '1.1.1.1', MAX_IP_FAILURES);
      await expect(assertLoginAllowed('a@corp.example', '1.1.1.1')).rejects.toMatchObject({ status: 429 });
      vi.advanceTimersByTime(15 * 60 * 1000 + 1);
      await expect(assertLoginAllowed('a@corp.example', '1.1.1.1')).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

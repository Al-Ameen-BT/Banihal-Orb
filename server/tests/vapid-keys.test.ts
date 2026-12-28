import { describe, it, expect } from 'vitest';
import { generateVAPIDKeys } from 'web-push';
import { checkVapidKeys } from '../src/lib/vapidKeys';

const a = generateVAPIDKeys();
const b = generateVAPIDKeys();

describe('VAPID key-pair validation', () => {
  it('accepts a freshly generated pair', () => {
    expect(checkVapidKeys(a.publicKey, a.privateKey)).toEqual({ status: 'ok' });
  });

  it('reports not_configured when neither half is set', () => {
    expect(checkVapidKeys(undefined, '')).toEqual({ status: 'not_configured' });
  });

  it('rejects halves from two different pairs', () => {
    expect(checkVapidKeys(a.publicKey, b.privateKey)).toMatchObject({ status: 'invalid', problem: expect.stringContaining('not a matching pair') });
  });

  it.each([
    ['only one half', a.publicKey, undefined, 'VAPID_PRIVATE_KEY is missing'],
    ['a quoted value', `"${a.publicKey}"`, a.privateKey, 'quoted'],
    ['a truncated public key', a.publicKey.slice(0, 40), a.privateKey, 'expected 65'],
    ['a non-base64url private key', a.publicKey, 'not a key!', 'not base64url'],
  ])('rejects %s', (_name, pub, priv, fragment) => {
    expect(checkVapidKeys(pub, priv)).toMatchObject({ status: 'invalid', problem: expect.stringContaining(fragment) });
  });

  it('never puts a key value in the message', () => {
    const { problem } = checkVapidKeys(a.publicKey, b.privateKey);
    expect(problem).not.toContain(a.publicKey);
    expect(problem).not.toContain(b.privateKey);
  });
});

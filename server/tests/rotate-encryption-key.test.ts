import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { deriveKey, encryptWith, decryptWith } from '../src/config/slackCrypto';
import { reencrypt, ENCRYPTED_COLUMNS } from '../src/config/keyRotation';

const oldKey = deriveKey('old-secret-that-leaked-000000000000000000');
const newKey = deriveKey('new-secret-from-openssl-rand-111111111111');

describe('encryption-key rotation (secrets cleanup)', () => {
  it('re-encrypts an old-key value so it decrypts with the new key only', () => {
    const r = reencrypt(encryptWith(oldKey, 'xoxb-token'), oldKey, newKey);
    expect(r.status).toBe('rotated');
    if (r.status !== 'rotated') return;
    expect(decryptWith(newKey, r.value)).toBe('xoxb-token');
    expect(() => decryptWith(oldKey, r.value)).toThrow();
  });

  it('skips a value already on the new key, so re-runs are no-ops', () => {
    expect(reencrypt(encryptWith(newKey, 'x'), oldKey, newKey)).toEqual({ status: 'already' });
  });

  it('reports a value neither key can read, without changing it', () => {
    const stranger = encryptWith(deriveKey('some-other-key-22222222222222222222'), 'x');
    expect(reencrypt(stranger, oldKey, newKey)).toEqual({ status: 'unreadable' });
    expect(reencrypt('not-a-ciphertext', oldKey, newKey)).toEqual({ status: 'unreadable' });
  });

  it('covers every encrypted column in the schema', () => {
    // Any *Enc / *Encrypted string column in schema.prisma must be rotated too.
    const schema = readFileSync(path.join(__dirname, '../prisma/schema.prisma'), 'utf8');
    const found: string[] = [];
    for (const [, model, body] of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
      for (const [, field] of body!.matchAll(/^\s+(\w+(?:Enc|Encrypted))\s+String/gm)) {
        found.push(`${model![0]!.toLowerCase()}${model!.slice(1)}.${field}`);
      }
    }
    expect(found.sort()).toEqual(ENCRYPTED_COLUMNS.map((c) => `${c.model}.${c.column}`).sort());
  });
});

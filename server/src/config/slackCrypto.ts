import crypto from 'crypto';
import { env } from './env';

// AES-256-GCM encryption for Slack bot tokens at rest. The key is derived from
// SLACK_TOKEN_SECRET (falling back to JWT_ACCESS_SECRET) via SHA-256 so any
// sufficiently long secret works. Ciphertext format: iv:authTag:cipher (all hex).
/** AES-256-GCM key from a configured secret (the derivation every stored value uses). */
export function deriveKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret).digest();
}

const KEY = deriveKey(env.SLACK_TOKEN_SECRET ?? env.JWT_ACCESS_SECRET);

/** Encrypt with an explicit key — lets scripts/rotate-encryption-key.ts re-encrypt
 *  stored values from the old key to the new one without touching process env. */
export function encryptWith(key: Buffer, plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

/** Decrypt with an explicit key. Throws on a wrong key (GCM auth tag mismatch). */
export function decryptWith(key: Buffer, payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(':');
  if (!ivHex || !tagHex || !dataHex) throw new Error('Malformed encrypted secret');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
}

export function encryptSecret(plain: string): string {
  return encryptWith(KEY, plain);
}

export function decryptSecret(payload: string): string {
  return decryptWith(KEY, payload);
}

// A safe, non-reversible hint for display (never expose the token itself).
export function maskToken(plain: string): string {
  if (plain.length <= 8) return '••••';
  return `${plain.slice(0, 5)}…${plain.slice(-4)}`;
}

// SHA-256 of an API key for constant-lookup, non-reversible storage. Used for the
// per-bot machine API key (the AD automation presents the raw key; we match hashes).
export function hashApiKey(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

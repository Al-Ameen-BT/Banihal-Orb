import { decryptWith, encryptWith } from './slackCrypto';

// Re-encryption of every value stored under the AES key derived from
// SLACK_TOKEN_SECRET (config/slackCrypto.ts). Used by scripts/rotate-encryption-key.ts
// when that secret is rotated — in particular because deployments that relied on the
// old fallback encrypted with the JWT secret leaked in the 2026-12 incident.

/** Every column written through encryptSecret(). Add new ones here. */
export const ENCRYPTED_COLUMNS = [
  { model: 'slackBot', column: 'botTokenEnc' },
  { model: 'slackBot', column: 'appTokenEnc' },
  { model: 'slackBot', column: 'webhookUrlEnc' },
  { model: 'slackBot', column: 'workerKeyEnc' },
  { model: 'squidProxy', column: 'regKeyEncrypted' },
  { model: 'adCredentialDelivery', column: 'secretEnc' },
  { model: 'externalApiKey', column: 'secretEnc' },
  { model: 'externalWebhook', column: 'secretEnc' },
] as const;

export type ReencryptResult =
  | { status: 'rotated'; value: string }
  | { status: 'already' }
  | { status: 'unreadable' };

/**
 * One stored value: already readable with the new key → leave it (re-runs are
 * no-ops); readable with the old key → re-encrypt; neither → report, never touch.
 */
export function reencrypt(value: string, oldKey: Buffer, newKey: Buffer): ReencryptResult {
  try { decryptWith(newKey, value); return { status: 'already' }; } catch { /* not yet rotated */ }
  try {
    return { status: 'rotated', value: encryptWith(newKey, decryptWith(oldKey, value)) };
  } catch {
    return { status: 'unreadable' };
  }
}

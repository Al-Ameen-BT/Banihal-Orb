import { createECDH } from 'node:crypto';

// Pure, env-free VAPID key-pair check (RFC 8292: P-256, base64url). Shared by the
// app (lib/webpush, /health) and scripts/checkVapid, which runs against an env file
// BEFORE a restart. Messages name the variable and the fault, never a key value.
export type VapidStatus = 'ok' | 'not_configured' | 'invalid';
export interface VapidCheck { status: VapidStatus; problem?: string }

function decode(name: string, value: string, bytes: number, what: string): Buffer | string {
  if (/^["']|["']$/.test(value)) return `${name} is quoted; /etc/b2b env files must be unquoted`;
  if (!/^[A-Za-z0-9_-]+=*$/.test(value)) return `${name} is not base64url`;
  const buf = Buffer.from(value, 'base64url');
  return buf.length === bytes ? buf : `${name} is ${buf.length} bytes, expected ${bytes} (${what})`;
}

export function checkVapidKeys(publicKey?: string, privateKey?: string): VapidCheck {
  const pubText = publicKey?.trim() ?? '';
  const privText = privateKey?.trim() ?? '';
  if (!pubText && !privText) return { status: 'not_configured' };
  if (!pubText) return { status: 'invalid', problem: 'VAPID_PUBLIC_KEY is missing (VAPID_PRIVATE_KEY is set)' };
  if (!privText) return { status: 'invalid', problem: 'VAPID_PRIVATE_KEY is missing (VAPID_PUBLIC_KEY is set)' };

  const pub = decode('VAPID_PUBLIC_KEY', pubText, 65, 'an uncompressed P-256 point');
  if (typeof pub === 'string') return { status: 'invalid', problem: pub };
  if (pub[0] !== 0x04) return { status: 'invalid', problem: 'VAPID_PUBLIC_KEY is not an uncompressed P-256 point' };
  const priv = decode('VAPID_PRIVATE_KEY', privText, 32, 'a P-256 private scalar');
  if (typeof priv === 'string') return { status: 'invalid', problem: priv };

  // The halves must belong together: a mismatched public key lets browsers subscribe
  // to a key the server can never sign for, so every push fails with 403.
  try {
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(priv);
    if (!ecdh.getPublicKey().equals(pub)) {
      return { status: 'invalid', problem: 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not a matching pair' };
    }
  } catch {
    return { status: 'invalid', problem: 'VAPID_PRIVATE_KEY is not a valid P-256 private key' };
  }
  return { status: 'ok' };
}

/**
 * rotate:encryption-key — re-encrypt every stored secret after SLACK_TOKEN_SECRET changes.
 *
 * Slack bot tokens, worker keys, squid registration keys, AD credential deliveries,
 * external API secrets and webhook secrets are all AES-256-GCM encrypted under a key
 * derived from SLACK_TOKEN_SECRET (config/slackCrypto.ts). Changing that secret
 * without this script makes all of them undecryptable. Runbook:
 * docs/security/secret-rotation-2026-12.md.
 *
 * Run with the API STOPPED, in the API's environment, with the NEW secret in
 * SLACK_TOKEN_SECRET and the old one in OLD_SLACK_TOKEN_SECRET:
 *
 *   # dev checkout
 *   OLD_SLACK_TOKEN_SECRET=<old> SLACK_TOKEN_SECRET=<new> npm run rotate:encryption-key            # dry run
 *   OLD_SLACK_TOKEN_SECRET=<old> SLACK_TOKEN_SECRET=<new> npm run rotate:encryption-key -- --apply --yes
 *
 *   # podman production: compiled into the API image as dist/scripts/rotateEncryptionKey.js
 *   podman run --rm --network b2b --env-file /etc/b2b/server.env -e NODE_ENV=production \
 *     -e OLD_SLACK_TOKEN_SECRET=<old> -e SLACK_TOKEN_SECRET=<new> \
 *     localhost/b2b-api:latest node dist/scripts/rotateEncryptionKey.js [--apply --yes]
 *
 * (A deployment that never set SLACK_TOKEN_SECRET encrypted with JWT_ACCESS_SECRET:
 * pass THAT old value as OLD_SLACK_TOKEN_SECRET.)
 *
 * Safe to re-run: values that already decrypt with the new key are skipped, and each
 * write is guarded on the old ciphertext so a concurrent change is never overwritten.
 * Values readable with neither key are reported and left alone; the exit code is
 * non-zero if any exist.
 */
import 'dotenv/config';
import { prisma } from '../config/database';
import { deriveKey } from '../config/slackCrypto';
import { ENCRYPTED_COLUMNS, reencrypt } from '../config/keyRotation';

const APPLY = process.argv.includes('--apply');
const YES = process.argv.includes('--yes');

// Minimal shape shared by every model delegate touched here.
interface Delegate {
  findMany(args: unknown): Promise<Array<Record<string, string | null>>>;
  updateMany(args: unknown): Promise<{ count: number }>;
}

async function main(): Promise<void> {
  const oldSecret = process.env['OLD_SLACK_TOKEN_SECRET'];
  const newSecret = process.env['SLACK_TOKEN_SECRET'];
  if (!oldSecret || !newSecret) throw new Error('Set both OLD_SLACK_TOKEN_SECRET and SLACK_TOKEN_SECRET (the new value).');
  if (oldSecret === newSecret) throw new Error('OLD_SLACK_TOKEN_SECRET equals SLACK_TOKEN_SECRET — nothing to rotate.');
  if (newSecret.length < 32) throw new Error('The new SLACK_TOKEN_SECRET must be at least 32 characters (openssl rand -hex 32).');
  if (APPLY && !YES) throw new Error('About to re-encrypt stored secrets. Add --yes to confirm you mean it.');

  const oldKey = deriveKey(oldSecret);
  const newKey = deriveKey(newSecret);
  console.log(`encryption-key rotation  mode=${APPLY ? 'APPLY' : 'dry-run'}`);

  let rotated = 0, already = 0, unreadable = 0, raced = 0;
  for (const { model, column } of ENCRYPTED_COLUMNS) {
    const delegate = (prisma as unknown as Record<string, Delegate>)[model]!;
    const rows = await delegate.findMany({ where: { [column]: { not: null } }, select: { id: true, [column]: true } });
    const tally = { rotated: 0, already: 0, unreadable: 0 };
    for (const row of rows) {
      const current = row[column]!;
      const result = reencrypt(current, oldKey, newKey);
      tally[result.status] += 1;
      if (result.status === 'unreadable') console.log(`    UNREADABLE  ${model}.${column}  id=${row['id']}`);
      if (result.status === 'rotated' && APPLY) {
        const res = await delegate.updateMany({ where: { id: row['id'], [column]: current }, data: { [column]: result.value } });
        if (res.count === 0) raced += 1;
      }
    }
    console.log(`  ${model}.${column}: ${rows.length} values — rotate ${tally.rotated}, already ${tally.already}, unreadable ${tally.unreadable}`);
    rotated += tally.rotated; already += tally.already; unreadable += tally.unreadable;
  }

  console.log(`\n  ${APPLY ? 're-encrypted' : 'would re-encrypt'}: ${rotated}   already on new key: ${already}   unreadable: ${unreadable}`);
  if (raced) console.log(`  ${raced} value(s) changed during the run and were left alone — re-run (the API should be stopped).`);
  if (unreadable || raced) process.exitCode = 1;
}

main()
  .catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());

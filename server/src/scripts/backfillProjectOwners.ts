/**
 * backfill:project-owners — give pre-existing projects an owning organization.
 *
 * Projects.ownerCustomerId (db/2026-12-24-projects-owner.sql, security audit F-02)
 * left every existing project NULL = shared, so org admins can no longer edit
 * projects their own organization created. This assigns an owner where the
 * evidence is unambiguous (see src/modules/ticketing/projectOwners.ts) and lists
 * the rest for a human decision.
 *
 *   npm run backfill:project-owners                    # dry run: what WOULD change
 *   npm run backfill:project-owners -- --apply --yes   # write
 *
 *   # podman production: compiled into the API image
 *   podman run --rm --network b2b --env-file /etc/b2b/server.env -e NODE_ENV=production \
 *     localhost/b2b-api:latest node dist/scripts/backfillProjectOwners.js [--apply --yes]
 *
 * Scope: the SHARED store only (b2b_ticket). The admin store is platform-only, so
 * its projects stay shared. Idempotent: only rows still NULL are written, guarded
 * in the UPDATE itself, so re-running (or racing a platform admin) is safe.
 */
import 'dotenv/config';
import { prisma } from '../config/database';
import { ticketPrisma } from '../config/ticketDatabase';
import { env } from '../config/env';
import { decideProjectOwner } from '../modules/ticketing/projectOwners';

const APPLY = process.argv.includes('--apply');
const YES = process.argv.includes('--yes');
const SYSTEM_PROJECTS = new Set(['Escalations', 'Retained tickets']);
const dbName = (url?: string): string => url?.split('/').pop()?.split('?')[0] ?? '(unset)';
const lower = (s?: string | null): string => (s ?? '').trim().toLowerCase();

async function main(): Promise<void> {
  console.log(`project-owner backfill  target=${dbName(env.TICKET_DATABASE_URL)}  mode=${APPLY ? 'APPLY' : 'dry-run'}`);
  if (!env.TICKET_DATABASE_URL) throw new Error('TICKET_DATABASE_URL is unset — refusing to guess the store.');
  if (APPLY && !YES) throw new Error('About to assign project owners in the shared store. Add --yes to confirm you mean it.');

  const projects = await ticketPrisma.projects.findMany({
    where: { deletedAt: null, ownerCustomerId: null },
    select: {
      id: true, name: true,
      Users: { select: { email: true } },
      Tickets: { select: { Users_Tickets_reporterIdToUsers: { select: { email: true } } } },
    },
  });
  const candidates = projects.filter((p) => !SYSTEM_PROJECTS.has(p.name));
  console.log(`  unowned projects: ${candidates.length}`);

  // One directory read: email → org, customer-side roles only (platform staff → null).
  const emails = [...new Set(candidates.flatMap((p) => [p.Users?.email, ...p.Tickets.map((t) => t.Users_Tickets_reporterIdToUsers?.email)]).map(lower).filter(Boolean))];
  const users = await prisma.user.findMany({
    where: { email: { in: emails, mode: 'insensitive' } },
    select: { email: true, customerId: true, role: true },
  });
  const orgOf = new Map(users.map((u) => [lower(u.email), u.role === 'ADMINISTRATOR' ? null : u.customerId]));
  const orgNames = new Map((await prisma.customer.findMany({ select: { id: true, name: true } })).map((c) => [c.id, c.name]));

  let assigned = 0;
  const undecided: string[] = [];
  for (const p of candidates) {
    const leadOrg = orgOf.get(lower(p.Users?.email)) ?? null;
    const reporterOrgs = p.Tickets.map((t) => orgOf.get(lower(t.Users_Tickets_reporterIdToUsers?.email)) ?? null);
    const decision = decideProjectOwner({ leadOrg, reporterOrgs });

    if (decision.action === 'keep-shared') {
      undecided.push(`    ${p.name}  (${p.id})  — ${decision.reason}`);
      continue;
    }
    console.log(`  ${APPLY ? 'assign' : 'would assign'}  ${p.name}  →  ${orgNames.get(decision.owner) ?? decision.owner}  (${p.Tickets.length} tickets)`);
    if (APPLY) {
      const res = await ticketPrisma.projects.updateMany({ where: { id: p.id, ownerCustomerId: null }, data: { ownerCustomerId: decision.owner } });
      assigned += res.count;
    } else {
      assigned += 1;
    }
  }

  if (undecided.length) {
    console.log(`\n  left SHARED (platform-managed) — decide by hand, e.g.`);
    console.log(`    UPDATE "Projects" SET "ownerCustomerId" = '<main-DB Customer.id>' WHERE "id" = '<project id>';`);
    console.log(undecided.join('\n'));
  }
  console.log(`\n  ${APPLY ? 'assigned' : 'would assign'}: ${assigned}   left shared: ${undecided.length}`);
  if (APPLY) console.log('  project lists refresh within the 60s reference cache.');
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(async () => { await prisma.$disconnect(); await ticketPrisma.$disconnect(); });

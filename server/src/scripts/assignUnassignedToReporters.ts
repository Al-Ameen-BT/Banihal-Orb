/**
 * backfill:ticket-assignees — assign every unassigned org ticket to its reporter.
 *
 * Org tickets can no longer be created or left unassigned; this fixes the ones
 * created before that rule. Tickets whose reporter has no live org account are
 * listed for a human decision instead (see modules/ticketing/reporterAssignment.ts).
 *
 *   npm run backfill:ticket-assignees                    # dry run: what WOULD change
 *   npm run backfill:ticket-assignees -- --apply --yes   # write
 *
 *   # podman production: compiled into the API image
 *   podman run --rm --network b2b --env-file /etc/b2b/server.env -e NODE_ENV=production \
 *     localhost/b2b-api:latest node dist/scripts/assignUnassignedToReporters.js [--apply --yes]
 *
 * Scope: the SHARED store only (b2b_ticket, org tickets); platform tickets keep
 * "Unassigned". Each write is guarded by assigneeId IS NULL (and the labels it
 * read), so re-running or racing someone assigning by hand is safe. No emails or
 * pushes are sent; each ticket gets an "assigned" activity row.
 */
import 'dotenv/config';
import { prisma } from '../config/database';
import { ticketPrisma } from '../config/ticketDatabase';
import { env } from '../config/env';
import { decideReporterAssignment } from '../modules/ticketing/reporterAssignment';

const APPLY = process.argv.includes('--apply');
const YES = process.argv.includes('--yes');
const dbName = (url?: string): string => url?.split('/').pop()?.split('?')[0] ?? '(unset)';
const lower = (s?: string | null): string => (s ?? '').trim().toLowerCase();

async function main(): Promise<void> {
  console.log(`ticket-assignee backfill  target=${dbName(env.TICKET_DATABASE_URL)}  mode=${APPLY ? 'APPLY' : 'dry-run'}`);
  if (!env.TICKET_DATABASE_URL) throw new Error('TICKET_DATABASE_URL is unset — refusing to guess the store.');
  if (APPLY && !YES) throw new Error('About to assign tickets in the shared store. Add --yes to confirm you mean it.');

  const tickets = await ticketPrisma.tickets.findMany({
    where: { assigneeId: null },
    select: {
      id: true, ticketNumber: true, reporterId: true, labels: true,
      Users_Tickets_reporterIdToUsers: { select: { email: true, isActive: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  console.log(`  unassigned tickets: ${tickets.length}`);

  const emails = [...new Set(tickets.map((t) => lower(t.Users_Tickets_reporterIdToUsers.email)).filter(Boolean))];
  const users = await prisma.user.findMany({ where: { email: { in: emails, mode: 'insensitive' } }, select: { email: true, role: true } });
  const roleOf = new Map(users.map((u) => [lower(u.email), u.role as string]));

  let assigned = 0;
  const skipped: string[] = [];
  for (const t of tickets) {
    const reporter = t.Users_Tickets_reporterIdToUsers;
    const decision = decideReporterAssignment({ ticketUserActive: reporter.isActive, liveRole: roleOf.get(lower(reporter.email)) ?? null });
    if (decision.action === 'skip') { skipped.push(`    ${t.ticketNumber}  (${t.id})  — ${decision.reason}`); continue; }

    console.log(`  ${APPLY ? 'assign' : 'would assign'}  ${t.ticketNumber}  →  ${reporter.email}`);
    if (!APPLY) { assigned += 1; continue; }
    assigned += await ticketPrisma.$transaction(async (tx) => {
      const res = await tx.tickets.updateMany({
        where: { id: t.id, assigneeId: null, labels: { equals: t.labels } },
        // pending:org-admin only meant "waiting to be claimed"; it is moot once assigned.
        data: { assigneeId: t.reporterId, labels: t.labels.filter((l) => l !== 'pending:org-admin'), updatedAt: new Date() },
      });
      if (res.count) {
        await tx.activities.create({
          data: { type: 'assigned', ticketId: t.id, userId: t.reporterId, field: 'assigneeId', newValue: t.reporterId, description: 'Assigned to the reporter (org tickets are never unassigned)' },
        });
      }
      return res.count;
    });
  }

  if (skipped.length) {
    console.log('\n  left unassigned — pick an assignee in the app:');
    console.log(skipped.join('\n'));
  }
  console.log(`\n  ${APPLY ? 'assigned' : 'would assign'}: ${assigned}   skipped: ${skipped.length}`);
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(async () => { await prisma.$disconnect(); await ticketPrisma.$disconnect(); });

import type { Role } from '@prisma/client';
import { prisma } from '../../config/database';
import { getTicketDb, getTicketDbScope } from '../../config/ticketDatabase';
import { resolveTicketActor } from './identity';

// ─── Ticket-store tenant scoping ─────────────────────────────────────────────
// The ticket store (b2b_ticket) is NOT covered by the main app's tenant Prisma
// extension, and tickets carry no reliable b2b org id — the trustworthy ownership
// signal is the bridged reporter/assignee. These helpers restrict every ticket
// read/collab surface to what the caller may see, closing the cross-org IDOR.

const ticketNotFound = () => Object.assign(new Error('Ticket not found'), { status: 404, code: 'NOT_FOUND' });

export interface Caller { userId: string; role: Role; customerId: string }

// The ticket-store user ids whose tickets the caller may access:
//   staff IN THE ADMIN STORE → null  (full access; that store is isolated per
//                              request scope, so no per-row filter is needed)
//   ORG_ADMIN                → every bridged ticket user belonging to their org
//   everyone else            → only themselves (own reported/assigned tickets)
//
// ⚠ The null is conditioned on the STORE, not on the role. Store selection is a
// permission (ticket.store.admin, see ticketing.routes.ts), so a platform role
// without that key lands in the SHARED client store — where an unfiltered scope
// would expose every organization's tickets. Reading the active scope keeps the
// "already isolated" justification true instead of assumed.
export async function ticketAccessScope(user: Caller): Promise<string[] | null> {
  if (user.role === 'ADMINISTRATOR' && getTicketDbScope() === 'admin') return null;
  const me = await resolveTicketActor(user.userId, user.role);
  if (user.role !== 'ORG_ADMIN') return [me.id];
  const ids = new Set(await orgTicketUserIds(user.customerId));
  ids.add(me.id);
  return [...ids];
}

/**
 * Every member of an organization, as ticket-store user ids (read-only: no bridging).
 * Members without a bridged row have no tickets, so omitting them is safe.
 */
export async function orgTicketUserIds(customerId: string): Promise<string[]> {
  const orgUsers = await prisma.user.findMany({ where: { customerId }, select: { email: true } });
  const emails = orgUsers.map((u) => u.email.toLowerCase());
  if (!emails.length) return [];
  const bridged = await getTicketDb().users.findMany({ where: { email: { in: emails } }, select: { id: true } });
  return bridged.map((b) => b.id);
}

/**
 * Counts for a member's dashboard. Counts only — a member still cannot open or list
 * other members' tickets (ticketAccessScope keeps them to their own).
 * "Open" is anything not completed, matching the dashboard's other tiles.
 */
export async function ticketSummary(customerId: string, meTicketUserId: string) {
  const ids = [...new Set([...(await orgTicketUserIds(customerId)), meTicketUserId])];
  const org = { OR: [{ reporterId: { in: ids } }, { assigneeId: { in: ids } }] };
  const db = getTicketDb();
  const [orgTotal, orgOpen, createdByMe] = await Promise.all([
    db.tickets.count({ where: org }),
    db.tickets.count({ where: { AND: [org, { status: { not: 'completed' } }] } }),
    db.tickets.count({ where: { reporterId: meTicketUserId } }),
  ]);
  return { orgTotal, orgOpen, createdByMe };
}

function ownedBy(scope: string[], owners: { reporterId: string; assigneeId: string | null } | null): boolean {
  if (!owners) return false;
  return scope.includes(owners.reporterId) || (owners.assigneeId != null && scope.includes(owners.assigneeId));
}

// Throw 404 (not 403 — don't confirm the id exists) unless the caller may access
// this ticket in the current store. Null scope = ADMINISTRATOR = always allowed.
export async function assertTicketAccess(scope: string[] | null, ticketId: string): Promise<void> {
  if (scope === null) return;
  const owners = await getTicketDb().tickets.findUnique({
    where: { id: ticketId },
    select: { reporterId: true, assigneeId: true },
  });
  if (!ownedBy(scope, owners)) throw ticketNotFound();
}

// Same guard, resolving an attachment id (ticket- or comment-attachment) to its
// ticket first, so attachment downloads can't cross organizations.
export async function assertAttachmentAccess(scope: string[] | null, attachmentId: string): Promise<void> {
  if (scope === null) return;
  const ta = await getTicketDb().ticketAttachments.findUnique({ where: { id: attachmentId }, select: { ticketId: true } });
  let ticketId = ta?.ticketId ?? null;
  if (!ticketId) {
    const ca = await getTicketDb().commentAttachments.findUnique({
      where: { id: attachmentId },
      select: { Comments: { select: { ticketId: true } } },
    });
    ticketId = ca?.Comments?.ticketId ?? null;
  }
  if (!ticketId) throw Object.assign(new Error('Attachment not found'), { status: 404, code: 'NOT_FOUND' });
  await assertTicketAccess(scope, ticketId);
}

import { getTicketDb, getTicketDbScope, runWithTicketDb } from '../../../config/ticketDatabase';
import type { TicketPathStep } from '../ticketing.types';
import { findLink } from './escalationMirror';

// Origin-to-end path of a ticket: who created it, who it went to, who escalated it.
// Both copies of an escalated pair read the ORGANISATION's ticket: its history holds the
// whole path, because the platform's assignments are mirrored onto it.

interface PathTicket { reporterId: string; createdBy: string; assigneeId: string | null; createdAt: Date; labels: string[] }
interface PathActivity { type: string; field: string | null; oldValue: unknown; newValue: unknown; userId: string; createdAt: Date }
interface RawStep { kind: TicketPathStep['kind']; userId: string | null; at: Date }

const asId = (v: unknown): string | null => (typeof v === 'string' ? v : null);
// Two steps written in the same millisecond still read in the order they happened.
const RANK = { created: 0, escalated: 1, assigned: 2 } as const;

/** `rows` oldest first. An assignee that was never recorded and cannot be proven is left out. */
export function buildPath(ticket: PathTicket, rows: PathActivity[], isPlatformCopy: boolean): RawStep[] {
  const steps: RawStep[] = [];
  const assigned = rows.filter((r) => r.type === 'assigned');
  // A platform copy only stands for itself when the organisation's ticket is gone; creating it WAS the escalation.
  const escalation = isPlatformCopy
    ? { userId: ticket.createdBy, createdAt: ticket.createdAt }
    : rows.find((r) => r.field === 'escalated');

  if (!isPlatformCopy) {
    const created = rows.find((r) => r.type === 'created');
    steps.push({ kind: 'created', userId: created?.userId ?? ticket.reporterId, at: ticket.createdAt });
    // Tickets older than the recorded first assignment: the first reassignment names who held it before.
    const first = assigned[0] ? asId(assigned[0].oldValue) : escalation ? null : ticket.assigneeId;
    if (first) steps.push({ kind: 'assigned', userId: first, at: ticket.createdAt });
  }
  for (const a of assigned) steps.push({ kind: 'assigned', userId: asId(a.newValue), at: a.createdAt });
  if (escalation) {
    steps.push({ kind: 'escalated', userId: escalation.userId, at: escalation.createdAt });
    // Same gap for the platform's first assignee: with nothing recorded since, it is the current one.
    if (ticket.assigneeId && !assigned.some((a) => a.createdAt >= escalation.createdAt)) {
      steps.push({ kind: 'assigned', userId: ticket.assigneeId, at: escalation.createdAt });
    }
  }
  return steps.sort((a, b) => a.at.getTime() - b.at.getTime() || RANK[a.kind] - RANK[b.kind]);
}

/** Runs in the caller's store; the controller has already checked access to `ticketId`. */
export async function getTicketPath(ticketId: string): Promise<TicketPathStep[]> {
  const link = getTicketDbScope() === 'admin' ? await findLink(ticketId) : null;
  return link ? runWithTicketDb(link.scope, () => readPath(link.ticketId)) : readPath(ticketId);
}

async function readPath(ticketId: string): Promise<TicketPathStep[]> {
  const db = getTicketDb();
  const [ticket, rows] = await Promise.all([
    db.tickets.findUnique({
      where: { id: ticketId },
      select: { reporterId: true, createdBy: true, assigneeId: true, createdAt: true, labels: true },
    }),
    db.activities.findMany({
      where: { ticketId, OR: [{ type: { in: ['created', 'assigned'] } }, { field: 'escalated' }] },
      select: { type: true, field: true, oldValue: true, newValue: true, userId: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  if (!ticket) return [];

  const isPlatformCopy = getTicketDbScope() === 'admin' && ticket.labels.some((l) => l.startsWith('src:'));
  const steps = buildPath(ticket, rows, isPlatformCopy);
  const users = await db.users.findMany({
    where: { id: { in: [...new Set(steps.map((s) => s.userId).filter((id): id is string => !!id))] } },
    select: { id: true, firstName: true, lastName: true, role: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  return steps.map((s) => {
    const u = s.userId ? byId.get(s.userId) : undefined;
    return {
      kind: s.kind,
      // null = unassigned; a user row that no longer exists is still a person, not "nobody".
      person: s.userId ? { name: u ? `${u.firstName} ${u.lastName}`.trim() : 'Unknown user', role: u?.role ?? null } : null,
      at: s.at.toISOString(),
    };
  });
}

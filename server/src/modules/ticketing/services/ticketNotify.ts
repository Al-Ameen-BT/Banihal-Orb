import { notify } from '../../notifications/notifications.service';
import { getTicketDbScope, runWithTicketDb } from '../../../config/ticketDatabase';
import * as db from '../ticketing.client';
import { resolveB2bIdentity } from '../identity';
import { prisma } from '../../../config/database';
import { sendTicketEmail, sendTicketStatusEmail } from '../../mail/mail.service';
import type { TicketDTO } from '../ticketing.types';

// Notifications for ticket assignments and status transitions.
// Delivery is strictly best-effort: the mutation is already committed, so an
// unbridged recipient or a push service error must never fail the API call.

const PRIORITY_LABEL: Record<string, string> = {
  low: 'Low priority', medium: 'Medium priority', high: 'High priority', urgent: 'Urgent',
};

const STATUS_LABEL: Record<string, string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  in_review: 'In Review',
  on_hold: 'On Hold',
  completed: 'Completed',
  declined: 'Declined',
};

export const formatStatusLabel = (status: string): string => STATUS_LABEL[status] ?? status;

// Best-effort: a mail without the comment beats no mail.
export async function latestComment(ticketId: string) {
  try {
    const all = await db.listComments(ticketId);
    return all[all.length - 1];
  } catch {
    return undefined;
  }
}

export interface AssignmentNotification {
  ticket: TicketDTO;
  assigneeTicketUserId: string | null;
  actorTicketUserId: string;   // whoever performed the assignment
}

export interface StatusChangeNotification {
  ticket: TicketDTO;
  oldStatus: string;
  newStatus: string;
  actorTicketUserId: string;
}

const warned = new Set<string>();
const warnOnce = (key: string, message: string): void => {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`⚠️  TicketNotify: ${message}`);
};

export async function notifyTicketAssigned({
  ticket, assigneeTicketUserId, actorTicketUserId,
}: AssignmentNotification): Promise<void> {
  if (!assigneeTicketUserId) return;
  // Self-assignment (incl. the administrator claim flow) needs no notification.
  if (assigneeTicketUserId === actorTicketUserId) return;

  const recipient = await resolveB2bIdentity(assigneeTicketUserId);
  if (!recipient) {
    warnOnce(`unbridged:${assigneeTicketUserId}`,
      `no B2B account bridged for ticketing user ${assigneeTicketUserId} — ${ticket.ticketNumber} not notified`);
    return;
  }

  const actor = await resolveB2bIdentity(actorTicketUserId).catch(() => null);
  await notify({
    userId: recipient.userId,
    customerId: recipient.tenantId,
    kind: 'ticket_assigned',
    title: `${ticket.ticketNumber} assigned to you`,
    body: `${ticket.title}${ticket.projectName ? ` · ${ticket.projectName}` : ''} · ${PRIORITY_LABEL[ticket.priority] ?? ticket.priority}`,
    url: `/ticketing?ticket=${ticket.id}`,
    ...(actor ? { actorId: actor.userId } : {}),
    entityId: ticket.id,
  });

  const account = await prisma.user.findUnique({ where: { id: recipient.userId }, select: { email: true } });
  if (!account?.email) return;
  await sendTicketEmail(account.email, {
    subject: `[${ticket.ticketNumber}] Ticket assigned to you: ${ticket.title}`,
    intro: 'A ticket has been assigned to you.',
    rows: [
      ['Ticket', ticket.ticketNumber],
      ['Title', ticket.title],
      ['Priority', PRIORITY_LABEL[ticket.priority] ?? ticket.priority],
      ['Status', formatStatusLabel(ticket.status)],
      ['Project', ticket.projectName ?? '—'],
      ['Requested by', ticket.reporter?.name ?? '—'],
    ],
    description: ticket.description,
    ticketId: ticket.id,
    latestComment: await latestComment(ticket.id),
  });
}

// Fire-and-forget wrapper for request paths: never awaited, never throws.
export function notifyTicketAssignedInBackground(args: AssignmentNotification): void {
  const scope = getTicketDbScope();
  void runWithTicketDb(scope, () => notifyTicketAssigned(args)).catch((err) =>
    console.error(
      `⚠️  Ticket assignment notification failed for ${args.ticket.ticketNumber}:`,
      err instanceof Error ? err.message : err,
    ),
  );
}

/**
 * Notify the ticket's reporter, assignee, and watchers when a ticket's status changes.
 * Deduplicates by main-DB userId and excludes the actor who performed the change.
 */
export async function notifyTicketStatusChanged({
  ticket, oldStatus, newStatus, actorTicketUserId,
}: StatusChangeNotification): Promise<void> {
  if (oldStatus === newStatus) return;

  const watchers = await db.listWatchers(ticket.id).catch(() => []);
  const candidateTicketIds = new Set<string>();
  if (ticket.reporter?.id) candidateTicketIds.add(ticket.reporter.id);
  if (ticket.assignee?.id) candidateTicketIds.add(ticket.assignee.id);
  for (const w of watchers) candidateTicketIds.add(w.id);
  candidateTicketIds.delete(actorTicketUserId);
  // No early return when this is empty: the optional contact email below is still owed its mail.

  const actor = await resolveB2bIdentity(actorTicketUserId).catch(() => null);
  const seenUserIds = new Set<string>();
  if (actor) seenUserIds.add(actor.userId);

  const label = STATUS_LABEL[newStatus] ?? newStatus;
  // The platform's copy of an escalated ticket carries the platform's number. The
  // organisation hears about it from escalationMirror, under its own number.
  const platformCopy = ticket.labels.some((l) => l.startsWith('src:'));
  for (const ticketUserId of candidateTicketIds) {
    const recipient = await resolveB2bIdentity(ticketUserId).catch(() => null);
    if (!recipient || seenUserIds.has(recipient.userId)) continue;
    seenUserIds.add(recipient.userId);
    if (platformCopy) {
      const account = await prisma.user.findUnique({ where: { id: recipient.userId }, select: { role: true } });
      if (account?.role !== 'ADMINISTRATOR') continue;
    }

    await notify({
      userId: recipient.userId,
      customerId: recipient.tenantId,
      kind: 'ticket_status_changed',
      title: `${ticket.ticketNumber} status → ${label}`,
      body: ticket.title,
      url: `/ticketing?ticket=${ticket.id}`,
      ...(actor ? { actorId: actor.userId } : {}),
      entityId: ticket.id,
    });
  }

  if (!platformCopy && ticket.optionalContactEmail) {
    void sendTicketStatusEmail(ticket.optionalContactEmail, {
      ticketNumber: ticket.ticketNumber,
      title: ticket.title,
      oldStatus: formatStatusLabel(oldStatus),
      newStatus: label,
      priority: PRIORITY_LABEL[ticket.priority] ?? ticket.priority,
      description: ticket.description,
      ticketId: ticket.id,
      latestComment: await latestComment(ticket.id),
    }).catch(logContactMailFailure(ticket.ticketNumber));
  }
}

// A swallowed failure here left "the contact got nothing" with no trace in the logs.
export const logContactMailFailure = (ticketNumber: string) => (err: unknown): void =>
  console.error(`⚠️  Optional-contact mail for ${ticketNumber} failed:`, err instanceof Error ? err.message : err);

/**
 * The optional contact hears about the ticket when it is raised, not first at its
 * first status change (which may be days later, or never for a quick fix).
 * Only for tickets created through createTicket: the platform's escalated copy is
 * written directly (escalation.ts), so the contact is never mailed twice.
 */
export function mailOptionalContactOnCreate(ticket: TicketDTO): void {
  if (!ticket.optionalContactEmail) return;
  void sendTicketEmail(ticket.optionalContactEmail, {
    subject: `[${ticket.ticketNumber}] Ticket received`,
    intro: `Ticket ${ticket.ticketNumber} has been raised and you were added as its contact. You will get an email each time its status changes.`,
    rows: [
      ['Ticket', ticket.ticketNumber],
      ['Title', ticket.title],
      ['Priority', PRIORITY_LABEL[ticket.priority] ?? ticket.priority],
      ['Status', formatStatusLabel(ticket.status)],
    ],
    description: ticket.description,
    ticketId: ticket.id,
  }).catch(logContactMailFailure(ticket.ticketNumber));
}

export function notifyTicketStatusChangedInBackground(args: StatusChangeNotification): void {
  const scope = getTicketDbScope();
  void runWithTicketDb(scope, () => notifyTicketStatusChanged(args)).catch((err) =>
    console.error(
      `⚠️  Ticket status notification failed for ${args.ticket.ticketNumber}:`,
      err instanceof Error ? err.message : err,
    ),
  );
}

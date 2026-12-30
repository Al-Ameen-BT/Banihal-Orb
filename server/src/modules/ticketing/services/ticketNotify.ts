import { notify } from '../../notifications/notifications.service';
import { getTicketDbScope, runWithTicketDb } from '../../../config/ticketDatabase';
import * as db from '../ticketing.client';
import { resolveB2bIdentity, type B2bIdentity } from '../identity';
import { prisma, customerContext } from '../../../config/database';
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

  if (!recipient.email) return;
  await sendTicketEmail(recipient.email, {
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

  const actor = await resolveB2bIdentity(actorTicketUserId).catch(() => null);
  const recipients = await participants(ticket, actorTicketUserId, actor?.userId);
  const label = STATUS_LABEL[newStatus] ?? newStatus;
  for (const recipient of recipients) {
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
  // The platform's copy carries the platform's number: its optional contact hears
  // through the organisation's ticket (escalationMirror), never twice.
  const contact = isPlatformCopy(ticket) ? null : ticket.optionalContactEmail;
  await mailStatusChange(ticket, oldStatus, newStatus, [...recipients.map((r) => r.email), contact]);
}

const isPlatformCopy = (ticket: Pick<TicketDTO, 'labels'>): boolean => ticket.labels.some((l) => l.startsWith('src:'));

/**
 * The people on a ticket (reporter, assignee, watchers) as platform accounts, once
 * each, minus whoever acted. An escalated pair is two tickets, and each side hears
 * through its own: platform staff through the platform's copy, the organisation
 * through its ticket. Without that split a platform assignee got everything twice.
 */
export async function participants(ticket: TicketDTO, actorTicketUserId: string, actorUserId?: string): Promise<B2bIdentity[]> {
  const watchers = await db.listWatchers(ticket.id).catch(() => []);
  const ids = new Set<string>();
  if (ticket.reporter?.id) ids.add(ticket.reporter.id);
  if (ticket.assignee?.id) ids.add(ticket.assignee.id);
  for (const w of watchers) ids.add(w.id);
  ids.delete(actorTicketUserId);

  const platformCopy = isPlatformCopy(ticket);
  const escalatedSource = !platformCopy && ticket.labels.includes('escalated');
  const seen = new Set<string>(actorUserId ? [actorUserId] : []);
  const out: B2bIdentity[] = [];
  for (const id of ids) {
    const recipient = await resolveB2bIdentity(id).catch(() => null);
    if (!recipient || seen.has(recipient.userId)) continue;
    seen.add(recipient.userId);
    if (platformCopy || escalatedSource) {
      // Outside the tenant context: the recipient's org is often not the actor's.
      const account = await customerContext.exit(() => prisma.user.findUnique({ where: { id: recipient.userId }, select: { role: true } }));
      if ((account?.role === 'ADMINISTRATOR') !== platformCopy) continue;
    }
    out.push(recipient);
  }
  return out;
}

const addresses = (list: Array<string | null | undefined>): string[] =>
  [...new Set(list.filter((e): e is string => !!e).map((e) => e.trim().toLowerCase()))];

/** One status mail per address: the people on the ticket and its optional contact alike. */
export async function mailStatusChange(ticket: TicketDTO, oldStatus: string, newStatus: string, to: Array<string | null | undefined>): Promise<void> {
  const list = addresses(to);
  if (!list.length) return;
  const comment = await latestComment(ticket.id);
  await Promise.all(list.map((addr) => sendTicketStatusEmail(addr, {
    ticketNumber: ticket.ticketNumber,
    title: ticket.title,
    oldStatus: formatStatusLabel(oldStatus),
    newStatus: formatStatusLabel(newStatus),
    priority: PRIORITY_LABEL[ticket.priority] ?? ticket.priority,
    description: ticket.description,
    ticketId: ticket.id,
    latestComment: comment,
  }).catch(logContactMailFailure(ticket.ticketNumber))));
}

export interface CommentNotification {
  ticketId: string;
  authorTicketUserId: string;
  content: string;
  /** People @mentioned: deliverMentions already told them in-app; they still get the mail, once. */
  mentioned?: B2bIdentity[];
}

/** A new comment: the people on the ticket get a bell notification, and they and anyone mentioned get an email. */
export async function notifyTicketCommented({ ticketId, authorTicketUserId, content, mentioned = [] }: CommentNotification): Promise<void> {
  const ticket = await db.getTicketById(ticketId);
  if (!ticket) return;
  const author = await resolveB2bIdentity(authorTicketUserId).catch(() => null);
  const authorName = (await db.getUserName(authorTicketUserId).catch(() => null)) ?? 'Someone';
  const recipients = await participants(ticket, authorTicketUserId, author?.userId);
  const toldInApp = new Set(mentioned.map((m) => m.userId));
  for (const recipient of recipients) {
    if (toldInApp.has(recipient.userId)) continue;
    await notify({
      userId: recipient.userId,
      customerId: recipient.tenantId,
      kind: 'ticket_commented',
      title: `${authorName} commented on ${ticket.ticketNumber}`,
      body: content.slice(0, 200),
      url: `/ticketing?ticket=${ticket.id}`,
      ...(author ? { actorId: author.userId } : {}),
      entityId: ticket.id,
    });
  }

  const list = addresses([...recipients, ...mentioned].filter((r) => r.userId !== author?.userId).map((r) => r.email));
  if (!list.length) return;
  const comment = await latestComment(ticket.id);
  await Promise.all(list.map((addr) => sendTicketEmail(addr, {
    subject: `[${ticket.ticketNumber}] New comment from ${authorName}: ${ticket.title}`,
    intro: `${authorName} commented on ticket ${ticket.ticketNumber}.`,
    rows: [
      ['Ticket', ticket.ticketNumber],
      ['Title', ticket.title],
      ['Status', formatStatusLabel(ticket.status)],
      ['Priority', PRIORITY_LABEL[ticket.priority] ?? ticket.priority],
    ],
    ticketId: ticket.id,
    latestComment: comment,
  }).catch(logContactMailFailure(ticket.ticketNumber))));
}

export function notifyTicketCommentedInBackground(args: CommentNotification): void {
  const scope = getTicketDbScope();
  void runWithTicketDb(scope, () => notifyTicketCommented(args)).catch((err) =>
    console.error('⚠️  Ticket comment notification failed:', err instanceof Error ? err.message : err),
  );
}

// A swallowed failure here left "the contact got nothing" with no trace in the logs.
export const logContactMailFailure = (ticketNumber: string) => (err: unknown): void =>
  console.error(`⚠️  Ticket mail for ${ticketNumber} failed:`, err instanceof Error ? err.message : err);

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

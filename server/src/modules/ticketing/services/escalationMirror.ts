import { runWithTicketDb, getTicketDb, getTicketDbScope, type TicketDbScope } from '../../../config/ticketDatabase';
import { prisma } from '../../../config/database';
import * as db from '../ticketing.client';
import { resolveTicketActor, resolveB2bIdentity } from '../identity';
import { notify } from '../../notifications/notifications.service';
import { sendTicketStatusEmail } from '../../mail/mail.service';
import { formatStatusLabel, latestComment, logContactMailFailure } from './ticketNotify';

// ─── Escalation mirror: keep an escalated ticket and its admin copy in step ────
// escalateTicket COPIES a ticket from the shared store (b2b_ticket) into the
// administrators' store (b2b_ticketing_admin) — two separate databases that cannot
// join. Without this module the copy is a one-way snapshot: the requester's later
// comments never reach the administrator, and the administrator's
// reason-for-delay never reaches the requester.
//
// The link needs no schema change and no new label: escalation already writes
// `src:<sourceTicketNumber>` onto the copy, and `escalated` onto the source. So a
// copy finds its source by that number, and a source finds its copy by searching
// for the label naming it. Tickets escalated BEFORE this module shipped resolve too.
//
// Every mirror write goes straight to ticketing.client, never back through the
// service layer, so a mirrored comment can never re-trigger a mirror.

const SRC_PREFIX = 'src:';

interface Link { scope: TicketDbScope; ticketId: string; reporterId: string }

// Resolve the counterpart of `ticketId` (read in the CURRENT scope), or null when
// the ticket is not part of an escalation pair.
async function findLink(ticketId: string): Promise<Link | null> {
  const me = await getTicketDb().tickets.findUnique({
    where: { id: ticketId },
    select: { ticketNumber: true, labels: true },
  });
  if (!me) return null;

  // Only a copy in the platform store is paired by `src:`. In the shared store the label is
  // user-reachable text, and trusting it would let one organisation write onto another's ticket.
  const srcLabel = getTicketDbScope() === 'admin' ? me.labels.find((l) => l.startsWith(SRC_PREFIX)) : undefined;
  if (srcLabel) {
    // This IS the admin copy → its source lives in the shared store.
    const sourceNumber = srcLabel.slice(SRC_PREFIX.length);
    const row = await runWithTicketDb('default', () =>
      getTicketDb().tickets.findUnique({ where: { ticketNumber: sourceNumber }, select: { id: true, reporterId: true } }));
    return row ? { scope: 'default', ticketId: row.id, reporterId: row.reporterId } : null;
  }

  if (me.labels.includes('escalated')) {
    // This is the source → its copy carries `src:<my number>` in the admin store.
    const row = await runWithTicketDb('admin', () =>
      getTicketDb().tickets.findFirst({
        where: { labels: { has: `${SRC_PREFIX}${me.ticketNumber}` } },
        select: { id: true, reporterId: true },
        orderBy: { createdAt: 'desc' },
      }));
    return row ? { scope: 'admin', ticketId: row.id, reporterId: row.reporterId } : null;
  }

  return null;
}

// Same email, different Users.id per store — re-bridge the author into the target
// store so a mirrored comment keeps its real author.
//   1. Through their B2B account (the normal path, and the one that keeps roles in sync).
//   2. Failing that, by copying the ticket-store row across by email — staff created
//      natively in the ticketing tool have no B2B account but are still real people.
//   3. Only if they have no email at all does the counterpart's reporter stand in;
//      attributing someone else's words to the requester is the worst option, not the
//      first one.
async function bridgeAuthor(authorId: string, from: TicketDbScope, to: TicketDbScope, fallbackId: string): Promise<string> {
  const b2b = await runWithTicketDb(from, () => resolveB2bIdentity(authorId)).catch(() => null);
  if (b2b) {
    const role = (await prisma.user.findUnique({ where: { id: b2b.userId }, select: { role: true } }).catch(() => null))?.role;
    if (role) return runWithTicketDb(to, async () => (await resolveTicketActor(b2b.userId, role)).id);
  }

  const author = await runWithTicketDb(from, () =>
    getTicketDb().users.findUnique({ where: { id: authorId }, select: { email: true, firstName: true, lastName: true, role: true } }));
  if (!author?.email) return fallbackId;
  return runWithTicketDb(to, () => db.getOrCreateUserByEmail(author));
}

type UploadedFile = { filename: string; originalname: string; mimetype: string; size: number; path: string };

// Copy a comment (and its attachments) onto the counterpart ticket. Attachments
// re-register the SAME on-disk path — one server, one uploads dir, no file copying.
export async function mirrorComment(ticketId: string, authorId: string, content: string, files: UploadedFile[] = []): Promise<void> {
  const from = getTicketDbScope();
  const link = await findLink(ticketId);
  if (!link) return;

  const author = await bridgeAuthor(authorId, from, link.scope, link.reporterId);
  await runWithTicketDb(link.scope, async () => {
    const commentId = await db.createComment(link.ticketId, author, content);
    for (const f of files) await db.addCommentAttachment(commentId, f, author);
    await db.writeActivity({ type: 'commented', ticketId: link.ticketId, userId: author, description: content.slice(0, 140) });
  });
}

// Propagate the delay reason both ways. Status and priority stay independent here so an
// administrator's triage state does not overwrite the requester's view of their own ticket.
export async function mirrorFields(ticketId: string, data: { reasonForDelay?: string | null }): Promise<void> {
  if (data.reasonForDelay === undefined) return;

  const link = await findLink(ticketId);
  if (!link) return;
  await runWithTicketDb(link.scope, () => db.updateTicketRow(link.ticketId, data));
}

// Mirror ticket-level attachments added after escalation onto the counterpart ticket.
export async function mirrorAttachment(ticketId: string, actorId: string, files: UploadedFile[] = []): Promise<void> {
  if (files.length === 0) return;
  const from = getTicketDbScope();
  const link = await findLink(ticketId);
  if (!link) return;

  const author = await bridgeAuthor(actorId, from, link.scope, link.reporterId);
  await runWithTicketDb(link.scope, async () => {
    for (const f of files) await db.addTicketAttachment(link.ticketId, f, author);
    await db.writeActivity({ type: 'attachment_added', ticketId: link.ticketId, userId: author, description: `${files.length} file(s) attached` });
  });
}

export interface AdminTicketChangeMirror {
  status?: { old: string; new: string };
  priority?: { old: string; new: string };
  assigneeId?: string | null;
}

/**
 * Sync status, priority, and assignee updates made by a platform administrator
 * on an escalated ticket back to the org's source ticket, write activity rows,
 * and notify the org-side reporter, assignee, and watchers on status changes.
 */
export async function mirrorAdminTicketChanges(
  ticketId: string,
  actorId: string,
  changes: AdminTicketChangeMirror,
): Promise<void> {
  if (getTicketDbScope() !== 'admin') return;
  const link = await findLink(ticketId);
  if (!link || link.scope !== 'default') return;

  const [bridgedActorId, actorB2b] = await Promise.all([
    bridgeAuthor(actorId, 'admin', 'default', link.reporterId),
    resolveB2bIdentity(actorId).catch(() => null),
  ]);

  let bridgedAssigneeId: string | null | undefined;
  if (changes.assigneeId !== undefined) {
    bridgedAssigneeId = changes.assigneeId
      ? await bridgeAuthor(changes.assigneeId, 'admin', 'default', link.reporterId)
      : null;
  }

  const updateData: Record<string, unknown> = {};
  if (changes.status && changes.status.old !== changes.status.new) {
    updateData['status'] = changes.status.new;
    if (changes.status.new === 'completed') updateData['resolvedAt'] = new Date();
    else if (changes.status.old === 'completed') updateData['resolvedAt'] = null;
  }
  if (changes.priority && changes.priority.old !== changes.priority.new) {
    updateData['priority'] = changes.priority.new;
  }
  if (bridgedAssigneeId !== undefined) {
    updateData['assigneeId'] = bridgedAssigneeId;
  }

  if (Object.keys(updateData).length === 0) return;

  await runWithTicketDb('default', async () => {
    await db.updateTicketRow(link.ticketId, updateData);

    if (changes.priority && changes.priority.old !== changes.priority.new) {
      await db.writeActivity({
        type: 'priority_changed',
        ticketId: link.ticketId,
        userId: bridgedActorId,
        field: 'priority',
        oldValue: changes.priority.old,
        newValue: changes.priority.new,
      });
    }

    if (bridgedAssigneeId !== undefined) {
      await db.writeActivity({
        type: 'assigned',
        ticketId: link.ticketId,
        userId: bridgedActorId,
        field: 'assigneeId',
        newValue: bridgedAssigneeId,
        description: bridgedAssigneeId ? 'Assigned by Banihal Technologies' : 'Unassigned by Banihal Technologies',
      });
    }

    if (changes.status && changes.status.old !== changes.status.new) {
      const newLabel = formatStatusLabel(changes.status.new);
      await db.writeActivity({
        type: 'status_changed',
        ticketId: link.ticketId,
        userId: bridgedActorId,
        field: 'status',
        oldValue: changes.status.old,
        newValue: changes.status.new,
        description: `Banihal Technologies updated status: ${formatStatusLabel(changes.status.old)} → ${newLabel}`,
      });

      const [sourceTicket, watchers] = await Promise.all([
        db.getTicketById(link.ticketId),
        db.listWatchers(link.ticketId).catch(() => []),
      ]);
      if (!sourceTicket) return;

      const candidateIds = new Set<string>();
      if (sourceTicket.reporter?.id) candidateIds.add(sourceTicket.reporter.id);
      if (sourceTicket.assignee?.id) candidateIds.add(sourceTicket.assignee.id);
      for (const w of watchers) candidateIds.add(w.id);

      const seenUsers = new Set<string>();
      if (actorB2b) seenUsers.add(actorB2b.userId);

      for (const ticketUserId of candidateIds) {
        const recipient = await resolveB2bIdentity(ticketUserId).catch(() => null);
        if (!recipient || seenUsers.has(recipient.userId)) continue;
        seenUsers.add(recipient.userId);

        await notify({
          userId: recipient.userId,
          customerId: recipient.tenantId,
          kind: 'ticket_status_changed',
          title: `${sourceTicket.ticketNumber} status → ${newLabel}`,
          body: `${sourceTicket.title} · ${formatStatusLabel(changes.status.old)} → ${newLabel} · ${sourceTicket.priority} priority`,
          url: `/ticketing?ticket=${sourceTicket.id}`,
          ...(actorB2b ? { actorId: actorB2b.userId } : {}),
          entityId: sourceTicket.id,
        });
      }

      if (sourceTicket.optionalContactEmail) {
        void sendTicketStatusEmail(sourceTicket.optionalContactEmail, {
          ticketNumber: sourceTicket.ticketNumber,
          title: sourceTicket.title,
          oldStatus: formatStatusLabel(changes.status.old),
          newStatus: newLabel,
          priority: sourceTicket.priority,
          description: sourceTicket.description,
          ticketId: sourceTicket.id,
          latestComment: await latestComment(sourceTicket.id),
        }).catch(logContactMailFailure(sourceTicket.ticketNumber));
      }
    }
  });
}

/** Backwards-compatible status-only wrapper. */
export async function mirrorStatusUpdate(
  ticketId: string,
  actorId: string,
  oldStatus: string,
  newStatus: string,
): Promise<void> {
  if (oldStatus === newStatus) return;
  return mirrorAdminTicketChanges(ticketId, actorId, { status: { old: oldStatus, new: newStatus } });
}

// Mirroring must never fail the user's own action — it is a best-effort side effect.
export function mirrorInBackground(run: () => Promise<void>): void {
  const scope = getTicketDbScope();
  void runWithTicketDb(scope, run).catch((err) => console.error('[escalationMirror] mirror failed:', err));
}

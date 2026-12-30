import { Request, Response, NextFunction } from 'express';
import path from 'path';
import { UPLOAD_DIR, SERVEABLE_TYPES } from './uploads';
import {
  ListTicketsSchema, CreateTicketSchema, UpdateTicketSchema, AddCommentSchema,
  CreateProjectSchema, UpdateProjectSchema, CreateSlaSchema, ReportSchema, ActivityFeedSchema,
} from './ticketing.schema';
import * as service from './ticketing.service';
import * as db from './ticketing.client';
import * as escalation from './services/escalation';
import { getTicketPath as readTicketPath } from './services/ticketPath';
import { listAdminAssignees } from './services/adminAssignees';
import { getAssigneeSettings, dropHiddenStaff } from './services/assigneeSettings';
import { isReservedLabel, userLabels } from './labels';
import { listMentionCandidates as listPlatformMentionCandidates } from './services/mentionCandidates';
import { resolveTicketActor } from './identity';
import { orgPermissionsFor } from '../org-roles/orgRoles.service';
import { aggregate } from './services/dashboardAggregate';
import { cached, cacheKey, TTL, invalidate } from '../../lib/cache';
import { audit } from '../../lib/audit';
import { prisma } from '../../config/database';
import { getTicketDbScope } from '../../config/ticketDatabase';
import { emitOrgTicketEvent } from '../external-api/external-webhooks';
import type { TicketDTO } from './ticketing.types';
import type { AuditAction } from '../../config/auditActions';

// Bridge the BanihalOrb user to a ticketing staff Users row (id + mapped role).
const actor = (req: Request) => resolveTicketActor(req.user.userId, req.user.role);
const notFound = (what: string) => Object.assign(new Error(`${what} not found`), { status: 404, code: 'NOT_FOUND' });

// EDIT LOCK — who may modify / delete a ticket.
//
// The lock is OWNER-BASED by default:
//   - ORG_ADMIN (customer side) may edit any ticket their scope reaches (unchanged).
//   - A plain USER may edit only a ticket ASSIGNED to them. Once the reporter hands it
//     to someone else, it is that person's to work; an old ticket with no assignee
//     stays with its reporter.
//   - Platform staff (ADMINISTRATOR) holding ONLY `tickets.write` may edit a ticket
//     they OWN — created by them (reporter) or assigned to them (assignee). An
//     employee who merely sees the ticket in the shared queue cannot touch it, and
//     an intern (no tickets.write) cannot edit even their own. Holding `tickets.manage`
//     instead removes the ownership requirement entirely — that is the Administrator
//     privilege, and it can edit ANY ticket the scope already let them see.
//     Commenting is deliberately NOT gated here — that route stays open to everyone
//     the scope lets in.
//
// Scope was already asserted above, so this narrows the *who* on top of the
// tenant/org *what*. Ownership is decided by comparing the ticket's reporter /
// assignee against the caller's bridged ticket-store user id.
async function assertCanEditTicket(req: Request, core: { reporterId: string | null; assigneeId: string | null; labels?: string[] }): Promise<void> {
  const { role } = req.user;
  const me = await actor(req);

  // Once escalated to Banihal Technologies, the org-side ticket is read-only for edits
  // (comments and attachments remain open).
  if (getTicketDbScope() === 'default' && core.labels?.includes('escalated')) {
    throw Object.assign(new Error('Escalated tickets are managed by Banihal Technologies and cannot be edited.'), {
      status: 403, code: 'TICKET_ESCALATED_LOCKED',
    });
  }

  // ORG_ADMIN: any ticket inside their already-asserted org scope.
  if (role === 'ORG_ADMIN') return;

  // CUSTOMER (USER): only the ticket assigned to them (the reporter, if none is).
  if (role !== 'ADMINISTRATOR') {
    if ((core.assigneeId ?? core.reporterId) === me.id) return;
    throw Object.assign(new Error('You do not have permission to edit this ticket.'), {
      status: 403, code: 'TICKET_EDIT_FORBIDDEN',
    });
  }

  // Platform staff. `tickets.manage` bypasses the ownership lock — the
  // Administrator privilege for editing any ticket in scope. Everyone else keeps
  // the owner-based rule and still needs the `tickets.write` IAM permission (the
  // router re-checks it before this runs; keeping it here too makes the lock
  // self-contained).
  if (req.user.permissions.has('tickets.manage')) return;
  const owned = core.reporterId === me.id || core.assigneeId === me.id;
  if (owned && req.user.permissions.has('tickets.write')) return;
  throw Object.assign(new Error('You do not have permission to edit this ticket.'), {
    status: 403, code: 'TICKET_EDIT_FORBIDDEN',
  });
}

/**
 * Write a ticket action to the PLATFORM audit log.
 *
 * Lives in the controller because AuditLog needs main-database ids (`req.user`),
 * while the service layer deals only in ticket-store ids from another database —
 * `customerId` is the ACTING user's org for exactly that reason.
 *
 * Called AFTER the mutation succeeds: lib/audit.ts is blocking by design, and
 * logging first would leave rows for changes that never happened.
 *
 * The per-ticket `Activities` feed still records the fine-grained history; this is
 * the copy that survives the ticket being deleted.
 */
const auditTicket = (
  req: Request,
  action: AuditAction,
  ticket: { id: string; ticketNumber: string },
  metadata: Record<string, unknown> = {},
) => audit({
  action,
  performedById: req.user.userId,
  customerId: req.user.customerId,
  targetId: ticket.id,
  metadata: { ticketNumber: ticket.ticketNumber, ...metadata },
});

// Synthetic assignee that routes a new ticket to the platform administrators
// Synthetic assignee for the org-admin New Ticket form (auto-escalation) instead of
// a person. It renders as "Banihal Support" in the dropdown — the platform's support
// team — and the client translates selecting it into { escalateToAdministrators: true }
// on submit. Kept in sync with the same id in client/src/app/ticketing/shared.tsx.
export const ESCALATE_ADMINS_ID = '__escalate_admins__';

// A member's ticket goes straight to their organization's admin (members get no
// Assignee field), so no org ticket is ever created unassigned. The longest-standing
// ORG_ADMIN takes it; bridging gives them a ticket-store row if they have none yet.
async function orgAdminAssignee(b2bCustomerId: string): Promise<string> {
  const admin = await prisma.user.findFirst({ where: { customerId: b2bCustomerId, role: 'ORG_ADMIN' }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  if (!admin) throw Object.assign(new Error('Your organization has no admin to receive this ticket. Contact Banihal Technologies.'), { status: 409, code: 'NO_ORG_ADMIN' });
  return (await resolveTicketActor(admin.id, 'ORG_ADMIN')).id;
}

// Member dashboard tiles: org total, org open, and tickets the caller raised.
export async function ticketSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const me = await actor(req);
    res.json(await service.ticketSummary(req.user.customerId, me.id));
  } catch (err) { next(err); }
}

export async function listTickets(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = ListTicketsSchema.parse(req.query);
    const me = input.mine ? await actor(req) : null;
    // Tenant scope: non-admins only ever see their own / their org's tickets.
    const scope = await service.ticketAccessScope(req.user);
    const tickets = await service.listTickets({
      ...(input.status ? { status: input.status } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.type ? { type: input.type } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.assigneeId ? { assigneeId: input.assigneeId } : {}),
      ...(input.escalatedOnly ? { escalatedOnly: true } : {}),
      ...(input.search ? { search: input.search } : {}),
      ...(me ? { mineUserId: me.id } : {}),
      ...(scope ? { reporterOrAssigneeIn: scope } : {}),
    });
    res.json({ tickets });
  } catch (err) { next(err); }
}

export async function getTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const scope = await service.ticketAccessScope(req.user);
    await service.assertTicketAccess(scope, req.params['id']!);
    let ticket = await service.getTicket(req.params['id']!);
    if (!ticket) { res.status(404).json({ error: 'Ticket not found', code: 'NOT_FOUND' }); return; }

    // Claim-on-open: the first ORG_ADMIN who opens a member-created ticket with the
    // pending:org-admin label takes it. "Opening" here is the ticket detail view —
    // the same request the ticket's notification deep-links to — so clicking the
    // notification (or the ticket itself) carries out the auto-assignment.
    if (req.user.role === 'ORG_ADMIN' && ticket.assignee === null && ticket.labels.includes('pending:org-admin')) {
      const me = await actor(req);
      ticket = (await service.claimPendingOrgAdminTicket(me.id, ticket.id)) ?? ticket;
    }

    res.json(ticket);
  } catch (err) { next(err); }
}

export async function createTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = CreateTicketSchema.parse(req.body);
    // Client, its email + contact person are ADMINISTRATOR-only fields (the admin store's
    // New Ticket form is the only surface that offers them). Silently drop them for every
    // other role rather than 403 — no org-level client sends them, so a rejection could
    // only ever come from a hand-rolled request trying to pick another org's client.
    const roleInput = req.user.role === 'ADMINISTRATOR'
      ? parsed
      : { ...parsed, customerId: undefined, contactPerson: undefined, customerEmail: undefined };
    // Reserved labels (src:, escalated, pending:…) are system state, never user input.
    const input = roleInput.labels ? { ...roleInput, labels: userLabels(roleInput.labels) } : roleInput;
    const me = await actor(req);

    // Org admin picked "Banihal Support" as the assignee: create the
    // ticket in the org store UNASSIGNED, then auto-escalate it to the platform
    // administrators' store. Restricted to ORG_ADMIN (regular users never get the
    // option, and this is the server-side guard).
    if (input.escalateToAdministrators) {
      if (req.user.role !== 'ORG_ADMIN' || !(await orgPermissionsFor(req.user.userId)).includes('tickets.escalate')) {
        throw Object.assign(
          new Error('Your account can’t escalate tickets to Banihal Support.'),
          { status: 403, code: 'FORBIDDEN' },
        );
      }
      if (!(await getAssigneeSettings(req.user.customerId!)).escalateOption) {
        throw Object.assign(new Error('Escalating on creation is turned off for your organization.'), { status: 403, code: 'ASSIGNEE_OPTION_DISABLED' });
      }
      // The org-side copy stays with the org admin who raised it, never unassigned.
      const ticket = await service.createTicket(me.id, { ...input, assigneeId: me.id }, req.user.customerId, req.user.role);
      await auditTicket(req, 'TICKET_CREATED', ticket);
      await escalation.escalateTicket(req.user.userId, req.user.role, ticket.id);
      // Two rows on purpose: the ticket was raised AND routed to the platform team.
      await auditTicket(req, 'TICKET_ESCALATED', ticket, { auto: true });
      res.status(201).json(ticket);
      return;
    }

    let assigneeId = input.assigneeId;
    if (req.user.role === 'USER' && !assigneeId) assigneeId = await orgAdminAssignee(req.user.customerId);
    else await assertOrgAssignee(req, assigneeId);
    // The assignee is notified by the service's normal "assigned to you" path.
    const ticket = await service.createTicket(me.id, { ...input, assigneeId }, req.user.customerId, req.user.role);
    await auditTicket(req, 'TICKET_CREATED', ticket);
    res.status(201).json(ticket);
  } catch (err) { next(err); }
}

export async function updateTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = UpdateTicketSchema.parse(req.body);
    const scope = await service.ticketAccessScope(req.user);
    await service.assertTicketAccess(scope, req.params['id']!);
    const me = await actor(req);
    const core = await db.getTicketCore(req.params['id']!);
    if (!core) throw notFound('Ticket');
    await assertCanEditTicket(req, core);
    if (input.assigneeId !== undefined && input.assigneeId !== core.assigneeId) await assertOrgAssignee(req, input.assigneeId);
    // `labels` replaces the whole set: keep the system's labels, take only the user's own.
    const patch = input.labels
      ? { ...input, labels: [...(core.labels ?? []).filter(isReservedLabel), ...userLabels(input.labels)] }
      : input;
    const ticket = await service.updateTicket(me.id, req.params['id']!, patch, service.projectOwnerFor(req.user));
    if (input.status !== undefined && input.status !== core.status) {
      emitDecisionWebhookNext(ticket, req.user.customerId);
    }
    await auditTicket(req, 'TICKET_UPDATED', ticket, { fields: Object.keys(input) });
    res.json(ticket);
  } catch (err) { next(err); }
}

export async function listProjects(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // Keyed by owner: each org's list differs (own + shared); invalidate('projects') clears all by prefix.
    const owner = service.projectOwnerFor(req.user);
    res.json({ projects: await cached(cacheKey('projects', owner ?? 'all'), TTL.reference, () => service.listProjects(owner)) });
  } catch (err) { next(err); }
}

export async function createProject(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = CreateProjectSchema.parse(req.body);
    const me = await actor(req);
    const project = await service.createProject(me.id, input, service.projectOwnerFor(req.user));
    await invalidate('projects');
    res.status(201).json(project);
  } catch (err) { next(err); }
}

export async function updateProject(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = UpdateProjectSchema.parse(req.body);
    const project = await service.updateProject(req.params['id']!, input, service.projectOwnerFor(req.user));
    await invalidate('projects');
    res.json(project);
  } catch (err) { next(err); }
}

/**
 * Delete a project. If it holds tickets those are NOT destroyed — they are moved to
 * the hidden "Retained tickets" project (compliance records are never deletable) —
 * and the report below records how many were retained.
 *
 * The confirmation travels as `?confirm=<exact project name>` rather than a body:
 * DELETE bodies are unevenly supported by proxies and clients, and a query param is
 * visible in the access log, which is the right place for a record of a destructive
 * call. The service re-checks it — this handler does not decide anything.
 */
export async function deleteProject(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const confirm = typeof req.query['confirm'] === 'string' ? req.query['confirm'] : '';
    const id = req.params['id']!;
    const report = await service.deleteProject(id, confirm, service.projectOwnerFor(req.user));
    // Tickets keep their own Activities history when they are relocated to the
    // retained bucket; this row in the main database is the only record that their
    // original project ever existed. `retained` tells the story on the line below.
    await audit({
      action: 'PROJECT_DELETED',
      performedById: req.user.userId,
      customerId: req.user.customerId,
      targetId: id,
      metadata: { project: report.name, tickets: report.tickets, attachments: report.attachments, retained: report.retained },
    });
    // Without this the deleted project keeps coming back from the 60s reference cache
    // and stays selectable in the New Ticket form — where picking it 404s the submit.
    await invalidate('projects');
    res.status(204).end();
  } catch (err) { next(err); }
}

export async function listSlas(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const customerId = req.user.role === 'ADMINISTRATOR' ? undefined : req.user.customerId;
    res.json({ slas: await service.listSlas(customerId) });
  } catch (err) { next(err); }
}

export async function createSla(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.status(201).json(await service.createSla(CreateSlaSchema.parse(req.body))); } catch (err) { next(err); }
}

export async function updateSla(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json(await service.updateSla(req.params['id']!, CreateSlaSchema.partial().parse(req.body))); } catch (err) { next(err); }
}

export async function deleteSla(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { await service.deleteSla(req.params['id']!); res.status(204).end(); } catch (err) { next(err); }
}

// Org store's pool is the caller's OWN organization's staff (listOrgStaff) —
// NEVER the global roster: the shared store spans every tenant and the old
// listStaff() call offered one org's people to another (a cross-org leak).
// ORG_ADMINs additionally get a synthetic "Banihal Support" escalate option at
// the top; regular users never see it. The cache key carries role AND org id,
// or a warm entry from org A would be served to org B.
// Also the server-side allowlist for org assignments (assertOrgAssignee).
function orgAssigneePool(req: Request): Promise<Array<{ id: string; name: string; email: string; role: string; title?: string }>> {
  return cached(cacheKey('assignees', req.user.role, req.user.customerId ?? 'none'), TTL.reference, async () => {
    const staff = req.user.customerId ? await db.listOrgStaff(req.user.customerId) : [];
    if (req.user.role !== 'ORG_ADMIN') return staff;
    // Platform administrators decide, per organisation, what an org admin may pick.
    const rules = await getAssigneeSettings(req.user.customerId!);
    return [
      ...(rules.escalateOption ? [{ id: ESCALATE_ADMINS_ID, name: 'Banihal Support', email: '', role: 'ADMINISTRATOR' }] : []),
      ...dropHiddenStaff(staff, rules),
    ];
  });
}

// Org tickets always have an assignee, and only someone from the caller's own pool.
// Without this a member could hand a ticket to a platform administrator (escalating
// around the org admin) or to another org's user by posting a raw ticket-store id.
async function assertOrgAssignee(req: Request, assigneeId: string | null | undefined): Promise<void> {
  if (req.user.role === 'ADMINISTRATOR') return;
  if (!assigneeId) throw Object.assign(new Error('Choose an assignee for the ticket.'), { status: 400, code: 'ASSIGNEE_REQUIRED' });
  if (assigneeId === (await actor(req)).id) return; // yourself is always allowed
  const pool = await orgAssigneePool(req);
  if (assigneeId === ESCALATE_ADMINS_ID || !pool.some((p) => p.id === assigneeId)) {
    throw Object.assign(new Error('You can only assign tickets to people in your organization.'), { status: 403, code: 'ASSIGNEE_NOT_ALLOWED' });
  }
}

export async function listAssignees(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // Admin store's assignee pool is the platform administrators (bridged).
    if (req.user.role === 'ADMINISTRATOR') {
      res.json({ assignees: await cached(cacheKey('assignees', 'admin'), TTL.reference, () => listAdminAssignees()) });
      return;
    }
    let pool = await orgAssigneePool(req);
    // The "Banihal Support" option also needs the escalation permission (org switch).
    const canEscalate = req.user.role === 'ORG_ADMIN' && (await orgPermissionsFor(req.user.userId)).includes('tickets.escalate');
    if (!canEscalate) pool = pool.filter((p) => p.id !== ESCALATE_ADMINS_ID);
    // The caller can always take their own ticket, even if the cached pool predates
    // their ticket-store row or the platform hid them from the list.
    const me = await actor(req);
    if (!pool.some((p) => p.id === me.id)) {
      const self = await prisma.user.findUnique({ where: { id: req.user.userId }, select: { name: true, email: true, orgRole: { select: { name: true } } } });
      const title = req.user.role === 'ORG_ADMIN' ? 'Org admin' : self?.orgRole?.name ?? 'Member';
      if (self) pool = [...pool, { id: me.id, name: self.name, email: self.email, role: me.role, title }];
    }
    res.json({ assignees: pool });
  } catch (err) { next(err); }
}

// Client pool for the admin New Ticket form. ADMINISTRATOR-only at the route, so this
// always reads the isolated admin store — an org caller can never enumerate clients.
export async function listCustomers(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ customers: await db.listCustomers() }); } catch (err) { next(err); }
}

// Mention candidates for the @ picker — PLATFORM USERS ONLY (both stores). Filtered
// downstream by the platform email join, so this never leaks native ticketing staff.
// Org callers may only @mention people in their own organization. The shared store
// spans every tenant, so the platform-wide list handed every org's names and emails
// to any member, and let them notify another org's users.
function orgMentionPool(req: Request): Promise<Array<{ id: string; name: string; email: string }>> {
  return cached(cacheKey('mention-candidates', 'org', req.user.customerId), TTL.reference, async () =>
    (await db.listOrgStaff(req.user.customerId)).map(({ id, name, email }) => ({ id, name, email })));
}

export async function listMentionCandidates(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const candidates = req.user.role === 'ADMINISTRATOR'
      ? await cached(cacheKey('mention-candidates'), TTL.reference, () => listPlatformMentionCandidates())
      : await orgMentionPool(req);
    res.json({ candidates });
  } catch (err) { next(err); }
}

// ─── Cached aggregate reads ──────────────────────────────────────────────────
// The four handlers below run full-table scans over Tickets and are polled on
// 15-60s timers by every open dashboard, so each connected admin was triggering
// their own scan on every tick.
//
// They are cached at the CONTROLLER, deliberately, rather than around the queries
// they wrap. The queries return Prisma rows carrying `Date` objects, and the
// aggregators do arithmetic on them — a JSON round-trip through Redis would hand
// back ISO strings and turn that arithmetic into NaN, silently. What is cached
// here is the value about to be `res.json()`d, so it is JSON-safe by construction.
//
// `cacheKey` folds in the active ticket-DB scope, which is what keeps the shared
// and admin stores from ever serving each other's rows.
//
// THE STORE IS NOT THE WHOLE TENANT BOUNDARY. b2b_ticket is shared by every client
// organization, so all four also need the caller's ticketAccessScope on the QUERY and
// their organization in the cache KEY. Both halves are load-bearing: scoping only the
// query still lets two org admins in different organizations share one Redis entry,
// and keying only the cache still reads every org's rows on a miss. Until this was
// added, an ORG_ADMIN's stats, analytics, dashboard and report all counted every other
// organization's tickets.

/**
 * The cache-key discriminator for the caller's tenant.
 *
 * Derived from the SCOPE, not from req.user directly: a null scope means "the whole
 * store" (an administrator in the isolated admin store), and every such caller must
 * share one entry — keying those by customerId would give each administrator their own
 * copy of an identical payload.
 */
const cacheTenant = (req: Request, scope: string[] | null): string =>
  scope === null ? 'all' : req.user.customerId;

export async function getStats(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const scope = await service.ticketAccessScope(req.user);
    res.json(await cached(cacheKey('stats', cacheTenant(req, scope)), TTL.dashboard, () => service.getStats(scope)));
  } catch (err) { next(err); }
}

// Every panel of the ops dashboard in one payload, scoped to the caller's store AND
// their organization within it; the arithmetic runs in dashboardAggregate.
export async function dashboardOverview(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // The per-user grid is a second pass over every ticket and only the ORG_ADMIN
    // view renders it, so a platform admin does not pay for a panel they never see.
    // It also changes the payload, so it has to be part of the cache key.
    const withUsers = req.query['users'] === 'true';
    const scope = await service.ticketAccessScope(req.user);
    res.json(await cached(
      cacheKey('dashboard', cacheTenant(req, scope), withUsers),
      TTL.dashboard,
      // `new Date()` moves inside the miss path: cached under the timestamp the
      // aggregate was computed with, which is what the TTL already bounds.
      async () => aggregate(await db.dashboardFeed(scope), new Date(), withUsers),
    ));
  } catch (err) { next(err); }
}

export async function getAnalytics(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const scope = await service.ticketAccessScope(req.user);
    res.json(await cached(cacheKey('analytics', cacheTenant(req, scope)), TTL.dashboard, () => service.getAnalytics(scope)));
  } catch (err) { next(err); }
}

export async function getReport(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = ReportSchema.parse(req.query);
    // Client-wise and SLA-breach reports are platform views.
    if (req.user.role !== 'ADMINISTRATOR' && input.type !== 'overall' && input.type !== 'assignee') {
      res.status(403).json({ error: 'Report type not available', code: 'REPORT_TYPE_FORBIDDEN' });
      return;
    }
    const scope = await service.ticketAccessScope(req.user);
    // Every filter is part of the identity of the result, so every filter is part of
    // the key — a missing one serves another client's report from a warm entry. The
    // merged-id list is sorted so the same client always composes the same key.
    res.json(await cached(
      cacheKey(
        'report', cacheTenant(req, scope), input.type,
        input.customerId.slice().sort().join(',') || '', input.assigneeId ?? '',
        input.from?.toISOString() ?? '', input.to?.toISOString() ?? '',
      ),
      TTL.dashboard,
      () => service.getReport(input, scope),
    ));
  } catch (err) { next(err); }
}

export async function getAlerts(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const since = String(req.query['since'] ?? '');
    if (!since) { res.status(400).json({ error: 'since is required', code: 'BAD_REQUEST' }); return; }
    const me = await actor(req);
    const scope = await service.ticketAccessScope(req.user);
    const tickets = await service.getNewTickets(since, me.id, scope);
    res.json({ tickets, now: new Date().toISOString() });
  } catch (err) { next(err); }
}

// ─── Collaboration ───────────────────────────────────────────────────────────
// Every ticket-scoped surface first verifies the caller may access the ticket
// (tenant-scoped by the bridged reporter/assignee) — otherwise 404.
export async function getComments(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await service.assertTicketAccess(await service.ticketAccessScope(req.user), req.params['id']!);
    res.json({ comments: await service.listComments(req.params['id']!) });
  } catch (err) { next(err); }
}
export async function addComment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { content, mentions: requested } = AddCommentSchema.parse(req.body);
    await service.assertTicketAccess(await service.ticketAccessScope(req.user), req.params['id']!);
    let mentions = requested ?? [];
    if (req.user.role !== 'ADMINISTRATOR' && mentions.length) {
      const allowed = new Set((await orgMentionPool(req)).map((c) => c.id));
      mentions = mentions.filter((id) => allowed.has(id)); // never notify another org
    }
    const me = await actor(req);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    // actorB2bUserId is carried down because a Notification records who caused it
    // in MAIN-database ids, while everything else on this path is ticket-store ids.
    const comments = await service.addComment(me.id, req.params['id']!, content, files, {
      mentions,
      actorB2bUserId: req.user.userId,
    });
    res.status(201).json({ comments });
  } catch (err) { next(err); }
}
export async function getActivity(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await service.assertTicketAccess(await service.ticketAccessScope(req.user), req.params['id']!);
    res.json({ activity: await service.listActivities(req.params['id']!) });
  } catch (err) { next(err); }
}
export async function getTicketPath(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await service.assertTicketAccess(await service.ticketAccessScope(req.user), req.params['id']!);
    res.json({ path: await readTicketPath(req.params['id']!) });
  } catch (err) { next(err); }
}
/**
 * Cross-ticket activity feed — the Activity Log tab.
 *
 * Scoped twice over, and both matter: the router already pinned the STORE
 * (b2b_ticketing_admin for platform staff, b2b_ticket for everyone else), and
 * ticketAccessScope narrows within the shared store to the caller's own
 * organization. Skipping the second would hand an ORG_ADMIN every other client's
 * activity, since the client store is shared across organizations.
 *
 * Deliberately NOT cached: a log served from a 60s cache is worse than no log.
 */
export async function activityFeed(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = ActivityFeedSchema.parse(req.query);
    const scope = await service.ticketAccessScope(req.user);
    const { items, nextCursor } = await db.listActivityFeed({
      ...(input.type ? { type: input.type } : {}),
      ...(input.ticketId ? { ticketId: input.ticketId } : {}),
      ...(input.from ? { from: input.from } : {}),
      ...(input.to ? { to: input.to } : {}),
      ...(input.search ? { search: input.search } : {}),
      ...(input.cursor ? { cursor: input.cursor } : {}),
      limit: input.limit,
      scope,
    });
    res.json({ activity: items, nextCursor });
  } catch (err) { next(err); }
}

export async function getTicketAttachments(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await service.assertTicketAccess(await service.ticketAccessScope(req.user), req.params['id']!);
    res.json({ attachments: await service.listTicketAttachments(req.params['id']!) });
  } catch (err) { next(err); }
}
export async function uploadTicketAttachments(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await service.assertTicketAccess(await service.ticketAccessScope(req.user), req.params['id']!);
    const me = await actor(req);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) { res.status(400).json({ error: 'No files uploaded', code: 'BAD_REQUEST' }); return; }
    res.status(201).json({ attachments: await service.addTicketAttachments(me.id, req.params['id']!, files) });
  } catch (err) { next(err); }
}
export async function downloadAttachment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await service.assertAttachmentAccess(await service.ticketAccessScope(req.user), req.params['id']!);
    const file = await service.getAttachmentFile(req.params['id']!);
    // Serve by stored basename under a fixed root rather than by the absolute
    // `path` column: express then refuses to resolve outside UPLOAD_DIR, so a
    // tampered or legacy path row cannot reach an arbitrary file on the box.
    const name = file?.filename ?? (file?.path ? path.basename(file.path) : null);
    if (!name) { res.status(404).json({ error: 'Attachment not found', code: 'NOT_FOUND' }); return; }

    // Only the four types verified on upload are echoed back; anything else is
    // opaque bytes the browser must not try to render. nosniff stops it
    // second-guessing that, and the sandbox CSP neuters the response if it does.
    const type = SERVEABLE_TYPES.has(file?.mimeType ?? '') ? file!.mimeType! : 'application/octet-stream';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

    // ?inline=1 serves the bytes for rendering in the page (<img src>) instead of
    // forcing a download — same access check either way. An unverifiable type is
    // never rendered inline, only attached.
    if (!(req.query['inline'] && type !== 'application/octet-stream')) {
      // Sets Content-Disposition with the original name properly quoted/encoded.
      res.attachment(file?.originalName ?? 'attachment');
    }
    res.type(type); // after attachment(), which would otherwise derive it from that name
    res.sendFile(path.basename(name), { root: UPLOAD_DIR, dotfiles: 'deny' }, (err) => {
      if (err) next(err);
    });
  } catch (err) { next(err); }
}
export async function getWatchers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await service.assertTicketAccess(await service.ticketAccessScope(req.user), req.params['id']!);
    res.json({ watchers: await service.listWatchers(req.params['id']!) });
  } catch (err) { next(err); }
}
export async function watchTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await service.assertTicketAccess(await service.ticketAccessScope(req.user), req.params['id']!);
    const me = await actor(req); await service.watch(req.params['id']!, me.id); res.status(204).end();
  } catch (err) { next(err); }
}
export async function unwatchTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await service.assertTicketAccess(await service.ticketAccessScope(req.user), req.params['id']!);
    const me = await actor(req); await service.unwatch(req.params['id']!, me.id); res.status(204).end();
  } catch (err) { next(err); }
}

// ─── Escalation: ORG_ADMIN/ADMINISTRATOR copies a b2b_ticket ticket into the
//     administrators' store (b2b_ticketing_admin, same 14-table schema). ───────
export async function escalateTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // The source lives in the caller's (default) store — verify org access first.
    await service.assertTicketAccess(await service.ticketAccessScope(req.user), req.params['id']!);
    const escalated = await escalation.escalateTicket(req.user.userId, req.user.role, req.params['id']!);
    // escalateTicket answers { escalated, ticketNumber } — the id is the one we asked for.
    await auditTicket(req, 'TICKET_ESCALATED', { id: req.params['id']!, ticketNumber: escalated.ticketNumber });
    res.status(201).json(escalated);
  } catch (err) { next(err); }
}

// ─── Approval flow ─────────────────────────────────────────────────────────────
export async function approveTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const scope = await service.ticketAccessScope(req.user);
    await service.assertTicketAccess(scope, req.params['id']!);
    const me = await actor(req);
    const ticket = await service.approveTicket(req.params['id']!, me.id);
    await auditTicket(req, 'TICKET_APPROVED', ticket);
    emitDecisionWebhookNext(ticket, req.user.customerId);
    res.json(ticket);
  } catch (err) { next(err); }
}

export async function declineTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const scope = await service.ticketAccessScope(req.user);
    await service.assertTicketAccess(scope, req.params['id']!);
    const me = await actor(req);
    const ticket = await service.declineTicket(req.params['id']!, me.id, req.body?.reason ?? null);
    await auditTicket(req, 'TICKET_DECLINED', ticket);
    emitDecisionWebhookNext(ticket, req.user.customerId);
    res.json(ticket);
  } catch (err) { next(err); }
}

// A decision made OUTSIDE the external API (platform UI) is still a status
// change the org's webhook consumers care about. Only the shared default store
// has consumers — the admin store is platform-internal ticketing.
function emitDecisionWebhookNext(ticket: TicketDTO, orgCustomerId: string): void {
  if (getTicketDbScope() !== 'default') return;
  void emitOrgTicketEvent({ customerId: orgCustomerId, type: 'ticket.status_changed', ticket }).catch(() => undefined);
}

// ─── Notifications ───────────────────────────────────────────────────────────
// Every role: updates on the tickets they reported.
export async function myUpdates(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const since = String(req.query['since'] ?? new Date().toISOString());
    const me = await actor(req);
    res.json({ updates: await service.getMyTicketUpdates(me.id, since), now: new Date().toISOString() });
  } catch (err) { next(err); }
}

// ADMINISTRATOR: new escalated tickets in the admin store (notify-all source).
export async function escalationAlerts(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const since = String(req.query['since'] ?? new Date().toISOString());
    const me = await actor(req);
    res.json({ tickets: await service.getEscalationAlerts(since, me.id), now: new Date().toISOString() });
  } catch (err) { next(err); }
}

// ADMINISTRATOR: first-wins claim of an escalated ticket → self-assign.
export async function claimTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const me = await actor(req);
    const claimed = await service.claimTicket(me.id, req.params['id']!);
    await auditTicket(req, 'TICKET_CLAIMED', claimed);
    res.json(claimed);
  } catch (err) { next(err); }
}

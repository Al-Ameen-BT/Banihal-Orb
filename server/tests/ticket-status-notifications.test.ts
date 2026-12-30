import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock env-dependent modules so these unit tests run without a live Postgres instance.
process.env['DATABASE_URL'] ||= 'postgresql://test:test@localhost:5432/b2b_test';
process.env['CHAT_DATABASE_URL'] ||= 'postgresql://test:test@localhost:5432/chat_test';
process.env['TICKETING_DATABASE_URL'] ||= 'postgresql://test:test@localhost:5432/ticketing_test';
process.env['ADMIN_TICKETING_DATABASE_URL'] ||= 'postgresql://test:test@localhost:5432/admin_test';
process.env['TICKET_DATABASE_URL'] ||= 'postgresql://test:test@localhost:5432/ticket_test';
process.env['JWT_ACCESS_SECRET'] ||= 'test-access-secret-at-least-32-characters-long';
process.env['IMPERSONATION_SECRET'] ||= 'test-impersonation-secret-at-least-32-chars';

const notifyMock = vi.fn().mockResolvedValue(undefined);
vi.mock('../src/modules/notifications/notifications.service', () => ({
  notify: (...args: unknown[]) => notifyMock(...args),
}));

const createCommentMock = vi.fn();
const listWatchersMock = vi.fn().mockResolvedValue([]);
const writeActivityMock = vi.fn().mockResolvedValue(undefined);
const updateTicketRowMock = vi.fn().mockResolvedValue(undefined);
const getTicketByIdMock = vi.fn();
vi.mock('../src/modules/ticketing/ticketing.client', () => ({
  BOT_EMAIL_DOMAIN: '@bot.banihalorb.local',
  listWatchers: (...args: unknown[]) => listWatchersMock(...args),
  writeActivity: (...args: unknown[]) => writeActivityMock(...args),
  getTicketById: (...args: unknown[]) => getTicketByIdMock(...args),
  getOrCreateUserByEmail: vi.fn().mockResolvedValue('default-support-user'),
  createComment: (...args: unknown[]) => createCommentMock(...args),
  addCommentAttachment: vi.fn(),
  updateTicketRow: (...args: unknown[]) => updateTicketRowMock(...args),
  getUserName: vi.fn().mockResolvedValue('Alice'),
}));

const resolveB2bIdentityMock = vi.fn();
const resolveTicketActorMock = vi.fn();
const statusMailMock = vi.fn().mockResolvedValue(undefined);
const ticketMailMock = vi.fn().mockResolvedValue(undefined);
vi.mock('../src/modules/mail/mail.service', () => ({
  sendTicketEmail: (...args: unknown[]) => ticketMailMock(...args),
  sendTicketStatusEmail: (...args: unknown[]) => statusMailMock(...args),
}));

vi.mock('../src/modules/ticketing/identity', () => ({
  resolveB2bIdentity: (...args: unknown[]) => resolveB2bIdentityMock(...args),
  resolveTicketActor: (...args: unknown[]) => resolveTicketActorMock(...args),
}));

const findUniqueTicketMock = vi.fn();
const findFirstTicketMock = vi.fn();
const findUniqueUserMock = vi.fn();
let currentScope: 'default' | 'admin' = 'default';

vi.mock('../src/config/ticketDatabase', () => ({
  getTicketDbScope: () => currentScope,
  runWithTicketDb: async <T>(scope: 'default' | 'admin', fn: () => Promise<T> | T): Promise<T> => {
    const prev = currentScope;
    currentScope = scope;
    try {
      return await fn();
    } finally {
      currentScope = prev;
    }
  },
  getTicketDb: () => ({
    tickets: {
      findUnique: (...args: unknown[]) => findUniqueTicketMock(...args),
      findFirst: (...args: unknown[]) => findFirstTicketMock(...args),
    },
    users: {
      findUnique: (...args: unknown[]) => findUniqueUserMock(...args),
    },
  }),
}));

const accountMock = vi.fn().mockResolvedValue(null);
vi.mock('../src/config/database', () => ({
  prisma: {
    user: { findUnique: (...args: unknown[]) => accountMock(...args) },
  },
  customerContext: { exit: (fn: () => unknown) => fn() },
}));

const { notifyTicketAssigned, notifyTicketStatusChanged, notifyTicketCommented, mailOptionalContactOnCreate } = await import(
  '../src/modules/ticketing/services/ticketNotify'
);
const { mirrorStatusUpdate, mirrorComment } = await import(
  '../src/modules/ticketing/services/escalationMirror'
);

const baseTicket = {
  id: 'tkt-1',
  ticketNumber: 'TKT-ACME-001',
  title: 'VPN gateway unreachable',
  description: 'Timeout on tunnel',
  type: 'incident',
  priority: 'high',
  status: 'in_progress',
  projectId: 'proj-1',
  projectName: 'Network Ops',
  reporter: { id: 'tk-reporter', name: 'Alice', email: 'alice@acme.test' },
  assignee: { id: 'tk-assignee', name: 'Bob', email: 'bob@acme.test' },
  customer: null,
  storyPoints: null,
  dueDate: null,
  labels: [],
  branch: null,
  onSiteSupportRequired: false,
  resolvedMethods: null,
  reasonForDelay: null,
  sla: null,
  resolvedAt: null,
  pausedTime: null,
  totalPausedTime: 0,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

beforeEach(() => {
  notifyMock.mockClear();
  createCommentMock.mockReset();
  listWatchersMock.mockReset().mockResolvedValue([]);
  writeActivityMock.mockClear();
  updateTicketRowMock.mockClear();
  getTicketByIdMock.mockReset();
  resolveB2bIdentityMock.mockReset();
  resolveTicketActorMock.mockReset();
  findUniqueTicketMock.mockReset();
  findFirstTicketMock.mockReset();
  findUniqueUserMock.mockReset();
  statusMailMock.mockClear();
  ticketMailMock.mockClear();
  accountMock.mockReset().mockResolvedValue(null);
  currentScope = 'default';
});

describe('escalation pairing', () => {
  it('ignores a src: label on a shared-store ticket, so a comment cannot land on another ticket', async () => {
    currentScope = 'default';
    findUniqueTicketMock.mockResolvedValue({ ticketNumber: 'TKT-EVIL-001', labels: ['src:TKT-VICTIM-001'] });
    await mirrorComment('evil-ticket', 'evil-user', 'hello');
    expect(createCommentMock).not.toHaveBeenCalled();
  });
});

describe('ticket status & assignment notifications', () => {
  it('mails the optional contact when the ticket is created, and no one when there is none', () => {
    ticketMailMock.mockClear();
    mailOptionalContactOnCreate({ ...baseTicket, optionalContactEmail: 'c@acme.test' } as never);
    expect(ticketMailMock).toHaveBeenCalledWith('c@acme.test', expect.objectContaining({
      subject: '[TKT-ACME-001] Ticket received',
      ticketId: 'tkt-1',
    }));
    ticketMailMock.mockClear();
    mailOptionalContactOnCreate({ ...baseTicket, optionalContactEmail: null } as never);
    expect(ticketMailMock).not.toHaveBeenCalled();
  });

  it('mails the optional contact even when the actor is the only person on the ticket', async () => {
    resolveB2bIdentityMock.mockResolvedValue(null);
    await notifyTicketStatusChanged({
      ticket: { ...baseTicket, assignee: null, optionalContactEmail: 'c@acme.test' } as never,
      oldStatus: 'todo',
      newStatus: 'in_progress',
      actorTicketUserId: baseTicket.reporter.id,
    });
    expect(statusMailMock).toHaveBeenCalledWith('c@acme.test', expect.objectContaining({ newStatus: 'In Progress' }));
  });

  it('writes a durable Notification via notify() on ticket assignment', async () => {
    resolveB2bIdentityMock.mockImplementation(async (id: string) => {
      if (id === 'tk-assignee') return { userId: 'b2b-bob', tenantId: 'org-acme' };
      if (id === 'tk-actor') return { userId: 'b2b-admin', tenantId: 'org-acme' };
      return null;
    });

    await notifyTicketAssigned({
      ticket: baseTicket as never,
      assigneeTicketUserId: 'tk-assignee',
      actorTicketUserId: 'tk-actor',
    });

    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'b2b-bob',
      customerId: 'org-acme',
      kind: 'ticket_assigned',
      title: 'TKT-ACME-001 assigned to you',
      url: '/ticketing?ticket=tkt-1',
      actorId: 'b2b-admin',
      entityId: 'tkt-1',
    }));
  });

  it('notifies reporter, assignee, and watchers on status change, deduplicated and excluding actor', async () => {
    listWatchersMock.mockResolvedValue([
      { id: 'tk-watcher', name: 'Carol', email: 'carol@acme.test' },
      { id: 'tk-reporter', name: 'Alice', email: 'alice@acme.test' }, // duplicate of reporter
    ]);
    resolveB2bIdentityMock.mockImplementation(async (id: string) => {
      if (id === 'tk-reporter') return { userId: 'b2b-alice', tenantId: 'org-acme' };
      if (id === 'tk-assignee') return { userId: 'b2b-bob', tenantId: 'org-acme' };
      if (id === 'tk-watcher') return { userId: 'b2b-carol', tenantId: 'org-acme' };
      return null;
    });

    await notifyTicketStatusChanged({
      ticket: baseTicket as never,
      oldStatus: 'todo',
      newStatus: 'in_progress',
      actorTicketUserId: 'tk-assignee', // Bob made the change, so Bob is excluded
    });

    expect(notifyMock).toHaveBeenCalledTimes(2);
    const recipients = notifyMock.mock.calls.map((c) => (c[0] as { userId: string }).userId).sort();
    expect(recipients).toEqual(['b2b-alice', 'b2b-carol']);
    expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'ticket_status_changed',
      title: 'TKT-ACME-001 status → In Progress',
      url: '/ticketing?ticket=tkt-1',
      actorId: 'b2b-bob',
    }));
  });

  it('mirrors platform admin status updates on escalated tickets back to org notifications', async () => {
    currentScope = 'admin';
    // Admin copy has src:TKT-ACME-001
    findUniqueTicketMock
      .mockResolvedValueOnce({ ticketNumber: 'TKT-ACME-009', labels: ['escalated', 'src:TKT-ACME-001'] })
      // Source lookup in default store
      .mockResolvedValueOnce({ id: 'tkt-1', reporterId: 'tk-reporter' });

    resolveB2bIdentityMock.mockImplementation(async (id: string) => {
      if (id === 'adm-actor') return { userId: 'b2b-platform-admin', tenantId: 'org-platform' };
      if (id === 'tk-reporter') return { userId: 'b2b-alice', tenantId: 'org-acme' };
      if (id === 'tk-assignee') return { userId: 'b2b-org-admin', tenantId: 'org-acme' };
      return null;
    });
    findUniqueUserMock.mockResolvedValue({
      email: 'support@banihal.test',
      firstName: 'Banihal',
      lastName: 'Support',
      role: 'admin',
    });
    getTicketByIdMock.mockResolvedValue(baseTicket);

    await mirrorStatusUpdate('adm-tkt-9', 'adm-actor', 'in_progress', 'completed');

    expect(updateTicketRowMock).toHaveBeenCalledWith('tkt-1', expect.objectContaining({
      status: 'completed',
    }));
    expect(writeActivityMock).toHaveBeenCalledWith(expect.objectContaining({
      type: 'status_changed',
      ticketId: 'tkt-1',
      field: 'status',
      oldValue: 'in_progress',
      newValue: 'completed',
    }));
    expect(notifyMock).toHaveBeenCalledTimes(2);
    expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'b2b-alice',
      customerId: 'org-acme',
      kind: 'ticket_status_changed',
      title: 'TKT-ACME-001 status → Completed',
      url: '/ticketing?ticket=tkt-1',
    }));
  });

  it("never tells an organisation about the platform copy, which has the platform's number", async () => {
    resolveB2bIdentityMock.mockImplementation(async (id: string) => ({ userId: `b2b-${id}`, tenantId: 'org-acme' }));
    // prisma.user.findUnique is mocked to null here: no recipient is a platform administrator.
    await notifyTicketStatusChanged({
      ticket: { ...baseTicket, ticketNumber: 'TKT-ACME-009', labels: ['escalated', 'src:TKT-ACME-001'], optionalContactEmail: 'c@acme.test' } as never,
      oldStatus: 'todo',
      newStatus: 'in_progress',
      actorTicketUserId: 'adm-actor',
    });
    expect(notifyMock).not.toHaveBeenCalled();
  });
});

// Ticket updates reach people by email, not only the bell: before, a status change
// mailed only the optional contact and a comment mailed nobody.
describe('ticket update emails', () => {
  const people = async (id: string) => ({
    'tk-reporter': { userId: 'b2b-alice', tenantId: 'org-acme', email: 'alice@acme.test' },
    'tk-assignee': { userId: 'b2b-bob', tenantId: 'org-acme', email: 'bob@acme.test' },
    'tk-watcher': { userId: 'b2b-carol', tenantId: 'org-acme', email: 'Carol@acme.test' },
    'tk-admin': { userId: 'b2b-admin', tenantId: 'org-platform', email: 'admin@banihal.test' },
  } as Record<string, unknown>)[id] ?? null;
  const mailedTo = (m: typeof ticketMailMock) => m.mock.calls.map((c) => c[0] as string).sort();

  it('emails the reporter, watchers and contact on a status change — not the actor, each address once', async () => {
    resolveB2bIdentityMock.mockImplementation(people);
    listWatchersMock.mockResolvedValue([{ id: 'tk-watcher' }]);
    await notifyTicketStatusChanged({
      ticket: { ...baseTicket, optionalContactEmail: 'ALICE@acme.test' } as never,
      oldStatus: 'todo', newStatus: 'in_progress', actorTicketUserId: 'tk-assignee',
    });
    expect(mailedTo(statusMailMock)).toEqual(['alice@acme.test', 'carol@acme.test']);
    expect(statusMailMock).toHaveBeenCalledWith('carol@acme.test', expect.objectContaining({ oldStatus: 'To Do', newStatus: 'In Progress' }));
  });

  it('tells the people on the ticket about a comment, and mails a mentioned person once without a second bell', async () => {
    resolveB2bIdentityMock.mockImplementation(people);
    getTicketByIdMock.mockResolvedValue(baseTicket);
    await notifyTicketCommented({
      ticketId: 'tkt-1', authorTicketUserId: 'tk-reporter', content: 'Rebooted the gateway',
      mentioned: [{ userId: 'b2b-bob', tenantId: 'org-acme', email: 'bob@acme.test' }, { userId: 'b2b-carol', tenantId: 'org-acme', email: 'carol@acme.test' }],
    });
    // Bob (assignee) was already told by the mention; Alice wrote it.
    expect(notifyMock).not.toHaveBeenCalled();
    expect(mailedTo(ticketMailMock)).toEqual(['bob@acme.test', 'carol@acme.test']);
    expect(ticketMailMock).toHaveBeenCalledWith('bob@acme.test', expect.objectContaining({ subject: '[TKT-ACME-001] New comment from Alice: VPN gateway unreachable' }));

    ticketMailMock.mockClear();
    await notifyTicketCommented({ ticketId: 'tkt-1', authorTicketUserId: 'tk-reporter', content: 'Any news?' });
    expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ userId: 'b2b-bob', kind: 'ticket_commented', title: 'Alice commented on TKT-ACME-001' }));
    expect(mailedTo(ticketMailMock)).toEqual(['bob@acme.test']);
  });

  it('splits an escalated pair: staff hear on the platform copy, the organisation on its own ticket', async () => {
    resolveB2bIdentityMock.mockImplementation(people);
    accountMock.mockImplementation(async ({ where }: { where: { id: string } }) => ({ role: where.id === 'b2b-admin' ? 'ADMINISTRATOR' : 'USER' }));
    const pair = { ...baseTicket, assignee: { id: 'tk-admin', name: 'Admin', email: 'admin@banihal.test' } };

    getTicketByIdMock.mockResolvedValue({ ...pair, labels: ['escalated'] });
    await notifyTicketCommented({ ticketId: 'tkt-1', authorTicketUserId: 'tk-watcher', content: 'org side' });
    expect(mailedTo(ticketMailMock)).toEqual(['alice@acme.test']);

    ticketMailMock.mockClear();
    getTicketByIdMock.mockResolvedValue({ ...pair, labels: ['escalated', 'src:TKT-ACME-001'] });
    await notifyTicketCommented({ ticketId: 'tkt-9', authorTicketUserId: 'tk-watcher', content: 'platform side' });
    expect(mailedTo(ticketMailMock)).toEqual(['admin@banihal.test']);
  });
});

import { describe, it, expect, vi } from 'vitest';

// Org assignee lists show the role title users recognise, and a promotion/demotion
// reaches the ticket-store row without waiting for an API restart.
const upsert = vi.fn(async () => ({ id: 'tu-1' }));
const ticketUsers = [
  { id: 't-admin', firstName: 'Testuser', lastName: '', email: 'admin@org', role: 'manager' },
  { id: 't-emp', firstName: 'test1', lastName: '', email: 'emp@org', role: 'developer' },
  { id: 't-new', firstName: 'Akshay', lastName: '', email: 'new@org', role: 'developer' },
];
vi.mock('../src/config/database', () => ({
  customerContext: { exit: (fn: () => unknown) => fn() },
  prisma: {
    user: {
      findUnique: vi.fn(async () => ({ name: 'Akshay', email: 'new@org' })),
      findMany: vi.fn(async () => [
        { id: 'b1', email: 'Admin@Org', role: 'ORG_ADMIN', orgRole: null },
        { id: 'b2', email: 'emp@org', role: 'USER', orgRole: { name: 'Branch manager' } },
        { id: 'b3', email: 'new@org', role: 'USER', orgRole: null },
      ]),
    },
    orgRole: { findFirst: vi.fn(async () => ({ name: 'Employee' })) },
  },
}));
vi.mock('../src/config/ticketDatabase', () => ({
  getTicketDbScope: () => 'default',
  getTicketDb: () => ({ users: { upsert, findMany: vi.fn(async () => ticketUsers) } }),
  runWithTicketDb: (_s: string, fn: () => unknown) => fn(),
  ticketPrisma: {},
}));

const { listOrgStaff } = await import('../src/modules/ticketing/ticketing.client');
const { resolveTicketActor } = await import('../src/modules/ticketing/identity');

describe('org assignee titles', () => {
  it('shows Org admin, the member’s role title, or the default role title', async () => {
    expect((await listOrgStaff('org-a')).map((s) => `${s.name} · ${s.title}`))
      .toEqual(['Testuser · Org admin', 'test1 · Branch manager', 'Akshay · Employee']);
  });
});

describe('resolveTicketActor', () => {
  it('rewrites the ticket-store role when the app role changes, and not otherwise', async () => {
    await resolveTicketActor('b3', 'USER');
    await resolveTicketActor('b3', 'USER');
    expect(upsert).toHaveBeenCalledTimes(1); // cached
    expect(await resolveTicketActor('b3', 'ORG_ADMIN')).toEqual({ id: 'tu-1', role: 'manager' });
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert.mock.calls[1]![0]).toMatchObject({ update: { role: 'manager' } });
  });
});

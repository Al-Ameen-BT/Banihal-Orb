import { describe, it, expect, vi } from 'vitest';

// The platform assignee pool lists only ticket-store users who are live platform accounts.
vi.mock('../src/config/database', () => ({
  prisma: { user: { findMany: vi.fn(async () => [{ id: 'a1', email: 'Ameen@BanihalTechnologies.com' }]) } },
}));
vi.mock('../src/config/ticketDatabase', () => ({ runWithTicketDb: (_s: string, fn: () => unknown) => fn() }));
vi.mock('../src/modules/ticketing/identity', () => ({ resolveTicketActor: vi.fn(async () => undefined) }));
vi.mock('../src/modules/ticketing/ticketing.client', () => ({
  listStaff: vi.fn(async () => [
    { id: 't1', name: 'Ameen', email: 'ameen@banihaltechnologies.com', role: 'admin' },
    { id: 't2', name: 'Ameen', email: 'ameen@banihal.in', role: 'developer' }, // seeded, no account
  ]),
}));

const { listAdminAssignees } = await import('../src/modules/ticketing/services/adminAssignees');

describe('listAdminAssignees', () => {
  it('drops ticket-store users with no live platform account (email match ignores case)', async () => {
    expect((await listAdminAssignees()).map((a) => a.id)).toEqual(['t1']);
  });
});

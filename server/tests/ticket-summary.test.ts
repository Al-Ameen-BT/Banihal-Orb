import { describe, it, expect, vi } from 'vitest';

const count = vi.fn();
vi.mock('../src/config/database', () => ({
  prisma: { user: { findMany: vi.fn().mockResolvedValue([{ email: 'A@acme.com' }, { email: 'b@acme.com' }]) } },
}));
vi.mock('../src/config/ticketDatabase', () => ({
  getTicketDb: () => ({
    users: { findMany: vi.fn().mockResolvedValue([{ id: 't-a' }, { id: 't-b' }]) },
    tickets: { count: (...a: unknown[]) => count(...a) },
  }),
  getTicketDbScope: () => 'default',
}));
vi.mock('../src/modules/ticketing/identity', () => ({ resolveTicketActor: vi.fn() }));

const { ticketSummary } = await import('../src/modules/ticketing/access');

describe('ticketSummary (member dashboard)', () => {
  it('counts org tickets by every member, open ones, and those the caller raised', async () => {
    count.mockResolvedValueOnce(12).mockResolvedValueOnce(5).mockResolvedValueOnce(2);
    expect(await ticketSummary('org-1', 't-b')).toEqual({ orgTotal: 12, orgOpen: 5, createdByMe: 2 });

    const org = { OR: [{ reporterId: { in: ['t-a', 't-b'] } }, { assigneeId: { in: ['t-a', 't-b'] } }] };
    expect(count.mock.calls[0]![0]).toEqual({ where: org });
    expect(count.mock.calls[1]![0]).toEqual({ where: { AND: [org, { status: { not: 'completed' } }] } });
    expect(count.mock.calls[2]![0]).toEqual({ where: { reporterId: 't-b' } });
  });
});

import { describe, it, expect, vi } from 'vitest';

const db = vi.hoisted(() => ({ tickets: { count: vi.fn() }, sLAs: { delete: vi.fn() } }));
vi.mock('../src/config/ticketDatabase', () => ({ getTicketDb: () => db, getTicketDbScope: () => 'admin', ticketPrisma: db }));
vi.mock('../src/config/database', () => ({ prisma: {} }));

import { deleteSlaById } from '../src/modules/ticketing/ticketing.client';

describe('deleting an SLA policy', () => {
  it('refuses while tickets use it', async () => {
    db.tickets.count.mockResolvedValue(2);
    await expect(deleteSlaById('s1')).rejects.toMatchObject({ status: 409, code: 'SLA_IN_USE' });
    expect(db.sLAs.delete).not.toHaveBeenCalled();
  });

  it('deletes an unused policy', async () => {
    db.tickets.count.mockResolvedValue(0);
    await deleteSlaById('s1');
    expect(db.sLAs.delete).toHaveBeenCalledWith({ where: { id: 's1' } });
  });
});

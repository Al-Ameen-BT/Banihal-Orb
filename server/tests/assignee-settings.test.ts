import { describe, it, expect, vi } from 'vitest';
vi.mock('../src/config/database', () => ({ prisma: {} }));
const { dropHiddenStaff } = await import('../src/modules/ticketing/services/assigneeSettings');

describe('assignee list settings', () => {
  const staff = [{ email: 'A@x.com' }, { email: 'b@x.com' }];
  it('hides staff by email, ignoring case', () => {
    expect(dropHiddenStaff(staff, { escalateOption: true, hiddenEmails: ['a@x.com'] })).toEqual([{ email: 'b@x.com' }]);
  });
  it('shows everyone when nothing is hidden', () => {
    expect(dropHiddenStaff(staff, { escalateOption: true, hiddenEmails: [] })).toHaveLength(2);
  });
});

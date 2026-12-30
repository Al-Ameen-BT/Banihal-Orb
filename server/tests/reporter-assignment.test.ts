import { describe, it, expect } from 'vitest';
import { decideReporterAssignment } from '../src/modules/ticketing/reporterAssignment';

describe('unassigned-ticket backfill rule', () => {
  it('assigns to a live org member or org admin', () => {
    expect(decideReporterAssignment({ ticketUserActive: true, liveRole: 'USER' })).toEqual({ action: 'assign' });
    expect(decideReporterAssignment({ ticketUserActive: true, liveRole: 'ORG_ADMIN' })).toEqual({ action: 'assign' });
  });
  it('skips a reporter whose account is gone', () => {
    expect(decideReporterAssignment({ ticketUserActive: false, liveRole: 'USER' }).action).toBe('skip');
    expect(decideReporterAssignment({ ticketUserActive: true, liveRole: null }).action).toBe('skip');
  });
  it('skips platform staff, who are not in any org assignee list', () => {
    expect(decideReporterAssignment({ ticketUserActive: true, liveRole: 'ADMINISTRATOR' }).action).toBe('skip');
  });
});

import { describe, it, expect } from 'vitest';
import { decideProjectOwner } from '../src/modules/ticketing/projectOwners';

describe('backfill owner rule (audit F-02)', () => {
  it('assigns when the lead and every reporter share one org', () => {
    expect(decideProjectOwner({ leadOrg: 'a', reporterOrgs: ['a', 'a'] })).toEqual({ action: 'assign', owner: 'a' });
  });
  it('assigns an empty project to its customer-side lead', () => {
    expect(decideProjectOwner({ leadOrg: 'a', reporterOrgs: [] })).toEqual({ action: 'assign', owner: 'a' });
  });
  it('keeps shared when platform staff lead it', () => {
    expect(decideProjectOwner({ leadOrg: null, reporterOrgs: ['a'] }).action).toBe('keep-shared');
  });
  it('keeps shared when tickets come from another org', () => {
    expect(decideProjectOwner({ leadOrg: 'a', reporterOrgs: ['a', 'b'] }).action).toBe('keep-shared');
  });
  it('keeps shared when a reporter is unknown', () => {
    expect(decideProjectOwner({ leadOrg: 'a', reporterOrgs: ['a', null] }).action).toBe('keep-shared');
  });
});

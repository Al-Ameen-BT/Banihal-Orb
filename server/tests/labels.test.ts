import { describe, it, expect } from 'vitest';
import { userLabels } from '../src/modules/ticketing/labels';

describe('reserved labels', () => {
  it('drops system labels and keeps the user\'s own', () => {
    expect(userLabels(['billing', 'escalated', 'src:TKT-X-001', 'org:Acme', 'pending:approval', 'contact-email:a@b.c', 'squid:config-change', 'urgent-callback']))
      .toEqual(['billing', 'urgent-callback']);
  });
});

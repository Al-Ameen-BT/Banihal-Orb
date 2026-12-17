import { describe, it, expect } from 'vitest';
import { evaluateResponseSla } from '../src/modules/ticketing/services/slaService';

const created = new Date('2026-01-01T00:00:00Z');
const at = (h: number) => new Date(created.getTime() + h * 3_600_000);
const sla = { responseTime: 4, timeUnit: 'hours' as const };
const ticket = (status: string) => ({ status, createdAt: created, pausedTime: null, totalPausedTime: 0 });

describe('response SLA', () => {
  it('runs while the ticket is untouched', () => {
    expect(evaluateResponseSla(ticket('todo'), sla, at(1)).remainingSeconds).toBe(3 * 3600);
  });
  it('stops when the ticket goes in progress, long after the budget would have run out', () => {
    expect(evaluateResponseSla(ticket('in_progress'), sla, at(100), at(1)))
      .toMatchObject({ status: 'normal', remainingSeconds: null });
  });
  it('stays breached when the response was late, even if moved back to todo', () => {
    expect(evaluateResponseSla(ticket('todo'), sla, at(100), at(5)).status).toBe('breached');
  });
});

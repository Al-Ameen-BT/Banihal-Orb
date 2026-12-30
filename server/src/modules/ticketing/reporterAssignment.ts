// Backfill rule for org tickets left unassigned before "org tickets are never
// unassigned" shipped: give each to its reporter, unless that person can't act on it.
export type ReporterDecision = { action: 'assign' } | { action: 'skip'; reason: string };

export function decideReporterAssignment(r: {
  ticketUserActive: boolean;           // ticket-store Users.isActive (false once the account is deleted)
  liveRole: string | null;             // main-DB role for the reporter's email, null = no account
}): ReporterDecision {
  if (!r.ticketUserActive || r.liveRole === null) return { action: 'skip', reason: 'reporter no longer has an account' };
  if (r.liveRole === 'ADMINISTRATOR') return { action: 'skip', reason: 'reporter is platform staff, not an org member' };
  return { action: 'assign' };
}

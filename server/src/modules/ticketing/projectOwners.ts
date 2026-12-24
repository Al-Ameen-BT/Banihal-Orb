// Ownership rule for projects that predate Projects.ownerCustomerId (security audit
// F-02). Used by scripts/backfill-project-owners.ts; pure so it can be unit-tested.
//
// A project is given to an organization only when the evidence agrees:
//   - its lead is a CUSTOMER-side user (platform staff lead shared projects), and
//   - every ticket reporter in it belongs to that same organization (or it has none).
// Anything else stays shared (null owner, platform-managed) for a human to decide.

export interface ProjectEvidence {
  /** Main-DB org of the project lead, or null when the lead is platform staff / unmatched. */
  leadOrg: string | null;
  /** Main-DB orgs of the project's ticket reporters; null = reporter not found in the main DB. */
  reporterOrgs: Array<string | null>;
}

export type OwnerDecision =
  | { action: 'assign'; owner: string }
  | { action: 'keep-shared'; reason: string };

export function decideProjectOwner(e: ProjectEvidence): OwnerDecision {
  if (!e.leadOrg) return { action: 'keep-shared', reason: 'lead is platform staff or not in the directory' };
  if (e.reporterOrgs.some((o) => o === null)) return { action: 'keep-shared', reason: 'a ticket reporter is not in the directory' };
  const others = [...new Set(e.reporterOrgs)].filter((o) => o !== e.leadOrg);
  if (others.length) return { action: 'keep-shared', reason: `tickets from ${others.length} other organization(s)` };
  return { action: 'assign', owner: e.leadOrg };
}

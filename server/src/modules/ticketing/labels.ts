// Labels the system itself attaches and later TRUSTS: escalation pairing (src:/org:/escalated),
// the approval and claim flows (pending:*), contact details, and the squid change handlers.
// A user typing one of these into a ticket would be forging system state, so every
// user-facing path drops them; only server code sets them.
const RESERVED = ['escalated', 'src:', 'org:', 'pending:', 'contact-email:', 'contact-phone:', 'squid-proxy', 'squid:', 'squid-cr:'];

export const isReservedLabel = (l: string): boolean => RESERVED.some((r) => l === r || l.startsWith(r));
export const userLabels = (labels: string[]): string[] => labels.filter((l) => !isReservedLabel(l));

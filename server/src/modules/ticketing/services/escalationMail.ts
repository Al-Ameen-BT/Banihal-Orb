import { prisma } from '../../../config/database';

export const DEFAULT_ESCALATION_EMAIL = 'support@banihal.in';

export async function getEscalationEmail(): Promise<string> {
  const row = await prisma.escalationMailSetting.findUnique({ where: { id: 'default' } });
  return row?.email ?? DEFAULT_ESCALATION_EMAIL;
}

/** Every administrator plus the support mailbox, each address once. */
export function escalationRecipients(adminEmails: string[], mailbox: string): string[] {
  return [...new Set([...adminEmails, mailbox].map((e) => e.trim().toLowerCase()).filter(Boolean))];
}

// The support mailbox gets a short notice: these stay in the administrators' mail only.
const MAILBOX_OMITS = new Set(['Title', 'Requested by', 'Branch', 'On-site support']);

export function escalationContent(
  to: string, mailbox: string,
  full: { subject: string; title: string; rows: [string, string][]; description: string },
): { subject: string; rows: [string, string][]; description?: string } {
  const { subject, title, rows, description } = full;
  if (to !== mailbox.trim().toLowerCase()) return { subject: `${subject}: ${title}`, rows, description };
  return { subject, rows: rows.filter(([label]) => !MAILBOX_OMITS.has(label)) };
}

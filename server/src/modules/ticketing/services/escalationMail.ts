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

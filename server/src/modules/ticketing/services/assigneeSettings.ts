import { prisma } from '../../../config/database';

export interface AssigneeSettings { escalateOption: boolean; hiddenEmails: string[] }
const DEFAULTS: AssigneeSettings = { escalateOption: true, hiddenEmails: [] };

/** What platform administrators allow this organisation's admins to pick. No row = everything. */
export async function getAssigneeSettings(customerId: string): Promise<AssigneeSettings> {
  const row = await prisma.orgAssigneeSetting.findUnique({ where: { customerId } });
  return row ? { escalateOption: row.escalateOption, hiddenEmails: row.hiddenEmails } : DEFAULTS;
}

export const dropHiddenStaff = <T extends { email: string }>(staff: T[], s: AssigneeSettings): T[] => {
  const hidden = new Set(s.hiddenEmails.map((e) => e.toLowerCase()));
  return staff.filter((p) => !hidden.has(p.email.toLowerCase()));
};

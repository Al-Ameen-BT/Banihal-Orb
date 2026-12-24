import { describe, it, expect, vi, beforeEach } from 'vitest';

// Security audit F-02: projects in the shared client store belong to an org (or are
// shared, owner null). Org admins may only change their own; nobody may file a
// ticket under another org's project.
const client = vi.hoisted(() => ({
  getProjectSettings: vi.fn(),
  getProjectForDelete: vi.fn(),
  updateProjectRow: vi.fn(),
  deleteProjectRow: vi.fn(),
  getProjectById: vi.fn(),
  getTicketCore: vi.fn(),
  listProjects: vi.fn(),
}));
vi.mock('../src/modules/ticketing/ticketing.client', async (orig) => ({ ...(await orig<object>()), ...client }));

import * as service from '../src/modules/ticketing/ticketing.service';

const ORG_A = 'org_a';
const ORG_B = 'org_b';
const project = (ownerCustomerId: string | null) => ({ id: 'p1', name: 'Infra', leadId: 'u1', settings: {}, ownerCustomerId, tickets: 0 });

describe('project ownership (audit F-02)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('maps platform staff to no owner and customers to their org', () => {
    expect(service.projectOwnerFor({ role: 'ADMINISTRATOR', customerId: 'provider' })).toBeNull();
    expect(service.projectOwnerFor({ role: 'ORG_ADMIN', customerId: ORG_A })).toBe(ORG_A);
  });

  it("refuses an org admin renaming another org's project, as 404", async () => {
    client.getProjectSettings.mockResolvedValue(project(ORG_B));
    await expect(service.updateProject('p1', { name: 'pwned' }, ORG_A)).rejects.toMatchObject({ status: 404 });
    expect(client.updateProjectRow).not.toHaveBeenCalled();
  });

  it('refuses an org admin changing a shared project', async () => {
    client.getProjectSettings.mockResolvedValue(project(null));
    await expect(service.updateProject('p1', { name: 'x' }, ORG_A)).rejects.toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
    expect(client.updateProjectRow).not.toHaveBeenCalled();
  });

  it("refuses an org admin deleting another org's project", async () => {
    client.getProjectForDelete.mockResolvedValue(project(ORG_B));
    await expect(service.deleteProject('p1', 'Infra', ORG_A)).rejects.toMatchObject({ status: 404 });
    expect(client.deleteProjectRow).not.toHaveBeenCalled();
  });

  it('lets an org admin change its own project and platform staff change any', async () => {
    client.getProjectSettings.mockResolvedValue(project(ORG_A));
    client.getProjectById.mockResolvedValue({ id: 'p1' });
    await service.updateProject('p1', { name: 'ok' }, ORG_A);
    client.getProjectSettings.mockResolvedValue(project(null));
    await service.updateProject('p1', { name: 'ok' }, null);
    expect(client.updateProjectRow).toHaveBeenCalledTimes(2);
  });

  it("refuses filing a ticket under another org's project", async () => {
    client.getProjectSettings.mockResolvedValue(project(ORG_B));
    await expect(service.createTicket('t-user', { projectId: 'p1', title: 't' } as never, ORG_A, 'USER'))
      .rejects.toMatchObject({ status: 404 });
  });

  it("refuses moving a ticket into another org's project", async () => {
    client.getTicketCore.mockResolvedValue({ status: 'todo' });
    client.getProjectSettings.mockResolvedValue(project(ORG_B));
    await expect(service.updateTicket('t-user', 'tk1', { projectId: 'p1' } as never, ORG_A)).rejects.toMatchObject({ status: 404 });
  });

  it("lists only the caller's org projects plus shared ones", async () => {
    client.listProjects.mockResolvedValue([]);
    await service.listProjects(ORG_A);
    expect(client.listProjects).toHaveBeenCalledWith(ORG_A);
  });
});

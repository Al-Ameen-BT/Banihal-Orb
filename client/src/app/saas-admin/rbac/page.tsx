'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { saasAdminApi } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import RoleGuard from '@/components/guards/RoleGuard';
import Sidebar, { icons } from '@/components/ui/Sidebar';
import { PageHeader } from '@/components/ui/PageHeader';
import GlowButton from '@/components/ui/GlowButton';
import { ShimmerCard, ShimmerRow } from '@/components/ui/Shimmer';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import type { TicketSla, TicketPriority } from '@/lib/schemas';
import { SlaEditModal } from '@/app/ticketing/shared';

interface OrgItem {
  id: string;
  name: string;
  slug: string;
  plan: string;
  suspended: boolean;
  disabledFeatures?: string[];
  _count?: { users: number };
}

interface PlatformRole {
  id: string;
  key: string;
  name: string;
  description: string | null;
  system: boolean;
  permissions: string[];
}

interface PermissionDef {
  key: string;
  group: string;
  label: string;
}

const ORG_FEATURES: Array<{ key: 'squid' | 'credentials' | 'chat' | 'services'; label: string; desc: string }> = [
  { key: 'squid', label: 'Squid Proxy', desc: 'Proxy connections & ACL change requests' },
  { key: 'credentials', label: 'Credentials', desc: 'AD temporary password reveal' },
  { key: 'chat', label: 'AI Assistant', desc: 'BanihalOrb AI chat & troubleshooting' },
  { key: 'services', label: 'Services', desc: 'Org service subscriptions & renewals' },
];

const PRIORITY_OPTIONS: Array<{ value: TicketPriority; label: string }> = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];

type RbacTab = 'org-features' | 'platform-roles' | 'org-slas';

export default function RbacManagementPage() {
  const { can } = useAuth();
  const canManageOrgs = can('orgs.manage');
  const canManageRoles = can('roles.manage');
  const canViewSlas = can('tickets.view');

  const availableTabs = useMemo(() => {
    const t: Array<{ id: RbacTab; label: string }> = [];
    if (canManageOrgs) t.push({ id: 'org-features', label: 'Organization Features' });
    if (canManageRoles) t.push({ id: 'platform-roles', label: 'Platform Roles & Permissions' });
    if (canViewSlas) t.push({ id: 'org-slas', label: 'Organization SLAs' });
    return t;
  }, [canManageOrgs, canManageRoles, canViewSlas]);

  const [tab, setTab] = useState<RbacTab>(availableTabs[0]?.id ?? 'org-features');

  return (
    <RoleGuard allowedRoles={['ADMINISTRATOR']}>
      <div className="flex h-screen overflow-hidden bg-canvas">
        <Sidebar />
        <main className="flex-1 overflow-y-auto">
          <div className="p-4 sm:p-8 pb-24 lg:pb-8 max-w-[1600px] mx-auto space-y-6">
            <PageHeader
              eyebrow="Platform Governance"
              title="RBAC & Feature Management"
              subtitle="Control organization feature toggles, platform staff role permissions, and centrally managed organization SLAs."
              icon={icons.saas}
            />

            {availableTabs.length === 0 ? (
              <div className="card p-8 text-center">
                <p className="text-sm font-semibold text-slate-800">No RBAC permissions assigned</p>
                <p className="text-xs text-slate-500 mt-1">Ask a Platform Administrator to grant you `orgs.manage`, `roles.manage`, or `tickets.view`.</p>
              </div>
            ) : (
              <>
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 ring-1 ring-slate-200/70 overflow-x-auto max-w-full">
                  {availableTabs.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      className={`relative px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap rounded-lg transition-colors cursor-pointer ${
                        tab === t.id ? 'text-brand' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {tab === t.id && (
                        <motion.span
                          layoutId="rbacTab"
                          className="absolute inset-0 bg-white rounded-lg shadow-xs ring-1 ring-slate-200/80"
                          transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                        />
                      )}
                      <span className="relative z-10">{t.label}</span>
                    </button>
                  ))}
                </div>

                <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
                  {tab === 'org-features' && canManageOrgs && <OrgFeaturesPanel />}
                  {tab === 'platform-roles' && canManageRoles && <PlatformRolesPanel />}
                  {tab === 'org-slas' && canViewSlas && <OrgSlasPanel />}
                </motion.div>
              </>
            )}
          </div>
        </main>
      </div>
    </RoleGuard>
  );
}

// ─── Tab 1: Organization Feature Access Matrix ────────────────────────────────
function OrgFeaturesPanel() {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');

  const { data, isLoading } = useQuery<{ orgs: OrgItem[] }>({
    queryKey: ['saas-admin', 'orgs-rbac'],
    queryFn: () => saasAdminApi.getOrgsOverview().then((r) => r.data as { orgs: OrgItem[] }),
    staleTime: 20_000,
  });

  const mut = useMutation({
    mutationFn: ({ id, disabledFeatures }: { id: string; disabledFeatures: string[] }) =>
      saasAdminApi.updateOrg(id, { disabledFeatures }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['saas-admin', 'orgs-rbac'] });
      void qc.invalidateQueries({ queryKey: ['org-detail'] });
      toast('Organization feature access updated', 'success');
    },
    onError: (e: unknown) => {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? 'Failed to update features';
      toast(msg, 'error');
    },
  });

  const orgs = useMemo(() => {
    const list = data?.orgs ?? [];
    const q = search.trim().toLowerCase();
    return q ? list.filter((o) => o.name.toLowerCase().includes(q) || o.slug.toLowerCase().includes(q)) : list;
  }, [data, search]);

  const toggleFeature = (org: OrgItem, key: string) => {
    const current = org.disabledFeatures ?? [];
    const next = current.includes(key) ? current.filter((f) => f !== key) : [...current, key];
    mut.mutate({ id: org.id, disabledFeatures: next });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-slate-900">Organization Feature Toggles</p>
          <p className="text-xs text-slate-500">
            Ticketing, Users, Dashboard, and Profile are always enabled. Toggle optional modules per organization.
          </p>
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search organizations..."
          className="input sm:w-72 !py-2 text-sm"
        />
      </div>

      {isLoading ? (
        <div className="card p-4 space-y-3">{Array.from({ length: 5 }).map((_, i) => <ShimmerRow key={i} />)}</div>
      ) : orgs.length === 0 ? (
        <div className="card p-8 text-center text-sm text-slate-500">No organizations match your search.</div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-5 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">Organization</th>
                {ORG_FEATURES.map((f) => (
                  <th key={f.key} className="px-4 py-3 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <div>{f.label}</div>
                  </th>
                ))}
                <th className="px-5 py-3 text-right text-[11px] font-semibold uppercase tracking-wider text-slate-500">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orgs.map((org) => {
                const disabled = org.disabledFeatures ?? [];
                return (
                  <tr key={org.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{org.name}</span>
                        {org.suspended && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-50 text-red-600">Suspended</span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 font-mono">{org.slug} · {org.plan}</p>
                    </td>
                    {ORG_FEATURES.map((f) => {
                      const enabled = !disabled.includes(f.key);
                      return (
                        <td key={f.key} className="px-4 py-3.5 text-center">
                          <div className="inline-flex justify-center">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={enabled}
                              aria-label={`${f.label} for ${org.name}`}
                              disabled={mut.isPending}
                              onClick={() => toggleFeature(org, f.key)}
                              className={`relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-brand/30 disabled:opacity-50 ${
                                enabled ? 'bg-brand' : 'bg-slate-200'
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ${
                                  enabled ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                          </div>
                        </td>
                      );
                    })}
                    <td className="px-5 py-3.5 text-right">
                      <Link href={`/saas-admin/orgs/${org.id}`} className="text-xs font-semibold text-brand hover:underline">
                        Manage →
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Tab 2: Platform Staff Roles & Permissions Matrix ─────────────────────────
function PlatformRolesPanel() {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const { can } = useAuth();

  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const { data: rolesData, isLoading: rolesLoading } = useQuery<{ roles: PlatformRole[] }>({
    queryKey: ['saas-admin', 'roles'],
    queryFn: () => saasAdminApi.listPlatformRoles().then((r) => r.data as { roles: PlatformRole[] }),
  });

  const { data: catalogData, isLoading: catalogLoading } = useQuery<{ permissions: PermissionDef[] }>({
    queryKey: ['saas-admin', 'roles-catalog'],
    queryFn: () => saasAdminApi.permissionCatalog().then((r) => r.data as { permissions: PermissionDef[] }),
    staleTime: Infinity,
  });

  const roles = rolesData?.roles ?? [];
  const catalog = catalogData?.permissions ?? [];
  const activeRole = roles.find((r) => r.id === selectedRoleId) ?? roles[0] ?? null;
  const isImmutable = activeRole?.key === 'administration';

  const grouped = useMemo(() => {
    const map = new Map<string, PermissionDef[]>();
    for (const p of catalog) {
      const list = map.get(p.group) ?? [];
      list.push(p);
      map.set(p.group, list);
    }
    return [...map.entries()];
  }, [catalog]);

  const updateMut = useMutation({
    mutationFn: ({ id, permissions }: { id: string; permissions: string[] }) =>
      saasAdminApi.updatePlatformRole(id, { permissions }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['saas-admin', 'roles'] });
      toast('Role permissions updated', 'success');
    },
    onError: (e: unknown) => {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? 'Failed to update role';
      toast(msg, 'error');
    },
  });

  const createMut = useMutation({
    mutationFn: () =>
      saasAdminApi.createPlatformRole({
        key: newKey.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_'),
        name: newName.trim(),
        description: newDesc.trim() || null,
        permissions: [],
      }),
    onSuccess: (res) => {
      const created = res.data as PlatformRole;
      setShowCreate(false);
      setNewKey('');
      setNewName('');
      setNewDesc('');
      setSelectedRoleId(created.id);
      void qc.invalidateQueries({ queryKey: ['saas-admin', 'roles'] });
      toast('Platform role created', 'success');
    },
    onError: (e: unknown) => {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? 'Failed to create role';
      toast(msg, 'error');
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => saasAdminApi.deletePlatformRole(id),
    onSuccess: () => {
      setSelectedRoleId(null);
      void qc.invalidateQueries({ queryKey: ['saas-admin', 'roles'] });
      toast('Role deleted', 'success');
    },
    onError: (e: unknown) => {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? 'Cannot delete role';
      toast(msg, 'error');
    },
  });

  const togglePermission = (permKey: string) => {
    if (!activeRole || isImmutable) return;
    const has = activeRole.permissions.includes(permKey);
    const next = has
      ? activeRole.permissions.filter((k) => k !== permKey)
      : [...activeRole.permissions, permKey];
    updateMut.mutate({ id: activeRole.id, permissions: next });
  };

  if (rolesLoading || catalogLoading) {
    return <ShimmerCard />;
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Role List */}
      <div className="lg:col-span-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Platform Roles ({roles.length})</h2>
          <GlowButton className="py-1.5 px-3 text-xs" onClick={() => setShowCreate((v) => !v)}>
            {showCreate ? 'Cancel' : '+ New Role'}
          </GlowButton>
        </div>

        {showCreate && (
          <div className="card p-4 space-y-3">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Role Name (e.g. Support Lead)"
              className="input !py-1.5 text-xs"
            />
            <input
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              placeholder="Role Key (e.g. support_lead)"
              className="input !py-1.5 text-xs font-mono"
            />
            <input
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Description (optional)"
              className="input !py-1.5 text-xs"
            />
            <GlowButton
              className="w-full py-1.5 text-xs"
              disabled={newName.trim().length < 2 || newKey.trim().length < 2 || createMut.isPending}
              loading={createMut.isPending}
              onClick={() => createMut.mutate()}
            >
              Create Role
            </GlowButton>
          </div>
        )}

        <div className="card divide-y divide-slate-100 overflow-hidden">
          {roles.map((r) => {
            const selected = activeRole?.id === r.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedRoleId(r.id)}
                className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                  selected ? 'bg-brand-50/60 border-l-2 border-brand' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">{r.name}</span>
                  <div className="flex items-center gap-1.5">
                    {r.system && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600">System</span>
                    )}
                    <span className="text-[11px] font-mono text-slate-400">{r.permissions.length}</span>
                  </div>
                </div>
                {r.description && <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">{r.description}</p>}
              </button>
            );
          })}
        </div>
      </div>

      {/* Permission Matrix */}
      <div className="lg:col-span-8">
        {activeRole ? (
          <div className="card p-5 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">{activeRole.name}</h3>
                  <span className="font-mono text-xs text-slate-400">{activeRole.key}</span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  {isImmutable
                    ? 'Administration implicitly holds every permission and cannot be modified.'
                    : 'Toggle permissions below. You can only grant permissions you hold yourself.'}
                </p>
              </div>
              {!activeRole.system && (
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await confirm({
                      title: 'Delete role?',
                      message: `Delete "${activeRole.name}"? Staff accounts using this role must be reassigned first.`,
                      confirmText: 'Delete',
                      variant: 'danger',
                    });
                    if (ok) deleteMut.mutate(activeRole.id);
                  }}
                  className="text-xs font-semibold text-red-600 hover:text-red-700 cursor-pointer"
                >
                  Delete Role
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {grouped.map(([group, perms]) => (
                <div key={group} className="rounded-xl border border-slate-200/80 p-4 space-y-2.5 bg-slate-50/40">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{group}</p>
                  <div className="space-y-2">
                    {perms.map((p) => {
                      const checked = activeRole.permissions.includes(p.key);
                      const callerHolds = can(p.key);
                      const disabled = isImmutable || updateMut.isPending || !callerHolds;
                      return (
                        <label
                          key={p.key}
                          className={`flex items-start justify-between gap-3 text-xs ${
                            disabled ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'
                          }`}
                        >
                          <div>
                            <p className="font-medium text-slate-800">{p.label}</p>
                            <p className="font-mono text-[10px] text-slate-400">{p.key}</p>
                          </div>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={disabled}
                            onChange={() => togglePermission(p.key)}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand"
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="card p-8 text-center text-sm text-slate-500">Select a role to view its permissions.</div>
        )}
      </div>
    </div>
  );
}

// ─── Tab 3: Organization SLAs (b2b_ticket) ────────────────────────────────────
function OrgSlasPanel() {
  const { can } = useAuth();
  const canWrite = can('tickets.write');
  const qc = useQueryClient();
  const toast = useToast();

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [filterScope, setFilterScope] = useState('ALL');
  const [priority, setPriority] = useState<TicketPriority>('high');
  const [responseTime, setResponseTime] = useState(4);
  const [resolutionTime, setResolutionTime] = useState(24);
  const [timeUnit, setTimeUnit] = useState('hours');

  const { data: orgsData } = useQuery<{ orgs: OrgItem[] }>({
    queryKey: ['saas-admin', 'orgs-rbac'],
    queryFn: () => saasAdminApi.getOrgsOverview().then((r) => r.data as { orgs: OrgItem[] }),
    staleTime: 20_000,
  });

  const { data, isLoading } = useQuery<{ slas: TicketSla[] }>({
    queryKey: ['saas-admin', 'org-slas'],
    queryFn: () => saasAdminApi.listOrgSlas().then((r) => r.data as { slas: TicketSla[] }),
  });

  const orgMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const o of orgsData?.orgs ?? []) m.set(o.id, o.name);
    return m;
  }, [orgsData]);

  const createMut = useMutation({
    mutationFn: (payload: unknown) => saasAdminApi.createOrgSla(payload),
    onSuccess: () => {
      setShowForm(false);
      setName('');
      setCustomerId('');
      void qc.invalidateQueries({ queryKey: ['saas-admin', 'org-slas'] });
      toast('Organization SLA created', 'success');
    },
    onError: () => toast('Failed to create SLA', 'error'),
  });

  const confirm = useConfirm();
  const [editing, setEditing] = useState<TicketSla | null>(null);
  const updateMut = useMutation({
    mutationFn: (data: Record<string, unknown>) => saasAdminApi.updateOrgSla(editing!.id, data),
    onSuccess: () => { setEditing(null); toast('Organization SLA updated', 'success'); void qc.invalidateQueries({ queryKey: ['saas-admin', 'org-slas'] }); },
    onError: () => toast('Failed to update SLA', 'error'),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => saasAdminApi.deleteOrgSla(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['saas-admin', 'org-slas'] });
      toast('Organization SLA deleted', 'success');
    },
    onError: (e: unknown) => toast((e as { response?: { data?: { error?: string } } }).response?.data?.error ?? 'Failed to delete SLA', 'error'),
  });

  const slas = useMemo(() => {
    const list = data?.slas ?? [];
    if (filterScope === 'ALL') return list;
    if (filterScope === 'GLOBAL') return list.filter((s) => !s.customerId);
    return list.filter((s) => s.customerId === filterScope);
  }, [data, filterScope]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="text-sm font-semibold text-slate-900">Organization SLA Policies</p>
          <p className="text-xs text-slate-500">
            Assign SLAs to a specific organization or leave as Global Fallback. Org-specific SLAs override the global fallback for that priority.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={filterScope}
            onChange={(e) => setFilterScope(e.target.value)}
            className="input !py-1.5 text-xs w-48"
            aria-label="Filter SLAs by scope"
          >
            <option value="ALL">All scopes</option>
            <option value="GLOBAL">Global (Fallback)</option>
            {(orgsData?.orgs ?? []).map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
          {canWrite && (
            <GlowButton className="py-1.5 px-3 text-xs whitespace-nowrap" onClick={() => setShowForm((v) => !v)}>
              {showForm ? 'Cancel' : '+ New Organization SLA'}
            </GlowButton>
          )}
        </div>
      </div>

      {canWrite && showForm && (
        <div className="card p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Organization</label>
            <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="input !py-1.5 text-xs">
              <option value="">Global (Fallback)</option>
              {(orgsData?.orgs ?? []).map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className="input !py-1.5 text-xs" placeholder="e.g. Standard High" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Priority</label>
            <select value={priority} onChange={(e) => setPriority(e.target.value as TicketPriority)} className="input !py-1.5 text-xs">
              {PRIORITY_OPTIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Response</label>
            <input type="number" min={1} value={responseTime} onChange={(e) => setResponseTime(+e.target.value)} className="input !py-1.5 text-xs" />
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Resolution</label>
            <input type="number" min={1} value={resolutionTime} onChange={(e) => setResolutionTime(+e.target.value)} className="input !py-1.5 text-xs" />
          </div>
          <div className="flex gap-2 items-end">
            <div className="flex-1">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Unit</label>
              <select value={timeUnit} onChange={(e) => setTimeUnit(e.target.value)} className="input !py-1.5 text-xs">
                {['minutes', 'hours', 'days'].map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
            <GlowButton
              className="py-1.5 px-4 text-xs"
              disabled={name.trim().length < 2 || createMut.isPending}
              loading={createMut.isPending}
              onClick={() => createMut.mutate({
                name: name.trim(),
                customerId: customerId || null,
                priority,
                responseTime,
                resolutionTime,
                timeUnit,
              })}
            >
              Create
            </GlowButton>
          </div>
        </div>
      )}

      {isLoading ? (
        <ShimmerCard />
      ) : slas.length === 0 ? (
        <div className="card p-8 text-center text-sm text-slate-500">No organization SLA policies match this filter.</div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                {['Scope', 'Name', 'Priority', 'Response', 'Resolution', 'Active', ...(canWrite ? [''] : [])].map((h) => (
                  <th key={h} className="px-5 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {slas.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50 transition-colors">
                  <td className="px-5 py-3 text-xs">
                    {s.customerId ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md font-semibold bg-brand-50 text-brand-700">
                        {orgMap.get(s.customerId) ?? s.customerId}
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md font-semibold bg-slate-100 text-slate-600">
                        Global (Fallback)
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-sm font-medium text-slate-900">{s.name}</td>
                  <td className="px-5 py-3 text-xs capitalize text-slate-700">{s.priority ?? 'any'}</td>
                  <td className="px-5 py-3 text-xs text-slate-600">{s.responseTime} {s.timeUnit}</td>
                  <td className="px-5 py-3 text-xs text-slate-600">{s.resolutionTime} {s.timeUnit}</td>
                  <td className="px-5 py-3">{s.isActive ? <span className="text-xs font-semibold text-emerald-600">Active</span> : <span className="text-xs text-slate-400">Off</span>}</td>
                  {canWrite && (
                    <td className="px-5 py-3 text-right">
                      <button type="button" onClick={() => setEditing(s)} className="text-xs font-semibold text-slate-500 hover:text-brand mr-4 cursor-pointer">Edit</button>
                      <button type="button" onClick={async () => { if (await confirm({ title: 'Delete SLA', message: `Delete "${s.name}"? This cannot be undone.`, confirmText: 'Delete' })) deleteMut.mutate(s.id); }} className="text-xs text-slate-400 hover:text-red-600 cursor-pointer">
                        Delete
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <SlaEditModal sla={editing} saving={updateMut.isPending} onSave={(d) => updateMut.mutate(d)} onClose={() => setEditing(null)} />}
    </div>
  );
}

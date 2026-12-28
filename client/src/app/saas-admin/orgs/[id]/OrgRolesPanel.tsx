'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { orgRolesApi } from '@/lib/api';
import { notify } from '@/lib/toast-bus';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import GlowButton from '@/components/ui/GlowButton';

export interface OrgRole {
  id: string;
  name: string;
  description: string | null;
  permissions: string[];
  isDefault: boolean;
  _count: { users: number };
}
export interface OrgRolesData {
  permissions: { key: string; label: string }[];
  builtinDefault: string[];
  roles: OrgRole[];
}

export interface OrgMember { id: string; name: string; email: string; role: string; orgRoleId?: string | null }

const rolesKey = (orgId: string) => ['org-roles', orgId] as const;

const errText = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { error?: string } } })?.response?.data?.error ?? fallback;

/**
 * Org RBAC, managed by platform staff: which features each of this organization's
 * roles may use, and which role each member is on. Org admins always have
 * everything; a member with no role gets the default role.
 */
export default function OrgRolesPanel({ orgId, members }: { orgId: string; members: OrgMember[] }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data, isLoading } = useQuery<OrgRolesData>({
    queryKey: rolesKey(orgId),
    queryFn: () => orgRolesApi.list(orgId).then((r) => r.data as OrgRolesData),
    staleTime: 30_000,
  });
  const [newName, setNewName] = useState('');

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: rolesKey(orgId) });
    void qc.invalidateQueries({ queryKey: ['org-detail'] });
  };

  const create = useMutation({
    mutationFn: (name: string) => orgRolesApi.create(orgId, { name, permissions: data?.builtinDefault ?? [] }),
    onSuccess: () => { setNewName(''); refresh(); notify('Role created.', 'success'); },
    onError: (err) => notify(errText(err, 'Could not create the role.'), 'error'),
  });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { permissions?: string[]; isDefault?: boolean } }) => orgRolesApi.update(orgId, id, patch),
    onSuccess: refresh,
    onError: (err) => notify(errText(err, 'Could not save the role.'), 'error'),
  });
  const remove = useMutation({
    mutationFn: (id: string) => orgRolesApi.remove(orgId, id),
    onSuccess: refresh,
    onError: (err) => notify(errText(err, 'Could not delete the role.'), 'error'),
  });
  const assign = useMutation({
    mutationFn: ({ userId, orgRoleId }: { userId: string; orgRoleId: string | null }) => orgRolesApi.assign(orgId, userId, orgRoleId),
    onSuccess: () => { refresh(); notify('Access updated — applies on the member’s next action.', 'success'); },
    onError: (err) => notify(errText(err, 'Could not change access.'), 'error'),
  });

  const perms = data?.permissions ?? [];
  const roles = data?.roles ?? [];
  const hasDefault = roles.some((r) => r.isDefault);
  const busy = update.isPending || remove.isPending;
  const plainMembers = members.filter((m) => m.role === 'USER');
  const defaultName = roles.find((r) => r.isDefault)?.name ?? 'Built-in';

  const toggle = (role: OrgRole, key: string) =>
    update.mutate({
      id: role.id,
      patch: { permissions: role.permissions.includes(key) ? role.permissions.filter((k) => k !== key) : [...role.permissions, key] },
    });

  const onDelete = async (role: OrgRole) => {
    const ok = await confirm({
      title: `Delete “${role.name}”?`,
      // Deleting the default widens access for everyone without a role: they fall back
      // to the built-in default. Say so instead of letting it happen silently.
      message: role.isDefault
        ? 'This is the default role. Members without a role will fall back to the built-in default: every feature except raising tickets.'
        : role._count.users > 0
          ? `${role._count.users} member${role._count.users === 1 ? '' : 's'} will move to the default role.`
          : 'No members use this role.',
      confirmText: 'Delete role',
      variant: 'danger',
    });
    if (ok) remove.mutate(role.id);
  };

  const cell = 'px-3 py-2.5 text-center';
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">Organization roles and the features each one can use</caption>
        <thead>
          <tr className="border-b border-slate-100 text-xs text-slate-500">
            <th scope="col" className="px-4 py-2.5 text-left font-medium">Role</th>
            {perms.map((p) => <th key={p.key} scope="col" className="px-3 py-2.5 font-medium">{p.label}</th>)}
            <th scope="col" className="px-3 py-2.5 font-medium">Members</th>
            <th scope="col" className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          <tr className="bg-slate-50/60">
            <th scope="row" className="px-4 py-2.5 text-left font-medium text-slate-900">
              Org admins <span className="block text-xs font-normal text-slate-500">Always have every feature</span>
            </th>
            {perms.map((p) => <td key={p.key} className={`${cell} text-slate-400`} aria-label={`${p.label}: yes`}>✓</td>)}
            <td className={cell} />
            <td />
          </tr>
          {!hasDefault && (
            <tr>
              <th scope="row" className="px-4 py-2.5 text-left font-medium text-slate-900">
                Built-in default <span className="block text-xs font-normal text-slate-500">Members with no role. Make one of your roles the default to change this.</span>
              </th>
              {perms.map((p) => (
                <td key={p.key} className={`${cell} text-slate-400`}>{data?.builtinDefault.includes(p.key) ? '✓' : '—'}</td>
              ))}
              <td className={cell} />
              <td />
            </tr>
          )}
          {roles.map((role) => (
            <tr key={role.id}>
              <th scope="row" className="px-4 py-2.5 text-left font-medium text-slate-900">
                {role.name}
                {role.isDefault && <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand">Default</span>}
              </th>
              {perms.map((p) => (
                <td key={p.key} className={cell}>
                  <input type="checkbox" className="h-4 w-4 cursor-pointer accent-brand"
                    checked={role.permissions.includes(p.key)} disabled={busy}
                    onChange={() => toggle(role, p.key)}
                    aria-label={`${p.label} for ${role.name}`} />
                </td>
              ))}
              <td className={`${cell} text-slate-600`}>{role._count.users}</td>
              <td className="px-4 py-2.5 text-right whitespace-nowrap">
                {!role.isDefault && (
                  <button type="button" disabled={busy} onClick={() => update.mutate({ id: role.id, patch: { isDefault: true } })}
                    className="text-xs font-semibold text-brand hover:text-brand-700 disabled:opacity-40 cursor-pointer mr-3">
                    Make default
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => void onDelete(role)}
                  className="text-xs font-semibold text-red-600 hover:text-red-700 disabled:opacity-40 cursor-pointer">
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {!isLoading && roles.length === 0 && (
            <tr><td colSpan={perms.length + 3} className="px-4 py-3 text-xs text-slate-500">
              No custom roles yet. Create one to give some members more or less access, such as raising tickets.
            </td></tr>
          )}
        </tbody>
      </table>
      <form className="flex flex-wrap items-end gap-3 border-t border-slate-100 p-4"
        onSubmit={(e) => { e.preventDefault(); if (newName.trim().length >= 2) create.mutate(newName.trim()); }}>
        <div className="flex-1 min-w-48">
          <label htmlFor="new-org-role" className="block text-sm font-medium text-slate-700 mb-1.5">New role</label>
          <input id="new-org-role" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={50}
            placeholder="e.g. Helpdesk" className="input" />
        </div>
        <GlowButton type="submit" disabled={newName.trim().length < 2 || create.isPending} loading={create.isPending}>
          Create role
        </GlowButton>
      </form>
      <div className="border-t border-slate-100 p-4">
        <h3 className="text-sm font-semibold text-slate-900">Member access</h3>
        <p className="text-xs text-slate-500 mt-0.5 mb-3">Org admins always have every feature, so only members are listed.</p>
        {plainMembers.length === 0 ? (
          <p className="text-xs text-slate-500">This organization has no members yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {plainMembers.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="text-sm text-slate-900">{m.name} <span className="text-xs text-slate-500">{m.email}</span></span>
                <select className="input !py-1 !px-2 text-xs w-auto" aria-label={`Role for ${m.name}`}
                  value={m.orgRoleId ?? ''} disabled={assign.isPending}
                  onChange={(e) => assign.mutate({ userId: m.id, orgRoleId: e.target.value || null })}>
                  <option value="">Default ({defaultName})</option>
                  {roles.filter((r) => !r.isDefault).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

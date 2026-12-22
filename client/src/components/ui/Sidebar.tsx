'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '@/contexts/AuthContext';
import { roleBadgeFor } from '@/lib/display';
import { UserNotifications, OrgNotifications, AdminNotifications } from './NotificationBell';
import Image from 'next/image';
import SupportPhone from '@/components/SupportPhone';
import BrandLogo from '@/components/ui/BrandLogo';

export const icons = {
  ticketing: 'M16.5 3.75V16.5L12 14.25 7.5 16.5V3.75m9 0H18A2.25 2.25 0 0120.25 6v12A2.25 2.25 0 0118 20.25H6A2.25 2.25 0 013.75 18V6A2.25 2.25 0 016 3.75h1.5m9 0h-9',
  dashboard: 'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6',
  saas:      'M2.25 21h19.5m-18-18v18m10.5-18v18m6-13.5V21M6.75 6.75h.75m-.75 3h.75m-.75 3h.75m3-6h.75m-.75 3h.75m-.75 3h.75M6.75 21v-3.375c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21M3 3h12m-.75 4.5H21m-3.75 3.75h.008v.008h-.008v-.008zm0 3h.008v.008h-.008v-.008zm0 3h.008v.008h-.008v-.008z',
  support:   'M16.5 6v.75m0 3v.75m0 3v.75m0 3V18m-9-5.25h5.25M7.5 15h3M3.375 5.25c-.621 0-1.125.504-1.125 1.125v3.026a2.999 2.999 0 010 5.198v3.026c0 .621.504 1.125 1.125 1.125h17.25c.621 0 1.125-.504 1.125-1.125v-3.026a2.999 2.999 0 010-5.198V6.375c0-.621-.504-1.125-1.125-1.125H3.375z',
  chat:      'M2.25 12.76c0 1.6 1.123 2.994 2.707 3.227 1.087.16 2.185.283 3.293.369V21l4.184-4.183a1.14 1.14 0 01.778-.332 48.294 48.294 0 005.83-.498c1.585-.233 2.708-1.626 2.708-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0012 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018z',
  services:  'M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z',
  users:     'M18 18.72a9.094 9.094 0 003.741-.479 3 3 0 00-4.682-2.72m.94 3.198l.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0112 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 016 18.719m12 0a5.971 5.971 0 00-.941-3.197m0 0A5.995 5.995 0 0012 12.75a5.995 5.995 0 00-5.058 2.772m0 0a3 3 0 00-4.681 2.72 8.986 8.986 0 003.74.477m.94-3.197a5.971 5.971 0 00-.94 3.197M15 6.75a3 3 0 11-6 0 3 3 0 016 0zm6 3a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0zm-13.5 0a2.25 2.25 0 11-4.5 0 2.25 2.25 0 014.5 0z',
  catalog:   'M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25z',
  bots:      'M8.25 3v1.5M15.75 3v1.5M12 6.75a5.25 5.25 0 015.25 5.25v3.75a2.25 2.25 0 01-2.25 2.25H9a2.25 2.25 0 01-2.25-2.25V12A5.25 5.25 0 0112 6.75zM9.75 12h.008v.008H9.75V12zm4.5 0h.008v.008h-.008V12zM4.5 12.75H3.75m16.5 0h-.75M9 18.75V21m6-2.25V21',
  key:       'M15.75 5.25a3 3 0 013 3m3 0a6 6 0 01-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1121.75 8.25z',
  profile:   'M17.982 18.725A7.488 7.488 0 0012 15.75a7.488 7.488 0 00-5.982 2.975m11.963 0a9 9 0 10-11.963 0m11.963 0A8.966 8.966 0 0112 21a8.966 8.966 0 01-5.982-2.275M15 9.75a3 3 0 11-6 0 3 3 0 016 0z',
  activity:  'M2.25 12h3.75l2.25-6 3.75 12 2.25-6h3.75M18 12h3.75',
  settings:  'M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75',
  logs:      'M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12',
  clients:   'M13.5 21v-7.5a.75.75 0 01.75-.75h3a.75.75 0 01.75.75V21m-9 0V6.75a.75.75 0 00-.75-.75H4.5a.75.75 0 00-.75.75V21m0 0h16.5M9 6.75h1.5m-1.5 3h1.5m-1.5 3h1.5',
  pending:   'M9 12.75l2.25 2.25 4.5-4.5M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292',
  logout:    'M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75',
  squid:     'M5.25 14.25h13.5m-13.5 0a3 3 0 01-3-3m3 3a3 3 0 100 6h13.5a3 3 0 100-6m-16.5-3a3 3 0 013-3h13.5a3 3 0 013 3m-19.5 0a4.5 4.5 0 01.9-2.7L5.737 5.1a3.375 3.375 0 012.7-1.35h7.126c1.062 0 2.062.5 2.7 1.35l2.587 3.45a4.5 4.5 0 01.9 2.7m0 0a3 3 0 01-3 3m0 3h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008zm-3 6h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008z',
};

const roleConfig: Record<string, { label: string; badge: string; avatar: string }> = {
  USER:          { label: 'User',          badge: 'text-slate-600 bg-slate-100',   avatar: 'from-slate-400 to-slate-500' },
  ORG_ADMIN:     { label: 'Org Admin',     badge: 'text-violet-700 bg-violet-50',  avatar: 'from-violet-400 to-violet-600' },
  ADMINISTRATOR: { label: 'Administrator', badge: 'text-rose-700 bg-rose-50',      avatar: 'from-rose-500 to-rose-700' },
};

function NavItem({ href, label, icon, active, onClick, locked }: { href: string; label: string; icon: string; active: boolean; onClick?: () => void; locked?: boolean }) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={`group relative flex items-center gap-3 mx-2 px-3 py-2.5 lg:py-2 rounded-lg text-sm transition-colors duration-150
        ${active
          ? 'bg-brand-50 text-brand-700 font-semibold'
          : 'text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900'}`}
    >
      {active && <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 rounded-r-full bg-brand" />}
      <svg
        className={`w-5 h-5 flex-shrink-0 transition-colors duration-150 ${active ? 'text-brand' : 'text-slate-400 group-hover:text-slate-600'}`}
        fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"
      >
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d={icon} />
      </svg>
      <span>{label}</span>
      {locked && (
        <svg className="w-3.5 h-3.5 ml-auto text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-label="Not enabled for your organization">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
        </svg>
      )}
    </Link>
  );
}

function SectionDivider({ label }: { label: string }) {
  return (
    <p className="px-5 pt-5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">{label}</p>
  );
}

export default function Sidebar() {
  const { user, logout, can, hasFeature } = useAuth();
  const path = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  // Close mobile drawer automatically after navigating.
  useEffect(() => {
    setMobileOpen(false);
  }, [path]);

  // Customer-side items still key off the role — USER / ORG_ADMIN hold no
  // permissions by design. Platform items key off the permission that gates the
  // API behind them, so an Intern is not shown four links that all 403.
  const isOrgAdmin = user?.role === 'ORG_ADMIN';
  const isStaff = user?.role === 'ADMINISTRATOR';
  const showServices = isOrgAdmin || (isStaff && can('services.view'));
  const showUsers = isOrgAdmin || (isStaff && (can('users.manage') || can('platform_audit.view')));
  const platform = {
    controlPlane: can('nav.control_plane'),
    pendingOrgs: can('orgs.approve'),
    clients: can('users.manage'),
    rbac: can('roles.manage') || can('orgs.manage'),
    customerServices: can('customer_services.manage'),
    catalog: can('catalog.manage'),
    bots: can('bots.view'),
    squid: can('squid.view'),
    externalApi: can('external_api.view'),
    systemActivity: can('system_activity.view'),
    systemLogs: can('system_activity.view'),
  };
  const showPlatform = Object.values(platform).some(Boolean);
  const roleCfg = roleConfig[user?.role ?? ''] ?? roleConfig['USER']!;
  // Platform staff are ALL 'ADMINISTRATOR' on the legacy enum, so roleCfg paints
  // every one of them rose. Subdivide by the platform role for staff only;
  // USER / ORG_ADMIN keep their existing slate / violet.
  const staffBadge = isStaff ? roleBadgeFor(user?.platformRole) : null;

  const renderSidebarBody = (onNavigate?: () => void) => (
    <>
      {/* Brand mark */}
      <div className="px-5 py-5 border-b border-slate-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative w-10 h-10 rounded-xl overflow-hidden flex items-center justify-center shadow-sm bg-slate-50 border border-slate-100 flex-shrink-0">
            <Image src="/Alert.png" alt="" fill sizes="40px" className="object-cover" />
          </div>
          <div className="flex-1 min-w-0 flex items-center">
            <BrandLogo height={32} />
          </div>
        </div>
        {onNavigate && (
          <button
            type="button"
            onClick={onNavigate}
            aria-label="Close navigation menu"
            className="lg:hidden flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer flex-shrink-0"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto py-2 space-y-0.5">
        <SectionDivider label="Workspace" />
        <NavItem href="/dashboard" label="Dashboard" icon={icons.dashboard} active={path === '/dashboard'} onClick={onNavigate} />
        <NavItem href="/ticketing" label="Ticketing" icon={icons.ticketing} active={path === '/ticketing'} onClick={onNavigate} />
        {/* Features the platform has switched off for an organization stay listed, locked:
            the page itself explains how to get access (see RoleGuard). */}
        {(!isStaff || can('nav.chat')) && (
          <NavItem href="/chat" label="AI Chat" icon={icons.chat} active={path === '/chat'} onClick={onNavigate} locked={!isStaff && !hasFeature('chat')} />
        )}
        {(!isStaff || can('credentials.view')) && (
          <NavItem href="/credentials" label="Credentials" icon={icons.key} active={path === '/credentials'} onClick={onNavigate} locked={!isStaff && !hasFeature('credentials')} />
        )}
        {showServices && <NavItem href="/services" label="Services" icon={icons.services} active={path === '/services'} onClick={onNavigate} locked={isOrgAdmin && !hasFeature('services')} />}
        {(isOrgAdmin || (isStaff && can('squid.view'))) && (
          <NavItem
            href="/squid"
            label="Proxy connections"
            icon={icons.squid}
            active={path === '/squid' || (path.startsWith('/squid/') && path.split('/').length < 3)}
            onClick={onNavigate}
            locked={isOrgAdmin && !hasFeature('squid')}
          />
        )}
        {showUsers && <NavItem href="/users" label="Users" icon={icons.users} active={path === '/users'} onClick={onNavigate} />}

        {showPlatform && (
          <>
            <SectionDivider label="Platform" />
            {platform.controlPlane && <NavItem href="/saas-admin" label="Control Plane" icon={icons.saas} active={path === '/saas-admin'} onClick={onNavigate} />}
            {platform.pendingOrgs && <NavItem href="/saas-admin/pending" label="Pending Orgs" icon={icons.pending} active={path === '/saas-admin/pending'} onClick={onNavigate} />}
            {platform.clients && <NavItem href="/clients" label="Clients" icon={icons.clients} active={path === '/clients'} onClick={onNavigate} />}
            {platform.rbac && <NavItem href="/saas-admin/rbac" label="RBAC & Features" icon={icons.saas} active={path === '/saas-admin/rbac'} onClick={onNavigate} />}
            {platform.customerServices && <NavItem href="/saas-admin/services" label="Customer Services" icon={icons.services} active={path === '/saas-admin/services'} onClick={onNavigate} />}
            {platform.catalog && <NavItem href="/saas-admin/catalog" label="Service Catalog" icon={icons.catalog} active={path === '/saas-admin/catalog'} onClick={onNavigate} />}
            {platform.bots && <NavItem href="/saas-admin/bots" label="Slack Bots" icon={icons.bots} active={path === '/saas-admin/bots'} onClick={onNavigate} />}

            {platform.externalApi && <NavItem href="/saas-admin/api-keys" label="External API" icon={icons.key} active={path === '/saas-admin/api-keys'} onClick={onNavigate} />}
            {platform.systemActivity && <NavItem href="/system-activity" label="System Activity" icon={icons.activity} active={path === '/system-activity'} onClick={onNavigate} />}
            {platform.systemLogs && <NavItem href="/system-logs" label="System Logs" icon={icons.logs} active={path === '/system-logs'} onClick={onNavigate} />}
            {platform.controlPlane && <NavItem href="/saas-admin/settings" label="Settings" icon={icons.settings} active={path === '/saas-admin/settings'} onClick={onNavigate} />}
          </>
        )}

        <SectionDivider label="Account" />
        <NavItem href="/profile" label="My Profile" icon={icons.profile} active={path === '/profile'} onClick={onNavigate} />
      </nav>

      {/* User identity + controls */}
      <div className="border-t border-slate-100 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] space-y-3">
        <div className="flex items-center gap-2.5 px-2">
          <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${
            staffBadge ? `${staffBadge.cls} ring-1 ring-inset ring-current/20` : `bg-gradient-to-br ${roleCfg.avatar} text-white`
          }`}>
            {user?.name?.charAt(0) ?? '?'}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-900 truncate leading-tight">{user?.name}</p>
            <p className="text-xs text-slate-400 truncate">{user?.email}</p>
          </div>
        </div>

        <div className="flex items-center justify-between px-2">
          {user?.role && (
            <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-[0.08em] ${staffBadge?.cls ?? roleCfg.badge}`}>
              <span className="w-1.5 h-1.5 rounded-full bg-current" />
              {staffBadge?.label ?? roleCfg.label}
            </span>
          )}
          {/* Notifications: admin-store staff → escalations (+claim); org admins →
              new tickets; everyone else → updates on their own tickets. Keyed on
              the store permission because that is what gates the endpoint. */}
          {isStaff && can('ticket.store.admin') ? <AdminNotifications />
            : isOrgAdmin ? <OrgNotifications />
            : <UserNotifications />}
        </div>

        {/* Support + sign out */}
        <div>
          <SupportPhone variant="row" />
          <button
            onClick={() => void logout()}
            className="flex w-full items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-red-50 hover:text-red-600 transition-colors duration-150 cursor-pointer"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d={icons.logout} />
            </svg>
            Sign out
          </button>
        </div>
        <p className="px-3 text-xs text-slate-500" aria-label="Application version">Version {process.env.NEXT_PUBLIC_PRODUCT_VERSION}</p>
      </div>
    </>
  );

  const showChatTab = (!isStaff && hasFeature('chat')) || (isStaff && can('nav.chat'));
  const mobileTabs = [
    { href: '/ticketing', label: 'Tickets', icon: icons.ticketing, active: path.startsWith('/ticketing') },
    { href: '/dashboard', label: 'Dashboard', icon: icons.dashboard, active: path === '/dashboard' || path.startsWith('/dashboard/') },
    showChatTab
      ? { href: '/chat', label: 'AI Chat', icon: icons.chat, active: path.startsWith('/chat') }
      : { href: '/profile', label: 'Profile', icon: icons.profile, active: path.startsWith('/profile') },
  ];

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex relative w-60 flex-shrink-0 h-screen flex-col bg-white border-r border-slate-200">
        {renderSidebarBody()}
      </aside>

      {/* Mobile PWA bottom navigation bar (Ticketing-first) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/80 shadow-[0_-4px_20px_-6px_rgba(15,23,42,0.08)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-4 items-center px-2 py-1">
          {mobileTabs.map((t) => (
            <Link
              key={t.href}
              href={t.href}
              className={`relative flex flex-col items-center justify-center gap-1 min-h-[52px] rounded-xl text-[11px] font-semibold transition-transform active:scale-95 ${
                t.active ? 'text-brand' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.active && (
                <motion.span
                  layoutId="mobile-tab-indicator"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-x-3 top-1 bottom-1 rounded-xl bg-brand-50/90 -z-10"
                />
              )}
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={t.active ? 2 : 1.7} d={t.icon} />
              </svg>
              <span>{t.label}</span>
            </Link>
          ))}

          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open full navigation menu"
            className={`relative flex flex-col items-center justify-center gap-1 min-h-[52px] rounded-xl text-[11px] font-semibold transition-transform active:scale-95 cursor-pointer ${
              mobileOpen ? 'text-brand' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
            </svg>
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* Mobile animated slide-over drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
              onClick={() => setMobileOpen(false)}
              aria-hidden="true"
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 34 }}
              className="relative z-10 w-64 max-w-[85vw] h-full flex flex-col bg-white border-r border-slate-200 shadow-2xl"
            >
              {renderSidebarBody(() => setMobileOpen(false))}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}

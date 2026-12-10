'use client';

import React from 'react';
import { motion } from 'framer-motion';
import AmbientBackdrop from '@/components/ui/AmbientBackdrop';
import BrandLogo from '@/components/ui/BrandLogo';
import {
  SecurityConsoleIllustration,
  OrganizationTeamIllustration,
  PasswordRecoveryIllustration,
} from './AuthIllustrations';

export type AuthVariant = 'login' | 'signup' | 'recovery';

const VARIANT_COPY: Record<AuthVariant, { heading: string; caption: string }> = {
  login: {
    heading: 'Multi-tenant Security Operations',
    caption: 'Manage tickets, proxy policies, and organization access from one unified console.',
  },
  signup: {
    heading: 'Onboard Your Organization',
    caption: 'Automatic domain matching, role-based access, and instant ticketing collaboration.',
  },
  recovery: {
    heading: 'Protected Account Access',
    caption: 'Time-limited verification and encrypted recovery keep your workspace secure.',
  },
};

export default function AuthShell({
  variant,
  title,
  subtitle,
  topSlot,
  children,
}: {
  variant: AuthVariant;
  title?: string;
  subtitle?: string;
  topSlot?: React.ReactNode;
  children: React.ReactNode;
}) {
  const copy = VARIANT_COPY[variant];

  return (
    <div className="min-h-screen flex items-center justify-center px-4 sm:px-6 py-10">
      <AmbientBackdrop />
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}
        className="w-full max-w-5xl bg-white/95 backdrop-blur-sm rounded-2xl border border-slate-200/80 shadow-xl overflow-hidden grid grid-cols-1 lg:grid-cols-2"
      >
        {/* Left: Illustration pane (hidden on small screens to keep form focused) */}
        <div className="hidden lg:flex relative flex-col items-center justify-center p-10 bg-gradient-to-br from-blue-50/90 via-slate-50 to-indigo-50/70 border-r border-slate-100">
          <div className="absolute top-6 left-6 grid grid-cols-5 gap-1.5 opacity-35" aria-hidden="true">
            {Array.from({ length: 15 }).map((_, i) => (
              <span key={i} className="w-1.5 h-1.5 rounded-full bg-blue-400" />
            ))}
          </div>

          {variant === 'login' && <SecurityConsoleIllustration />}
          {variant === 'signup' && <OrganizationTeamIllustration />}
          {variant === 'recovery' && <PasswordRecoveryIllustration />}

          <div className="mt-6 text-center max-w-xs">
            <p className="text-sm font-semibold text-slate-800">{copy.heading}</p>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">{copy.caption}</p>
          </div>
        </div>

        {/* Right: Form pane */}
        <div className="p-6 sm:p-10 flex flex-col justify-center">
          <div className="w-full max-w-[400px] mx-auto">
            {topSlot && <div className="flex justify-center mb-6">{topSlot}</div>}

            {(title || subtitle) && (
              <div className="mb-7 text-center">
                <div className="flex justify-center mb-5">
                  <BrandLogo height={44} />
                </div>
                {title && <h1 className="text-2xl font-bold text-slate-900 mb-1 tracking-tight">{title}</h1>}
                {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
              </div>
            )}

            {children}
          </div>
        </div>
      </motion.div>
    </div>
  );
}

'use client';

import React from 'react';
import { motion } from 'framer-motion';
import BrandLogo from '@/components/ui/BrandLogo';
import { PasswordRecoveryIllustration } from './AuthIllustrations';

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
    <div className="min-h-screen w-full grid grid-cols-1 lg:grid-cols-2 bg-white overflow-x-hidden">
      {/* Left: Full-bleed blended illustration pane */}
      <div className="hidden lg:flex relative flex-col items-center justify-center px-12 py-12 bg-gradient-to-br from-[#EAF2FF] via-[#F4F8FF] to-white overflow-hidden">
        {/* Soft ambient radial glow */}
        <div
          className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-blue-200/30 blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-24 right-8 w-80 h-80 rounded-full bg-indigo-100/40 blur-3xl"
          aria-hidden="true"
        />

        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.35, ease: [0.4, 0, 0.2, 1] }}
          className="relative z-10 flex flex-col items-center max-w-lg w-full"
        >
          {variant === 'login' && (
            <img
              src="/auth-login.png"
              alt="BanihalOrb security operations console"
              className="w-full max-w-[460px] h-auto object-contain mix-blend-multiply select-none"
            />
          )}
          {variant === 'signup' && (
            <img
              src="/auth-signup.png"
              alt="Onboard your organization to BanihalOrb"
              className="w-full max-w-[460px] h-auto object-contain mix-blend-multiply select-none"
            />
          )}
          {variant === 'recovery' && <PasswordRecoveryIllustration />}

          <div className="mt-6 text-center max-w-sm">
            <p className="text-base font-semibold text-slate-800">{copy.heading}</p>
            <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">{copy.caption}</p>
          </div>
        </motion.div>
      </div>

      {/* Right: Seamless form pane */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}
        className="flex flex-col justify-center px-6 sm:px-12 lg:px-16 py-10 bg-white"
      >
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
      </motion.div>
    </div>
  );
}

'use client';

import React from 'react';
import { motion } from 'framer-motion';
import SupportPhone from '@/components/SupportPhone';
import BrandLogo from '@/components/ui/BrandLogo';
import { PasswordRecoveryIllustration } from './AuthIllustrations';

export type AuthVariant = 'login' | 'signup' | 'recovery';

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
  return (
    <div className="relative min-h-screen w-full flex items-center justify-center bg-gradient-to-br from-[#F4F8FF] via-white to-[#F7FAFF] overflow-hidden">
      {/* Top-left subtle dot-matrix accent */}
      <div className="pointer-events-none absolute top-8 left-8 hidden sm:grid grid-cols-5 gap-2 opacity-40" aria-hidden="true">
        {Array.from({ length: 20 }).map((_, i) => (
          <span key={i} className="w-1.5 h-1.5 rounded-full bg-blue-300" />
        ))}
      </div>

      {/* Top-right soft corner arc */}
      <div
        className="pointer-events-none absolute -top-28 -right-28 w-80 h-80 rounded-full bg-gradient-to-bl from-blue-100/70 via-blue-50/40 to-transparent"
        aria-hidden="true"
      />

      {/* Bottom-left sweeping wave accent */}
      <svg
        viewBox="0 0 1440 220"
        preserveAspectRatio="none"
        className="pointer-events-none absolute bottom-0 left-0 w-full h-32 sm:h-44 text-blue-100/60"
        aria-hidden="true"
      >
        <path
          d="M0,120 C240,210 480,190 780,125 C1040,68 1260,95 1440,145 L1440,220 L0,220 Z"
          fill="currentColor"
          opacity="0.55"
        />
        <path
          d="M0,165 C280,115 560,215 920,175 C1150,150 1320,175 1440,195 L1440,220 L0,220 Z"
          fill="currentColor"
          opacity="0.35"
        />
      </svg>

      {/* Support number: top-right, clear of the notch in the installed PWA */}
      <SupportPhone className="!absolute z-20 top-[calc(env(safe-area-inset-top)+0.75rem)] right-[calc(env(safe-area-inset-right)+0.75rem)]" />

      {/* Unified two-column content stage */}
      <div className="relative z-10 w-full max-w-6xl mx-auto px-6 sm:px-10 pt-[calc(env(safe-area-inset-top)+4rem)] pb-10 grid grid-cols-1 lg:grid-cols-2 items-center gap-10 lg:gap-14">
        {/* Left: Clean blended illustration */}
        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.35, ease: [0.4, 0, 0.2, 1] }}
          className="hidden lg:flex items-center justify-center"
        >
          {variant === 'login' && (
            <img
              src="/auth-login.png"
              alt="BanihalOrb security operations console"
              className="w-full max-w-[490px] h-auto object-contain mix-blend-multiply select-none"
            />
          )}
          {variant === 'signup' && (
            <img
              src="/auth-signup.png"
              alt="Onboard your organization to BanihalOrb"
              className="w-full max-w-[490px] h-auto object-contain mix-blend-multiply select-none"
            />
          )}
          {variant === 'recovery' && <PasswordRecoveryIllustration />}
        </motion.div>

        {/* Right: Brand + heading + form */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}
          className="w-full max-w-[400px] mx-auto"
        >
          {topSlot && <div className="flex justify-center mb-5">{topSlot}</div>}

          {(title || subtitle) && (
            <div className="mb-6 text-center">
              <div className="flex justify-center mb-5">
                <BrandLogo height={44} />
              </div>
              {title && <h1 className="text-2xl font-bold text-slate-900 mb-1 tracking-tight">{title}</h1>}
              {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
            </div>
          )}

          {children}
        </motion.div>
      </div>
    </div>
  );
}

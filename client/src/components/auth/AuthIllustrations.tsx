import React from 'react';

export function SecurityConsoleIllustration() {
  return (
    <svg viewBox="0 0 360 280" className="w-full max-w-[340px] drop-shadow-sm" aria-hidden="true">
      <ellipse cx="180" cy="245" rx="130" ry="16" fill="#DBEAFE" />
      <path d="M55 190 C30 130, 85 50, 175 45 C265 40, 325 110, 295 195 Z" fill="#EFF6FF" />
      {/* Floating console card */}
      <rect x="75" y="55" width="210" height="125" rx="14" fill="#FFFFFF" stroke="#BFDBFE" strokeWidth="2" />
      <circle cx="95" cy="72" r="4" fill="#93C5FD" />
      <circle cx="108" cy="72" r="4" fill="#BFDBFE" />
      <circle cx="121" cy="72" r="4" fill="#DBEAFE" />
      <rect x="95" y="92" width="55" height="8" rx="4" fill="#E2E8F0" />
      <rect x="95" y="110" width="42" height="8" rx="4" fill="#EFF6FF" />
      <rect x="95" y="128" width="48" height="8" rx="4" fill="#E2E8F0" />
      {/* Shield + Lock */}
      <path d="M180 78 L216 92 V122 C216 144 198 160 180 166 C162 160 144 144 144 122 V92 Z" fill="#2563EB" />
      <rect x="171" y="115" width="18" height="15" rx="3" fill="#FFFFFF" />
      <path d="M175 115 V110 A5 5 0 0 1 185 110 V115" fill="none" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
      {/* Laptop base */}
      <rect x="105" y="170" width="150" height="68" rx="8" fill="#1E40AF" />
      <rect x="112" y="176" width="136" height="54" rx="4" fill="#3B82F6" />
      <path d="M88 238 H272 L262 246 H98 Z" fill="#64748B" />
      {/* Plant accent */}
      <rect x="52" y="205" width="24" height="32" rx="4" fill="#93C5FD" />
      <path d="M64 205 C55 185, 42 180, 44 166 C56 170, 62 186, 64 205 Z" fill="#2563EB" />
      <path d="M64 205 C72 182, 86 176, 84 162 C72 168, 66 184, 64 205 Z" fill="#60A5FA" />
    </svg>
  );
}

export function OrganizationTeamIllustration() {
  return (
    <svg viewBox="0 0 360 280" className="w-full max-w-[340px] drop-shadow-sm" aria-hidden="true">
      <ellipse cx="180" cy="245" rx="130" ry="16" fill="#DBEAFE" />
      <path d="M55 190 C35 120, 95 45, 185 45 C270 45, 320 115, 295 195 Z" fill="#EFF6FF" />
      {/* Buildings */}
      <rect x="132" y="88" width="54" height="145" rx="6" fill="#BFDBFE" />
      <rect x="192" y="112" width="44" height="121" rx="6" fill="#93C5FD" />
      <rect x="142" y="102" width="12" height="12" rx="2" fill="#EFF6FF" />
      <rect x="162" y="102" width="12" height="12" rx="2" fill="#EFF6FF" />
      <rect x="142" y="124" width="12" height="12" rx="2" fill="#EFF6FF" />
      <rect x="162" y="124" width="12" height="12" rx="2" fill="#EFF6FF" />
      {/* Team badge */}
      <circle cx="180" cy="64" r="22" fill="#FFFFFF" stroke="#BFDBFE" strokeWidth="2" />
      <circle cx="180" cy="60" r="5" fill="#2563EB" />
      <path d="M170 72 C170 67, 190 67, 190 72" fill="#2563EB" />
      {/* Stylized team members */}
      <circle cx="102" cy="145" r="11" fill="#1E3A8A" />
      <rect x="88" y="160" width="28" height="73" rx="10" fill="#2563EB" />
      <circle cx="256" cy="138" r="11" fill="#1E3A8A" />
      <rect x="242" y="153" width="28" height="80" rx="10" fill="#3B82F6" />
      <circle cx="180" cy="170" r="10" fill="#1E3A8A" />
      <rect x="164" y="184" width="32" height="49" rx="10" fill="#1D4ED8" />
    </svg>
  );
}

export function PasswordRecoveryIllustration() {
  return (
    <svg viewBox="0 0 360 280" className="w-full max-w-[340px] drop-shadow-sm" aria-hidden="true">
      <ellipse cx="180" cy="245" rx="125" ry="16" fill="#DBEAFE" />
      <path d="M60 190 C35 125, 95 50, 180 48 C265 46, 320 115, 295 192 Z" fill="#EFF6FF" />
      {/* Recovery card */}
      <rect x="95" y="75" width="170" height="125" rx="16" fill="#FFFFFF" stroke="#BFDBFE" strokeWidth="2" />
      {/* Key */}
      <circle cx="155" cy="135" r="24" fill="#EFF6FF" stroke="#2563EB" strokeWidth="3" />
      <circle cx="155" cy="135" r="8" fill="#2563EB" />
      <path d="M179 135 H226 V148 M212 135 V145" stroke="#2563EB" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      {/* Verification check badge */}
      <circle cx="242" cy="84" r="18" fill="#10B981" />
      <path d="M234 84 L240 90 L251 78" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

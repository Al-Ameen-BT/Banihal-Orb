'use client';

import SupportPhone from '@/components/SupportPhone';

const LABEL = { squid: 'Proxy connections', credentials: 'Credentials', chat: 'AI Chat', services: 'Services' } as const;

// Shown in place of a page whose feature the platform has not enabled for this organization.
export default function FeatureLockedDialog({ feature, onClose }: { feature: keyof typeof LABEL; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40" role="dialog" aria-modal="true" aria-labelledby="feature-locked-title">
      <div className="card w-full max-w-sm p-6 text-center space-y-3 bg-white">
        <h2 id="feature-locked-title" className="text-base font-semibold text-slate-900">{LABEL[feature]} isn&apos;t enabled</h2>
        <p className="text-sm text-slate-600">
          This feature isn&apos;t enabled for your organization. To get access, please contact Banihal Technologies.
        </p>
        <SupportPhone variant="text" />
        <button type="button" onClick={onClose} autoFocus
          className="w-full rounded-lg bg-brand text-white text-sm font-semibold py-2 cursor-pointer hover:bg-brand-700">
          Back to dashboard
        </button>
      </div>
    </div>
  );
}

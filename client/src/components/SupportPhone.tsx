// 'row' matches the sidebar's Sign out row; 'text' matches the terms line on auth pages.
const styles = {
  row: 'w-full text-sm gap-2.5 px-3 py-2 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900',
  text: 'w-fit mx-auto gap-1.5 py-2 text-xs text-slate-500 hover:text-brand-700',
};

export default function SupportPhone({ variant, className = '' }: { variant: keyof typeof styles; className?: string }) {
  return (
    <a
      href="tel:18008907006"
      aria-label="Call Banihal Support toll free, 1800 890 7006"
      className={`flex items-center font-medium tabular-nums whitespace-nowrap transition-colors ${styles[variant]} ${className}`}
    >
      <svg className={`${variant === 'text' ? 'w-3.5 h-3.5' : 'w-5 h-5'} flex-shrink-0 text-brand`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
      </svg>
      1800 890 7006
    </a>
  );
}

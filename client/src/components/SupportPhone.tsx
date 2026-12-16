export default function SupportPhone({ className = '' }: { className?: string }) {
  return (
    <a
      href="tel:18008907006"
      aria-label="Call Banihal Support toll free, 1800 890 7006"
      className={`inline-flex items-center justify-center gap-2 min-h-[36px] px-4 rounded-full bg-brand-50 text-brand-700 text-sm font-semibold tabular-nums whitespace-nowrap ring-1 ring-inset ring-brand/15 transition-colors hover:ring-brand/40 ${className}`}
    >
      <svg className="w-4 h-4 flex-shrink-0 text-brand" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
      </svg>
      1800 890 7006
    </a>
  );
}

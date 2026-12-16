export default function SupportPhone({ className = '' }: { className?: string }) {
  return (
    <a
      href="tel:18008907006"
      aria-label="Call Banihal Support toll free, 1800 890 7006"
      className={`inline-flex items-center gap-2 min-h-[36px] pl-1.5 pr-3.5 rounded-full bg-brand text-white text-sm font-semibold tabular-nums whitespace-nowrap shadow-md ring-4 ring-brand/15 transition-transform active:scale-95 hover:brightness-110 ${className}`}
    >
      <span className="flex items-center justify-center w-6 h-6 rounded-full bg-white text-brand">
        <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6.6 10.8a15.1 15.1 0 006.6 6.6l2.2-2.2a1 1 0 011-.25c1.1.37 2.3.57 3.6.57a1 1 0 011 1V20a1 1 0 01-1 1A17 17 0 013 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.57 3.57a1 1 0 01-.25 1.02l-2.22 2.21z" />
        </svg>
      </span>
      1800 890 7006
    </a>
  );
}

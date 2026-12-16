export default function SupportPhone({ className = '' }: { className?: string }) {
  return (
    <p className={`text-xs text-slate-500 ${className}`}>
      Banihal Support (toll free):{' '}
      <a href="tel:18008907006" className="font-semibold text-brand whitespace-nowrap hover:underline">1800 890 7006</a>
    </p>
  );
}

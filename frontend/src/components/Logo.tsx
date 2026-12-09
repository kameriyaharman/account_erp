export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`font-extrabold tracking-tight ${className}`}>
      <span className="text-navy">Clear</span><span className="text-brand-700">Tally</span>
    </span>
  )
}

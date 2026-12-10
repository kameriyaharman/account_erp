export function Wordmark({ className = '', dark = false }: { className?: string; dark?: boolean }) {
  return (
    <span className={`font-display font-extrabold tracking-tight ${className}`}>
      <span className={dark ? 'text-white' : 'text-navy'}>Clear</span><span className={dark ? 'text-white/75' : 'text-radiant'}>Tally</span>
    </span>
  )
}

import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { Input } from './ui'

export type HsnHit = { code: string; description: string; gst_rate: number | null; type: 'goods' | 'service' }

/** HSN / SAC box: type a code or a few words (e.g. "pressure cooker") and pick; it fills the code and GST rate. */
export function HsnInput({ value, onChange, onPick }: { value: string; onChange: (v: string) => void; onPick: (h: HsnHit) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<HsnHit | null>(null)
  useEffect(() => {
    const t = setTimeout(() => setQ(value.trim()), 250)
    return () => clearTimeout(t)
  }, [value])
  const { data = [], isFetching } = useQuery({
    queryKey: ['hsn', q],
    queryFn: () => api<HsnHit[]>('/hsn', { query: { q } }),
    enabled: open && q.length >= 2,
    staleTime: Infinity,
  })

  return (
    <div className="relative">
      <Input
        value={value}
        placeholder="Code or item words"
        autoComplete="off"
        onChange={(e) => { onChange(e.target.value); setOpen(true); setPicked(null) }}
        onFocus={() => value && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {picked && <p className="mt-1 line-clamp-2 text-xs text-slate-500">{picked.description}{picked.gst_rate != null ? ` · usual GST ${picked.gst_rate}% (please confirm)` : ' · pick the GST rate yourself'}</p>}
      {open && q.length >= 2 && (
        <div className="absolute z-30 mt-1 max-h-72 w-[min(28rem,90vw)] overflow-auto rounded-xl border border-slate-200 bg-white p-1 shadow-lift">
          {data.length === 0 && <p className="px-3 py-2 text-sm text-slate-500">{isFetching ? 'Searching…' : 'No match. You can still type the code yourself.'}</p>}
          {data.map((h) => (
            <button
              key={h.code}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onChange(h.code); setPicked(h); setOpen(false); onPick(h) }}
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-brand-50"
            >
              <span className="w-20 shrink-0 font-mono text-sm font-semibold text-navy-900">{h.code}</span>
              <span className="min-w-0 flex-1 text-xs leading-snug text-slate-600">{h.description}</span>
              <span className="shrink-0 text-xs font-semibold text-brand-700">{h.gst_rate != null ? `${h.gst_rate}%` : '—'}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

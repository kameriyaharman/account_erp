import { useRef, useState } from 'react'
import { BadgeCheck, Loader2, TriangleAlert } from 'lucide-react'
import { api } from '../lib/api'
import { Field, Input } from './ui'

export type IfscInfo = { ifsc: string; bank: string | null; branch: string | null; address: string | null; city: string | null; state: string | null }

/** IFSC box: when 11 characters are typed it finds the bank and branch (free public IFSC list). */
export function IfscField({ value, onChange, onResult, label = 'IFSC code', className }: { value: string; onChange: (v: string) => void; onResult: (r: IfscInfo) => void; label?: string; className?: string }) {
  const [s, setS] = useState<{ busy?: boolean; info?: IfscInfo; err?: string }>({})
  const last = useRef('')

  const change = async (raw: string) => {
    const v = raw.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 11)
    onChange(v)
    if (v.length !== 11) { setS({}); last.current = ''; return }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v)) { setS({ err: 'IFSC looks like HDFC0001234: 4 letters, then 0, then 6 letters or numbers.' }); return }
    if (v === last.current) return
    last.current = v
    setS({ busy: true })
    try {
      const r = await api<IfscInfo>(`/ifsc/${v}`)
      if (last.current !== v) return
      setS({ info: r }); onResult(r)
    } catch (e) { if (last.current === v) setS({ err: (e as Error).message }) }
  }

  const hint = s.busy ? <span className="flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" /> Finding bank…</span>
    : s.err ? <span className="flex items-start gap-1.5 text-red-600"><TriangleAlert className="mt-px size-3.5 shrink-0" /> {s.err}</span>
    : s.info ? <span className="flex items-center gap-1.5 text-emerald-700"><BadgeCheck className="size-3.5 shrink-0" /> {s.info.bank}, {s.info.branch}</span>
    : 'Bank and branch fill in by themselves.'

  return (
    <Field label={label} className={className}>
      <Input value={value} onChange={(e) => change(e.target.value)} maxLength={11} placeholder="HDFC0001234" className="font-mono tracking-wider" autoCapitalize="characters" />
      <span className="mt-1.5 block text-xs text-slate-500">{hint}</span>
    </Field>
  )
}

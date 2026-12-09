import { useRef, useState } from 'react'
import { BadgeCheck, Loader2, TriangleAlert } from 'lucide-react'
import { api } from '../lib/api'
import { Field, Input } from './ui'

export type GstinInfo = {
  gstin: string; valid: boolean; state_code: string; state: string | null; pan: string | null
  source: 'offline' | 'cashfree'; found: boolean | null; legal_name: string | null; trade_name: string | null
  address: string | null; city: string | null; pincode: string | null; status: string | null; gst_type?: string
}

/** Fill empty form fields from a GSTIN lookup. State is always taken from the GSTIN. */
export function fillFromGstin<T extends Record<string, string>>(f: T, r: GstinInfo, map: Partial<Record<'name' | 'legal_name' | 'address' | 'city' | 'pincode' | 'pan', keyof T>>): T {
  const next: Record<string, string> = { ...f, state_code: r.state_code }
  const put = (key: keyof T | undefined, v: string | null | undefined) => { if (key && v && !f[key]) next[key as string] = v }
  put(map.name, r.trade_name || r.legal_name)
  put(map.legal_name, r.legal_name)
  put(map.address, r.address)
  put(map.city, r.city)
  put(map.pincode, r.pincode)
  put(map.pan, r.pan)
  return next as T
}

/** GSTIN input that checks the number and fetches business details as soon as 15 characters are typed. */
export function GstinField({ value, onChange, onResult, error, label = 'GSTIN (optional)' }: {
  value: string; onChange: (v: string) => void; onResult: (r: GstinInfo) => void; error?: string; label?: string
}) {
  const [state, setState] = useState<{ busy?: boolean; info?: GstinInfo }>({})
  const last = useRef('')

  const change = async (raw: string) => {
    const v = raw.toUpperCase().replace(/\s/g, '')
    onChange(v)
    if (v.length !== 15) { setState({}); last.current = ''; return }
    if (v === last.current) return
    last.current = v
    setState({ busy: true })
    try {
      const r: GstinInfo = await api(`/gstin/${v}`)
      if (last.current !== v) return
      setState({ info: r })
      if (r.valid) onResult(r)
    } catch { setState({}) }
  }

  const i = state.info
  const hint = state.busy ? (
    <span className="flex items-center gap-1.5 text-slate-500"><Loader2 className="size-3.5 animate-spin" /> Fetching business details…</span>
  ) : !i ? 'Type the 15-digit GSTIN. We fill name, address and state for you.' : !i.valid ? (
    <span className="flex items-center gap-1.5 text-red-600"><TriangleAlert className="size-3.5" /> This GSTIN does not look right. Please check it.</span>
  ) : i.found ? (
    <span className="flex items-center gap-1.5 text-emerald-700"><BadgeCheck className="size-3.5" /> {i.legal_name} · {i.state} · {i.status ?? 'Active'}</span>
  ) : i.found === false ? (
    <span className="flex items-center gap-1.5 text-amber-700"><TriangleAlert className="size-3.5" /> Not found on the GST portal. State filled: {i.state}</span>
  ) : (
    <span className="flex items-center gap-1.5 text-emerald-700"><BadgeCheck className="size-3.5" /> Valid GSTIN · {i.state} · PAN {i.pan}</span>
  )

  return (
    <Field label={label} error={error}>
      <div className="relative">
        <Input value={value} onChange={(e) => change(e.target.value)} maxLength={15} placeholder="27ABCDE1234F1Z5" className="pr-10 font-mono tracking-wider" autoCapitalize="characters" />
        {i?.valid && <BadgeCheck className="absolute right-3 top-1/2 size-5 -translate-y-1/2 text-emerald-600" />}
      </div>
      <span className="mt-1.5 block text-xs text-slate-500">{hint}</span>
    </Field>
  )
}

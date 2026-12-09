import { useRef, useState } from 'react'
import { BadgeCheck, Loader2, RefreshCw, Search, TriangleAlert } from 'lucide-react'
import { api } from '../lib/api'
import { useStates } from '../lib/hooks'
import { Field, Input } from './ui'

export type GstinInfo = {
  gstin: string; valid: boolean; state_code: string; state: string | null; pan: string | null
  source: 'offline' | 'cashfree' | 'gst_portal'; found: boolean | null; needs_captcha?: boolean; error?: string | null; legal_name: string | null; trade_name: string | null
  address: string | null; city: string | null; pincode: string | null; status: string | null; gst_type?: string
}

/** Fill empty form fields from a GSTIN lookup. State is always taken from the GSTIN. */
export function fillFromGstin<T extends Record<string, unknown>>(f: T, r: GstinInfo, map: Partial<Record<'name' | 'legal_name' | 'address' | 'city' | 'pincode' | 'pan' | 'gst_type', keyof T>>): T {
  const next: Record<string, unknown> = { ...f, state_code: r.state_code }
  // fetched from the GST portal: replace address parts; offline info only fills empty fields
  const put = (key: keyof T | undefined, v: string | null | undefined) => { if (key && v && (r.found || !f[key])) next[key as string] = v }
  put(map.name, r.trade_name || r.legal_name)
  put(map.legal_name, r.legal_name)
  put(map.address, r.address)
  put(map.city, r.city)
  put(map.pincode, r.pincode)
  if (map.pan && r.pan) next[map.pan as string] = r.pan // PAN is part of the GSTIN, so it is always right
  if (map.gst_type && r.found) next[map.gst_type as string] = r.gst_type ?? 'regular'
  else if (map.gst_type && (!f[map.gst_type] || f[map.gst_type] === 'unregistered' || f[map.gst_type] === 'consumer')) next[map.gst_type as string] = 'regular'
  return next as T
}

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
export function gstinCheckDigit(first14: string) {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const p = CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(p / 36) + (p % 36)
  }
  return CHARS[(36 - (sum % 36)) % 36]
}

/** Checks a GSTIN while it is being typed. Returns a simple message for the first mistake, or null. */
export function gstinProblem(v: string, stateCodes: string[]): string | null {
  const rules: [RegExp, string][] = [
    ...Array(2).fill([/\d/, 'The first 2 characters are the state code, so they must be numbers (e.g. 27 for Maharashtra).']),
    ...Array(5).fill([/[A-Z]/, 'Characters 3 to 7 are letters (from the PAN).']),
    ...Array(4).fill([/\d/, 'Characters 8 to 11 are numbers (from the PAN).']),
    [/[A-Z]/, 'Character 12 is a letter (the last letter of the PAN).'],
    [/[1-9A-Z]/, 'Character 13 is a number 1-9 or a letter.'],
    [/Z/, 'Character 14 is always the letter Z.'],
    [/[0-9A-Z]/, 'The last character must be a letter or number.'],
  ]
  for (let i = 0; i < Math.min(v.length, 15); i++) if (!rules[i][0].test(v[i])) return rules[i][1]
  if (v.length >= 2 && stateCodes.length && !stateCodes.includes(v.slice(0, 2))) return `${v.slice(0, 2)} is not a state code. The first 2 numbers show the state (e.g. 27 Maharashtra, 07 Delhi).`
  if (v.length === 15 && gstinCheckDigit(v.slice(0, 14)) !== v[14]) return 'This GSTIN has a typing mistake: its last character does not match. Please check each character.'
  return null
}

/** Captcha box for the free GST portal search. The user types the 6 digits they see. */
function PortalCaptcha({ gstin, onDone }: { gstin: string; onDone: (r: GstinInfo) => void }) {
  const [cap, setCap] = useState<{ token: string; image: string } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = async () => {
    setCap(null); setCode(''); setBusy(true)
    try { setCap(await api('/gstin-captcha')) } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }
  const submit = async () => {
    if (!cap || code.length < 6) return
    setBusy(true); setMsg('')
    try {
      const r: GstinInfo = await api(`/gstin/${gstin}`, { query: { token: cap.token, captcha: code } })
      if (r.error) { setMsg(r.error); await load(); return }
      onDone(r)
    } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }

  if (!cap && !busy && !msg) {
    return (
      <button type="button" onClick={load} className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-brand-300 bg-brand-50/60 px-3 py-2.5 text-sm font-semibold text-brand-800 transition hover:bg-brand-50">
        <Search className="size-4" /> Get business name & address from GST portal (free)
      </button>
    )
  }
  return (
    <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <p className="mb-2 text-xs font-medium text-slate-600">Type the 6 numbers you see. This is the GST portal's own check.</p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex h-11 w-36 items-center justify-center overflow-hidden rounded-lg bg-white ring-1 ring-slate-200">
          {cap ? <img src={cap.image} alt="Captcha" className="h-full w-full object-contain" /> : busy ? <Loader2 className="size-4 animate-spin text-slate-400" /> : <span className="text-xs text-slate-400">No captcha</span>}
        </div>
        <button type="button" onClick={load} title="New captcha" className="rounded-lg p-2 text-slate-500 hover:bg-white"><RefreshCw className="size-4" /></button>
        <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" placeholder="123456" autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit() } }}
          className="h-11 w-28 flex-1 rounded-lg border border-slate-200 bg-white px-3 font-mono tracking-[.3em] outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100" />
        <button type="button" onClick={submit} disabled={busy || !cap || code.length < 6} className="h-11 rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white disabled:opacity-50">
          {busy && cap ? <Loader2 className="size-4 animate-spin" /> : 'Get details'}
        </button>
      </div>
      {msg && <p className="mt-2 text-xs font-medium text-red-600">{msg}</p>}
    </div>
  )
}

/** GSTIN input that checks the number and fetches business details as soon as 15 characters are typed. */
export function GstinField({ value, onChange, onResult, onPartial, error, label = 'GSTIN (optional)' }: {
  value: string; onChange: (v: string) => void; onResult: (r: GstinInfo) => void
  /** Called while typing: state from the first 2 digits, PAN from characters 3-12. */
  onPartial?: (p: { state_code?: string; pan?: string }) => void
  error?: string; label?: string
}) {
  const [state, setState] = useState<{ busy?: boolean; info?: GstinInfo; failed?: boolean }>({})
  const [touched, setTouched] = useState(false)
  const { data: states = [] } = useStates()
  const codes = states.map((s) => s.code)
  const last = useRef('')
  const problem = value ? gstinProblem(value, codes) : null

  const change = async (raw: string) => {
    const v = raw.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 15)
    onChange(v)
    const bad = gstinProblem(v, codes)
    if (onPartial && !bad) {
      if (v.length >= 2) onPartial({ state_code: v.slice(0, 2), ...(v.length >= 12 ? { pan: v.slice(2, 12) } : {}) })
    }
    if (v.length !== 15 || bad) { setState({}); last.current = ''; return }
    if (v === last.current) return
    last.current = v
    setState({ busy: true })
    try {
      const r: GstinInfo = await api(`/gstin/${v}`)
      if (last.current !== v) return
      setState({ info: r })
      if (r.valid) onResult(r)
    } catch { if (last.current === v) setState({ failed: true }) }
  }

  const i = state.info
  const red = (t: string) => <span className="flex items-start gap-1.5 text-red-600"><TriangleAlert className="mt-px size-3.5 shrink-0" /> {t}</span>
  const hint = problem ? red(problem)
    : state.busy ? <span className="flex items-center gap-1.5 text-slate-500"><Loader2 className="size-3.5 animate-spin" /> Checking GSTIN…</span>
    : value && value.length < 15 ? (touched ? red(`GSTIN has 15 characters. You have typed ${value.length}.`) : `${15 - value.length} more character${value.length === 14 ? '' : 's'}…`)
    : state.failed ? red('Could not check the GSTIN right now. You can still save; it will be checked again.')
    : !i ? 'Type the 15-character GSTIN. We fill name, address, state and PAN for you.'
    : !i.valid ? red('This GSTIN does not look right. Please check it.')
    : i.found ? <span className="flex items-center gap-1.5 text-emerald-700"><BadgeCheck className="size-3.5" /> {i.legal_name} · {i.state} · {i.status ?? 'Active'}</span>
    : i.found === false ? <span className="flex items-center gap-1.5 text-amber-700"><TriangleAlert className="size-3.5" /> Not found on the GST portal. Please check the number. State filled: {i.state}</span>
    : <span className="flex items-center gap-1.5 text-emerald-700"><BadgeCheck className="size-3.5" /> Valid GSTIN · {i.state} · PAN {i.pan}</span>

  return (
    <Field label={label} error={error}>
      <div className="relative">
        <Input value={value} onChange={(e) => change(e.target.value)} onBlur={() => setTouched(true)} onFocus={() => setTouched(false)} maxLength={15} placeholder="27ABCDE1234F1Z5"
          className={`pr-10 font-mono tracking-wider ${problem || (touched && value && value.length < 15) ? 'border-red-300 focus:border-red-400 focus:ring-red-100' : ''}`} autoCapitalize="characters" />
        {i?.valid && <BadgeCheck className="absolute right-3 top-1/2 size-5 -translate-y-1/2 text-emerald-600" />}
      </div>
      <span className="mt-1.5 block text-xs text-slate-500">{hint}</span>
      {i?.valid && i.needs_captcha && !i.found && (
        <PortalCaptcha gstin={i.gstin} onDone={(r) => { setState({ info: r }); onResult(r) }} />
      )}
    </Field>
  )
}

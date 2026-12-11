import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BadgeIndianRupee, Check, ChevronDown, Plane, ShieldCheck, Users } from 'lucide-react'
import { ApiError, api, post } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useStates } from '../../lib/hooks'
import { Wordmark } from '../../components/Logo'
import { Button, Field, Input, Select, cx } from '../../components/ui'

type Doc = { id: number; key: string; title: string; version: number; body: string }

const PERKS = [
  { icon: BadgeIndianRupee, text: 'Earn commission on every new sale and renewal' },
  { icon: Users, text: 'Add and manage your clients from one portal' },
  { icon: ShieldCheck, text: 'Monthly withdrawal straight to your bank' },
  { icon: Plane, text: 'Top partners win an international trip to Thailand' },
]

export function PartnerSignup() {
  const { partnerSignup } = useAuth()
  const navigate = useNavigate()
  const { data: states = [] } = useStates()
  const { data: legal } = useQuery({ queryKey: ['partner-agreements'], queryFn: () => api<{ documents: Doc[]; otp_required: boolean }>('/partner/agreements') })
  const [f, setF] = useState({ name: '', firm_name: '', mobile: '', email: '', password: '', address: '', city: '', state_code: '', pincode: '', pan: '', otp: '' })
  const [accepted, setAccepted] = useState<number[]>([])
  const [open, setOpen] = useState<number | null>(null)
  const [otpSent, setOtpSent] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState('')
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })
  const docs = legal?.documents ?? []
  const all = docs.length > 0 && docs.every((d) => accepted.includes(d.id))

  const sendOtp = async () => {
    setBusy('otp'); setError(null)
    try { await post('/partner/otp', { email: f.email, purpose: 'signup' }); setOtpSent(true) } catch (e) { setError(e as ApiError) } finally { setBusy('') }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy('save'); setError(null)
    try {
      await partnerSignup({ ...f, pan: f.pan.toUpperCase(), accepted })
      navigate('/partner/kyc')
    } catch (err) {
      setError(err as ApiError)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } finally { setBusy('') }
  }
  const err = (k: string) => error?.field(k)

  return (
    <div className="min-h-dvh bg-slate-50">
      <div className="hero-radiant relative overflow-hidden px-4 pb-24 pt-6 text-white md:px-8">
        <div className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-mint/20 blur-3xl" />
        <div className="relative mx-auto flex max-w-5xl items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5"><img src="/icon.svg" className="size-9 rounded-xl bg-white p-1" alt="" /><Wordmark dark className="text-xl" /></Link>
          <Link to="/login" className="rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold ring-1 ring-white/25 hover:bg-white/15">Partner log in</Link>
        </div>
        <div className="relative mx-auto mt-10 max-w-5xl">
          <p className="text-sm font-semibold uppercase tracking-wider text-mint">ClearTally Partner Program</p>
          <h1 className="mt-2 max-w-2xl text-[30px] font-extrabold leading-tight md:text-[40px]">Sell ClearTally. Earn on every sale and every renewal.</h1>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {PERKS.map((p) => <div key={p.text} className="flex items-center gap-3 rounded-2xl bg-white/10 p-3 text-sm ring-1 ring-white/15"><span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/15"><p.icon className="size-5" /></span>{p.text}</div>)}
          </div>
        </div>
      </div>

      <form onSubmit={submit} className="relative mx-auto -mt-14 max-w-5xl space-y-4 px-4 pb-16 md:px-8">
        <div className="rounded-3xl border border-slate-200/70 bg-white p-5 shadow-lift md:p-7">
          <h2 className="text-lg font-bold">1. Your details</h2>
          <p className="mb-4 text-sm text-slate-500">Photo, Aadhaar and bank proof are uploaded in the next step, after you sign up.</p>
          {error && !Object.keys(error.errors ?? {}).length && <p className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Full name (as on PAN)" error={err('name')}><Input value={f.name} onChange={set('name')} required autoFocus /></Field>
            <Field label="Firm / business name (optional)" error={err('firm_name')}><Input value={f.firm_name} onChange={set('firm_name')} /></Field>
            <Field label="Mobile number" error={err('mobile')}><Input value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })} inputMode="tel" placeholder="10 digits" required /></Field>
            <Field label="Email" error={err('email')}>
              <div className="flex gap-2">
                <Input type="email" value={f.email} onChange={(e) => { setF({ ...f, email: e.target.value }); setOtpSent(false) }} required />
                {legal?.otp_required && <Button type="button" variant="secondary" className="h-11 shrink-0 md:h-10" onClick={sendOtp} loading={busy === 'otp'} disabled={!f.email}>{otpSent ? 'Resend code' : 'Send code'}</Button>}
              </div>
            </Field>
            {legal?.otp_required && <Field label="Email code" hint={otpSent ? 'Check your inbox for a 6-digit code.' : 'Press "Send code" first.'} error={err('otp')}><Input inputMode="numeric" maxLength={6} value={f.otp} onChange={(e) => setF({ ...f, otp: e.target.value.replace(/\D/g, '') })} required /></Field>}
            <Field label="Password" hint="At least 8 characters" error={err('password')}><Input type="password" autoComplete="new-password" value={f.password} onChange={set('password')} required minLength={8} /></Field>
            <Field label="PAN" error={err('pan')}><Input value={f.pan} onChange={(e) => setF({ ...f, pan: e.target.value.toUpperCase().slice(0, 10) })} placeholder="ABCDE1234F" required className="uppercase" /></Field>
            <Field label="Complete address" error={err('address')} className="md:col-span-2"><Input value={f.address} onChange={set('address')} placeholder="House / shop no., street, area" required /></Field>
            <Field label="City" error={err('city')}><Input value={f.city} onChange={set('city')} required /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="State" error={err('state_code')}>
                <Select value={f.state_code} onChange={set('state_code')} required>
                  <option value="">Select</option>
                  {states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                </Select>
              </Field>
              <Field label="PIN code" error={err('pincode')}><Input value={f.pincode} onChange={(e) => setF({ ...f, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" required /></Field>
            </div>
          </div>
        </div>

        <div className="rounded-3xl border border-slate-200/70 bg-white p-5 shadow-card md:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="text-lg font-bold">2. Agreements</h2><p className="text-sm text-slate-500">Please read and accept all {docs.length || 8} agreements. Tap a title to read it.</p></div>
            <label className="flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-800 ring-1 ring-brand-100">
              <input type="checkbox" className="size-4 accent-brand-800" checked={all} onChange={(e) => setAccepted(e.target.checked ? docs.map((d) => d.id) : [])} /> I accept all
            </label>
          </div>
          {err('accepted') && <p className="mt-2 text-sm text-red-600">{err('accepted')}</p>}
          <div className="mt-4 divide-y divide-slate-100 rounded-2xl border border-slate-200">
            {docs.map((d) => (
              <div key={d.id}>
                <div className="flex items-center gap-3 px-4 py-3">
                  <input type="checkbox" className="size-4 shrink-0 accent-brand-800" checked={accepted.includes(d.id)} onChange={(e) => setAccepted(e.target.checked ? [...accepted, d.id] : accepted.filter((x) => x !== d.id))} aria-label={`Accept ${d.title}`} />
                  <button type="button" onClick={() => setOpen(open === d.id ? null : d.id)} className="flex flex-1 items-center justify-between text-left text-sm font-medium text-slate-800">
                    <span>{d.title} <span className="text-xs font-normal text-slate-400">v{d.version}</span></span>
                    <ChevronDown className={cx('size-4 text-slate-400 transition', open === d.id && 'rotate-180')} />
                  </button>
                </div>
                {open === d.id && <pre className="mx-4 mb-3 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3 font-sans text-[13px] leading-relaxed text-slate-700">{d.body}</pre>}
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">We record the date, time, IP address and version of each agreement you accept.</p>
        </div>

        <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-between">
          <p className="text-sm text-slate-500">Already a partner? <Link to="/login" className="font-medium text-brand-700">Log in</Link></p>
          <Button size="lg" className="w-full sm:w-auto" loading={busy === 'save'} disabled={!all}><Check className="size-4" /> Create partner account</Button>
        </div>
      </form>
    </div>
  )
}

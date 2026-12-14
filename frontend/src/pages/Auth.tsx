import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ApiError, post } from '../lib/api'
import { GstinField, fillFromGstin } from '../components/GstinField'
import { Check } from 'lucide-react'
import { Wordmark } from '../components/Logo'
import { useAuth } from '../lib/auth'
import { useStates } from '../lib/hooks'
import { Button, Field, Input, Select } from '../components/ui'
import { SUPPORT_EMAIL } from '../lib/brand'

const POINTS = [
  'GST invoices in 30 seconds, share on WhatsApp',
  'Upload a bank statement PDF, entries are made for you',
  'Tally import / export, one click',
  'Works on mobile, laptop and tablet',
]

export function Shell({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden overflow-hidden hero-radiant p-12 text-white lg:flex lg:flex-col">
        <div className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-mint/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -left-16 size-96 rounded-full bg-sky-400/10 blur-3xl" />
        <Link to="/" className="relative flex items-center gap-2.5"><img src="/icon.svg" className="size-10 rounded-xl bg-white p-1" alt="" /><Wordmark dark className="text-2xl" /></Link>
        <div className="relative my-auto max-w-md">
          <h2 className="text-[40px] font-extrabold leading-[1.1]">Accounting so simple, <span className="text-radiant-light">anyone</span> can do it.</h2>
          <p className="mt-4 text-lg text-white/70">Billing, GST, stock and bank, all in one place for Indian businesses.</p>
          <ul className="mt-8 space-y-3">
            {POINTS.map((p) => <li key={p} className="flex items-center gap-3 text-white/90"><span className="flex size-6 items-center justify-center rounded-full bg-mint/20 text-mint"><Check className="size-3.5" strokeWidth={3} /></span>{p}</li>)}
          </ul>
        </div>
        <p className="relative text-sm text-white/50">© ClearTally · Powered by Chatturai Productions Pvt Ltd</p>
      </div>
      <div className="flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md animate-rise">
          <Link to="/" className="mb-6 flex items-center justify-center gap-2.5 lg:hidden"><img src="/icon.svg" className="size-10" alt="" /><Wordmark className="text-2xl" /></Link>
          <div className="rounded-3xl border border-slate-200/70 bg-white p-6 shadow-lift md:p-8">
            <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
            <p className="mb-6 mt-1 text-sm text-slate-500">{sub}</p>
            {children}
          </div>
          <p className="mt-4 text-center text-xs text-slate-500">Need help? Mail <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-brand-700 hover:underline">{SUPPORT_EMAIL}</a></p>
        </div>
      </div>
    </div>
  )
}

export function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [otp, setOtp] = useState('')
  const [needOtp, setNeedOtp] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (await login(email, password, needOtp ? otp : undefined)) { setNeedOtp(true); return }
      navigate('/')
    } catch (err) {
      setError(err as ApiError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Shell title="Welcome back" sub="Log in to your books or your partner portal">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email" error={error?.field('email')}><Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
        <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        {needOtp && <Field label="6-digit code sent to your email" error={error?.field('otp')}><Input inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} required autoFocus /></Field>}
        {error && !error.field('email') && !error.field('otp') && <p className="text-sm text-red-600">{error.message}</p>}
        <Button size="lg" className="w-full" loading={busy}>{needOtp ? 'Verify and log in' : 'Log in'}</Button>
        <p className="text-right text-[13px]"><Link to="/forgot-password" className="font-medium text-brand-700 hover:underline">Forgot password?</Link></p>
      </form>
      <p className="mt-6 text-center text-sm text-slate-500">New here? <Link to="/signup" className="font-medium text-brand-700">Start free trial</Link></p>
      <p className="mt-2 text-center text-sm text-slate-500">Want to sell ClearTally? <Link to="/partner/signup" className="font-medium text-brand-700">Become a partner</Link></p>
    </Shell>
  )
}

export function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [done, setDone] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try { await post('/auth/forgot', { email }); setDone(true) } catch (err) { setError(err as ApiError) } finally { setBusy(false) }
  }
  return (
    <Shell title="Forgot password" sub="We will email you a link to set a new password">
      {done ? <p className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">If this email is registered, a reset link is on its way. Please check your inbox (and spam folder).</p> : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email" error={error?.field('email')}><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
          {error && !error.field('email') && <p className="text-sm text-red-600">{error.message}</p>}
          <Button size="lg" className="w-full" loading={busy}>Send reset link</Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm text-slate-500"><Link to="/login" className="font-medium text-brand-700">Back to log in</Link></p>
    </Shell>
  )
}

/** Opened from an email or WhatsApp link: set a new password (also the first password of a partner-created client). */
export function SetPassword() {
  const [params] = useSearchParams()
  const email = params.get('email') ?? ''
  const [f, setF] = useState({ password: '', password_confirmation: '' })
  const [done, setDone] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try { await post('/auth/set-password', { email, token: params.get('token'), ...f }); setDone(true) } catch (err) { setError(err as ApiError) } finally { setBusy(false) }
  }
  return (
    <Shell title="Set your password" sub={email}>
      {done ? (
        <div className="space-y-4"><p className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">Your password is set. You can log in now.</p><Link to="/login"><Button size="lg" className="w-full">Go to log in</Button></Link></div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="New password" hint="At least 8 characters" error={error?.field('password')}><Input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={8} autoFocus /></Field>
          <Field label="Type it again"><Input type="password" autoComplete="new-password" value={f.password_confirmation} onChange={(e) => setF({ ...f, password_confirmation: e.target.value })} required minLength={8} /></Field>
          {error?.field('token') && <p className="text-sm text-red-600">{error.field('token')}</p>}
          <Button size="lg" className="w-full" loading={busy}>Save password</Button>
        </form>
      )}
    </Shell>
  )
}

export function Signup() {
  const { signup } = useAuth()
  const navigate = useNavigate()
  const { data: states = [] } = useStates()
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '', business_name: '', gstin: '', state_code: '', address: '', city: '', pincode: '' })
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })


  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await signup({ ...f, gstin: f.gstin || null, state_code: f.state_code || null })
      navigate('/')
    } catch (err) {
      setError(err as ApiError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Shell title="Start your free trial" sub="14 days free. No card needed. Takes one minute.">
      <form onSubmit={submit} className="space-y-4">
        <GstinField value={f.gstin} error={error?.field('gstin')} onChange={(v) => setF((p) => ({ ...p, gstin: v }))}
          onResult={(r) => setF((p) => fillFromGstin(p, r, { name: 'business_name', address: 'address', city: 'city', pincode: 'pincode' }))} />
        <Field label="Business name" error={error?.field('business_name')}><Input value={f.business_name} onChange={set('business_name')} placeholder="e.g. Sharma Traders" required /></Field>
        <Field label="Address (optional)" hint={f.gstin ? 'Filled from the GSTIN when found.' : undefined} error={error?.field('address')}><Input value={f.address} onChange={set('address')} placeholder="Shop / building, street, area" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="City" error={error?.field('city')}><Input value={f.city} onChange={set('city')} /></Field>
          <Field label="PIN code" error={error?.field('pincode')}><Input value={f.pincode} onChange={(e) => setF({ ...f, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" /></Field>
        </div>
        {!f.gstin && (
          <Field label="State" error={error?.field('state_code')}>
            <Select value={f.state_code} onChange={set('state_code')} required>
              <option value="">Select state</option>
              {states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
            </Select>
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Your name" error={error?.field('name')}><Input value={f.name} onChange={set('name')} required /></Field>
          <Field label="Mobile"><Input value={f.phone} onChange={set('phone')} inputMode="tel" /></Field>
        </div>
        <Field label="Email" error={error?.field('email')}><Input type="email" value={f.email} onChange={set('email')} required /></Field>
        <Field label="Password" hint="At least 8 characters" error={error?.field('password')}><Input type="password" value={f.password} onChange={set('password')} required minLength={8} /></Field>
        <Button size="lg" className="w-full" loading={busy}>Create my account</Button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-500">Already have an account? <Link to="/login" className="font-medium text-brand-700">Log in</Link></p>
    </Shell>
  )
}

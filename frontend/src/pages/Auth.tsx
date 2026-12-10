import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError } from '../lib/api'
import { GstinField, fillFromGstin } from '../components/GstinField'
import { Check } from 'lucide-react'
import { Wordmark } from '../components/Logo'
import { useAuth } from '../lib/auth'
import { useStates } from '../lib/hooks'
import { Button, Field, Input, Select } from '../components/ui'

const POINTS = [
  'GST invoices in 30 seconds, share on WhatsApp',
  'Bank statement PDF se entries apne aap',
  'Tally import / export, one click',
  'Works on mobile, laptop and tablet',
]

function Shell({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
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
        <p className="relative text-sm text-white/50">© ClearTally · Powered by H.P. Associates</p>
      </div>
      <div className="flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md animate-rise">
          <Link to="/" className="mb-6 flex items-center justify-center gap-2.5 lg:hidden"><img src="/icon.svg" className="size-10" alt="" /><Wordmark className="text-2xl" /></Link>
          <div className="rounded-3xl border border-slate-200/70 bg-white p-6 shadow-lift md:p-8">
            <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
            <p className="mb-6 mt-1 text-sm text-slate-500">{sub}</p>
            {children}
          </div>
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
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await login(email, password)
      navigate('/')
    } catch (err) {
      setError(err as ApiError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Shell title="Welcome back" sub="Log in to your books">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email" error={error?.field('email')}><Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
        <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <Button size="lg" className="w-full" loading={busy}>Log in</Button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-500">New here? <Link to="/signup" className="font-medium text-brand-700">Start free trial</Link></p>
    </Shell>
  )
}

export function Signup() {
  const { signup } = useAuth()
  const navigate = useNavigate()
  const { data: states = [] } = useStates()
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '', business_name: '', gstin: '', state_code: '' })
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
          onResult={(r) => setF((p) => fillFromGstin(p, r, { name: 'business_name' }))} />
        <Field label="Business name" error={error?.field('business_name')}><Input value={f.business_name} onChange={set('business_name')} placeholder="e.g. Sharma Traders" required /></Field>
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

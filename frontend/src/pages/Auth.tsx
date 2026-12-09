import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError, api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useStates } from '../lib/hooks'
import { Button, Field, Input, Select } from '../components/ui'

function Shell({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-gradient-to-br from-brand-50 via-white to-sky-50 px-4 py-10">
      <div className="w-full max-w-md">
        <img src="/logo.png" alt="ClearTally: ERP, smart accounting" className="mx-auto mb-6 h-14 w-auto" />
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-brand-900/5 md:p-8">
          <h1 className="text-xl font-semibold">{title}</h1>
          <p className="mb-6 text-sm text-slate-500">{sub}</p>
          {children}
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
  const [gstInfo, setGstInfo] = useState<string>('')
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })

  const checkGstin = async (v: string) => {
    setF((p) => ({ ...p, gstin: v.toUpperCase() }))
    if (v.length !== 15) return setGstInfo('')
    const r = await api(`/gstin/${v}`)
    setGstInfo(r.valid ? `Valid GSTIN · ${r.state}` : 'This GSTIN does not look right')
    if (r.valid) setF((p) => ({ ...p, state_code: r.state_code }))
  }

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
        <Field label="Business name" error={error?.field('business_name')}><Input value={f.business_name} onChange={set('business_name')} placeholder="e.g. Sharma Traders" required autoFocus /></Field>
        <Field label="GSTIN (optional)" hint={gstInfo || 'We fill your state from it'} error={error?.field('gstin')}>
          <Input value={f.gstin} onChange={(e) => checkGstin(e.target.value)} maxLength={15} placeholder="27ABCDE1234F1Z5" />
        </Field>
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

import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError, post, put } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useStates } from '../lib/hooks'
import { Button, Card, ErrorBox, Field, Input, PageHeader, Select } from '../components/ui'

const blank = { name: '', legal_name: '', gstin: '', state_code: '', pan: '', address: '', city: '', pincode: '', phone: '', email: '' }

function CompanyFields({ f, set, error }: { f: typeof blank; set: (k: keyof typeof blank, v: string) => void; error: ApiError | null }) {
  const { data: states = [] } = useStates()
  return (
    <Card className="grid gap-4 p-5 md:grid-cols-2">
      <Field label="Business name" error={error?.field('name')}><Input value={f.name} onChange={(e) => set('name', e.target.value)} required /></Field>
      <Field label="Legal name"><Input value={f.legal_name} onChange={(e) => set('legal_name', e.target.value)} /></Field>
      <Field label="GSTIN" error={error?.field('gstin')}><Input value={f.gstin} maxLength={15} onChange={(e) => set('gstin', e.target.value.toUpperCase())} /></Field>
      <Field label="State" error={error?.field('state_code')}><Select value={f.state_code} onChange={(e) => set('state_code', e.target.value)} required><option value="">Select</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</Select></Field>
      <Field label="PAN"><Input value={f.pan} maxLength={10} onChange={(e) => set('pan', e.target.value.toUpperCase())} /></Field>
      <Field label="Phone"><Input value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
      <Field label="Address" className="md:col-span-2"><Input value={f.address} onChange={(e) => set('address', e.target.value)} /></Field>
      <Field label="City"><Input value={f.city} onChange={(e) => set('city', e.target.value)} /></Field>
      <Field label="PIN code"><Input value={f.pincode} onChange={(e) => set('pincode', e.target.value)} /></Field>
      <Field label="Email" error={error?.field('email')}><Input type="email" value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
    </Card>
  )
}

const clean = (f: typeof blank) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === '' ? null : v]))

export function Settings() {
  const { company, refresh } = useAuth()
  const [f, setF] = useState(blank)
  const [error, setError] = useState<ApiError | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (company) setF(Object.fromEntries(Object.keys(blank).map((k) => [k, (company as any)[k] ?? ''])) as typeof blank) }, [company])
  const save = async () => {
    setError(null); setSaved(false)
    try { await put('/company', clean(f)); await refresh(); setSaved(true) } catch (e) { setError(e as ApiError) }
  }
  return (
    <div>
      <PageHeader title="Company settings" subtitle="These details print on your invoices." />
      <ErrorBox error={error} />
      <CompanyFields f={f} set={(k, v) => setF({ ...f, [k]: v })} error={error} />
      <div className="mt-4 flex items-center gap-3"><Button size="lg" onClick={save}>Save changes</Button>{saved && <span className="text-sm text-emerald-700">Saved</span>}</div>
    </div>
  )
}

export function NewCompany() {
  const { switchCompany } = useAuth()
  const navigate = useNavigate()
  const [f, setF] = useState(blank)
  const [error, setError] = useState<ApiError | null>(null)
  const save = async () => {
    setError(null)
    try { const c = await post('/companies', clean(f)); switchCompany(c.id) } catch (e) { setError(e as ApiError) }
  }
  return (
    <div>
      <PageHeader title="Add another company" subtitle="Each company has its own books, GST and invoices." />
      <ErrorBox error={error} />
      <CompanyFields f={f} set={(k, v) => setF({ ...f, [k]: v })} error={error} />
      <div className="mt-4 flex gap-2"><Button size="lg" onClick={save}>Create company</Button><Button size="lg" variant="secondary" onClick={() => navigate(-1)}>Cancel</Button></div>
    </div>
  )
}

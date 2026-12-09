import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError, post, put } from '../lib/api'
import { GstinField, fillFromGstin } from '../components/GstinField'
import { useAuth } from '../lib/auth'
import { useLedgers, useStates } from '../lib/hooks'
import { Button, Card, ErrorBox, Field, Input, PageHeader, Select } from '../components/ui'

const DEFAULT_TERMS = 'Goods once sold will not be taken back.\nInterest @18% p.a. will be charged if payment is delayed beyond the due date.\nSubject to local jurisdiction.'

const blank = { name: '', legal_name: '', gstin: '', state_code: '', pan: '', address: '', city: '', pincode: '', phone: '', email: '' }

function CompanyFields({ f, set, setAll, error }: { f: typeof blank; set: (k: keyof typeof blank, v: string) => void; setAll: (f: typeof blank) => void; error: ApiError | null }) {
  const { data: states = [] } = useStates()
  return (
    <Card className="grid gap-4 p-5 md:grid-cols-2">
      <Field label="Business name" error={error?.field('name')}><Input value={f.name} onChange={(e) => set('name', e.target.value)} required /></Field>
      <Field label="Legal name"><Input value={f.legal_name} onChange={(e) => set('legal_name', e.target.value)} /></Field>
      <GstinField label="GSTIN" value={f.gstin} error={error?.field('gstin')} onChange={(v) => set('gstin', v)}
        onResult={(r) => setAll(fillFromGstin(f, r, { name: 'name', legal_name: 'legal_name', address: 'address', city: 'city', pincode: 'pincode', pan: 'pan' }))} />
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
  const { data: banks = [] } = useLedgers('bank')
  const [inv, setInv] = useState({ invoice_terms: '', invoice_note: '', upi_id: '', invoice_bank_ledger_id: '' })
  useEffect(() => { const st = company?.settings ?? {}; setInv({ invoice_terms: st.invoice_terms ?? DEFAULT_TERMS, invoice_note: st.invoice_note ?? 'Thank you for your business!', upi_id: st.upi_id ?? '', invoice_bank_ledger_id: st.invoice_bank_ledger_id ? String(st.invoice_bank_ledger_id) : '' }) }, [company])
  const save = async () => {
    setError(null); setSaved(false)
    const settings = { ...(company?.settings ?? {}), ...inv, upi_id: inv.upi_id || null, invoice_bank_ledger_id: inv.invoice_bank_ledger_id ? Number(inv.invoice_bank_ledger_id) : null }
    try { await put('/company', { ...clean(f), settings }); await refresh(); setSaved(true) } catch (e) { setError(e as ApiError) }
  }
  return (
    <div>
      <PageHeader title="Company settings" subtitle="These details print on your invoices." />
      <ErrorBox error={error} />
      <CompanyFields f={f} set={(k, v) => setF((p) => ({ ...p, [k]: v }))} setAll={setF} error={error} />
      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">Invoice settings</h2>
      <Card className="grid gap-4 p-5 md:grid-cols-2">
        <Field label="Bank account shown on invoice" hint="Customers see this to pay you">
          <Select value={inv.invoice_bank_ledger_id} onChange={(e) => setInv({ ...inv, invoice_bank_ledger_id: e.target.value })}>
            <option value="">First bank account with details</option>
            {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </Field>
        <Field label="UPI ID" hint="A QR code to pay is printed on every invoice"><Input value={inv.upi_id} placeholder="yourshop@okhdfcbank" onChange={(e) => setInv({ ...inv, upi_id: e.target.value })} /></Field>
        <Field label="Terms & conditions" hint="One point per line" className="md:col-span-2">
          <textarea rows={4} value={inv.invoice_terms} onChange={(e) => setInv({ ...inv, invoice_terms: e.target.value })} className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgb(15_23_42/.04)] outline-none transition focus:border-brand-500 focus:ring-4 focus:ring-brand-100" />
        </Field>
        <Field label="Footer note" className="md:col-span-2"><Input value={inv.invoice_note} onChange={(e) => setInv({ ...inv, invoice_note: e.target.value })} /></Field>
      </Card>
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
      <CompanyFields f={f} set={(k, v) => setF((p) => ({ ...p, [k]: v }))} setAll={setF} error={error} />
      <div className="mt-4 flex gap-2"><Button size="lg" onClick={save}>Create company</Button><Button size="lg" variant="secondary" onClick={() => navigate(-1)}>Cancel</Button></div>
    </div>
  )
}

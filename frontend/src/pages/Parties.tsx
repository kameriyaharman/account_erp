import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Users } from 'lucide-react'
import { ApiError, api, post, put } from '../lib/api'
import { useLedgers, useStates, type Ledger } from '../lib/hooks'
import { Button, Card, Empty, ErrorBox, Field, Input, SearchInput, Modal, PageHeader, Select, Spinner } from '../components/ui'
import { GstinField, fillFromGstin, type GstinInfo } from '../components/GstinField'

export function PartyList() {
  const [search, setSearch] = useState('')
  const { data = [], isLoading } = useLedgers('party', search)
  return (
    <div>
      <PageHeader title="Customers & suppliers" actions={<Link to="/parties/new"><Button><Plus className="size-4" /> Add</Button></Link>} />
      <SearchInput placeholder="Search by name, GSTIN or phone" value={search} onChange={(e) => setSearch(e.target.value)} className="mb-4" />
      <Card>
        {isLoading ? <Spinner /> : data.length === 0 ? (
          <Empty icon={<Users className="size-6" />} title="No customers or suppliers yet" text="Add them once and pick them in every invoice." action={<Link to="/parties/new"><Button>Add first one</Button></Link>} />
        ) : data.map((p) => (
          <div key={p.id} className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 transition-colors last:border-0 hover:bg-slate-50/70 md:px-5">
            <span className={`flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-bold ${p.group?.name === 'Sundry Creditors' ? 'bg-indigo-50 text-indigo-600' : 'bg-brand-50 text-brand-700'}`}>{p.name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
            <Link to={`/reports/ledger/${p.id}`} className="min-w-0 flex-1">
              <p className="truncate font-semibold text-slate-800">{p.name}</p>
              <p className="text-xs text-slate-500">{[p.group?.name, p.gstin, p.phone, p.state_name].filter(Boolean).join(' · ')}</p>
            </Link>
            <Link to={`/parties/${p.id}/edit`} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">Edit</Link>
          </div>
        ))}
      </Card>
    </div>
  )
}

type PartyFields = { name: string; party_kind: string; gstin: string; state_code: string; phone: string; email: string; address: string; city: string; pincode: string; credit_days: string; opening_balance: string; opening_side: string }
const empty: PartyFields = { name: '', party_kind: 'customer', gstin: '', state_code: '', phone: '', email: '', address: '', city: '', pincode: '', credit_days: '', opening_balance: '', opening_side: 'dr' }

function usePartyForm(initial: PartyFields) {
  const [f, setF] = useState(initial)
  const { data: states = [] } = useStates()
  const set = (k: keyof PartyFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }))
  const onGstin = (r: GstinInfo) => setF((p) => fillFromGstin(p, r, { name: 'name', address: 'address', city: 'city', pincode: 'pincode' }))
  const body = () => ({ ...f, type: 'party', gstin: f.gstin || null, state_code: f.state_code || null, credit_days: f.credit_days || null, opening_balance: f.opening_balance || 0, email: f.email || null })
  return { f, setF, set, onGstin, states, body }
}

function PartyFieldsView({ form, error, full = true }: { form: ReturnType<typeof usePartyForm>; error: ApiError | null; full?: boolean }) {
  const { f, set, onGstin, states } = form
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Field label="Name" error={error?.field('name')} className="md:col-span-2"><Input value={f.name} onChange={set('name')} required autoFocus /></Field>
      <Field label="This is a">
        <Select value={f.party_kind} onChange={set('party_kind')}><option value="customer">Customer (I sell to them)</option><option value="supplier">Supplier (I buy from them)</option></Select>
      </Field>
      <GstinField value={f.gstin} error={error?.field('gstin')} onChange={(v) => form.setF((p) => ({ ...p, gstin: v }))} onResult={onGstin} />
      <Field label="State" error={error?.field('state_code')}>
        <Select value={f.state_code} onChange={set('state_code')}><option value="">Select</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</Select>
      </Field>
      <Field label="Mobile"><Input value={f.phone} onChange={set('phone')} inputMode="tel" /></Field>
      {full && (
        <>
          <Field label="Email" error={error?.field('email')}><Input type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label="Credit days" hint="Payment due after these many days"><Input value={f.credit_days} onChange={set('credit_days')} inputMode="numeric" /></Field>
          <Field label="Address" className="md:col-span-2"><Input value={f.address} onChange={set('address')} /></Field>
          <Field label="City"><Input value={f.city} onChange={set('city')} /></Field>
          <Field label="PIN code"><Input value={f.pincode} onChange={set('pincode')} inputMode="numeric" /></Field>
          <Field label="Opening balance ₹"><Input value={f.opening_balance} onChange={set('opening_balance')} inputMode="decimal" /></Field>
          <Field label="Opening balance is">
            <Select value={f.opening_side} onChange={set('opening_side')}><option value="dr">They owe me (Dr)</option><option value="cr">I owe them (Cr)</option></Select>
          </Field>
        </>
      )}
    </div>
  )
}

export function PartyForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const existing = useQuery({ queryKey: ['ledger', id], queryFn: () => api<Ledger & Record<string, any>>(`/ledgers/${id}`), enabled: !!id })
  const form = usePartyForm(empty)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const l = existing.data
    if (!l) return
    const ob = Number(l.opening_balance)
    form.setF({ name: l.name, party_kind: l.group?.name === 'Sundry Creditors' ? 'supplier' : 'customer', gstin: l.gstin ?? '', state_code: l.state_code ?? '', phone: l.phone ?? '', email: l.email ?? '', address: l.address ?? '', city: l.city ?? '', pincode: l.pincode ?? '', credit_days: l.credit_days ? String(l.credit_days) : '', opening_balance: ob ? String(Math.abs(ob)) : '', opening_side: ob < 0 ? 'cr' : 'dr' })
  }, [existing.data])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try {
      id ? await put(`/ledgers/${id}`, form.body()) : await post('/ledgers', form.body())
      qc.invalidateQueries({ queryKey: ['ledgers'] })
      navigate('/parties')
    } catch (err) { setError(err as ApiError) } finally { setBusy(false) }
  }

  if (id && existing.isLoading) return <Spinner />
  return (
    <form onSubmit={submit}>
      <PageHeader title={id ? 'Edit party' : 'Add customer / supplier'} back="/parties" />
      <ErrorBox error={error} />
      <Card className="p-5"><PartyFieldsView form={form} error={error} /></Card>
      <Button size="lg" className="mt-4 w-full md:w-auto" loading={busy}>Save</Button>
    </form>
  )
}

/** Small add-party popup used inside invoice screens. */
export function QuickParty({ open, name, kind, onClose, onCreated }: { open: boolean; name: string; kind: 'customer' | 'supplier'; onClose: () => void; onCreated: (l: Ledger) => void }) {
  const qc = useQueryClient()
  const form = usePartyForm({ ...empty, name, party_kind: kind })
  const [error, setError] = useState<ApiError | null>(null)
  useEffect(() => { if (open) form.setF({ ...empty, name, party_kind: kind }) }, [open])

  const save = async () => {
    setError(null)
    try {
      const l = await post<Ledger>('/ledgers', form.body())
      await qc.invalidateQueries({ queryKey: ['ledgers'] })
      onCreated(l)
    } catch (e) { setError(e as ApiError) }
  }
  return (
    <Modal open={open} onClose={onClose} title={`Add ${kind}`}>
      <ErrorBox error={error} />
      <PartyFieldsView form={form} error={error} full={false} />
      <Button className="mt-4 w-full" onClick={save}>Save and use</Button>
    </Modal>
  )
}

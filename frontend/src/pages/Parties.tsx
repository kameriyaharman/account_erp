import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Users } from 'lucide-react'
import { ApiError, api, del, post, put } from '../lib/api'
import { partyGroups, useGroups, useLedgers, useStates, type Group, type Ledger } from '../lib/hooks'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, SearchInput, Modal, PageHeader, Select, Spinner } from '../components/ui'
import { GstinField, fillFromGstin, type GstinInfo } from '../components/GstinField'
import { IfscField } from '../components/IfscField'
import { COUNTRIES, CURRENCIES, currencyOf } from '../lib/countries'
import { TDS_SECTIONS } from '../lib/tds'
import { useSaveKeys } from '../lib/shortcuts'
import { SafeDelete } from '../components/SafeDelete'

const isSupplier = (p: Ledger) => (p.side ? p.side === 'supplier' : p.group?.name === 'Sundry Creditors')

/** A group and every group under it. */
const withSubs = (groups: Group[], id: number) => { const ids = [id]; for (let i = 0; i < ids.length; i++) groups.forEach((g) => { if (g.parent_id === ids[i]) ids.push(g.id) }); return ids }

export function PartyList() {
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<'all' | 'customer' | 'supplier'>('all')
  const { data = [], isLoading } = useLedgers('party', search)
  // partners' capital, loans, banks etc. are not parties, but people search for them here too
  const others = useLedgers('general,bank,cash', search.trim().length >= 2 ? search : '__none__').data ?? []
  // sub-groups like Customers / Dealers / a city, under Sundry Debtors or Creditors
  const groups = useGroups().data ?? []
  const subs = [...(tab !== 'supplier' ? partyGroups(groups, 'customer').subs : []), ...(tab !== 'customer' ? partyGroups(groups, 'supplier').subs : [])]
  const [groupId, setGroupId] = useState('')
  const inGroup = groupId ? new Set(withSubs(groups, Number(groupId))) : null
  const rootIds = new Set(groups.filter((g) => g.system_code === 'sundry_debtors' || g.system_code === 'sundry_creditors').map((g) => g.id))
  const rows = data.filter((p) => (tab === 'all' || (tab === 'supplier') === isSupplier(p)) && (!inGroup || inGroup.has(p.group_id)))
  const count = (t: 'customer' | 'supplier') => data.filter((p) => (t === 'supplier') === isSupplier(p)).length
  const groupCount = (id: number) => { const ids = new Set(withSubs(groups, id)); return data.filter((p) => ids.has(p.group_id)).length }
  return (
    <div>
      <PageHeader title="Customers & suppliers" actions={<Link to={`/parties/new${tab === 'supplier' ? '?kind=supplier' : ''}`}><Button><Plus className="size-4" /> Add</Button></Link>} />
      <div className="mb-3 flex gap-1 rounded-2xl bg-slate-100 p-1 text-sm md:w-fit">
        {([['all', `All (${data.length})`], ['customer', `Customers (${count('customer')})`], ['supplier', `Suppliers (${count('supplier')})`]] as const).map(([k, label]) => (
          <button key={k} type="button" onClick={() => { setTab(k); setGroupId('') }} className={`flex-1 rounded-xl px-4 py-2 font-semibold transition md:flex-none ${tab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{label}</button>
        ))}
      </div>
      <div className="mb-4 flex flex-col gap-2 md:flex-row">
        <SearchInput placeholder="Search by name, GSTIN or phone" value={search} onChange={(e) => setSearch(e.target.value)} className="flex-1" />
        {subs.length > 0 && (
          <Select value={groupId} onChange={(e) => setGroupId(e.target.value)} className="md:w-64" aria-label="Group">
            <option value="">All groups</option>
            {subs.map(([g, d]) => <option key={g.id} value={g.id}>{'  '.repeat(d)}{g.name} ({groupCount(g.id)})</option>)}
          </Select>
        )}
      </div>
      <Card>
        {isLoading ? <Spinner /> : rows.length === 0 ? (
          search.trim() ? <p className="p-6 text-center text-sm text-slate-500">No customer or supplier matches "{search}".</p> : <Empty icon={<Users className="size-6" />} title={tab === 'supplier' ? 'No suppliers yet' : tab === 'customer' ? 'No customers yet' : 'No customers or suppliers yet'} text="Add them once and pick them in every invoice." action={<Link to={`/parties/new${tab === 'supplier' ? '?kind=supplier' : ''}`}><Button>Add first one</Button></Link>} />
        ) : rows.map((p) => (
          <div key={p.id} className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 transition-colors last:border-0 hover:bg-slate-50/70 md:px-5">
            <span className={`flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-bold ${isSupplier(p) ? 'bg-indigo-50 text-indigo-600' : 'bg-brand-50 text-brand-700'}`}>{p.name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
            <Link to={`/reports/ledger/${p.id}`} className="min-w-0 flex-1">
              <p className="flex items-center gap-2 truncate font-semibold text-slate-800">{p.name} <Badge tone={isSupplier(p) ? 'indigo' : 'brand'}>{isSupplier(p) ? 'Supplier' : 'Customer'}</Badge></p>
              <p className="truncate text-xs text-slate-500">{[p.group && !rootIds.has(p.group.id) && p.group.name, p.gstin, p.phone, p.city, p.state_name].filter(Boolean).join(' · ')}</p>
            </Link>
            <Link to={`/parties/${p.id}/edit`} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">Edit</Link>
          </div>
        ))}
      </Card>
      {search.trim().length >= 2 && others.length > 0 && (
        <>
          <p className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-slate-500">Other accounts matching "{search}" (partners, capital, loans, banks)</p>
          <Card>
            {others.map((l) => (
              <div key={l.id} className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0 hover:bg-slate-50/70 md:px-5">
                <Link to={`/reports/ledger/${l.id}`} className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-slate-800">{l.name}</p>
                  <p className="truncate text-xs text-slate-500">{l.group?.name}</p>
                </Link>
                <Link to={`/reports/ledger/${l.id}`} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">Ledger</Link>
              </div>
            ))}
          </Card>
        </>
      )}
    </div>
  )
}

type PartyFields = { name: string; party_kind: string; group_id: string; country: string; currency: string; gstin: string; gst_type: string; state_code: string; phone: string; email: string; pan: string; tan: string; tds_section: string; address: string; city: string; pincode: string; credit_days: string; opening_balance: string; opening_side: string; bank_account_no: string; bank_ifsc: string; bank_name: string; bank_branch: string; ship_same: boolean; ship_name: string; ship_address: string; ship_city: string; ship_state: string; ship_pincode: string; ship_gstin: string; rcm_sales: boolean }
const empty: PartyFields = { name: '', party_kind: 'customer', group_id: '', country: 'India', currency: '', gstin: '', gst_type: 'unregistered', state_code: '', phone: '', email: '', pan: '', tan: '', tds_section: '', address: '', city: '', pincode: '', credit_days: '', opening_balance: '', opening_side: 'dr', bank_account_no: '', bank_ifsc: '', bank_name: '', bank_branch: '', ship_same: true, ship_name: '', ship_address: '', ship_city: '', ship_state: '', ship_pincode: '', ship_gstin: '', rcm_sales: false }
const GST_TYPES: [string, string][] = [['regular', 'Regular (has GSTIN)'], ['composition', 'Composition'], ['unregistered', 'Unregistered (no GSTIN)'], ['consumer', 'Consumer'], ['sez', 'SEZ'], ['overseas', 'Overseas / export']]

/** Form fields without the ship-to inputs (those go as one ship_to object). */
const shipless = ({ ship_same: _a, ship_name: _b, ship_address: _c, ship_city: _d, ship_state: _e, ship_pincode: _f, ship_gstin: _g, ...rest }: PartyFields) => rest

function usePartyForm(initial: PartyFields) {
  const [f, setF] = useState(initial)
  const { data: states = [] } = useStates()
  const groups = useGroups().data ?? []
  const set = (k: keyof PartyFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }))
  const onGstin = (r: GstinInfo) => setF((p) => fillFromGstin(p, r, { name: 'name', address: 'address', city: 'city', pincode: 'pincode', pan: 'pan', gst_type: 'gst_type' }))
  const onPartial = (x: { state_code?: string; pan?: string }) => setF((p) => ({ ...p, ...(x.state_code ? { state_code: x.state_code } : {}), ...(x.pan ? { pan: x.pan } : {}) }))
  const nul = (v: string) => v.trim() || null
  const foreign = f.country && f.country !== 'India'
  // the chosen sub-group, else the main group (Sundry Debtors / Creditors)
  const groupId = () => Number(f.group_id) || partyGroups(groups, f.party_kind === 'supplier' ? 'supplier' : 'customer').root?.id || null
  const body = () => ({ ...shipless(f), group_id: groupId(), country: foreign ? f.country : null, currency: foreign ? (f.currency || currencyOf(f.country)) : null, ship_to: f.ship_same || !f.ship_address.trim() ? null : { name: nul(f.ship_name), address: nul(f.ship_address), city: nul(f.ship_city), state_code: f.ship_state || null, pincode: nul(f.ship_pincode), gstin: nul(f.ship_gstin) }, type: 'party', gstin: nul(f.gstin), gst_type: f.gstin ? (f.gst_type === 'unregistered' || f.gst_type === 'consumer' ? 'regular' : f.gst_type) : f.gst_type, state_code: f.state_code || null, credit_days: f.credit_days || null, opening_balance: f.opening_balance || 0,
    email: nul(f.email), pan: nul(f.pan), tan: nul(f.tan), tds_section: nul(f.tds_section), bank_account_no: nul(f.bank_account_no), bank_ifsc: nul(f.bank_ifsc), bank_name: nul(f.bank_name), bank_branch: nul(f.bank_branch),
    ...(foreign ? { gstin: null, gst_type: 'overseas', state_code: '96' } : {}) })
  return { f, setF, set, onGstin, onPartial, states, body, groups }
}

function PartyFieldsView({ form, error, full = true }: { form: ReturnType<typeof usePartyForm>; error: ApiError | null; full?: boolean }) {
  const { f, set, setF, onGstin, onPartial, states, groups } = form
  const qc = useQueryClient()
  const side = f.party_kind === 'supplier' ? 'supplier' : 'customer'
  const { root, subs } = partyGroups(groups, side)
  const [newGroup, setNewGroup] = useState<string | null>(null)
  const [groupErr, setGroupErr] = useState<ApiError | null>(null)
  const addGroup = async () => {
    if (!newGroup?.trim() || !root) return
    setGroupErr(null)
    try {
      const g = await post<Group>('/groups', { name: newGroup.trim(), parent_id: Number(f.group_id) || root.id })
      await qc.invalidateQueries({ queryKey: ['groups'] })
      setF((p) => ({ ...p, group_id: String(g.id) })); setNewGroup(null)
    } catch (e) { setGroupErr(e as ApiError) }
  }
  const upper = (k: keyof PartyFields) => (e: React.ChangeEvent<HTMLInputElement>) => setF((p) => ({ ...p, [k]: e.target.value.toUpperCase() }))
  const abroad = !!f.country && f.country !== 'India'
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Field label="Name" error={error?.field('name')} className="md:col-span-2"><Input value={f.name} onChange={set('name')} required autoFocus /></Field>
      <Field label="This is a">
        <Select value={f.party_kind} onChange={(e) => { const v = e.target.value; setF((p) => ({ ...p, party_kind: v, group_id: '' })); setNewGroup(null) }}><option value="customer">Customer (I sell to them)</option><option value="supplier">Supplier (I buy from them)</option></Select>
      </Field>
      <Field label="Group" error={groupErr?.field('name') ?? (groupErr ? groupErr.message : undefined)} hint={newGroup === null ? `Like Tally: keep ${side === 'supplier' ? 'suppliers' : 'customers'} in groups (Dealers, Retail, a city…) and see each group's list and total` : `Goes under ${Number(f.group_id) ? subs.find(([g]) => g.id === Number(f.group_id))?.[0].name : root?.name}`}>
        {newGroup === null ? (
          <Select value={f.group_id} onChange={(e) => (e.target.value === 'new' ? setNewGroup('') : setF((p) => ({ ...p, group_id: e.target.value })))}>
            <option value="">{root?.name ?? (side === 'supplier' ? 'Sundry Creditors' : 'Sundry Debtors')} (no sub-group)</option>
            {subs.map(([g, d]) => <option key={g.id} value={g.id}>{'  '.repeat(d + 1)}{g.name}</option>)}
            <option value="new">+ Make a new group</option>
          </Select>
        ) : (
          <div className="flex gap-2">
            <Input value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="e.g. Dealers, Merta City" autoFocus onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); addGroup() } else if (e.key === 'Escape') { e.stopPropagation(); setNewGroup(null) } }} />
            <Button type="button" onClick={addGroup}>Add</Button>
            <Button type="button" variant="secondary" onClick={() => setNewGroup(null)}>Cancel</Button>
          </div>
        )}
      </Field>
      <Field label="Country" hint={abroad ? 'Bills to them are export bills (place of supply: Other country)' : undefined}>
        <Select value={f.country || 'India'} onChange={(e) => { const c = e.target.value; setF((p) => ({ ...p, country: c, currency: currencyOf(c) ?? '', ...(c !== 'India' ? { gst_type: 'overseas', state_code: '96', gstin: '' } : p.gst_type === 'overseas' ? { gst_type: 'unregistered', state_code: '' } : {}) })) }}>
          {COUNTRIES.map(([n]) => <option key={n} value={n}>{n}</option>)}
        </Select>
      </Field>
      {abroad ? (
        <Field label="Their currency" hint="New bills to them start in this currency">
          <Select value={f.currency || currencyOf(f.country) || 'USD'} onChange={set('currency')}>{CURRENCIES.filter((c) => c !== 'INR').map((c) => <option key={c} value={c}>{c}</option>)}</Select>
        </Field>
      ) : <>
      <GstinField value={f.gstin} error={error?.field('gstin')} onChange={(v) => setF((p) => ({ ...p, gstin: v }))} onResult={onGstin} onPartial={onPartial} />
      <Field label="GST type" hint={f.gst_type === 'composition' ? 'They cannot charge GST on their bills.' : undefined}>
        <Select value={f.gstin && (f.gst_type === 'unregistered' || f.gst_type === 'consumer') ? 'regular' : f.gst_type} onChange={set('gst_type')}>
          {GST_TYPES.filter(([k]) => k !== 'overseas' && (!f.gstin || (k !== 'unregistered' && k !== 'consumer'))).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </Field>
      <Field label="State" error={error?.field('state_code')}>
        <Select value={f.state_code} onChange={set('state_code')}><option value="">Select</option>{states.filter((s) => s.code !== '96').map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</Select>
      </Field>
      </>}
      <Field label="Mobile" error={error?.field('phone')}><Input value={f.phone} onChange={set('phone')} inputMode="tel" placeholder="10-digit mobile" /></Field>
      <Field label="Email" error={error?.field('email')}><Input type="email" value={f.email} onChange={set('email')} /></Field>
      <Field label="Address" className="md:col-span-2"><Input value={f.address} onChange={set('address')} placeholder="Shop / building, street, area" /></Field>
      <Field label="City"><Input value={f.city} onChange={set('city')} /></Field>
      <Field label="PIN code"><Input value={f.pincode} onChange={set('pincode')} inputMode="numeric" maxLength={6} /></Field>
      <div className="rounded-xl border border-slate-200 p-3 md:col-span-2">
        <label className="flex items-center gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={f.ship_same} onChange={(e) => setF((p) => ({ ...p, ship_same: e.target.checked }))} className="size-4 accent-brand-700" /> Ship-to address is the same as billing address</label>
        {!f.ship_same && (
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <Field label="Ship-to name"><Input value={f.ship_name} onChange={set('ship_name')} placeholder={f.name} /></Field>
            <Field label="Ship-to GSTIN (optional)"><Input value={f.ship_gstin} onChange={upper('ship_gstin')} maxLength={15} className="font-mono" /></Field>
            <Field label="Ship-to address" className="md:col-span-2"><Input value={f.ship_address} onChange={set('ship_address')} placeholder="Godown / site address" /></Field>
            <Field label="City"><Input value={f.ship_city} onChange={set('ship_city')} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="State"><Select value={f.ship_state} onChange={set('ship_state')}><option value="">Select</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</Select></Field>
              <Field label="PIN code"><Input value={f.ship_pincode} onChange={set('ship_pincode')} inputMode="numeric" maxLength={6} /></Field>
            </div>
          </div>
        )}
      </div>
      {full && (
        <>
          <Field label="PAN" error={error?.field('pan')} hint={f.gstin ? 'Taken from the GSTIN' : undefined}><Input value={f.pan} onChange={upper('pan')} maxLength={10} className="font-mono" placeholder="ABCDE1234F" /></Field>
          <Field label="TAN (for TDS)" error={error?.field('tan')}><Input value={f.tan} onChange={upper('tan')} maxLength={10} className="font-mono" placeholder="MUMA12345B" /></Field>
          <Field label="Deduct TDS when paying them" hint="Pre-fills TDS on payments to this party">
            <Select value={f.tds_section} onChange={set('tds_section')}><option value="">No TDS</option>{TDS_SECTIONS.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}</Select>
          </Field>
          {f.party_kind !== 'supplier' && (
            <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700 md:col-span-2">
              <input type="checkbox" checked={f.rcm_sales} onChange={(e) => setF((p) => ({ ...p, rcm_sales: e.target.checked }))} className="mt-0.5 size-4 accent-brand-700" />
              <span><b>Reverse charge (RCM) on my bills to this customer</b><span className="block text-xs text-slate-500">For transporters (GTA) and other RCM services: the customer pays the GST to the government. New bills to this customer start with RCM on (you can turn it off on a bill).</span></span>
            </label>
          )}
          <Field label="Credit days" hint="Payment due after these many days"><Input value={f.credit_days} onChange={set('credit_days')} inputMode="numeric" /></Field>
          <Field label="Opening balance ₹"><Input value={f.opening_balance} onChange={set('opening_balance')} inputMode="decimal" /></Field>
          <Field label="Opening balance is">
            <Select value={f.opening_side} onChange={set('opening_side')}><option value="dr">They owe me (Dr)</option><option value="cr">I owe them (Cr)</option></Select>
          </Field>
          <p className="-mb-1 mt-2 text-xs font-semibold uppercase tracking-wider text-slate-500 md:col-span-2">Their bank account (optional)</p>
          <Field label="Account number"><Input value={f.bank_account_no} onChange={set('bank_account_no')} inputMode="numeric" /></Field>
          <IfscField value={f.bank_ifsc} onChange={(v) => setF((p) => ({ ...p, bank_ifsc: v }))} onResult={(r) => setF((p) => ({ ...p, bank_name: r.bank ?? p.bank_name, bank_branch: r.branch ?? p.bank_branch }))} />
          <Field label="Bank name"><Input value={f.bank_name} onChange={set('bank_name')} /></Field>
          <Field label="Branch"><Input value={f.bank_branch} onChange={set('bank_branch')} /></Field>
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
  const [params] = useSearchParams()
  const form = usePartyForm({ ...empty, party_kind: params.get('kind') === 'supplier' ? 'supplier' : 'customer' })
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)
  const [removeAll, setRemoveAll] = useState(false)
  const remove = async () => {
    setBusy(true); setError(null)
    try { await del(`/ledgers/${id}`); qc.invalidateQueries({ queryKey: ['ledgers'] }); navigate('/parties') } catch (err) { setError(err as ApiError); setConfirmDel(false) } finally { setBusy(false) }
  }

  useEffect(() => {
    const l = existing.data
    if (!l) return
    const ob = Number(l.opening_balance)
    const t = (k: string) => (l[k] ?? '') as string
    const kind = (l.side ?? (l.group?.name === 'Sundry Creditors' ? 'supplier' : 'customer')) as string
    const rootGroup = ['sundry_debtors', 'sundry_creditors'].includes((l.group as any)?.system_code)
    form.setF({ name: l.name, party_kind: kind, group_id: rootGroup || !l.group_id ? '' : String(l.group_id), country: l.country || 'India', currency: l.currency ?? '', gstin: t('gstin'), gst_type: l.gst_type ?? (l.gstin ? 'regular' : 'unregistered'), state_code: t('state_code'), phone: t('phone'), email: t('email'), pan: t('pan'), tan: t('tan'), tds_section: t('tds_section'),
      address: t('address'), city: t('city'), pincode: t('pincode'), credit_days: l.credit_days ? String(l.credit_days) : '', opening_balance: ob ? String(Math.abs(ob)) : '', opening_side: ob < 0 ? 'cr' : 'dr',
      bank_account_no: t('bank_account_no'), bank_ifsc: t('bank_ifsc'), bank_name: t('bank_name'), bank_branch: t('bank_branch'),
      ship_same: !l.ship_to?.address, ship_name: l.ship_to?.name ?? '', ship_address: l.ship_to?.address ?? '', ship_city: l.ship_to?.city ?? '', ship_state: l.ship_to?.state_code ?? '', ship_pincode: l.ship_to?.pincode ?? '', ship_gstin: l.ship_to?.gstin ?? '', rcm_sales: !!(l as any).rcm_sales })
  }, [existing.data])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try {
      id ? await put(`/ledgers/${id}`, form.body()) : await post('/ledgers', form.body())
      qc.invalidateQueries({ queryKey: ['ledgers'] })
      navigate('/parties')
    } catch (err) { setError(err as ApiError) } finally { setBusy(false) }
  }

  useSaveKeys(() => { if (!busy) submit({ preventDefault() {} } as React.FormEvent) })
  if (id && existing.isLoading) return <Spinner />
  return (
    <>
      <form onSubmit={submit}>
        <PageHeader title={id ? 'Edit party' : 'Add customer / supplier'} back="/parties" />
        <ErrorBox error={error} />
        <Card className="p-5"><PartyFieldsView form={form} error={error} /></Card>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button size="lg" className="w-full md:w-auto" loading={busy}>Save</Button>
          {id && <button type="button" onClick={() => setConfirmDel(true)} className="w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 md:w-auto">Delete</button>}
        </div>
        <Modal open={confirmDel} onClose={() => setConfirmDel(false)} title="Delete this party?">
          <p className="text-sm text-slate-600">{form.f.name} will be removed. If it is used in any bill or entry, it cannot be deleted.</p>
          <div className="mt-5 flex gap-2"><Button variant="secondary" className="flex-1" onClick={() => setConfirmDel(false)}>Keep it</Button><Button variant="danger" className="flex-1" loading={busy} onClick={remove}>Yes, delete</Button></div>
          <div className="mt-4 border-t border-slate-100 pt-3 text-sm">
            <p className="text-slate-600">Used in bills or entries?</p>
            <button type="button" onClick={() => { setConfirmDel(false); setRemoveAll(true) }} className="mt-1 font-semibold text-red-600 hover:underline">Remove the party with all its entries</button>
          </div>
        </Modal>
      </form>
      {id && <SafeDelete open={removeAll} onClose={() => setRemoveAll(false)} title={`Remove ${form.f.name || 'this party'}?`}
        what="The party and every bill, receipt, payment and journal it is in will be removed from your books."
        url={`/ledgers/${id}/remove-all`} onDone={() => { qc.invalidateQueries(); navigate('/parties') }} />}
    </>
  )
}

export type QuickKind = 'customer' | 'supplier' | 'expense' | 'income' | 'bank'
const KIND_LABEL: Record<QuickKind, string> = { customer: 'Customer', supplier: 'Supplier', expense: 'Expense', income: 'Income', bank: 'Bank' }
const KIND_GROUP: Partial<Record<QuickKind, string>> = { expense: 'Indirect Expenses', income: 'Indirect Incomes' }

/**
 * "Add new" popup used wherever an account is picked (invoices, money in/out, journal, bank statement).
 * Saves straight into the masters and hands the new account back so it is selected right away.
 */
export function QuickLedger({ open, name, kinds, onClose, onCreated }: { open: boolean; name: string; kinds: QuickKind[]; onClose: () => void; onCreated: (l: Ledger) => void }) {
  const qc = useQueryClient()
  const [kind, setKind] = useState<QuickKind>(kinds[0])
  const form = usePartyForm({ ...empty, name, party_kind: kinds[0] === 'supplier' ? 'supplier' : 'customer' })
  const [other, setOther] = useState({ name: '', bank_account_no: '', bank_ifsc: '', bank_name: '', bank_branch: '' })
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api<{ id: number; name: string }[]>('/groups'), enabled: open && kinds.some((k) => KIND_GROUP[k]) })
  useEffect(() => {
    if (!open) return
    setKind(kinds[0]); setError(null)
    form.setF({ ...empty, name, party_kind: kinds[0] === 'supplier' ? 'supplier' : 'customer' })
    setOther({ name, bank_account_no: '', bank_ifsc: '', bank_name: '', bank_branch: '' })
  }, [open])
  const isParty = kind === 'customer' || kind === 'supplier'

  const save = async () => {
    setError(null); setBusy(true)
    try {
      const body = isParty ? { ...form.body(), party_kind: kind } : {
        name: other.name, type: kind === 'bank' ? 'bank' : 'general', opening_balance: 0,
        group_id: KIND_GROUP[kind] ? groups.data?.find((g) => g.name === KIND_GROUP[kind])?.id : undefined,
        bank_account_no: other.bank_account_no || null, bank_ifsc: other.bank_ifsc || null, bank_name: other.bank_name || null, bank_branch: other.bank_branch || null,
      }
      const l = await post<Ledger>('/ledgers', body)
      await qc.invalidateQueries({ queryKey: ['ledgers'] })
      onCreated(l)
    } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }

  return (
    <Modal open={open} onClose={onClose} title={`Add new ${KIND_LABEL[kind].toLowerCase()}`}>
      {kinds.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-1 rounded-2xl bg-slate-100 p-1 text-sm">
          {kinds.map((k) => (
            <button key={k} type="button" onClick={() => { setKind(k); if (k === 'customer' || k === 'supplier') form.setF((p) => ({ ...p, party_kind: k, group_id: '' })) }}
              className={`flex-1 rounded-xl px-3 py-2 font-semibold transition ${kind === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{KIND_LABEL[k]}</button>
          ))}
        </div>
      )}
      <ErrorBox error={error} />
      {isParty ? <PartyFieldsView form={form} error={error} full={false} /> : (
        <div className="space-y-4">
          <Field label="Name" error={error?.field('name')}><Input value={other.name} onChange={(e) => setOther({ ...other, name: e.target.value })} placeholder={kind === 'bank' ? 'e.g. SBI Current A/c' : kind === 'expense' ? 'e.g. Shop Rent, Petrol' : 'e.g. Interest received'} autoFocus /></Field>
          {kind === 'bank' && <div className="grid grid-cols-2 gap-3"><Field label="Account no."><Input value={other.bank_account_no} onChange={(e) => setOther({ ...other, bank_account_no: e.target.value })} inputMode="numeric" /></Field><IfscField value={other.bank_ifsc} onChange={(v) => setOther((o) => ({ ...o, bank_ifsc: v }))} onResult={(r) => setOther((o) => ({ ...o, bank_name: r.bank ?? '', bank_branch: r.branch ?? '' }))} /></div>}
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">It is saved in your {isParty ? 'customers & suppliers' : 'accounts'} list too, so next time just search it.</p>
      <Button className="mt-4 w-full" loading={busy} onClick={save}>Save and use</Button>
    </Modal>
  )
}

/** Small add-party popup used inside invoice screens. */
export function QuickParty({ open, name, kind, onClose, onCreated }: { open: boolean; name: string; kind: 'customer' | 'supplier'; onClose: () => void; onCreated: (l: Ledger) => void }) {
  return <QuickLedger open={open} name={name} kinds={[kind]} onClose={onClose} onCreated={onCreated} />
}

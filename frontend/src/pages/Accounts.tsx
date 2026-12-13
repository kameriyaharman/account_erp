import { IfscField } from '../components/IfscField'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { ApiError, api, del, post, put } from '../lib/api'
import { type Ledger } from '../lib/hooks'
import { money } from '../lib/format'
import { Badge, Button, Card, ErrorBox, Field, Input, SearchInput, Modal, PageHeader, Select, Spinner } from '../components/ui'

/** value → [label, account group, normal side, needs opening balance] */
const KINDS: { value: string; label: string; group?: string; credit: boolean; noOpening?: boolean }[] = [
  { value: 'bank', label: 'Bank account', credit: false },
  { value: 'indirect_expense', label: 'Indirect expense, goes to Profit & Loss (rent, salary, electricity…)', group: 'Indirect Expenses', credit: false, noOpening: true },
  { value: 'direct_expense', label: 'Direct expense, goes to Trading account (freight in, wages, factory power…)', group: 'Direct Expenses', credit: false, noOpening: true },
  { value: 'indirect_income', label: 'Indirect income, goes to Profit & Loss (interest, commission…)', group: 'Indirect Incomes', credit: true, noOpening: true },
  { value: 'direct_income', label: 'Direct income, goes to Trading account (job work, freight charged…)', group: 'Direct Incomes', credit: true, noOpening: true },
  { value: 'fixed_asset', label: 'Fixed asset (machinery, furniture, vehicle…)', group: 'Fixed Assets', credit: false },
  { value: 'investment', label: 'Investment (FD, shares, mutual fund…)', group: 'Investments', credit: false },
  { value: 'loans_advances', label: 'Loan or advance given (to staff, supplier advance…)', group: 'Loans & Advances (Asset)', credit: false },
  { value: 'deposit', label: 'Deposit given (rent deposit, security…)', group: 'Deposits (Asset)', credit: false },
  { value: 'current_asset', label: 'Other current asset', group: 'Current Assets', credit: false },
  { value: 'secured_loan', label: 'Secured loan taken (bank term loan, car loan…)', group: 'Secured Loans', credit: true },
  { value: 'unsecured_loan', label: 'Unsecured loan taken (from friends, directors…)', group: 'Unsecured Loans', credit: true },
  { value: 'bank_od', label: 'Bank OD / CC / credit card', group: 'Bank OD Accounts', credit: true },
  { value: 'advance_customer', label: 'Advance received from customer', group: 'Current Liabilities', credit: true },
  { value: 'current_liability', label: 'Other current liability (salary payable, expenses payable…)', group: 'Current Liabilities', credit: true },
  { value: 'provision', label: 'Provision (for tax, expenses…)', group: 'Provisions', credit: true },
  { value: 'capital', label: 'Capital of owner / partner / director (one account each)', group: 'Capital Account', credit: true },
  { value: 'income_tax_owner', label: 'Income tax paid by proprietor / partner (reduces their capital)', group: 'Capital Account', credit: false, noOpening: true },
  { value: 'income_tax_company', label: 'Income tax of the business (shown in Profit & Loss)', group: 'Indirect Expenses', credit: false, noOpening: true },
  { value: 'tax_provision', label: 'Provision for income tax (payable)', group: 'Provisions', credit: true },
  { value: 'drawings', label: 'Drawings (owner withdrawals)', group: 'Capital Account', credit: false },
  { value: 'reserves', label: 'Reserves & surplus', group: 'Reserves & Surplus', credit: true },
]

const KIND_GROUPS: [string, string[]][] = [
  ['Bank', ['bank', 'bank_od']],
  ['Expenses and income (Profit & Loss)', ['indirect_expense', 'direct_expense', 'indirect_income', 'direct_income', 'income_tax_company']],
  ['Capital (owner / partners / directors)', ['capital', 'drawings', 'income_tax_owner', 'reserves']],
  ['Assets (what you own)', ['fixed_asset', 'investment', 'loans_advances', 'deposit', 'current_asset']],
  ['Loans and liabilities (what you owe)', ['secured_loan', 'unsecured_loan', 'advance_customer', 'current_liability', 'provision', 'tax_provision']],
]

export default function Accounts() {
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Ledger | null>(null)
  const { data = [], isLoading } = useQuery({ queryKey: ['ledgers', 'all-with-inactive', search], queryFn: () => api<{ data: Ledger[] }>('/ledgers', { query: { search, per_page: 5000, with_inactive: 1 } }).then((r) => r.data) })
  const grouped = data.reduce<Record<string, typeof data>>((acc, l) => { (acc[l.group?.name ?? 'Other'] ??= []).push(l); return acc }, {})
  return (
    <div>
      <PageHeader title="Accounts" subtitle="Your chart of accounts. Tap Edit to change a name, opening balance or bank details. Tap a name to see its ledger." actions={<Button onClick={() => setOpen(true)}><Plus className="size-4" /> Add account</Button>} />
      <SearchInput placeholder="Search accounts" value={search} onChange={(e) => setSearch(e.target.value)} className="mb-4" />
      {isLoading ? <Spinner /> : (
        <div className="grid gap-4 md:grid-cols-2">
          {Object.entries(grouped).sort().map(([group, ledgers]) => (
            <Card key={group} className="p-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{group}</p>
              {ledgers.map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-sm hover:bg-slate-50">
                  <Link to={`/reports/ledger/${l.id}`} className="min-w-0 flex-1 truncate py-0.5">{l.name}</Link>
                  <span className="flex shrink-0 items-center gap-2">
                    {Number(l.opening_balance) !== 0 && <span className="text-xs text-slate-500 num">Opening {money(Math.abs(Number(l.opening_balance)))} {Number(l.opening_balance) < 0 ? 'Cr' : 'Dr'}</span>}
                    {l.system_code && <Badge>Built-in</Badge>}
                    {l.is_active === false && <Badge tone="amber">Inactive</Badge>}
                    {l.type === 'party'
                      ? <Link to={`/parties/${l.id}/edit`} className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50" aria-label={`Edit ${l.name}`}><Pencil className="size-3" /> Edit</Link>
                      : l.type !== 'tax' && <button type="button" onClick={() => setEditing(l)} className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50" aria-label={`Edit ${l.name}`}><Pencil className="size-3" /> Edit</button>}
                  </span>
                </div>
              ))}
            </Card>
          ))}
        </div>
      )}
      <AddAccount open={open} onClose={() => setOpen(false)} />
      {editing && <EditAccount ledger={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

/** Common rates (Income Tax Act, WDV). The user can change them. */
const ASSET_CATS: [string, number][] = [['Computers & software', 40], ['Plant & machinery', 15], ['Furniture & fittings', 10], ['Vehicles (car, bike)', 15], ['Building', 10], ['Mobile & electronics', 15], ['Other', 15]]
export type Dep = { asset_category: string; dep_method: string; dep_rate: string; dep_from: string; residual_value: string }
export const emptyDep: Dep = { asset_category: '', dep_method: 'wdv', dep_rate: '', dep_from: '', residual_value: '' }
export const depPayload = (d: Dep) => ({ asset_category: d.asset_category || null, dep_method: d.dep_rate ? d.dep_method : null, dep_rate: d.dep_rate || null, dep_from: d.dep_from || null, residual_value: d.residual_value || null })

/** Depreciation settings for a fixed asset: category, WDV or SLM, rate, put-to-use date, scrap value. */
export function DepFields({ d, set }: { d: Dep; set: (d: Dep) => void }) {
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Depreciation</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Asset type"><Select value={d.asset_category} onChange={(e) => { const c = ASSET_CATS.find(([n]) => n === e.target.value); set({ ...d, asset_category: e.target.value, dep_rate: d.dep_rate || (c ? String(c[1]) : '') }) }}>
          <option value="">Choose…</option>{ASSET_CATS.map(([n, r]) => <option key={n} value={n}>{n} ({r}%)</option>)}
        </Select></Field>
        <Field label="Method"><Select value={d.dep_method} onChange={(e) => set({ ...d, dep_method: e.target.value })}><option value="wdv">WDV (on reducing value)</option><option value="slm">SLM (same amount every year)</option></Select></Field>
        <Field label="Rate % per year"><Input inputMode="decimal" value={d.dep_rate} onChange={(e) => set({ ...d, dep_rate: e.target.value })} placeholder="e.g. 15" /></Field>
        <Field label="Put to use on" hint="Leave blank for the purchase date"><Input type="date" value={d.dep_from} onChange={(e) => set({ ...d, dep_from: e.target.value })} /></Field>
        <Field label="Scrap value ₹" hint="Value left at the end (optional)"><Input inputMode="decimal" value={d.residual_value} onChange={(e) => set({ ...d, residual_value: e.target.value })} /></Field>
      </div>
      <p className="text-xs text-slate-500">Depreciation is worked out for the days the asset was used. Review and post it from Reports → Depreciation.</p>
    </div>
  )
}

/** RCM default for an expense account: bills booked to it start with "RCM applies" ticked (can be changed on each bill). */
type RcmSet = { on: boolean; rate: string; igst: boolean }
const RCM_RATES = ['5', '12', '18', '28']
const rcmPayload = (r: RcmSet) => ({ rcm: r.on, rcm_rate: r.on && r.rate ? Number(r.rate) : null, rcm_igst: r.on && r.igst })

function RcmToggle({ value: r, set }: { value: RcmSet; set: (v: RcmSet) => void }) {
  return (
    <div className="rounded-xl border border-slate-200 p-3 text-sm">
      <label className="flex items-start gap-3">
        <input type="checkbox" checked={r.on} onChange={(e) => set({ ...r, on: e.target.checked })} className="mt-0.5 size-4 accent-brand-700" />
        <span><b className="text-slate-900">RCM applies (reverse charge)</b><br /><span className="text-slate-500">You pay the GST on this expense to the government, not the supplier. Not all freight or rent is under RCM; check the GST law.</span></span>
      </label>
      {r.on && (
        <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 pl-7">
          <p className="text-[12.5px] font-medium text-slate-800">RCM GST rate</p>
          <div className="flex flex-wrap gap-1.5">
            {RCM_RATES.map((x) => <button key={x} type="button" onClick={() => set({ ...r, rate: x })} className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold ring-1 ${r.rate === x ? 'bg-brand-800 text-white ring-brand-800' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'}`}>{x}%</button>)}
          </div>
          <p className="text-[11.5px] text-slate-500">{r.rate ? `Payments and journals to this account count in GSTR-3B: ${r.rate}% of the amount as RCM tax.` : 'Pick a rate so that payments and journals to this account count in GSTR-3B. Purchase bills use the GST % on the bill line.'}</p>
          <p className="rounded-lg bg-slate-50 px-2.5 py-2 text-[11.5px] text-slate-600">IGST or CGST + SGST is picked by itself from the supplier in each entry: supplier in another state = IGST, same state as you = CGST + SGST.</p>
          <label className="flex items-start gap-2 text-[12px] text-slate-600"><input type="checkbox" checked={r.igst} onChange={(e) => set({ ...r, igst: e.target.checked })} className="mt-0.5 size-3.5 accent-brand-700" /> <span>When an entry has no supplier account, use IGST <span className="text-slate-400">(otherwise CGST + SGST)</span></span></label>
        </div>
      )}
    </div>
  )
}

/** Rename an account or set its opening balance (e.g. owner's / each partner's capital on the books start date). */
export function EditAccount({ ledger, onClose }: { ledger: Ledger; onClose: () => void }) {
  const qc = useQueryClient()
  const ob = Number(ledger.opening_balance)
  const capital = ledger.group?.name === 'Capital Account' || ledger.group?.name?.includes('Loan')
  const [f, setF] = useState({ name: ledger.name, opening_balance: ob ? String(Math.abs(ob)) : '', opening_side: ob < 0 || (!ob && capital) ? 'cr' : 'dr', bank_account_no: ledger.bank_account_no ?? '', bank_ifsc: ledger.bank_ifsc ?? '', bank_name: ledger.bank_name ?? '', bank_branch: ledger.bank_branch ?? '' })
  const isBank = ledger.type === 'bank'
  const L = ledger as Ledger & Partial<Record<keyof Dep, any>>
  const isAsset = ledger.group?.name === 'Fixed Assets' || !!L.dep_method
  const [dep, setDep] = useState<Dep>({ asset_category: L.asset_category ?? '', dep_method: L.dep_method ?? 'wdv', dep_rate: L.dep_rate ? String(Number(L.dep_rate)) : '', dep_from: L.dep_from ? String(L.dep_from).slice(0, 10) : '', residual_value: L.residual_value ? String(Number(L.residual_value)) : '' })
  const isExpense = /expense/i.test(ledger.group?.name ?? '')
  const [rcm, setRcm] = useState<RcmSet>({ on: !!ledger.rcm, rate: ledger.rcm_rate ? String(Number(ledger.rcm_rate)) : '', igst: !!ledger.rcm_igst })
  const [confirmDel, setConfirmDel] = useState(false)
  const [blocked, setBlocked] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const remove = async () => {
    setError(null)
    try { await del(`/ledgers/${ledger.id}`); qc.invalidateQueries(); onClose() } catch (e) { setConfirmDel(false); setBlocked((e as ApiError).message) }
  }
  const setActive = async (active: boolean) => {
    try { await put(`/ledgers/${ledger.id}`, { name: ledger.name, type: ledger.type, group_id: ledger.group_id, is_active: active }); qc.invalidateQueries(); onClose() } catch (e) { setError(e as ApiError) }
  }
  const save = async () => {
    setError(null)
    try {
      await put(`/ledgers/${ledger.id}`, { name: f.name, type: ledger.type, group_id: ledger.group_id, opening_balance: f.opening_balance || 0, opening_side: f.opening_side,
        ...(isAsset ? depPayload(dep) : {}), ...(isExpense ? rcmPayload(rcm) : {}),
        ...(isBank ? { bank_account_no: f.bank_account_no.trim() || null, bank_ifsc: f.bank_ifsc.trim().toUpperCase() || null, bank_name: f.bank_name.trim() || null, bank_branch: f.bank_branch.trim() || null } : {}) })
      qc.invalidateQueries(); onClose()
    } catch (e) { setError(e as ApiError) }
  }
  return (
    <Modal open onClose={onClose} title={`Edit ${ledger.name}`}>
      <ErrorBox error={error} />
      <div className="space-y-4">
        <Field label="Name" error={error?.field('name')}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Opening balance ₹" hint="On the day your books start"><Input inputMode="decimal" value={f.opening_balance} onChange={(e) => setF({ ...f, opening_balance: e.target.value })} /></Field>
          <Field label="It is"><Select value={f.opening_side} onChange={(e) => setF({ ...f, opening_side: e.target.value })}><option value="dr">Dr (asset / we are owed)</option><option value="cr">Cr (capital / we owe)</option></Select></Field>
        </div>
        {isBank && (
          <div className="space-y-3 rounded-xl border border-slate-200 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Bank details (printed on invoices)</p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Account no."><Input value={f.bank_account_no} inputMode="numeric" onChange={(e) => setF({ ...f, bank_account_no: e.target.value })} /></Field>
              <IfscField value={f.bank_ifsc} onChange={(v) => setF((p) => ({ ...p, bank_ifsc: v }))} onResult={(r) => setF((p) => ({ ...p, bank_name: r.bank ?? p.bank_name, bank_branch: r.branch ?? p.bank_branch }))} />
              <Field label="Bank name"><Input value={f.bank_name} onChange={(e) => setF({ ...f, bank_name: e.target.value })} /></Field>
              <Field label="Branch"><Input value={f.bank_branch} onChange={(e) => setF({ ...f, bank_branch: e.target.value })} /></Field>
            </div>
          </div>
        )}
        {ledger.group?.name === 'Capital Account' && <p className="text-xs text-slate-500">Partnership or company? Add one capital account per partner / director (Add account → Capital) and give each its own opening balance.</p>}
        {isAsset && <DepFields d={dep} set={setDep} />}
        {isExpense && <RcmToggle value={rcm} set={setRcm} />}
        <Button className="w-full" onClick={save}>Save</Button>
        {!ledger.system_code && (
          <div className="border-t border-slate-100 pt-3">
            {blocked ? (
              <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                <p>{blocked}</p>
                <Button variant="secondary" className="mt-2" onClick={() => setActive(false)}>Mark inactive</Button>
              </div>
            ) : confirmDel ? (
              <div className="flex flex-wrap items-center gap-2 text-sm"><span className="flex-1">Delete {ledger.name}? This cannot be undone.</span><Button variant="secondary" onClick={() => setConfirmDel(false)}>Keep it</Button><Button variant="danger" onClick={remove}>Yes, delete</Button></div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setConfirmDel(true)} className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold text-red-600 hover:bg-red-50"><Trash2 className="size-4" /> Delete account</button>
                {ledger.is_active === false && <Button variant="secondary" onClick={() => setActive(true)}>Make active again</Button>}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}

export function AddAccount({ open, onClose, kind = 'bank' }: { open: boolean; onClose: () => void; kind?: string }) {
  const qc = useQueryClient()
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api<{ id: number; name: string }[]>('/groups') })
  const [f, setF] = useState({ name: '', kind, opening_balance: '', bank_account_no: '', bank_ifsc: '', bank_name: '', bank_branch: '' })
  const [rcm, setRcm] = useState<RcmSet>({ on: false, rate: '', igst: false })
  const [dep, setDep] = useState<Dep>(emptyDep)
  const [error, setError] = useState<ApiError | null>(null)

  const save = async () => {
    setError(null)
    const kind = KINDS.find((k) => k.value === f.kind)!
    const group_id = kind.group ? groups.data?.find((g) => g.name === kind.group)?.id : undefined
    const credit = kind.credit
    try {
      await post('/ledgers', { name: f.name, type: f.kind === 'bank' ? 'bank' : 'general', group_id, opening_balance: f.opening_balance || 0, opening_side: credit ? 'cr' : 'dr', bank_account_no: f.bank_account_no || null, bank_ifsc: f.bank_ifsc || null, bank_name: f.bank_name || null, bank_branch: f.bank_branch || null, ...(f.kind === 'fixed_asset' ? depPayload(dep) : {}), ...(f.kind.endsWith('_expense') ? rcmPayload(rcm) : {}) })
      qc.invalidateQueries({ queryKey: ['ledgers'] }); setDep(emptyDep); setRcm({ on: false, rate: '', igst: false })
      setF({ name: '', kind: 'bank', opening_balance: '', bank_account_no: '', bank_ifsc: '', bank_name: '', bank_branch: '' })
      onClose()
    } catch (e) { setError(e as ApiError) }
  }

  return (
    <Modal open={open} onClose={onClose} title="Add account">
      <ErrorBox error={error} />
      <div className="space-y-4">
        <Field label="What kind of account?"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
          {KIND_GROUPS.map(([title, values]) => <optgroup key={title} label={title}>{KINDS.filter((k) => values.includes(k.value)).map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</optgroup>)}
        </Select></Field>
        <Field label="Name" error={error?.field('name')}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={f.kind === 'bank' ? 'e.g. HDFC Current A/c' : 'e.g. Shop Rent'} /></Field>
        {f.kind === 'bank' && <div className="grid grid-cols-2 gap-3"><Field label="Account no."><Input value={f.bank_account_no} onChange={(e) => setF({ ...f, bank_account_no: e.target.value })} /></Field><IfscField value={f.bank_ifsc} onChange={(v) => setF((p) => ({ ...p, bank_ifsc: v }))} onResult={(r) => setF((p) => ({ ...p, bank_name: r.bank ?? '', bank_branch: r.branch ?? '' }))} /></div>}
        {!KINDS.find((k) => k.value === f.kind)?.noOpening && <Field label="Opening balance ₹"><Input inputMode="decimal" value={f.opening_balance} onChange={(e) => setF({ ...f, opening_balance: e.target.value })} /></Field>}
        {f.kind === 'fixed_asset' && <DepFields d={dep} set={setDep} />}
        {f.kind.endsWith('_expense') && <RcmToggle value={rcm} set={setRcm} />}
        <Button className="w-full" onClick={save}>Save account</Button>
      </div>
    </Modal>
  )
}

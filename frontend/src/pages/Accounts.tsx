import { IfscField } from '../components/IfscField'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus } from 'lucide-react'
import { ApiError, api, post, put } from '../lib/api'
import { useLedgers, type Ledger } from '../lib/hooks'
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
  const { data = [], isLoading } = useLedgers(undefined, search)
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

/** Rename an account or set its opening balance (e.g. owner's / each partner's capital on the books start date). */
export function EditAccount({ ledger, onClose }: { ledger: Ledger; onClose: () => void }) {
  const qc = useQueryClient()
  const ob = Number(ledger.opening_balance)
  const capital = ledger.group?.name === 'Capital Account' || ledger.group?.name?.includes('Loan')
  const [f, setF] = useState({ name: ledger.name, opening_balance: ob ? String(Math.abs(ob)) : '', opening_side: ob < 0 || (!ob && capital) ? 'cr' : 'dr', bank_account_no: ledger.bank_account_no ?? '', bank_ifsc: ledger.bank_ifsc ?? '', bank_name: ledger.bank_name ?? '', bank_branch: ledger.bank_branch ?? '' })
  const isBank = ledger.type === 'bank'
  const [error, setError] = useState<ApiError | null>(null)
  const save = async () => {
    setError(null)
    try {
      await put(`/ledgers/${ledger.id}`, { name: f.name, type: ledger.type, group_id: ledger.group_id, opening_balance: f.opening_balance || 0, opening_side: f.opening_side,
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
        <Button className="w-full" onClick={save}>Save</Button>
      </div>
    </Modal>
  )
}

export function AddAccount({ open, onClose, kind = 'bank' }: { open: boolean; onClose: () => void; kind?: string }) {
  const qc = useQueryClient()
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api<{ id: number; name: string }[]>('/groups') })
  const [f, setF] = useState({ name: '', kind, opening_balance: '', bank_account_no: '', bank_ifsc: '', bank_name: '', bank_branch: '' })
  const [error, setError] = useState<ApiError | null>(null)

  const save = async () => {
    setError(null)
    const kind = KINDS.find((k) => k.value === f.kind)!
    const group_id = kind.group ? groups.data?.find((g) => g.name === kind.group)?.id : undefined
    const credit = kind.credit
    try {
      await post('/ledgers', { name: f.name, type: f.kind === 'bank' ? 'bank' : 'general', group_id, opening_balance: f.opening_balance || 0, opening_side: credit ? 'cr' : 'dr', bank_account_no: f.bank_account_no || null, bank_ifsc: f.bank_ifsc || null, bank_name: f.bank_name || null, bank_branch: f.bank_branch || null })
      qc.invalidateQueries({ queryKey: ['ledgers'] })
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
        <Button className="w-full" onClick={save}>Save account</Button>
      </div>
    </Modal>
  )
}

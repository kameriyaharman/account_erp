import { IfscField } from '../components/IfscField'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { ApiError, api, post } from '../lib/api'
import { useLedgers } from '../lib/hooks'
import { Badge, Button, Card, ErrorBox, Field, Input, SearchInput, Modal, PageHeader, Select, Spinner } from '../components/ui'

/** value → [label, account group, normal side, needs opening balance] */
const KINDS: { value: string; label: string; group?: string; credit: boolean; noOpening?: boolean }[] = [
  { value: 'bank', label: 'Bank account', credit: false },
  { value: 'indirect_expense', label: 'Indirect expense (rent, salary, electricity…)', group: 'Indirect Expenses', credit: false, noOpening: true },
  { value: 'direct_expense', label: 'Direct expense (freight in, wages, power for factory…)', group: 'Direct Expenses', credit: false, noOpening: true },
  { value: 'indirect_income', label: 'Indirect income (interest, commission, discount received…)', group: 'Indirect Incomes', credit: true, noOpening: true },
  { value: 'direct_income', label: 'Direct income (job work, freight charged…)', group: 'Direct Incomes', credit: true, noOpening: true },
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
  { value: 'capital', label: 'Capital (partner / proprietor)', group: 'Capital Account', credit: true },
  { value: 'drawings', label: 'Drawings (owner withdrawals)', group: 'Capital Account', credit: false },
  { value: 'reserves', label: 'Reserves & surplus', group: 'Reserves & Surplus', credit: true },
]

export default function Accounts() {
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const { data = [], isLoading } = useLedgers(undefined, search)
  const grouped = data.reduce<Record<string, typeof data>>((acc, l) => { (acc[l.group?.name ?? 'Other'] ??= []).push(l); return acc }, {})
  return (
    <div>
      <PageHeader title="Accounts" subtitle="Your chart of accounts. Common ones are already set up." actions={<Button onClick={() => setOpen(true)}><Plus className="size-4" /> Add account</Button>} />
      <SearchInput placeholder="Search accounts" value={search} onChange={(e) => setSearch(e.target.value)} className="mb-4" />
      {isLoading ? <Spinner /> : (
        <div className="grid gap-4 md:grid-cols-2">
          {Object.entries(grouped).sort().map(([group, ledgers]) => (
            <Card key={group} className="p-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{group}</p>
              {ledgers.map((l) => (
                <Link key={l.id} to={`/reports/ledger/${l.id}`} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                  <span>{l.name}</span>{l.system_code && <Badge>Built-in</Badge>}
                </Link>
              ))}
            </Card>
          ))}
        </div>
      )}
      <AddAccount open={open} onClose={() => setOpen(false)} />
    </div>
  )
}

function AddAccount({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api<{ id: number; name: string }[]>('/groups') })
  const [f, setF] = useState({ name: '', kind: 'bank', opening_balance: '', bank_account_no: '', bank_ifsc: '', bank_name: '', bank_branch: '' })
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
        <Field label="What kind of account?"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</Select></Field>
        <Field label="Name" error={error?.field('name')}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={f.kind === 'bank' ? 'e.g. HDFC Current A/c' : 'e.g. Shop Rent'} /></Field>
        {f.kind === 'bank' && <div className="grid grid-cols-2 gap-3"><Field label="Account no."><Input value={f.bank_account_no} onChange={(e) => setF({ ...f, bank_account_no: e.target.value })} /></Field><IfscField value={f.bank_ifsc} onChange={(v) => setF((p) => ({ ...p, bank_ifsc: v }))} onResult={(r) => setF((p) => ({ ...p, bank_name: r.bank ?? '', bank_branch: r.branch ?? '' }))} /></div>}
        {!KINDS.find((k) => k.value === f.kind)?.noOpening && <Field label="Opening balance ₹"><Input inputMode="decimal" value={f.opening_balance} onChange={(e) => setF({ ...f, opening_balance: e.target.value })} /></Field>}
        <Button className="w-full" onClick={save}>Save account</Button>
      </div>
    </Modal>
  )
}

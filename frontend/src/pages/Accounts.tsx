import { IfscField } from '../components/IfscField'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { ApiError, api, post } from '../lib/api'
import { useLedgers } from '../lib/hooks'
import { Badge, Button, Card, ErrorBox, Field, Input, SearchInput, Modal, PageHeader, Select, Spinner } from '../components/ui'

const KINDS = [
  { value: 'bank', label: 'Bank account' },
  { value: 'expense', label: 'Expense (rent, salary, electricity…)' },
  { value: 'income', label: 'Other income (interest, commission…)' },
  { value: 'asset', label: 'Fixed asset (furniture, vehicle…)' },
  { value: 'loan', label: 'Loan taken' },
  { value: 'capital', label: 'Capital / drawings' },
]
const GROUP_FOR: Record<string, string> = { expense: 'Indirect Expenses', income: 'Indirect Incomes', asset: 'Fixed Assets', loan: 'Unsecured Loans', capital: 'Capital Account' }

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
    const groupName = GROUP_FOR[f.kind]
    const group_id = groupName ? groups.data?.find((g) => g.name === groupName)?.id : undefined
    const credit = ['loan', 'capital', 'income'].includes(f.kind)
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
        {f.kind !== 'expense' && f.kind !== 'income' && <Field label="Opening balance ₹"><Input inputMode="decimal" value={f.opening_balance} onChange={(e) => setF({ ...f, opening_balance: e.target.value })} /></Field>}
        <Button className="w-full" onClick={save}>Save account</Button>
      </div>
    </Modal>
  )
}

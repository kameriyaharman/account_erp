import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FileUp, Landmark, Sparkles } from 'lucide-react'
import { ApiError, api, post, upload } from '../lib/api'
import { useLedgers } from '../lib/hooks'
import { date, drcr, money, today } from '../lib/format'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, PageHeader, Select, Spinner } from '../components/ui'
import { Picker } from '../components/Picker'
import { QuickLedger } from './Parties'

type Line = { id: number; date: string; description: string; reference: string | null; withdrawal: string; deposit: string; balance: string | null; status: string; suggested_ledger_id: number | null; suggestion_reason: string | null; suggested_ledger?: { id: number; name: string } | null; voucher?: { id: number; number: string } | null }

/**
 * Upload a bank statement (PDF, Excel or CSV). ClearTally reads every line, ticks the ones already
 * in the books, suggests an account for the rest, and posts them with one tap.
 */
export default function Bank() {
  const qc = useQueryClient()
  const { data: banks = [] } = useLedgers('bank')
  const { data: all = [] } = useLedgers()
  const [bankId, setBankId] = useState<number | null>(null)
  const [tab, setTab] = useState<'pending' | 'matched,posted' | 'ignored'>('pending')
  const [choice, setChoice] = useState<Record<number, number | null>>({})
  const [adding, setAdding] = useState<{ line: number; name: string; isIn: boolean } | null>(null)
  const [picked, setPicked] = useState<Record<number, boolean>>({})
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<any>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => { if (!bankId && banks[0]) setBankId(banks[0].id) }, [banks, bankId])

  const lines = useQuery({
    queryKey: ['bank-lines', bankId, tab],
    queryFn: () => api<{ data: Line[] }>('/bank/lines', { query: { bank_ledger_id: bankId, status: tab, per_page: 300 } }).then((r) => r.data),
    enabled: !!bankId,
  })
  const rec = useQuery({ queryKey: ['bank-rec', bankId], queryFn: () => api(`/bank/reconciliation/${bankId}`, { query: { to: today() } }), enabled: !!bankId })

  useEffect(() => {
    if (tab !== 'pending' || !lines.data) return
    setChoice(Object.fromEntries(lines.data.map((l) => [l.id, l.suggested_ledger_id])))
    setPicked(Object.fromEntries(lines.data.map((l) => [l.id, !!l.suggested_ledger_id])))
  }, [lines.data, tab])

  const options = useMemo(() => all.filter((l) => l.id !== bankId && l.type !== 'tax').map((l) => ({ id: l.id, label: l.name, sub: l.group?.name })), [all, bankId])
  const ready = (lines.data ?? []).filter((l) => picked[l.id] && choice[l.id])

  const onFile = async (file: File) => {
    if (!bankId) return
    setBusy(true); setError(null); setResult(null)
    const form = new FormData()
    form.append('bank_ledger_id', String(bankId))
    form.append('file', file)
    if (password) form.append('password', password)
    try {
      setResult(await upload('/bank/statements', form))
      setTab('pending')
      qc.invalidateQueries()
    } catch (e) { setError(e as ApiError) } finally { setBusy(false); if (fileRef.current) fileRef.current.value = '' }
  }

  const postSelected = async () => {
    setBusy(true); setError(null)
    try {
      await post('/bank/lines/post', { lines: ready.map((l) => ({ id: l.id, ledger_id: choice[l.id] })) })
      qc.invalidateQueries()
    } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }

  const ignore = async (id: number) => { await post(`/bank/lines/${id}/ignore`, {}); qc.invalidateQueries({ queryKey: ['bank-lines'] }) }

  if (!banks.length) {
    return <Card><Empty icon={<Landmark className="size-6" />} title="Add your bank account first" text="Then upload its statement here." action={<Link to="/accounts"><Button>Add bank account</Button></Link>} /></Card>
  }

  return (
    <div>
      <PageHeader title="Bank statement" subtitle="Upload your statement. We read it, match it with your books and suggest entries." />
      <ErrorBox error={error} />

      <Card className="mb-4 p-4 md:p-5">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
          <Field label="Bank account">
            <Select value={bankId ?? ''} onChange={(e) => setBankId(Number(e.target.value))}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
          </Field>
          <Field label="File password (if any)" error={error?.field('password')}><Input value={password} onChange={(e) => setPassword(e.target.value)} type="password" autoComplete="off" placeholder="Only for a locked file" /></Field>
          <div>
            <input ref={fileRef} type="file" accept=".pdf,.csv,.xls,.xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
            <Button className="w-full whitespace-nowrap md:w-auto" loading={busy} onClick={() => fileRef.current?.click()}><FileUp className="size-4" /> Upload statement</Button>
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-500">PDF, Excel or CSV. For a locked file, banks often use your customer ID or date of birth as the password.</p>
      </Card>

      {result && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Read {result.imported} new lines{result.duplicates ? ` (${result.duplicates} already uploaded before)` : ''}. {result.matched} already in your books, {result.suggested} with a suggested account, {result.needs_review} need you to choose.
        </div>
      )}

      {rec.data && (
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Card className="p-3"><p className="text-xs text-slate-500">Balance in books</p><p className="font-semibold num">{drcr(rec.data.book_balance)}</p></Card>
          <Card className="p-3"><p className="text-xs text-slate-500">Bank should show</p><p className="font-semibold num">{drcr(rec.data.expected_bank_balance)}</p></Card>
          <Card className="p-3"><p className="text-xs text-slate-500">Statement balance</p><p className="font-semibold num">{rec.data.statement_balance === null ? '—' : money(Math.abs(rec.data.statement_balance))}</p></Card>
          <Card className={`p-3 ${rec.data.difference ? 'bg-amber-50' : 'bg-emerald-50'}`}><p className="text-xs text-slate-500">Difference</p><p className="font-semibold num">{rec.data.difference === null ? '—' : rec.data.difference === 0 ? 'Tallied ✓' : money(Math.abs(rec.data.difference))}</p></Card>
        </div>
      )}

      <div className="mb-3 flex gap-1 rounded-2xl bg-slate-100 p-1 text-sm md:w-fit">
        {([['pending', 'To review'], ['matched,posted', 'Done'], ['ignored', 'Ignored']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={`rounded-xl px-4 py-2 font-medium ${tab === k ? 'bg-white shadow-sm' : 'text-slate-500'}`}>{label}</button>
        ))}
      </div>

      <Card>
        {lines.isLoading ? <Spinner /> : !lines.data?.length ? (
          <Empty icon={<CheckCircle2 className="size-6" />} title={tab === 'pending' ? 'Nothing to review' : 'No lines here'} text={tab === 'pending' ? 'Upload a statement to get started.' : undefined} />
        ) : lines.data.map((l) => {
          const isIn = Number(l.deposit) > 0
          return (
            <div key={l.id} className="grid gap-2 border-b border-slate-100 p-3 last:border-0 md:grid-cols-[28px_90px_1fr_130px_280px_60px] md:items-center md:px-4">
              {tab === 'pending' ? <input type="checkbox" className="size-4 accent-brand-700" checked={!!picked[l.id]} onChange={(e) => setPicked({ ...picked, [l.id]: e.target.checked })} /> : <span />}
              <span className="text-sm text-slate-500">{date(l.date)}</span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium" title={l.description}>{l.description}</p>
                {l.reference && <p className="text-xs text-slate-400">Ref {l.reference}</p>}
              </div>
              <span className={`text-right font-semibold num ${isIn ? 'text-emerald-700' : 'text-red-600'}`}>{isIn ? '+' : '−'}{money(isIn ? l.deposit : l.withdrawal)}</span>
              {tab === 'pending' ? (
                <div>
                  <Picker value={choice[l.id]} onChange={(v) => { setChoice({ ...choice, [l.id]: v }); setPicked({ ...picked, [l.id]: !!v }) }} options={options} placeholder={isIn ? 'Received from…' : 'Paid to…'}
                    onCreate={(t) => setAdding({ line: l.id, name: t, isIn })} createLabel="Add new" />
                  {l.suggestion_reason && choice[l.id] === l.suggested_ledger_id && <p className="mt-0.5 flex items-center gap-1 text-[11px] text-brand-700"><Sparkles className="size-3" /> Suggested ({l.suggestion_reason})</p>}
                </div>
              ) : (
                <span className="text-sm">{l.status === 'matched' ? <Badge tone="green">Already in books</Badge> : l.status === 'posted' ? <Badge tone="blue">Posted {l.voucher?.number}</Badge> : <Badge>Ignored</Badge>}</span>
              )}
              {l.status !== 'posted' && l.status !== 'matched' ? <button onClick={() => ignore(l.id)} className="text-xs text-slate-500 hover:text-slate-800">{l.status === 'ignored' ? 'Restore' : 'Ignore'}</button> : <span />}
            </div>
          )
        })}
      </Card>

      {tab === 'pending' && ready.length > 0 && (
        <div className="sticky bottom-20 z-10 mt-4 flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur md:bottom-4">
          <span className="text-sm text-slate-600">{ready.length} entries ready</span>
          <Button size="lg" loading={busy} onClick={postSelected}>Post {ready.length} entries</Button>
        </div>
      )}
      <QuickLedger open={adding !== null} name={adding?.name ?? ''} kinds={adding?.isIn ? ['customer', 'income', 'supplier'] : ['expense', 'supplier', 'customer']} onClose={() => setAdding(null)}
        onCreated={(nl) => { if (adding) { setChoice((c) => ({ ...c, [adding.line]: nl.id })); setPicked((p) => ({ ...p, [adding.line]: true })) } setAdding(null) }} />
    </div>
  )
}

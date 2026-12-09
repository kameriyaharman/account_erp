import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText, Pencil, Plus, Printer, Share2, Trash2, XCircle } from 'lucide-react'
import { ApiError, api, post, put } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useLedgers } from '../lib/hooks'
import { date, money, rupees, today, VOUCHER_LABEL } from '../lib/format'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, PageHeader, Select, Spinner } from '../components/ui'
import { Picker } from '../components/Picker'

/** List page shared by sales, purchases, returns and money entries. */
export function VoucherList({ types, title, base, newLabel }: { types: string; title: string; base: string; newLabel: string }) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const { data, isLoading } = useQuery({ queryKey: ['vouchers', types, search, page], queryFn: () => api('/vouchers', { query: { type: types, search, page } }) })
  const newTo = types.includes(',') ? `${base}/new?type=receipt` : `${base}/new`
  return (
    <div>
      <PageHeader title={title} actions={<Link to={newTo}><Button><Plus className="size-4" /> {newLabel}</Button></Link>} />
      <Input placeholder="Search by number, party or reference" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} className="mb-4" />
      <Card>
        {isLoading ? <Spinner /> : data.data.length === 0 ? (
          <Empty icon={<FileText className="size-6" />} title="Nothing here yet" action={<Link to={newTo}><Button>{newLabel}</Button></Link>} />
        ) : (
          <>
            <table className="hidden w-full text-sm md:table">
              <thead className="border-b border-slate-100 text-left text-xs uppercase text-slate-500"><tr><th className="px-4 py-2">Date</th><th>Number</th><th>Party</th><th>Type</th><th className="px-4 text-right">Amount ₹</th></tr></thead>
              <tbody>
                {data.data.map((v: any) => (
                  <tr key={v.id} className="border-b border-slate-50 hover:bg-slate-50">
                    <td className="px-4 py-2.5">{date(v.date)}</td>
                    <td><Link to={`${base}/${v.id}`} className="font-medium text-brand-700">{v.number}</Link></td>
                    <td>{v.party?.name ?? v.party_name ?? '—'}</td>
                    <td>{VOUCHER_LABEL[v.type]} {v.status === 'cancelled' && <Badge tone="red">Cancelled</Badge>}</td>
                    <td className="px-4 text-right num">{money(v.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="md:hidden">
              {data.data.map((v: any) => (
                <Link key={v.id} to={`${base}/${v.id}`} className="flex justify-between border-b border-slate-100 px-4 py-3 last:border-0">
                  <div><p className="font-medium">{v.party?.name ?? v.party_name ?? VOUCHER_LABEL[v.type]}</p><p className="text-xs text-slate-500">{v.number} · {date(v.date)}</p></div>
                  <div className="text-right"><p className="font-medium num">{rupees(v.total)}</p>{v.status === 'cancelled' && <Badge tone="red">Cancelled</Badge>}</div>
                </Link>
              ))}
            </div>
            {data.last_page > 1 && (
              <div className="flex items-center justify-between px-4 py-3 text-sm">
                <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
                <span>Page {page} of {data.last_page}</span>
                <Button variant="secondary" disabled={page >= data.last_page} onClick={() => setPage(page + 1)}>Next</Button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  )
}

/** Printable invoice / voucher view. */
export function VoucherView({ base }: { base: string }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { company } = useAuth()
  const { data: v, isLoading } = useQuery({ queryKey: ['voucher', id], queryFn: () => api(`/vouchers/${id}`) })
  const [error, setError] = useState<ApiError | null>(null)
  if (isLoading || !v) return <Spinner />
  const isInvoice = ['sales', 'purchase', 'credit_note', 'debit_note'].includes(v.type)
  const editTo = isInvoice ? `${base}/${v.id}/edit` : v.type === 'journal' ? `/journal/${v.id}/edit` : `/money/${v.id}/edit`

  const cancel = async () => {
    const reason = prompt('Why are you cancelling this? (optional)')
    if (reason === null) return
    try { await post(`/vouchers/${v.id}/cancel`, { reason }); qc.invalidateQueries() } catch (e) { setError(e as ApiError) }
  }
  const share = () => {
    const text = `${VOUCHER_LABEL[v.type]} ${v.number} from ${company?.name}: ${rupees(v.total)} dated ${date(v.date)}`
    window.open(`https://wa.me/${(v.party?.phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`, '_blank')
  }

  return (
    <div>
      <PageHeader title={`${VOUCHER_LABEL[v.type]} ${v.number}`} back={base}
        actions={<>
          <Button variant="secondary" onClick={() => window.print()}><Printer className="size-4" /> Print / PDF</Button>
          <Button variant="secondary" onClick={share}><Share2 className="size-4" /> WhatsApp</Button>
          {v.status !== 'cancelled' && <Button variant="secondary" onClick={() => navigate(editTo)}><Pencil className="size-4" /> Edit</Button>}
          {v.status !== 'cancelled' && <Button variant="danger" onClick={cancel}><XCircle className="size-4" /> Cancel</Button>}
        </>} />
      <ErrorBox error={error} />
      {v.status === 'cancelled' && <div className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">This entry is cancelled{v.meta?.cancel_reason ? `: ${v.meta.cancel_reason}` : ''}. It does not affect your books.</div>}

      <Card className="print-area p-5 md:p-8">
        <div className="flex flex-wrap justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <p className="text-lg font-bold">{company?.name}</p>
            <p className="text-sm text-slate-500">{[company?.address, company?.city, company?.state_name].filter(Boolean).join(', ')}</p>
            {company?.gstin && <p className="text-sm">GSTIN: <b>{company.gstin}</b></p>}
          </div>
          <div className="text-right">
            <p className="text-sm uppercase tracking-wide text-slate-500">{v.type === 'sales' && company?.gstin ? 'Tax invoice' : VOUCHER_LABEL[v.type]}</p>
            <p className="text-lg font-semibold">{v.number}</p>
            <p className="text-sm">Date: {date(v.date)}</p>
            {v.due_date && <p className="text-sm text-slate-500">Due: {date(v.due_date)}</p>}
          </div>
        </div>

        {v.party && (
          <div className="border-b border-slate-100 py-4 text-sm">
            <p className="text-xs uppercase text-slate-500">{['sales', 'credit_note', 'receipt'].includes(v.type) ? 'Bill to' : 'Party'}</p>
            <p className="font-semibold">{v.party.name}</p>
            <p className="text-slate-500">{[v.party.address, v.party.city, v.party.state_name].filter(Boolean).join(', ')}</p>
            {v.party.gstin && <p>GSTIN: {v.party.gstin}</p>}
            {v.reference_no && <p>Ref: {v.reference_no} {v.reference_date && `dt. ${date(v.reference_date)}`}</p>}
          </div>
        )}

        {isInvoice ? (
          <>
            <div className="overflow-x-auto">
              <table className="mt-4 w-full min-w-[560px] text-sm">
                <thead className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                  <tr><th className="py-2">#</th><th>Item</th><th>HSN</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Taxable</th><th className="text-right">GST</th><th className="text-right">Amount</th></tr>
                </thead>
                <tbody>
                  {v.items.map((i: any, n: number) => (
                    <tr key={i.id} className="border-b border-slate-50">
                      <td className="py-2">{n + 1}</td><td>{i.description}</td><td>{i.hsn_sac}</td>
                      <td className="text-right num">{Number(i.qty)} {i.unit}</td><td className="text-right num">{money(i.rate)}</td>
                      <td className="text-right num">{money(i.taxable_value)}</td><td className="text-right num">{Number(i.gst_rate)}%</td><td className="text-right num">{money(i.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ml-auto mt-4 max-w-xs space-y-1 text-sm">
              <Line label="Taxable value" v={v.taxable_amount} />
              {Number(v.cgst) > 0 && <Line label="CGST" v={v.cgst} />}
              {Number(v.sgst) > 0 && <Line label="SGST" v={v.sgst} />}
              {Number(v.igst) > 0 && <Line label="IGST" v={v.igst} />}
              {Number(v.cess) > 0 && <Line label="Cess" v={v.cess} />}
              {Number(v.round_off) !== 0 && <Line label="Round off" v={v.round_off} />}
              <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold"><span>Total</span><span className="num">{rupees(v.total)}</span></div>
            </div>
          </>
        ) : (
          <table className="mt-4 w-full text-sm">
            <thead className="border-b border-slate-200 text-left text-xs uppercase text-slate-500"><tr><th className="py-2">Account</th><th className="text-right">Debit ₹</th><th className="text-right">Credit ₹</th></tr></thead>
            <tbody>{v.entries.map((e: any) => <tr key={e.id} className="border-b border-slate-50"><td className="py-2">{e.ledger.name}</td><td className="text-right num">{Number(e.debit) ? money(e.debit) : ''}</td><td className="text-right num">{Number(e.credit) ? money(e.credit) : ''}</td></tr>)}</tbody>
          </table>
        )}
        {v.narration && <p className="mt-4 text-sm text-slate-600">Note: {v.narration}</p>}
      </Card>

      {isInvoice && (
        <details className="mt-4 no-print">
          <summary className="cursor-pointer text-sm text-slate-500">See accounting entries</summary>
          <Card className="mt-2 p-4 text-sm">
            {v.entries.map((e: any) => <div key={e.id} className="flex justify-between py-0.5"><span>{e.ledger.name}</span><span className="num">{Number(e.debit) ? `${money(e.debit)} Dr` : `${money(e.credit)} Cr`}</span></div>)}
          </Card>
        </details>
      )}
    </div>
  )
}
const Line = ({ label, v }: { label: string; v: string }) => <div className="flex justify-between text-slate-600"><span>{label}</span><span className="num">{money(v)}</span></div>

const MONEY_TYPES: Record<string, { title: string; from: string; to: string; fromTypes: string; toTypes: string }> = {
  receipt: { title: 'Money received', from: 'Received from', to: 'Received into', fromTypes: 'party,general', toTypes: 'cash,bank' },
  payment: { title: 'Money paid / expense', from: 'Paid from', to: 'Paid to (supplier or expense)', fromTypes: 'cash,bank', toTypes: 'party,general' },
  contra: { title: 'Bank / cash transfer', from: 'From', to: 'To', fromTypes: 'cash,bank', toTypes: 'cash,bank' },
}

/** Receipt, payment and contra in plain words: money moves from one account to another. */
export function MoneyForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const existing = useQuery({ queryKey: ['voucher', id], queryFn: () => api(`/vouchers/${id}`), enabled: !!id })
  const [type, setType] = useState(params.get('type') ?? 'receipt')
  const cfg = MONEY_TYPES[type] ?? MONEY_TYPES.receipt
  const { data: all = [] } = useLedgers()
  const [from, setFrom] = useState<number | null>(null)
  const [to, setTo] = useState<number | null>(null)
  const [amount, setAmount] = useState('')
  const [vDate, setVDate] = useState(today())
  const [refNo, setRefNo] = useState('')
  const [narration, setNarration] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const v = existing.data
    if (!v) return
    setType(v.type); setVDate(v.date); setRefNo(v.reference_no ?? ''); setNarration(v.narration ?? ''); setAmount(String(Number(v.total)))
    setTo(v.entries.find((e: any) => Number(e.debit) > 0)?.ledger_id); setFrom(v.entries.find((e: any) => Number(e.credit) > 0)?.ledger_id)
  }, [existing.data])

  const opts = (types: string) => all.filter((l) => types.split(',').includes(l.type) && l.type !== 'tax').map((l) => ({ id: l.id, label: l.name, sub: l.group?.name }))

  const save = async () => {
    setBusy(true); setError(null)
    const body = { type, date: vDate, from_ledger_id: from, to_ledger_id: to, amount: Number(amount), reference_no: refNo || null, narration: narration || null }
    try {
      const v = id ? await put(`/vouchers/${id}`, body) : await post('/vouchers', body)
      qc.invalidateQueries()
      navigate(`/money/${v.id}`)
    } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title={id ? `Edit ${cfg.title.toLowerCase()}` : cfg.title} back="/money" />
      {!id && (
        <div className="mb-4 grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1 text-sm">
          {Object.entries(MONEY_TYPES).map(([k, c]) => (
            <button key={k} onClick={() => { setType(k); setFrom(null); setTo(null) }} className={`rounded-xl py-2 font-medium ${type === k ? 'bg-white shadow-sm' : 'text-slate-500'}`}>{c.title.split(' / ')[0]}</button>
          ))}
        </div>
      )}
      <ErrorBox error={error} />
      <Card className="space-y-4 p-5">
        <Field label="Amount ₹" error={error?.field('amount')}><Input className="!h-14 text-2xl font-semibold" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
        <Field label={cfg.from} error={error?.field('from_ledger_id')}><Picker value={from} onChange={setFrom} options={opts(cfg.fromTypes)} /></Field>
        <Field label={cfg.to} error={error?.field('to_ledger_id') ?? error?.field('entries')}><Picker value={to} onChange={setTo} options={opts(cfg.toTypes)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><Input type="date" value={vDate} onChange={(e) => setVDate(e.target.value)} /></Field>
          <Field label="Cheque / UTR no."><Input value={refNo} onChange={(e) => setRefNo(e.target.value)} /></Field>
        </div>
        <Field label="Note"><Input value={narration} onChange={(e) => setNarration(e.target.value)} /></Field>
      </Card>
      <Button size="lg" className="mt-4 w-full" loading={busy} onClick={save}>Save</Button>
    </div>
  )
}

/** Journal: free debit/credit lines for adjustments. */
export function JournalForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: all = [] } = useLedgers()
  const existing = useQuery({ queryKey: ['voucher', id], queryFn: () => api(`/vouchers/${id}`), enabled: !!id })
  const [rows, setRows] = useState([{ ledger_id: null as number | null, side: 'debit', amount: '' }, { ledger_id: null as number | null, side: 'credit', amount: '' }])
  const [vDate, setVDate] = useState(today())
  const [narration, setNarration] = useState('')
  const [error, setError] = useState<ApiError | null>(null)

  useEffect(() => {
    const v = existing.data
    if (!v) return
    setVDate(v.date); setNarration(v.narration ?? '')
    setRows(v.entries.map((e: any) => ({ ledger_id: e.ledger_id, side: Number(e.debit) > 0 ? 'debit' : 'credit', amount: String(Number(e.debit) || Number(e.credit)) })))
  }, [existing.data])

  const dr = rows.filter((r) => r.side === 'debit').reduce((s, r) => s + Number(r.amount || 0), 0)
  const cr = rows.filter((r) => r.side === 'credit').reduce((s, r) => s + Number(r.amount || 0), 0)
  const opts = all.map((l) => ({ id: l.id, label: l.name, sub: l.group?.name }))

  const save = async () => {
    setError(null)
    const body = { type: 'journal', date: vDate, narration, entries: rows.filter((r) => r.ledger_id).map((r) => ({ ledger_id: r.ledger_id, debit: r.side === 'debit' ? Number(r.amount) : 0, credit: r.side === 'credit' ? Number(r.amount) : 0 })) }
    try {
      const v = id ? await put(`/vouchers/${id}`, body) : await post('/vouchers', body)
      qc.invalidateQueries()
      navigate(`/money/${v.id}`)
    } catch (e) { setError(e as ApiError) }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={id ? 'Edit journal' : 'Journal entry'} subtitle="For adjustments. Total debit must equal total credit." back="/money" />
      <ErrorBox error={error} />
      <Card className="space-y-3 p-5">
        <Field label="Date"><Input type="date" value={vDate} onChange={(e) => setVDate(e.target.value)} /></Field>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[90px_1fr_110px_36px] items-center gap-2">
            <Select value={r.side} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, side: e.target.value } : x)))}><option value="debit">Dr</option><option value="credit">Cr</option></Select>
            <Picker value={r.ledger_id} onChange={(id) => setRows(rows.map((x, j) => (j === i ? { ...x, ledger_id: id } : x)))} options={opts} />
            <Input className="text-right" inputMode="decimal" value={r.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
            <button onClick={() => rows.length > 2 && setRows(rows.filter((_, j) => j !== i))} className="p-2 text-slate-400 hover:text-red-600" aria-label="Remove"><Trash2 className="size-4" /></button>
          </div>
        ))}
        <button onClick={() => setRows([...rows, { ledger_id: null, side: dr > cr ? 'credit' : 'debit', amount: Math.abs(dr - cr) ? String(Math.abs(dr - cr)) : '' }])} className="flex items-center gap-1 text-sm font-medium text-brand-700"><Plus className="size-4" /> Add line</button>
        <div className={`flex justify-between rounded-xl px-3 py-2 text-sm ${Math.abs(dr - cr) < 0.005 ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
          <span>Debit {money(dr)} · Credit {money(cr)}</span><span>{Math.abs(dr - cr) < 0.005 ? 'Balanced' : `Difference ${money(Math.abs(dr - cr))}`}</span>
        </div>
        <Field label="Narration"><Input value={narration} onChange={(e) => setNarration(e.target.value)} /></Field>
      </Card>
      <Button size="lg" className="mt-4 w-full" onClick={save}>Save journal</Button>
    </div>
  )
}

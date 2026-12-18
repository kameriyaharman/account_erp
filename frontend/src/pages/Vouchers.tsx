import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Copy, FileCode2, FileText, Link as LinkIcon, Pencil, Plus, Printer, Share2, Trash2, Upload, XCircle } from 'lucide-react'
import { ApiError, api, post, put } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useLedgers } from '../lib/hooks'
import { date, DOC_TYPES, money, rupees, today, VOUCHER_LABEL, voucherPath } from '../lib/format'
import { TDS_SECTIONS, tdsRate } from '../lib/tds'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, SearchInput, PageHeader, Select, Spinner } from '../components/ui'
import { Picker } from '../components/Picker'
import { COPY_LABELS, InvoiceDocument, VoucherDocument } from '../components/InvoicePrint'
import { QuickLedger, type QuickKind } from './Parties'
import { StockJournalDocument } from './StockJournal'
import { useSaveKeys } from '../lib/shortcuts'
import { EwayApiPanel } from '../components/EwayApi'
import { fyLabel, fyList, fyMonths, monthLabel, monthRange, usePeriodFilter } from '../components/PeriodFilter'

const GROUP_CHIPS: Record<string, [string, string][]> = {
  sales: [['sales', 'Sale invoices'], ['credit_note', 'Sales returns (credit notes)'], ['sales_debit_note', 'Debit notes to customers']],
  purchase: [['purchase', 'Purchase bills'], ['debit_note', 'Purchase returns (debit notes)']],
}
const PRINTABLE = ['sales', 'purchase', 'credit_note', 'debit_note', 'sales_debit_note', 'quotation', 'proforma', 'sales_order', 'delivery_challan', 'purchase_order']

/** List page shared by sales, purchases, returns and money entries. */
export function VoucherList({ types, title, base, newLabel }: { types: string; title: string; base: string; newLabel: string }) {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  // monthly / quarterly / year-wise (like Tally's period), and a month-wise summary view
  const period = usePeriodFilter(types)
  const [view, setView] = useState<'list' | 'months'>(() => (sessionStorage.getItem(`view:${types}`) as 'list' | 'months') || 'list')
  useEffect(() => { sessionStorage.setItem(`view:${types}`, view) }, [types, view])
  useEffect(() => { setPage(1) }, [period.from, period.to])
  const q = { type: types, search, page, from: period.from || undefined, to: period.to || undefined }
  const { data, isLoading } = useQuery({ queryKey: ['vouchers', types, search, page, period.from, period.to], queryFn: () => api('/vouchers', { query: q }), enabled: view === 'list' })
  const fy = period.year
  const fyEnd = `${Number(fy.slice(0, 4)) + 1}-03-31`
  const months = useQuery({ queryKey: ['vouchers-months', types, search, fy], queryFn: () => api<{ month: string; count: number; taxable: number; tax: number; total: number }[]>('/vouchers/month-wise', { query: { type: types, search, from: fy, to: fyEnd } }), enabled: view === 'months' })
  const [printAsk, setPrintAsk] = useState(false)
  const newTo = types.includes(',') ? `${base}/new?type=receipt` : `${base}/new`
  const group = Object.entries(GROUP_CHIPS).find(([, list]) => list.some(([t]) => t === types))?.[1]
  const canPrint = PRINTABLE.includes(types)
  const withTax = !types.split(',').some((t) => ['receipt', 'payment', 'contra', 'journal', 'stock_journal'].includes(t))
  return (
    <div>
      <PageHeader title={title} subtitle={DOC_TYPES.includes(types) ? 'These do not change your books or stock. Turn them into a bill in one tap.' : undefined}
        actions={<>
          {canPrint && <Button variant="secondary" onClick={() => setPrintAsk(true)} title="Print many bills at once, month-wise or by dates"><Printer className="size-4" /> Print bills</Button>}
          <Link to={newTo}><Button><Plus className="size-4" /> {newLabel}</Button></Link>
        </>} />
      {DOC_TYPES.includes(types) && (
        <div className="mb-4 flex flex-wrap gap-1.5">
          {DOC_TYPES.map((t) => <Link key={t} to={`/${voucherPath(t)}`} className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 ${t === types ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'}`}>{VOUCHER_LABEL[t]}</Link>)}
        </div>
      )}
      {group && (
        <div className="mb-4 flex flex-wrap gap-1.5">
          {group.map(([t, label]) => <Link key={t} to={`/${voucherPath(t)}`} className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 ${t === types ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'}`}>{label}</Link>)}
        </div>
      )}
      {types.split(',').includes('journal') && (
        <div className="mb-4 flex flex-wrap gap-1.5 text-sm">
          {[['/reports/cash-book', 'Cash book'], ['/reports/bank-book', 'Bank book'], ['/reports/register/journal', 'Journal register'], ['/reports/register/payment', 'Payment register'], ['/reports/register/receipt', 'Receipt register'], ['/reports/register/contra', 'Contra register']].map(([to, label]) => (
            <Link key={to} to={to} className="whitespace-nowrap rounded-full bg-white px-3.5 py-1.5 font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50">{label}</Link>
          ))}
        </div>
      )}
      {types === 'stock_journal' && <p className="mb-4 text-sm text-slate-500">Use it to turn raw material into finished goods, repack items, or write off damaged stock. It changes only stock, not your accounts. <Link to="/reports/register/stock_journal" className="text-brand-700 underline">Stock journal register</Link></p>}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-sm">
          <button type="button" onClick={() => setView('list')} className={`rounded-lg px-3 py-1.5 font-medium ${view === 'list' ? 'bg-white shadow-sm' : 'text-slate-500'}`}>List</button>
          <button type="button" onClick={() => setView('months')} className={`rounded-lg px-3 py-1.5 font-medium ${view === 'months' ? 'bg-white shadow-sm' : 'text-slate-500'}`}>Month-wise</button>
        </div>
        {view === 'list' && data?.sum && <p className="text-sm text-slate-600">{period.label}: <b className="text-slate-900">{data.sum.count}</b> {data.sum.count === 1 ? 'entry' : 'entries'} · total <b className="text-slate-900 num">{rupees(data.sum.total)}</b></p>}
      </div>
      {view === 'list' && period.bar}
      {view === 'list' && <SearchInput placeholder="Search by number, party or reference" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} className="mb-4" />}
      {view === 'months' ? (
        <MonthWise data={months.data} loading={months.isLoading} fy={fy} setFy={period.setYear} withTax={withTax}
          onOpen={(m) => { period.pickMonth(m); setView('list') }} />
      ) : (
      <Card>
        {isLoading ? <Spinner /> : data.data.length === 0 ? (
          <Empty icon={<FileText className="size-6" />} title={period.mode === 'all' && !search ? 'Nothing here yet' : `Nothing in ${period.label.toLowerCase() === 'all' ? 'this search' : period.label}`} action={<Link to={newTo}><Button>{newLabel}</Button></Link>} />
        ) : (
          <>
            <table className="hidden w-full text-sm md:table [&_td]:py-3">
              <thead className="bg-slate-50/80 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 [&_th]:py-3"><tr><th className="px-4 py-2">Date</th><th>Number</th><th>Party</th><th>Type</th><th className="px-4 text-right">Amount ₹</th></tr></thead>
              <tbody>
                {data.data.map((v: any) => (
                  <tr key={v.id} className="border-t border-slate-100 transition-colors hover:bg-slate-50/70">
                    <td className="px-4 py-2.5">{date(v.date)}</td>
                    <td><Link to={`${base}/${v.id}`} className="font-medium text-brand-700">{v.number}</Link></td>
                    <td>{v.account_label ?? v.party?.name ?? v.party_name ?? '—'}</td>
                    <td>{VOUCHER_LABEL[v.type]} {v.reverse_charge && ['sales', 'credit_note', 'sales_debit_note'].includes(v.type) && <Badge tone="amber">RCM</Badge>} <StatusBadge v={v} /></td>
                    <td className="px-4 text-right font-semibold text-slate-900 num">{money(v.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="md:hidden">
              {data.data.map((v: any) => (
                <Link key={v.id} to={`${base}/${v.id}`} className="flex justify-between border-b border-slate-100 px-4 py-3 last:border-0">
                  <div><p className="font-medium">{v.account_label ?? v.party?.name ?? v.party_name ?? VOUCHER_LABEL[v.type]}</p><p className="text-xs text-slate-500">{v.number} · {date(v.date)}</p></div>
                  <div className="text-right"><p className="font-medium num">{rupees(v.total)}</p><StatusBadge v={v} /></div>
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
      )}
      {canPrint && <BulkPrintAsk open={printAsk} onClose={() => setPrintAsk(false)} from={period.from} to={period.to} onGo={(f, t) => navigate(`${base}/print?from=${f}&to=${t}`)} />}
    </div>
  )
}

/** Month-wise summary of a financial year, with quarter subtotals and the year total. Tap a month to see its entries. */
function MonthWise({ data, loading, fy, setFy, withTax, onOpen }: { data?: { month: string; count: number; taxable: number; tax: number; total: number }[]; loading: boolean; fy: string; setFy: (y: string) => void; withTax: boolean; onOpen: (m: string) => void }) {
  const byMonth = new Map((data ?? []).map((r) => [r.month, r]))
  const months = fyMonths(fy)
  const zero = { count: 0, taxable: 0, tax: 0, total: 0 }
  const add = (a: typeof zero, b?: typeof zero) => (b ? { count: a.count + b.count, taxable: a.taxable + Number(b.taxable), tax: a.tax + Number(b.tax), total: a.total + Number(b.total) } : a)
  const quarters = [0, 1, 2, 3].map((q) => months.slice(q * 3, q * 3 + 3))
  const year = months.reduce((s, m) => add(s, byMonth.get(m)), zero)
  const cells = (r: typeof zero) => <>
    <td className="text-right num">{r.count || '—'}</td>
    {withTax && <td className="text-right num">{r.count ? money(r.taxable) : '—'}</td>}
    {withTax && <td className="text-right num">{r.count ? money(r.tax) : '—'}</td>}
    <td className="px-4 text-right font-semibold num">{r.count ? money(r.total) : '—'}</td>
  </>
  return (
    <Card className="overflow-x-auto">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <p className="text-sm text-slate-600">Tap a month to see its entries.</p>
        <Select aria-label="Financial year" value={fy} onChange={(e) => setFy(e.target.value)} className="!h-9 !w-36">{fyList().map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}</Select>
      </div>
      {loading ? <Spinner /> : (
        <table className="w-full min-w-[420px] text-sm [&_td]:py-2.5">
          <thead className="bg-slate-50/80 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 [&_th]:py-3">
            <tr><th className="px-4">Month</th><th className="text-right">Entries</th>{withTax && <th className="text-right">Taxable ₹</th>}{withTax && <th className="text-right">GST ₹</th>}<th className="px-4 text-right">Total ₹</th></tr>
          </thead>
          <tbody>
            {quarters.map((qm, q) => {
              const qt = qm.reduce((s, m) => add(s, byMonth.get(m)), zero)
              return [
                ...qm.map((m) => (
                  <tr key={m} onClick={() => onOpen(m)} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50/70">
                    <td className="px-4 font-medium text-brand-700">{monthLabel(m)}</td>{cells(byMonth.get(m) ?? zero)}
                  </tr>
                )),
                <tr key={`q${q}`} className="border-t border-slate-200 bg-slate-50/60 text-slate-700">
                  <td className="px-4 text-xs font-semibold uppercase tracking-wider">Quarter {q + 1} total</td>{cells(qt)}
                </tr>,
              ]
            })}
          </tbody>
          <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
            <tr><td className="px-4">{fyLabel(fy)} total</td>{cells(year)}</tr>
          </tfoot>
        </table>
      )}
    </Card>
  )
}

/** Ask the period for bulk printing: one month, or own dates. */
function BulkPrintAsk({ open, onClose, from, to, onGo }: { open: boolean; onClose: () => void; from: string; to: string; onGo: (from: string, to: string) => void }) {
  const t = today()
  const [mode, setMode] = useState<'month' | 'dates'>('month')
  const [month, setMonth] = useState(t.slice(0, 7))
  const [d1, setD1] = useState(from || t.slice(0, 8) + '01')
  const [d2, setD2] = useState(to || t)
  useEffect(() => { if (open && from && to) { setMode('dates'); setD1(from); setD2(to) } }, [open])
  const months = fyList(3).flatMap((fy) => fyMonths(fy).reverse()).filter((m) => m <= t.slice(0, 7))
  const [f, tt] = mode === 'month' ? monthRange(month) : [d1, d2]
  const bad = !f || !tt || f > tt
  return (
    <Modal open={open} onClose={onClose} title="Print bills in bulk">
      <form onSubmit={(e) => { e.preventDefault(); if (!bad) onGo(f, tt) }} className="space-y-4">
        <div className="inline-grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-sm">
          <button type="button" onClick={() => setMode('month')} className={`rounded-lg px-3 py-1.5 font-medium ${mode === 'month' ? 'bg-white shadow-sm' : 'text-slate-500'}`}>One month</button>
          <button type="button" onClick={() => setMode('dates')} className={`rounded-lg px-3 py-1.5 font-medium ${mode === 'dates' ? 'bg-white shadow-sm' : 'text-slate-500'}`}>From date to date</button>
        </div>
        {mode === 'month'
          ? <Field label="Month"><Select value={month} onChange={(e) => setMonth(e.target.value)}>{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</Select></Field>
          : <div className="grid gap-3 sm:grid-cols-2">
              <Field label="From"><Input type="date" value={d1} onChange={(e) => setD1(e.target.value)} /></Field>
              <Field label="To" error={bad ? 'To date is before the from date.' : undefined}><Input type="date" value={d2} onChange={(e) => setD2(e.target.value)} /></Field>
            </div>}
        <p className="text-xs text-slate-500">All bills of this period open one below the other, each on its own page. Then press Print (or save as one PDF). Cancelled bills are left out.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={bad}><Printer className="size-4" /> Open for print</Button></div>
      </form>
    </Modal>
  )
}

/** All bills of a period, one per page, ready to print together. */
export function BulkPrint({ type, base, title }: { type: string; base: string; title: string }) {
  const { company } = useAuth()
  const [params] = useSearchParams()
  const from = params.get('from') ?? today()
  const to = params.get('to') ?? today()
  const { data, isLoading, error } = useQuery({ queryKey: ['vouchers-bulk', type, from, to], queryFn: () => api<any[]>('/vouchers/bulk', { query: { type, from, to } }) })
  const [copyOf, setCopyOf] = useState('original')
  const [scale, setScale] = useState(() => Number(localStorage.getItem('inv-scale')) || 1)
  useEffect(() => {
    const old = document.title
    document.title = `${title} ${date(from)} to ${date(to)}`
    return () => { document.title = old }
  }, [title, from, to, data])
  const total = (data ?? []).reduce((s, v) => s + Number(v.total), 0)
  return (
    <div>
      <div className="no-print">
        <PageHeader title={`Print ${title.toLowerCase()}`} subtitle={`${date(from)} to ${date(to)}${data ? ` · ${data.length} bills · total ${rupees(total)}` : ''}`} back={base}
          actions={<Button disabled={!data?.length} onClick={() => window.print()}><Printer className="size-4" /> Print all / PDF</Button>} />
        <div className="mx-auto mb-4 flex max-w-[860px] flex-wrap items-center gap-2 text-sm text-slate-600">
          <span>Text size</span>
          <div className="inline-grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1">
            {[[0.8, 'Smallest'], [0.9, 'Small'], [1, 'Normal'], [1.1, 'Large']].map(([x, label]) => (
              <button key={label} type="button" onClick={() => { setScale(x as number); localStorage.setItem('inv-scale', String(x)) }} className={`rounded-lg px-2.5 py-1 text-xs font-medium ${scale === x ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>{label}</button>
            ))}
          </div>
          {type === 'sales' && <>
            <span className="ml-2">Copy</span>
            <div className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
              {COPY_LABELS.map(([k, label]) => (
                <button key={k} type="button" onClick={() => setCopyOf(k)} className={`rounded-lg px-2.5 py-1 text-xs font-medium ${copyOf === k ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>{label.split(' ')[0]}</button>
              ))}
            </div>
          </>}
        </div>
      </div>
      <ErrorBox error={error as ApiError | null} />
      {isLoading ? <Spinner /> : data && data.length === 0 ? (
        <Card className="no-print"><Empty icon={<FileText className="size-6" />} title="No bills in this period" action={<Link to={base}><Button variant="secondary">Back</Button></Link>} /></Card>
      ) : (
        <div style={{ zoom: scale }}>
          {(data ?? []).map((v) => <div key={v.id} className="bulk-bill"><InvoiceDocument v={v} company={company} copy={copyOf} /></div>)}
        </div>
      )}
    </div>
  )
}

function StatusBadge({ v }: { v: any }) {
  if (v.status === 'cancelled') return <Badge tone="red">Cancelled</Badge>
  if (v.status === 'converted') return <Badge tone="green">Done</Badge>
  if (v.status === 'open') return <Badge>Open</Badge>
  return null
}

/** Free e-invoice / e-way bill route: download the portal JSON, then bring back the IRN / QR / e-way bill no. */
function EInvoicePanel({ v }: { v: any }) {
  const qc = useQueryClient()
  const [problems, setProblems] = useState<string[] | null>(null)
  const [text, setText] = useState('')
  const [msg, setMsg] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const download = async (kind: 'einvoice' | 'eway') => {
    setError(null); setMsg('')
    try {
      const r = await api<{ json: unknown; problems: string[]; file_name: string }>(`/vouchers/${v.id}/einvoice-json`, { query: { kind } })
      setProblems(r.problems)
      const blob = new Blob([JSON.stringify(kind === 'einvoice' ? [r.json] : r.json, null, 2)], { type: 'application/json' })
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = r.file_name; a.click(); URL.revokeObjectURL(a.href)
    } catch (e) { setError(e as ApiError) }
  }
  const save = async (t = text) => {
    setError(null); setMsg('')
    try {
      const r = await post<{ found: string[] }>(`/vouchers/${v.id}/einvoice-result`, { text: t })
      setMsg(r.found.includes('einvoice') && r.found.includes('eway') ? 'IRN, QR and e-way bill no. added to the bill.' : r.found.includes('einvoice') ? 'IRN and QR added to the bill.' : 'E-way bill no. added to the bill.')
      setText(''); qc.invalidateQueries({ queryKey: ['voucher'] })
    } catch (e) { setError(e as ApiError) }
  }
  const file = async (f?: File) => { if (f) save(await f.text()) }
  const has = v.meta?.einvoice?.irn
  return (
    <details className="mx-auto mt-4 max-w-[860px] no-print" open={!has && !!problems}>
      <summary className="cursor-pointer text-sm font-medium text-brand-700">E-invoice / e-way bill {has ? '(IRN added)' : '(free: upload on the GST portal)'}</summary>
      <Card className="mt-2 space-y-3 p-4 text-sm">
        <ol className="list-decimal space-y-1 pl-5 text-slate-600">
          <li>Download the JSON below.</li>
          <li>Upload it on <a className="text-brand-700 underline" href="https://einvoice1.gst.gov.in" target="_blank" rel="noreferrer">einvoice1.gst.gov.in</a> (e-invoice → Bulk upload) or <a className="text-brand-700 underline" href="https://ewaybillgst.gov.in" target="_blank" rel="noreferrer">ewaybillgst.gov.in</a> (Generate bulk).</li>
          <li>Upload or paste what the portal gives back (its JSON, or the signed QR code). The IRN, QR and e-way bill no. come onto this bill.</li>
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => download('einvoice')}><FileCode2 className="size-4" /> E-invoice JSON</Button>
          <Button variant="secondary" onClick={() => download('eway')}><FileCode2 className="size-4" /> E-way bill JSON</Button>
        </div>
        {problems && problems.length > 0 && (
          <div className="rounded-xl bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200"><p className="font-semibold">Fix these before uploading, or the portal will reject it:</p><ul className="mt-1 list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>
        )}
        {problems && problems.length === 0 && <p className="text-green-700">All details are in place. The file is ready to upload.</p>}
        <ErrorBox error={error} />
        {msg && <p className="font-medium text-green-700">{msg}</p>}
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the portal's response or the signed QR code here" className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-mono text-xs outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100" />
        <div className="flex flex-wrap gap-2">
          <Button disabled={!text.trim()} onClick={() => save()}>Add to bill</Button>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-brand-700 ring-1 ring-slate-200 hover:bg-slate-50"><Upload className="size-4" /> Upload portal file<input type="file" accept=".json,.txt" className="hidden" onChange={(e) => file(e.target.files?.[0])} /></label>
        </div>
      </Card>
    </details>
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
  const [cancelOpen, setCancelOpen] = useState(false)
  const [delOpen, setDelOpen] = useState(false)
  const [scale, setScale] = useState(() => Number(localStorage.getItem('inv-scale')) || 1)
  const pickScale = (x: number) => { setScale(x); localStorage.setItem('inv-scale', String(x)) }
  const [reason, setReason] = useState('')
  const [copyOf, setCopyOf] = useState('original')
  const [copied, setCopied] = useState(false)
  const [params] = useSearchParams()
  const justSaved = params.get('sent') === '1'
  // Alt+2 (Tally): duplicate this entry
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.altKey && !e.ctrlKey && e.key === '2' && dupRef.current) { e.preventDefault(); navigate(dupRef.current) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])
  const dupRef = useRef<string | null>(null)
  if (isLoading || !v) return <Spinner />
  const isDoc = DOC_TYPES.includes(v.type)
  const isInvoice = isDoc || ['sales', 'purchase', 'credit_note', 'debit_note', 'sales_debit_note'].includes(v.type)
  const converts: string[] = v.print?.converts_to ?? []
  const link = v.print?.share_path ? window.location.origin + v.print.share_path : ''
  const editTo = isInvoice || v.type === 'stock_journal' ? `${base}/${v.id}/edit` : v.type === 'journal' ? `/journal/${v.id}/edit` : `/money/${v.id}/edit`
  // Duplicate (Tally's Alt+2): a new entry with the same party, lines and amounts, a new no. and today's date
  const dupTo = isInvoice ? `${base}/new?dup=${v.id}` : v.type === 'journal' ? `/journal/new?dup=${v.id}` : MONEY_TYPES[v.type] ? `/money/new?type=${v.type}&dup=${v.id}` : null
  dupRef.current = dupTo

  const cancel = async () => {
    try { await post(`/vouchers/${v.id}/cancel`, { reason: reason || null }); setCancelOpen(false); qc.invalidateQueries() } catch (e) { setError(e as ApiError); setCancelOpen(false) }
  }
  const del = async () => {
    try { await api(`/vouchers/${v.id}`, { method: 'DELETE' }); setDelOpen(false); navigate(base); qc.removeQueries({ queryKey: ['voucher', id] }); qc.invalidateQueries({ queryKey: ['vouchers'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }) } catch (e) { setError(e as ApiError); setDelOpen(false) }
  }
  const cashCust = v.party?.type !== 'party' ? v.meta?.cash_customer : null
  const share = () => {
    const who = cashCust?.name || v.party?.name || v.party_name
    const text = [`${who ? `Dear ${who},\n` : ''}${VOUCHER_LABEL[v.type]} *${v.number}* dated ${date(v.date)} for *${rupees(v.total)}* from ${company?.name}.`,
      link && `View / download: ${link}`, v.print?.upi && v.type === 'sales' && `Pay by UPI: ${v.print.upi}`, 'Thank you!'].filter(Boolean).join('\n')
    let phone = (cashCust?.phone || v.party?.phone || '').replace(/\D/g, '')
    if (phone.length === 10) phone = '91' + phone
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank')
  }
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* ignore */ } }

  return (
    <div>
      <div className="no-print"><PageHeader title={`${VOUCHER_LABEL[v.type]} ${v.number}`} back={base}
        actions={<>
          <Button variant="secondary" onClick={() => window.print()}><Printer className="size-4" /> Print / PDF</Button>
          {v.type !== 'stock_journal' && <Button variant="whatsapp" onClick={share}><Share2 className="size-4" /> WhatsApp</Button>}
          {link && <Button variant="secondary" onClick={copy}><LinkIcon className="size-4" /> {copied ? 'Link copied' : 'Copy link'}</Button>}
          {dupTo && <Button variant="secondary" onClick={() => navigate(dupTo)} title="Make a new entry like this one (Alt+2)"><Copy className="size-4" /> Duplicate</Button>}
          {v.status !== 'cancelled' && <Button variant="secondary" onClick={() => navigate(editTo)}><Pencil className="size-4" /> Edit</Button>}
          {v.status !== 'cancelled' && <Button variant="danger" onClick={() => { setReason(''); setCancelOpen(true) }}><XCircle className="size-4" /> Cancel</Button>}
          <Button variant="danger" onClick={() => setDelOpen(true)}><Trash2 className="size-4" /> Delete</Button>
        </>} /></div>
      <ErrorBox error={error} />
      <Modal open={delOpen} onClose={() => setDelOpen(false)} title={`Delete ${VOUCHER_LABEL[v.type].toLowerCase()} ${v.number}?`}>
        <p className="text-sm text-slate-600">It will be removed completely{isDoc ? '' : v.type === 'stock_journal' ? ' from your stock' : ' from your books, stock and GST'}. This cannot be undone. To keep a record instead, use Cancel.</p>
        <div className="mt-5 flex gap-2"><Button variant="secondary" className="flex-1" onClick={() => setDelOpen(false)}>Keep it</Button><Button variant="danger" className="flex-1" onClick={del}>Yes, delete</Button></div>
      </Modal>
      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title={`Cancel ${VOUCHER_LABEL[v.type].toLowerCase()} ${v.number}?`}>
        <p className="text-sm text-slate-600">{isDoc ? 'It stays in the list marked "Cancelled".' : 'It stays in the list marked "Cancelled" but no longer counts in your books, stock or GST.'}</p>
        <Field label="Reason (optional)" className="mt-4"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong rate, made a new bill" autoFocus /></Field>
        <div className="mt-5 flex gap-2"><Button variant="secondary" className="flex-1" onClick={() => setCancelOpen(false)}>Keep it</Button><Button variant="danger" className="flex-1" onClick={cancel}>Yes, cancel it</Button></div>
      </Modal>
      {isDoc && v.status !== 'cancelled' && (
        <div className="mx-auto mb-4 flex max-w-[860px] flex-wrap items-center gap-2 rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-900 ring-1 ring-brand-100 no-print">
          {v.meta?.converted_to
            ? <span>Done: made into {VOUCHER_LABEL[v.meta.converted_to.type].toLowerCase()} <Link className="font-semibold underline" to={`/${voucherPath(v.meta.converted_to.type)}/${v.meta.converted_to.id}`}>{v.meta.converted_to.number}</Link>. You can still make another.</span>
            : <span className="font-medium">Turn this into:</span>}
          {converts.map((t) => <Button key={t} variant={t === 'sales' || t === 'purchase' ? 'primary' : 'secondary'} onClick={() => navigate(`/${voucherPath(t)}/new?from=${v.id}`)}>{VOUCHER_LABEL[t]} <ArrowRight className="size-4" /></Button>)}
        </div>
      )}
      {justSaved && v.type === 'sales' && v.status !== 'cancelled' && (
        <div className="mx-auto mb-4 flex max-w-[860px] flex-wrap items-center gap-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900 ring-1 ring-emerald-100 no-print">
          <span className="flex-1">Saved. Send this invoice to {cashCust?.name || v.party?.name || v.party_name || 'the customer'} on WhatsApp{(cashCust?.phone || v.party?.phone) ? ` (${cashCust?.phone || v.party?.phone})` : ''}?</span>
          <Button variant="whatsapp" onClick={share}><Share2 className="size-4" /> Send on WhatsApp</Button>
        </div>
      )}
      {v.meta?.source?.type && VOUCHER_LABEL[v.meta.source.type] && <p className="mx-auto mb-3 max-w-[860px] text-sm text-slate-500 no-print">Made from {VOUCHER_LABEL[v.meta.source.type].toLowerCase()} <Link className="text-brand-700 underline" to={`/${voucherPath(v.meta.source.type)}/${v.meta.source.id}`}>{v.meta.source.number}</Link></p>}
      {v.status === 'cancelled' && <div className="mb-4 no-print rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">This entry is cancelled{v.meta?.cancel_reason ? `: ${v.meta.cancel_reason}` : ''}. It does not affect your books.</div>}

      {isInvoice && (
        <div className="mx-auto mb-3 flex max-w-[860px] flex-wrap items-center gap-2 text-sm text-slate-600 no-print">
          <span>Text size</span>
          <div className="inline-grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1">
            {[[0.8, 'Smallest'], [0.9, 'Small'], [1, 'Normal'], [1.1, 'Large']].map(([x, label]) => (
              <button key={label} type="button" onClick={() => pickScale(x as number)} className={`rounded-lg px-2.5 py-1 text-xs font-medium ${scale === x ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>{label}</button>
            ))}
          </div>
          <span className="text-xs text-slate-400">Bill going to 2 pages? Pick a smaller size, then Print.</span>
        </div>
      )}
      {v.type === 'sales' && (
        <div className="mx-auto mb-3 flex max-w-[860px] flex-wrap items-center gap-2 text-sm text-slate-600 no-print">
          <span>Print copy</span>
          <div className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
            {COPY_LABELS.map(([k, label]) => (
              <button key={k} type="button" onClick={() => setCopyOf(k)} className={`rounded-lg px-2.5 py-1 text-xs font-medium ${copyOf === k ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>{label.split(' ')[0]} ({label.split(' ').pop()})</button>
            ))}
          </div>
          <span className="text-xs text-slate-400">Prints as "{COPY_LABELS.find((c) => c[0] === copyOf)?.[1]}"</span>
        </div>
      )}
      <div style={{ zoom: scale }}>
        {v.type === 'stock_journal' ? <StockJournalDocument v={v} company={company} /> : isInvoice ? <InvoiceDocument v={v} company={company} copy={copyOf} /> : <VoucherDocument v={v} company={company} />}
      </div>

      {['sales', 'credit_note', 'debit_note', 'delivery_challan'].includes(v.type) && v.status !== 'cancelled' && <EwayApiPanel v={v} />}
      {['sales', 'credit_note', 'debit_note', 'sales_debit_note'].includes(v.type) && v.status !== 'cancelled' && <EInvoicePanel v={v} />}
      {isInvoice && !isDoc && (
        <details className="mx-auto mt-4 max-w-[860px] no-print">
          <summary className="cursor-pointer text-sm text-slate-500">See accounting entries</summary>
          <Card className="mt-2 p-4 text-sm">
            {v.entries.map((e: any) => <div key={e.id} className="flex justify-between py-0.5"><span>{e.ledger.name}</span><span className="num">{Number(e.debit) ? `${money(e.debit)} Dr` : `${money(e.credit)} Cr`}</span></div>)}
          </Card>
        </details>
      )}
    </div>
  )
}

const MONEY_TYPES: Record<string, { title: string; from: string; to: string; fromTypes: string; toTypes: string }> = {
  receipt: { title: 'Receipt (money received)', from: 'Received from', to: 'Received into', fromTypes: 'party,general', toTypes: 'cash,bank' },
  payment: { title: 'Payment (money paid / expense)', from: 'Paid from', to: 'Paid to (supplier or expense)', fromTypes: 'cash,bank', toTypes: 'party,general' },
  contra: { title: 'Contra (bank / cash transfer)', from: 'From', to: 'To', fromTypes: 'cash,bank', toTypes: 'cash,bank' },
}

/** Receipt, payment and contra in plain words: money moves from one account to another. */
export function MoneyForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  // ?dup=<id>: a copy of a saved entry (Duplicate), with today's date
  const dupId = !id ? params.get('dup') : null
  const existing = useQuery({ queryKey: ['voucher', id ?? dupId], queryFn: () => api(`/vouchers/${id ?? dupId}`), enabled: !!(id ?? dupId) })
  const [type, setType] = useState(params.get('type') ?? 'receipt')
  const cfg = MONEY_TYPES[type] ?? MONEY_TYPES.receipt
  const { data: all = [] } = useLedgers()
  const [from, setFrom] = useState<number | null>(null)
  const [to, setTo] = useState<number | null>(null)
  const [adding, setAdding] = useState<{ side: 'from' | 'to'; name: string } | null>(null)
  const [amount, setAmount] = useState('')
  const [vDate, setVDate] = useState(today())
  const [refNo, setRefNo] = useState('')
  const [narration, setNarration] = useState('')
  const [tdsOn, setTdsOn] = useState(false)
  const [tdsSection, setTdsSection] = useState('194C')
  const [tdsAmt, setTdsAmt] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  // many parties in one entry (e.g. several GPay receipts that came into the bank together)
  const [multi, setMulti] = useState(false)
  const [rows, setRows] = useState<{ ledger_id: number | null; amount: string; note: string }[]>([{ ledger_id: null, amount: '', note: '' }, { ledger_id: null, amount: '', note: '' }])
  const [addingRow, setAddingRow] = useState<{ row: number; name: string } | null>(null)
  const multiTotal = rows.reduce((s, r) => s + Number(r.amount || 0), 0)
  const canMulti = type === 'receipt' || type === 'payment'
  const isMulti = multi && canMulti
  const partyId = type === 'payment' ? to : type === 'receipt' ? from : null
  const partyLedger = all.find((l) => l.id === partyId) as any
  useEffect(() => { if (!id && type === 'payment' && partyLedger?.tds_section) { setTdsOn(true); setTdsSection(partyLedger.tds_section) } }, [partyId])
  useEffect(() => { if (tdsOn && Number(amount)) setTdsAmt(String(Math.round((Number(amount) * tdsRate(tdsSection)) / 100))) }, [tdsOn, tdsSection, amount])

  useEffect(() => {
    const v = existing.data
    if (!v) return
    setType(v.type); if (!dupId) { setVDate(v.date); setRefNo(v.reference_no ?? '') } setNarration(v.narration ?? ''); setAmount(String(Number(v.total)))
    const tdsE = v.entries.find((e: any) => e.ledger?.name === 'TDS Payable' || e.ledger?.name === 'TDS Receivable')
    const rest = v.entries.filter((e: any) => e !== tdsE)
    if (!tdsE && rest.length > 2 && (v.type === 'receipt' || v.type === 'payment')) {
      const bankSide = v.type === 'receipt' ? rest.filter((e: any) => Number(e.debit) > 0) : rest.filter((e: any) => Number(e.credit) > 0)
      const others = rest.filter((e: any) => !bankSide.includes(e))
      if (bankSide.length === 1) {
        setMulti(true)
        v.type === 'receipt' ? setTo(bankSide[0].ledger_id) : setFrom(bankSide[0].ledger_id)
        setRows(others.map((e: any) => ({ ledger_id: e.ledger_id, amount: String(Number(e.debit) || Number(e.credit)), note: e.narration ?? '' })))
        return
      }
    }
    const dr = rest.find((e: any) => Number(e.debit) > 0), cr = rest.find((e: any) => Number(e.credit) > 0)
    setTo(dr?.ledger_id); setFrom(cr?.ledger_id)
    if (tdsE) { setTdsOn(true); setTdsAmt(String(Number(tdsE.debit) || Number(tdsE.credit))); setAmount(String(Math.max(Number(dr?.debit), Number(cr?.credit)))) }
  }, [existing.data])

  const opts = (types: string) => all.filter((l) => types.split(',').includes(l.type) && l.type !== 'tax').map((l) => ({ id: l.id, label: l.name, sub: l.group?.name }))

  const save = async () => {
    setBusy(true); setError(null)
    const tds = tdsOn && type !== 'contra' ? Number(tdsAmt || 0) : 0
    const filled = rows.filter((r) => r.ledger_id && Number(r.amount))
    const bank = type === 'receipt' ? to : from
    const body = isMulti
      ? { type, date: vDate, reference_no: refNo || null, narration: narration || null, entries: type === 'receipt'
          ? [{ ledger_id: bank, debit: multiTotal, credit: 0 }, ...filled.map((r) => ({ ledger_id: r.ledger_id, debit: 0, credit: Number(r.amount), narration: r.note || null }))]
          : [...filled.map((r) => ({ ledger_id: r.ledger_id, debit: Number(r.amount), credit: 0, narration: r.note || null })), { ledger_id: bank, debit: 0, credit: multiTotal }] }
      : { type, date: vDate, from_ledger_id: from, to_ledger_id: to, amount: Number(amount), reference_no: refNo || null, narration: narration || null, tds_amount: tds || null, tds_section: tds ? tdsSection : null }
    if (isMulti && (!bank || filled.length === 0)) { setBusy(false); setError(new ApiError(422, `Choose the ${type === 'receipt' ? 'bank / cash it came into' : 'bank / cash it was paid from'} and at least one party with an amount.`)); return }
    try {
      const v = id ? await put(`/vouchers/${id}`, body) : await post('/vouchers', body)
      qc.invalidateQueries()
      navigate(`/money/${v.id}`)
    } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }

  useSaveKeys(() => { save() })
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title={id ? `Edit ${cfg.title.toLowerCase()}` : cfg.title} subtitle={dupId && existing.data ? `Copy of ${existing.data.number}: check the amount and date, then save` : undefined} back="/money" />
      {!id && (
        <div className="mb-4 grid grid-cols-4 gap-1 rounded-2xl bg-slate-100 p-1 text-sm">
          {Object.entries(MONEY_TYPES).map(([k, c]) => (
            <button key={k} onClick={() => { setType(k); setFrom(null); setTo(null) }} className={`rounded-xl py-2 font-medium ${type === k ? 'bg-white shadow-sm' : 'text-slate-500'}`}>{c.title.split(' (')[0]}</button>
          ))}
          <Link to="/journal/new" className="rounded-xl py-2 text-center font-medium text-slate-500 hover:text-slate-800">Journal</Link>
        </div>
      )}
      <ErrorBox error={error} />
      <Card className="space-y-4 p-5">
        {canMulti && (
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-sm">
            <button type="button" onClick={() => setMulti(false)} className={`rounded-lg py-1.5 font-medium ${!multi ? 'bg-white shadow-sm' : 'text-slate-500'}`}>One party</button>
            <button type="button" onClick={() => setMulti(true)} className={`rounded-lg py-1.5 font-medium ${multi ? 'bg-white shadow-sm' : 'text-slate-500'}`}>Many parties in one entry</button>
          </div>
        )}
        {!isMulti && <>
        <Field label="Amount ₹" error={error?.field('amount')}><Input className="!h-14 text-2xl font-semibold" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
        <Field label={cfg.from} error={error?.field('from_ledger_id')}><Picker value={from} onChange={setFrom} options={opts(cfg.fromTypes)} placeholder="Search or add new"
          onCreate={(t) => setAdding({ side: 'from', name: t })} createLabel="Add new" /></Field>
        <Field label={cfg.to} error={error?.field('to_ledger_id') ?? error?.field('entries')}><Picker value={to} onChange={setTo} options={opts(cfg.toTypes)} placeholder="Search or add new"
          onCreate={(t) => setAdding({ side: 'to', name: t })} createLabel="Add new" /></Field>
        </>}
        {isMulti && <>
          {type === 'receipt'
            ? <Field label={cfg.to} error={error?.field('entries')}><Picker value={to} onChange={setTo} options={opts(cfg.toTypes)} placeholder="Bank or cash" onCreate={(t) => setAdding({ side: 'to', name: t })} createLabel="Add new" /></Field>
            : <Field label={cfg.from} error={error?.field('entries')}><Picker value={from} onChange={setFrom} options={opts(cfg.fromTypes)} placeholder="Bank or cash" onCreate={(t) => setAdding({ side: 'from', name: t })} createLabel="Add new" /></Field>}
          <div>
            <p className="mb-1.5 text-sm font-medium text-slate-700">{type === 'receipt' ? 'Received from' : 'Paid to'}</p>
            <div className="space-y-2">
              {rows.map((r, i) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_110px_32px] gap-2 rounded-xl border border-slate-200 p-2">
                  <Picker value={r.ledger_id} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, ledger_id: v } : x)))} options={opts(type === 'receipt' ? cfg.fromTypes : cfg.toTypes)} placeholder="Party or account"
                    onCreate={(t) => setAddingRow({ row: i, name: t })} createLabel="Add new" />
                  <Input className="text-right" inputMode="decimal" placeholder="₹" value={r.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                  <button type="button" onClick={() => setRows(rows.length > 1 ? rows.filter((_, j) => j !== i) : rows)} className="flex items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove"><Trash2 className="size-4" /></button>
                  <Input className="col-span-3 !h-9 text-sm" placeholder="Note for this line (e.g. GPay ref / name in bank)" value={r.note} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
                </div>
              ))}
            </div>
            <div className="mt-2 flex items-center justify-between">
              <button type="button" onClick={() => setRows([...rows, { ledger_id: null, amount: '', note: '' }])} className="flex items-center gap-1 text-sm font-medium text-brand-700"><Plus className="size-4" /> Add line</button>
              <p className="text-sm">Total <b className="num text-slate-900">{rupees(multiTotal)}</b></p>
            </div>
          </div>
        </>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><Input type="date" value={vDate} onChange={(e) => setVDate(e.target.value)} /></Field>
          <Field label="Cheque / UTR no."><Input value={refNo} onChange={(e) => setRefNo(e.target.value)} /></Field>
        </div>
        <Field label="Note"><Input value={narration} onChange={(e) => setNarration(e.target.value)} /></Field>
        {type !== 'contra' && !isMulti && (
          <div className="rounded-xl border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={tdsOn} onChange={(e) => setTdsOn(e.target.checked)} className="size-4 accent-brand-700" /> {type === 'payment' ? 'Deduct TDS' : 'Customer deducted TDS'}</label>
            {tdsOn && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Field label="Section"><Select value={tdsSection} onChange={(e) => setTdsSection(e.target.value)}>{TDS_SECTIONS.map((s) => <option key={s.code} value={s.code}>{s.label}{s.rate ? ` (${s.rate}%)` : ''}</option>)}</Select></Field>
                <Field label="TDS ₹" error={error?.field('tds_amount')}><Input value={tdsAmt} onChange={(e) => setTdsAmt(e.target.value)} inputMode="decimal" /></Field>
                <p className="col-span-2 text-xs text-slate-500">{type === 'payment' ? `You pay ₹${money(Number(amount || 0) - Number(tdsAmt || 0))} now. ₹${money(Number(tdsAmt || 0))} goes to "TDS Payable" to deposit with the government.` : `You get ₹${money(Number(amount || 0) - Number(tdsAmt || 0))} in bank. ₹${money(Number(tdsAmt || 0))} goes to "TDS Receivable" (claim it in your income tax return).`}</p>
              </div>
            )}
          </div>
        )}
      </Card>
      <Button size="lg" className="mt-4 w-full" loading={busy} onClick={save}>Save</Button>
      <QuickLedger open={adding !== null} name={adding?.name ?? ''} onClose={() => setAdding(null)}
        kinds={kindsFor(adding?.side === 'from' ? cfg.fromTypes : cfg.toTypes, type, adding?.side)}
        onCreated={(l) => { adding?.side === 'from' ? setFrom(l.id) : setTo(l.id); setAdding(null) }} />
      <QuickLedger open={addingRow !== null} name={addingRow?.name ?? ''} onClose={() => setAddingRow(null)}
        kinds={kindsFor(type === 'receipt' ? cfg.fromTypes : cfg.toTypes, type, type === 'receipt' ? 'from' : 'to')}
        onCreated={(l) => { if (addingRow) setRows(rows.map((x, j) => (j === addingRow.row ? { ...x, ledger_id: l.id } : x))); setAddingRow(null) }} />
    </div>
  )
}

/** Which kinds of new account make sense on each side of a money entry. */
function kindsFor(types: string, type: string, side?: 'from' | 'to'): QuickKind[] {
  if (!types.includes('party')) return ['bank']
  if (type === 'receipt' && side === 'from') return ['customer', 'income', 'supplier']
  return ['expense', 'supplier', 'customer']
}

/** Journal: free debit/credit lines for adjustments. */
export function JournalForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: all = [] } = useLedgers()
  const dupId = !id ? params.get('dup') : null
  const existing = useQuery({ queryKey: ['voucher', id ?? dupId], queryFn: () => api(`/vouchers/${id ?? dupId}`), enabled: !!(id ?? dupId) })
  const [rows, setRows] = useState([{ ledger_id: null as number | null, side: 'debit', amount: '' }, { ledger_id: null as number | null, side: 'credit', amount: '' }])
  const [vDate, setVDate] = useState(today())
  const [narration, setNarration] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const [adding, setAdding] = useState<{ row: number; name: string } | null>(null)

  useEffect(() => {
    const v = existing.data
    if (!v) return
    if (!dupId) setVDate(v.date)
    setNarration(v.narration ?? '')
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

  useSaveKeys(() => { save() })
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={id ? 'Edit journal' : 'Journal entry'} subtitle={dupId && existing.data ? `Copy of ${existing.data.number}. Total debit must equal total credit.` : 'For adjustments. Total debit must equal total credit.'} back="/money" />
      <ErrorBox error={error} />
      <Card className="space-y-3 p-5">
        <Field label="Date"><Input type="date" value={vDate} onChange={(e) => setVDate(e.target.value)} /></Field>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[90px_1fr_110px_36px] items-center gap-2">
            <Select value={r.side} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, side: e.target.value } : x)))}><option value="debit">Dr</option><option value="credit">Cr</option></Select>
            <Picker value={r.ledger_id} onChange={(id) => setRows(rows.map((x, j) => (j === i ? { ...x, ledger_id: id } : x)))} options={opts}
              onCreate={(t) => setAdding({ row: i, name: t })} createLabel="Add new account" />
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
      <QuickLedger open={adding !== null} name={adding?.name ?? ''} kinds={['expense', 'customer', 'supplier', 'income', 'bank']} onClose={() => setAdding(null)}
        onCreated={(l) => { if (adding) setRows(rows.map((x, j) => (j === adding.row ? { ...x, ledger_id: l.id } : x))); setAdding(null) }} />
    </div>
  )
}

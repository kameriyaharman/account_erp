import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { itemGroupTree, useItemGroups, useLedgers, withSubGroups, type Ledger } from '../lib/hooks'
import { EditAccount } from './Accounts'
import { useAuth } from '../lib/auth'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, Calendar, Pencil, Download, FileJson, FileSpreadsheet, Landmark, Package, MessageCircle, Scale, Share2, TrendingDown, TrendingUp, Users, Wallet } from 'lucide-react'
import { ApiError, api, post } from '../lib/api'
import { date, drcr, fyStart, money, today, VOUCHER_LABEL, voucherPath } from '../lib/format'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui'
import { LineToolbar, RowTick, useRemovedLines, useRowNav } from '../components/LineTools'

const REPORTS = [
  { to: '/reports/profit-loss', label: 'Profit & loss', text: 'Did I make money this year?', icon: TrendingUp },
  { to: '/reports/balance-sheet', label: 'Balance sheet', text: 'What I own and what I owe', icon: Scale },
  { to: '/reports/trial-balance', label: 'Trial balance', text: 'All account balances', icon: BookOpen },
  { to: '/reports/day-book', label: 'Day book', text: 'Every entry, day by day', icon: Calendar },
  { to: '/reports/cash-book', label: 'Cash book', text: 'Cash in and out with running balance', icon: Wallet },
  { to: '/reports/bank-book', label: 'Bank book', text: 'Each bank account statement', icon: Landmark },
  { to: '/reports/outstanding?kind=receivable', label: 'Sundry debtors', text: 'Who owes me: customer dues with overdue days', icon: Users },
  { to: '/reports/outstanding?kind=payable', label: 'Sundry creditors', text: 'Whom I owe: supplier dues', icon: Users },
  { to: '/reports/depreciation', label: 'Depreciation', text: 'Fixed assets: work out and post depreciation', icon: TrendingDown },
  { to: '/reports/stock', label: 'Stock summary', text: 'Quantity and value of each item', icon: Package },
  { to: '/gst', label: 'GST summary', text: 'Tax collected, paid and payable', icon: Landmark },
  { to: '/gst/gstr1', label: 'GSTR-1', text: 'Monthly sales return: JSON, Excel, email to CA', icon: FileJson },
  { to: '/reports/register/sales', label: 'Sales register', text: 'Invoice-wise with tax breakup', icon: FileSpreadsheet },
  { to: '/reports/register/purchase', label: 'Purchase register', text: 'Bill-wise with tax breakup', icon: FileSpreadsheet },
  { to: '/reports/register/sales?rcm=1', label: 'RCM sales register', text: 'Bills where the customer pays GST (transporter / GTA)', icon: FileSpreadsheet },
  { to: '/reports/register/credit_note', label: 'Credit note register', text: 'Sales returns', icon: FileSpreadsheet },
  { to: '/reports/register/debit_note', label: 'Debit note register', text: 'Purchase returns', icon: FileSpreadsheet },
  { to: '/reports/register/sales_debit_note', label: 'Debit notes to customers', text: 'Extra amount billed to customers', icon: FileSpreadsheet },
  { to: '/reports/register/journal', label: 'Journal register', text: 'All journal entries with Dr / Cr', icon: BookOpen },
  { to: '/reports/register/payment', label: 'Payment register', text: 'All payments made', icon: FileSpreadsheet },
  { to: '/reports/register/receipt', label: 'Receipt register', text: 'All money received', icon: FileSpreadsheet },
  { to: '/reports/register/contra', label: 'Contra register', text: 'Cash deposits, withdrawals, bank transfers', icon: FileSpreadsheet },
  { to: '/reports/register/stock_journal', label: 'Stock journal register', text: 'Stock moved between items', icon: Package },
]

export function ReportsHome() {
  return (
    <div>
      <PageHeader title="Reports" subtitle="Tap any report. All reports open for this financial year; change dates inside." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {REPORTS.map((r) => (
          <Link key={r.to} to={r.to}><Card className="flex h-full gap-3 p-4 transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-lift"><span className="icon-tile size-10"><r.icon className="size-5" /></span><div><p className="font-medium">{r.label}</p><p className="text-sm text-slate-500">{r.text}</p></div></Card></Link>
        ))}
      </div>
    </div>
  )
}

/** Date filter + export bar used by every report. */
function usePeriod(single = false) {
  const [from, setFrom] = useState(fyStart())
  const [to, setTo] = useState(today())
  // F2 or Alt+F2 (like Tally): ask for the period, starting and ending date
  const [ask, setAsk] = useState(false)
  const [d1, setD1] = useState(fyStart())
  const [d2, setD2] = useState(today())
  const openAsk = () => { setD1(from); setD2(to); setAsk(true) }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F2') { e.preventDefault(); setD1(from); setD2(to); setAsk(true) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [from, to])
  const bad = !single && !!d1 && !!d2 && d1 > d2
  const apply = () => { if (!d2 || (!single && !d1) || bad) return; if (!single) setFrom(d1); setTo(d2); setAsk(false) }
  const bar = (
    <div className="mb-4 flex flex-wrap items-end gap-2 no-print">
      {!single && <label className="text-xs text-slate-500">From<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="!h-9 !w-40" /></label>}
      <label className="text-xs text-slate-500">{single ? 'As on' : 'To'}<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="!h-9 !w-40" /></label>
      <button type="button" onClick={openAsk} className="flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50" title="Change period (F2)"><Calendar className="size-3.5" /> {single ? 'Date' : 'Period'} <kbd className="rounded bg-slate-100 px-1 font-mono text-[10px]">F2</kbd></button>
      {!single && (from !== fyStart() || to !== today()) && <button type="button" onClick={() => { setFrom(fyStart()); setTo(today()) }} className="h-9 px-2 text-xs font-medium text-brand-700 hover:underline">Full year</button>}
      <Modal open={ask} onClose={() => setAsk(false)} title={single ? 'Show as on date' : 'Change period'}>
        <form onSubmit={(e) => { e.preventDefault(); apply() }} className="space-y-4">
          <div className={single ? '' : 'grid gap-3 sm:grid-cols-2'}>
            {!single && <Field label="Starting date"><Input type="date" value={d1} onChange={(e) => { setD1(e.target.value); if (e.target.value > d2) setD2(e.target.value) }} autoFocus /></Field>}
            <Field label={single ? 'As on date' : 'Ending date'} error={bad ? 'Ending date is before the starting date.' : undefined}><Input type="date" value={d2} onChange={(e) => setD2(e.target.value)} autoFocus={single} /></Field>
          </div>
          {!single && <div className="flex flex-wrap gap-2 text-xs">
            <button type="button" onClick={() => { setD1(today()); setD2(today()) }} className="rounded-lg px-2.5 py-1 font-medium text-brand-700 ring-1 ring-slate-200 hover:bg-slate-50">Today only</button>
            <button type="button" onClick={() => { const t = today(); setD1(t.slice(0, 8) + '01'); setD2(t) }} className="rounded-lg px-2.5 py-1 font-medium text-brand-700 ring-1 ring-slate-200 hover:bg-slate-50">This month</button>
            <button type="button" onClick={() => { setD1(fyStart()); setD2(today()) }} className="rounded-lg px-2.5 py-1 font-medium text-brand-700 ring-1 ring-slate-200 hover:bg-slate-50">Full year</button>
          </div>}
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setAsk(false)}>Cancel</Button><Button type="submit" disabled={bad}>Show</Button></div>
        </form>
      </Modal>
    </div>
  )
  return { from, to, bar }
}

export function exportCsv(name: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  a.download = `${name}.csv`
  a.click()
}

/** Print and Excel buttons of a report. Alt+P prints, Alt+E exports (like Tally). */
function Actions({ onCsv }: { onCsv?: () => void }) {
  const csvRef = useRef(onCsv)
  csvRef.current = onCsv
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || document.querySelector('[role="dialog"]')) return
      const k = e.key.toLowerCase()
      if (k === 'p') { e.preventDefault(); window.print() }
      else if (k === 'e' && csvRef.current) { e.preventDefault(); csvRef.current() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return <>{onCsv && <Button variant="secondary" onClick={onCsv} title="Alt+E"><Download className="size-4" /> Excel (CSV)</Button>}<Button variant="secondary" onClick={() => window.print()} title="Alt+P">Print / PDF</Button></>
}

type SChild = { label: string; amount: number; ledger_id?: number; group_id?: number; ledgers?: { label: string; amount: number; ledger_id: number }[] }
type SRow = { label: string; group_id?: number; amount: number | null; kind: 'group' | 'line' | 'subtotal'; children: SChild[] }
type Layout = { title: string; from: string; to: string; company: { name: string; address?: string; city?: string; pincode?: string; phone?: string; gstin?: string }
  left: SRow[]; right: SRow[]; total: number; left_title: string; right_title: string }

/** Tally style amount: negatives inside a group print as (-)1,234.00 */
const amt = (v: number | null | undefined) => (v === null || v === undefined ? '' : v < 0 ? `(-)${money(-v)}` : money(v))
type Mode = 'detailed' | 'annexure' | 'condensed'

/**
 * Horizontal statement exactly like Tally: debit side on the left (purchases, expenses, liabilities),
 * credit side on the right (sales, income, assets). Group totals in the outer column, details in the inner column.
 */
function TallyStatement({ data, mode }: { data: Layout; mode: Mode }) {
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const annex: { no: number; title: string; rows: SChild[] }[] = []
  const annexNo = (title: string, rows: SChild[]) => { annex.push({ no: annex.length + 1, title, rows }); return annex.length }
  // split each side at the trading sub-total so both halves line up (P&L); balance sheet has one part
  const parts = (rows: SRow[]) => { const i = rows.findIndex((r) => r.kind === 'subtotal'); return i < 0 ? [rows] : [rows.slice(0, i + 1), rows.slice(i + 1)] }
  const L = parts(data.left), R = parts(data.right)
  const prepared = (rows: SRow[]) => rows.map((r) => ({ ...r, annex: mode === 'annexure' && r.children.length ? annexNo(r.label, r.children) : null }))
  const sections = L.map((l, i) => [prepared(l), prepared(R[i] ?? [])] as const)
  const c = data.company

  const Side = ({ rows }: { rows: ReturnType<typeof prepared> }) => (
    <div className="flex flex-col">
      <div className="flex-1">
        {rows.filter((r) => r.kind !== 'subtotal').map((r, i) => (
          <div key={i} className="t-row px-3 py-1.5 md:px-4 print:px-2 print:py-0.5">
            <div className={`t-cells grid grid-cols-[minmax(0,1fr)_78px_92px] md:grid-cols-[minmax(0,1fr)_92px_104px] gap-2 text-[13.5px] print:text-[11px] ${r.kind === 'line' ? 'font-bold text-slate-900' : 'font-semibold text-slate-900'}`}>
              <span>{r.group_id ? <Link to={`/reports/group/${r.group_id}`} title="Open the full list" className="hover:text-brand-700 hover:underline">{r.label}</Link> : r.label}{r.annex && <span className="ml-1.5 text-xs font-normal text-brand-700">(Annexure {r.annex})</span>}</span><span />
              <span className="text-right num">{amt(r.amount)}</span>
            </div>
            {mode === 'detailed' && r.children.map((ch, k) => {
              const key = `${r.label}/${ch.label}`
              return (
                <div key={k}>
                  <div className="t-cells grid grid-cols-[minmax(0,1fr)_78px_92px] md:grid-cols-[minmax(0,1fr)_92px_104px] gap-2 text-[13px] text-slate-900 print:text-[10.5px]">
                    <span className="truncate pl-3 italic print:whitespace-normal">
                      {ch.ledger_id ? <Link to={`/reports/ledger/${ch.ledger_id}`} className="hover:text-brand-700 hover:underline">{ch.label}</Link>
                        : ch.ledgers ? <><button type="button" aria-label={open[key] ? 'Hide accounts' : 'Show accounts'} onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))} className="no-print -ml-1 px-1 text-slate-500 hover:text-brand-700">{open[key] ? '▾' : '▸'}</button>{ch.group_id ? <Link to={`/reports/group/${ch.group_id}`} title="Open the full list" className="hover:text-brand-700 hover:underline">{ch.label}</Link> : ch.label}</>
                        : ch.label}
                    </span>
                    <span className="text-right num italic">{amt(ch.amount)}</span><span />
                  </div>
                  {open[key] && ch.ledgers?.map((l, j) => (
                    <div key={j} className="grid grid-cols-[minmax(0,1fr)_78px_92px] md:grid-cols-[minmax(0,1fr)_92px_104px] gap-2 text-[12.5px] text-slate-800">
                      <Link to={`/reports/ledger/${l.ledger_id}`} className="truncate pl-8 print:whitespace-normal hover:text-brand-700 hover:underline">{l.label}</Link><span className="text-right num">{amt(l.amount)}</span><span />
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )

  const sub = (rows: SRow[]) => rows.find((r) => r.kind === 'subtotal')?.amount
  return (
    <div className="tally-ruled print-area print-black overflow-hidden rounded-2xl bg-white text-slate-900 shadow-card ring-1 ring-slate-200/70 print:rounded-none print:shadow-none print:ring-0">
      <div className="border-b border-slate-200 px-4 py-4 text-center print:py-2">
        <p className="font-display text-lg font-extrabold text-slate-900">{c.name}</p>
        {(c.address || c.city) && <p className="text-xs text-slate-700">{[c.address, c.city, c.pincode].filter(Boolean).join(', ')}</p>}
        {c.phone && <p className="text-xs text-slate-700">Contact: {c.phone}</p>}
        <p className="mt-1 font-semibold text-slate-900">{data.title}</p>
        <p className="text-xs text-slate-700">{date(data.from)} to {date(data.to)}</p>
      </div>
      {sections.map(([l, r], i) => (
        <div key={i} className="grid border-b border-slate-200 last:border-b-0 md:grid-cols-2 md:divide-x md:divide-slate-200 print:grid-cols-2 print:divide-x">
          {[[l, data.left_title], [r, data.right_title]].map(([rows, title], k) => (
            <div key={k} className="flex flex-col">
              {i === 0 && <div className="grid grid-cols-[minmax(0,1fr)_230px] gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-700 md:px-4 print:px-2"><span>{title as string}</span><span className="text-right">{date(data.from) === date(data.to) ? `as at ${date(data.to)}` : data.title === 'Balance Sheet' ? `as at ${date(data.to)}` : `${date(data.from)} to ${date(data.to)}`}</span></div>}
              <div className="flex-1"><Side rows={rows as ReturnType<typeof prepared>} /></div>
              {sub(rows as SRow[]) != null && <div className="mx-3 mb-2 grid grid-cols-[minmax(0,1fr)_auto] border-t border-slate-300 pt-1 text-[13.5px] font-semibold md:mx-4"><span /><span className="text-right num">{amt(sub(rows as SRow[]))}</span></div>}
              {i === sections.length - 1 && <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-t-2 border-slate-800 bg-slate-50 px-3 py-2.5 font-bold text-slate-900 md:px-4 print:px-2"><span>Total</span><span className="text-right num">{amt(data.total)}</span></div>}
            </div>
          ))}
        </div>
      ))}
      {annex.length > 0 && (
        <div className="grid gap-4 border-t border-slate-200 p-4 md:grid-cols-2 print:grid-cols-2">
          {annex.map((a) => (
            <div key={a.no} className="break-inside-avoid rounded-xl ring-1 ring-slate-200 print:rounded-none">
              <p className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold">Annexure {a.no}: {a.title}</p>
              <div className="p-3">
                {a.rows.map((ch, k) => (
                  <div key={k}>
                    <div className="flex justify-between gap-3 py-0.5 text-[13px] font-medium">{ch.ledger_id ? <Link to={`/reports/ledger/${ch.ledger_id}`} className="hover:text-brand-700">{ch.label}</Link> : <span>{ch.label}</span>}<span className="num">{amt(ch.amount)}</span></div>
                    {ch.ledgers?.map((l, j) => <div key={j} className="flex justify-between gap-3 pl-4 text-[12.5px] text-slate-800"><Link to={`/reports/ledger/${l.ledger_id}`} className="hover:text-brand-700">{l.label}</Link><span className="num">{amt(l.amount)}</span></div>)}
                  </div>
                ))}
                <div className="mt-1 flex justify-between border-t border-slate-200 pt-1 text-sm font-semibold"><span>Total</span><span className="num">{amt(a.rows.reduce((t, r) => t + r.amount, 0))}</span></div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ModeToggle({ mode, setMode }: { mode: Mode; setMode: (m: Mode) => void }) {
  return (
    <div className="no-print mb-4 flex w-fit flex-wrap gap-1 rounded-2xl bg-slate-100 p-1 text-sm">
      {([['detailed', 'Detailed'], ['condensed', 'Groups only'], ['annexure', 'With annexure']] as const).map(([k, l]) => (
        <button key={k} type="button" onClick={() => setMode(k)} className={`rounded-xl px-3 py-1.5 font-semibold transition ${mode === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>{l}</button>
      ))}
    </div>
  )
}
const useMode = () => {
  const [mode, set] = useState<Mode>(() => (localStorage.getItem('stmt-mode') as Mode) || 'detailed')
  return { mode, setMode: (m: Mode) => { localStorage.setItem('stmt-mode', m); set(m) } }
}

export function ProfitLoss() {
  const { from, to, bar } = usePeriod()
  const { data } = useQuery({ queryKey: ['pl', from, to], queryFn: () => api('/reports/profit-loss', { query: { from, to } }) })
  const m = useMode()
  const np = data?.layout?.net_profit ?? 0, gp = data?.layout?.gross_profit ?? 0
  return (
    <div>
      <PageHeader title="Profit & loss" back="/reports" actions={<Actions />} />
      {bar}
      {!data ? <Spinner /> : (
        <>
          <Card className={`no-print mb-4 p-5 ${np >= 0 ? 'bg-emerald-50' : 'bg-red-50'}`}>
            <p className="text-sm text-slate-600">{np >= 0 ? 'Net profit' : 'Net loss'} from {date(from)} to {date(to)}</p>
            <p className={`text-2xl font-bold num ${np >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>₹{money(Math.abs(np))}</p>
            <p className="text-sm text-slate-600">Gross {gp >= 0 ? 'profit' : 'loss'} ₹{money(Math.abs(gp))}</p>
          </Card>
          <ModeToggle {...m} />
          <TallyStatement data={data.layout} mode={m.mode} />
        </>
      )}
    </div>
  )
}

export function BalanceSheet() {
  // F2 / Alt+F2 like Tally: a period; the balances are as at the ending date, its profit is the current period
  const { from, to, bar } = usePeriod()
  const { data } = useQuery({ queryKey: ['bs', from, to], queryFn: () => api('/reports/balance-sheet', { query: { from, to } }) })
  const m = useMode()
  return (
    <div>
      <PageHeader title="Balance sheet" subtitle={`As at ${date(to)} · period ${date(from)} to ${date(to)}`} back="/reports" actions={<Actions />} />
      {bar}
      {!data ? <Spinner /> : (
        <>
          <ModeToggle {...m} />
          <p className="no-print -mt-2 mb-3 text-xs text-slate-500">Tip: tap a group name (like Sundry Debtors) to open its full list. Tap ▸ to see the accounts here.</p>
          <TallyStatement data={data.layout} mode={m.mode} />
        </>
      )}
    </div>
  )
}

/** Company name, address and report title on top of a printed report, like Tally. */
function PrintHead({ title, sub }: { title: string; sub: string }) {
  const { company } = useAuth()
  return (
    <div className="border-b border-slate-200 px-4 py-4 text-center print:py-2">
      <p className="font-display text-lg font-extrabold text-slate-900">{company?.name}</p>
      {(company?.address || company?.city) && <p className="text-xs text-slate-700">{[company?.address, company?.city, company?.pincode].filter(Boolean).join(', ')}</p>}
      {(company?.phone || company?.gstin) && <p className="text-xs text-slate-700">{[company?.phone && `Contact: ${company.phone}`, company?.gstin && `GSTIN: ${company.gstin}`].filter(Boolean).join(' · ')}</p>}
      <p className="mt-1 font-semibold text-slate-900">{title}</p>
      <p className="text-xs text-slate-700">{sub}</p>
    </div>
  )
}

/** Tally "Group Summary": everything under one group (e.g. Sundry Debtors) with Debit / Credit closing balances. */
export function GroupSummary() {
  const { id } = useParams()
  const { to, bar } = usePeriod(true)
  const { data } = useQuery({ queryKey: ['group', id, to], queryFn: () => api(`/reports/group/${id}`, { query: { to } }) })
  const csv = () => exportCsv(`${data.group.name}`, [['Particulars', 'Debit', 'Credit'], ...data.rows.map((r: any) => [r.name, r.balance > 0 ? r.balance : '', r.balance < 0 ? -r.balance : '']), ['Grand total', data.debit, data.credit]])
  const net = data ? data.debit - data.credit : 0
  return (
    <div>
      <PageHeader title={data?.group.name ?? 'Group'} subtitle={`As at ${date(to)}`} back={data?.group.parent_id ? `/reports/group/${data.group.parent_id}` : '/reports/balance-sheet'} actions={data && <Actions onCsv={csv} />} />
      {bar}
      {!data ? <Spinner /> : (
        <Card className="print-area print-black overflow-x-auto text-slate-900">
          <PrintHead title={`${data.group.name}: Group Summary`} sub={`As at ${date(to)}`} />
          <table className="w-full text-[13px] md:text-sm">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              <tr><th className="px-4 py-2.5 text-left">Particulars</th><th className="w-24 px-2 text-right md:w-36 md:px-3">Debit ₹</th><th className="w-24 px-3 text-right md:w-36 md:px-4">Credit ₹</th></tr>
            </thead>
            <tbody>
              {data.rows.length === 0 && <tr><td colSpan={3} className="px-4 py-8 text-center text-slate-500">No balances in this group on this date.</td></tr>}
              {data.rows.map((r: any) => (
                <tr key={`${r.kind}${r.id}`} className="border-t border-slate-100 hover:bg-slate-50/70">
                  <td className="px-3 py-2 md:px-4">
                    <Link to={r.kind === 'group' ? `/reports/group/${r.id}` : `/reports/ledger/${r.id}`} className={`hover:text-brand-700 hover:underline ${r.kind === 'group' ? 'font-semibold' : ''}`}>{r.name}</Link>
                  </td>
                  <td className="px-2 text-right num md:px-3">{r.balance > 0 ? money(r.balance) : ''}</td>
                  <td className="px-3 text-right num md:px-4">{r.balance < 0 ? money(-r.balance) : ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-slate-800 bg-slate-50 font-bold">
              <tr><td className="px-3 py-2.5 md:px-4">Grand total</td><td className="px-2 text-right num md:px-3">{money(data.debit)}</td><td className="px-3 text-right num md:px-4">{money(data.credit)}</td></tr>
              <tr className="text-[13px] font-semibold"><td className="px-4 pb-2.5">Net balance</td><td colSpan={2} className="px-4 pb-2.5 text-right num">{money(Math.abs(net))} {net >= 0 ? 'Dr' : 'Cr'}</td></tr>
            </tfoot>
          </table>
        </Card>
      )}
    </div>
  )
}

function Table({ head, children, foot }: { head: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[600px] text-sm [&_tbody_tr]:border-t [&_tbody_tr]:border-slate-100 [&_tbody_tr:hover]:bg-slate-50/70 [&_td]:py-2.5">
        <thead className="bg-slate-50/80 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 [&_th]:py-3">{head}</thead>
        <tbody>{children}</tbody>
        {foot && <tfoot className="border-t-2 border-slate-200 bg-slate-50/60 font-bold text-slate-900 [&_td]:py-3">{foot}</tfoot>}
      </table>
    </Card>
  )
}

export function TrialBalance() {
  const { to, bar } = usePeriod(true)
  const { data } = useQuery({ queryKey: ['tb', to], queryFn: () => api('/reports/trial-balance', { query: { to } }) })
  const csv = () => exportCsv('trial-balance', [['Account', 'Group', 'Debit', 'Credit'], ...data.rows.map((r: any) => [r.ledger, r.group, r.debit, r.credit])])
  return (
    <div>
      <PageHeader title="Trial balance" subtitle={`As on ${date(to)}`} back="/reports" actions={data && <Actions onCsv={csv} />} />
      {bar}
      {!data ? <Spinner /> : (
        <Table head={<tr><th className="px-4 py-2">Account</th><th>Group</th><th className="text-right">Debit ₹</th><th className="px-4 text-right">Credit ₹</th></tr>}
          foot={<tr><td className="px-4 py-2">Total</td><td /><td className="text-right num">{money(data.total_debit)}</td><td className="px-4 text-right num">{money(data.total_credit)}</td></tr>}>
          {data.opening_stock > 0 && <tr className="border-b border-slate-50"><td className="px-4 py-2">Opening stock</td><td>Stock-in-Hand</td><td className="text-right num">{money(data.opening_stock)}</td><td /></tr>}
          {data.rows.map((r: any) => (
            <tr key={r.ledger_id} className="border-b border-slate-50 hover:bg-slate-50">
              <td className="px-4 py-2"><Link to={`/reports/ledger/${r.ledger_id}`} className="hover:text-brand-700">{r.ledger}</Link></td><td className="text-slate-500">{r.group}</td>
              <td className="text-right num">{r.debit ? money(r.debit) : ''}</td><td className="px-4 text-right num">{r.credit ? money(r.credit) : ''}</td>
            </tr>
          ))}
        </Table>
      )}
      {data && Math.abs(data.difference) > 0.009 && <p className="mt-3 text-sm text-amber-700">Opening balances differ by ₹{money(data.difference)}. Check the opening balances of your accounts.</p>}
    </div>
  )
}

/** Short voucher type names as Tally shows them in a ledger. */
const VCH_TYPE: Record<string, string> = { sales: 'Sales', purchase: 'Purchase', receipt: 'Receipt', payment: 'Payment', contra: 'Contra', journal: 'Journal', credit_note: 'Credit Note', debit_note: 'Debit Note', sales_debit_note: 'Debit Note', stock_journal: 'Stock Journal' }

export function LedgerReport() {
  const { id } = useParams()
  const { from, to, bar } = usePeriod()
  const { data } = useQuery({ queryKey: ['ledger-report', id, from, to], queryFn: () => api(`/reports/ledger/${id}`, { query: { from, to } }) })
  const { company } = useAuth()
  const [editing, setEditing] = useState<Ledger | null>(null)
  const edit = async () => setEditing(await api<Ledger>(`/ledgers/${id}`))
  const inout = !!data && ['bank', 'cash'].includes(data.ledger.type)
  const [flt, setFlt] = useState({ q: '', type: '', side: '', min: '', max: '' })
  const filtering = Object.values(flt).some(Boolean)
  const types: string[] = data ? [...new Set<string>(data.rows.map((r: any) => r.type))] : []
  // Tally "Remove line": hidden from this view only; running balance and totals are worked out without those lines
  const lines = useRemovedLines(`ledger:${id}`)
  const [showRemoved, setShowRemoved] = useState(false)
  const [ask, setAsk] = useState<number[] | null>(null)
  const anyRemoved = !!data && data.rows.some((r: any) => lines.removed.has(r.voucher_id))
  let run = data ? Number(data.opening) : 0
  const all: any[] = !data ? [] : data.rows.map((r: any) => {
    const off = lines.removed.has(r.voucher_id)
    if (!off) run += Number(r.debit) - Number(r.credit)
    return off ? { ...r, removed: true } : anyRemoved ? { ...r, balance: Math.round(run * 100) / 100 } : r
  })
  const kept = all.filter((r) => !r.removed)
  const tDr = anyRemoved ? kept.reduce((t, r) => t + Number(r.debit), 0) : Number(data?.total_debit ?? 0)
  const tCr = anyRemoved ? kept.reduce((t, r) => t + Number(r.credit), 0) : Number(data?.total_credit ?? 0)
  const closing = anyRemoved ? Math.round(run * 100) / 100 : Number(data?.closing ?? 0)
  const removedCount = all.length - kept.length
  const rows: any[] = all.filter((r: any) => {
    const amt = Number(r.debit) || Number(r.credit)
    const q = flt.q.trim().toLowerCase()
    return (showRemoved || !r.removed)
      && (!q || [r.particulars, r.number, r.narration, r.reference].some((t) => String(t ?? '').toLowerCase().includes(q)))
      && (!flt.type || r.type === flt.type)
      && (!flt.side || (flt.side === 'dr' ? Number(r.debit) > 0 : Number(r.credit) > 0))
      && (!flt.min || amt >= Number(flt.min)) && (!flt.max || amt <= Number(flt.max))
  })
  const navigate = useNavigate()
  const doRemove = async (ids: number[]) => { await lines.remove(ids.length ? ids : [...nav.selected]); nav.setSelected(new Set()); setAsk(null) }
  const nav = useRowNav(rows.map((r) => r.voucher_id), {
    onOpen: (i) => rows[i] && navigate(`/${voucherPath(rows[i].type)}/${rows[i].voucher_id}`),
    onRemove: (ids) => setAsk(ids),
    onRestoreLast: () => { const last = lines.list[lines.list.length - 1]; if (last) lines.restore([last]) },
  })
  const live = rows.filter((r) => !r.removed)
  const fDr = live.reduce((t, r) => t + Number(r.debit), 0), fCr = live.reduce((t, r) => t + Number(r.credit), 0)
  const csv = () => exportCsv(`ledger-${data.ledger.name}`, [['Date', 'Type', 'Number', 'Particulars', 'Narration', 'Debit', 'Credit', 'Balance'], ...live.map((r: any) => [r.date, VOUCHER_LABEL[r.type], r.number, r.particulars, r.narration ?? '', r.debit, r.credit, r.balance])])
  return (
    <div>
      <div className="no-print"><PageHeader title={data?.ledger.name ?? 'Account statement'} subtitle={data ? `${date(from)} to ${date(to)}` : ''} back="/reports" actions={data && <>{data.ledger.type === 'party' ? <Link to={`/parties/${id}/edit`}><Button variant="secondary"><Pencil className="size-4" /> Edit</Button></Link> : data.ledger.type !== 'tax' && <Button variant="secondary" onClick={edit}><Pencil className="size-4" /> Edit</Button>}{data.share_path && <ShareLedger path={data.share_path} name={data.ledger.name} phone={data.ledger.phone} />}<Actions onCsv={csv} /></>} /></div>
      <div className="no-print">{bar}</div>
      {editing && <EditAccount ledger={editing} onClose={() => setEditing(null)} />}
      {data && ['bank', 'cash'].includes(data.ledger.type) && <p className="no-print mb-3 rounded-xl bg-sky-50 px-4 py-2.5 text-sm text-sky-900 ring-1 ring-sky-100">In your books (and in Tally), money coming into this {data.ledger.type === 'bank' ? 'bank' : 'cash'} account is <b>Debit</b> and money going out is <b>Credit</b>. {data.ledger.type === 'bank' ? 'The bank\'s own passbook shows it the other way round, because it is written from the bank\'s side.' : ''}</p>}
      {!data ? <Spinner /> : (
        <>
          <div className="no-print mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-3"><p className="text-xs text-slate-500">Opening</p><p className="font-semibold num">{drcr(data.opening)}</p></Card>
            <Card className="p-3"><p className="text-xs text-slate-500">Debit{inout ? ' (money in)' : ''}</p><p className="font-semibold num">{money(tDr)}</p></Card>
            <Card className="p-3"><p className="text-xs text-slate-500">Credit{inout ? ' (money out)' : ''}</p><p className="font-semibold num">{money(tCr)}</p></Card>
            <Card className={`p-3 ${anyRemoved ? 'ring-1 ring-amber-300' : ''}`}><p className="text-xs text-slate-500">Closing{anyRemoved ? ' (without removed lines)' : ''}</p><p className="font-semibold num">{drcr(closing)}</p>{anyRemoved && <p className="text-[11px] text-slate-500">In books: {drcr(data.closing)}</p>}</Card>
          </div>
          <Card className="no-print mb-3 p-3">
            <div className="grid grid-cols-2 gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_110px_110px_auto] md:items-end">
              <label className="col-span-2 text-xs text-slate-500 md:col-span-1">Search<Input value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} placeholder="Name, bill no., narration, ref…" className="!h-9" /></label>
              <label className="text-xs text-slate-500">Vch type<Select value={flt.type} onChange={(e) => setFlt({ ...flt, type: e.target.value })} className="!h-9 text-sm"><option value="">All</option>{types.map((t) => <option key={t} value={t}>{VCH_TYPE[t] ?? VOUCHER_LABEL[t] ?? t}</option>)}</Select></label>
              <label className="text-xs text-slate-500">Side<Select value={flt.side} onChange={(e) => setFlt({ ...flt, side: e.target.value })} className="!h-9 text-sm"><option value="">Debit + credit</option><option value="dr">Only debit{inout ? ' (in)' : ''}</option><option value="cr">Only credit{inout ? ' (out)' : ''}</option></Select></label>
              <label className="text-xs text-slate-500">Amount from<Input inputMode="decimal" value={flt.min} onChange={(e) => setFlt({ ...flt, min: e.target.value })} className="!h-9" /></label>
              <label className="text-xs text-slate-500">Amount to<Input inputMode="decimal" value={flt.max} onChange={(e) => setFlt({ ...flt, max: e.target.value })} className="!h-9" /></label>
              {filtering ? <Button variant="ghost" className="!h-9" onClick={() => setFlt({ q: '', type: '', side: '', min: '', max: '' })}>Clear</Button> : <span />}
            </div>
            {filtering && <p className="mt-2 text-xs text-slate-600">Showing {live.length} of {kept.length} entries · Debit {money(fDr)} · Credit {money(fCr)}. Print and Excel use this filtered list.</p>}
          </Card>
          <LineToolbar selected={nav.selected.size} removedCount={removedCount} showRemoved={showRemoved} setShowRemoved={setShowRemoved} ask={ask} setAsk={setAsk}
            onRemove={doRemove} onRestoreAll={() => lines.restore(undefined)} busy={lines.busy} />
          <Card className="print-area print-black overflow-x-auto">
            <div className="border-b border-slate-100 px-4 pb-4 pt-5 text-center">
              <p className="font-display text-lg font-extrabold uppercase text-slate-900">{company?.name}</p>
              {[company?.address, [company?.city, company?.state_name].filter(Boolean).join(', ') + (company?.pincode ? ` - ${company.pincode}` : '')].filter(Boolean).map((t, i) => <p key={i} className="text-xs text-slate-600">{t}</p>)}
              {(company?.phone || company?.gstin) && <p className="text-xs text-slate-600">{[company?.phone && `Contact: ${company.phone}`, company?.gstin && `GSTIN: ${company.gstin}`].filter(Boolean).join(' · ')}</p>}
              <p className="mt-3 text-base font-bold text-slate-900">{data.ledger.name}</p>
              <p className="text-xs text-slate-600">Ledger Account</p>
              <p className="mt-1 text-xs text-slate-500">{date(from)} to {date(to)}</p>
            </div>
            <table className="w-full min-w-[660px] text-[13px] [&_td]:py-2 [&_td:not(:last-child)]:pr-2 [&_td:not(:nth-child(3)):not(:nth-child(4))]:whitespace-nowrap">
              <thead className="text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500"><tr className="border-b border-slate-200"><th className="no-print w-8 pl-3" /><th className="px-4 py-2">Date</th><th>Particulars</th><th>Vch type</th><th>Vch no.</th><th className="text-right">Debit{inout ? ' (in)' : ''}</th><th className="text-right">Credit{inout ? ' (out)' : ''}</th><th className="px-4 text-right">Balance</th></tr></thead>
              <tbody ref={nav.bodyRef}>
                {Number(data.opening) !== 0 && !filtering && (
                  <tr className="border-b border-slate-50">
                    <td className="no-print" /><td className="px-4">{date(from)}</td><td><span className="inline-block w-7 text-slate-500">{data.opening > 0 ? 'To' : 'By'}</span><b>Opening Balance</b></td><td /><td />
                    <td className="text-right num">{data.opening > 0 ? money(data.opening) : ''}</td><td className="text-right num">{data.opening < 0 ? money(-data.opening) : ''}</td><td className="px-4 text-right num">{drcr(data.opening)}</td>
                  </tr>
                )}
                {rows.map((r: any, i: number) => (
                  <tr key={i} data-row={i} onClick={() => nav.setActive(i)} className={`border-b border-slate-50 hover:bg-slate-50 ${r.removed ? 'row-removed' : ''} ${nav.rowClass(i, r.voucher_id)}`}>
                    <td className="no-print pl-3">{r.removed ? <button type="button" onClick={() => lines.restore([r.voucher_id])} className="rounded px-1 text-[11px] font-semibold not-italic text-amber-800 underline">Restore</button> : <RowTick checked={nav.selected.has(r.voucher_id)} onChange={() => nav.toggle(r.voucher_id)} label="Select line" />}</td>
                    <td className="px-4">{date(r.date)}</td><td><span className="inline-block w-7 text-slate-500">{Number(r.debit) ? 'To' : 'By'}</span>{r.particulars}{r.narration && flt.q && <span className="block pl-7 text-[11px] italic text-slate-500">{r.narration}</span>}</td><td className="text-slate-600">{VCH_TYPE[r.type] ?? VOUCHER_LABEL[r.type]}</td>
                    <td><Link to={`/${voucherPath(r.type)}/${r.voucher_id}`} className="text-brand-700">{r.number}</Link></td>
                    <td className="text-right num">{r.debit ? money(r.debit) : ''}</td><td className="text-right num">{r.credit ? money(r.credit) : ''}</td><td className="px-4 text-right num">{r.removed ? <span className="text-[11px] font-semibold">Removed</span> : drcr(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="font-semibold text-slate-900">
                {filtering ? <tr className="border-t-2 border-slate-300"><td className="no-print" /><td className="px-4 py-2" colSpan={4}>Total of filtered entries</td><td className="text-right num">{money(fDr)}</td><td className="text-right num">{money(fCr)}</td><td /></tr> : <>
                <tr className="border-t-2 border-slate-300"><td className="no-print" /><td className="px-4 py-2" colSpan={4}>Current total</td><td className="text-right num">{money(tDr + Math.max(Number(data.opening), 0))}</td><td className="text-right num">{money(tCr + Math.max(-Number(data.opening), 0))}</td><td /></tr>
                <tr><td className="no-print" /><td className="px-4 pb-3" colSpan={4}>Closing balance{anyRemoved && <span className="no-print ml-1 text-xs font-normal text-amber-700">(without {removedCount} removed)</span>}</td><td colSpan={3} className="px-4 pb-3 text-right num">{drcr(closing)}</td></tr></>}
              </tfoot>
            </table>
          </Card>
        </>
      )}
    </div>
  )
}

function ShareLedger({ path, name, phone }: { path: string; name: string; phone?: string | null }) {
  const [copied, setCopied] = useState(false)
  const url = `${window.location.origin}${path}`
  const msg = `Dear ${name}, please see your account statement and download bills here: ${url}`
  const wa = `https://wa.me/${phone ? '91' + phone.replace(/\D/g, '').slice(-10) : ''}?text=${encodeURIComponent(msg)}`
  return <>
    <a href={wa} target="_blank" rel="noreferrer"><Button variant="whatsapp"><MessageCircle className="size-4" /> WhatsApp</Button></a>
    <Button variant="secondary" onClick={() => { navigator.clipboard?.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000) }}><Share2 className="size-4" /> {copied ? 'Link copied' : 'Copy link'}</Button>
  </>
}

/** Cash book = statement of the Cash ledger; Bank book = pick a bank account (opens directly if there is only one). */
export function CashBankBook({ kind }: { kind: 'cash' | 'bank' }) {
  const { data, isLoading } = useLedgers(kind)
  if (isLoading || !data) return <Spinner />
  const list = kind === 'cash' ? data.filter((l) => l.type === 'cash') : data
  if (list.length === 1) return <Navigate replace to={`/reports/ledger/${list[0].id}`} />
  return (
    <div>
      <PageHeader title={kind === 'cash' ? 'Cash book' : 'Bank book'} subtitle="Pick an account" back="/reports" />
      {list.length === 0 ? <Card className="p-6 text-center text-slate-500">No {kind} account yet. Add one in Accounts.</Card> : (
        <div className="grid gap-3 sm:grid-cols-2">{list.map((l) => <Link key={l.id} to={`/reports/ledger/${l.id}`}><Card className="p-4 hover:border-brand-300"><p className="font-medium">{l.name}</p>{l.group && <p className="text-sm text-slate-500">{l.group.name}</p>}</Card></Link>)}</div>
      )}
    </div>
  )
}

export function DayBook() {
  const { from, to, bar } = usePeriod()
  const { data } = useQuery({ queryKey: ['daybook', from, to], queryFn: () => api('/reports/day-book', { query: { from, to } }) })
  return (
    <div>
      <PageHeader title="Day book" back="/reports" actions={<Actions />} />
      {bar}
      {!data ? <Spinner /> : (
        <Table head={<tr><th className="px-4 py-2">Date</th><th>Type</th><th>Number</th><th>Party</th><th className="px-4 text-right">Amount ₹</th></tr>}>
          {data.map((v: any) => (
            <tr key={v.id} className="border-b border-slate-50 hover:bg-slate-50">
              <td className="px-4 py-2">{date(v.date)}</td><td>{VOUCHER_LABEL[v.type]} {v.status === 'cancelled' && <Badge tone="red">Cancelled</Badge>}</td>
              <td><Link to={`/${voucherPath(v.type)}/${v.id}`} className="text-brand-700">{v.number}</Link></td><td>{v.account_label ?? v.party?.name ?? v.party_name ?? ''}</td><td className="px-4 text-right num">{money(v.total)}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  )
}

export function StockReport() {
  const { to, bar } = usePeriod(true)
  const { data } = useQuery({ queryKey: ['stock', to], queryFn: () => api('/reports/stock', { query: { to } }) })
  const groups = useItemGroups().data ?? []
  const [group, setGroup] = useState('')
  const [byGroup, setByGroup] = useState(true)
  const all: any[] = Array.isArray(data) ? data : []
  const inGroup = Number(group) ? withSubGroups(groups, Number(group)) : null
  const rows = group === '-' ? all.filter((r) => !r.group_id) : inGroup ? all.filter((r) => inGroup.has(r.group_id)) : all
  const total = (rs: any[]) => rs.reduce((s: number, r: any) => s + r.value, 0)
  const tree = itemGroupTree(groups)
  // "Building > Bricks" for a group under another group
  const path = (id: number): string => { const g = groups.find((x) => x.id === id); return !g ? '' : g.parent_id ? `${path(g.parent_id)} > ${g.name}` : g.name }
  const sections: [string, any[]][] = byGroup && groups.length > 0
    ? [...tree.map(([g]): [string, any[]] => [path(g.id), rows.filter((r) => r.group_id === g.id)]), ['No group', rows.filter((r) => !r.group_id)] as [string, any[]]].filter(([, rs]) => rs.length > 0)
    : [['', rows]]
  const csv = () => exportCsv('stock', [['Item', 'Group', 'Opening', 'In', 'Out', 'Closing', 'Rate', 'Value'], ...sections.flatMap(([, rs]) => rs).map((r: any) => [r.name, r.group ?? '', r.opening_qty, r.inward, r.outward, r.closing_qty, r.rate, r.value])])
  const row = (r: any) => (
    <tr key={r.item_id} className="border-b border-slate-50">
      <td className="px-4 py-2"><Link to={`/reports/stock/${r.item_id}?to=${to}`} className="font-medium text-brand-700 hover:underline">{r.name}</Link> {r.low && <Badge tone="red">Low</Badge>}</td><td className="text-right num">{r.opening_qty}</td><td className="text-right num">{r.inward}</td><td className="text-right num">{r.outward}</td>
      <td className="text-right font-medium num">{r.closing_qty} {r.unit}</td><td className="px-4 text-right num">{money(r.value)}</td>
    </tr>
  )
  return (
    <div>
      <PageHeader title="Stock summary" subtitle={`As on ${date(to)} · weighted average cost · tap an item to see all its entries`} back="/reports" actions={data && <Actions onCsv={csv} />} />
      {bar}
      {groups.length > 0 && (
        <div className="no-print mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600">Group</span>
          <div className="w-full sm:w-64"><Select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group">
            <option value="">All groups ({all.length})</option>
            {tree.map(([g, d]) => { const ids = withSubGroups(groups, g.id); return <option key={g.id} value={g.id}>{'\u00a0\u00a0'.repeat(d)}{g.name} ({all.filter((r) => ids.has(r.group_id)).length})</option> })}
            <option value="-">No group ({all.filter((r) => !r.group_id).length})</option>
          </Select></div>
          <label className="flex items-center gap-2 text-slate-700"><input type="checkbox" checked={byGroup} onChange={(e) => setByGroup(e.target.checked)} className="size-4 accent-brand-700" /> Show group-wise with totals</label>
        </div>
      )}
      {!data ? <Spinner /> : (
        <Table head={<tr><th className="px-4 py-2">Item</th><th className="text-right">Opening</th><th className="text-right">In</th><th className="text-right">Out</th><th className="text-right">Closing</th><th className="px-4 text-right">Value ₹</th></tr>}
          foot={<tr><td className="px-4 py-2">Total</td><td colSpan={4} /><td className="px-4 text-right num">{money(total(rows))}</td></tr>}>
          {sections.map(([name, rs]) => (
            <Fragment key={name || 'all'}>
              {name && <tr className="border-b border-slate-200 bg-slate-50/80 font-bold"><td className="px-4 py-2" colSpan={5}>{name} <span className="font-normal text-slate-500">({rs.length})</span></td><td className="px-4 text-right num">{money(total(rs))}</td></tr>}
              {rs.map(row)}
            </Fragment>
          ))}
        </Table>
      )}
    </div>
  )
}

/** Stock ledger of one item: every bill and stock journal that moved it, with running quantity (Tally: Stock Item Vouchers). */
/** Batch / lot wise stock left, for items that track batches (point 81). */
function BatchBalances({ id }: { id: string }) {
  const { data } = useQuery({ queryKey: ['batches', id], queryFn: () => api(`/reports/batches/${id}`) })
  if (!data || !(data.item.batch_fields ?? []).length) return null
  const f = data.item.batch_fields as string[]
  const u = data.item.unit ? ' ' + data.item.unit : ''
  return (
    <Card className="no-print mb-4 overflow-x-auto">
      <div className="border-b border-slate-100 px-4 py-2.5"><p className="font-semibold text-slate-900">Batch-wise stock (as of today)</p></div>
      <table className="w-full min-w-[560px] text-[13px]">
        <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr>
          {f.includes('batch') && <th className="px-4 py-2 text-left">Batch no.</th>}{f.includes('lot') && <th className="px-4 py-2 text-left">Lot no.</th>}
          {f.includes('mfg') && <th className="px-2 text-left">Mfg date</th>}{f.includes('expiry') && <th className="px-2 text-left">Expiry</th>}
          <th className="px-2 text-right">In</th><th className="px-2 text-right">Out</th><th className="px-4 text-right">Balance</th></tr></thead>
        <tbody>
          {data.rows.map((r: any, i: number) => (
            <tr key={i} className="border-t border-slate-100">
              {f.includes('batch') && <td className="px-4 py-2">{r.batch_no ?? <span className="text-slate-400">No batch</span>}</td>}{f.includes('lot') && <td className="px-4 py-2">{r.lot_no ?? '—'}</td>}
              {f.includes('mfg') && <td className="px-2">{date(r.mfg_date)}</td>}{f.includes('expiry') && <td className={`px-2 ${r.expired ? 'font-medium text-red-600' : ''}`}>{date(r.exp_date)}{r.expired && ' (expired)'}</td>}
              <td className="px-2 text-right num">{Number(r.qty_in)}{u}</td><td className="px-2 text-right num">{Number(r.qty_out)}{u}</td><td className="px-4 text-right num font-semibold">{Number(Number(r.balance).toFixed(3))}{u}</td>
            </tr>
          ))}
          {data.rows.length === 0 && <tr><td colSpan={7} className="px-4 py-4 text-center text-slate-500">No stock yet</td></tr>}
        </tbody>
        <tfoot><tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold"><td className="px-4 py-2" colSpan={f.length + 2}>Total</td><td className="px-4 text-right num">{Number(Number(data.balance).toFixed(3))}{u}</td></tr></tfoot>
      </table>
    </Card>
  )
}

export function StockItemReport() {
  const { id } = useParams()
  const { from, to, bar } = usePeriod()
  const { company } = useAuth()
  const { data } = useQuery({ queryKey: ['stock-item', id, from, to], queryFn: () => api(`/reports/stock/${id}`, { query: { from, to } }) })
  const qty = (n: number) => `${Number(n.toFixed(3))}${data?.item.unit ? ' ' + data.item.unit : ''}`
  const csv = () => exportCsv(`stock-${data.item.name}`, [['Date', 'Particulars', 'Vch type', 'Vch no.', 'In', 'Out', 'Rate', 'Value', 'Balance'], ...data.rows.map((r: any) => [r.date, r.particulars ?? '', VCH_TYPE[r.type] ?? r.type, r.number, r.in || '', r.out || '', r.rate, r.value, r.balance])])
  return (
    <div>
      <div className="no-print"><PageHeader title={data?.item.name ?? 'Stock item'} subtitle={data ? `${date(from)} to ${date(to)}` : ''} back="/reports/stock" actions={data && <><Link to={`/items/${id}/edit`}><Button variant="secondary"><Pencil className="size-4" /> Edit item</Button></Link><Actions onCsv={csv} /></>} /></div>
      <div className="no-print">{bar}</div>
      {!data ? <Spinner /> : (
        <>
          <div className="no-print mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-3"><p className="text-xs text-slate-500">Opening</p><p className="font-semibold num">{qty(data.opening_qty)}</p></Card>
            <Card className="p-3"><p className="text-xs text-slate-500">In</p><p className="font-semibold num">{qty(data.total_in)}</p></Card>
            <Card className="p-3"><p className="text-xs text-slate-500">Out</p><p className="font-semibold num">{qty(data.total_out)}</p></Card>
            <Card className="p-3"><p className="text-xs text-slate-500">Closing</p><p className="font-semibold num">{qty(data.closing_qty)} <span className="text-xs font-normal text-slate-500">· {money(data.closing_value)}</span></p></Card>
          </div>
          <BatchBalances id={id!} />
          <Card className="print-area print-black overflow-x-auto">
            <div className="border-b border-slate-100 px-4 pb-4 pt-5 text-center">
              <p className="font-display text-lg font-extrabold uppercase text-slate-900">{company?.name}</p>
              <p className="mt-2 text-base font-bold text-slate-900">{data.item.name}</p>
              <p className="text-xs text-slate-600">Stock Item Vouchers · {date(from)} to {date(to)}</p>
            </div>
            <table className="w-full min-w-[660px] text-[13px] [&_td]:py-2 [&_td:not(:last-child)]:pr-2 [&_td:not(:nth-child(3)):not(:nth-child(4))]:whitespace-nowrap">
              <thead className="text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500"><tr className="border-b border-slate-200"><th className="no-print w-8 pl-3" /><th className="px-4 py-2">Date</th><th>Particulars</th><th>Vch type</th><th>Vch no.</th><th className="text-right">In</th><th className="text-right">Out</th><th className="text-right">Rate</th><th className="px-4 text-right">Balance</th></tr></thead>
              <tbody>
                <tr className="border-b border-slate-50"><td className="px-4">{date(from)}</td><td className="font-semibold">Opening balance</td><td /><td /><td /><td /><td /><td className="px-4 text-right num">{qty(data.opening_qty)}</td></tr>
                {data.rows.map((r: any, i: number) => (
                  <tr key={i} className="border-b border-slate-50 hover:bg-slate-50">
                    <td className="px-4">{date(r.date)}</td><td>{r.particulars}</td><td className="text-slate-600">{VCH_TYPE[r.type] ?? VOUCHER_LABEL[r.type]}</td>
                    <td><Link to={`/${voucherPath(r.type)}/${r.voucher_id}`} className="text-brand-700">{r.number}</Link></td>
                    <td className="text-right num">{r.in ? qty(r.in) : ''}</td><td className="text-right num">{r.out ? qty(r.out) : ''}</td><td className="text-right num">{money(r.rate)}</td><td className="px-4 text-right num">{qty(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="font-semibold text-slate-900"><tr className="border-t-2 border-slate-300"><td className="px-4 py-2" colSpan={4}>Total</td><td className="text-right num">{qty(data.total_in)}</td><td className="text-right num">{qty(data.total_out)}</td><td /><td className="px-4 text-right num">{qty(data.closing_qty)}</td></tr></tfoot>
            </table>
          </Card>
        </>
      )}
    </div>
  )
}

export function Outstanding() {
  const [params] = useSearchParams()
  const kind = params.get('kind') === 'payable' ? 'payable' : 'receivable'
  const { to, bar } = usePeriod(true)
  const { data } = useQuery({ queryKey: ['outstanding', kind, to], queryFn: () => api(`/reports/outstanding/${kind}`, { query: { to } }) })
  const title = kind === 'receivable' ? 'Sundry debtors' : 'Sundry creditors'
  // sub-groups (Customers, Dealers, a city...): pick one, or see the list group by group with totals
  const [group, setGroup] = useState('')
  const [byGroup, setByGroup] = useState(false)
  const all: any[] = Array.isArray(data) ? data : []
  const groupNames = [...new Set(all.map((r) => r.group ?? ''))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
  const hasGroups = groupNames.some((g) => g !== '')
  const rows = group ? all.filter((r) => (r.group ?? '') === (group === '-' ? '' : group)) : all
  const total = (rs: any[]) => Math.round(rs.reduce((s: number, r: any) => s + r.balance, 0) * 100) / 100
  const other = kind === 'receivable' ? 'Other debtors' : 'Other creditors'
  const sections: [string, any[]][] = byGroup && !group ? groupNames.map((g) => [g || other, all.filter((r) => (r.group ?? '') === g)]) : [['', rows]]
  const row = (r: any) => (
    <tr key={r.ledger_id} className="border-t border-slate-100 hover:bg-slate-50/70">
      <td className="px-4"><Link to={`/reports/ledger/${r.ledger_id}`} className="hover:text-brand-700 hover:underline">{r.name}</Link>{r.city && <span className="ml-1.5 text-xs text-slate-400">{r.city}</span>}</td>
      <td className="no-print px-3">{r.phone && r.balance > 0 && kind === 'receivable' && <a href={`https://wa.me/${r.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Namaste, a payment of ₹${money(r.balance)} is pending. Kindly arrange. Thank you.`)}`} target="_blank" className="text-emerald-700">{r.phone} · Remind</a>}{r.phone && !(r.balance > 0 && kind === 'receivable') && r.phone}</td>
      <td className="no-print px-3">{r.balance <= 0 ? <Badge tone="slate">Advance</Badge> : r.overdue_days > 0 ? <Badge tone={r.overdue_days > 45 ? 'red' : 'amber'}>{r.overdue_days} days</Badge> : <Badge tone="green">Not due</Badge>}</td>
      <td className="px-4 text-right num">{amt(r.balance)}</td>
    </tr>
  )
  return (
    <div>
      <PageHeader title={kind === 'receivable' ? 'Sundry debtors (who owes me)' : 'Sundry creditors (whom I owe)'} back="/reports" actions={<Actions />} />
      {bar}
      <p className="no-print -mt-2 mb-3 text-xs text-slate-500">Same as the balance sheet. (-) means {kind === 'receivable' ? 'you got an advance from this customer' : 'you paid this supplier in advance'}.</p>
      {hasGroups && (
        <div className="no-print mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600">Group</span>
          <div className="w-full sm:w-64"><Select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group">
            <option value="">All groups ({all.length})</option>
            {groupNames.map((g) => <option key={g || '-'} value={g || '-'}>{g || other} ({all.filter((r) => (r.group ?? '') === g).length})</option>)}
          </Select></div>
          {!group && <label className="flex items-center gap-2 text-slate-700"><input type="checkbox" checked={byGroup} onChange={(e) => setByGroup(e.target.checked)} className="size-4 accent-brand-700" /> Show group-wise with totals</label>}
        </div>
      )}
      {!data ? <Spinner /> : (
        <Card className="print-area print-black overflow-x-auto text-slate-900">
          <PrintHead title={group ? `${title}: ${group === '-' ? other : group}` : title} sub={`As at ${date(to)}`} />
          <table className="w-full min-w-[600px] text-sm [&_td]:py-2.5">
            <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2.5">Party</th><th className="no-print px-3">Phone</th><th className="no-print px-3">Overdue</th><th className="px-4 text-right">Amount ₹</th></tr></thead>
            {sections.map(([name, rs]) => (
              <tbody key={name || 'all'}>
                {name && <tr className="border-t border-slate-200 bg-slate-50/80"><td className="px-4 font-bold" colSpan={3}>{name} <span className="font-normal text-slate-500">({rs.length})</span></td><td className="px-4 text-right font-bold num">{amt(total(rs))}</td></tr>}
                {rs.map(row)}
              </tbody>
            ))}
            <tfoot className="border-t-2 border-slate-800 bg-slate-50 font-bold"><tr><td className="px-4">Total</td><td colSpan={2} className="no-print" /><td className="px-4 text-right num">{amt(total(rows))}</td></tr></tfoot>
          </table>
        </Card>
      )}
    </div>
  )
}

export function Register() {
  const { type = 'sales' } = useParams()
  const [sp, setSp] = useSearchParams()
  // sales register: all bills, or only reverse charge (RCM) bills, or only normal bills
  const rcm = ['sales', 'credit_note', 'sales_debit_note'].includes(type) ? sp.get('rcm') ?? '' : ''
  const { from, to, bar } = usePeriod()
  const { data } = useQuery({ queryKey: ['register', type, from, to, rcm], queryFn: () => api(`/reports/register/${type}`, { query: { from, to, rcm: rcm || undefined } }) })
  const [detail, setDetail] = useState(false)
  const lines = useRemovedLines(`register:${type}`)
  const [showRemoved, setShowRemoved] = useState(false)
  const [ask, setAsk] = useState<number[] | null>(null)
  const navigate = useNavigate()
  const billWise = !!data && !detail && !['journal', 'receipt', 'payment', 'contra', 'stock_journal'].includes(type)
  const all: any[] = Array.isArray(data) ? data : []
  const shown = all.filter((v) => showRemoved || !lines.removed.has(v.id))
  const nav = useRowNav(billWise ? shown.map((v) => v.id) : [], {
    onOpen: (i) => shown[i] && navigate(`/${voucherPath(shown[i].type)}/${shown[i].id}`),
    onRemove: (ids) => setAsk(ids),
    onRestoreLast: () => { const last = lines.list[lines.list.length - 1]; if (last) lines.restore([last]) },
  })
  if (['journal', 'receipt', 'payment', 'contra'].includes(type)) return <EntryRegister type={type} data={data} bar={bar} />
  if (type === 'stock_journal') return <StockJournalRegister data={data} bar={bar} />
  const counted = all.filter((v) => v.status !== 'cancelled' && !lines.removed.has(v.id))
  const removedCount = all.filter((v) => lines.removed.has(v.id)).length
  const sum = (k: string) => counted.reduce((t, v) => t + Number(v[k] ?? 0), 0)
  const tax = (v: any) => Number(v.cgst) + Number(v.sgst) + Number(v.igst) + Number(v.cess)
  const doRemove = async (ids: number[]) => { await lines.remove(ids.length ? ids : [...nav.selected]); nav.setSelected(new Set()); setAsk(null) }
  const csvRows = all.filter((v) => !lines.removed.has(v.id))
  const csv = () => detail
    ? exportCsv(`${type}-register-items`, [['Date', 'Number', 'Party', 'GSTIN', 'Item', 'HSN/SAC', 'Qty', 'Unit', 'Rate', 'Disc %', 'Taxable', 'GST %', 'CGST', 'SGST', 'IGST', 'Cess', 'Total', 'Status'],
      ...csvRows.flatMap((v: any) => (v.items ?? []).map((i: any) => [v.date, v.number, v.party_name, v.party_gstin ?? '', i.description, i.hsn_sac ?? '', i.qty, i.unit ?? '', i.rate, i.discount_percent, i.taxable_value, i.gst_rate, i.cgst, i.sgst, i.igst, i.cess, i.total, v.status]))])
    : exportCsv(`${type}-register`, [['Date', 'Number', 'Party', 'GSTIN', 'Place of supply', 'Taxable', 'CGST', 'SGST', 'IGST', 'Cess', 'Total', 'Status'],
      ...csvRows.map((v: any) => [v.date, v.number, v.party_name, v.party_gstin ?? '', v.place_of_supply ?? '', v.taxable_amount, v.cgst, v.sgst, v.igst, v.cess, v.total, v.status])])
  return (
    <div>
      <PageHeader title={`${rcm === '1' ? 'RCM ' : ''}${VOUCHER_LABEL[type] ?? type} register`} subtitle={data ? `${counted.length} bills · total ₹${money(sum('total'))}` : undefined} back="/reports" actions={data && <Actions onCsv={csv} />} />
      {bar}
      {['sales', 'credit_note', 'sales_debit_note'].includes(type) && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5 text-sm no-print">
          {[['', 'All bills'], ['0', 'Normal GST bills'], ['1', 'RCM bills (customer pays GST)']].map(([k, label]) => (
            <button key={k} type="button" onClick={() => setSp(k ? { rcm: k } : {})} className={`whitespace-nowrap rounded-full px-3.5 py-1.5 font-medium ring-1 ${rcm === k ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50'}`}>{label}</button>
          ))}
          {rcm === '1' && <span className="text-xs text-slate-500">GST shown here is paid by the customer under reverse charge; it is not in your GST payable.</span>}
        </div>
      )}
      <div className="mb-3 inline-grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-sm no-print">
        <button type="button" onClick={() => setDetail(false)} className={`rounded-lg px-3 py-1.5 font-medium ${!detail ? 'bg-white shadow-sm' : 'text-slate-500'}`}>Bill-wise</button>
        <button type="button" onClick={() => setDetail(true)} className={`rounded-lg px-3 py-1.5 font-medium ${detail ? 'bg-white shadow-sm' : 'text-slate-500'}`}>With items (qty, HSN, rate, tax)</button>
      </div>
      {data && <LineToolbar selected={nav.selected.size} removedCount={removedCount} showRemoved={showRemoved} setShowRemoved={setShowRemoved} ask={ask} setAsk={setAsk}
        onRemove={doRemove} onRestoreAll={() => lines.restore(undefined)} busy={lines.busy} what="bills" />}
      {!data ? <Spinner /> : detail ? (
        <Table head={<tr><th className="px-4 py-2">Date</th><th>Number</th><th>Party</th><th>Item</th><th>HSN</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Taxable</th><th className="text-right">GST %</th><th className="text-right">Tax</th><th className="px-4 text-right">Total</th></tr>}>
          {shown.flatMap((v: any) => (v.items ?? []).map((i: any, k: number) => (
            <tr key={`${v.id}-${i.id}`} className={`${k === 0 ? 'border-t border-slate-100' : ''} ${v.status === 'cancelled' ? 'text-slate-400 line-through' : ''} ${lines.removed.has(v.id) ? 'row-removed' : ''}`}>
              <td className="px-4 py-1.5">{k === 0 && date(v.date)}</td><td>{k === 0 && <Link to={`/${voucherPath(v.type)}/${v.id}`} className="text-brand-700">{v.number}</Link>}</td><td>{k === 0 && v.party_name}</td>
              <td>{i.description}</td><td className="font-mono text-xs">{i.hsn_sac}</td><td className="text-right num">{Number(i.qty)} {i.unit}</td><td className="text-right num">{money(i.rate)}</td>
              <td className="text-right num">{money(i.taxable_value)}</td><td className="text-right num">{Number(i.gst_rate)}%</td><td className="text-right num">{money(Number(i.cgst) + Number(i.sgst) + Number(i.igst) + Number(i.cess))}</td><td className="px-4 text-right num">{money(i.total)}</td>
            </tr>
          )))}
        </Table>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm [&_td]:py-2.5">
            <thead className="bg-slate-50/80 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 [&_th]:py-3"><tr><th className="no-print w-8 pl-3" /><th className="px-3">Date</th><th>Number</th><th>Party</th><th>GSTIN</th><th className="text-right">Taxable</th><th className="text-right">Tax</th><th className="px-4 text-right">Total</th></tr></thead>
            <tbody ref={nav.bodyRef}>
              {shown.map((v: any, i: number) => {
                const off = lines.removed.has(v.id)
                return (
                  <tr key={v.id} data-row={i} onClick={() => nav.setActive(i)} className={`border-t border-slate-100 hover:bg-slate-50/70 ${v.status === 'cancelled' ? 'text-slate-400 line-through' : ''} ${off ? 'row-removed' : ''} ${nav.rowClass(i, v.id)}`}>
                    <td className="no-print pl-3">{off ? <button type="button" onClick={() => lines.restore([v.id])} className="rounded px-1 text-[11px] font-semibold not-italic text-amber-800 underline">Restore</button> : <RowTick checked={nav.selected.has(v.id)} onChange={() => nav.toggle(v.id)} label="Select bill" />}</td>
                    <td className="px-3">{date(v.date)}</td><td><Link to={`/${voucherPath(v.type)}/${v.id}`} className="text-brand-700">{v.number}</Link>{v.status === 'cancelled' && <span className="ml-1.5 text-[10px] font-semibold uppercase no-underline">Cancelled</span>}</td><td>{v.party_name}</td><td>{v.party_gstin}</td>
                    <td className="text-right num">{money(v.taxable_amount)}</td><td className="text-right num">{money(tax(v))}</td><td className="px-4 text-right num">{off ? <span className="text-[11px] font-semibold">Removed</span> : money(v.total)}</td>
                  </tr>
                )
              })}
              {shown.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">No bills in this period.</td></tr>}
            </tbody>
            <tfoot className="border-t-2 border-slate-200 bg-slate-50/60 font-bold text-slate-900 [&_td]:py-3">
              <tr><td className="no-print" /><td className="px-3" colSpan={4}>Total ({counted.length} bills{removedCount ? `, ${removedCount} removed left out` : ''})</td><td className="text-right num">{money(sum('taxable_amount'))}</td><td className="text-right num">{money(counted.reduce((t, v) => t + tax(v), 0))}</td><td className="px-4 text-right num">{money(sum('total'))}</td></tr>
            </tfoot>
          </table>
        </Card>
      )}
    </div>
  )
}

export function Gst() {
  const { from, to, bar } = usePeriod()
  const { data } = useQuery({ queryKey: ['gst', from, to], queryFn: () => api('/reports/gst-summary', { query: { from, to } }) })
  const hsn = useQuery({ queryKey: ['hsn', from, to], queryFn: () => api('/reports/hsn', { query: { from, to } }) })
  const net = data ? Object.values(data.net_payable as Record<string, number>).reduce((a, b) => a + b, 0) : 0
  const side = (title: string, rows: any[]) => (
    <Table head={<tr><th className="px-4 py-2">{title}</th><th className="text-right">Taxable ₹</th><th className="text-right">CGST</th><th className="text-right">SGST</th><th className="text-right">IGST</th><th className="px-4 text-right">Cess</th></tr>}>
      {rows.map((r, i) => (
        <tr key={i} className="border-b border-slate-50"><td className="px-4 py-2">{r.tax_category === 'taxable' ? `${r.gst_rate}%` : r.tax_category}</td><td className="text-right num">{money(r.taxable)}</td><td className="text-right num">{money(r.cgst)}</td><td className="text-right num">{money(r.sgst)}</td><td className="text-right num">{money(r.igst)}</td><td className="px-4 text-right num">{money(r.cess)}</td></tr>
      ))}
      {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">No entries in this period</td></tr>}
    </Table>
  )
  return (
    <div>
      <PageHeader title="GST summary" subtitle="Working for GSTR-1 and GSTR-3B. Review before filing." actions={<><Link to="/gst/gstr1"><Button><FileJson className="size-4" /> GSTR-1 file</Button></Link><Link to="/gst/gstr3b"><Button variant="secondary">GSTR-3B</Button></Link><Link to="/gst/gstr2a"><Button variant="secondary">GSTR-2A</Button></Link><Link to="/gst/rcm"><Button variant="secondary">RCM</Button></Link><Actions /></>} />
      {bar}
      {!data ? <Spinner /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {(['cgst', 'sgst', 'igst', 'cess'] as const).map((h) => <Card key={h} className="p-3"><p className="text-xs uppercase text-slate-500">{h} payable</p><p className="font-semibold num">{money(data.net_payable[h])}</p></Card>)}
            <Card className={`p-3 ${net > 0 ? 'bg-amber-50' : 'bg-emerald-50'}`}><p className="text-xs uppercase text-slate-500">{net > 0 ? 'Net to pay' : 'Credit carried'}</p><p className="font-semibold num">₹{money(Math.abs(net))}</p></Card>
          </div>
          <div><p className="mb-2 font-semibold">Outward supplies (sales minus returns)</p>{side('GST rate', data.outward)}</div>
          <div><p className="mb-2 font-semibold">Inward supplies / ITC (purchases minus returns)</p>{side('GST rate', data.inward)}</div>
          {data.rcm && (data.rcm.taxable !== 0 || data.rcm.igst + data.rcm.cgst + data.rcm.sgst !== 0) && (
            <div>
              <p className="mb-2 font-semibold">Reverse charge (RCM): tax you pay for the supplier <Link to="/gst/rcm" className="ml-1 text-sm font-normal text-brand-700">See details</Link></p>
              {side('Purchases on RCM', [{ tax_category: 'RCM lines', ...data.rcm }])}
              <p className="mt-1 text-xs text-slate-500">This tax is added to "to pay" above and is also part of your input credit.</p>
            </div>
          )}
          <div>
            <p className="mb-2 font-semibold">HSN summary (sales)</p>
            <Table head={<tr><th className="px-4 py-2">HSN / SAC</th><th>Unit</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Taxable ₹</th><th className="px-4 text-right">Tax ₹</th></tr>}>
              {(hsn.data ?? []).map((r: any, i: number) => <tr key={i} className="border-b border-slate-50"><td className="px-4 py-2">{r.hsn_sac ?? '—'}</td><td>{r.unit}</td><td className="text-right num">{Number(r.qty)}</td><td className="text-right">{Number(r.gst_rate)}%</td><td className="text-right num">{money(r.taxable)}</td><td className="px-4 text-right num">{money(r.tax)}</td></tr>)}
            </Table>
          </div>
        </div>
      )}
    </div>
  )
}


/** Journal / payment / receipt / contra register, Tally style: each entry's Dr and Cr accounts with narration. */
function EntryRegister({ type, data, bar }: { type: string; data: any; bar: ReactNode }) {
  const rows = (data ?? []) as any[]
  const live = rows.filter((v) => v.status !== 'cancelled')
  const total = live.reduce((s, v) => s + Number(v.total), 0)
  const csv = () => exportCsv(`${type}-register`, [['Date', 'Number', 'Account', 'Debit', 'Credit', 'Narration', 'Status'],
    ...rows.flatMap((v) => (v.entries ?? []).map((e: any, k: number) => [k === 0 ? v.date : '', k === 0 ? v.number : '', e.ledger?.name ?? '', Number(e.debit) || '', Number(e.credit) || '', k === 0 ? v.narration ?? '' : '', k === 0 ? v.status : '']))])
  return (
    <div>
      <PageHeader title={`${VOUCHER_LABEL[type] ?? type} register`} subtitle={`${live.length} entries · total ${money(total)}`} back="/reports" actions={data && <Actions onCsv={csv} />} />
      {bar}
      {!data ? <Spinner /> : rows.length === 0 ? <Card className="p-8 text-center text-sm text-slate-500">No entries in this period.</Card> : (
        <Table head={<tr><th className="px-4 py-2">Date</th><th>Particulars</th><th>Number</th><th className="text-right">Debit ₹</th><th className="px-4 text-right">Credit ₹</th></tr>}>
          {rows.map((v) => {
            const es = [...(v.entries ?? [])].sort((a: any, b: any) => Number(b.debit) - Number(a.debit))
            const off = v.status === 'cancelled' ? 'text-slate-400 line-through' : ''
            return [
              ...es.map((e: any, k: number) => (
                <tr key={`${v.id}-${e.id}`} className={`${k === 0 ? 'border-t border-slate-100' : ''} ${off}`}>
                  <td className="px-4 py-1">{k === 0 && date(v.date)}</td>
                  <td className={Number(e.debit) > 0 ? 'font-medium' : 'pl-6'}>{Number(e.debit) > 0 ? '' : 'To '}{e.ledger?.name}{Number(e.debit) > 0 ? ' Dr' : ''}</td>
                  <td>{k === 0 && <Link to={`/money/${v.id}`} className="text-brand-700">{v.number}</Link>}</td>
                  <td className="text-right num">{Number(e.debit) ? money(e.debit) : ''}</td>
                  <td className="px-4 text-right num">{Number(e.credit) ? money(e.credit) : ''}</td>
                </tr>
              )),
              v.narration ? <tr key={`${v.id}-n`} className={off}><td /><td colSpan={4} className="pb-2 pl-6 text-xs italic text-slate-500">({v.narration})</td></tr> : null,
            ]
          })}
          <tr className="border-t-2 border-slate-200 font-semibold"><td className="px-4 py-2" colSpan={3}>Total</td><td className="text-right num">{money(total)}</td><td className="px-4 text-right num">{money(total)}</td></tr>
        </Table>
      )}
    </div>
  )
}

/** Stock journal register: what was used up and what was made, entry by entry. */
function StockJournalRegister({ data, bar }: { data: any; bar: ReactNode }) {
  const rows = (data ?? []) as any[]
  const csv = () => exportCsv('stock-journal-register', [['Date', 'Number', 'Out / In', 'Item', 'Qty', 'Unit', 'Rate', 'Value', 'Note', 'Status'],
    ...rows.flatMap((v) => (v.items ?? []).map((i: any) => [v.date, v.number, i.line_kind === 'in' ? 'In' : 'Out', i.description, i.qty, i.unit ?? '', i.rate, i.taxable_value, v.narration ?? '', v.status]))])
  return (
    <div>
      <PageHeader title="Stock journal register" back="/reports" actions={data && <Actions onCsv={csv} />} />
      {bar}
      {!data ? <Spinner /> : rows.length === 0 ? <Card className="p-8 text-center text-sm text-slate-500">No stock journals in this period.</Card> : (
        <Table head={<tr><th className="px-4 py-2">Date</th><th>Number</th><th>Item</th><th className="text-right">Out</th><th className="text-right">In</th><th className="text-right">Rate</th><th className="px-4 text-right">Value ₹</th></tr>}>
          {rows.flatMap((v) => (v.items ?? []).map((i: any, k: number) => (
            <tr key={`${v.id}-${i.id}`} className={`${k === 0 ? 'border-t border-slate-100' : ''} ${v.status === 'cancelled' ? 'text-slate-400 line-through' : ''}`}>
              <td className="px-4 py-1.5">{k === 0 && date(v.date)}</td>
              <td>{k === 0 && <Link to={`/stock-journal/${v.id}`} className="text-brand-700">{v.number}</Link>}</td>
              <td>{i.description}</td>
              <td className="text-right num">{i.line_kind === 'out' ? `${Number(i.qty)} ${i.unit ?? ''}` : ''}</td>
              <td className="text-right num">{i.line_kind === 'in' ? `${Number(i.qty)} ${i.unit ?? ''}` : ''}</td>
              <td className="text-right num">{money(i.rate)}</td>
              <td className="px-4 text-right num">{money(i.taxable_value)}</td>
            </tr>
          )))}
        </Table>
      )}
    </div>
  )
}

/** Depreciation schedule for fixed assets, with one-tap posting of what is still due. */
export function Depreciation() {
  const { from, to, bar } = usePeriod()
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['depreciation', from, to], queryFn: () => api('/reports/depreciation', { query: { from, to } }) })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [done, setDone] = useState<any>(null)
  const postIt = async () => {
    setBusy(true); setError(null)
    try { setDone(await post(`/reports/depreciation/post?from=${from}&to=${to}`, {})); qc.invalidateQueries() } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }
  const csv = () => exportCsv('depreciation', [['Asset', 'Type', 'Method', 'Rate %', 'Opening', 'Added', 'Sold', 'Depreciation', 'Posted', 'Closing'],
    ...data.rows.map((r: any) => [r.name, r.category ?? '', (r.method ?? '').toUpperCase(), r.rate, r.opening, r.additions, r.deletions, r.depreciation, r.posted, r.closing])])
  const noRate = data?.rows.filter((r: any) => !r.rate).length ?? 0
  return (
    <div>
      <PageHeader title="Depreciation" subtitle="Fixed assets: worked out for the days each asset was used" back="/reports" actions={data && <Actions onCsv={csv} />} />
      {bar}
      <ErrorBox error={error} />
      {done && <div className="no-print mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Posted as journal <Link to={`/money/${done.id}`} className="font-semibold underline">{done.number}</Link>. Asset values in the balance sheet are now reduced.</div>}
      {noRate > 0 && <p className="no-print mb-3 text-xs text-amber-700">{noRate} asset{noRate > 1 ? 's have' : ' has'} no rate yet. Open Accounts → Edit on the asset to set it.</p>}
      {!data ? <Spinner /> : (
        <Card className="print-area print-black overflow-x-auto text-slate-900">
          <PrintHead title="Depreciation schedule" sub={`${date(from)} to ${date(to)}`} />
          <table className="w-full min-w-[820px] text-[13px]">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              <tr><th className="px-4 py-2.5 text-left">Asset</th><th className="text-left">Method</th><th className="text-right">Opening</th><th className="text-right">Added</th><th className="text-right">Sold</th><th className="text-right">Depreciation</th><th className="text-right">Posted</th><th className="px-4 text-right">Closing</th></tr>
            </thead>
            <tbody>
              {data.rows.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">No fixed assets yet. Add one from Accounts → Add account → Fixed asset.</td></tr>}
              {data.rows.map((r: any) => (
                <tr key={r.ledger_id} className="border-t border-slate-100">
                  <td className="px-4 py-2"><Link to={`/reports/ledger/${r.ledger_id}`} className="hover:text-brand-700 hover:underline">{r.name}</Link>{r.category && <p className="text-[11px] text-slate-500">{r.category}</p>}</td>
                  <td>{r.rate ? `${(r.method ?? '').toUpperCase()} ${r.rate}%` : <span className="text-amber-700">No rate</span>}</td>
                  <td className="text-right num">{money(r.opening)}</td><td className="text-right num">{r.additions ? money(r.additions) : ''}</td><td className="text-right num">{r.deletions ? money(r.deletions) : ''}</td>
                  <td className="text-right font-semibold num">{money(r.depreciation)}</td><td className="text-right num">{r.posted ? money(r.posted) : ''}</td><td className="px-4 text-right num">{money(r.closing)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-slate-800 bg-slate-50 font-bold"><tr><td className="px-4 py-2.5" colSpan={5}>Total</td><td className="text-right num">{money(data.total)}</td><td colSpan={2} /></tr></tfoot>
          </table>
        </Card>
      )}
      {data && data.to_post > 0 && (
        <div className="no-print mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
          <p className="text-sm">₹{money(data.to_post)} is not posted yet. Posting makes one journal on {date(to)}: Depreciation Dr, each asset Cr.</p>
          <Button loading={busy} onClick={postIt}>Post depreciation</Button>
        </div>
      )}
    </div>
  )
}

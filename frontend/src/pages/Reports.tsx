import { useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BookOpen, Calendar, Download, FileSpreadsheet, Landmark, Package, Scale, TrendingUp, Users } from 'lucide-react'
import { api } from '../lib/api'
import { date, drcr, fyStart, money, today, VOUCHER_LABEL, voucherPath } from '../lib/format'
import { Badge, Button, Card, Input, PageHeader, Spinner } from '../components/ui'

const REPORTS = [
  { to: '/reports/profit-loss', label: 'Profit & loss', text: 'Did I make money this year?', icon: TrendingUp },
  { to: '/reports/balance-sheet', label: 'Balance sheet', text: 'What I own and what I owe', icon: Scale },
  { to: '/reports/trial-balance', label: 'Trial balance', text: 'All account balances', icon: BookOpen },
  { to: '/reports/day-book', label: 'Day book', text: 'Every entry, day by day', icon: Calendar },
  { to: '/reports/outstanding?kind=receivable', label: 'Who owes me', text: 'Customer dues with overdue days', icon: Users },
  { to: '/reports/outstanding?kind=payable', label: 'Whom I owe', text: 'Supplier dues', icon: Users },
  { to: '/reports/stock', label: 'Stock summary', text: 'Quantity and value of each item', icon: Package },
  { to: '/gst', label: 'GST summary', text: 'Tax collected, paid and payable', icon: Landmark },
  { to: '/reports/register/sales', label: 'Sales register', text: 'Invoice-wise with tax breakup', icon: FileSpreadsheet },
  { to: '/reports/register/purchase', label: 'Purchase register', text: 'Bill-wise with tax breakup', icon: FileSpreadsheet },
]

export function ReportsHome() {
  return (
    <div>
      <PageHeader title="Reports" subtitle="Tap any report. All reports open for this financial year; change dates inside." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {REPORTS.map((r) => (
          <Link key={r.to} to={r.to}><Card className="flex h-full gap-3 p-4 hover:border-brand-300"><div className="rounded-xl bg-brand-50 p-2.5 text-brand-700"><r.icon className="size-5" /></div><div><p className="font-medium">{r.label}</p><p className="text-sm text-slate-500">{r.text}</p></div></Card></Link>
        ))}
      </div>
    </div>
  )
}

/** Date filter + export bar used by every report. */
function usePeriod(single = false) {
  const [from, setFrom] = useState(fyStart())
  const [to, setTo] = useState(today())
  const bar = (
    <div className="mb-4 flex flex-wrap items-end gap-2 no-print">
      {!single && <label className="text-xs text-slate-500">From<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="!h-9 !w-40" /></label>}
      <label className="text-xs text-slate-500">{single ? 'As on' : 'To'}<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="!h-9 !w-40" /></label>
    </div>
  )
  return { from, to, bar }
}

function exportCsv(name: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  a.download = `${name}.csv`
  a.click()
}

function Actions({ onCsv }: { onCsv?: () => void }) {
  return <>{onCsv && <Button variant="secondary" onClick={onCsv}><Download className="size-4" /> Excel (CSV)</Button>}<Button variant="secondary" onClick={() => window.print()}>Print / PDF</Button></>
}

function Section({ title, groups, total }: { title: string; groups: any[]; total: number }) {
  return (
    <Card className="p-4">
      <p className="mb-2 font-semibold">{title}</p>
      {groups.map((g) => (
        <details key={g.group} className="border-b border-slate-50 py-1.5" open>
          <summary className="flex cursor-pointer justify-between text-sm font-medium"><span>{g.group}</span><span className="num">{money(g.total)}</span></summary>
          {g.ledgers.map((l: any, i: number) => (
            <div key={i} className="flex justify-between py-0.5 pl-4 text-sm text-slate-600">
              {l.ledger_id ? <Link to={`/reports/ledger/${l.ledger_id}`} className="hover:text-brand-700">{l.ledger}</Link> : <span>{l.ledger}</span>}
              <span className="num">{money(l.amount)}</span>
            </div>
          ))}
        </details>
      ))}
      <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 font-semibold"><span>Total</span><span className="num">{money(total)}</span></div>
    </Card>
  )
}

type Group = { group: string; total: number; ledgers: { ledger_id: number | null; ledger: string; amount: number }[] }
type TRow = { label: string; amount: number; group?: Group; bold?: boolean }

/** Tally-style side-by-side statement. With annexure: groups only, details listed below as Annexure 1, 2… */
function TStatement({ left, right, leftTitle, rightTitle, annex }: { left: TRow[]; right: TRow[]; leftTitle: string; rightTitle: string; annex: boolean }) {
  const numbered: Group[] = []
  const ref = (g?: Group) => { if (!g || !g.ledgers.length) return null; numbered.push(g); return numbered.length }
  const side = (rows: TRow[]) => rows.map((r) => ({ ...r, annexNo: annex ? ref(r.group) : null }))
  const L = side(left), R = side(right)
  const total = (rows: TRow[]) => rows.reduce((a, r) => a + r.amount, 0)
  const Col = ({ rows, title }: { rows: ReturnType<typeof side>; title: string }) => (
    <div className="flex flex-col">
      <div className="flex justify-between bg-slate-50 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500"><span>{title}</span><span>Amount ₹</span></div>
      <div className="flex-1">
        {rows.map((r, i) => (
          <div key={i} className="border-t border-slate-100 px-4 py-2">
            <div className={`flex justify-between gap-3 text-sm ${r.bold ? 'font-semibold text-slate-900' : 'font-medium text-slate-800'}`}>
              <span>{r.label}{r.annexNo && <span className="ml-1.5 text-xs font-normal text-brand-700">(Annexure {r.annexNo})</span>}</span>
              <span className="num">{money(r.amount)}</span>
            </div>
            {!annex && r.group && r.group.ledgers.map((l, k) => (
              <div key={k} className="flex justify-between gap-3 py-0.5 pl-4 text-[13px] text-slate-500">
                {l.ledger_id ? <Link to={`/reports/ledger/${l.ledger_id}`} className="hover:text-brand-700">{l.ledger}</Link> : <span>{l.ledger}</span>}
                <span className="num">{money(l.amount)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="flex justify-between border-t-2 border-slate-300 bg-slate-50/70 px-4 py-3 font-bold text-slate-900"><span>Total</span><span className="num">{money(total(rows))}</span></div>
    </div>
  )
  return (
    <>
      <Card className="grid overflow-hidden md:grid-cols-2 md:divide-x md:divide-slate-200 print:grid-cols-2 print:divide-x">
        <Col rows={L} title={leftTitle} />
        <Col rows={R} title={rightTitle} />
      </Card>
      {annex && numbered.length > 0 && (
        <div className="mt-6 grid gap-4 md:grid-cols-2 print:grid-cols-2">
          {numbered.map((g, i) => (
            <Card key={i} className="p-4 break-inside-avoid">
              <p className="mb-2 text-sm font-semibold text-slate-900">Annexure {i + 1}: {g.group}</p>
              {g.ledgers.map((l, k) => (
                <div key={k} className="flex justify-between gap-3 border-t border-slate-50 py-1 text-[13px] text-slate-600">
                  {l.ledger_id ? <Link to={`/reports/ledger/${l.ledger_id}`} className="hover:text-brand-700">{l.ledger}</Link> : <span>{l.ledger}</span>}
                  <span className="num">{money(l.amount)}</span>
                </div>
              ))}
              <div className="mt-1 flex justify-between border-t border-slate-200 pt-1.5 text-sm font-semibold"><span>Total</span><span className="num">{money(g.total)}</span></div>
            </Card>
          ))}
        </div>
      )}
    </>
  )
}

function ViewToggle({ view, setView, annex, setAnnex }: { view: string; setView: (v: 'side' | 'list') => void; annex: boolean; setAnnex: (b: boolean) => void }) {
  return (
    <div className="no-print mb-4 flex flex-wrap items-center gap-3">
      <div className="flex gap-1 rounded-2xl bg-slate-100 p-1 text-sm">
        {([['side', 'Side by side (Tally style)'], ['list', 'Simple list']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setView(k)} className={`rounded-xl px-3 py-1.5 font-semibold transition ${view === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>{l}</button>
        ))}
      </div>
      {view === 'side' && <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={annex} onChange={(e) => setAnnex(e.target.checked)} className="size-4 accent-brand-700" /> Show details as annexure</label>}
    </div>
  )
}

const useStatementView = () => {
  const [view, setView] = useState<'side' | 'list'>(() => (localStorage.getItem('stmt-view') as 'side' | 'list') ?? 'side')
  const [annex, setAnnex] = useState(() => localStorage.getItem('stmt-annex') === '1')
  return { view, annex, setView: (v: 'side' | 'list') => { localStorage.setItem('stmt-view', v); setView(v) }, setAnnex: (b: boolean) => { localStorage.setItem('stmt-annex', b ? '1' : '0'); setAnnex(b) } }
}

export function ProfitLoss() {
  const { from, to, bar } = usePeriod()
  const { data } = useQuery({ queryKey: ['pl', from, to], queryFn: () => api('/reports/profit-loss', { query: { from, to } }) })
  const sum = (g: any[]) => g.reduce((s, x) => s + x.total, 0)
  const sv = useStatementView()
  const t = (gs: Group[]): TRow[] => gs.map((g) => ({ label: g.group, amount: g.total, group: g }))
  const gp = data?.gross_profit ?? 0, np = data?.net_profit ?? 0
  return (
    <div>
      <PageHeader title="Profit & loss" back="/reports" actions={<Actions />} />
      {bar}
      {!data ? <Spinner /> : (
        <>
          <Card className={`mb-4 p-5 ${np >= 0 ? 'bg-emerald-50' : 'bg-red-50'}`}>
            <p className="text-sm text-slate-600">{np >= 0 ? 'Net profit' : 'Net loss'} from {date(from)} to {date(to)}</p>
            <p className={`text-3xl font-bold num ${np >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>₹{money(Math.abs(np))}</p>
            <p className="text-sm text-slate-600">Gross {gp >= 0 ? 'profit' : 'loss'} ₹{money(Math.abs(gp))}</p>
          </Card>
          <ViewToggle {...sv} />
          {sv.view === 'side' ? (
            <>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Trading account</p>
              <TStatement annex={sv.annex} leftTitle="Particulars (Dr)" rightTitle="Particulars (Cr)"
                left={[{ label: 'Opening stock', amount: data.opening_stock }, ...t(data.direct_expense), ...(gp >= 0 ? [{ label: 'Gross profit c/o', amount: gp, bold: true }] : [])]}
                right={[...t(data.direct_income), { label: 'Closing stock', amount: data.closing_stock }, ...(gp < 0 ? [{ label: 'Gross loss c/o', amount: -gp, bold: true }] : [])]} />
              <p className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-slate-500">Profit & loss account</p>
              <TStatement annex={sv.annex} leftTitle="Particulars (Dr)" rightTitle="Particulars (Cr)"
                left={[...(gp < 0 ? [{ label: 'Gross loss b/f', amount: -gp, bold: true }] : []), ...t(data.indirect_expense), ...(np >= 0 ? [{ label: 'Net profit', amount: np, bold: true }] : [])]}
                right={[...(gp >= 0 ? [{ label: 'Gross profit b/f', amount: gp, bold: true }] : []), ...t(data.indirect_income), ...(np < 0 ? [{ label: 'Net loss', amount: -np, bold: true }] : [])]} />
            </>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              <Section title="Sales & direct income" groups={[...data.direct_income, { group: 'Closing stock', total: data.closing_stock, ledgers: [] }]} total={sum(data.direct_income) + data.closing_stock} />
              <Section title="Purchases & direct expenses" groups={[{ group: 'Opening stock', total: data.opening_stock, ledgers: [] }, ...data.direct_expense]} total={sum(data.direct_expense) + data.opening_stock} />
              <Section title="Other income" groups={data.indirect_income} total={sum(data.indirect_income)} />
              <Section title="Other expenses" groups={data.indirect_expense} total={sum(data.indirect_expense)} />
            </div>
          )}
        </>
      )}
    </div>
  )
}

export function BalanceSheet() {
  const { to, bar } = usePeriod(true)
  const { data } = useQuery({ queryKey: ['bs', to], queryFn: () => api('/reports/balance-sheet', { query: { to } }) })
  const sv = useStatementView()
  const t = (gs: Group[]): TRow[] => gs.map((g) => ({ label: g.group, amount: g.total, group: g }))
  return (
    <div>
      <PageHeader title="Balance sheet" subtitle={`As on ${date(to)}`} back="/reports" actions={<Actions />} />
      {bar}
      {!data ? <Spinner /> : (
        <>
          <ViewToggle {...sv} />
          {sv.view === 'side' ? (
            <TStatement annex={sv.annex} leftTitle="Liabilities & capital" rightTitle="Assets" left={t(data.liabilities)} right={t(data.assets)} />
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              <Section title="Liabilities & capital (what I owe)" groups={data.liabilities} total={data.total_liabilities} />
              <Section title="Assets (what I own)" groups={data.assets} total={data.total_assets} />
            </div>
          )}
        </>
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

export function LedgerReport() {
  const { id } = useParams()
  const { from, to, bar } = usePeriod()
  const { data } = useQuery({ queryKey: ['ledger-report', id, from, to], queryFn: () => api(`/reports/ledger/${id}`, { query: { from, to } }) })
  const csv = () => exportCsv(`ledger-${data.ledger.name}`, [['Date', 'Type', 'Number', 'Particulars', 'Debit', 'Credit', 'Balance'], ...data.rows.map((r: any) => [r.date, VOUCHER_LABEL[r.type], r.number, r.particulars, r.debit, r.credit, r.balance])])
  return (
    <div>
      <PageHeader title={data?.ledger.name ?? 'Account statement'} subtitle={data ? `${date(from)} to ${date(to)}` : ''} back="/reports" actions={data && <Actions onCsv={csv} />} />
      {bar}
      {!data ? <Spinner /> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-3"><p className="text-xs text-slate-500">Opening</p><p className="font-semibold num">{drcr(data.opening)}</p></Card>
            <Card className="p-3"><p className="text-xs text-slate-500">Debit</p><p className="font-semibold num">{money(data.total_debit)}</p></Card>
            <Card className="p-3"><p className="text-xs text-slate-500">Credit</p><p className="font-semibold num">{money(data.total_credit)}</p></Card>
            <Card className="p-3"><p className="text-xs text-slate-500">Closing</p><p className="font-semibold num">{drcr(data.closing)}</p></Card>
          </div>
          <Table head={<tr><th className="px-4 py-2">Date</th><th>Particulars</th><th>Entry</th><th className="text-right">Debit</th><th className="text-right">Credit</th><th className="px-4 text-right">Balance</th></tr>}>
            {data.rows.map((r: any, i: number) => (
              <tr key={i} className="border-b border-slate-50 hover:bg-slate-50">
                <td className="px-4 py-2">{date(r.date)}</td><td>{r.particulars}</td>
                <td><Link to={`/${voucherPath(r.type)}/${r.voucher_id}`} className="text-brand-700">{r.number}</Link></td>
                <td className="text-right num">{r.debit ? money(r.debit) : ''}</td><td className="text-right num">{r.credit ? money(r.credit) : ''}</td><td className="px-4 text-right num">{drcr(r.balance)}</td>
              </tr>
            ))}
          </Table>
        </>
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
  const csv = () => exportCsv('stock', [['Item', 'Opening', 'In', 'Out', 'Closing', 'Rate', 'Value'], ...data.map((r: any) => [r.name, r.opening_qty, r.inward, r.outward, r.closing_qty, r.rate, r.value])])
  return (
    <div>
      <PageHeader title="Stock summary" subtitle={`As on ${date(to)} · weighted average cost`} back="/reports" actions={data && <Actions onCsv={csv} />} />
      {bar}
      {!data ? <Spinner /> : (
        <Table head={<tr><th className="px-4 py-2">Item</th><th className="text-right">Opening</th><th className="text-right">In</th><th className="text-right">Out</th><th className="text-right">Closing</th><th className="px-4 text-right">Value ₹</th></tr>}
          foot={<tr><td className="px-4 py-2">Total</td><td colSpan={4} /><td className="px-4 text-right num">{money(data.reduce((s: number, r: any) => s + r.value, 0))}</td></tr>}>
          {data.map((r: any) => (
            <tr key={r.item_id} className="border-b border-slate-50">
              <td className="px-4 py-2">{r.name} {r.low && <Badge tone="red">Low</Badge>}</td><td className="text-right num">{r.opening_qty}</td><td className="text-right num">{r.inward}</td><td className="text-right num">{r.outward}</td>
              <td className="text-right font-medium num">{r.closing_qty} {r.unit}</td><td className="px-4 text-right num">{money(r.value)}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  )
}

export function Outstanding() {
  const [params] = useSearchParams()
  const kind = params.get('kind') === 'payable' ? 'payable' : 'receivable'
  const { to, bar } = usePeriod(true)
  const { data } = useQuery({ queryKey: ['outstanding', kind, to], queryFn: () => api(`/reports/outstanding/${kind}`, { query: { to } }) })
  return (
    <div>
      <PageHeader title={kind === 'receivable' ? 'Who owes me' : 'Whom I owe'} back="/reports" actions={<Actions />} />
      {bar}
      {!data ? <Spinner /> : (
        <Table head={<tr><th className="px-4 py-2">Party</th><th>Phone</th><th>Overdue</th><th className="px-4 text-right">Amount ₹</th></tr>}
          foot={<tr><td className="px-4 py-2">Total</td><td colSpan={2} /><td className="px-4 text-right num">{money(data.reduce((s: number, r: any) => s + r.balance, 0))}</td></tr>}>
          {data.map((r: any) => (
            <tr key={r.ledger_id} className="border-b border-slate-50">
              <td className="px-4 py-2"><Link to={`/reports/ledger/${r.ledger_id}`} className="text-brand-700">{r.name}</Link></td>
              <td>{r.phone && <a href={`https://wa.me/${r.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Namaste, a payment of ₹${money(r.balance)} is pending. Kindly arrange. Thank you.`)}`} target="_blank" className="text-emerald-700">{r.phone} · Remind</a>}</td>
              <td>{r.overdue_days > 0 ? <Badge tone={r.overdue_days > 45 ? 'red' : 'amber'}>{r.overdue_days} days</Badge> : <Badge tone="green">Not due</Badge>}</td>
              <td className="px-4 text-right num">{money(r.balance)}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  )
}

export function Register() {
  const { type = 'sales' } = useParams()
  const { from, to, bar } = usePeriod()
  const { data } = useQuery({ queryKey: ['register', type, from, to], queryFn: () => api(`/reports/register/${type}`, { query: { from, to } }) })
  const csv = () => exportCsv(`${type}-register`, [['Date', 'Number', 'Party', 'GSTIN', 'Place of supply', 'Taxable', 'CGST', 'SGST', 'IGST', 'Cess', 'Total', 'Status'],
    ...data.map((v: any) => [v.date, v.number, v.party_name, v.party_gstin ?? '', v.place_of_supply ?? '', v.taxable_amount, v.cgst, v.sgst, v.igst, v.cess, v.total, v.status])])
  return (
    <div>
      <PageHeader title={`${VOUCHER_LABEL[type] ?? type} register`} back="/reports" actions={data && <Actions onCsv={csv} />} />
      {bar}
      {!data ? <Spinner /> : (
        <Table head={<tr><th className="px-4 py-2">Date</th><th>Number</th><th>Party</th><th>GSTIN</th><th className="text-right">Taxable</th><th className="text-right">Tax</th><th className="px-4 text-right">Total</th></tr>}>
          {data.map((v: any) => (
            <tr key={v.id} className={`border-b border-slate-50 ${v.status === 'cancelled' ? 'text-slate-400 line-through' : ''}`}>
              <td className="px-4 py-2">{date(v.date)}</td><td><Link to={`/${voucherPath(v.type)}/${v.id}`} className="text-brand-700">{v.number}</Link></td><td>{v.party_name}</td><td>{v.party_gstin}</td>
              <td className="text-right num">{money(v.taxable_amount)}</td><td className="text-right num">{money(Number(v.cgst) + Number(v.sgst) + Number(v.igst) + Number(v.cess))}</td><td className="px-4 text-right num">{money(v.total)}</td>
            </tr>
          ))}
        </Table>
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
      <PageHeader title="GST summary" subtitle="Working for GSTR-1 and GSTR-3B. Review before filing." actions={<Actions />} />
      {bar}
      {!data ? <Spinner /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {(['cgst', 'sgst', 'igst', 'cess'] as const).map((h) => <Card key={h} className="p-3"><p className="text-xs uppercase text-slate-500">{h} payable</p><p className="font-semibold num">{money(data.net_payable[h])}</p></Card>)}
            <Card className={`p-3 ${net > 0 ? 'bg-amber-50' : 'bg-emerald-50'}`}><p className="text-xs uppercase text-slate-500">{net > 0 ? 'Net to pay' : 'Credit carried'}</p><p className="font-semibold num">₹{money(Math.abs(net))}</p></Card>
          </div>
          <div><p className="mb-2 font-semibold">Outward supplies (sales minus returns)</p>{side('GST rate', data.outward)}</div>
          <div><p className="mb-2 font-semibold">Inward supplies / ITC (purchases minus returns)</p>{side('GST rate', data.inward)}</div>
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


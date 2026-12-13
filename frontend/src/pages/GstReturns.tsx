import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, BookOpen, Calendar, CloudDownload, Download, Trash2, Upload } from 'lucide-react'
import { api, del, upload } from '../lib/api'
import { date, fyStart, money, voucherPath } from '../lib/format'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, SearchInput, Spinner } from '../components/ui'
import { monthRange, useGstMonth } from './Gstr1'
import { exportCsv } from './Reports'
import { GstDrill, type DrillTarget } from '../components/GstDrill'

const HEADS = ['igst', 'cgst', 'sgst', 'cess'] as const
type Tax = { txval?: number; igst: number; cgst: number; sgst: number; cess: number }

const when = (iso?: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()} ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
}

/** Small label saying where the numbers come from: the user's books or the GST portal. */
export function SourceTag({ portal, children }: { portal?: boolean; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${portal ? 'bg-sky-50 text-sky-800 ring-1 ring-sky-200' : 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'}`}>
      {portal ? <CloudDownload className="size-3.5" /> : <BookOpen className="size-3.5" />}{children}
    </span>
  )
}



/**
 * Tax period for GSTR-3B and RCM: a month, or any range picked with Alt+F2 (or F2),
 * e.g. 01-04-2026 to 30-09-2026 for a half year.
 */
function useGstPeriod() {
  const [month, setMonthRaw] = useGstMonth()
  const [range, setRange] = useState<{ from: string; to: string } | null>(null)
  const m = monthRange(month)
  const from = range?.from ?? m.from, to = range?.to ?? m.to
  const [ask, setAsk] = useState(false)
  const [d1, setD1] = useState(from)
  const [d2, setD2] = useState(to)
  const open = () => { setD1(from); setD2(to); setAsk(true) }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F2' && !e.ctrlKey) { e.preventDefault(); setD1(from); setD2(to); setAsk(true) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [from, to])
  const setMonth = (v: string) => { setRange(null); setMonthRaw(v) }
  const bad = !!d1 && !!d2 && d1 > d2
  const apply = () => { if (!d1 || !d2 || bad) return; setRange({ from: d1, to: d2 }); setAsk(false) }
  const fy = fyStart(to)
  const fyEnd = `${Number(fy.slice(0, 4)) + 1}-03-31`
  const q = (a: string, b: string) => () => { setD1(a); setD2(b) }
  const y = fy.slice(0, 4), y1 = String(Number(y) + 1)
  const quick: [string, () => void][] = [
    ['This month', q(m.from, m.to)], ['Apr-Jun', q(`${y}-04-01`, `${y}-06-30`)], ['Jul-Sep', q(`${y}-07-01`, `${y}-09-30`)],
    ['Oct-Dec', q(`${y}-10-01`, `${y}-12-31`)], ['Jan-Mar', q(`${y1}-01-01`, `${y1}-03-31`)], ['Apr-Sep (half year)', q(`${y}-04-01`, `${y}-09-30`)], ['Full year', q(fy, fyEnd)],
  ]
  const bar = (actions?: ReactNode) => (
    <div className="no-print mb-4 flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-xs text-slate-500">Tax period (month)<Input type="month" value={range ? '' : month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="!h-9 !w-44" /></label>
      <button type="button" onClick={open} className="flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50" title="Pick any period (Alt+F2)"><Calendar className="size-3.5" /> Period <kbd className="rounded bg-slate-100 px-1 font-mono text-[10px]">Alt+F2</kbd></button>
      {range && <span className="flex h-9 items-center gap-2 rounded-xl bg-brand-50 px-3 text-xs font-semibold text-brand-800">{date(from)} to {date(to)}<button type="button" onClick={() => setRange(null)} className="font-medium text-brand-700 underline">Back to month</button></span>}
      <div className="ml-auto flex flex-wrap gap-2">{actions}</div>
      <Modal open={ask} onClose={() => setAsk(false)} title="Change period">
        <form onSubmit={(e) => { e.preventDefault(); apply() }} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Starting date"><Input type="date" value={d1} onChange={(e) => { setD1(e.target.value); if (e.target.value > d2) setD2(e.target.value) }} autoFocus /></Field>
            <Field label="Ending date" error={bad ? 'Ending date is before the starting date.' : undefined}><Input type="date" value={d2} onChange={(e) => setD2(e.target.value)} /></Field>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">{quick.map(([l, f]) => <button key={l} type="button" onClick={f} className="rounded-lg px-2.5 py-1 font-medium text-brand-700 ring-1 ring-slate-200 hover:bg-slate-50">{l}</button>)}</div>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setAsk(false)}>Cancel</Button><Button type="submit" disabled={bad}>Show</Button></div>
        </form>
      </Modal>
    </div>
  )
  return { month, from, to, range, bar, label: range ? `${date(from)} to ${date(to)}` : month }
}

const TAP = 'cursor-pointer hover:bg-brand-50/60 [&_td.num]:underline [&_td.num]:decoration-dotted [&_td.num]:underline-offset-2'
const hasAmt = (r: Tax) => [r.txval ?? 0, r.igst, r.cgst, r.sgst, r.cess].some((x) => Math.abs(Number(x)) >= 0.01)

function TaxTable({ title, note, rows, total, cols = HEADS, onTap }: { title: string; note?: string; rows: [string, string, Tax, string?][]; total?: [string, Tax]; cols?: readonly string[]; onTap?: (key: string, label: string) => void }) {
  const showTx = rows.some(([, , r]) => r.txval !== undefined)
  return (
    <Card className="overflow-x-auto">
      <div className="border-b border-slate-100 px-4 py-2.5"><p className="font-semibold text-slate-900">{title}</p>{note && <p className="text-xs text-slate-500">{note}</p>}</div>
      <table className="w-full min-w-[640px] text-[13px]">
        <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
          <tr><th className="w-12 px-4 py-2 text-left">No.</th><th className="text-left">Details</th>{showTx && <th className="px-2 text-right">Taxable ₹</th>}{cols.map((h) => <th key={h} className="px-2 text-right last:pr-4">{h.toUpperCase()}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([no, label, r, key]) => (
            <tr key={no + label} onClick={() => key && onTap && hasAmt(r) && onTap(key, `${no} ${label}`)} title={key && onTap && hasAmt(r) ? 'Tap to see the bills' : undefined}
              className={`border-t border-slate-100 ${key && onTap && hasAmt(r) ? TAP : ''}`}><td className="px-4 py-2 text-slate-500">{no}</td><td>{label}</td>{showTx && <td className="px-2 text-right num">{money(r.txval)}</td>}{cols.map((h) => <td key={h} className="px-2 text-right num last:pr-4">{money((r as any)[h])}</td>)}</tr>
          ))}
          {total && <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold"><td className="px-4 py-2" /><td>{total[0]}</td>{showTx && <td className="px-2 text-right num">{total[1].txval !== undefined ? money(total[1].txval) : ''}</td>}{cols.map((h) => <td key={h} className="px-2 text-right num last:pr-4">{money((total[1] as any)[h])}</td>)}</tr>}
        </tbody>
      </table>
    </Card>
  )
}

/** RCM accounts used in payment / journal entries: no GST rate there, so no RCM tax. Tell the user how to fix it. */
function RcmOutside({ rows }: { rows?: { ledger_id: number; name: string; amount: number; entries: number }[] }) {
  if (!rows?.length) return null
  return (
    <Card className="border-amber-200 bg-amber-50/70 p-3 text-sm text-amber-900">
      <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="size-4" /> RCM rate missing: these expenses are not in the RCM tax</p>
      <ul className="mt-1 list-disc pl-5">{rows.map((r) => <li key={r.ledger_id}><Link to={`/reports/ledger/${r.ledger_id}`} className="underline">{r.name}</Link>: ₹{money(r.amount)} in {r.entries} payment / journal {r.entries === 1 ? 'entry' : 'entries'}</li>)}</ul>
      <p className="mt-1 text-[12.5px]">These accounts have RCM ticked but no RCM GST rate. Open the account (click its name, then Edit) and pick the rate (5%, 12%, 18%...). The tax then comes into GSTR-3B by itself.</p>
    </Card>
  )
}

/** Purchase lines on an RCM account saved without the tick: show them so the user can open and tick. */
function RcmUnticked({ rows }: { rows?: { voucher_id: number; type: string; number: string; date: string; description: string; account: string; txval: number }[] }) {
  if (!rows?.length) return null
  return (
    <Card className="border-amber-200 bg-amber-50/70 p-3 text-sm text-amber-900">
      <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="size-4" /> {rows.length} purchase {rows.length === 1 ? 'line is' : 'lines are'} on an RCM account but not ticked "RCM applies"</p>
      <ul className="mt-1 list-disc pl-5">{rows.slice(0, 10).map((r, i) => <li key={i}><Link to={`/${voucherPath(r.type)}/${r.voucher_id}/edit`} className="font-medium underline">{r.number}</Link> · {date(r.date)} · {r.description} ({r.account}) ₹{money(r.txval)}</li>)}</ul>
      {rows.length > 10 && <p className="text-xs">…and {rows.length - 10} more.</p>}
      <p className="mt-1 text-[12.5px]">These are not in the RCM tax. If RCM applies, open the bill, tick "RCM applies" on the line and save. If it does not apply, leave it.</p>
    </Card>
  )
}

export function Gstr3b() {
  const { month, from, to, range, bar, label } = useGstPeriod()
  const [drill, setDrill] = useState<DrillTarget | null>(null)
  const tap = (key: string, title: string) => setDrill({ ret: 'gstr3b', key, title: `GSTR-3B ${title}` })
  const { data, error } = useQuery({ queryKey: ['gstr3b', from, to], queryFn: () => api('/reports/gstr3b', { query: { from, to } }) })
  const twoA = useQuery({ queryKey: ['gstr2a', month], queryFn: () => api('/reports/gstr2a', { query: { period: month } }), enabled: !range })
  const s = data?.s3_1
  const pay = data?.payment
  const cash = pay ? HEADS.reduce((t, h) => t + pay[h].total_cash, 0) : 0
  // total liability = tax on own sales (3.1 a+b) + reverse charge tax (3.1 d)
  const due = (h: string) => pay[h].liability + pay[h].rcm_cash
  const csv = () => {
    if (!data) return
    const r = (no: string, l: string, x: Tax) => [no, l, x.txval ?? '', x.igst, x.cgst, x.sgst, x.cess]
    exportCsv(`GSTR-3B-${label}`, [['Table', 'Details', 'Taxable', 'IGST', 'CGST', 'SGST', 'Cess'],
      r('3.1(a)', 'Outward taxable supplies', s.a), r('3.1(b)', 'Zero rated (export, SEZ)', s.b), r('3.1(c)', 'Nil rated / exempt', s.c), r('3.1(d)', 'Inward supplies on reverse charge', s.d), r('3.1(e)', 'Non-GST outward', s.e),
      ...data.s3_2.map((x: any) => ['3.2', `Unregistered: ${x.state}`, x.txval, x.igst, '', '', '']),
      r('4A(1)', 'Import of goods', data.itc.import_goods), r('4A(2)', 'Import of services', data.itc.import_services), r('4A(3)', 'Reverse charge (RCM)', data.itc.rcm), r('4A(5)', 'All other ITC', data.itc.other),
      r('4B', 'ITC reversed', data.itc_reversed), r('4C', 'Net ITC available', data.itc_net),
      ['6.1', 'Tax payable (incl. RCM)', '', ...HEADS.map((h) => due(h))], ['6.1', 'of which RCM', '', ...HEADS.map((h) => pay[h].rcm_cash)], ['6.1', 'Paid through ITC', '', ...HEADS.map((h) => pay[h].paid_by_itc)], ['6.1', 'Paid in cash (incl. RCM)', '', ...HEADS.map((h) => pay[h].total_cash)]])
  }
  return (
    <div>
      <PageHeader title="GSTR-3B" subtitle="Monthly summary return: tax on sales, input credit and what you pay" back="/gst" />
      {bar(<><Link to="/gst/gstr2a"><Button variant="secondary">GSTR-2A</Button></Link><Button variant="secondary" disabled={!data} onClick={csv}><Download className="size-4" /> Excel (CSV)</Button><Button variant="secondary" onClick={() => window.print()}>Print / PDF</Button></>)}
      <ErrorBox error={error} />
      {!data ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <SourceTag>Calculated from your books · {label}</SourceTag>
            {range ? null : twoA.data?.source
              ? <SourceTag portal>GSTR-2A uploaded {when(twoA.data.source.uploaded_at)}</SourceTag>
              : <span>Portal data (GSTR-2A) not uploaded for this month. <Link to="/gst/gstr2a" className="text-brand-700 underline">Upload it</Link> to check your input credit.</span>}
          </div>
          {data.no_credit && <Card className="border-amber-200 bg-amber-50/60 p-3 text-sm text-amber-900">Your business is not a regular GST dealer (composition or unregistered), so input credit is not claimed.</Card>}
          <p className="no-print text-xs text-slate-500">Tap any amount below to see its bills, party-wise or rate-wise.</p>
          <RcmUnticked rows={data.unticked} />
          <RcmOutside rows={data.rcm_outside} />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">Total tax liability</p><p className="font-semibold num">₹{money(HEADS.reduce((t, h) => t + due(h), 0))}</p><p className="text-[11px] text-slate-500">Sales ₹{money(HEADS.reduce((t, h) => t + pay[h].liability, 0))} + RCM ₹{money(HEADS.reduce((t, h) => t + pay[h].rcm_cash, 0))}</p></Card>
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">Input credit (ITC)</p><p className="font-semibold num">₹{money(HEADS.reduce((t, h) => t + data.itc_net[h], 0))}</p></Card>
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">RCM liability (cash)</p><p className="font-semibold num">₹{money(HEADS.reduce((t, h) => t + pay[h].rcm_cash, 0))}</p></Card>
            <Card className={`p-3 ${cash > 0 ? 'bg-amber-50' : 'bg-emerald-50'}`}><p className="text-xs uppercase text-slate-500">Net payable in cash</p><p className="font-semibold num">₹{money(cash)}</p></Card>
          </div>
          <TaxTable title="3.1 Outward supplies and inward supplies on reverse charge" rows={[
            ['(a)', 'Outward taxable supplies (other than zero rated, nil and exempt)', s.a, '3.1a'], ['(b)', 'Outward zero rated supplies (export, SEZ)', s.b, '3.1b'], ['(c)', 'Other outward supplies (nil rated, exempt)', s.c, '3.1c'],
            ['(d)', 'Inward supplies liable to reverse charge (RCM)', s.d, '3.1d'], ['(e)', 'Non-GST outward supplies', s.e, '3.1e']]} onTap={(k, l) => tap(k, `3.1${l}`)} />
          <Card className="overflow-x-auto">
            <div className="border-b border-slate-100 px-4 py-2.5"><p className="font-semibold text-slate-900">3.2 Inter-state supplies to unregistered persons</p><p className="text-xs text-slate-500">Place of supply (state) wise, part of 3.1 (a)</p></div>
            <table className="w-full min-w-[480px] text-[13px]">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">Place of supply</th><th className="px-2 text-right">Taxable ₹</th><th className="px-4 text-right">IGST</th></tr></thead>
              <tbody>
                {data.s3_2.map((x: any) => <tr key={x.pos} onClick={() => tap('3.2', '3.2 Inter-state supplies to unregistered persons')} title="Tap to see the bills" className={`border-t border-slate-100 ${TAP}`}><td className="px-4 py-2">{x.pos} - {x.state}</td><td className="px-2 text-right num">{money(x.txval)}</td><td className="px-4 text-right num">{money(x.igst)}</td></tr>)}
                {data.s3_2.length === 0 && <tr><td colSpan={3} className="px-4 py-4 text-center text-slate-500">None this month</td></tr>}
              </tbody>
            </table>
          </Card>
          <TaxTable title="4. Eligible input tax credit (ITC)" note="From purchase bills in your books. Compare with GSTR-2A before claiming. Tap an amount to see its bills." rows={[
            ['A(1)', 'Import of goods', data.itc.import_goods, '4a1'], ['A(2)', 'Import of services', data.itc.import_services, '4a2'], ['A(3)', 'Inward supplies on reverse charge (RCM)', data.itc.rcm, '4a3'],
            ['A(4)', 'From ISD', data.itc.isd], ['A(5)', 'All other ITC', data.itc.other, '4a5'], ['B', 'ITC reversed (enter on the portal if any)', data.itc_reversed]]} onTap={(k, l) => tap(k, `4${l}`)}
            total={['C. Net ITC available (A − B)', data.itc_net]} />
          <Card className="overflow-x-auto">
            <div className="border-b border-slate-100 px-4 py-2.5"><p className="font-semibold text-slate-900">5. Exempt, nil rated and non-GST inward supplies</p></div>
            <table className="w-full min-w-[420px] text-[13px]">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">Nature</th><th className="px-2 text-right">Inter-state ₹</th><th className="px-4 text-right">Intra-state ₹</th></tr></thead>
              <tbody>
                <tr onClick={() => tap('5nil', '5 Exempt and nil rated inward supplies')} className={`border-t border-slate-100 ${TAP}`}><td className="px-4 py-2">Composition, exempt, nil rated</td><td className="px-2 text-right num">{money(data.s5.nil_exempt.inter)}</td><td className="px-4 text-right num">{money(data.s5.nil_exempt.intra)}</td></tr>
                <tr onClick={() => tap('5ngst', '5 Non-GST inward supplies')} className={`border-t border-slate-100 ${TAP}`}><td className="px-4 py-2">Non-GST supply</td><td className="px-2 text-right num">{money(data.s5.non_gst.inter)}</td><td className="px-4 text-right num">{money(data.s5.non_gst.intra)}</td></tr>
              </tbody>
            </table>
          </Card>
          <Card className="overflow-x-auto">
            <div className="border-b border-slate-100 px-4 py-2.5"><p className="font-semibold text-slate-900">6.1 Payment of tax</p><p className="text-xs text-slate-500">Credit is used in the legal order (IGST first). Reverse charge tax is always paid in cash.</p></div>
            <table className="w-full min-w-[860px] text-[13px]">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">Tax</th><th className="px-2 text-right">Payable (sales)</th><th className="px-2 text-right">Payable (RCM)</th><th className="px-2 text-right">Total payable</th><th className="px-2 text-right">Paid by ITC</th><th className="px-2 text-right">Cash (sales)</th><th className="px-2 text-right">Cash (RCM)</th><th className="px-2 text-right">Total cash</th><th className="px-4 text-right">Credit left</th></tr></thead>
              <tbody>
                {HEADS.map((h) => <tr key={h} className="border-t border-slate-100"><td className="px-4 py-2 font-medium uppercase">{h}</td><td className="px-2 text-right num">{money(pay[h].liability)}</td><td className="px-2 text-right num">{money(pay[h].rcm_cash)}</td><td className="px-2 text-right num font-semibold">{money(due(h))}</td><td className="px-2 text-right num">{money(pay[h].paid_by_itc)}</td><td className="px-2 text-right num">{money(pay[h].cash)}</td><td className="px-2 text-right num">{money(pay[h].rcm_cash)}</td><td className="px-2 text-right num font-semibold">{money(pay[h].total_cash)}</td><td className="px-4 text-right num">{money(pay[h].credit_left)}</td></tr>)}
              </tbody>
            </table>
          </Card>
          <p className="text-xs text-slate-500">These figures are worked out from the entries in ClearTally. The GST portal is not contacted. Check with your CA before filing.</p>
        </div>
      )}
      <GstDrill target={drill} from={from} to={to} onClose={() => setDrill(null)} />
    </div>
  )
}

const STATUS: Record<string, { label: string; tone: 'green' | 'amber' | 'red' | 'blue' | 'slate'; help: string }> = {
  matched: { label: 'Matched', tone: 'green', help: 'Same bill on the portal and in your books' },
  different: { label: 'Amount differs', tone: 'amber', help: 'Bill found in both, but the amount or tax is different' },
  not_in_books: { label: 'Not in books', tone: 'red', help: 'Supplier reported it, you have not entered it' },
  other_month: { label: 'In another month', tone: 'blue', help: 'You entered it in a different month' },
  not_in_portal: { label: 'Not on portal', tone: 'red', help: 'In your books, but the supplier has not reported it' },
  in_books: { label: 'In books', tone: 'slate', help: 'Purchase with GST in your books. Upload the portal file to check it against the supplier.' },
}

export function Gstr2a() {
  const { month, from, to, range, bar, label } = useGstPeriod()
  const qc = useQueryClient()
  const { data, error: loadError } = useQuery({ queryKey: ['gstr2a', month, range ? from : '', range ? to : ''], queryFn: () => api('/reports/gstr2a', { query: range ? { from, to } : { period: month } }) })
  const [drill, setDrill] = useState<DrillTarget | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [warning, setWarning] = useState('')
  const [busy, setBusy] = useState('')
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const send = async (f?: File | null) => {
    if (!f) return
    setBusy('up'); setError(null); setWarning('')
    const form = new FormData()
    form.append('period', month); form.append('file', f)
    try {
      const res = await upload('/reports/gstr2a', form)
      setWarning(res.warning ?? '')
      qc.setQueryData(['gstr2a', month, '', ''], res); qc.invalidateQueries({ queryKey: ['gstr3b'] })
    } catch (e) { setError(e) } finally { setBusy(''); if (fileRef.current) fileRef.current.value = '' }
  }
  const remove = async () => {
    setBusy('del'); setError(null)
    try { await del(`/reports/gstr2a?period=${month}`); qc.invalidateQueries({ queryKey: ['gstr2a', month] }) } catch (e) { setError(e) } finally { setBusy('') }
  }

  const rows = useMemo(() => {
    const all = (data?.rows ?? []) as any[]
    const s = q.trim().toLowerCase()
    return all.filter((r) => (filter === 'all' || r.status === filter) && (!s || [r.portal?.gstin, r.portal?.name, r.portal?.number, r.books?.supplier, r.books?.gstin, r.books?.number, r.books?.ref].some((x) => x && String(x).toLowerCase().includes(s))))
  }, [data, filter, q])

  const csv = () => exportCsv(`GSTR-2A-${label}`, [['Status', 'Supplier GSTIN', 'Supplier', 'Portal bill no.', 'Portal date', 'Portal taxable', 'Portal tax', 'Books no.', 'Books date', 'Books taxable', 'Books tax'],
    ...rows.map((r) => [STATUS[r.status]?.label ?? r.status, r.portal?.gstin ?? r.books?.gstin ?? '', r.portal?.name ?? r.books?.supplier ?? '', r.portal?.number ?? '', r.portal?.date ? date(r.portal.date) : '', r.portal?.txval ?? '', r.portal?.tax ?? '', r.books ? (r.books.ref || r.books.number) : '', r.books ? date(r.books.date) : '', r.books?.txval ?? '', r.books?.tax ?? ''])])

  const counts = data?.counts ?? {}
  return (
    <div>
      <PageHeader title="GSTR-2A" subtitle="Purchases with GST in your books, and what your suppliers reported on the GST portal" back="/gst" />
      {bar(<>
        <input ref={fileRef} type="file" accept=".json,.zip,application/json,application/zip" className="hidden" onChange={(e) => send(e.target.files?.[0])} />
        {!range && <Button loading={busy === 'up'} onClick={() => fileRef.current?.click()}><Upload className="size-4" /> {data?.source ? 'Upload again' : 'Upload portal file'}</Button>}
        {data?.source && !range && <Button variant="secondary" loading={busy === 'del'} onClick={remove}><Trash2 className="size-4" /> Remove</Button>}
        <Button variant="secondary" disabled={!rows.length} onClick={csv}><Download className="size-4" /> Excel (CSV)</Button>
        <Button variant="secondary" onClick={() => window.print()}>Print / PDF</Button>
      </>)}
      {error ? (
        <Card className="mb-4 border-red-200 bg-red-50/70 p-3 text-sm text-red-800"><p className="flex items-center gap-2 font-semibold"><AlertTriangle className="size-4" /> Could not read the portal file</p><ErrorBox error={error} /></Card>
      ) : null}
      <ErrorBox error={loadError} />
      {warning && <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">{warning}</div>}
      {!data ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            {data.source ? <SourceTag portal>From GST portal: GSTR-2A · {data.source.file} · uploaded {when(data.source.uploaded_at)}</SourceTag> : <SourceTag portal>Portal data: not uploaded</SourceTag>}
            <SourceTag>Your books: {data.books_count} purchase entries</SourceTag>
          </div>
          {!data.source && !range && (
            <Card className="p-4 text-sm text-slate-700">
              <p className="mb-2 font-semibold text-slate-900">How to get the file (free, from the GST portal)</p>
              <ol className="list-decimal space-y-1 pl-5">
                <li>Log in at gst.gov.in and open <b>Services &gt; Returns &gt; Returns Dashboard</b>.</li>
                <li>Pick the financial year and the month, then click <b>Search</b>.</li>
                <li>Under <b>GSTR-2A</b> click <b>Download</b>, then <b>Generate JSON</b> and save the file.</li>
                <li>Upload that JSON (or the ZIP) here. ClearTally matches each supplier bill with your purchase entries.</li>
              </ol>
            </Card>
          )}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">ITC as per portal</p><p className="font-semibold num">₹{money(data.portal_tax)}</p></Card>
            <button type="button" onClick={() => setDrill({ ret: 'gstr2a', key: 'books', title: 'GSTR-2A · ITC as per your books' })} title="Tap to see the bills" className="text-left">
              <Card className="h-full p-3 transition hover:ring-2 hover:ring-brand-200"><p className="text-xs uppercase text-slate-500">ITC as per books</p><p className="font-semibold num underline decoration-dotted underline-offset-2">₹{money(data.books_tax)}</p><p className="text-[11px] text-brand-700">Tap to see bills</p></Card>
            </button>
            <Card className={`p-3 ${Math.abs(data.portal_tax - data.books_tax) > 1 ? 'bg-amber-50' : 'bg-emerald-50'}`}><p className="text-xs uppercase text-slate-500">Difference</p><p className="font-semibold num">{data.books_tax - data.portal_tax < 0 ? "−" : ""}₹{money(Math.abs(data.books_tax - data.portal_tax))}</p></Card>
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">Bills matched</p><p className="font-semibold num">{counts.matched ?? 0} / {(data.rows ?? []).length}</p></Card>
          </div>
          <div className="no-print flex flex-wrap items-center gap-2">
            {[['all', 'All', (data.rows ?? []).length], ...Object.entries(STATUS).filter(([k]) => (k === 'in_books' ? !data.source : !!data.source) || (counts[k] ?? 0) > 0).map(([k, v]) => [k, v.label, counts[k] ?? 0])].map(([k, text, n]) => (
              <button key={k as string} type="button" onClick={() => setFilter(k as string)} className={`rounded-full px-3 py-1 text-[12.5px] font-medium ring-1 ${filter === k ? 'bg-brand-800 text-white ring-brand-800' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'}`}>{text} ({n})</button>
            ))}
            <SearchInput className="ml-auto w-full sm:w-64" placeholder="Search GSTIN, supplier, bill no." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-[13px]">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                <tr><th className="px-4 py-2 text-left">Supplier</th><th className="border-l border-slate-200 bg-sky-50/60 px-2 text-left text-sky-900" colSpan={3}>As per GST portal</th><th className="border-l border-slate-200 bg-emerald-50/60 px-2 text-left text-emerald-900" colSpan={3}>As per your books</th><th className="px-4 text-left">Status</th></tr>
                <tr className="text-[10.5px] text-slate-500"><th className="px-4 pb-2 text-left">GSTIN / name</th><th className="border-l border-slate-200 px-2 text-left">Bill no. · date</th><th className="px-2 text-right">Taxable</th><th className="px-2 text-right">Tax</th><th className="border-l border-slate-200 px-2 text-left">Entry · date</th><th className="px-2 text-right">Taxable</th><th className="px-2 text-right">Tax</th><th /></tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const p = r.portal, b = r.books, st = STATUS[r.status]
                  return (
                    <tr key={i} className="border-t border-slate-100 align-top">
                      <td className="px-4 py-2"><p className="font-medium text-slate-800">{p?.name ?? b?.supplier ?? '—'}</p><p className="font-mono text-[11px] text-slate-500">{p?.gstin ?? b?.gstin ?? ''}</p></td>
                      <td className="border-l border-slate-100 px-2 py-2">{p ? <>{p.number}{p.type !== 'INV' && <span className="ml-1 text-[11px] text-slate-500">({p.type === 'CRN' ? 'credit note' : 'debit note'})</span>}<p className="text-[11px] text-slate-500">{date(p.date)}{p.rcm && ' · RCM'}{p.filed === false && ' · not filed yet'}</p></> : <span className="text-slate-400">—</span>}</td>
                      <td className="px-2 py-2 text-right num">{p ? money(p.txval) : ''}</td>
                      <td className="px-2 py-2 text-right num">{p ? money(p.tax) : ''}</td>
                      <td className="border-l border-slate-100 px-2 py-2">{b ? <><Link to={`/${voucherPath(b.type)}/${b.id}`} className="text-brand-700">{b.ref || b.number}</Link><p className="text-[11px] text-slate-500">{date(b.date)}</p></> : r.other ? <><span>{r.other.number}</span><p className="text-[11px] text-slate-500">entered on {date(r.other.date)}</p></> : <span className="text-slate-400">—</span>}</td>
                      <td className="px-2 py-2 text-right num">{b ? money(b.txval) : ''}</td>
                      <td className="px-2 py-2 text-right num">{b ? money(b.tax) : ''}</td>
                      <td className="px-4 py-2" title={st?.help}><Badge tone={st?.tone ?? 'slate'}>{st?.label ?? r.status}</Badge></td>
                    </tr>
                  )
                })}
                {rows.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">{data.source || data.books_count ? 'No bills for this filter.' : 'No purchase entries and no portal file for this period.'}</td></tr>}
              </tbody>
            </table>
          </Card>
        </div>
      )}
      <GstDrill target={drill} from={from} to={to} onClose={() => setDrill(null)} />
    </div>
  )
}

export function RcmSummary() {
  const { from, to, bar, label } = useGstPeriod()
  const { data, error } = useQuery({ queryKey: ['rcm', from, to], queryFn: () => api('/reports/rcm', { query: { from, to } }) })
  const rows = (data?.rows ?? []) as any[]
  const csv = () => exportCsv(`RCM-${label}`, [['Date', 'Entry', 'Supplier', 'GSTIN', 'Bill no.', 'Details', 'Rate', 'Taxable', 'IGST', 'CGST', 'SGST', 'Cess'],
    ...rows.map((r) => [date(r.date), r.number, r.supplier ?? '', r.gstin ?? '', r.ref ?? '', r.description, r.rate, r.txval, r.igst, r.cgst, r.sgst, r.cess])])
  return (
    <div>
      <PageHeader title="Reverse charge (RCM) summary" subtitle="Purchase lines where you pay the GST instead of the supplier" back="/gst" />
      {bar(<><Button variant="secondary" disabled={!rows.length} onClick={csv}><Download className="size-4" /> Excel (CSV)</Button><Button variant="secondary" onClick={() => window.print()}>Print / PDF</Button></>)}
      <ErrorBox error={error} />
      {!data ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600"><SourceTag>Calculated from your books · {label}</SourceTag><span>Only purchase bill lines marked "RCM applies" are counted.</span></div>
          <RcmUnticked rows={data.unticked} />
          <RcmOutside rows={data.rcm_outside} />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">Lines</p><p className="font-semibold num">{rows.length}</p></Card>
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">Taxable value</p><p className="font-semibold num">₹{money(data.total.txval)}</p></Card>
            <Card className="bg-amber-50 p-3"><p className="text-xs uppercase text-slate-500">RCM tax to pay</p><p className="font-semibold num">₹{money(data.total.igst + data.total.cgst + data.total.sgst + data.total.cess)}</p></Card>
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">Input credit (if eligible)</p><p className="font-semibold num">₹{money(data.total.igst + data.total.cgst + data.total.sgst + data.total.cess)}</p></Card>
          </div>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-[13px]">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">Date</th><th className="text-left">Supplier</th><th className="text-left">Details</th><th className="px-2 text-right">Rate</th><th className="px-2 text-right">Taxable ₹</th><th className="px-2 text-right">IGST</th><th className="px-2 text-right">CGST</th><th className="px-2 text-right">SGST</th><th className="px-4 text-right">Cess</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t border-slate-100 align-top">
                    <td className="px-4 py-2 whitespace-nowrap">{date(r.date)}<p><Link to={`/${voucherPath(r.type)}/${r.voucher_id}`} className="text-[11px] text-brand-700">{r.number}</Link></p></td>
                    <td className="py-2"><p className="font-medium text-slate-800">{r.supplier ?? '—'}</p><p className="font-mono text-[11px] text-slate-500">{r.gstin ?? 'Unregistered'}{r.ref ? ` · bill ${r.ref}` : ''}</p></td>
                    <td className="py-2">{r.description}</td>
                    <td className="px-2 py-2 text-right">{r.rate}%</td>
                    <td className="px-2 py-2 text-right num">{money(r.txval)}</td><td className="px-2 py-2 text-right num">{money(r.igst)}</td><td className="px-2 py-2 text-right num">{money(r.cgst)}</td><td className="px-2 py-2 text-right num">{money(r.sgst)}</td><td className="px-4 py-2 text-right num">{money(r.cess)}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">No reverse charge lines this month. Tick "RCM applies" on a purchase line, or turn on RCM for an expense account.</td></tr>}
                {rows.length > 0 && <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold"><td className="px-4 py-2" colSpan={4}>Total</td><td className="px-2 text-right num">{money(data.total.txval)}</td><td className="px-2 text-right num">{money(data.total.igst)}</td><td className="px-2 text-right num">{money(data.total.cgst)}</td><td className="px-2 text-right num">{money(data.total.sgst)}</td><td className="px-4 text-right num">{money(data.total.cess)}</td></tr>}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  )
}

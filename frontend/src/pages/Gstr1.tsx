import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Braces, Calendar, FileSpreadsheet, Mail } from 'lucide-react'
import { GstDrill, type DrillTarget } from '../components/GstDrill'
import { api, download, post } from '../lib/api'
import { money } from '../lib/format'
import { Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Spinner } from '../components/ui'

/** First and last day of a YYYY-MM month. */
export function monthRange(m: string) {
  const [y, mo] = m.split('-').map(Number)
  const last = new Date(y, mo, 0).getDate()
  return { from: `${m}-01`, to: `${m}-${String(last).padStart(2, '0')}` }
}

/** Month shared by all GST screens (GSTR-1, 3B, 2A, RCM), so a month picked on one stays on the others. Starts on the current month. */
export function useGstMonth(): [string, (m: string) => void] {
  const now = new Date()
  const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const [m, setM] = useState(() => sessionStorage.getItem('gstMonth') || cur)
  return [m, (v: string) => { sessionStorage.setItem('gstMonth', v); setM(v) }]
}

export function lastMonth() {
  const d = new Date()
  d.setDate(1)
  d.setMonth(d.getMonth() - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

const when = (iso: string) => {
  const d = new Date(iso)
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()} ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
}

/** Alt+F2 (or F2) on GSTR-1: a range of months, e.g. Apr 2026 to Jul 2026. Without it, one month as before. */
function useMonthRange(month: string) {
  const [range, setRange] = useState<{ a: string; b: string } | null>(null)
  const [ask, setAsk] = useState(false)
  const [a, setA] = useState(month)
  const [b, setB] = useState(month)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F2' && !e.ctrlKey) { e.preventDefault(); setA(range?.a ?? month); setB(range?.b ?? month); setAsk(true) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [month, range])
  const bad = a > b
  const y = Number(month.slice(5)) >= 4 ? Number(month.slice(0, 4)) : Number(month.slice(0, 4)) - 1
  const quick: [string, string, string][] = [['Apr-Jun', `${y}-04`, `${y}-06`], ['Jul-Sep', `${y}-07`, `${y}-09`], ['Oct-Dec', `${y}-10`, `${y}-12`], ['Jan-Mar', `${y + 1}-01`, `${y + 1}-03`], ['Full year', `${y}-04`, `${y + 1}-03`]]
  const label = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
  const modal = (
    <Modal open={ask} onClose={() => setAsk(false)} title="Pick months">
      <form onSubmit={(e) => { e.preventDefault(); if (!bad) { setRange(a === b && a === month ? null : { a, b }); setAsk(false) } }} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="From month"><Input type="month" value={a} onChange={(e) => { setA(e.target.value); if (e.target.value > b) setB(e.target.value) }} autoFocus /></Field>
          <Field label="To month" error={bad ? 'To month is before the from month.' : undefined}><Input type="month" value={b} onChange={(e) => setB(e.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">{quick.map(([l, x, z]) => <button key={l} type="button" onClick={() => { setA(x); setB(z) }} className="rounded-lg px-2.5 py-1 font-medium text-brand-700 ring-1 ring-slate-200 hover:bg-slate-50">{l}</button>)}</div>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setAsk(false)}>Cancel</Button><Button type="submit" disabled={bad}>Show</Button></div>
      </form>
    </Modal>
  )
  const open = () => { setA(range?.a ?? month); setB(range?.b ?? month); setAsk(true) }
  return { range, clear: () => setRange(null), open, modal, text: range ? `${label(range.a)} to ${label(range.b)}` : '', from: range ? monthRange(range.a).from : monthRange(month).from, to: range ? monthRange(range.b).to : monthRange(month).to }
}

export function Gstr1() {
  const [month, setMonth] = useGstMonth()
  const period = useMonthRange(month)
  const { from, to } = period
  const multi = !!period.range && period.range.a !== period.range.b
  const [drill, setDrill] = useState<DrillTarget | null>(null)
  const qc = useQueryClient()
  const { data, error: loadError } = useQuery({ queryKey: ['gstr1', from, to], queryFn: () => api('/reports/gstr1', { query: { from, to } }) })
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState('')
  const [mailOpen, setMailOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState('')

  const file = async (format: 'json' | 'excel') => {
    setBusy(format); setError(null)
    try { await download(`/reports/gstr1/${format}`, { from, to }, `GSTR1.${format === 'json' ? 'json' : 'xlsx'}`); qc.invalidateQueries({ queryKey: ['gstr1'] }) } catch (e) { setError(e) } finally { setBusy('') }
  }
  const openMail = () => { setEmail(data?.ca_email ?? ''); setSent(''); setError(null); setMailOpen(true) }
  const send = async () => {
    setBusy('mail'); setError(null)
    try { await post(`/reports/gstr1/email?from=${from}&to=${to}`, { email }); setSent(email); setMailOpen(false); qc.invalidateQueries({ queryKey: ['gstr1'] }) } catch (e) { setError(e) } finally { setBusy('') }
  }
  const mailto = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`GSTR-1 for ${month}`)}&body=${encodeURIComponent('Please find the GSTR-1 JSON and Excel files attached (downloaded from ClearTally).')}`

  // credit notes (table 9B) reduce the month's sales: shown in minus and taken off the total
  const sum = ((data?.summary ?? []) as any[]).map((r) => {
    const k = /credit note/i.test(r.name) && Number(r.txval) > 0 ? -1 : 1
    return { ...r, txval: k * r.txval, iamt: k * r.iamt, camt: k * r.camt, samt: k * r.samt, csamt: k * r.csamt }
  })
  const tot = sum.reduce((t, r) => ({ txval: t.txval + r.txval, tax: t.tax + r.iamt + r.camt + r.samt + r.csamt }), { txval: 0, tax: 0 })
  const docs = data?.sections?.doc_issue?.doc_det?.[0]?.docs ?? []
  const hsnCount = (data?.sections?.hsn?.hsn_b2b?.length ?? 0) + (data?.sections?.hsn?.hsn_b2c?.length ?? 0)
  const diff = data ? Math.round((data.books.taxable - tot.txval) * 100) / 100 : 0

  return (
    <div>
      <PageHeader title="GSTR-1" subtitle="Sales return for the month: check, download and send to your CA" back="/gst" />
      <div className="no-print mb-4 flex flex-wrap items-end gap-2">
        <label className="text-xs text-slate-500">Month<Input type="month" value={period.range ? '' : month} onChange={(e) => { if (e.target.value) { period.clear(); setMonth(e.target.value) } }} className="!h-9 !w-44" /></label>
        <button type="button" onClick={period.open} className="flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50" title="Pick a range of months (Alt+F2)"><Calendar className="size-3.5" /> Months <kbd className="rounded bg-slate-100 px-1 font-mono text-[10px]">Alt+F2</kbd></button>
        {period.range && <span className="flex h-9 items-center gap-2 rounded-xl bg-brand-50 px-3 text-xs font-semibold text-brand-800">{period.text}<button type="button" onClick={period.clear} className="font-medium text-brand-700 underline">Back to month</button></span>}
        {period.modal}
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="secondary" loading={busy === 'json'} disabled={!data || multi} title={multi ? 'The GST portal takes one month per JSON. Pick one month to download it.' : undefined} onClick={() => file('json')}><Braces className="size-4" /> JSON for GST portal</Button>
          <Button variant="secondary" loading={busy === 'excel'} disabled={!data} onClick={() => file('excel')}><FileSpreadsheet className="size-4" /> Excel</Button>
          <Button disabled={!data} onClick={openMail}><Mail className="size-4" /> Email to CA</Button>
        </div>
      </div>
      <ErrorBox error={loadError ?? (mailOpen ? null : error)} />
      {sent && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Sent to {sent} with the JSON and Excel files attached.</div>}
      {!data ? <Spinner /> : (
        <div className="space-y-4">
          {data.issues.length > 0 && (
            <Card className="border-amber-200 bg-amber-50/60 p-4">
              <p className="mb-2 flex items-center gap-2 font-semibold text-amber-800"><AlertTriangle className="size-4" /> Please fix before filing ({data.issues.length})</p>
              <ul className="list-disc space-y-1 pl-5 text-sm text-slate-800">{data.issues.slice(0, 15).map((s: string) => <li key={s}>{s}</li>)}</ul>
              {data.issues.length > 15 && <p className="mt-1 text-xs text-slate-600">…and {data.issues.length - 15} more. The Excel file lists every invoice.</p>}
            </Card>
          )}
          <p className="no-print text-xs text-slate-500">Tap any line to see its bills, party-wise or rate-wise.</p>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[13px]">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                <tr><th className="px-4 py-2.5 text-left">Table</th><th className="text-left">What it is</th><th className="px-2 text-right">Count</th><th className="px-2 text-right">Taxable ₹</th><th className="px-2 text-right">IGST</th><th className="px-2 text-right">CGST</th><th className="px-2 text-right">SGST</th><th className="px-4 text-right">Cess</th></tr>
              </thead>
              <tbody>
                {sum.map((r, i) => (
                  <tr key={i} onClick={() => (r.count || r.txval) && setDrill({ ret: 'gstr1', key: r.key, title: `Table ${r.table} · ${r.name}` })} title={r.count || r.txval ? 'Tap to see the bills' : undefined}
                    className={`border-t border-slate-100 ${r.count || r.txval ? 'cursor-pointer hover:bg-brand-50/60 [&_td.num]:underline [&_td.num]:decoration-dotted [&_td.num]:underline-offset-2' : 'text-slate-400'}`}>
                    <td className="px-4 py-2 font-medium">{r.table}</td><td>{r.name}</td><td className="px-2 text-right num">{r.table === '8' ? '' : r.count}</td>
                    <td className="px-2 text-right num">{money(r.txval)}</td><td className="px-2 text-right num">{money(r.iamt)}</td><td className="px-2 text-right num">{money(r.camt)}</td><td className="px-2 text-right num">{money(r.samt)}</td><td className="px-4 text-right num">{money(r.csamt)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-slate-800 bg-slate-50 font-bold"><tr><td className="px-4 py-2.5" colSpan={3}>Net total <span className="font-normal text-xs text-slate-500">(sales minus credit notes)</span></td><td className="px-2 text-right num">{money(tot.txval)}</td><td colSpan={3} className="text-right text-xs font-medium text-slate-600">Tax ₹</td><td className="px-4 text-right num">{money(tot.tax)}</td></tr></tfoot>
            </table>
          </Card>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="p-4"><p className="text-xs uppercase text-slate-500">Table 12 · HSN summary</p><p className="font-semibold">{hsnCount} line{hsnCount === 1 ? '' : 's'} (B2B and B2C shown separately)</p></Card>
            <Card className="p-4"><p className="text-xs uppercase text-slate-500">Table 13 · Documents issued</p>{docs.length === 0 ? <p className="font-semibold">None</p> : docs.map((d: any) => <p key={d.from} className="text-sm"><b>{d.from}</b> to <b>{d.to}</b> · {d.totnum} issued{d.cancel ? `, ${d.cancel} cancelled` : ''}</p>)}</Card>
            <Card className={`p-4 ${Math.abs(diff) < 1 ? 'bg-emerald-50' : 'bg-amber-50'}`}><p className="text-xs uppercase text-slate-500">Match with books</p><p className="font-semibold">{Math.abs(diff) < 1 ? 'Matches sales minus returns' : `Differs by ₹${money(diff)} (nil-rated / exempt sales go in Table 8)`}</p></Card>
          </div>
          <Card className="p-4 text-sm text-slate-700">
            <p className="mb-1 font-semibold text-slate-900">How to file</p>
            <ol className="list-decimal space-y-0.5 pl-5">
              <li>Download the JSON.</li>
              <li>On gst.gov.in go to Returns → GSTR-1 → Prepare offline → Upload, and choose the file.</li>
              <li>Check the summary there matches this page, then file with DSC or EVC.</li>
            </ol>
          </Card>
          {data.log.length > 0 && (
            <Card className="p-4">
              <p className="mb-2 font-semibold">History</p>
              <ul className="space-y-1 text-sm">{data.log.map((l: any, i: number) => <li key={i} className="flex flex-wrap justify-between gap-2 border-b border-slate-50 pb-1"><span>{l.what} · period {l.fp.slice(0, 2)}-{l.fp.slice(2)}</span><span className="text-slate-500">{when(l.at)}</span></li>)}</ul>
            </Card>
          )}
        </div>
      )}
      {multi && <p className="mt-3 text-xs text-slate-500">Several months together: for viewing and Excel. The GST portal takes the JSON one month at a time.</p>}
      <GstDrill target={drill} from={from} to={to} onClose={() => setDrill(null)} />
      <Modal open={mailOpen} onClose={() => setMailOpen(false)} title="Email GSTR-1 to your CA">
        <div className="space-y-3">
          <Field label="CA's email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ca@example.com" autoFocus /></Field>
          <ErrorBox error={error} />
          {data?.mail_ready ? (
            <>
              <p className="text-sm text-slate-600">We will send the JSON and Excel for {month.split('-').reverse().join('-')} to this address. A copy goes to you.</p>
              <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setMailOpen(false)}>Cancel</Button><Button loading={busy === 'mail'} disabled={!/^\S+@\S+\.\S+$/.test(email)} onClick={send}>Send</Button></div>
            </>
          ) : (
            <>
              <p className="text-sm text-slate-600">Sending from ClearTally is not switched on yet. For now, download both files and attach them in your own email.</p>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="secondary" onClick={() => file('json')}>JSON</Button>
                <Button variant="secondary" onClick={() => file('excel')}>Excel</Button>
                <Button disabled={!/^\S+@\S+\.\S+$/.test(email)} onClick={() => { window.location.href = mailto }}>Open my email app</Button>
              </div>
            </>
          )}
        </div>
      </Modal>
    </div>
  )
}

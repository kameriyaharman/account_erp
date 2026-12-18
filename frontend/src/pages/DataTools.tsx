import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Download, Upload } from 'lucide-react'
import { ApiError, download, post, upload } from '../lib/api'
import { fyStart, today } from '../lib/format'
import { Button, Card, ErrorBox, Field, Input, PageHeader } from '../components/ui'

const MAX_FILE = 5 * 1024 ** 3 // 5 GB of Tally XML (packed in the browser before sending)
const MAX_SENT = 1536 * 1024 ** 2 // what the server takes after packing
const PART = 1536 * 1024 // one request: small enough for any shared host
const SLICE = 32 * 1024 ** 2 // the file is packed and read on the server one slice at a time
const KIND: Record<string, string> = { GROUP: 'groups', UNIT: 'units', LEDGER: 'accounts', STOCKITEM: 'items' }
const mb = (b: number) => b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(0.1, b / 1024 ** 2).toFixed(b < 10 * 1024 ** 2 ? 1 : 0)} MB`

/** A dropped connection or a busy server gets two more tries; a clear "no" from the server does not. */
async function retry<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn() } catch (e) {
      const status = e instanceof ApiError ? e.status : 0
      if (i >= 2 || (status >= 400 && status < 500 && status !== 408 && status !== 429)) throw e
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
    }
  }
}

/** Tally import and export. */
export default function DataTools() {
  const qc = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<any>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [from, setFrom] = useState(fyStart())
  const [to, setTo] = useState(today())

  const [progress, setProgress] = useState<{ text: string; pct: number } | null>(null)

  const onFile = async (file: File) => {
    setError(null); setResult(null)
    if (fileRef.current) fileRef.current.value = ''
    const fail = (msg: string) => setError(new ApiError(422, msg))
    if (!/\.(xml|zip|txt|dat)$/i.test(file.name)) return fail(`"${file.name}" is not a Tally XML or BUSY .dat file. In Tally press Alt+E (Export), choose format "XML (Data Interchange)" and upload that .xml file (or a .zip of it).`)
    if (file.size > MAX_FILE) return fail(`This file is ${mb(file.size)}. The limit is ${mb(MAX_FILE)}. Please export one year at a time from Tally.`)
    const canPack = typeof CompressionStream !== 'undefined'
    if (!canPack && file.size > MAX_SENT) return fail(`This file is ${mb(file.size)}. This browser can send up to ${mb(MAX_SENT)}. Please zip the file first, or use Chrome / Edge.`)

    setBusy(true)
    try {
      // 1. cut the file into slices, pack (gzip) each slice in the browser (Tally XML shrinks about 10 times)
      //    and send it in small parts, so no host limit on one request is hit. A .zip goes as one slice.
      const zipped = /\.zip$/i.test(file.name)
      const pack = canPack && !zipped
      const slices = zipped ? 1 : Math.max(1, Math.ceil(file.size / SLICE))
      const id = Math.random().toString(36).slice(2) + Date.now().toString(36)
      let sent = 0
      for (let m = 0; m < slices; m++) {
        const raw = zipped ? file : file.slice(m * SLICE, (m + 1) * SLICE)
        setProgress({ text: `Packing and sending the file: ${mb(Math.min(file.size, (m + 1) * SLICE))} of ${mb(file.size)}`, pct: 2 + Math.round((m / slices) * 38) })
        const body: Blob = pack ? await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob() : raw
        sent += body.size
        if (sent > MAX_SENT) throw new ApiError(422, `Even packed, this file is more than ${mb(MAX_SENT)}. Please export one year at a time from Tally.`)
        const parts = Math.max(1, Math.ceil(body.size / PART))
        for (let i = 0; i < parts; i++) {
          const form = new FormData()
          form.append('upload_id', id); form.append('member', String(m)); form.append('index', String(i)); form.append('file', body.slice(i * PART, (i + 1) * PART), 'part')
          await retry(() => upload('/tally/upload-part', form))
        }
      }
      // 2. the server reads the slices (a few each call, so no call runs too long), then we import in small steps
      setProgress({ text: 'Reading the file…', pct: 40 })
      type Plan = { done: boolean; pct?: number; steps: number; counts: Record<string, number>; labels: [string, number][] }
      let plan: Plan
      for (;;) {
        plan = await retry(() => post<Plan>('/tally/prepare', { upload_id: id, gzip: pack }))
        if (plan.done !== false) break
        setProgress({ text: `Reading the file: ${plan.pct ?? 0}%`, pct: 40 + Math.round(((plan.pct ?? 0) / 100) * 5) })
      }
      const total: any = { groups: 0, ledgers: 0, units: 0, items: 0, vouchers: 0, cancelled: 0, skipped: 0, failed: 0, errors: [], problems: [], by_type: {}, auto_ledgers: [], auto_items: [], notes: [] }
      const entries = plan.counts.VOUCHER ?? 0
      let doneEntries = 0
      for (let n = 0; n < plan.steps; n++) {
        const [kind, count] = plan.labels[n]
        setProgress({ text: kind === 'VOUCHER' ? `Importing entries: ${(doneEntries).toLocaleString('en-IN')} of ${entries.toLocaleString('en-IN')}` : `Importing ${KIND[kind] ?? 'masters'}…`, pct: 45 + Math.round((n / plan.steps) * 54) })
        const r = await retry(() => post<any>('/tally/step', { upload_id: id, step: n }))
        if (kind === 'VOUCHER') doneEntries += count
        for (const k of ['groups', 'ledgers', 'units', 'items', 'vouchers', 'cancelled', 'skipped', 'failed']) total[k] += r[k] ?? 0
        total.errors = [...total.errors, ...(r.errors ?? [])].slice(0, 50)
        total.problems = [...total.problems, ...(r.problems ?? [])].slice(0, 2000)
        total.notes = [...total.notes, ...(r.notes ?? [])].slice(0, 50)
        total.auto_ledgers = [...total.auto_ledgers, ...(r.auto_ledgers ?? [])].slice(0, 200)
        total.auto_items = [...total.auto_items, ...(r.auto_items ?? [])].slice(0, 200)
        for (const [t, c] of Object.entries<any>(r.by_type ?? {})) {
          const row = (total.by_type[t] ??= { imported: 0, cancelled: 0, skipped: 0, failed: 0 })
          for (const k of ['imported', 'cancelled', 'skipped', 'failed']) row[k] += c[k] ?? 0
        }
        for (const k of ['first_date', 'last_date', 'books_begin', 'warnings']) if (r[k] !== undefined) total[k] = r[k]
      }
      setResult(total)
      qc.invalidateQueries()
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'The connection dropped while sending the file. Please check the internet and try again.'))
    } finally { setBusy(false); setProgress(null) }
  }

  return (
    <div className="max-w-3xl">
      <PageHeader title="Tally import / export" subtitle="Move your data between Tally (ERP 9 or Prime) and ClearTally. BUSY data files (.dat) can be imported too." />
      <Card className="mb-4 p-5">
        <p className="mb-1 font-semibold">Import from Tally</p>
        <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>In Tally open <b>Display More Reports → Day Book</b> (for entries) or <b>List of Accounts</b> (for masters).</li>
          <li>Press <b>Alt+E</b> (Export), choose format <b>XML (Data Interchange)</b>, and export.</li>
          <li>Best: export <b>Masters + Transactions together</b>. A Day Book file alone also works: accounts it names are created for you, and you can check their group after.</li>
          <li>Opening balances in Tally are as on the first day of your Tally books. So in the Day Book press <b>F2</b> and set the period <b>from that first day up to today</b> before you export (Tally exports only the period shown), or import each year's file, older or newer first. Otherwise balances will not match Tally.</li>
          <li>Uploading the same file twice never creates duplicates.</li>
          <li><b>From BUSY:</b> BUSY data export gives two .dat files (masters and vouchers). Upload the masters file first, then the vouchers file.</li>
        </ol>
        <input ref={fileRef} type="file" accept=".xml,.zip,.txt,.dat" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg" loading={busy} onClick={() => fileRef.current?.click()}><Upload className="size-4" /> Upload Tally XML or BUSY file</Button>
          <p className="text-xs text-slate-500">.xml, .dat or .zip, up to <b className="text-slate-700">5 GB</b>. Big files are sent in small parts.</p>
        </div>
        {progress && (
          <div className="mt-4">
            <div className="mb-1 flex justify-between text-xs font-medium text-slate-600"><span>{progress.text}</span><span className="num">{progress.pct}%</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-700 transition-all duration-300" style={{ width: `${progress.pct}%` }} /></div>
            <p className="mt-1 text-[11px] text-slate-500">Please keep this page open until it finishes.</p>
          </div>
        )}
        {error && <div className="mt-4"><ErrorBox error={error} /></div>}
        {result && <ImportResult result={result} />}
      </Card>

      <Card className="p-5">
        <p className="mb-1 font-semibold">Export to Tally</p>
        <p className="mb-4 text-sm text-slate-600">Download an XML file and import it in Tally with <b>Import → Masters / Transactions</b>.</p>
        <div className="mb-4 grid grid-cols-2 gap-3 md:w-96">
          <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => download('/tally/export', { from, to }, 'cleartally-tally.xml').catch((e) => setError(e))}><Download className="size-4" /> Masters + entries</Button>
          <Button variant="secondary" onClick={() => download('/tally/export', { from, to, vouchers: '0' }, 'cleartally-masters.xml').catch((e) => setError(e))}>Masters only</Button>
          <Button variant="secondary" onClick={() => download('/tally/export', { from, to, masters: '0' }, 'cleartally-entries.xml').catch((e) => setError(e))}>Entries only</Button>
        </div>
      </Card>
    </div>
  )
}

/** What the Tally import did: totals, a count per voucher type (to match with Tally), and a report of what failed. */
const dmy = (d?: string) => (d ? d.slice(0, 10).split('-').reverse().join('-') : '')

function ImportResult({ result }: { result: any }) {
  const types = Object.entries<any>(result.by_type ?? {}).sort((a, b) => a[0].localeCompare(b[0]))
  const problems: any[] = result.problems ?? []
  const failed = result.failed ?? problems.length
  const csv = () => {
    const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const rows = [['Voucher', 'Date', 'Problem', 'How to fix'], ...problems.map((p) => [p.voucher, p.date ? p.date.split('-').reverse().join('-') : '', p.problem, p.fix])]
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv' }))
    a.download = 'tally-import-errors.csv'
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const stat = (label: string, value: number, cls: string) => (
    <div className={`rounded-lg border bg-white px-3 py-2 ${cls}`}><p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p><p className="num text-lg font-semibold">{(value ?? 0).toLocaleString('en-IN')}</p></div>
  )
  return (
    <div className="mt-4 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-sm text-slate-800">
      <p className="font-medium text-emerald-800">Import finished. {result.ledgers} accounts, {result.groups} groups, {result.items} items and {result.units} units are in.</p>
      {result.books_begin && (
        <p className="text-slate-700">
          {result.first_date ? <>Entries in this file: <b>{dmy(result.first_date)}</b> to <b>{dmy(result.last_date)}</b>. </> : null}
          Opening balances are taken as on <b>{dmy(result.books_begin)}</b> (books begin).
        </p>
      )}
      {result.warnings?.map((w: string, i: number) => (
        <div key={i} className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 font-medium text-amber-900"><AlertTriangle className="mt-0.5 size-4 shrink-0" /><p>{w}</p></div>
      ))}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stat('Entries imported', result.vouchers, 'border-emerald-200 text-emerald-800')}
        {stat('Cancelled (kept as cancelled)', result.cancelled, 'border-slate-200 text-slate-700')}
        {stat('Skipped', result.skipped, 'border-slate-200 text-slate-700')}
        {stat('Failed', failed, failed ? 'border-amber-300 text-amber-800' : 'border-slate-200 text-slate-700')}
      </div>
      {types.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">Voucher type (as in Tally)</th><th className="px-3 py-2 text-right">Imported</th><th className="px-3 py-2 text-right">Cancelled</th><th className="px-3 py-2 text-right">Skipped</th><th className="px-3 py-2 text-right">Failed</th></tr></thead>
            <tbody>
              {types.map(([t, c]) => (
                <tr key={t} className="border-t border-slate-100"><td className="px-3 py-1.5">{t}</td><td className="num px-3 py-1.5 text-right">{c.imported}</td><td className="num px-3 py-1.5 text-right">{c.cancelled}</td><td className="num px-3 py-1.5 text-right">{c.skipped}</td><td className={`num px-3 py-1.5 text-right ${c.failed ? 'font-semibold text-amber-700' : ''}`}>{c.failed}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-500">Match these with Tally: Display More Reports → Statistics. Cancelled entries show in registers with a line through them and do not count in any total, GST or stock.</p>
        </div>
      )}
      {result.notes?.length > 0 && (
        <details className="text-slate-700"><summary className="cursor-pointer font-medium">Why some entries were skipped ({result.notes.length})</summary>
          <ul className="mt-1 list-disc pl-5 text-slate-600">{result.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul></details>
      )}
      {result.auto_ledgers?.length > 0 && (
        <details className="text-slate-700"><summary className="cursor-pointer font-medium">{result.auto_ledgers.length} accounts were created from the entries. Check their group in Accounts.</summary>
          <ul className="mt-1 columns-1 list-disc pl-5 md:columns-2">{result.auto_ledgers.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul></details>
      )}
      {result.auto_items?.length > 0 && (
        <details className="text-slate-700"><summary className="cursor-pointer font-medium">{result.auto_items.length} stock items were not in the file, so they were created. Check their unit, HSN and GST rate in Items.</summary>
          <ul className="mt-1 columns-1 list-disc pl-5 md:columns-2">{result.auto_items.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul></details>
      )}
      {failed > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">{failed} {failed === 1 ? 'entry' : 'entries'} could not be imported</p>
            {problems.length > 0 && <Button variant="secondary" onClick={csv}><Download className="size-4" /> Error report (CSV)</Button>}
          </div>
          {problems.length > 0 ? (
            <div className="mt-2 max-h-72 overflow-auto rounded border border-amber-200 bg-white text-slate-800">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-amber-50 text-left text-amber-900"><tr><th className="px-2 py-1.5">Voucher</th><th className="px-2 py-1.5">Problem</th><th className="px-2 py-1.5">How to fix</th></tr></thead>
                <tbody>{problems.slice(0, 200).map((p, i) => <tr key={i} className="border-t border-amber-100 align-top"><td className="whitespace-nowrap px-2 py-1.5 font-medium">{p.voucher}</td><td className="px-2 py-1.5">{p.problem}</td><td className="px-2 py-1.5 text-slate-600">{p.fix}</td></tr>)}</tbody>
              </table>
            </div>
          ) : <ul className="mt-1 list-disc pl-5">{result.errors.map((e: string, i: number) => <li key={i}>{e}</li>)}</ul>}
          <p className="mt-2 text-[11px]">After fixing, upload the same file again. What is already in is not duplicated.</p>
        </div>
      )}
      {result.errors?.length > 0 && failed === 0 && (
        <ul className="list-disc pl-5 text-amber-800">{result.errors.map((e: string, i: number) => <li key={i}>{e}</li>)}</ul>
      )}
    </div>
  )
}

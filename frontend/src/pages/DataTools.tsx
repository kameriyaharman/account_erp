import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, Upload } from 'lucide-react'
import { ApiError, download, post, upload } from '../lib/api'
import { fyStart, today } from '../lib/format'
import { Button, Card, ErrorBox, Field, Input, PageHeader } from '../components/ui'

const MAX_FILE = 1024 * 1024 * 1024 // 1 GB of Tally XML (packed in the browser before sending)
const MAX_SENT = 400 * 1024 * 1024 // what the server takes after packing
const PART = 1536 * 1024 // one request: small enough for any shared host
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
    if (!/\.(xml|zip|txt)$/i.test(file.name)) return fail(`"${file.name}" is not a Tally XML file. In Tally press Alt+E (Export), choose format "XML (Data Interchange)" and upload that .xml file (or a .zip of it).`)
    if (file.size > MAX_FILE) return fail(`This file is ${mb(file.size)}. The limit is ${mb(MAX_FILE)}. Please export one year at a time from Tally.`)
    const canPack = typeof CompressionStream !== 'undefined'
    if (!canPack && file.size > MAX_SENT) return fail(`This file is ${mb(file.size)}. This browser can send up to ${mb(MAX_SENT)}. Please zip the file first, or use Chrome / Edge.`)

    setBusy(true)
    try {
      // 1. pack (gzip) in the browser: Tally XML shrinks about 10 times, so big files upload fast
      let body: Blob = file
      const zipped = /\.zip$/i.test(file.name)
      if (canPack && !zipped) {
        setProgress({ text: 'Packing the file…', pct: 2 })
        body = await new Response(file.stream().pipeThrough(new CompressionStream('gzip'))).blob()
        if (body.size > MAX_SENT) throw new ApiError(422, `Even packed, this file is ${mb(body.size)}. Please export one year at a time from Tally.`)
      }
      // 2. send it in small parts, so no host limit on one request is hit
      const id = Math.random().toString(36).slice(2) + Date.now().toString(36)
      const parts = Math.max(1, Math.ceil(body.size / PART))
      for (let i = 0; i < parts; i++) {
        setProgress({ text: `Sending the file: part ${i + 1} of ${parts} (${mb(body.size)})`, pct: 5 + Math.round((i / parts) * 35) })
        const form = new FormData()
        form.append('upload_id', id); form.append('index', String(i)); form.append('file', body.slice(i * PART, (i + 1) * PART), 'part')
        await retry(() => upload('/tally/upload-part', form))
      }
      // 3. read it on the server, then import in small steps
      setProgress({ text: 'Reading the file…', pct: 42 })
      const plan = await post<{ steps: number; counts: Record<string, number>; labels: [string, number][] }>('/tally/prepare', { upload_id: id, gzip: canPack && !zipped })
      const total: any = { groups: 0, ledgers: 0, units: 0, items: 0, vouchers: 0, skipped: 0, errors: [], auto_ledgers: [], notes: [] }
      const entries = plan.counts.VOUCHER ?? 0
      let doneEntries = 0
      for (let n = 0; n < plan.steps; n++) {
        const [kind, count] = plan.labels[n]
        setProgress({ text: kind === 'VOUCHER' ? `Importing entries: ${(doneEntries).toLocaleString('en-IN')} of ${entries.toLocaleString('en-IN')}` : `Importing ${KIND[kind] ?? 'masters'}…`, pct: 45 + Math.round((n / plan.steps) * 54) })
        const r = await retry(() => post<any>('/tally/step', { upload_id: id, step: n }))
        if (kind === 'VOUCHER') doneEntries += count
        for (const k of ['groups', 'ledgers', 'units', 'items', 'vouchers', 'skipped']) total[k] += r[k] ?? 0
        total.errors = [...total.errors, ...(r.errors ?? [])].slice(0, 50)
        total.notes = [...total.notes, ...(r.notes ?? [])].slice(0, 50)
        total.auto_ledgers = [...total.auto_ledgers, ...(r.auto_ledgers ?? [])].slice(0, 200)
      }
      setResult(total)
      qc.invalidateQueries()
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'The connection dropped while sending the file. Please check the internet and try again.'))
    } finally { setBusy(false); setProgress(null) }
  }

  return (
    <div className="max-w-3xl">
      <PageHeader title="Tally import / export" subtitle="Move your data between Tally (ERP 9 or Prime) and ClearTally." />
      <Card className="mb-4 p-5">
        <p className="mb-1 font-semibold">Import from Tally</p>
        <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>In Tally open <b>Display More Reports → Day Book</b> (for entries) or <b>List of Accounts</b> (for masters).</li>
          <li>Press <b>Alt+E</b> (Export), choose format <b>XML (Data Interchange)</b>, and export.</li>
          <li>Best: export <b>Masters + Transactions together</b>. A Day Book file alone also works: accounts it names are created for you, and you can check their group after.</li>
          <li>Uploading the same file twice never creates duplicates.</li>
        </ol>
        <input ref={fileRef} type="file" accept=".xml,.zip,.txt" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg" loading={busy} onClick={() => fileRef.current?.click()}><Upload className="size-4" /> Upload Tally XML</Button>
          <p className="text-xs text-slate-500">.xml or .zip, up to <b className="text-slate-700">1 GB</b>. Big files are sent in small parts.</p>
        </div>
        {progress && (
          <div className="mt-4">
            <div className="mb-1 flex justify-between text-xs font-medium text-slate-600"><span>{progress.text}</span><span className="num">{progress.pct}%</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-700 transition-all duration-300" style={{ width: `${progress.pct}%` }} /></div>
            <p className="mt-1 text-[11px] text-slate-500">Please keep this page open until it finishes.</p>
          </div>
        )}
        {error && <div className="mt-4"><ErrorBox error={error} /></div>}
        {result && (
          <div className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            Imported {result.ledgers} accounts, {result.groups} groups, {result.items} items, {result.units} units and {result.vouchers} entries{result.skipped ? ` (${result.skipped} skipped: cancelled, stock-only or already imported)` : ''}.
            {result.notes?.length > 0 && <ul className="mt-2 list-disc pl-5 text-slate-600">{result.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul>}
            {result.auto_ledgers?.length > 0 && (
              <details className="mt-2 text-slate-700"><summary className="cursor-pointer font-medium">{result.auto_ledgers.length} accounts were created from the entries. Check their group in Accounts.</summary>
                <ul className="mt-1 columns-1 list-disc pl-5 md:columns-2">{result.auto_ledgers.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul></details>
            )}
            {result.errors.length > 0 && (
              <div className="mt-2 text-amber-800"><p className="font-medium">{result.errors.length} could not be imported:</p><ul className="list-disc pl-5">{result.errors.map((e: string, i: number) => <li key={i}>{e}</li>)}</ul></div>
            )}
          </div>
        )}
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

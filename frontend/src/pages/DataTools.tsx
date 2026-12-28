import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Download, Undo2, Upload } from 'lucide-react'
import { ApiError, api, download, post, upload } from '../lib/api'
import { VOUCHER_LABEL, date, fyStart, today } from '../lib/format'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader } from '../components/ui'
import { SafeDelete } from '../components/SafeDelete'

const MAX_FILE = 5 * 1024 ** 3 // 5 GB of Tally XML (packed in the browser before sending)
const MAX_SENT = 1536 * 1024 ** 2 // what the server takes after packing
const PART = 1536 * 1024 // one request: small enough for any shared host
const SLICE = 32 * 1024 ** 2 // the file is packed and read on the server one slice at a time
const KIND: Record<string, string> = { GROUP: 'groups', UNIT: 'units', LEDGER: 'accounts', STOCKGROUP: 'item groups', STOCKITEM: 'items' }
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

  // a file without a GSTIN can only be checked by its company name: the user says yes or no
  const [ask, setAsk] = useState<{ text: string; answer: (yes: boolean) => void } | null>(null)
  const confirmFile = (text: string) => new Promise<boolean>((done) => setAsk({ text, answer: (yes) => { setAsk(null); done(yes) } }))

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
      type Plan = { done: boolean; pct?: number; steps: number; counts: Record<string, number>; labels: [string, number][]; question?: string | null }
      let plan: Plan
      for (;;) {
        plan = await retry(() => post<Plan>('/tally/prepare', { upload_id: id, gzip: pack }))
        if (plan.done !== false) break
        setProgress({ text: `Reading the file: ${plan.pct ?? 0}%`, pct: 40 + Math.round(((plan.pct ?? 0) / 100) * 5) })
      }
      if (plan.question) {
        setProgress({ text: 'Please check the file', pct: 45 })
        if (!(await confirmFile(plan.question))) return
      }
      const total: any = { groups: 0, item_groups: 0, ledgers: 0, units: 0, items: 0, vouchers: 0, cancelled: 0, skipped: 0, failed: 0, errors: [], problems: [], by_type: {}, auto_ledgers: [], auto_items: [], notes: [] }
      const entries = plan.counts.VOUCHER ?? 0
      let doneEntries = 0
      for (let n = 0; n < plan.steps; n++) {
        const [kind, count] = plan.labels[n]
        setProgress({ text: kind === 'VOUCHER' ? `Importing entries: ${(doneEntries).toLocaleString('en-IN')} of ${entries.toLocaleString('en-IN')}` : `Importing ${KIND[kind] ?? 'masters'}…`, pct: 45 + Math.round((n / plan.steps) * 54) })
        const r = await retry(() => post<any>('/tally/step', { upload_id: id, step: n, file_name: file.name }))
        if (kind === 'VOUCHER') doneEntries += count
        for (const k of ['groups', 'item_groups', 'ledgers', 'units', 'items', 'vouchers', 'cancelled', 'skipped', 'failed']) total[k] += r[k] ?? 0
        total.errors = [...total.errors, ...(r.errors ?? [])].slice(0, 50)
        total.problems = [...total.problems, ...(r.problems ?? [])].slice(0, 2000)
        total.notes = [...total.notes, ...(r.notes ?? [])].slice(0, 50)
        total.auto_ledgers = [...total.auto_ledgers, ...(r.auto_ledgers ?? [])].slice(0, 200)
        total.auto_items = [...total.auto_items, ...(r.auto_items ?? [])].slice(0, 200)
        for (const [t, c] of Object.entries<any>(r.by_type ?? {})) {
          const row = (total.by_type[t] ??= { imported: 0, cancelled: 0, skipped: 0, failed: 0 })
          for (const k of ['imported', 'cancelled', 'skipped', 'failed']) row[k] += c[k] ?? 0
        }
        for (const k of ['first_date', 'last_date', 'books_begin', 'warnings', 'import_id']) if (r[k] !== undefined) total[k] = r[k]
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
          <li>Opening balances in Tally are as on the first day of your Tally books. So in the Day Book press <b>F2</b> and set the period <b>from that first day up to today</b> before you export (Tally exports only the period shown), or import each year's file, older or newer first. Otherwise balances will not match Tally.</li>
          <li>Uploading the same file twice never creates duplicates.</li>
          <li>The GSTIN in the file must be this company's GSTIN. A file of another GSTIN is <b>not imported</b>.</li>
        </ol>
        <input ref={fileRef} type="file" accept=".xml,.zip,.txt" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg" loading={busy} onClick={() => fileRef.current?.click()}><Upload className="size-4" /> Upload Tally XML</Button>
          <p className="text-xs text-slate-500">.xml or .zip, up to <b className="text-slate-700">5 GB</b>. Big files are sent in small parts.</p>
        </div>
        {progress && (
          <div className="mt-4">
            <div className="mb-1 flex justify-between text-xs font-medium text-slate-600"><span>{progress.text}</span><span className="num">{progress.pct}%</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-700 transition-all duration-300" style={{ width: `${progress.pct}%` }} /></div>
            <p className="mt-1 text-[11px] text-slate-500">Please keep this page open until it finishes.</p>
          </div>
        )}
        <Modal open={!!ask} onClose={() => ask?.answer(false)} title="Is this the right file?">
          <p className="text-sm text-slate-700">{ask?.text}</p>
          <p className="mt-2 text-sm text-slate-700">Import only if you are sure.</p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => ask?.answer(true)}>Yes, import it here</Button>
            <Button onClick={() => ask?.answer(false)}>No, stop</Button>
          </div>
        </Modal>
        {error && <div className="mt-4"><ErrorBox error={error} /></div>}
        {result && <ImportResult result={result} />}
      </Card>

      <RecentImports />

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
type Run = { id: number; legacy?: boolean; file_name: string | null; created_at: string; finished_at: string | null; undone_at: string | null; user: string | null; undone_by: string | null
  counts: Record<string, number> & { undo?: Record<string, number> }; changed: number; can_undo: boolean }

const when = (iso: string) => {
  const d = new Date(iso)
  return `${date(d.toLocaleDateString('en-CA'))} ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
}
const n = (v?: number) => (v ?? 0).toLocaleString('en-IN')

/** Imports of the last 30 days. A wrong one can be undone once: its entries and the accounts / items it made go. */
function RecentImports() {
  const qc = useQueryClient()
  const { data: runs = [], isLoading, error } = useQuery({ queryKey: ['imports'], queryFn: () => api<Run[]>('/imports') })
  const [undo, setUndo] = useState<Run | null>(null)
  const [done, setDone] = useState('')

  const brought = (r: Run) => {
    const c = r.undone_at ? r.counts.undo ?? {} : r.counts
    const parts = [
      [r.undone_at ? c.entries : c.vouchers, 'entries'], [c.ledgers, 'accounts'], [c.items, 'items'], [r.undone_at ? 0 : c.item_groups, 'item groups'],
      [r.undone_at ? c.groups : c.account_groups, 'groups'], [c.units, 'units'],
    ].filter(([v]) => Number(v) > 0).map(([v, l]) => `${n(Number(v))} ${Number(v) === 1 ? String(l).replace(/ies$/, 'y').replace(/s$/, '') : l}`)
    if (!r.undone_at && r.changed) parts.push(r.changed === 1 ? '1 existing account updated' : `${n(r.changed)} existing accounts updated`)
    return parts.join(', ') || 'Nothing new'
  }

  return (
    <Card className="mb-4 p-5">
      <p className="mb-1 font-semibold">Recent imports</p>
      <p className="mb-3 text-sm text-slate-600">Imported a wrong file, or into the wrong company? You can <b>undo an import once</b>, within 30 days. Its entries are removed, and so are the accounts and items it made, unless your own entries use them (those stay). Tally imports made before undo existed are listed here too.</p>
      {done && <p className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{done}</p>}
      {error && <div className="mb-3"><ErrorBox error={error as ApiError} /></div>}
      {!error && !isLoading && !runs.length && (
        <p className="rounded-xl border border-dashed px-3 py-4 text-sm text-slate-500">No imports yet. After your next Tally import it will show here with an <b>Undo this import</b> button.</p>
      )}
      {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
      {runs.length > 0 && <div className="divide-y rounded-xl border">
        {runs.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-slate-800">{r.legacy ? 'Old import (made before undo existed)' : r.file_name || 'Tally file'} <span className="font-normal text-slate-500">· {when(r.created_at)}{r.user ? ` · ${r.user}` : ''}</span></p>
              <p className="text-xs text-slate-500">{r.undone_at ? 'Removed: ' : ''}{brought(r)}{!r.finished_at && !r.undone_at ? ' · stopped part way' : ''}</p>
            </div>
            {r.undone_at
              ? <Badge tone="slate">Undone {when(r.undone_at)}{r.undone_by ? ` by ${r.undone_by}` : ''}</Badge>
              : <Button variant="secondary" onClick={() => { setDone(''); setUndo(r) }}><Undo2 className="size-4" /> Undo this import</Button>}
          </div>
        ))}
      </div>}
      {undo && (
        <SafeDelete open={!!undo} onClose={() => setUndo(null)} title="Undo this import?" action="Undo import"
          what={undo.legacy
            ? `This removes the Tally entries imported on ${when(undo.created_at)} (${brought(undo)}). Entries you typed yourself stay, and so do accounts and items they use. This import was made before undo existed, so opening balances that it changed on accounts that were already here cannot be put back: please check them after. An import can be undone only once.`
            : `This removes what "${undo.file_name || 'this file'}" brought in on ${when(undo.created_at)}: ${brought(undo)}. Entries you changed after the import also go. Accounts that were already here get their old opening balance back. An import can be undone only once.`}
          url={`/imports/${undo.id}/undo`}
          onDone={(m) => { setUndo(null); setDone(m); qc.invalidateQueries() }}>
          <UndoPreview id={undo.id} />
        </SafeDelete>
      )}
    </Card>
  )
}

type Preview = { by_type: Record<string, number>; first_date: string | null; last_date: string | null; ledgers: string[]; items: string[]; groups: string[]; other_entries: number }

/** Exactly what the undo takes away, so the user can check before typing the code. */
function UndoPreview({ id }: { id: number }) {
  const { data: p, error } = useQuery({ queryKey: ['imports', id, 'preview'], queryFn: () => api<Preview>(`/imports/${id}/preview`) })
  if (error) return <ErrorBox error={error as ApiError} />
  if (!p) return <p className="text-sm text-slate-500">Checking what will be removed…</p>
  const list = (label: string, names: string[]) => names.length > 0 && (
    <p><b>{label}:</b> {names.slice(0, 40).join(', ')}{names.length > 40 ? ` and more` : ''}</p>
  )
  return (
    <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-xl border bg-slate-50 p-3 text-xs text-slate-700">
      <p className="font-semibold text-slate-800">What will be removed</p>
      {Object.keys(p.by_type).length > 0
        ? <p><b>Entries:</b> {Object.entries(p.by_type).map(([t, c]) => `${(VOUCHER_LABEL[t] ?? t)} ${n(c)}`).join(', ')}{p.first_date ? ` (dated ${date(p.first_date)} to ${date(p.last_date)})` : ''}</p>
        : <p>No entries.</p>}
      {list('Accounts (if not used by your other entries)', p.ledgers)}
      {list('Items', p.items)}
      {list('Groups', p.groups)}
      <p className="text-emerald-700"><b>Stays:</b> {n(p.other_entries)} other entries in this company.</p>
    </div>
  )
}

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
      <p className="font-medium text-emerald-800">Import finished. {result.ledgers} accounts, {result.groups} groups, {result.items} items{result.item_groups > 0 && ` (in ${result.item_groups} new item groups)`} and {result.units} units are in.</p>
      {result.import_id
        ? <p className="text-slate-600">Wrong file, or the wrong company? Use <b>Undo this import</b> under Recent imports below (once).</p>
        : <p className="text-slate-600">Nothing new came in from this file: everything in it was already in this company. So this upload is not listed under Recent imports and there is nothing to undo. To undo the first time this data came in, use the button next to that import below.</p>}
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

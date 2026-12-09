import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, Upload } from 'lucide-react'
import { ApiError, download, upload } from '../lib/api'
import { fyStart, today } from '../lib/format'
import { Button, Card, ErrorBox, Field, Input, PageHeader } from '../components/ui'

/** Tally import and export. */
export default function DataTools() {
  const qc = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<any>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [from, setFrom] = useState(fyStart())
  const [to, setTo] = useState(today())

  const onFile = async (file: File) => {
    setBusy(true); setError(null); setResult(null)
    const form = new FormData()
    form.append('file', file)
    try {
      setResult(await upload('/tally/import', form))
      qc.invalidateQueries()
    } catch (e) { setError(e as ApiError) } finally { setBusy(false); if (fileRef.current) fileRef.current.value = '' }
  }

  return (
    <div className="max-w-3xl">
      <PageHeader title="Tally import / export" subtitle="Move your data between Tally (ERP 9 or Prime) and ClearTally." />
      <ErrorBox error={error} />

      <Card className="mb-4 p-5">
        <p className="mb-1 font-semibold">Import from Tally</p>
        <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>In Tally open <b>Display More Reports → Day Book</b> (for entries) or <b>List of Accounts</b> (for masters).</li>
          <li>Press <b>Alt+E</b> (Export), choose format <b>XML (Data Interchange)</b>, and export.</li>
          <li>Best: export <b>Masters + Transactions together</b>. A Day Book file alone also works: accounts it names are created for you, and you can check their group after.</li>
          <li>Uploading the same file twice never creates duplicates. Files up to 50 MB.</li>
        </ol>
        <input ref={fileRef} type="file" accept=".xml,.txt" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        <Button size="lg" loading={busy} onClick={() => fileRef.current?.click()}><Upload className="size-4" /> Upload Tally XML</Button>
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

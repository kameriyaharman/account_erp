import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { ApiError, api, post, put } from '../lib/api'
import { useItems } from '../lib/hooks'
import { date, money, today } from '../lib/format'
import { Button, Card, ErrorBox, Field, Input, PageHeader } from '../components/ui'
import { Picker } from '../components/Picker'
import type { Company } from '../lib/auth'
import { useSaveKeys } from '../lib/shortcuts'

type Row = { item_id: number | null; qty: string; rate: string }
const blank = (): Row => ({ item_id: null, qty: '', rate: '' })

/**
 * Stock journal, like Tally: items used up on one side, items made or received on the other.
 * Examples: raw material into finished goods, repacking a bulk bag into small packs, writing off damaged stock.
 * It changes only stock, not your accounts.
 */
export function StockJournalForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: items = [] } = useItems()
  const existing = useQuery({ queryKey: ['voucher', id], queryFn: () => api(`/vouchers/${id}`), enabled: !!id })
  const [vDate, setVDate] = useState(today())
  const [narration, setNarration] = useState('')
  const [out, setOut] = useState<Row[]>([blank()])
  const [inn, setInn] = useState<Row[]>([blank()])
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const v = existing.data
    if (!v) return
    setVDate(v.date); setNarration(v.narration ?? '')
    const rows = (k: string) => v.items.filter((i: any) => i.line_kind === k).map((i: any) => ({ item_id: i.item_id, qty: String(Number(i.qty)), rate: String(Number(i.rate)) }))
    const o = rows('out'); const n = rows('in')
    setOut(o.length ? o : [blank()]); setInn(n.length ? n : [blank()])
  }, [existing.data])

  const opts = items.filter((i) => i.type === 'goods').map((i) => ({ id: i.id, label: i.name, sub: i.unit?.name }))
  const unit = (itemId: number | null) => items.find((i) => i.id === itemId)?.unit?.name ?? ''
  const value = (rows: Row[]) => rows.reduce((s, r) => s + Number(r.qty || 0) * Number(r.rate || 0), 0)

  const save = async () => {
    setError(null); setBusy(true)
    const pack = (rows: Row[], direction: 'in' | 'out') => rows.filter((r) => r.item_id && Number(r.qty) > 0)
      .map((r) => ({ item_id: r.item_id, qty: Number(r.qty), rate: r.rate === '' ? null : Number(r.rate), direction }))
    const body = { type: 'stock_journal', date: vDate, narration: narration || null, stock_lines: [...pack(out, 'out'), ...pack(inn, 'in')] }
    try {
      const v = id ? await put(`/vouchers/${id}`, body) : await post('/vouchers', body)
      qc.invalidateQueries()
      navigate(`/stock-journal/${v.id}`)
    } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }

  useSaveKeys(() => { if (!busy) save() })
  const side = (title: string, hint: string, rows: Row[], set: (r: Row[]) => void, ratePlaceholder: string) => (
    <Card className="space-y-3 p-5">
      <div>
        <p className="font-semibold text-slate-900">{title}</p>
        <p className="text-xs text-slate-500">{hint}</p>
      </div>
      <div className="hidden grid-cols-[minmax(0,1fr)_110px_120px_36px] gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 md:grid"><span>Item</span><span className="text-right">Qty</span><span className="text-right">Rate ₹</span><span /></div>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_90px_100px_32px] items-center gap-2 md:grid-cols-[minmax(0,1fr)_110px_120px_36px]">
          <Picker value={r.item_id} options={opts} placeholder="Search item" onChange={(itemId) => set(rows.map((x, j) => (j === i ? { ...x, item_id: itemId } : x)))} />
          <div className="relative"><Input className="pr-10 text-right" inputMode="decimal" value={r.qty} onChange={(e) => set(rows.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} /><span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">{unit(r.item_id)}</span></div>
          <Input className="text-right" inputMode="decimal" placeholder={ratePlaceholder} value={r.rate} onChange={(e) => set(rows.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} />
          <button type="button" onClick={() => set(rows.length > 1 ? rows.filter((_, j) => j !== i) : [blank()])} className="p-2 text-slate-400 hover:text-red-600" aria-label="Remove"><Trash2 className="size-4" /></button>
        </div>
      ))}
      <button type="button" onClick={() => set([...rows, blank()])} className="flex items-center gap-1 text-sm font-medium text-brand-700"><Plus className="size-4" /> Add item</button>
      {value(rows) > 0 && <p className="text-right text-sm text-slate-600">Value of rates typed: <span className="font-semibold num">{money(value(rows))}</span></p>}
    </Card>
  )

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={id ? 'Edit stock journal' : 'Stock journal'} back="/stock-journal"
        subtitle="Move stock from some items into others. It changes only stock, not your accounts." />
      <ErrorBox error={error} />
      <div className="space-y-4">
        <Card className="grid gap-3 p-5 sm:grid-cols-[180px_1fr]">
          <Field label="Date"><Input type="date" value={vDate} onChange={(e) => setVDate(e.target.value)} /></Field>
          <Field label="Note (optional)"><Input value={narration} onChange={(e) => setNarration(e.target.value)} placeholder="e.g. 50 kg sugar packed into 1 kg packets" /></Field>
        </Card>
        {side('Used up (stock goes out)', 'Raw material used, item repacked, or damaged stock written off. Leave the rate empty to use the average cost.', out, setOut, 'Avg. cost')}
        {side('Made / received (stock comes in)', 'Finished goods or new packs. Leave the rate empty to share the used-up value across these items.', inn, setInn, 'Auto')}
      </div>
      <Button size="lg" className="mt-4 w-full" onClick={save} disabled={busy}>Save stock journal</Button>
    </div>
  )
}

/** Printable stock journal: items out and items in, with qty, rate and value. */
export function StockJournalDocument({ v, company }: { v: any; company: Company | null }) {
  const table = (title: string, kind: string) => {
    const rows = v.items.filter((i: any) => i.line_kind === kind)
    if (!rows.length) return null
    return (
      <div className="mt-6">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{title}</p>
        <table className="w-full">
          <thead><tr className="border-b border-slate-200 text-left text-[10.5px] font-semibold uppercase tracking-wider text-slate-500"><th className="py-2">Item</th><th className="py-2 text-right">Qty</th><th className="py-2 text-right">Rate ₹</th><th className="py-2 text-right">Value ₹</th></tr></thead>
          <tbody>
            {rows.map((i: any) => <tr key={i.id} className="border-b border-slate-100"><td className="py-2 font-medium text-slate-800">{i.description}</td><td className="py-2 text-right num">{Number(i.qty)} {i.unit}</td><td className="py-2 text-right num">{money(i.rate)}</td><td className="py-2 text-right num">{money(i.taxable_value)}</td></tr>)}
            <tr><td className="py-2 font-semibold" colSpan={3}>Total</td><td className="py-2 text-right font-semibold num">{money(rows.reduce((s: number, i: any) => s + Number(i.taxable_value), 0))}</td></tr>
          </tbody>
        </table>
      </div>
    )
  }
  return (
    <div className="print-area mx-auto max-w-[860px] rounded-2xl bg-white p-6 text-[13px] shadow-lift ring-1 ring-slate-200/70 md:p-10 print:max-w-none print:px-2 print:py-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-display text-xl font-extrabold text-brand-900">{company?.name}</p>
          {company?.gstin && <p className="font-semibold">GSTIN: <span className="font-mono">{company.gstin}</span></p>}
        </div>
        <div className="text-right">
          <p className="font-display text-2xl font-extrabold uppercase text-brand-900">Stock journal</p>
          <p className="font-semibold text-slate-900">{v.number}</p>
          <p className="text-slate-500">{date(v.date)}</p>
        </div>
      </div>
      {table('Used up (out)', 'out')}
      {table('Made / received (in)', 'in')}
      {v.narration && <p className="mt-6 text-slate-600"><span className="font-semibold">Note:</span> {v.narration}</p>}
    </div>
  )
}

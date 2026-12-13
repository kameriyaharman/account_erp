import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { ApiError, api, post, put } from '../lib/api'
import { useItems } from '../lib/hooks'
import { date, money, today } from '../lib/format'
import { Button, Card, ErrorBox, Field, Input, PageHeader } from '../components/ui'
import { Picker } from '../components/Picker'
import { batchText } from '../components/InvoicePrint'
import type { Company } from '../lib/auth'
import { useSaveKeys } from '../lib/shortcuts'

type Row = { item_id: number | null; qty: string; rate: string; batch_no: string; lot_no: string; mfg_date: string; exp_date: string; auto?: boolean }
const blank = (): Row => ({ item_id: null, qty: '', rate: '', batch_no: '', lot_no: '', mfg_date: '', exp_date: '' })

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
    const rows = (k: string) => v.items.filter((i: any) => i.line_kind === k).map((i: any) => ({ item_id: i.item_id, qty: String(Number(i.qty)), rate: String(Number(i.rate)), batch_no: i.batch_no ?? '', lot_no: i.lot_no ?? '', mfg_date: i.mfg_date ?? '', exp_date: i.exp_date ?? '' }))
    const o = rows('out'); const n = rows('in')
    setOut(o.length ? o : [blank()]); setInn(n.length ? n : [blank()])
  }, [existing.data])

  // stock in hand on the journal date, shown as soon as an item is picked
  const stock = useQuery({ queryKey: ['stock', vDate], queryFn: () => api<{ item_id: number; closing_qty: number }[]>('/reports/stock', { query: { to: vDate } }) })
  const inHand = (itemId: number | null) => stock.data?.find((x) => x.item_id === itemId)?.closing_qty
  const opts = items.filter((i) => i.type === 'goods').map((i) => {
    const q = inHand(i.id)
    return { id: i.id, label: i.name, sub: [i.unit?.name, q !== undefined && `${q} in stock`].filter(Boolean).join(' · ') }
  })
  const unit = (itemId: number | null) => items.find((i) => i.id === itemId)?.unit?.name ?? ''
  const qtyRefs = useRef<Record<string, HTMLInputElement | null>>({})
  // raw material picked on the used-up side: fill its finished goods on the made side (1 bread -> 10 sandwiches).
  // A filled row stays editable; once the user changes it, it is left alone.
  const setOutAuto = (rows: Row[]) => {
    setOut(rows)
    const need = new Map<number, number>()
    for (const r of rows) {
      const it = items.find((x) => x.id === r.item_id)
      if (it?.item_kind !== 'raw' || !it.makes_item_id || !(Number(r.qty) > 0)) continue
      need.set(it.makes_item_id, (need.get(it.makes_item_id) ?? 0) + Number(r.qty) * Number(it.makes_qty || 1))
    }
    setInn((cur) => {
      let next = cur.filter((r) => !r.auto || (r.item_id && need.has(r.item_id)))
      need.forEach((q, itemId) => {
        const qty = String(Math.round(q * 1000) / 1000)
        const at = next.findIndex((r) => r.item_id === itemId)
        if (at >= 0) { if (next[at].auto) next = next.map((r, j) => (j === at ? { ...r, qty } : r)) }
        else next = [...next.filter((r) => r.item_id || r.qty), { ...blank(), item_id: itemId, qty, auto: true }]
      })
      return next.length ? next : [blank()]
    })
  }
  const value = (rows: Row[]) => rows.reduce((s, r) => s + Number(r.qty || 0) * Number(r.rate || 0), 0)

  const save = async () => {
    setError(null); setBusy(true)
    // an item picked without a quantity is a mistake: say so instead of dropping the line
    const missing = [...out, ...inn].find((r) => r.item_id && !(Number(r.qty) > 0))
    if (missing) {
      setBusy(false)
      setError(new ApiError(422, `Enter the quantity for ${items.find((i) => i.id === missing.item_id)?.name ?? 'the item'}.`))
      return
    }
    const pack = (rows: Row[], direction: 'in' | 'out') => rows.filter((r) => r.item_id && Number(r.qty) > 0)
      .map((r) => ({ item_id: r.item_id, qty: Number(r.qty), rate: r.rate === '' ? null : Number(r.rate), direction,
        batch_no: r.batch_no || null, lot_no: r.lot_no || null, mfg_date: r.mfg_date || null, exp_date: r.exp_date || null }))
    const body = { type: 'stock_journal', date: vDate, narration: narration || null, stock_lines: [...pack(out, 'out'), ...pack(inn, 'in')] }
    try {
      const v = id ? await put(`/vouchers/${id}`, body) : await post('/vouchers', body)
      qc.invalidateQueries()
      navigate(`/stock-journal/${v.id}`)
    } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }

  useSaveKeys(() => { if (!busy) save() })
  const side = (title: string, hint: string, rows: Row[], set: (r: Row[]) => void, ratePlaceholder: string, direction: 'in' | 'out') => (
    <Card className="space-y-3 p-5">
      <div>
        <p className="font-semibold text-slate-900">{title}</p>
        <p className="text-xs text-slate-500">{hint}</p>
      </div>
      <div className="hidden grid-cols-[minmax(0,1fr)_130px_120px_36px] gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 md:grid"><span>Item</span><span className="text-right">Quantity</span><span className="text-right">Rate ₹</span><span /></div>
      {rows.map((r, i) => {
        const upd = (patch: Partial<Row>) => set(rows.map((x, j) => (j === i ? { ...x, ...patch, ...(direction === 'in' && ('qty' in patch || 'item_id' in patch) ? { auto: false } : {}) } : x)))
        const it = items.find((x) => x.id === r.item_id)
        const have = inHand(r.item_id)
        const short = r.item_id && direction === 'out' && have !== undefined && Number(r.qty) > have
        const bf = it?.batch_fields ?? []
        const key = `${direction}-${i}`
        return (
          <div key={i} className="rounded-xl border border-slate-100 p-2.5 md:border-0 md:p-0">
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_32px] items-start gap-2 md:grid-cols-[minmax(0,1fr)_130px_120px_36px]">
              <div className="col-span-2 min-w-0 md:col-span-1">
                <Picker value={r.item_id} options={opts} placeholder="Search item" onChange={(itemId) => { upd({ item_id: itemId }); setTimeout(() => qtyRefs.current[key]?.focus(), 30) }} />
                {r.auto && <p className="mt-1 text-[11.5px] font-medium text-teal-700">Filled from the raw material. You can change it.</p>}
                {r.item_id && <p className="mt-1 text-[11.5px] text-slate-500">In stock: <b className={have !== undefined && have <= 0 ? 'text-red-600' : 'text-slate-700'}>{have ?? '—'} {unit(r.item_id)}</b></p>}
              </div>
              <button type="button" onClick={() => set(rows.length > 1 ? rows.filter((_, j) => j !== i) : [blank()])} className="p-2 text-slate-400 hover:text-red-600 md:order-last" aria-label="Remove"><Trash2 className="size-4" /></button>
              <label className="block text-[11px] text-slate-500 md:text-transparent md:[&>span]:hidden"><span>Quantity ({unit(r.item_id) || 'unit'})</span>
                <div className="relative"><Input ref={(el) => { qtyRefs.current[key] = el }} className={`pr-12 text-right ${r.item_id && !r.qty ? 'border-amber-400' : ''}`} inputMode="decimal" placeholder="Qty" value={r.qty} onChange={(e) => upd({ qty: e.target.value.replace(/[^\d.]/g, '') })} /><span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">{unit(r.item_id)}</span></div>
              </label>
              <label className="block text-[11px] text-slate-500 md:[&>span]:hidden"><span>Rate ₹</span>
                <Input className="text-right" inputMode="decimal" placeholder={ratePlaceholder} value={r.rate} onChange={(e) => upd({ rate: e.target.value })} />
              </label>
            </div>
            {short && <p className="mt-1 text-[11.5px] text-amber-700">Only {have} {unit(r.item_id)} in stock on this date. Saving will take stock below zero.</p>}
            {bf.length > 0 && (
              <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
                {bf.includes('batch') && <label className="text-[11px] text-slate-500">Batch no.<Input className="!h-8 !px-2 text-[12px]" value={r.batch_no} onChange={(e) => upd({ batch_no: e.target.value })} maxLength={40} /></label>}
                {bf.includes('lot') && <label className="text-[11px] text-slate-500">Lot no.<Input className="!h-8 !px-2 text-[12px]" value={r.lot_no} onChange={(e) => upd({ lot_no: e.target.value })} maxLength={40} /></label>}
                {bf.includes('mfg') && <label className="text-[11px] text-slate-500">Mfg date<Input type="date" className="!h-8 !px-2 text-[12px]" value={r.mfg_date} onChange={(e) => upd({ mfg_date: e.target.value })} /></label>}
                {bf.includes('expiry') && <label className="text-[11px] text-slate-500">Expiry date<Input type="date" className="!h-8 !px-2 text-[12px]" value={r.exp_date} onChange={(e) => upd({ exp_date: e.target.value })} /></label>}
                {r.mfg_date && r.exp_date && r.mfg_date > r.exp_date && <p className="col-span-full text-[11px] text-red-600">Expiry date is before the mfg date.</p>}
              </div>
            )}
          </div>
        )
      })}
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
        {side('Used up (stock goes out)', 'Raw material used, item repacked, or damaged stock written off. Leave the rate empty to use the average cost.', out, setOutAuto, 'Avg. cost', 'out')}
        {side('Made / received (stock comes in)', 'Finished goods or new packs. Leave the rate empty to share the used-up value across these items.', inn, setInn, 'Auto', 'in')}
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
            {rows.map((i: any) => <tr key={i.id} className="border-b border-slate-100"><td className="py-2 font-medium text-slate-800">{i.description}{batchText(i) && <span className="block text-[11px] font-normal text-slate-500">{batchText(i)}</span>}</td><td className="py-2 text-right num">{Number(i.qty)} {i.unit}</td><td className="py-2 text-right num">{money(i.rate)}</td><td className="py-2 text-right num">{money(i.taxable_value)}</td></tr>)}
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

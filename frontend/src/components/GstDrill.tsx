import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Download, Eye, EyeOff, RotateCcw, X } from 'lucide-react'
import { api } from '../lib/api'
import { date, money, voucherPath } from '../lib/format'
import { exportCsv } from '../pages/Reports'
import { Button, Modal, Spinner } from './ui'
import { RowTick, useRemovedLines, useRowNav } from './LineTools'

export type DrillTarget = { ret: 'gstr1' | 'gstr3b' | 'gstr2a'; key: string; title: string }
type Amounts = { txval: number; igst: number; cgst: number; sgst: number; cess: number; tax: number }
type Bill = Amounts & { voucher_id: number; type: string; number: string; ref: string | null; date: string; party: string | null; gstin: string | null }
type Party = Amounts & { id: string; party: string; gstin: string | null; bills: number; hidden: number; ids: number[] }
type Rate = Amounts & { rate: number; bills: number }
type Drill = { bills: Bill[]; parties: Party[]; rates: Rate[]; total: Amounts }

const VIEWS = [['bills', 'Bill-wise'], ['parties', 'Party-wise'], ['rates', 'Summary (rate-wise)']] as const
const AMT = ['txval', 'igst', 'cgst', 'sgst', 'cess', 'tax'] as const
const zero = (): Amounts => ({ txval: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, tax: 0 })
const add = (to: Amounts, b: Amounts) => { for (const k of AMT) to[k] = Math.round((to[k] + Number(b[k] || 0)) * 100) / 100 }
const partyId = (b: { party: string | null; gstin: string | null }) => `${b.party ?? '—'}|${b.gstin ?? ''}`

/** "Tap an amount" on GSTR-1 / 3B / 2A: the bills behind it, bill-wise, party-wise or rate-wise. Each bill opens. */
export function GstDrill({ target, from, to, onClose }: { target: DrillTarget | null; from: string; to: string; onClose: () => void }) {
  return createPortal(
    <Modal open={!!target} onClose={onClose} title={target?.title ?? ''} wide>
      {target && <DrillBody target={target} from={from} to={to} />}
    </Modal>,
    document.body,
  )
}

/**
 * For reconciling: Up/Down move, Space selects, "Hide" takes bills out of this list (for this user only).
 * A hidden bill is not deleted and the return does not change; the totals here simply leave it out.
 */
function DrillBody({ target, from, to }: { target: DrillTarget; from: string; to: string }) {
  const nav = useNavigate()
  const [view, setView] = useState<(typeof VIEWS)[number][0]>('bills')
  const [party, setParty] = useState<string | null>(null)
  const [showHidden, setShowHidden] = useState(false)
  const { data } = useQuery({
    queryKey: ['gst-drill', target.ret, target.key, from, to],
    queryFn: () => api<Drill>('/reports/gst-drill', { query: { ret: target.ret, key: target.key, from, to } }),
  })
  const hide = useRemovedLines(`gst:${target.ret}:${target.key.toLowerCase().replace(/[^a-z0-9_.:-]/g, '')}`.slice(0, 60))
  const all = useMemo(() => data?.bills ?? [], [data])
  const hiddenHere = all.filter((b) => hide.removed.has(b.voucher_id))

  const parties = useMemo(() => {
    const m = new Map<string, Party>()
    for (const b of all) {
      const id = partyId(b)
      const p = m.get(id) ?? { id, party: b.party ?? '—', gstin: b.gstin, bills: 0, hidden: 0, ids: [], ...zero() }
      p.ids.push(b.voucher_id)
      if (hide.removed.has(b.voucher_id)) p.hidden++
      else { p.bills++; add(p, b) }
      m.set(id, p)
    }
    return [...m.values()].filter((p) => showHidden || p.bills > 0).sort((a, b) => b.tax - a.tax || a.party.localeCompare(b.party))
  }, [all, hide.removed, showHidden])
  const bills = useMemo(() => all.filter((b) => (!party || partyId(b) === party) && (showHidden || !hide.removed.has(b.voucher_id))), [all, party, showHidden, hide.removed])
  const total = useMemo(() => {
    const t = zero()
    for (const b of all) if (!hide.removed.has(b.voucher_id) && (view !== 'bills' || !party || partyId(b) === party)) add(t, b)
    return t
  }, [all, hide.removed, party, view])
  const inScope = (b: Bill) => view !== 'bills' || !party || partyId(b) === party
  const liveCount = all.filter((b) => !hide.removed.has(b.voucher_id) && inScope(b)).length
  const hiddenScope = hiddenHere.filter(inScope).length

  const openBill = (b: Bill) => nav(`/${voucherPath(b.type)}/${b.voucher_id}`)
  const openParty = (id: string) => { setParty(id); setView('bills') }
  const doHide = async (ids: number[]) => { if (ids.length) { await hide.remove(ids); bn.setSelected(new Set()); pn.setSelected(new Set()) } }
  const restoreLast = () => { const last = hide.list.filter((id) => all.some((b) => b.voucher_id === id)).pop(); if (last) hide.restore([last]) }

  const bn = useRowNav(bills.map((b) => b.voucher_id), { inDialog: true, enabled: view === 'bills', onOpen: (i) => openBill(bills[i]), onRemove: (ids) => doHide(ids.filter((id) => !hide.removed.has(id))), onRestoreLast: restoreLast })
  const pn = useRowNav(parties.map((_, i) => i), { inDialog: true, enabled: view === 'parties', onOpen: (i) => parties[i] && openParty(parties[i].id), onRemove: (idx) => doHide(idx.flatMap((i) => parties[i]?.ids ?? []).filter((id) => !hide.removed.has(id))), onRestoreLast: restoreLast })

  const selBills = view === 'bills' ? [...bn.selected] : view === 'parties' ? [...pn.selected].flatMap((i) => parties[i]?.ids ?? []) : []
  const selHidden = selBills.filter((id) => hide.removed.has(id))
  const selLive = selBills.filter((id) => !hide.removed.has(id))
  const selCount = view === 'bills' ? bn.selected.size : view === 'parties' ? pn.selected.size : 0

  const tax = (r: Amounts) => <>
    <td className="px-2 text-right num">{money(r.txval)}</td><td className="px-2 text-right num">{money(r.igst)}</td>
    <td className="px-2 text-right num">{money(r.cgst)}</td><td className="px-2 text-right num">{money(r.sgst)}</td><td className="px-3 text-right num font-medium">{money(r.tax)}</td>
  </>
  const heads = <><th className="px-2 text-right">Taxable</th><th className="px-2 text-right">IGST</th><th className="px-2 text-right">CGST</th><th className="px-2 text-right">SGST</th><th className="px-3 text-right">Total tax</th></>
  const csv = () => {
    if (!data) return
    const amt = (r: Amounts) => AMT.map((k) => r[k])
    const h = ['Taxable', 'IGST', 'CGST', 'SGST', 'Cess', 'Total tax']
    const live = (b: Bill) => !hide.removed.has(b.voucher_id)
    exportCsv(`${target.title}-${view}`, view === 'bills' ? [['Date', 'Bill no.', 'Party', 'GSTIN', ...h], ...bills.filter(live).map((b) => [date(b.date), b.ref || b.number, b.party ?? '', b.gstin ?? '', ...amt(b)])]
      : view === 'parties' ? [['Party', 'GSTIN', 'Bills', ...h], ...parties.filter((p) => p.bills > 0).map((p) => [p.party, p.gstin ?? '', p.bills, ...amt(p)])]
        : [['GST rate %', 'Bills', ...h], ...data.rates.map((r) => [r.rate, r.bills, ...amt(r)])])
  }
  const partyName = party ? parties.find((p) => p.id === party)?.party ?? all.find((b) => partyId(b) === party)?.party ?? '' : ''
  const small = '!h-8 !px-2.5 !text-xs'

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-slate-500">{date(from)} to {date(to)} · tap a bill number to open it{view === 'parties' ? ' · tap a party to see its bills' : ''}</p>
        <Button variant="secondary" className="ml-auto" disabled={!data} onClick={csv}><Download className="size-4" /> Excel (CSV)</Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {VIEWS.map(([k, l]) => <button key={k} type="button" onClick={() => { setView(k); if (k !== 'bills') setParty(null) }} className={`rounded-full px-3 py-1 text-[12.5px] font-medium ring-1 ${view === k ? 'bg-brand-800 text-white ring-brand-800' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'}`}>{l}</button>)}
        {view === 'bills' && party && (
          <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-1 pl-3 pr-1 text-[12.5px] font-medium text-brand-800 ring-1 ring-brand-200">
            Party: <span className="max-w-[180px] truncate">{partyName}</span>
            <button type="button" aria-label="Show all parties" title="Show all parties" onClick={() => setParty(null)} className="rounded-full p-0.5 hover:bg-brand-100"><X className="size-3.5" /></button>
          </span>
        )}
      </div>

      {view !== 'rates' && data && all.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-500">
          <span className="hidden md:inline"><K>↑</K><K>↓</K> move · <K>Space</K> select · <K>Enter</K> open · <K>Alt+R</K> hide · <K>Alt+U</K> unhide last</span>
          <span className="flex-1" />
          {selCount > 0 && <span className="font-medium text-slate-700">{selCount} selected</span>}
          {selLive.length > 0 && <Button variant="secondary" className={small} loading={hide.busy} onClick={() => doHide(selLive)}><EyeOff className="size-3.5" /> Hide {selLive.length} bill{selLive.length > 1 ? 's' : ''}</Button>}
          {selHidden.length > 0 && <Button variant="secondary" className={small} loading={hide.busy} onClick={async () => { await hide.restore(selHidden); bn.setSelected(new Set()); pn.setSelected(new Set()) }}><Eye className="size-3.5" /> Unhide {selHidden.length}</Button>}
          {hiddenHere.length > 0 && <>
            <label className="flex cursor-pointer items-center gap-1.5 font-medium text-amber-800"><input type="checkbox" className="size-3.5 accent-amber-600" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show {hiddenHere.length} hidden</label>
            <Button variant="secondary" className={small} loading={hide.busy} onClick={() => hide.restore(hiddenHere.map((b) => b.voucher_id))}><RotateCcw className="size-3.5" /> Unhide all</Button>
          </>}
        </div>
      )}
      {hiddenHere.length > 0 && view !== 'rates' && (
        <p className="rounded-lg border border-dashed border-amber-300 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
          {hiddenHere.length} {hiddenHere.length === 1 ? 'bill is' : 'bills are'} hidden here, so the totals leave {hiddenHere.length === 1 ? 'it' : 'them'} out. Nothing is deleted and your GST return does not change.
        </p>
      )}
      {hiddenHere.length > 0 && view === 'rates' && <p className="text-xs text-slate-500">The rate-wise summary counts every bill, the hidden ones too.</p>}

      {!data ? <Spinner /> : (
        <div className="max-h-[56vh] overflow-auto rounded-xl ring-1 ring-slate-200">
          <table className="w-full min-w-[760px] text-[12.5px]">
            <thead className="sticky top-0 z-[1] bg-slate-50 text-[10.5px] font-semibold uppercase tracking-wider text-slate-700">
              {view === 'bills' && <tr><th className="w-8 py-2 pl-3" /><th className="px-2 py-2 text-left">Date</th><th className="text-left">Bill no.</th><th className="text-left">Party</th>{heads}</tr>}
              {view === 'parties' && <tr><th className="w-8 py-2 pl-3" /><th className="px-2 py-2 text-left">Party</th><th className="px-2 text-right">Bills</th>{heads}</tr>}
              {view === 'rates' && <tr><th className="px-3 py-2 text-left">GST rate</th><th className="text-right">Bills</th>{heads}</tr>}
            </thead>
            <tbody ref={view === 'bills' ? bn.bodyRef : view === 'parties' ? pn.bodyRef : undefined}>
              {view === 'bills' && bills.map((b, i) => {
                const off = hide.removed.has(b.voucher_id)
                return (
                  <tr key={b.voucher_id} data-row={i} onClick={() => bn.setActive(i)} className={`cursor-default border-t border-slate-100 ${off ? 'row-removed' : bn.rowClass(i, b.voucher_id)}`}>
                    <td className="py-1.5 pl-3"><RowTick checked={bn.selected.has(b.voucher_id)} onChange={() => bn.toggle(b.voucher_id)} label={`Select bill ${b.ref || b.number}`} /></td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{date(b.date)}</td>
                    <td className="whitespace-nowrap"><Link to={`/${voucherPath(b.type)}/${b.voucher_id}`} className="font-medium text-brand-700 hover:underline">{b.ref || b.number}</Link>{off && <span className="ml-1.5 rounded bg-amber-100 px-1 text-[10px] font-semibold not-italic text-amber-800">Hidden</span>}</td>
                    <td className="max-w-[220px]"><p className="truncate">{b.party ?? '—'}</p>{b.gstin && <p className="font-mono text-[10.5px] text-slate-500">{b.gstin}</p>}</td>
                    {tax(b)}
                  </tr>
                )
              })}
              {view === 'parties' && parties.map((p, i) => (
                <tr key={p.id} data-row={i} onClick={() => openParty(p.id)} title="Tap to see the bills of this party" className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 ${p.bills === 0 ? 'row-removed' : pn.rowClass(i, i)}`}>
                  <td className="py-1.5 pl-3"><RowTick checked={pn.selected.has(i)} onChange={() => pn.toggle(i)} label={`Select ${p.party}`} /></td>
                  <td className="px-2 py-1.5"><p className="font-medium">{p.party}</p>{p.gstin && <p className="font-mono text-[10.5px] text-slate-500">{p.gstin}</p>}</td>
                  <td className="px-2 text-right whitespace-nowrap"><span className="inline-flex items-center font-medium text-brand-700">{p.bills}{p.hidden > 0 && <span className="ml-1 text-[10.5px] font-normal text-amber-700">+{p.hidden} hidden</span>}<ChevronRight className="size-3.5" /></span></td>
                  {tax(p)}
                </tr>
              ))}
              {view === 'rates' && data.rates.map((r) => (
                <tr key={r.rate} className="border-t border-slate-100"><td className="px-3 py-1.5 font-medium">{r.rate}%</td><td className="text-right num">{r.bills}</td>{tax(r)}</tr>
              ))}
              {all.length === 0 && <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-500">No bills in this box for the period.</td></tr>}
              {all.length > 0 && view !== 'rates' && (view === 'bills' ? bills : parties).length === 0 && <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-500">All bills here are hidden. Tick "Show hidden" to see them.</td></tr>}
            </tbody>
            {all.length > 0 && (
              <tfoot className="sticky bottom-0 border-t-2 border-slate-300 bg-slate-50 font-semibold">
                {view === 'rates'
                  ? <tr><td className="px-3 py-2" colSpan={2}>Total ({all.length} bills)</td>{tax(data.total)}</tr>
                  : <tr><td className="px-3 py-2" colSpan={view === 'bills' ? 4 : 3}>Total ({liveCount} bill{liveCount === 1 ? '' : 's'}{hiddenScope ? `, ${hiddenScope} hidden left out` : ''})</td>{tax(total)}</tr>}
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  )
}

function K({ children }: { children: string }) {
  return <kbd className="mx-0.5 rounded border border-slate-300 bg-white px-1 py-px font-sans text-[10px] font-semibold text-slate-600 shadow-[0_1px_0_#cbd5e1]">{children}</kbd>
}

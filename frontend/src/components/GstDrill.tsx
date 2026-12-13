import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { api } from '../lib/api'
import { date, money, voucherPath } from '../lib/format'
import { exportCsv } from '../pages/Reports'
import { Button, Modal, Spinner } from './ui'

export type DrillTarget = { ret: 'gstr1' | 'gstr3b' | 'gstr2a'; key: string; title: string }
type Amounts = { txval: number; igst: number; cgst: number; sgst: number; cess: number; tax: number }
type Bill = Amounts & { voucher_id: number; type: string; number: string; ref: string | null; date: string; party: string | null; gstin: string | null }
type Party = Amounts & { party: string; gstin: string | null; bills: number }
type Rate = Amounts & { rate: number; bills: number }
type Drill = { bills: Bill[]; parties: Party[]; rates: Rate[]; total: Amounts }

const VIEWS = [['bills', 'Bill-wise'], ['parties', 'Party-wise'], ['rates', 'Summary (rate-wise)']] as const

/** "Tap an amount" on GSTR-1 / 3B / 2A: the bills behind it, bill-wise, party-wise or rate-wise. Each bill opens. */
export function GstDrill({ target, from, to, onClose }: { target: DrillTarget | null; from: string; to: string; onClose: () => void }) {
  const [view, setView] = useState<(typeof VIEWS)[number][0]>('bills')
  const { data } = useQuery({
    queryKey: ['gst-drill', target?.ret, target?.key, from, to],
    queryFn: () => api<Drill>('/reports/gst-drill', { query: { ret: target!.ret, key: target!.key, from, to } }),
    enabled: !!target,
  })
  const tax = (r: Amounts) => <>
    <td className="px-2 text-right num">{money(r.txval)}</td><td className="px-2 text-right num">{money(r.igst)}</td>
    <td className="px-2 text-right num">{money(r.cgst)}</td><td className="px-2 text-right num">{money(r.sgst)}</td><td className="px-3 text-right num font-medium">{money(r.tax)}</td>
  </>
  const heads = <><th className="px-2 text-right">Taxable</th><th className="px-2 text-right">IGST</th><th className="px-2 text-right">CGST</th><th className="px-2 text-right">SGST</th><th className="px-3 text-right">Total tax</th></>
  const csv = () => {
    if (!data || !target) return
    const amt = (r: Amounts) => [r.txval, r.igst, r.cgst, r.sgst, r.cess, r.tax]
    const h = ['Taxable', 'IGST', 'CGST', 'SGST', 'Cess', 'Total tax']
    exportCsv(`${target.title}-${view}`, view === 'bills' ? [['Date', 'Bill no.', 'Party', 'GSTIN', ...h], ...data.bills.map((b) => [date(b.date), b.ref || b.number, b.party ?? '', b.gstin ?? '', ...amt(b)])]
      : view === 'parties' ? [['Party', 'GSTIN', 'Bills', ...h], ...data.parties.map((p) => [p.party, p.gstin ?? '', p.bills, ...amt(p)])]
        : [['GST rate %', 'Bills', ...h], ...data.rates.map((r) => [r.rate, r.bills, ...amt(r)])])
  }

  return createPortal(
    <Modal open={!!target} onClose={() => { setView('bills'); onClose() }} title={target?.title ?? ''} wide>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs text-slate-500">{date(from)} to {date(to)} · tap a bill number to open it</p>
          <Button variant="secondary" className="ml-auto" disabled={!data} onClick={csv}><Download className="size-4" /> Excel (CSV)</Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {VIEWS.map(([k, l]) => <button key={k} type="button" onClick={() => setView(k)} className={`rounded-full px-3 py-1 text-[12.5px] font-medium ring-1 ${view === k ? 'bg-brand-800 text-white ring-brand-800' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'}`}>{l}</button>)}
        </div>
        {!data ? <Spinner /> : (
          <div className="max-h-[60vh] overflow-auto rounded-xl ring-1 ring-slate-200">
            <table className="w-full min-w-[720px] text-[12.5px]">
              <thead className="sticky top-0 bg-slate-50 text-[10.5px] font-semibold uppercase tracking-wider text-slate-700">
                {view === 'bills' && <tr><th className="px-3 py-2 text-left">Date</th><th className="text-left">Bill no.</th><th className="text-left">Party</th>{heads}</tr>}
                {view === 'parties' && <tr><th className="px-3 py-2 text-left">Party</th><th className="text-right">Bills</th>{heads}</tr>}
                {view === 'rates' && <tr><th className="px-3 py-2 text-left">GST rate</th><th className="text-right">Bills</th>{heads}</tr>}
              </thead>
              <tbody>
                {view === 'bills' && data.bills.map((b) => (
                  <tr key={b.voucher_id} className="border-t border-slate-100">
                    <td className="px-3 py-1.5 whitespace-nowrap">{date(b.date)}</td>
                    <td><Link to={`/${voucherPath(b.type)}/${b.voucher_id}`} className="font-medium text-brand-700 hover:underline">{b.ref || b.number}</Link></td>
                    <td className="max-w-[220px]"><p className="truncate">{b.party ?? '—'}</p>{b.gstin && <p className="font-mono text-[10.5px] text-slate-500">{b.gstin}</p>}</td>
                    {tax(b)}
                  </tr>
                ))}
                {view === 'parties' && data.parties.map((p, i) => (
                  <tr key={i} className="border-t border-slate-100"><td className="px-3 py-1.5"><p className="font-medium">{p.party}</p>{p.gstin && <p className="font-mono text-[10.5px] text-slate-500">{p.gstin}</p>}</td><td className="text-right num">{p.bills}</td>{tax(p)}</tr>
                ))}
                {view === 'rates' && data.rates.map((r) => (
                  <tr key={r.rate} className="border-t border-slate-100"><td className="px-3 py-1.5 font-medium">{r.rate}%</td><td className="text-right num">{r.bills}</td>{tax(r)}</tr>
                ))}
                {data.bills.length === 0 && <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-500">No bills in this box for the period.</td></tr>}
              </tbody>
              {data.bills.length > 0 && (
                <tfoot className="sticky bottom-0 border-t-2 border-slate-300 bg-slate-50 font-semibold">
                  <tr><td className="px-3 py-2" colSpan={view === 'bills' ? 3 : 2}>Total ({data.bills.length} bills)</td>{tax(data.total)}</tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>
    </Modal>,
    document.body,
  )
}

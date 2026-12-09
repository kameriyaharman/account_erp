import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Download, FileText } from 'lucide-react'
import { api } from '../lib/api'
import { InvoiceDocument, VoucherDocument } from '../components/InvoicePrint'
import { Button, Spinner } from '../components/ui'
import { date, drcr, money } from '../lib/format'

/** Invoice page that a customer opens from a WhatsApp / email link. No login needed. */
export default function SharedInvoice() {
  const { id, sig } = useParams()
  const { data: v, isLoading, error } = useQuery({ queryKey: ['shared', id, sig], queryFn: () => api(`/public/invoices/${id}/${sig}`), retry: false })
  if (isLoading) return <Spinner />
  if (error || !v) return <div className="mx-auto max-w-md p-10 text-center text-slate-600">This link is not valid or the bill was removed. Please ask the sender for a new link.</div>
  const isInvoice = ['sales', 'purchase', 'credit_note', 'debit_note'].includes(v.type)
  return (
    <div className="min-h-screen bg-slate-100 px-3 py-6 md:py-10 print:bg-white print:p-0">
      <div className="no-print mx-auto mb-4 flex max-w-[860px] items-center justify-between gap-3">
        <p className="text-sm text-slate-600">{v.print?.company?.name}</p>
        <Button onClick={() => window.print()}><Download className="size-4" /> Download PDF</Button>
      </div>
      {isInvoice ? <InvoiceDocument v={v} company={null} /> : <VoucherDocument v={v} company={null} />}
    </div>
  )
}

/** A customer's own account statement, opened from a shared link. Each bill can be opened and downloaded. */
export function SharedLedger() {
  const { id, sig } = useParams()
  const { data, isLoading, error } = useQuery({ queryKey: ['shared-ledger', id, sig], queryFn: () => api<any>(`/public/ledger/${id}/${sig}`), retry: false })
  if (isLoading) return <Spinner />
  if (error || !data) return <div className="mx-auto max-w-md p-10 text-center text-slate-600">This link is not valid. Please ask the sender for a new link.</div>
  return (
    <div className="min-h-screen bg-slate-100 px-3 py-6 md:py-10 print:bg-white print:p-0">
      <div className="mx-auto max-w-[860px] rounded-2xl bg-white p-4 shadow-sm md:p-8 print:shadow-none">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-start gap-3">
            {data.logo && <img src={data.logo} alt="" className="size-12 rounded object-contain" />}
            <div><p className="font-display text-lg font-bold text-slate-900">{data.company.name}</p><p className="text-xs text-slate-500">{[data.company.address, data.company.city].filter(Boolean).join(', ')}</p>{data.company.gstin && <p className="text-xs text-slate-600">GSTIN: {data.company.gstin}</p>}</div>
          </div>
          <Button variant="secondary" className="no-print" onClick={() => window.print()}><Download className="size-4" /> PDF</Button>
        </div>
        <div className="py-4"><p className="text-xs uppercase tracking-wide text-slate-500">Account statement of</p><p className="text-lg font-semibold">{data.ledger.name}</p><p className="text-sm text-slate-500">{date(data.from)} to {date(data.to)}</p></div>
        <div className="mb-4 grid grid-cols-3 gap-2 text-sm">
          <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Opening</p><p className="font-semibold num">{drcr(data.opening)}</p></div>
          <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Billed / paid</p><p className="font-semibold num">{money(data.total_debit)} / {money(data.total_credit)}</p></div>
          <div className="rounded-xl bg-brand-50 p-3"><p className="text-xs text-slate-500">{data.closing >= 0 ? 'Balance due' : 'Advance with us'}</p><p className="font-bold num text-brand-800">₹{money(Math.abs(data.closing))}</p></div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500"><th className="py-2">Date</th><th>Particulars</th><th>Bill / entry</th><th className="text-right">Debit</th><th className="text-right">Credit</th><th className="text-right">Balance</th></tr></thead>
            <tbody>
              {data.rows.map((r: any, i: number) => (
                <tr key={i} className="border-b border-slate-50">
                  <td className="py-2 whitespace-nowrap">{date(r.date)}</td><td>{r.particulars}</td>
                  <td>{r.share_path ? <Link to={r.share_path} className="inline-flex items-center gap-1 text-brand-700"><FileText className="size-3.5" />{r.number}</Link> : r.number}</td>
                  <td className="text-right num">{r.debit ? money(r.debit) : ''}</td><td className="text-right num">{r.credit ? money(r.credit) : ''}</td><td className="text-right num whitespace-nowrap">{drcr(r.balance)}</td>
                </tr>
              ))}
              {data.rows.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-slate-500">No entries in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

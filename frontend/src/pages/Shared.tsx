import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { api } from '../lib/api'
import { InvoiceDocument, VoucherDocument } from '../components/InvoicePrint'
import { Button, Spinner } from '../components/ui'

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

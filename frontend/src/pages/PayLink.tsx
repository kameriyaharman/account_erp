import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BadgeCheck, CreditCard, ShieldCheck } from 'lucide-react'
import { api, post } from '../lib/api'
import { date } from '../lib/format'
import { payWithRazorpay, type PaidResult, type RzpOrder } from '../lib/razorpay'
import { Button, ErrorBox, Spinner } from '../components/ui'
import { inr } from './partner/common'
import { Shell } from './Auth'

type Link = { ref: string; company: string | null; customer_code: string | null; plan: string; months: number; amount: number; gst_rate: number; gst_amount: number; total: number; status: string; ends_on: string | null; online: boolean }

/** Payment link a partner shares with a client: pay the subscription with Razorpay, no login needed. */
export default function PayLink() {
  const { token = '' } = useParams()
  const { data, error, refetch } = useQuery({ queryKey: ['pay-link', token], queryFn: () => api<Link>(`/pay/${token}`), retry: false })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [paid, setPaid] = useState<PaidResult | null>(null)
  const pay = async () => {
    setBusy(true); setErr(null)
    try {
      const r = await payWithRazorpay(await post<RzpOrder>(`/pay/${token}/order`, {}))
      if (r) { setPaid(r); refetch() }
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  const row = (k: string, v: React.ReactNode, strong = false) => <div className={`flex justify-between gap-4 py-2 ${strong ? 'border-t border-slate-200 text-base font-bold' : 'text-sm'}`}><span className={strong ? '' : 'text-slate-600'}>{k}</span><span className="num text-right">{v}</span></div>

  return (
    <Shell title="Pay for ClearTally" sub={data?.company ? `${data.company}${data.customer_code ? ` · ${data.customer_code}` : ''}` : 'Subscription payment'}>
      {error ? <ErrorBox error={new Error('This payment link is not valid. Please ask your ClearTally partner for a new link.')} /> : !data ? <Spinner /> : paid || data.status === 'active' ? (
        <div className="rounded-2xl bg-emerald-50 p-5 text-center ring-1 ring-emerald-200">
          <BadgeCheck className="mx-auto size-10 text-emerald-600" />
          <p className="mt-2 text-lg font-bold text-emerald-900">{paid ? 'Payment received. Thank you!' : 'This subscription is already paid.'}</p>
          <p className="mt-1 text-sm text-emerald-900"><b>{data.plan}</b> is active{(paid?.ends_on ?? data.ends_on) && <> till <b>{date(paid?.ends_on ?? data.ends_on)}</b></>}.{paid?.payment_id && <> Razorpay ref {paid.payment_id}.</>}</p>
          <a href="/login" className="mt-4 inline-block text-sm font-semibold text-brand-700 underline">Log in to ClearTally</a>
        </div>
      ) : data.status !== 'pending' ? (
        <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-700">This subscription was cancelled. Please ask your ClearTally partner for a new link.</p>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            {row('Plan', <b>{data.plan}</b>)}
            {row('Validity', `${data.months} months`)}
            {row('Reference', data.ref)}
            {row('Plan price', inr(data.amount))}
            {row(`GST ${data.gst_rate}%`, inr(data.gst_amount))}
            {(() => { const r = Math.round((Number(data.total) - Number(data.amount) - Number(data.gst_amount)) * 100) / 100; return r !== 0 ? row('Round off', `${r > 0 ? '+' : '−'}${inr(Math.abs(r))}`) : null })()}
            {row('Total to pay', inr(data.total), true)}
          </div>
          <ErrorBox error={err} />
          {data.online ? <>
            <Button size="lg" className="w-full" loading={busy} onClick={pay}><CreditCard className="size-4" /> Pay {inr(data.total)}</Button>
            <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500"><ShieldCheck className="size-3.5 text-emerald-600" /> Secure payment by Razorpay: UPI, cards, net banking, wallets.</p>
          </> : <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Online payment is not switched on yet. Please pay your ClearTally partner or support.</p>}
        </div>
      )}
    </Shell>
  )
}

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, Check, CreditCard, Crown, ShieldCheck, X } from 'lucide-react'
import { api, post } from '../lib/api'
import { payWithRazorpay, type PaidResult, type RzpOrder } from '../lib/razorpay'
import { inr, plusGst, rupees, withGst } from '../pages/partner/common'
import { date } from '../lib/format'
import { Button, ErrorBox, Modal } from './ui'

type MyPlan = { customer_code: string | null; plan: string; status: 'trial' | 'active' | 'expired'; ends_on: string | null; days_left: number | null; read_only: boolean
  pending: { ref: string; plan: string; amount: number; gst_amount: number; total: number } | null; online: boolean
  plans: { id: number; name: string; price: number; months: number; gst_rate?: number; users_limit: number | null; companies_limit: number | null; einvoice: boolean; eway: boolean; accounting: string }[] }

export const useMyPlan = () => useQuery({ queryKey: ['my-plan'], queryFn: () => api<MyPlan>('/my-plan'), staleTime: 300_000 })

/** Plan, customer ID and days left, with the price list one click away. */
export function PlanBadge() {
  const { data } = useMyPlan()
  const [open, setOpen] = useState(false)
  if (!data) return null
  const d = data.days_left
  const warn = data.status === 'expired' || (d !== null && d <= 7)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`flex items-center gap-2 rounded-xl px-3 py-2 text-left text-xs ring-1 transition ${warn ? 'bg-amber-50 text-amber-900 ring-amber-200 hover:bg-amber-100' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'}`}>
        <Crown className={`size-4 ${warn ? 'text-amber-600' : 'text-brand-700'}`} />
        <span>
          <b className="block text-[13px]">{data.plan}{data.customer_code && <span className="ml-1 font-normal text-slate-500">· {data.customer_code}</span>}</b>
          {data.status === 'expired' ? 'Ended' + (data.ends_on ? ` on ${date(data.ends_on)}` : '') : d !== null ? `${d} day${d === 1 ? '' : 's'} left` : ''} · <span className="font-semibold underline">See plans</span>
        </span>
      </button>
      <Modal wide open={open} onClose={() => setOpen(false)} title="ClearTally plans">
        <PlanTable data={data} />
      </Modal>
    </>
  )
}

/** Shown on every page once the plan has ended and new entries are stopped. */
export function PlanEndedBar() {
  const { data } = useMyPlan()
  const [open, setOpen] = useState(false)
  if (!data?.read_only) return null
  return (
    <>
      <div className="no-print bg-amber-100 px-4 py-2 text-center text-[13px] text-amber-900">
        Your plan has ended, so new entries are stopped. You can still see and print everything. <button type="button" onClick={() => setOpen(true)} className="font-semibold underline">Renew the plan</button>
      </div>
      <Modal wide open={open} onClose={() => setOpen(false)} title="Renew ClearTally"><PlanTable data={data} /></Modal>
    </>
  )
}

function PlanTable({ data }: { data: MyPlan }) {
  const qc = useQueryClient()
  const [periods, setPeriods] = useState(1)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [paid, setPaid] = useState<PaidResult | null>(null)
  const yes = (v: boolean) => (v ? <Check className="mx-auto size-4 text-emerald-600" /> : <X className="mx-auto size-4 text-slate-300" />)
  const current = data.status === 'active' ? data.plan : null
  const pay = async (key: string, get: () => Promise<RzpOrder>) => {
    setBusy(key); setError(null)
    try {
      const r = await payWithRazorpay(await get())
      if (r) { setPaid(r); qc.invalidateQueries({ queryKey: ['my-plan'] }) }
    } catch (e) { setError(e) } finally { setBusy('') }
  }
  if (paid) return (
    <div className="py-4 text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-emerald-50"><BadgeCheck className="size-7 text-emerald-600" /></span>
      <p className="mt-3 text-lg font-bold">Payment received. Thank you!</p>
      <p className="mt-1 text-sm text-slate-600"><b>{paid.plan}</b> is active{paid.ends_on && <> till <b>{date(paid.ends_on)}</b></>}. Paid {inr(paid.total)} (ref {paid.ref}{paid.payment_id && `, Razorpay ${paid.payment_id}`}).</p>
    </div>
  )
  return (
    <div>
      <p className="mb-3 text-sm text-slate-600">Your plan: <b>{data.plan}</b>{data.ends_on && <> · {data.status === 'expired' ? 'ended' : 'valid till'} {date(data.ends_on)}</>}{data.customer_code && <> · Customer ID <b>{data.customer_code}</b></>}</p>
      <ErrorBox error={error} />
      {data.pending && data.online && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          <span><b>{data.pending.plan}</b> is waiting for payment: {inr(data.pending.amount)} + GST = <b>{inr(data.pending.total)}</b></span>
          <Button loading={busy === 'pending'} onClick={() => pay('pending', () => post<RzpOrder>(`/my-plan/pay/${data.pending!.ref}`, {}))}><CreditCard className="size-4" /> Pay {inr(data.pending.total)}</Button>
        </div>
      )}
      {data.plans.length === 0 ? <p className="text-sm text-slate-500">Plans are being set up. Please contact ClearTally.</p> : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[460px] text-[13px]">
            <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-2 text-left">Features</th>{data.plans.map((p) => <th key={p.id} className="px-3 py-2 text-center font-bold text-slate-900">{p.name}</th>)}</tr></thead>
            <tbody className="[&_td]:border-t [&_td]:border-slate-100 [&_td]:px-3 [&_td]:py-2">
              <tr><td>Price</td>{data.plans.map((p) => <td key={p.id} className="whitespace-nowrap text-center font-bold text-brand-800">{plusGst(p.price)}</td>)}</tr>
              <tr><td>Validity</td>{data.plans.map((p) => <td key={p.id} className="text-center">{p.months} months</td>)}</tr>
              <tr><td>Users</td>{data.plans.map((p) => <td key={p.id} className="text-center">{p.users_limit ?? 'Any'}</td>)}</tr>
              <tr><td>Companies</td>{data.plans.map((p) => <td key={p.id} className="text-center">{p.companies_limit ?? 'Any'}</td>)}</tr>
              <tr><td>E-invoice</td>{data.plans.map((p) => <td key={p.id}>{yes(p.einvoice)}</td>)}</tr>
              <tr><td>E-way bill</td>{data.plans.map((p) => <td key={p.id}>{yes(p.eway)}</td>)}</tr>
              <tr><td>Accounting features</td>{data.plans.map((p) => <td key={p.id} className="text-center">{p.accounting === 'basic' ? 'Basic' : 'All'}</td>)}</tr>
              {data.online && <>
                <tr><td>To pay{periods > 1 ? ` (${periods} years)` : ''}</td>{data.plans.map((p) => { const g = withGst(p.price * periods, p.gst_rate ?? 18); return <td key={p.id} className="text-center"><b className="num">{rupees(g.total)}</b><span className="block text-[11px] text-slate-500">incl. GST {inr(g.gst)}</span></td> })}</tr>
                <tr><td />{data.plans.map((p) => <td key={p.id} className="text-center"><Button className="w-full" loading={busy === `p${p.id}`} disabled={!!busy} onClick={() => pay(`p${p.id}`, () => post<RzpOrder>('/my-plan/checkout', { plan_id: p.id, periods }))}>{current === p.name ? 'Renew' : 'Buy'}</Button></td>)}</tr>
              </>}
            </tbody>
          </table>
        </div>
      )}
      {data.online ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <label className="flex items-center gap-2 text-sm text-slate-700">Buy for <select value={periods} onChange={(e) => setPeriods(Number(e.target.value))} className="rounded-lg border border-slate-200 px-2 py-1 text-sm">{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} year{n > 1 ? 's' : ''}</option>)}</select></label>
          <span className="flex items-center gap-1"><ShieldCheck className="size-3.5 text-emerald-600" /> Secure payment by Razorpay: UPI, cards, net banking. A renewal starts after your current plan ends.</span>
        </div>
      ) : <p className="mt-3 text-xs text-slate-500">Prices are for the full period, plus GST. To buy or renew, call or WhatsApp your ClearTally partner or ClearTally support with your Customer ID.</p>}
    </div>
  )
}

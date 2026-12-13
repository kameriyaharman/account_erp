import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Crown, X } from 'lucide-react'
import { api } from '../lib/api'
import { date, money } from '../lib/format'
import { Modal } from './ui'

type MyPlan = { customer_code: string | null; plan: string; status: 'trial' | 'active' | 'expired'; ends_on: string | null; days_left: number | null; read_only: boolean
  plans: { id: number; name: string; price: number; months: number; users_limit: number | null; companies_limit: number | null; einvoice: boolean; eway: boolean; accounting: string }[] }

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
      <Modal open={open} onClose={() => setOpen(false)} title="ClearTally plans">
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
      <Modal open={open} onClose={() => setOpen(false)} title="Renew ClearTally"><PlanTable data={data} /></Modal>
    </>
  )
}

function PlanTable({ data }: { data: MyPlan }) {
  const yes = (v: boolean) => (v ? <Check className="mx-auto size-4 text-emerald-600" /> : <X className="mx-auto size-4 text-slate-300" />)
  return (
    <div>
      <p className="mb-3 text-sm text-slate-600">Your plan: <b>{data.plan}</b>{data.ends_on && <> · {data.status === 'expired' ? 'ended' : 'valid till'} {date(data.ends_on)}</>}{data.customer_code && <> · Customer ID <b>{data.customer_code}</b></>}</p>
      {data.plans.length === 0 ? <p className="text-sm text-slate-500">Plans are being set up. Please contact ClearTally.</p> : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[420px] text-[13px]">
            <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-2 text-left">Features</th>{data.plans.map((p) => <th key={p.id} className="px-3 py-2 text-center font-bold text-slate-900">{p.name}</th>)}</tr></thead>
            <tbody className="[&_td]:border-t [&_td]:border-slate-100 [&_td]:px-3 [&_td]:py-2">
              <tr><td>Price</td>{data.plans.map((p) => <td key={p.id} className="text-center font-bold text-brand-800">₹{money(p.price).replace('.00', '')}</td>)}</tr>
              <tr><td>Validity</td>{data.plans.map((p) => <td key={p.id} className="text-center">{p.months} months</td>)}</tr>
              <tr><td>Users</td>{data.plans.map((p) => <td key={p.id} className="text-center">{p.users_limit ?? 'Any'}</td>)}</tr>
              <tr><td>Companies</td>{data.plans.map((p) => <td key={p.id} className="text-center">{p.companies_limit ?? 'Any'}</td>)}</tr>
              <tr><td>E-invoice</td>{data.plans.map((p) => <td key={p.id}>{yes(p.einvoice)}</td>)}</tr>
              <tr><td>E-way bill</td>{data.plans.map((p) => <td key={p.id}>{yes(p.eway)}</td>)}</tr>
              <tr><td>Accounting features</td>{data.plans.map((p) => <td key={p.id} className="text-center">{p.accounting === 'basic' ? 'Basic' : 'All'}</td>)}</tr>
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">Prices are for the full period, plus GST. To buy or renew, call or WhatsApp your ClearTally partner or ClearTally support with your Customer ID.</p>
    </div>
  )
}

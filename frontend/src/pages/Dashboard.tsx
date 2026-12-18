import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { SupportButton } from '../components/Support'
import { PlanBadge } from '../components/PlanInfo'
import { AlertTriangle, ArrowDownLeft, Building2, ArrowRight, ArrowUpRight, FileText, Landmark, Receipt, ShoppingCart, TrendingUp, Wallet } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { date, rupees, rupeesShort, VOUCHER_LABEL, voucherPath } from '../lib/format'
import { Badge, Card, Spinner, Stat } from '../components/ui'

const TYPE_TONE: Record<string, string> = {
  sales: 'bg-brand-50 text-brand-700', purchase: 'bg-indigo-50 text-indigo-600', receipt: 'bg-emerald-50 text-emerald-600',
  payment: 'bg-rose-50 text-rose-600', contra: 'bg-sky-50 text-sky-600', journal: 'bg-slate-100 text-slate-600',
  credit_note: 'bg-amber-50 text-amber-700', debit_note: 'bg-amber-50 text-amber-700', sales_debit_note: 'bg-amber-50 text-amber-700',
}
const TYPE_ICON: Record<string, typeof FileText> = { sales: FileText, purchase: ShoppingCart, receipt: ArrowDownLeft, payment: ArrowUpRight, contra: Landmark }

export default function Dashboard() {
  const { user, company, companies, switchCompany } = useAuth()
  const navigate = useNavigate()
  const { data, isLoading } = useQuery({ queryKey: ['dashboard'], queryFn: () => api('/reports/dashboard') })
  if (isLoading || !data) return <Spinner />
  const max = Math.max(1, ...data.trend.map((t: any) => Math.max(t.sales, t.purchase)))
  const cash = data.cash_bank.reduce((s: number, c: any) => s + c.balance, 0)
  const hour = new Date().getHours()
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  return (
    <div className="space-y-6 animate-rise">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-brand-700">{greet}, {user?.name.split(' ')[0]} 👋</p>
          <h1 className="mt-0.5 text-[21px] font-bold text-slate-900 md:text-[24px]">{data.company.name}</h1>
          <p className="text-sm text-slate-500">Here is how your business is doing this month.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PlanBadge />
          <SupportButton />
          <label className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs text-slate-500 ring-1 ring-slate-200">
            <Building2 className="size-4 text-brand-700" />
            <select aria-label="Change company" value={company?.id ?? ''} onChange={(e) => e.target.value === 'new' ? navigate('/settings/new-company') : switchCompany(Number(e.target.value))} className="max-w-[180px] bg-transparent text-[13px] font-semibold text-slate-800 outline-none">
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}{(c as any).has_password ? ' 🔒' : ''}</option>)}
              <option value="new">+ Add a new company</option>
            </select>
          </label>
        </div>
      </div>

      {/* hero: money in hand */}
      <div className="relative overflow-hidden rounded-3xl hero-radiant p-5 text-white shadow-lift md:p-7">
        <div className="pointer-events-none absolute -right-16 -top-20 size-64 rounded-full bg-mint/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 size-64 rounded-full bg-sky-400/10 blur-3xl" />
        <div className="relative grid gap-6 md:grid-cols-[1.2fr_1fr]">
          <div>
            <p className="flex items-center gap-2 text-sm text-white/70"><Wallet className="size-4" /> Money in cash & bank</p>
            <p className="mt-1 font-display text-[30px] font-extrabold tracking-tight num md:text-[36px]">{rupees(cash)}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {data.cash_bank.map((c: any) => (
                <Link key={c.ledger_id} to={`/reports/ledger/${c.ledger_id}`} className="rounded-xl bg-white/10 px-3 py-2 text-sm ring-1 ring-white/15 backdrop-blur transition hover:bg-white/15">
                  <span className="block text-[11px] text-white/60">{c.name}</span>
                  <span className="font-semibold num">{c.balance < 0 ? `${rupees(Math.abs(c.balance))} Cr` : rupees(c.balance)}</span>
                </Link>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 self-end">
            <Link to="/reports/outstanding?kind=receivable" className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/15 transition hover:bg-white/15">
              <p className="flex items-center gap-1.5 text-xs text-white/70"><ArrowDownLeft className="size-3.5 text-mint" /> Customers owe you</p>
              <p className="mt-1 font-display text-xl font-bold num">{rupeesShort(data.receivable)}</p>
            </Link>
            <Link to="/reports/outstanding?kind=payable" className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/15 transition hover:bg-white/15">
              <p className="flex items-center gap-1.5 text-xs text-white/70"><ArrowUpRight className="size-3.5 text-rose-300" /> You owe suppliers</p>
              <p className="mt-1 font-display text-xl font-bold num">{rupeesShort(data.payable)}</p>
            </Link>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-2 md:hidden">
        {[
          { to: '/sales/new', label: 'Sale', icon: FileText },
          { to: '/purchases/new', label: 'Purchase', icon: ShoppingCart },
          { to: '/money/new?type=receipt', label: 'Receipt', icon: ArrowDownLeft },
          { to: '/money/new?type=payment', label: 'Payment', icon: ArrowUpRight },
        ].map((a) => (
          <Link key={a.to} to={a.to} className="flex flex-col items-center gap-1.5 rounded-2xl border border-slate-200/70 bg-white py-3 text-xs font-semibold text-slate-700 shadow-card">
            <span className="icon-tile size-9"><a.icon className="size-5" /></span> {a.label}
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
        <Stat label="Sales this month" value={rupeesShort(data.sales_this_month)} to="/sales" icon={<TrendingUp />} />
        <Stat label="Purchases this month" value={rupeesShort(data.purchase_this_month)} to="/purchases" icon={<ShoppingCart />} accent="bg-indigo-50 text-indigo-600" />
        <div className="col-span-2 md:col-span-1">
          <Stat label="GST to pay this month" value={rupees(data.gst_payable_this_month)} to="/gst" icon={<Receipt />} accent="bg-amber-50 text-amber-600" sub="Output GST minus input credit" />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="p-5 md:col-span-2 md:p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="text-base font-bold text-slate-900">Sales vs purchases</h2><p className="text-xs text-slate-500">Last 6 months</p></div>
            <div className="flex gap-4 text-xs font-medium text-slate-500"><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-brand-500" />Sales</span><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-indigo-300" />Purchases</span></div>
          </div>
          <div className="relative flex h-52 items-end gap-2 md:gap-4">
            <div className="pointer-events-none absolute inset-x-0 top-0 bottom-6 flex flex-col justify-between">{[0, 1, 2, 3].map((n) => <div key={n} className="border-t border-dashed border-slate-100" />)}</div>
            {data.trend.map((t: any) => (
              <div key={t.month} className="relative flex flex-1 flex-col items-center gap-2">
                <div className="flex h-44 w-full items-end justify-center gap-1.5">
                  <div title={`Sales ${rupees(t.sales)}`} className="w-full max-w-7 rounded-t-lg bg-gradient-to-t from-brand-700 to-brand-400 transition-all hover:opacity-80" style={{ height: `${Math.max(2, (t.sales / max) * 100)}%` }} />
                  <div title={`Purchases ${rupees(t.purchase)}`} className="w-full max-w-7 rounded-t-lg bg-gradient-to-t from-indigo-400 to-indigo-200 transition-all hover:opacity-80" style={{ height: `${Math.max(2, (t.purchase / max) * 100)}%` }} />
                </div>
                <span className="text-[11px] font-medium text-slate-500">{t.month}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5 md:p-6">
          <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-slate-900"><span className="rounded-lg bg-amber-50 p-1.5 text-amber-600"><AlertTriangle className="size-4" /></span> Low stock</h2>
          {data.low_stock.length === 0 ? <p className="rounded-xl bg-emerald-50 px-3 py-3 text-sm text-emerald-700">All items are above their reorder level.</p> :
            <div className="space-y-2">{data.low_stock.map((s: any) => (
              <div key={s.item_id} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5 text-sm"><span className="font-medium text-slate-700">{s.name}</span><span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-600 num">{s.closing_qty} {s.unit}</span></div>
            ))}</div>}
          <Link to="/reports/stock" className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:gap-2 transition-all">Stock summary <ArrowRight className="size-4" /></Link>
        </Card>
      </div>

      <Card>
        <div className="flex items-center justify-between px-5 py-4 md:px-6"><h2 className="text-base font-bold text-slate-900">Recent entries</h2><Link to="/reports/day-book" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700">Day book <ArrowRight className="size-4" /></Link></div>
        {data.recent.length === 0 && <p className="px-5 pb-8 text-center text-sm text-slate-500">No entries yet. Tap <b>+</b> to create your first invoice.</p>}
        {data.recent.map((v: any) => {
          const Icon = TYPE_ICON[v.type] ?? FileText
          return (
            <Link key={v.id} to={`/${voucherPath(v.type)}/${v.id}`} className="flex items-center gap-3 border-t border-slate-100 px-5 py-3 text-sm transition hover:bg-slate-50/70 md:px-6">
              <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${TYPE_TONE[v.type] ?? 'bg-slate-100'}`}><Icon className="size-4" /></span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-slate-800">{v.account_label ?? v.party?.name ?? v.party_name ?? VOUCHER_LABEL[v.type]}</p>
                <p className="text-xs text-slate-500">{VOUCHER_LABEL[v.type]} · {v.number} · {date(v.date)}</p>
              </div>
              <div className="text-right"><p className="font-semibold text-slate-900 num">{rupees(v.total)}</p>{v.status === 'cancelled' && <Badge tone="red">Cancelled</Badge>}</div>
            </Link>
          )
        })}
      </Card>
    </div>
  )
}

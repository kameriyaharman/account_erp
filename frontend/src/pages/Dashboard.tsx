import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { AlertTriangle, FileText, ShoppingCart, Wallet, ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { date, rupees, rupeesShort, VOUCHER_LABEL, voucherPath } from '../lib/format'
import { Badge, Card, Spinner, Stat } from '../components/ui'

export default function Dashboard() {
  const { user } = useAuth()
  const { data, isLoading } = useQuery({ queryKey: ['dashboard'], queryFn: () => api('/reports/dashboard') })
  if (isLoading || !data) return <Spinner />
  const max = Math.max(1, ...data.trend.map((t: any) => Math.max(t.sales, t.purchase)))
  const cash = data.cash_bank.reduce((s: number, c: any) => s + c.balance, 0)

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold md:text-2xl">Namaste, {user?.name.split(' ')[0]} 👋</h1>
        <p className="text-sm text-slate-500">Here is how {data.company.name} is doing this month.</p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Sales this month" value={rupeesShort(data.sales_this_month)} to="/sales" />
        <Stat label="Purchases this month" value={rupeesShort(data.purchase_this_month)} to="/purchases" />
        <Stat label="Customers owe you" value={rupeesShort(data.receivable)} tone="text-emerald-700" to="/reports/outstanding?kind=receivable" />
        <Stat label="You owe suppliers" value={rupeesShort(data.payable)} tone="text-red-600" to="/reports/outstanding?kind=payable" />
      </div>

      <div className="grid grid-cols-4 gap-2 md:hidden">
        {[
          { to: '/sales/new', label: 'Sale', icon: FileText },
          { to: '/purchases/new', label: 'Purchase', icon: ShoppingCart },
          { to: '/money/new?type=receipt', label: 'Got money', icon: ArrowDownLeft },
          { to: '/money/new?type=payment', label: 'Paid money', icon: ArrowUpRight },
        ].map((a) => (
          <Link key={a.to} to={a.to} className="flex flex-col items-center gap-1 rounded-2xl border border-slate-200 bg-white py-3 text-xs font-medium">
            <a.icon className="size-5 text-brand-700" /> {a.label}
          </Link>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="p-5 md:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <p className="font-semibold">Sales vs purchases, last 6 months</p>
            <div className="flex gap-3 text-xs text-slate-500"><span className="flex items-center gap-1"><i className="size-2.5 rounded-sm bg-brand-600" />Sales</span><span className="flex items-center gap-1"><i className="size-2.5 rounded-sm bg-slate-300" />Purchases</span></div>
          </div>
          <div className="flex h-44 items-end gap-3">
            {data.trend.map((t: any) => (
              <div key={t.month} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex h-36 w-full items-end justify-center gap-1">
                  <div title={rupees(t.sales)} className="w-1/3 rounded-t-md bg-brand-600" style={{ height: `${(t.sales / max) * 100}%` }} />
                  <div title={rupees(t.purchase)} className="w-1/3 rounded-t-md bg-slate-300" style={{ height: `${(t.purchase / max) * 100}%` }} />
                </div>
                <span className="text-[11px] text-slate-500">{t.month}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <p className="mb-3 flex items-center gap-2 font-semibold"><Wallet className="size-4 text-brand-700" /> Cash & bank</p>
          <p className="mb-3 text-2xl font-semibold num">{rupees(cash)}</p>
          <div className="space-y-2">
            {data.cash_bank.map((c: any) => (
              <Link key={c.ledger_id} to={`/reports/ledger/${c.ledger_id}`} className="flex justify-between text-sm hover:text-brand-700"><span>{c.name}</span><span className="num">{rupees(c.balance)}</span></Link>
            ))}
          </div>
          <div className="mt-4 rounded-xl bg-amber-50 px-3 py-2 text-sm">
            <p className="text-amber-800">GST to pay this month</p>
            <p className="font-semibold text-amber-900 num">{rupees(data.gst_payable_this_month)}</p>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="md:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3"><p className="font-semibold">Recent entries</p><Link to="/reports/day-book" className="text-sm text-brand-700">Day book</Link></div>
          {data.recent.length === 0 && <p className="px-5 py-8 text-center text-sm text-slate-500">No entries yet. Tap <b>+</b> to create your first invoice.</p>}
          {data.recent.map((v: any) => (
            <Link key={v.id} to={`/${voucherPath(v.type)}/${v.id}`} className="flex items-center justify-between border-b border-slate-50 px-5 py-3 text-sm last:border-0 hover:bg-slate-50">
              <div>
                <p className="font-medium">{v.party?.name ?? v.party_name ?? VOUCHER_LABEL[v.type]}</p>
                <p className="text-xs text-slate-500">{VOUCHER_LABEL[v.type]} · {v.number} · {date(v.date)}</p>
              </div>
              <div className="text-right"><p className="font-medium num">{rupees(v.total)}</p>{v.status === 'cancelled' && <Badge tone="red">Cancelled</Badge>}</div>
            </Link>
          ))}
        </Card>
        <Card className="p-5">
          <p className="mb-3 flex items-center gap-2 font-semibold"><AlertTriangle className="size-4 text-amber-600" /> Low stock</p>
          {data.low_stock.length === 0 ? <p className="text-sm text-slate-500">All items are above their reorder level.</p> :
            data.low_stock.map((s: any) => <div key={s.item_id} className="flex justify-between py-1 text-sm"><span>{s.name}</span><span className="text-red-600 num">{s.closing_qty} {s.unit}</span></div>)}
        </Card>
      </div>
    </div>
  )
}

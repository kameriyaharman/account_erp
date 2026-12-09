import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { ArrowLeftRight, BarChart3, BookOpen, Building2, Landmark, ChevronDown, FileText, Home, LogOut, Menu, Package, Plus, Receipt, Search, Settings, ShoppingCart, Users, Wallet, X } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { Wordmark } from './Logo'
import { cx } from './ui'

const NAV = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/sales', label: 'Sales', icon: FileText },
  { to: '/purchases', label: 'Purchases', icon: ShoppingCart },
  { to: '/money', label: 'Money in / out', icon: Wallet },
  { to: '/bank', label: 'Bank statement', icon: Landmark },
  { to: '/parties', label: 'Customers & Suppliers', icon: Users },
  { to: '/items', label: 'Items & Stock', icon: Package },
  { to: '/accounts', label: 'Accounts', icon: BookOpen },
  { to: '/reports', label: 'Reports', icon: BarChart3 },
  { to: '/gst', label: 'GST', icon: Receipt },
  { to: '/tally', label: 'Tally import / export', icon: ArrowLeftRight },
  { to: '/settings', label: 'Settings', icon: Settings },
]

// Quick-create actions; the same list powers the + button, Ctrl+K and Alt shortcuts.
export const QUICK = [
  { to: '/sales/new', label: 'New sale invoice', key: 's' },
  { to: '/purchases/new', label: 'New purchase bill', key: 'p' },
  { to: '/money/new?type=receipt', label: 'Money received', key: 'r' },
  { to: '/money/new?type=payment', label: 'Money paid / expense', key: 'y' },
  { to: '/money/new?type=contra', label: 'Bank / cash transfer', key: 'c' },
  { to: '/journal/new', label: 'Journal entry', key: 'j' },
  { to: '/sales-returns/new', label: 'Sales return (credit note)', key: '' },
  { to: '/purchase-returns/new', label: 'Purchase return (debit note)', key: '' },
  { to: '/parties/new', label: 'Add customer / supplier', key: '' },
  { to: '/items/new', label: 'Add item', key: '' },
]

const JUMP = [...QUICK, ...NAV.map((n) => ({ to: n.to, label: `Go to ${n.label}`, key: '' })),
  { to: '/reports/trial-balance', label: 'Trial balance', key: '' }, { to: '/reports/profit-loss', label: 'Profit & loss', key: '' },
  { to: '/reports/balance-sheet', label: 'Balance sheet', key: '' }, { to: '/reports/day-book', label: 'Day book', key: '' },
  { to: '/reports/stock', label: 'Stock summary', key: '' }, { to: '/reports/outstanding?kind=receivable', label: 'Who owes me (receivables)', key: '' }]

export default function Layout() {
  const { user, company, companies, logout, switchCompany } = useAuth()
  const [drawer, setDrawer] = useState(false)
  const [fab, setFab] = useState(false)
  const [palette, setPalette] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true) }
      if (e.altKey && !e.ctrlKey) {
        const q = QUICK.find((x) => x.key && x.key === e.key.toLowerCase())
        if (q) { e.preventDefault(); navigate(q.to) }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  const sidebar = (
    <nav className="flex h-full flex-col gap-1 p-3">
      <Link to="/" className="mb-3 flex items-center gap-2 px-2 py-1" onClick={() => setDrawer(false)}>
        <img src="/icon.svg" className="size-8" alt="" />
        <Wordmark className="text-xl" />
      </Link>
      <details className="group mb-2 rounded-xl border border-slate-200 bg-slate-50">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm">
          <Building2 className="size-4 text-slate-500" />
          <span className="flex-1 truncate font-medium">{company?.name}</span>
          <ChevronDown className="size-4 text-slate-400 group-open:rotate-180" />
        </summary>
        <div className="border-t border-slate-200 p-1">
          {companies.map((c) => (
            <button key={c.id} onClick={() => switchCompany(c.id)} className={cx('block w-full truncate rounded-lg px-3 py-1.5 text-left text-sm hover:bg-white', c.id === company?.id && 'font-semibold text-brand-700')}>{c.name}</button>
          ))}
          <Link to="/settings/new-company" onClick={() => setDrawer(false)} className="block rounded-lg px-3 py-1.5 text-sm text-brand-700 hover:bg-white">+ Add company</Link>
        </div>
      </details>
      {NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} onClick={() => setDrawer(false)}
          className={({ isActive }) => cx('flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium', isActive ? 'bg-brand-50 text-brand-800' : 'text-slate-600 hover:bg-slate-100')}>
          <Icon className="size-[18px]" /> {label}
        </NavLink>
      ))}
      <div className="mt-auto border-t border-slate-100 pt-3">
        <p className="truncate px-3 text-sm font-medium">{user?.name}</p>
        <p className="truncate px-3 text-xs text-slate-500">{user?.email}</p>
        <button onClick={logout} className="mt-2 flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-slate-600 hover:bg-slate-100"><LogOut className="size-4" /> Log out</button>
      </div>
    </nav>
  )

  return (
    <div className="min-h-dvh md:pl-64">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-slate-200 bg-white md:block no-print">{sidebar}</aside>

      {drawer && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 md:hidden" onClick={() => setDrawer(false)}>
          <aside className="h-full w-72 bg-white" onClick={(e) => e.stopPropagation()}>{sidebar}</aside>
        </div>
      )}

      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-slate-200 bg-white/90 px-3 backdrop-blur md:px-6 no-print">
        <button className="rounded-lg p-2 md:hidden" onClick={() => setDrawer(true)} aria-label="Menu"><Menu className="size-5" /></button>
        <span className="truncate font-semibold md:hidden">{company?.name}</span>
        <button onClick={() => setPalette(true)} className="ml-auto flex h-9 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm text-slate-500 hover:bg-slate-50 md:ml-0 md:w-80">
          <Search className="size-4" /> <span className="hidden md:inline">Search or jump to…</span>
          <kbd className="ml-auto hidden rounded bg-slate-100 px-1.5 text-xs md:inline">Ctrl K</kbd>
        </button>
        <Link to="/sales/new" className="ml-auto hidden h-9 items-center gap-1 rounded-xl bg-brand-700 px-3 text-sm font-medium text-white hover:bg-brand-800 md:flex"><Plus className="size-4" /> New invoice</Link>
      </header>

      <main className="mx-auto max-w-6xl px-3 pb-28 pt-4 md:px-6 md:pb-10 md:pt-6"><Outlet /></main>

      {/* mobile bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden no-print">
        {[NAV[0], NAV[1], null, NAV[3], NAV[8]].map((n, i) => n ? (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cx('flex flex-col items-center gap-0.5 py-2 text-[11px]', isActive ? 'text-brand-700' : 'text-slate-500')}>
            <n.icon className="size-5" /> {n.label.split(' ')[0]}
          </NavLink>
        ) : (
          <button key={i} onClick={() => setFab(true)} className="flex flex-col items-center" aria-label="New">
            <span className="-mt-5 flex size-14 items-center justify-center rounded-full bg-brand-700 text-white shadow-lg"><Plus className="size-7" /></span>
          </button>
        ))}
      </nav>

      {fab && (
        <div className="fixed inset-0 z-40 flex items-end bg-slate-900/40 md:items-center md:justify-center" onClick={() => setFab(false)}>
          <div className="w-full rounded-t-3xl bg-white p-4 pb-8 md:max-w-sm md:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between"><p className="font-semibold">Create new</p><button onClick={() => setFab(false)}><X className="size-5" /></button></div>
            <div className="grid grid-cols-2 gap-2">
              {QUICK.slice(0, 8).map((q) => (
                <Link key={q.to} to={q.to} onClick={() => setFab(false)} className="rounded-2xl border border-slate-200 px-3 py-4 text-sm font-medium hover:border-brand-500 hover:bg-brand-50">{q.label}</Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {palette && <Palette onClose={() => setPalette(false)} />}
    </div>
  )
}

function Palette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const navigate = useNavigate()
  const list = JUMP.filter((j) => j.label.toLowerCase().includes(q.toLowerCase())).slice(0, 10)
  const go = (to: string) => { navigate(to); onClose() }
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 pt-[12vh]" onClick={onClose}>
      <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setI(0) }} placeholder="Type what you want to do…"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(i + 1, list.length - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(i - 1, 0)) }
            if (e.key === 'Enter' && list[i]) go(list[i].to)
            if (e.key === 'Escape') onClose()
          }}
          className="w-full border-b border-slate-100 px-4 py-3 outline-none" />
        <div className="max-h-80 overflow-y-auto py-1">
          {list.map((j, n) => (
            <button key={j.to + j.label} onClick={() => go(j.to)} className={cx('flex w-full items-center justify-between px-4 py-2 text-left text-sm', n === i && 'bg-brand-50')}>
              {j.label} {j.key && <kbd className="rounded bg-slate-100 px-1.5 text-xs text-slate-500">Alt {j.key.toUpperCase()}</kbd>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

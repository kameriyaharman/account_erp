import { useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { BadgeIndianRupee, Building2, CreditCard, FileBarChart, FileText, HandCoins, Handshake, KeyRound, LogOut, Mail, Menu, Plane, ShieldCheck, Ticket, Truck, Users } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { ErrorBoundary } from './ErrorBoundary'
import { Wordmark } from './Logo'
import { cx } from './ui'

const NAV = [
  { to: '/admin', label: 'All accounts', icon: Users, end: true },
  { to: '/admin/partners', label: 'Partners', icon: Handshake, end: false },
  { to: '/admin/customers', label: 'Customers & subscriptions', icon: Building2, end: true },
  { to: '/admin/commission', label: 'Plans & commission', icon: BadgeIndianRupee, end: true },
  { to: '/admin/payments', label: 'Online payments', icon: CreditCard, end: true },
  { to: '/admin/emails', label: 'Emails', icon: Mail, end: true },
  { to: '/admin/withdrawals', label: 'Withdrawals', icon: HandCoins, end: true },
  { to: '/admin/incentives', label: 'Thailand trip & leaderboard', icon: Plane, end: true },
  { to: '/admin/legal', label: 'Partner agreements', icon: FileText, end: true },
  { to: '/admin/tickets', label: 'Partner support', icon: Ticket, end: true },
  { to: '/admin/partner-reports', label: 'Partner reports', icon: FileBarChart, end: true },
  { to: '/admin/api', label: 'E-way & e-invoice API', icon: Truck, end: true },
  { to: '/admin/password', label: 'Login and password', icon: KeyRound, end: true },
]

/** The master admin's own screen: only the admin panel, no company books or accounting menu. */
export default function AdminLayout() {
  const { user, logout } = useAuth()
  const [drawer, setDrawer] = useState(false)
  const location = useLocation()
  const initials = (user?.name ?? '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  const sidebar = (
    <nav className="sidebar-radiant flex h-full flex-col text-white/80">
      <Link to="/admin" className="flex items-center gap-2.5 px-5 pb-4 pt-5" onClick={() => setDrawer(false)}>
        <img src="/icon.svg" className="size-9 shrink-0 rounded-xl bg-white/95 p-1 shadow-lg shadow-black/10" alt="" />
        <Wordmark dark className="text-[20px]" />
      </Link>
      <div className="mx-3 mb-3 flex items-center gap-2.5 rounded-2xl bg-white/10 px-3 py-2.5 text-sm ring-1 ring-white/15">
        <span className="flex size-8 items-center justify-center rounded-lg bg-white/15 text-white"><ShieldCheck className="size-4" /></span>
        <span><span className="block font-semibold text-white">Master admin</span><span className="block text-[11px] text-white/60">All ClearTally accounts</span></span>
      </div>
      <div className="flex-1 overflow-y-auto px-3 pb-3">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} onClick={() => setDrawer(false)}
            className={({ isActive }) => cx('group relative mb-0.5 flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium transition',
              isActive ? 'bg-white/15 text-white shadow-[inset_0_1px_0_rgb(255_255_255/.12)]' : 'text-white/75 hover:bg-white/10 hover:text-white')}>
            {({ isActive }) => <>
              {isActive && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-white" />}
              <Icon className={cx('size-[18px] shrink-0', isActive ? 'text-white' : 'text-white/60 group-hover:text-white')} /> {label}
            </>}
          </NavLink>
        ))}
      </div>
      <div className="m-3 flex items-center gap-3 rounded-2xl bg-white/10 p-3 ring-1 ring-white/15">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white text-xs font-bold text-brand-700">{initials}</span>
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-white">{user?.name}</p><p className="truncate text-[11px] text-white/60">{user?.email}</p></div>
        <button onClick={logout} title="Log out" className="rounded-lg p-2 text-white/70 hover:bg-white/10 hover:text-white"><LogOut className="size-4" /></button>
      </div>
    </nav>
  )

  return (
    <div className="print-root min-h-dvh md:pl-60">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 md:block no-print">{sidebar}</aside>
      {drawer && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm md:hidden" onClick={() => setDrawer(false)}>
          <aside className="h-full w-72 shadow-2xl" onClick={(e) => e.stopPropagation()}>{sidebar}</aside>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-slate-200/70 bg-white/80 px-3 backdrop-blur-xl md:hidden no-print">
        <button className="rounded-lg p-2" onClick={() => setDrawer(true)} aria-label="Menu"><Menu className="size-5" /></button>
        <span className="font-display font-bold text-slate-900">Master admin</span>
      </header>
      <main className="mx-auto max-w-6xl px-4 pb-12 pt-5 md:px-8 md:pt-8"><ErrorBoundary resetKey={location.pathname}><Outlet /></ErrorBoundary></main>
    </div>
  )
}

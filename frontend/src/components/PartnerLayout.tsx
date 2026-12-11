import { useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { BadgeIndianRupee, Bell, CalendarClock, FileText, HandCoins, Home, LifeBuoy, LogOut, Menu, Plane, ShieldCheck, Trophy, TrendingUp, UserPlus, UserRound, Users, Wallet, ScrollText } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { usePartnerMe, useFileUrl } from '../pages/partner/common'
import { ErrorBoundary } from './ErrorBoundary'
import { Wordmark } from './Logo'
import { cx } from './ui'

export const PARTNER_NAV = [
  { to: '/partner', label: 'Dashboard', icon: Home, end: true },
  { to: '/partner/clients', label: 'My Clients', icon: Users, end: true },
  { to: '/partner/clients/new', label: 'Add New Client', icon: UserPlus },
  { to: '/partner/commission', label: 'My Commission', icon: BadgeIndianRupee },
  { to: '/partner/wallet', label: 'Commission Wallet', icon: Wallet },
  { to: '/partner/withdraw', label: 'Withdraw Commission', icon: HandCoins },
  { to: '/partner/renewals', label: 'Renewal Management', icon: CalendarClock },
  { to: '/partner/performance', label: 'Sales Performance', icon: TrendingUp },
  { to: '/partner/leaderboard', label: 'Leaderboard', icon: Trophy },
  { to: '/partner/thailand', label: 'Thailand Trip Incentive', icon: Plane },
  { to: '/partner/kyc', label: 'KYC & Bank Details', icon: ShieldCheck },
  { to: '/partner/profile', label: 'Partner Profile', icon: UserRound },
  { to: '/partner/terms', label: 'Terms & Conditions', icon: ScrollText },
  { to: '/partner/support', label: 'Support & Helpdesk', icon: LifeBuoy },
]

const SECTIONS = [
  { title: 'Clients', items: PARTNER_NAV.slice(0, 3) },
  { title: 'Earnings', items: PARTNER_NAV.slice(3, 7) },
  { title: 'Growth', items: PARTNER_NAV.slice(7, 10) },
  { title: 'Account', items: PARTNER_NAV.slice(10) },
]

/** The partner's own app: no company books, only the partner menu (SRD section 13). */
export default function PartnerLayout() {
  const { partner, logout, viewing, backToAdmin } = useAuth()
  const { data: me } = usePartnerMe()
  const p = me?.partner ?? partner
  const photo = useFileUrl(p?.has_photo ? '/partner/files/photo' : null)
  const [drawer, setDrawer] = useState(false)
  const location = useLocation()
  const initials = (p?.name ?? '?').split(' ').map((w: string) => w[0]).slice(0, 2).join('').toUpperCase()
  const pendingDocs = me?.pending_documents?.length ?? 0

  const sidebar = (
    <nav className="sidebar-radiant flex h-full flex-col text-white/80">
      <Link to="/partner" className="flex items-center gap-2.5 px-5 pb-4 pt-5" onClick={() => setDrawer(false)}>
        <img src="/icon.svg" className="size-9 shrink-0 rounded-xl bg-white/95 p-1 shadow-lg shadow-black/10" alt="" />
        <Wordmark dark className="text-[20px]" />
      </Link>
      <div className="mx-3 mb-3 flex items-center gap-2.5 rounded-2xl bg-white/10 px-3 py-2.5 text-sm ring-1 ring-white/15">
        {photo ? <img src={photo} className="size-9 rounded-lg object-cover" alt="" /> : <span className="flex size-9 items-center justify-center rounded-lg bg-white/15 font-bold text-white">{initials}</span>}
        <span className="min-w-0"><span className="block truncate font-semibold text-white">{p?.name}</span><span className="block text-[11px] text-white/60">Partner ID {p?.code}</span></span>
      </div>
      <div className="flex-1 overflow-y-auto px-3 pb-3">
        {SECTIONS.map((s) => (
          <div key={s.title} className="mb-2">
            <p className="px-3 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-wider text-white/40">{s.title}</p>
            {s.items.map(({ to, label, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} onClick={() => setDrawer(false)}
                className={({ isActive }) => cx('group relative mb-0.5 flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium transition',
                  isActive ? 'bg-white/15 text-white shadow-[inset_0_1px_0_rgb(255_255_255/.12)]' : 'text-white/75 hover:bg-white/10 hover:text-white')}>
                {({ isActive }) => <>
                  {isActive && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-white" />}
                  <Icon className={cx('size-[18px] shrink-0', isActive ? 'text-white' : 'text-white/60 group-hover:text-white')} /> {label}
                  {to === '/partner/terms' && pendingDocs > 0 && <span className="ml-auto rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-amber-950">{pendingDocs}</span>}
                </>}
              </NavLink>
            ))}
          </div>
        ))}
        <button onClick={logout} className="mb-0.5 flex w-full items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium text-white/75 hover:bg-white/10 hover:text-white"><LogOut className="size-[18px] text-white/60" /> Logout</button>
      </div>
    </nav>
  )

  return (
    <div className="print-root min-h-dvh md:pl-60">
      {viewing && (
        <div className="sticky top-0 z-40 flex items-center justify-center gap-3 bg-amber-300 px-3 py-1.5 text-[13px] font-medium text-amber-950 no-print">
          Master admin is viewing this partner's portal
          <button onClick={backToAdmin} className="rounded-lg bg-amber-950 px-3 py-1 text-[12px] font-semibold text-white hover:bg-amber-900">Back to admin</button>
        </div>
      )}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 md:block no-print">{sidebar}</aside>
      {drawer && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm md:hidden" onClick={() => setDrawer(false)}>
          <aside className="h-full w-72 shadow-2xl" onClick={(e) => e.stopPropagation()}>{sidebar}</aside>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-slate-200/70 bg-white/80 px-3 backdrop-blur-xl no-print md:justify-end md:px-8">
        <button className="rounded-lg p-2 md:hidden" onClick={() => setDrawer(true)} aria-label="Menu"><Menu className="size-5" /></button>
        <span className="font-display font-bold text-slate-900 md:hidden">Partner portal</span>
        <Link to="/partner/notifications" className="relative ml-auto rounded-xl p-2 text-slate-600 hover:bg-slate-100 md:ml-0" aria-label="Notifications">
          <Bell className="size-5" />
          {(me?.unread ?? 0) > 0 && <span className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white">{me.unread > 9 ? '9+' : me.unread}</span>}
        </Link>
        <Link to="/partner/profile" className="hidden items-center gap-2 rounded-xl px-2 py-1 text-sm font-medium text-slate-700 hover:bg-slate-100 md:flex">
          {photo ? <img src={photo} className="size-7 rounded-full object-cover" alt="" /> : <span className="flex size-7 items-center justify-center rounded-full bg-brand-800 text-[11px] font-bold text-white">{initials}</span>}
          {p?.name}
        </Link>
      </header>
      <main className="mx-auto max-w-6xl px-4 pb-12 pt-5 md:px-8 md:pt-6">
        {p && p.status !== 'active' && !location.pathname.startsWith('/partner/kyc') && (
          <Link to="/partner/kyc" className="mb-4 flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100/70">
            <ShieldCheck className="size-5 shrink-0" />
            <span className="flex-1">{p.status === 'pending'
              ? (p.kyc_status === 'submitted' ? 'Your KYC is under review. Your account becomes active once it is approved.' : p.kyc_status === 'rejected' ? `KYC rejected: ${p.kyc_note ?? ''} Please upload again.` : 'Complete your KYC (photo, PAN, Aadhaar) and bank details to activate your partner account.')
              : 'Your partner account is not active. Please contact ClearTally support.'}</span>
            <span className="font-semibold">Open →</span>
          </Link>
        )}
        {pendingDocs > 0 && !location.pathname.startsWith('/partner/terms') && (
          <Link to="/partner/terms" className="mb-4 flex items-center gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 hover:bg-sky-100/70">
            <FileText className="size-5 shrink-0" /><span className="flex-1">{pendingDocs} agreement{pendingDocs > 1 ? 's were' : ' was'} updated. Please read and accept to keep adding clients.</span><span className="font-semibold">Review →</span>
          </Link>
        )}
        <ErrorBoundary resetKey={location.pathname}><Outlet /></ErrorBoundary>
      </main>
    </div>
  )
}

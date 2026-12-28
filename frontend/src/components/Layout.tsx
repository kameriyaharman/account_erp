import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ErrorBoundary } from './ErrorBoundary'
import { ArrowLeftRight, BarChart3, BookOpen, Building2, Landmark, ChevronDown, FileText, Home, LogOut, Menu, Package, PanelLeftClose, PanelLeftOpen, Plus, Receipt, Search, Settings, ShoppingCart, Users, Wallet, X, ClipboardList, Keyboard, ShieldCheck, LifeBuoy } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { Wordmark } from './Logo'
import { cx, Modal } from './ui'
import { OTHER_KEYS, TALLY_KEYS, typing } from '../lib/shortcuts'
import { CompanyLock } from './CompanyLock'
import { PlanEndedBar } from './PlanInfo'
import { SUPPORT_EMAIL } from '../lib/brand'

const NAV: { to: string; label: string; icon: typeof Home; end?: boolean }[] = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/sales', label: 'Sales', icon: FileText },
  { to: '/quotations', label: 'Quotation / PI / Orders', icon: ClipboardList },
  { to: '/purchases', label: 'Purchases', icon: ShoppingCart },
  { to: '/money', label: 'Payment / Receipt', icon: Wallet },
  { to: '/bank', label: 'Bank statement', icon: Landmark },
  { to: '/parties', label: 'Customers & Suppliers', icon: Users },
  { to: '/items', label: 'Items & Stock', icon: Package },
  { to: '/accounts', label: 'Accounts', icon: BookOpen },
  { to: '/reports', label: 'Reports', icon: BarChart3 },
  { to: '/gst', label: 'GST', icon: Receipt },
  { to: '/tally', label: 'Tally import / export', icon: ArrowLeftRight },
  { to: '/settings', label: 'Settings', icon: Settings },
]

const SECTIONS = [
  { title: 'Daily work', items: NAV.slice(0, 5) },
  { title: 'Masters', items: NAV.slice(5, 8) },
  { title: 'Insights', items: NAV.slice(8, 10) },
  { title: 'Setup', items: NAV.slice(10) },
]

// Quick-create actions; the same list powers the + button, Ctrl+K and Alt shortcuts.
export const QUICK = [
  { to: '/sales/new', label: 'New sale invoice', key: 's' },
  { to: '/purchases/new', label: 'New purchase bill', key: 'p' },
  { to: '/money/new?type=receipt', label: 'Money received', key: 'r' },
  { to: '/money/new?type=payment', label: 'Money paid / expense', key: 'y' },
  { to: '/money/new?type=contra', label: 'Bank / cash transfer', key: 'c' },
  { to: '/journal/new', label: 'Journal entry', key: 'j' },
  { to: '/purchase-returns/new', label: 'Debit note (purchase return)', key: 'f5' },
  { to: '/sales-returns/new', label: 'Credit note (sales return)', key: 'f6' },
  { to: '/quotations/new', label: 'New quotation', key: 'q' },
  { to: '/proforma-invoices/new', label: 'New proforma invoice (PI)', key: '' },
  { to: '/sales-orders/new', label: 'New sales order', key: '' },
  { to: '/delivery-challans/new', label: 'New delivery challan', key: '' },
  { to: '/purchase-orders/new', label: 'New purchase order', key: '' },
  { to: '/sales-debit-notes/new', label: 'Debit note to customer (extra amount)', key: '' },
  { to: '/parties/new', label: 'Add customer / supplier', key: '' },
  { to: '/items/new', label: 'Add item', key: '' },
]

/** The quick action whose Alt key was pressed. */
const quickFor = (e: { key: string; altKey: boolean; ctrlKey: boolean }) => (e.altKey && !e.ctrlKey ? QUICK.find((x) => x.key && x.key === e.key.toLowerCase()) : undefined)

const JUMP = [...QUICK, ...NAV.map((n) => ({ to: n.to, label: `Go to ${n.label}`, key: '' })),
  { to: '/reports/trial-balance', label: 'Trial balance', key: '' }, { to: '/reports/profit-loss', label: 'Profit & loss', key: '' },
  { to: '/reports/balance-sheet', label: 'Balance sheet', key: '' }, { to: '/reports/day-book', label: 'Day book', key: '' },
  { to: '/reports/stock', label: 'Stock summary', key: '' }, { to: '/reports/outstanding?kind=receivable', label: 'Sundry debtors (who owes me)', key: '' }, { to: '/reports/outstanding?kind=payable', label: 'Sundry creditors (whom I owe)', key: '' }]

export default function Layout() {
  const { user, company, companies, logout, switchCompany, viewing, backToAdmin } = useAuth()
  const [drawer, setDrawer] = useState(false)
  const [mini, setMini] = useState(() => localStorage.getItem('ct_sidebar') === 'mini')
  const toggleMini = () => setMini((m) => { localStorage.setItem('ct_sidebar', m ? 'full' : 'mini'); return !m })
  const [fab, setFab] = useState(false)
  const [palette, setPalette] = useState(false)
  const [keys, setKeys] = useState<'' | 'voucher' | 'help'>('')
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true) }
      // Tally keys: F4 contra … F9 purchase, Alt+F5/F6 notes
      const t = TALLY_KEYS.find((k) => k.match(e))
      if (t) { e.preventDefault(); setKeys(''); setPalette(false); navigate(t.to); return }
      const overlay = !!document.querySelector('.fixed.inset-0.z-50')
      if (e.key === 'Escape' && !typing()) {
        if (overlay) { setKeys(''); setPalette(false); return }
        if (window.history.length > 1) { e.preventDefault(); navigate(-1) }
        return
      }
      if (typing() || overlay || e.ctrlKey || e.metaKey) return
      if (e.altKey) {
        // report pages have their own Alt keys (Alt+P print, Alt+R remove line)
        const q = !/^\/(reports|gst)/.test(window.location.pathname) && quickFor(e)
        if (q) { e.preventDefault(); navigate(q.to) }
        return
      }
      if (e.key === 'v' || e.key === 'V') { e.preventDefault(); setKeys('voucher') }
      else if (e.key === 'd' || e.key === 'D') { e.preventDefault(); navigate('/reports/day-book') }
      else if (e.key === '?') { e.preventDefault(); setKeys('help') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  const initials = (user?.name ?? '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  const sidebar = (small: boolean) => (
    <nav className="sidebar-radiant flex h-full flex-col text-white/80">
      <Link to="/" className={cx('flex items-center gap-2.5 pb-4 pt-5', small ? 'justify-center px-2' : 'px-5')} onClick={() => setDrawer(false)}>
        <img src="/icon.svg" className="size-9 shrink-0 rounded-xl bg-white/95 p-1 shadow-lg shadow-black/10" alt="" />
        {!small && <Wordmark dark className="text-[20px]" />}
      </Link>
      {small ? (
        <Link to="/settings" title={company?.name} className="mx-auto mb-3 flex size-10 items-center justify-center rounded-xl bg-white/10 text-white ring-1 ring-white/15 hover:bg-white/20"><Building2 className="size-4" /></Link>
      ) : (
        <details className="group mx-3 mb-3 rounded-2xl bg-white/10 ring-1 ring-white/15 backdrop-blur">
          <summary className="flex cursor-pointer list-none items-center gap-2.5 px-3 py-2.5 text-sm">
            <span className="flex size-8 items-center justify-center rounded-lg bg-white/15 text-white"><Building2 className="size-4" /></span>
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-white">{company?.name}</span><span className="block text-[11px] text-white/60">{company?.gstin ?? 'Switch company'}</span></span>
            <ChevronDown className="size-4 text-white/60 transition group-open:rotate-180" />
          </summary>
          <div className="border-t border-white/10 p-1.5">
            {companies.map((c) => (
              <button key={c.id} onClick={() => switchCompany(c.id)} className={cx('block w-full truncate rounded-lg px-3 py-1.5 text-left text-sm hover:bg-white/10', c.id === company?.id ? 'font-semibold text-white' : 'text-white/75')}>{c.name}</button>
            ))}
            <Link to="/settings/new-company" onClick={() => setDrawer(false)} className="block rounded-lg px-3 py-1.5 text-sm text-mint hover:bg-white/10">+ Add company</Link>
          </div>
        </details>
      )}
      <div className={cx('flex-1 overflow-y-auto pb-3', small ? 'px-2' : 'px-3')}>
        {(user?.is_super_admin ? [...SECTIONS, { title: 'Owner', items: [{ to: '/admin', label: 'Master admin', icon: ShieldCheck, end: false }] }] : SECTIONS).map((sec) => (
          <div key={sec.title} className="mb-2">
            {small ? <div className="mx-3 my-2 h-px bg-white/10" /> : <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[.14em] text-white/45">{sec.title}</p>}
            {sec.items.map(({ to, label, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} title={small ? label : undefined} onClick={() => setDrawer(false)}
                className={({ isActive }) => cx('group relative flex items-center gap-3 rounded-xl py-2 text-[13px] font-medium transition', small ? 'justify-center px-0' : 'px-3',
                  isActive ? 'bg-white/15 text-white shadow-[inset_0_1px_0_rgb(255_255_255/.12)]' : 'text-white/75 hover:bg-white/10 hover:text-white')}>
                {({ isActive }) => <>
                  {isActive && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-white" />}
                  <Icon className={cx('size-[18px] shrink-0', isActive ? 'text-white' : 'text-white/60 group-hover:text-white')} /> {!small && label}
                </>}
              </NavLink>
            ))}
          </div>
        ))}
      </div>
      <a href={`mailto:${SUPPORT_EMAIL}`} title={`Help: ${SUPPORT_EMAIL}`} className={cx('mx-3 -mb-1 flex items-center gap-2 rounded-xl py-1.5 text-[11.5px] text-white/65 hover:bg-white/10 hover:text-white', small ? 'justify-center' : 'px-3')}>
        <LifeBuoy className="size-4 shrink-0" />{!small && <span className="truncate">Help: {SUPPORT_EMAIL}</span>}
      </a>
      <div className={cx('m-3 flex items-center gap-3 rounded-2xl bg-white/10 ring-1 ring-white/15', small ? 'flex-col p-2' : 'p-3')}>
        <span title={small ? user?.name : undefined} className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white text-xs font-bold text-brand-700">{initials}</span>
        {!small && <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">{user?.name}</p>
          <p className="truncate text-[11px] text-white/60">{user?.email}</p>
        </div>}
        <button onClick={logout} title="Log out" className="rounded-lg p-2 text-white/70 hover:bg-white/10 hover:text-white"><LogOut className="size-4" /></button>
      </div>
    </nav>
  )

  return (
    <div className={cx('print-root min-h-dvh transition-[padding] duration-200 print:pl-0', mini ? 'md:pl-[76px]' : 'md:pl-60')}>
      <aside className={cx('fixed inset-y-0 left-0 z-30 hidden transition-[width] duration-200 md:block no-print', mini ? 'w-[76px]' : 'w-60')}>{sidebar(mini)}</aside>

      {drawer && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm md:hidden" onClick={() => setDrawer(false)}>
          <aside className="h-full w-72 shadow-2xl" onClick={(e) => e.stopPropagation()}>{sidebar(false)}</aside>
        </div>
      )}

      {viewing && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-amber-400 px-4 py-1.5 text-[13px] font-medium text-amber-950 no-print md:px-8">
          <ShieldCheck className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">Master admin view: <b>{user?.name}</b>'s books<span className="hidden sm:inline"> ({user?.email}). Changes you make are saved in their books.</span></span>
          <button onClick={backToAdmin} className="rounded-lg bg-amber-950 px-3 py-1 text-[12px] font-semibold text-white hover:bg-amber-900">Back to admin</button>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-slate-200/70 bg-white/80 px-3 backdrop-blur-xl md:px-8 no-print">
        <button className="rounded-lg p-2 md:hidden" onClick={() => setDrawer(true)} aria-label="Menu"><Menu className="size-5" /></button>
        <button className="hidden rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 md:block" onClick={toggleMini} title={mini ? 'Show full menu' : 'Make menu small'} aria-label="Toggle menu">{mini ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}</button>
        <span className="truncate font-display font-bold text-slate-900 md:hidden">{company?.name}</span>
        <button onClick={() => setPalette(true)} className="ml-auto flex h-10 items-center gap-2 rounded-xl bg-slate-100/80 px-3.5 text-sm text-slate-500 ring-1 ring-transparent transition hover:bg-white hover:ring-slate-200 md:ml-0 md:w-80 lg:w-96">
          <Search className="size-4" /> <span className="hidden md:inline">Search or jump to…</span>
          <kbd className="ml-auto hidden rounded-md bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-500 shadow-sm ring-1 ring-slate-200 md:inline">Ctrl K</kbd>
        </button>
        <button onClick={() => setKeys('help')} className="hidden h-10 items-center gap-1.5 rounded-xl px-3 text-sm text-slate-500 hover:bg-slate-100 lg:flex" title="Keyboard shortcuts (Tally keys)">
          <Keyboard className="size-4" /> Shortcuts
        </button>
        <Link to="/sales/new" className="ml-auto hidden h-10 items-center gap-1.5 rounded-xl bg-radiant px-4 text-sm font-semibold text-white shadow-[0_6px_16px_-4px_rgb(18_36_90/.35)] transition hover:brightness-110 md:flex"><Plus className="size-4" /> New invoice</Link>
      </header>

      <Modal open={keys !== ''} onClose={() => setKeys('')} title={keys === 'voucher' ? 'Voucher entry' : 'Keyboard shortcuts (like Tally)'}>
        <div className="grid gap-1">
          {TALLY_KEYS.map((k) => (
            <button key={k.keys} type="button" onClick={() => { setKeys(''); navigate(k.to) }} className="flex items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-brand-50">
              <span>{k.label}</span><kbd className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">{k.keys}</kbd>
            </button>
          ))}
        </div>
        {keys === 'help' && (
          <div className="mt-3 grid gap-1 border-t border-slate-100 pt-3">
            {OTHER_KEYS.map(([k, label]) => (
              <div key={k} className="flex items-center justify-between px-3 py-1.5 text-sm"><span className="text-slate-600">{label}</span><kbd className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">{k}</kbd></div>
            ))}
          </div>
        )}
        {keys === 'voucher' && <p className="mt-3 text-xs text-slate-500">Press the key or click. Press ? for all shortcuts.</p>}
      </Modal>

      <PlanEndedBar />
      <main className="mx-auto max-w-6xl px-4 pb-28 pt-5 md:px-8 md:pb-12 md:pt-8"><ErrorBoundary resetKey={location.pathname}><Outlet /></ErrorBoundary></main>
      <CompanyLock />

      {/* mobile bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-slate-200/70 bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden no-print">
        {[NAV[0], NAV[1], null, NAV[3], NAV[8]].map((n, i) => n ? (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cx('flex flex-col items-center gap-1 py-2 text-[11px] font-semibold', isActive ? 'text-brand-700' : 'text-slate-400')}>
            <n.icon className="size-5" /> {n.label.split(' ')[0]}
          </NavLink>
        ) : (
          <button key={i} onClick={() => setFab(true)} className="flex flex-col items-center" aria-label="New">
            <span className="-mt-6 flex size-14 items-center justify-center rounded-2xl bg-radiant text-white shadow-[0_8px_20px_-4px_rgb(18_36_90/.35)] ring-4 ring-white"><Plus className="size-7" /></span>
          </button>
        ))}
      </nav>

      {fab && (
        <div className="fixed inset-0 z-40 flex items-end bg-slate-900/50 backdrop-blur-sm md:items-center md:justify-center" onClick={() => setFab(false)}>
          <div className="animate-rise w-full rounded-t-3xl bg-white p-5 pb-8 md:max-w-sm md:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between"><p className="font-display text-lg font-bold text-slate-900">Create new</p><button onClick={() => setFab(false)}><X className="size-5" /></button></div>
            <div className="grid grid-cols-2 gap-2">
              {QUICK.slice(0, 10).map((q) => (
                <Link key={q.to} to={q.to} onClick={() => setFab(false)} className="rounded-2xl border border-slate-200 px-3 py-4 text-sm font-semibold text-slate-700 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-800">{q.label}</Link>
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
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/50 p-4 pt-[12vh] backdrop-blur-sm" onClick={onClose}>
      <div className="animate-rise w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200" onClick={(e) => e.stopPropagation()}>
        <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setI(0) }} placeholder="Type what you want to do…"
          onKeyDown={(e) => {
            const quick = quickFor(e)
            if (quick) { e.preventDefault(); go(quick.to); return }
            if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(i + 1, list.length - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(i - 1, 0)) }
            if (e.key === 'Enter' && list[i]) go(list[i].to)
            if (e.key === 'Escape') onClose()
          }}
          className="w-full border-b border-slate-100 px-5 py-4 text-base outline-none" />
        <div className="max-h-80 overflow-y-auto py-1">
          {list.map((j, n) => (
            <button key={j.to + j.label} onClick={() => go(j.to)} className={cx('flex w-full items-center justify-between px-5 py-2.5 text-left text-sm', n === i && 'bg-brand-50 text-brand-800')}>
              {j.label} {j.key && <kbd className="rounded bg-slate-100 px-1.5 text-xs text-slate-500">Alt {j.key.toUpperCase()}</kbd>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

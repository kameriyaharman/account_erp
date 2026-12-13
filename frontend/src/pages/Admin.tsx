import { Fragment, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, ChevronDown, ChevronRight, FileText, LogIn, Sparkles, UserCheck, Users } from 'lucide-react'
import { ApiError, api, put } from '../lib/api'
import { date } from '../lib/format'
import { Badge, Card, ErrorBox, PageHeader, SearchInput, Select, Spinner } from '../components/ui'
import { useAuth } from '../lib/auth'
import { Navigate } from 'react-router-dom'

type Company = { id: number; name: string; gstin: string | null; state_code: string; city: string | null; created_at: string; vouchers: number; last_entry: string | null; ledgers: number; items: number; users: number }
type Person = { id: number; name: string; email: string; phone: string | null; created_at: string; last_seen: string | null }
type Account = { id: number; name: string; plan: string; status: string; trial_ends_at: string | null; created_at: string; owner: Person | null; users: Person[]; companies: Company[]; company_count: number; voucher_count: number; last_seen: string | null }

const ago = (iso: string | null) => {
  if (!iso) return 'Never'
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 2) return 'Just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} hr ago`
  const d = Math.round(h / 24)
  return d < 31 ? `${d} day${d > 1 ? 's' : ''} ago` : date(iso.slice(0, 10))
}
const day = (iso: string | null) => (iso ? date(iso.slice(0, 10)) : '—')

export function Admin() {
  const { user, viewAs } = useAuth()
  const qc = useQueryClient()
  const { data, error } = useQuery({ queryKey: ['admin'], queryFn: () => api('/admin/overview'), enabled: !!user?.is_super_admin })
  const [q, setQ] = useState('')
  const [show, setShow] = useState('all')
  const [open, setOpen] = useState<number | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [actError, setActError] = useState<ApiError | null>(null)

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return ((data?.accounts ?? []) as Account[]).filter((a) => (show === 'all' || a.status === show)
      && (!s || [a.name, a.owner?.email, a.owner?.name, a.owner?.phone, ...a.companies.map((c) => `${c.name} ${c.gstin ?? ''}`)].join(' ').toLowerCase().includes(s)))
  }, [data, q, show])

  if (!user?.is_super_admin) return <Navigate to="/" />

  const open_ = async (u: Person) => {
    setActError(null)
    try { await viewAs(u.id) } catch (e) { setActError(e as ApiError) }
  }

  const setStatus = async (a: Account, status: string) => {
    if (status === 'suspended' && !window.confirm(`Suspend "${a.name}"? Its users will not be able to open their books until you make it active again.`)) return
    setBusy(a.id); setActError(null)
    try { await put(`/admin/tenants/${a.id}`, { status }); await qc.invalidateQueries({ queryKey: ['admin'] }) } catch (e) { setActError(e as ApiError) } finally { setBusy(null) }
  }

  const t = data?.totals
  const tiles = t ? [
    { label: 'Accounts', value: t.accounts, sub: `${t.active} active`, icon: UserCheck },
    { label: 'Companies', value: t.companies, sub: 'across all accounts', icon: Building2 },
    { label: 'Users', value: t.users, sub: `${t.active_7_days} accounts used in 7 days`, icon: Users },
    { label: 'Entries', value: t.vouchers.toLocaleString('en-IN'), sub: 'bills and vouchers', icon: FileText },
    { label: 'New this month', value: t.new_this_month, sub: 'sign-ups', icon: Sparkles },
  ] : []

  return (
    <div>
      <PageHeader title="Master admin" subtitle="Every ClearTally account, its companies and how much it is used. Open books shows that user's dashboard, as them." />
      <ErrorBox error={error ?? actError} />
      <LockExpired />
      {!data ? <Spinner /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {tiles.map((x) => (
              <Card key={x.label} className="flex items-start gap-3 p-4">
                <span className="icon-tile size-10"><x.icon className="size-5" /></span>
                <div className="min-w-0"><p className="text-xs text-slate-500">{x.label}</p><p className="font-display text-xl font-bold num">{x.value}</p><p className="truncate text-[11px] text-slate-500">{x.sub}</p></div>
              </Card>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search account, email, phone, company or GSTIN" className="min-w-0 flex-1" />
            <div className="w-full sm:w-44"><Select value={show} onChange={(e) => setShow(e.target.value)}><option value="all">All accounts</option><option value="active">Active</option><option value="suspended">Suspended</option></Select></div>
          </div>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-[13px]">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                <tr><th className="w-8" /><th className="px-2 py-2.5 text-left">Account</th><th className="text-left">Owner</th><th className="px-2 text-right">Companies</th><th className="px-2 text-right">Entries</th><th className="px-2 text-left">Joined</th><th className="px-2 text-left">Last used</th><th className="px-2 text-left">Plan</th><th className="px-4 text-left">Status</th></tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">No account matches.</td></tr>}
                {rows.map((a) => (
                  <Fragment key={a.id}>
                    <tr className="cursor-pointer border-t border-slate-100 hover:bg-slate-50/70" onClick={() => setOpen(open === a.id ? null : a.id)}>
                      <td className="pl-3 text-slate-400">{open === a.id ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</td>
                      <td className="px-2 py-2.5 font-semibold">{a.name}<span className="block text-[11px] font-normal text-slate-500">#{a.id}</span>
                        {a.owner && a.owner.id !== user.id && <button onClick={(e) => { e.stopPropagation(); open_(a.owner!) }} className="mt-1 inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-brand-800 px-2 py-1 text-[11.5px] font-semibold text-white hover:bg-brand-700"><LogIn className="size-3.5" /> Open books</button>}</td>
                      <td>{a.owner?.name ?? '—'}<span className="block text-[11px] text-slate-500">{a.owner?.email}{a.owner?.phone ? ` · ${a.owner.phone}` : ''}</span></td>
                      <td className="px-2 text-right font-semibold num">{a.company_count}</td>
                      <td className="px-2 text-right num">{a.voucher_count.toLocaleString('en-IN')}</td>
                      <td className="px-2">{day(a.created_at)}</td>
                      <td className="px-2">{ago(a.last_seen)}</td>
                      <td className="px-2 capitalize">{a.plan}{a.plan === 'trial' && a.trial_ends_at && <span className="block text-[11px] text-slate-500">till {date(a.trial_ends_at)}</span>}</td>
                      <td className="px-4"><Badge tone={a.status === 'active' ? 'green' : 'red'}>{a.status === 'active' ? 'Active' : 'Suspended'}</Badge></td>
                    </tr>
                    {open === a.id && (
                      <tr className="bg-slate-50/60">
                        <td />
                        <td colSpan={8} className="px-2 pb-4 pt-1">
                          <p className="mb-1.5 mt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Companies ({a.companies.length})</p>
                          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                            <table className="w-full text-[12.5px]">
                              <thead className="bg-slate-50 text-[10.5px] uppercase tracking-wider text-slate-600"><tr><th className="px-3 py-2 text-left">Company</th><th className="text-left">GSTIN</th><th className="text-left">Place</th><th className="px-2 text-right">Entries</th><th className="px-2 text-right">Accounts</th><th className="px-2 text-right">Items</th><th className="px-2 text-right">Users</th><th className="px-3 text-left">Last entry</th></tr></thead>
                              <tbody>{a.companies.map((c) => (
                                <tr key={c.id} className="border-t border-slate-100"><td className="px-3 py-1.5 font-medium">{c.name}</td><td className="font-mono text-[11.5px]">{c.gstin ?? '—'}</td><td>{c.city ? `${c.city}, ` : ''}{c.state_code}</td><td className="px-2 text-right num">{c.vouchers}</td><td className="px-2 text-right num">{c.ledgers}</td><td className="px-2 text-right num">{c.items}</td><td className="px-2 text-right num">{c.users}</td><td className="px-3">{day(c.last_entry)}</td></tr>
                              ))}</tbody>
                            </table>
                          </div>
                          <p className="mb-1.5 mt-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Users ({a.users.length})</p>
                          <div className="flex flex-wrap gap-2">{a.users.map((u) => (
                            <div key={u.id} className="rounded-xl border border-slate-200 bg-white px-3 py-2"><p className="font-medium">{u.name}</p><p className="text-[11.5px] text-slate-500">{u.email}{u.phone ? ` · ${u.phone}` : ''}</p><p className="text-[11px] text-slate-500">Last used {ago(u.last_seen)}</p>{u.id !== user.id && <button onClick={() => open_(u)} className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-semibold text-brand-700 hover:underline"><LogIn className="size-3.5" /> Open {u.name.split(' ')[0]}'s books</button>}</div>
                          ))}</div>
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            {a.users.some((u) => u.id === user.id) ? <span className="text-[11.5px] text-slate-500">This is your own account.</span> : a.status === 'active'
                              ? <button disabled={busy === a.id} onClick={() => setStatus(a, 'suspended')} className="rounded-lg bg-white px-3 py-1.5 text-[12.5px] font-semibold text-red-600 ring-1 ring-red-200 hover:bg-red-50 disabled:opacity-50">Suspend account</button>
                              : <button disabled={busy === a.id} onClick={() => setStatus(a, 'active')} className="rounded-lg bg-white px-3 py-1.5 text-[12.5px] font-semibold text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-50 disabled:opacity-50">Make active again</button>}
                            {!a.users.some((u) => u.id === user.id) && <span className="text-[11.5px] text-slate-500">A suspended account can log in but cannot open its books.</span>}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  )
}

/** Master admin switch: stop new entries for accounts whose plan or trial has ended. */
function LockExpired() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['lock-expired'], queryFn: () => api<{ on: boolean }>('/admin/lock-expired') })
  const [busy, setBusy] = useState(false)
  if (!data) return null
  const flip = async () => { setBusy(true); try { qc.setQueryData(['lock-expired'], await put('/admin/lock-expired', { on: !data.on })) } finally { setBusy(false) } }
  return (
    <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="text-sm"><b className="text-slate-900">Stop new entries when a plan or trial ends</b><p className="text-slate-500">The customer can still see and print the books, but cannot add or change entries until the plan is renewed.</p></div>
      <button type="button" disabled={busy} onClick={flip} className={`rounded-xl px-4 py-2 text-sm font-semibold ring-1 ${data.on ? 'bg-brand-800 text-white ring-brand-800' : 'bg-white text-slate-700 ring-slate-300'}`}>{data.on ? 'On' : 'Off'}</button>
    </Card>
  )
}

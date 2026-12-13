import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgeIndianRupee, CalendarClock, CheckCircle2, Clock, Copy, CreditCard, Crown, HandCoins, MessageCircle, Plane, RefreshCw, Timer, TrendingUp, Trophy, UserPlus, Users, Wallet, XCircle } from 'lucide-react'
import { ApiError, api, post } from '../../lib/api'
import { date } from '../../lib/format'
import { useStates } from '../../lib/hooks'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, SearchInput, Select, Spinner, Stat, cx } from '../../components/ui'
import { GstinField, fillFromGstin } from '../../components/GstinField'
import { Bars, GstBreakup, ReportButtons, StatusBadge, actionLabel, inr, nice, plusGst, usePartnerMe, waLink, when } from './common'

type Client = { id: number; customer_code: string; company_name: string; owner_name: string | null; email: string | null; mobile: string | null; gstin: string | null; registered_on: string; plan: string; subscription_start: string | null; renewal_date: string | null; trial_ends_on: string | null; trial_extended: boolean; trial_extension_block: string | null; status: string; pending_subscription: { ref: string; plan: string; amount: number; total?: number; gst_amount?: number; months: number; pay_link?: string } | null }
type Plan = { id: number; name: string; price: number; months: number; gst_rate?: number }
type WalletT = { total_earned: number; available: number; pending: number; in_withdrawal: number; withdrawn: number; paid: number; can_withdraw: boolean; withdraw_block: string | null; next_eligible_on: string; min_withdrawal: number }
type Entry = { id: number; date: string; customer: string | null; customer_code: string | null; reference: string | null; type: string; base_amount: number; rate: string | null; amount: number; status: string; available_on: string | null; note: string | null; withdrawal_ref: string | null; withdrawal_date: string | null; payment_ref: string | null; payment_status: string | null }

const months = (m: number) => (m % 12 === 0 ? `${m / 12} year${m > 12 ? 's' : ''}` : `${m} months`)
const inviteUrl = (path: string) => window.location.origin + path
const inviteText = (c: { company_name: string; customer_code: string; email: string | null }, path: string) =>
  `Welcome to ClearTally! Your account for ${c.company_name} is ready.\nCustomer ID: ${c.customer_code}\nLogin email: ${c.email}\nSet your password here (valid 7 days): ${inviteUrl(path)}`

// ---------------- Dashboard ----------------

export function PartnerDashboard() {
  const { data: me } = usePartnerMe()
  const { data, error } = useQuery({ queryKey: ['partner-dash'], queryFn: () => api('/partner/dashboard') })
  const p = me?.partner
  if (error) return <ErrorBox error={error} />
  if (!data) return <Spinner />
  const w: WalletT | null = data.wallet
  return (
    <div>
      <PageHeader title={`Namaste, ${p?.name?.split(' ')[0] ?? ''}`} subtitle={`Partner ID ${p?.code ?? ''}${data.rank ? ` · Rank #${data.rank} this year` : ''}`}
        actions={p?.status === 'active' && <Link to="/partner/clients/new"><Button><UserPlus className="size-4" /> Add new client</Button></Link>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Total clients" value={String(data.clients.total)} icon={<Users />} to="/partner/clients" sub={`${data.clients.trial} on free trial`} />
        <Stat label="Active clients" value={String(data.clients.active)} icon={<CheckCircle2 />} to="/partner/clients" tone="text-emerald-700" />
        <Stat label="Expired clients" value={String(data.clients.expired)} icon={<XCircle />} to="/partner/renewals" tone={data.clients.expired ? 'text-red-600' : ''} />
        <Stat label="Upcoming renewals" value={String(data.clients.renewals_due)} icon={<CalendarClock />} to="/partner/renewals" sub="in the next 30 days" />
        <Stat label="Total commission" value={inr(w?.total_earned)} icon={<BadgeIndianRupee />} to="/partner/commission" />
        <Stat label="Available commission" value={inr(w?.available)} icon={<Wallet />} to="/partner/withdraw" tone="text-emerald-700" sub="ready to withdraw" />
        <Stat label="Pending commission" value={inr((w?.pending ?? 0) + (w?.in_withdrawal ?? 0))} icon={<Clock />} to="/partner/wallet" sub="hold period + requested" />
        <Stat label="Paid commission" value={inr(w?.paid)} icon={<HandCoins />} to="/partner/withdraw" />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-bold">Sales performance</h2><span className="text-sm text-slate-500">{data.sales.fy}: <b className="text-slate-900">{inr(data.sales.annual)}</b></span></div>
          <Bars data={data.sales.monthly} label="Paid subscriptions, last 12 months" />
        </Card>
        <Card className="p-5">
          <div className="mb-2 flex items-center justify-between"><h2 className="font-bold">Notifications</h2><Link to="/partner/notifications" className="text-sm font-medium text-brand-700">See all</Link></div>
          {data.notifications.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nothing yet.</p> : (
            <ul className="divide-y divide-slate-100">{data.notifications.map((n: any) => <li key={n.id} className="py-2"><p className={cx('text-[13px]', !n.read_at && 'font-semibold')}>{n.title}</p><p className="text-[11px] text-slate-500">{when(n.created_at)}</p></li>)}</ul>
          )}
        </Card>
      </div>
      <Card className="mt-4 p-5">
        <h2 className="mb-2 font-bold">Recent activity</h2>
        {data.recent.length === 0 ? <p className="py-4 text-sm text-slate-500">No activity yet.</p> : (
          <ul className="divide-y divide-slate-100">{data.recent.map((a: any, i: number) => <li key={i} className="flex flex-wrap justify-between gap-2 py-2 text-[13px]"><span><b>{actionLabel(a.action)}</b>{a.details ? ` · ${a.details}` : ''}</span><span className="text-slate-500">{when(a.created_at)}</span></li>)}</ul>
        )}
      </Card>
    </div>
  )
}

// ---------------- Clients ----------------

const payText = (c: Client) => {
  const ps = c.pending_subscription!
  return `Hello ${c.owner_name ?? ''}, please pay for your ClearTally plan ${ps.plan} (${inr(ps.total ?? ps.amount)} incl. GST) here: ${location.origin}${ps.pay_link}\nUPI, card or net banking. Your plan starts as soon as the payment is done.`
}

/** Razorpay payment link for a subscription the partner raised: WhatsApp or copy. */
function PayShare({ c }: { c: Client }) {
  const [copied, setCopied] = useState(false)
  const ps = c.pending_subscription
  if (!ps?.pay_link) return null
  return (
    <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
      <p>Subscription {ps.ref} ({ps.plan}, <b>{inr(ps.total ?? ps.amount)}</b> incl. GST) is waiting for payment. Send the client this payment link. The plan starts and your commission is credited as soon as they pay.</p>
      <div className="flex flex-wrap gap-2">
        <a href={waLink(c.mobile, payText(c))} target="_blank" rel="noreferrer"><Button variant="whatsapp" type="button"><MessageCircle className="size-4" /> Send payment link</Button></a>
        <Button variant="secondary" type="button" onClick={() => { navigator.clipboard.writeText(`${location.origin}${ps.pay_link}`); setCopied(true) }}><Copy className="size-4" /> {copied ? 'Copied' : 'Copy link'}</Button>
      </div>
    </div>
  )
}

function ShareLogin({ c, path }: { c: Client; path: string }) {
  const [copied, setCopied] = useState(false)
  const text = inviteText(c, path)
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">Share this one-time link with the client. They set their own password with it, so nobody else knows it. The link works for 7 days.</p>
      <div className="break-all rounded-xl bg-slate-50 p-3 font-mono text-[12px] text-slate-700 ring-1 ring-slate-200">{inviteUrl(path)}</div>
      <div className="flex flex-wrap gap-2">
        <a href={waLink(c.mobile, text)} target="_blank" rel="noreferrer"><Button variant="whatsapp"><MessageCircle className="size-4" /> Send on WhatsApp</Button></a>
        <Button variant="secondary" onClick={() => { navigator.clipboard.writeText(text); setCopied(true) }}><Copy className="size-4" /> {copied ? 'Copied' : 'Copy message'}</Button>
      </div>
    </div>
  )
}

function ClientDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const { data } = useQuery({ queryKey: ['partner-client', id], queryFn: () => api(`/partner/clients/${id}`) })
  const c: Client | undefined = data?.client
  return (
    <Modal open onClose={onClose} title={c ? c.company_name : 'Client'}>
      {!c ? <Spinner /> : (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            {[['Customer ID', c.customer_code], ['Status', <StatusBadge s={c.status} />], ['Owner', c.owner_name], ['Mobile', c.mobile], ['Email', c.email], ['GSTIN', c.gstin ?? '—'], ['Registered', date(c.registered_on)], ['Plan', c.plan],
              ['Subscription start', date(c.subscription_start) || '—'], ['Renewal date', date(c.renewal_date) || '—'], ['Trial ends', date(c.trial_ends_on) || '—'], ['Trial extension', c.trial_extended ? 'Used' : 'Not used']]
              .map(([k, v], i) => <div key={i}><dt className="text-[11px] text-slate-500">{k}</dt><dd className="font-medium">{v}</dd></div>)}
          </dl>
          <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Subscriptions</p>
            {data.subscriptions.length === 0 ? <p className="text-slate-500">None</p> : data.subscriptions.map((s: any) => (
              <div key={s.ref} className="flex justify-between border-t border-slate-100 py-1.5"><span>{s.ref} · {s.plan_name}<span className="block text-[11px] text-slate-500">{s.starts_on ? `${date(s.starts_on)} to ${date(s.ends_on)}` : 'Waiting for payment'}</span></span><span className="text-right">{inr(s.amount)} + GST<span className="block text-[11px] text-slate-500">Total {inr(s.total ?? s.amount)}</span><span className="block"><StatusBadge s={s.status} /></span></span></div>
            ))}
          </div>
          <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Commission from this client</p>
            {data.commissions.length === 0 ? <p className="text-slate-500">None yet</p> : data.commissions.map((e: any, i: number) => (
              <div key={i} className="flex justify-between border-t border-slate-100 py-1.5"><span>{date(e.created_at.slice(0, 10))} · {nice(e.type)} {e.rate_label ? `(${e.rate_label})` : ''}</span><span className={cx('font-semibold num', e.amount < 0 && 'text-red-600')}>{inr(e.amount)}</span></div>
            ))}
          </div>
          <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">History</p>
            {data.history.map((a: any, i: number) => <p key={i} className="border-t border-slate-100 py-1.5 text-[12.5px]"><b>{actionLabel(a.action)}</b> · {when(a.created_at)}</p>)}
          </div>
          <p className="rounded-xl bg-slate-50 p-3 text-[12px] text-slate-500">For the client's privacy you can see only their contact and subscription details, never their accounts, GST or reports.</p>
        </div>
      )}
    </Modal>
  )
}

export function MyClients({ renewals = false }: { renewals?: boolean }) {
  const qc = useQueryClient()
  const { data: me } = usePartnerMe()
  const { data, error } = useQuery({ queryKey: ['partner-clients'], queryFn: () => api<{ clients: Client[]; trial_rule: string }>('/partner/clients') })
  const [q, setQ] = useState('')
  const [show, setShow] = useState(renewals ? 'due' : 'all')
  const [detail, setDetail] = useState<number | null>(null)
  const [share, setShare] = useState<{ c: Client; path: string } | null>(null)
  const [renew, setRenew] = useState<Client | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [actErr, setActErr] = useState<ApiError | null>(null)
  const active = me?.partner?.status === 'active'

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    const soon = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10)
    let list = (data?.clients ?? []).filter((c) => !s || [c.company_name, c.owner_name, c.email, c.mobile, c.customer_code, c.gstin].join(' ').toLowerCase().includes(s))
    if (show === 'due') list = list.filter((c) => c.renewal_date && c.renewal_date <= soon)
    else if (show === 'expired') list = list.filter((c) => c.status === 'expired' || c.status === 'trial_expired')
    else if (show !== 'all') list = list.filter((c) => c.status === show)
    if (renewals) list = [...list].sort((a, b) => (a.renewal_date ?? '9').localeCompare(b.renewal_date ?? '9'))
    return list
  }, [data, q, show, renewals])

  const extend = async (c: Client) => {
    if (!window.confirm(`Give ${c.company_name} 3 more days of free trial? This can be done only once per client.`)) return
    setBusy(c.id); setActErr(null)
    try { await post(`/partner/clients/${c.id}/extend-trial`, {}); await qc.invalidateQueries({ queryKey: ['partner-clients'] }) } catch (e) { setActErr(e as ApiError) } finally { setBusy(null) }
  }
  const relink = async (c: Client) => {
    setBusy(c.id); setActErr(null)
    try { const r = await post(`/partner/clients/${c.id}/invite`, {}); setShare({ c, path: r.invite_path }) } catch (e) { setActErr(e as ApiError) } finally { setBusy(null) }
  }
  const today = new Date().toISOString().slice(0, 10)
  const daysTo = (d: string | null) => (d ? Math.round((new Date(d).getTime() - new Date(today).getTime()) / 864e5) : null)

  return (
    <div>
      <PageHeader title={renewals ? 'Renewal Management' : 'My Clients'} subtitle={renewals ? 'Clients whose subscription is ending soon or has ended. Raise a renewal; it switches on when ClearTally receives the payment.' : 'Your clients, their plan, trial and renewal dates.'}
        actions={<><ReportButtons base="/partner/reports" kind={renewals ? 'renewals' : 'customers'} />{active && !renewals && <Link to="/partner/clients/new"><Button><UserPlus className="size-4" /> Add client</Button></Link>}</>} />
      <ErrorBox error={error ?? actErr} />
      <div className="mb-3 flex flex-wrap gap-2">
        <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, mobile, email, customer ID or GSTIN" className="min-w-0 flex-1" />
        <div className="w-full sm:w-48">
          <Select value={show} onChange={(e) => setShow(e.target.value)}>
            <option value="all">All clients</option><option value="active">Active</option><option value="trial">On free trial</option><option value="expired">Expired / trial over</option><option value="due">Renewal in 60 days</option>
          </Select>
        </div>
      </div>
      {!data ? <Spinner /> : rows.length === 0 ? <Card><Empty icon={<Users className="size-6" />} title={data.clients.length ? 'No client matches' : 'No clients yet'} text={data.clients.length ? undefined : 'Add your first client. They get a free trial and you earn commission when they subscribe.'} action={active && !data.clients.length ? <Link to="/partner/clients/new"><Button>Add new client</Button></Link> : undefined} /></Card> : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-[13px]">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              <tr><th className="px-4 py-2.5 text-left">Client</th><th className="text-left">Contact</th><th className="px-2 text-left">Plan</th><th className="px-2 text-left">{renewals ? 'Renewal date' : 'Renewal / trial end'}</th><th className="px-2 text-left">Status</th><th className="px-3 text-right">Action</th></tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const d = daysTo(c.renewal_date)
                return (
                  <tr key={c.id} className="border-t border-slate-100 align-top hover:bg-slate-50/60">
                    <td className="px-4 py-2.5"><button onClick={() => setDetail(c.id)} className="text-left font-semibold text-brand-800 hover:underline">{c.company_name}</button><span className="block text-[11px] text-slate-500">{c.customer_code} · joined {date(c.registered_on)}</span>{c.gstin && <span className="block text-[11px] text-slate-500">{c.gstin}</span>}</td>
                    <td className="py-2.5">{c.owner_name}<span className="block text-[11px] text-slate-500">{c.mobile}</span><span className="block max-w-44 truncate text-[11px] text-slate-500">{c.email}</span></td>
                    <td className="px-2 py-2.5">{c.plan}{c.subscription_start && <span className="block text-[11px] text-slate-500">from {date(c.subscription_start)}</span>}{c.pending_subscription && <span className="block text-[11px] text-amber-700">{c.pending_subscription.plan} waiting for payment</span>}</td>
                    <td className="px-2 py-2.5">{c.renewal_date ? <>{date(c.renewal_date)}{d !== null && <span className={cx('block text-[11px]', d < 0 ? 'text-red-600' : d <= 30 ? 'text-amber-700' : 'text-slate-500')}>{d < 0 ? `ended ${-d} days ago` : `in ${d} days`}</span>}</> : c.trial_ends_on ? <span>Trial till {date(c.trial_ends_on)}{c.trial_extended && <span className="block text-[11px] text-slate-500">extended once</span>}</span> : '—'}</td>
                    <td className="px-2 py-2.5"><StatusBadge s={c.status} /></td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex flex-col items-end gap-1.5">
                        {active && !c.renewal_date && !c.trial_extended && (
                          <button disabled={!!c.trial_extension_block || busy === c.id} title={c.trial_extension_block ?? 'Give 3 more days of trial (once)'} onClick={() => extend(c)}
                            className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[12px] font-semibold text-brand-800 ring-1 ring-brand-200 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-40"><Timer className="size-3.5" /> +3 days trial</button>
                        )}
                        {active && !c.pending_subscription && (c.renewal_date || renewals) && <button onClick={() => setRenew(c)} className="inline-flex items-center gap-1 rounded-lg bg-brand-800 px-2 py-1 text-[12px] font-semibold text-white hover:bg-brand-700"><RefreshCw className="size-3.5" /> Renew</button>}
                        {active && !c.renewal_date && !c.pending_subscription && !renewals && <button onClick={() => setRenew(c)} className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[12px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50">Subscribe</button>}
                        {c.pending_subscription?.pay_link && <a href={waLink(c.mobile, payText(c))} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-amber-500 px-2 py-1 text-[12px] font-semibold text-white hover:bg-amber-600"><CreditCard className="size-3.5" /> Payment link</a>}
                        {active && !renewals && c.status.startsWith('trial') && <button disabled={busy === c.id} onClick={() => relink(c)} className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[12px] font-semibold text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-50"><MessageCircle className="size-3.5" /> Login link</button>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </Card>
      )}
      {renewals && <p className="mt-3 text-xs text-slate-500">You also get a reminder in notifications 30, 15 and 7 days before a client's renewal date.</p>}
      {detail && <ClientDetail id={detail} onClose={() => setDetail(null)} />}
      <Modal open={!!share} onClose={() => setShare(null)} title="Client login link">{share && <ShareLogin c={share.c} path={share.path} />}</Modal>
      {renew && <RenewModal c={renew} onClose={() => setRenew(null)} />}
    </div>
  )
}

function PlanPicker({ plans, planId, periods, onPlan, onPeriods, optional }: { plans: Plan[]; planId: string; periods: number; onPlan: (v: string) => void; onPeriods: (n: number) => void; optional?: boolean }) {
  const plan = plans.find((p) => String(p.id) === planId)
  return (
    <>
      <Field label={optional ? 'Subscription plan (optional)' : 'Subscription plan'} hint={optional && !planId ? 'Leave empty to start on the free trial. You can raise a subscription later from My Clients.' : undefined}>
        <Select value={planId} onChange={(e) => onPlan(e.target.value)} required={!optional}>
          <option value="">{optional ? 'No plan now (free trial only)' : 'Select plan'}</option>
          {plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {plusGst(p.price)}</option>)}
        </Select>
      </Field>
      {(!optional || planId) && <Field label="Subscription duration">
        <Select value={String(periods)} onChange={(e) => onPeriods(Number(e.target.value))}>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{plan ? months(plan.months * n) : `${n} × plan`}{plan ? ` · ${plusGst(plan.price * n)}` : ''}</option>)}
        </Select>
      </Field>}
      {plan && <GstBreakup base={plan.price * periods} rate={plan.gst_rate ?? 18} />}
    </>
  )
}

function RenewModal({ c, onClose }: { c: Client; onClose: () => void }) {
  const qc = useQueryClient()
  const { data: plans = [] } = useQuery({ queryKey: ['partner-plans'], queryFn: () => api<Plan[]>('/partner/plans') })
  const [planId, setPlanId] = useState('')
  const [periods, setPeriods] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [done, setDone] = useState<Client | null>(null)
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try { const r = await post<Client>(`/partner/clients/${c.id}/renew`, { plan_id: planId, periods }); await qc.invalidateQueries({ queryKey: ['partner-clients'] }); if (r?.pending_subscription?.pay_link) setDone(r); else onClose() } catch (err) { setError(err as ApiError) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={`${c.renewal_date ? 'Renew' : 'Subscribe'}: ${c.company_name}`}>
      {done ? <div className="space-y-3"><PayShare c={done} /><Button variant="secondary" className="w-full" onClick={onClose}>Done</Button></div> : <form onSubmit={save} className="space-y-4">
        <ErrorBox error={error} />
        <PlanPicker plans={plans} planId={planId} periods={periods} onPlan={setPlanId} onPeriods={setPeriods} />
        <p className="rounded-xl bg-slate-50 p-3 text-[12.5px] text-slate-600">You get a payment link to send the client. The subscription switches on as soon as they pay online, and your commission is credited at that time.{c.renewal_date ? ' The new period starts after the current one ends.' : ''}</p>
        <Button className="w-full" loading={busy} disabled={!planId}>Raise {c.renewal_date ? 'renewal' : 'subscription'}</Button>
      </form>}
    </Modal>
  )
}

// ---------------- Add client ----------------

export function AddClient() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { data: me } = usePartnerMe()
  const { data: states = [] } = useStates()
  const { data: plans } = useQuery({ queryKey: ['partner-plans'], queryFn: () => api<Plan[]>('/partner/plans') })
  const [f, setF] = useState({ company_name: '', owner_name: '', mobile: '', email: '', gstin: '', state_code: '', address: '', city: '', pincode: '', plan_id: '', periods: 1 })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [done, setDone] = useState<{ client: Client; invite_path: string; emailed: boolean } | null>(null)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })

  if (me && me.partner.status !== 'active') return <div><PageHeader title="Add New Client" /><Card><Empty icon={<UserPlus className="size-6" />} title="Your account is not active yet" text="You can add clients once ClearTally approves your KYC." action={<Link to="/partner/kyc"><Button>Complete KYC</Button></Link>} /></Card></div>

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try {
      const r = await post('/partner/clients', { ...f, gstin: f.gstin || null, state_code: f.state_code || null, plan_id: f.plan_id || null, periods: f.plan_id ? f.periods : null })
      setDone(r); qc.invalidateQueries({ queryKey: ['partner-clients'] }); qc.invalidateQueries({ queryKey: ['partner-dash'] })
    } catch (err) { setError(err as ApiError) } finally { setBusy(false) }
  }

  if (done) return (
    <div className="max-w-2xl">
      <PageHeader title="Client created" back="/partner/clients" />
      <Card className="space-y-4 p-5 md:p-6">
        <div className="flex items-center gap-3"><span className="flex size-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600"><CheckCircle2 className="size-6" /></span>
          <div><p className="text-lg font-bold">{done.client.company_name}</p><p className="text-sm text-slate-500">Customer ID <b>{done.client.customer_code}</b> · free trial till {date(done.client.trial_ends_on)}</p></div></div>
        {done.emailed && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">A welcome email with the login link was sent to {done.client.email}.</p>}
        <ShareLogin c={done.client} path={done.invite_path} />
        {done.client.pending_subscription && <PayShare c={done.client} />}
        <div className="flex gap-2"><Button onClick={() => { setDone(null); setF({ company_name: '', owner_name: '', mobile: '', email: '', gstin: '', state_code: '', address: '', city: '', pincode: '', plan_id: '', periods: 1 }) }}>Add another client</Button><Button variant="secondary" onClick={() => navigate('/partner/clients')}>My clients</Button></div>
      </Card>
    </div>
  )

  return (
    <div className="max-w-3xl">
      <PageHeader title="Add New Client" subtitle="The client gets a free trial and their own login. You see only their contact and subscription details." />
      {plans && plans.length === 0 && <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">ClearTally has not published any subscription plan yet. You can still add the client on the free trial.</p>}
      <Card className="p-5 md:p-6">
        <form onSubmit={submit} className="space-y-4">
          {error && !Object.keys(error.errors ?? {}).length && <ErrorBox error={error} />}
          <GstinField value={f.gstin} error={error?.field('gstin')} onChange={(v) => setF((p) => ({ ...p, gstin: v }))} onResult={(r) => setF((p) => fillFromGstin(p, r, { name: 'company_name', address: 'address', city: 'city', pincode: 'pincode' }))} />
          <div className="grid gap-4 md:grid-cols-2 [&>*]:min-w-0">
            <Field label="Company name" error={error?.field('company_name')}><Input value={f.company_name} onChange={set('company_name')} required /></Field>
            <Field label="Owner name" error={error?.field('owner_name')}><Input value={f.owner_name} onChange={set('owner_name')} required /></Field>
            <Field label="Mobile number" error={error?.field('mobile')}><Input value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })} inputMode="tel" required /></Field>
            <Field label="Email ID (login)" error={error?.field('email')}><Input type="email" value={f.email} onChange={set('email')} required /></Field>
            <Field label="Address" hint={f.gstin ? 'Filled from the GSTIN when found. You can change it.' : undefined} error={error?.field('address')} className="md:col-span-2"><Input value={f.address} onChange={set('address')} placeholder="Shop / building, street, area" /></Field>
            <Field label="City" error={error?.field('city')}><Input value={f.city} onChange={set('city')} /></Field>
            <Field label="PIN code" error={error?.field('pincode')}><Input value={f.pincode} onChange={(e) => setF({ ...f, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" /></Field>
            {!f.gstin && <Field label="State" error={error?.field('state_code')}><Select value={f.state_code} onChange={set('state_code')} required><option value="">Select state</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</Select></Field>}
            <PlanPicker optional plans={plans ?? []} planId={f.plan_id} periods={f.periods} onPlan={(v) => setF({ ...f, plan_id: v })} onPeriods={(n) => setF({ ...f, periods: n })} />
          </div>
          {error?.field('plan_id') && <p className="text-sm text-red-600">{error.field('plan_id')}</p>}
          <Button size="lg" className="w-full md:w-auto" loading={busy}><UserPlus className="size-4" /> Create client</Button>
        </form>
      </Card>
    </div>
  )
}

// ---------------- Commission ----------------

const useCommissions = () => useQuery({ queryKey: ['partner-comm'], queryFn: () => api<{ wallet: WalletT; rates: { new: [string, number]; renewal: [string, number]; hold_days: number }; entries: Entry[] }>('/partner/commissions') })
const rateText = (r?: [string, number]) => (r ? (r[0] === 'fixed' ? `${inr(r[1])} per sale` : `${r[1]}% of the plan amount`) : '')

export function MyCommission() {
  const { data, error } = useCommissions()
  const byCustomer = useMemo(() => {
    const m = new Map<string, { customer: string; code: string; sales: number; earned: number; count: number }>()
    for (const e of data?.entries ?? []) {
      const k = e.customer_code ?? '—'
      const r = m.get(k) ?? { customer: e.customer ?? 'Adjustment', code: k, sales: 0, earned: 0, count: 0 }
      if (e.type === 'new' || e.type === 'renewal') { r.sales += e.base_amount; r.count++ }
      r.earned += e.amount
      m.set(k, r)
    }
    return [...m.values()].sort((a, b) => b.earned - a.earned)
  }, [data])
  return (
    <div>
      <PageHeader title="My Commission" subtitle="Commission is calculated by itself when a client's payment is received." actions={<ReportButtons base="/partner/reports" kind="commission" />} />
      <ErrorBox error={error} />
      {!data ? <Spinner /> : <>
        <div className="mb-4 grid gap-3 md:grid-cols-3">
          <Card className="p-4"><p className="text-xs text-slate-500">New client</p><p className="font-display text-lg font-bold">{rateText(data.rates.new)}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Renewal</p><p className="font-display text-lg font-bold">{rateText(data.rates.renewal)}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Hold period</p><p className="font-display text-lg font-bold">{data.rates.hold_days} days</p><p className="text-[11px] text-slate-500">then it becomes available to withdraw</p></Card>
        </div>
        <h2 className="mb-2 font-bold">Customer-wise commission</h2>
        <Card className="mb-5 overflow-x-auto">
          <table className="w-full min-w-[560px] text-[13px]">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2.5 text-left">Customer</th><th className="px-2 text-right">Licences</th><th className="px-2 text-right">Sales</th><th className="px-4 text-right">Commission</th></tr></thead>
            <tbody>{byCustomer.length === 0 ? <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-500">No commission yet. It appears here when your client's payment is received.</td></tr> : byCustomer.map((r) => (
              <tr key={r.code} className="border-t border-slate-100"><td className="px-4 py-2">{r.customer}<span className="block text-[11px] text-slate-500">{r.code}</span></td><td className="px-2 text-right num">{r.count}</td><td className="px-2 text-right num">{inr(r.sales)}</td><td className={cx('px-4 text-right font-semibold num', r.earned < 0 && 'text-red-600')}>{inr(r.earned)}</td></tr>
            ))}</tbody>
          </table>
        </Card>
        <h2 className="mb-2 font-bold">Commission ledger</h2>
        <LedgerTable entries={data.entries} />
      </>}
    </div>
  )
}

function LedgerTable({ entries }: { entries: Entry[] }) {
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[980px] text-[13px]">
        <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
          <tr><th className="px-4 py-2.5 text-left">Date</th><th className="text-left">Customer</th><th className="px-2 text-left">Subscription ref</th><th className="px-2 text-left">Type</th><th className="px-2 text-right">Sale</th><th className="px-2 text-right">Commission</th><th className="px-2 text-left">Status</th><th className="px-2 text-left">Withdrawal</th><th className="px-4 text-left">Payment</th></tr>
        </thead>
        <tbody>
          {entries.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500">No entries yet.</td></tr>}
          {entries.map((e) => (
            <tr key={e.id} className="border-t border-slate-100 align-top">
              <td className="px-4 py-2">{date(e.date)}</td>
              <td className="py-2">{e.customer ?? '—'}<span className="block text-[11px] text-slate-500">{e.customer_code}{e.note ? ` · ${e.note}` : ''}</span></td>
              <td className="px-2 py-2 font-mono text-[12px]">{e.reference ?? '—'}</td>
              <td className="px-2 py-2"><StatusBadge s={e.type} />{e.rate && <span className="block text-[11px] text-slate-500">{e.rate}</span>}</td>
              <td className="px-2 py-2 text-right num">{e.base_amount ? inr(e.base_amount) : ''}</td>
              <td className={cx('px-2 py-2 text-right font-semibold num', e.amount < 0 && 'text-red-600')}>{inr(e.amount)}</td>
              <td className="px-2 py-2">{e.withdrawal_ref ? <StatusBadge s={e.payment_status === 'paid' ? 'paid' : 'processing'} /> : <StatusBadge s={e.status} />}{e.status === 'pending' && e.available_on && <span className="block text-[11px] text-slate-500">from {date(e.available_on)}</span>}</td>
              <td className="px-2 py-2">{e.withdrawal_ref ? <>{e.withdrawal_ref}<span className="block text-[11px] text-slate-500">{date(e.withdrawal_date)}</span></> : '—'}</td>
              <td className="px-4 py-2">{e.payment_ref ?? (e.payment_status ? nice(e.payment_status) : '—')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

function WalletTiles({ w }: { w: WalletT }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Stat label="Total commission earned" value={inr(w.total_earned)} icon={<BadgeIndianRupee />} />
      <Stat label="Available to withdraw" value={inr(w.available)} icon={<Wallet />} tone="text-emerald-700" />
      <Stat label="Pending (hold period)" value={inr(w.pending)} icon={<Clock />} sub={w.in_withdrawal ? `${inr(w.in_withdrawal)} in a withdrawal request` : undefined} />
      <Stat label="Withdrawn (paid)" value={inr(w.withdrawn)} icon={<HandCoins />} />
    </div>
  )
}

export function CommissionWallet() {
  const { data, error } = useCommissions()
  return (
    <div>
      <PageHeader title="Commission Wallet" subtitle="Your commission balance and every transaction." actions={<Link to="/partner/withdraw"><Button><HandCoins className="size-4" /> Withdraw</Button></Link>} />
      <ErrorBox error={error} />
      {!data ? <Spinner /> : <><WalletTiles w={data.wallet} /><h2 className="mb-2 mt-5 font-bold">Commission transaction history</h2><LedgerTable entries={data.entries} /></>}
    </div>
  )
}

export function WithdrawCommission() {
  const qc = useQueryClient()
  const { data: me } = usePartnerMe()
  const { data, error } = useQuery({ queryKey: ['partner-wd'], queryFn: () => api<{ wallet: WalletT; withdrawals: any[] }>('/partner/withdrawals') })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<ApiError | null>(null)
  const p = me?.partner
  const go = async () => {
    if (!data || !window.confirm(`Request withdrawal of ${inr(data.wallet.available)} to your bank account? You can request only once this month.`)) return
    setBusy(true); setErr(null)
    try { await post('/partner/withdrawals', {}); await qc.invalidateQueries({ queryKey: ['partner-wd'] }); qc.invalidateQueries({ queryKey: ['partner-comm'] }); qc.invalidateQueries({ queryKey: ['partner-dash'] }) } catch (e) { setErr(e as ApiError) } finally { setBusy(false) }
  }
  return (
    <div>
      <PageHeader title="Withdraw Commission" subtitle="One request per calendar month. Money goes to your verified bank account." actions={<ReportButtons base="/partner/reports" kind="withdrawals" />} />
      <ErrorBox error={error ?? err} />
      {!data ? <Spinner /> : <>
        <Card className="mb-5 overflow-hidden">
          <div className="hero-radiant grid gap-4 p-5 text-white md:grid-cols-[1fr_auto] md:items-center md:p-6">
            <div>
              <p className="text-sm text-white/70">Available for withdrawal</p>
              <p className="font-display text-[34px] font-extrabold num">{inr(data.wallet.available)}</p>
              <p className="text-sm text-white/70">{p?.bank_account_masked ? `To ${p.bank_name} ${p.bank_account_masked} (${p.bank_ifsc})` : 'Add your bank details under KYC & Bank Details.'}</p>
            </div>
            <div className="md:text-right">
              <button onClick={go} disabled={!data.wallet.can_withdraw || busy} className="inline-flex h-12 items-center gap-2 rounded-xl bg-white px-6 font-bold text-brand-800 shadow-lg transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50">
                <HandCoins className="size-5" /> {busy ? 'Sending…' : 'Withdraw now'}
              </button>
              <p className="mt-2 text-[12.5px] text-white/80">Next eligible date: <b>{date(data.wallet.next_eligible_on)}</b></p>
            </div>
          </div>
          {data.wallet.withdraw_block && <p className="border-t border-slate-100 bg-amber-50 px-5 py-2.5 text-sm text-amber-900">{data.wallet.withdraw_block}</p>}
        </Card>
        <WalletTiles w={data.wallet} />
        <h2 className="mb-2 mt-5 font-bold">Withdrawal requests</h2>
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-[13px]">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2.5 text-left">Reference</th><th className="text-left">Requested</th><th className="px-2 text-right">Amount</th><th className="px-2 text-left">Status</th><th className="px-2 text-left">Paid on</th><th className="px-2 text-left">Payment ref (UTR)</th><th className="px-4 text-left">Note</th></tr></thead>
            <tbody>
              {data.withdrawals.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">No withdrawal requests yet.</td></tr>}
              {data.withdrawals.map((w) => (
                <tr key={w.id} className="border-t border-slate-100"><td className="px-4 py-2 font-mono text-[12px]">{w.ref}</td><td>{date(w.requested_at?.slice(0, 10))}</td><td className="px-2 text-right font-semibold num">{inr(w.amount)}</td><td className="px-2"><StatusBadge s={w.status} /></td><td className="px-2">{date(w.paid_at?.slice(0, 10)) || '—'}</td><td className="px-2">{w.payment_ref ?? '—'}</td><td className="px-4 text-slate-600">{w.note ?? ''}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
        <p className="mt-3 text-xs text-slate-500">Status flow: Pending → Approved → Processing → Paid. A rejected amount goes back to your wallet.</p>
      </>}
    </div>
  )
}

// ---------------- Performance, leaderboard, Thailand ----------------

export function SalesPerformance() {
  const { data, error } = useQuery({ queryKey: ['partner-perf'], queryFn: () => api('/partner/performance') })
  const g = (v: number | null) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v}%`)
  return (
    <div>
      <PageHeader title="Sales Performance" subtitle={data ? `${data.fy} and the last 12 months` : ''} actions={<ReportButtons base="/partner/reports" kind="performance" />} />
      <ErrorBox error={error} />
      {!data ? <Spinner /> : <>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Stat label="Total licences sold" value={String(data.total_licences)} icon={<BadgeIndianRupee />} />
          <Stat label="This month" value={inr(data.month_sales)} sub={`${data.month_licences} licences`} icon={<CalendarClock />} />
          <Stat label={`Annual (${data.fy})`} value={inr(data.annual_sales)} sub={`${data.annual_licences} licences`} icon={<TrendingUp />} />
          <Stat label="Active customers" value={String(data.active_customers)} icon={<Users />} />
          <Stat label="Renewal performance" value={data.renewal_rate === null ? '—' : `${data.renewal_rate}%`} sub={`${data.renewals} renewed · ${data.renewals_due_30} due in 30 days`} icon={<RefreshCw />} />
          <Stat label="Sales growth" value={g(data.growth_month)} sub={`vs last month · year ${g(data.growth_year)}`} icon={<TrendingUp />} tone={data.growth_month > 0 ? 'text-emerald-700' : data.growth_month < 0 ? 'text-red-600' : ''} />
        </div>
        <Card className="mt-4 p-5"><Bars data={data.months} label="Monthly sales" /></Card>
        <Card className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[520px] text-[13px]">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2.5 text-left">Month</th><th className="px-2 text-right">Licences</th><th className="px-2 text-right">New</th><th className="px-2 text-right">Renewals</th><th className="px-4 text-right">Sales</th></tr></thead>
            <tbody>{[...data.months].reverse().map((m: any) => <tr key={m.month} className="border-t border-slate-100"><td className="px-4 py-2">{m.month}</td><td className="px-2 text-right num">{m.licences}</td><td className="px-2 text-right num">{m.new}</td><td className="px-2 text-right num">{m.renewals}</td><td className="px-4 text-right font-semibold num">{inr(m.sales)}</td></tr>)}</tbody>
          </table>
        </Card>
      </>}
    </div>
  )
}

const medal = (r: number) => (r === 1 ? 'bg-amber-400 text-amber-950' : r === 2 ? 'bg-slate-300 text-slate-800' : r === 3 ? 'bg-orange-300 text-orange-950' : 'bg-slate-100 text-slate-700')

export function Leaderboard() {
  const { data, error } = useQuery({ queryKey: ['partner-lb'], queryFn: () => api('/partner/leaderboard') })
  return (
    <div>
      <PageHeader title="Partner Leaderboard" subtitle={data ? `Ranking by eligible software sales, ${data.fy}` : ''} />
      <ErrorBox error={error} />
      {!data ? <Spinner /> : <>
        {data.me && <Card className="mb-4 flex flex-wrap items-center gap-4 p-5"><span className={cx('flex size-12 items-center justify-center rounded-2xl text-lg font-extrabold', medal(data.me.rank))}>#{data.me.rank}</span><div><p className="text-sm text-slate-500">Your rank</p><p className="font-display text-xl font-bold">{inr(data.me.annual_sales)} <span className="text-sm font-medium text-slate-500">this year · {inr(data.me.monthly_sales)} this month</span></p></div></Card>}
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-[13px]">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2.5 text-left">Rank</th><th className="text-left">Partner</th><th className="px-2 text-right">Licences</th><th className="px-2 text-right">This month</th><th className="px-4 text-right">Total eligible sales (year)</th></tr></thead>
            <tbody>
              {data.rows.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No partners yet.</td></tr>}
              {data.rows.map((r: any) => (
                <tr key={r.partner_id} className={cx('border-t border-slate-100', r.is_me && 'bg-brand-50/70')}>
                  <td className="px-4 py-2"><span className={cx('inline-flex size-7 items-center justify-center rounded-full text-[12px] font-bold', medal(r.rank))}>{r.rank}</span></td>
                  <td className="py-2 font-semibold">{r.name}{r.is_me && <Badge tone="brand"> You</Badge>}<span className="block text-[11px] font-normal text-slate-500">{r.city}</span></td>
                  <td className="px-2 text-right num">{r.licences}</td><td className="px-2 text-right num">{inr(r.monthly_sales)}</td><td className="px-4 text-right font-bold num">{inr(r.annual_sales)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </>}
    </div>
  )
}

export function ThailandTrip() {
  const { data, error } = useQuery({ queryKey: ['partner-inc'], queryFn: () => api<any[]>('/partner/incentives') })
  return (
    <div>
      <PageHeader title="Thailand Trip Incentive" subtitle="An international trip for top-performing partners. This is separate from your commission." />
      <ErrorBox error={error} />
      {!data ? <Spinner /> : data.length === 0 ? <Card><Empty icon={<Plane className="size-6" />} title="The Thailand trip programme will be announced soon" text="Keep selling: your yearly sales will count when the targets are announced." action={<Link to="/partner/leaderboard"><Button variant="secondary"><Trophy className="size-4" /> See leaderboard</Button></Link>} /></Card> : (
        <div className="space-y-4">
          {data.map((x) => (
            <Card key={x.id} className="overflow-hidden">
              <div className="hero-radiant flex flex-wrap items-center justify-between gap-3 p-5 text-white">
                <div className="flex items-center gap-3"><span className="flex size-12 items-center justify-center rounded-2xl bg-white/15"><Plane className="size-6" /></span><div><p className="text-xl font-extrabold">{x.title}</p><p className="text-sm text-white/70">{date(x.starts_on)} to {date(x.ends_on)} · {x.status === 'open' ? 'Running' : 'Closed'}</p></div></div>
                {x.mine.winner ? <span className="flex items-center gap-2 rounded-xl bg-amber-400 px-3 py-2 font-bold text-amber-950"><Crown className="size-5" /> You are a winner!</span> : x.mine.eligible ? <span className="rounded-xl bg-emerald-400/90 px-3 py-2 font-bold text-emerald-950">You are eligible</span> : null}
              </div>
              <div className="grid gap-5 p-5 md:grid-cols-2">
                <div>
                  <p className="text-sm text-slate-500">Your progress</p>
                  <p className="font-display text-2xl font-bold">{inr(x.mine.sales)} <span className="text-base font-medium text-slate-500">of {inr(x.target_amount)}</span></p>
                  <div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-gradient-to-r from-brand-800 to-emerald-500" style={{ width: `${x.mine.progress}%` }} /></div>
                  <p className="mt-2 text-sm text-slate-600">Paying customers: <b>{x.mine.customers}</b>{x.min_customers ? ` (minimum ${x.min_customers})` : ''}</p>
                  <p className="text-sm text-slate-600">{x.eligible_count} partner{x.eligible_count === 1 ? ' is' : 's are'} eligible so far{x.max_winners ? ` · up to ${x.max_winners} winners` : ''}</p>
                </div>
                <div>
                  {x.rules && <><p className="mb-1 text-sm font-semibold">Rules</p><p className="whitespace-pre-wrap text-sm text-slate-600">{x.rules}</p></>}
                  {x.winners.length > 0 && <><p className="mb-1 mt-3 text-sm font-semibold">Winners</p><ul className="text-sm">{x.winners.map((w: any, i: number) => <li key={i} className="flex items-center gap-2"><Crown className="size-4 text-amber-500" /> {w.name}{w.city ? `, ${w.city}` : ''}</li>)}</ul></>}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------- Notifications + support ----------------

export function Notifications() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['partner-notes'], queryFn: () => api<any[]>('/partner/notifications') })
  const read = async () => { await post('/partner/notifications/read', {}); qc.invalidateQueries({ queryKey: ['partner-notes'] }); qc.invalidateQueries({ queryKey: ['partner-me'] }) }
  return (
    <div className="max-w-3xl">
      <PageHeader title="Notifications" actions={<Button variant="secondary" onClick={read}>Mark all as read</Button>} />
      {!data ? <Spinner /> : data.length === 0 ? <Card><Empty title="No notifications yet" /></Card> : (
        <Card className="divide-y divide-slate-100">
          {data.map((n) => <div key={n.id} className={cx('px-5 py-3', !n.read_at && 'bg-brand-50/50')}><div className="flex justify-between gap-3"><p className={cx('text-sm', !n.read_at && 'font-semibold')}>{n.title}</p><span className="shrink-0 text-[11px] text-slate-500">{when(n.created_at)}</span></div>{n.body && <p className="mt-0.5 whitespace-pre-wrap text-[13px] text-slate-600">{n.body}</p>}</div>)}
        </Card>
      )}
    </div>
  )
}

export function Support() {
  const qc = useQueryClient()
  const { data: me } = usePartnerMe()
  const { data } = useQuery({ queryKey: ['partner-tickets'], queryFn: () => api<any[]>('/partner/tickets') })
  const [f, setF] = useState({ subject: '', message: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const s = me?.support ?? {}
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try { await post('/partner/tickets', f); setF({ subject: '', message: '' }); qc.invalidateQueries({ queryKey: ['partner-tickets'] }) } catch (err) { setError(err as ApiError) } finally { setBusy(false) }
  }
  return (
    <div>
      <PageHeader title="Support & Helpdesk" subtitle="Ask anything. Our team replies here and on your email." />
      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Card className="p-5">
          <form onSubmit={submit} className="space-y-4">
            <ErrorBox error={error} />
            <Field label="Subject"><Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required maxLength={150} /></Field>
            <Field label="Your message"><textarea value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} required rows={5} maxLength={3000} className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100" /></Field>
            <Button loading={busy}>Send to support</Button>
          </form>
          {(s.phone || s.email) && <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
            {s.phone && <a href={waLink(s.phone, `Hello ClearTally, I am partner ${me?.partner?.code}.`)} target="_blank" rel="noreferrer"><Button variant="whatsapp" type="button"><MessageCircle className="size-4" /> WhatsApp support</Button></a>}
            {s.email && <a href={`mailto:${s.email}`}><Button variant="secondary" type="button">Email {s.email}</Button></a>}
          </div>}
        </Card>
        <div className="space-y-3">
          {!data ? <Spinner /> : data.length === 0 ? <Card><Empty title="No tickets yet" /></Card> : data.map((t) => (
            <Card key={t.id} className="p-4">
              <div className="flex items-start justify-between gap-2"><p className="font-semibold">#{t.id} {t.subject}</p><StatusBadge s={t.status} /></div>
              <p className="mt-1 whitespace-pre-wrap text-[13px] text-slate-600">{t.message}</p>
              <p className="mt-1 text-[11px] text-slate-500">{when(t.created_at)}</p>
              {t.reply && <div className="mt-3 rounded-xl bg-brand-50 p-3 text-[13px]"><p className="mb-0.5 text-[11px] font-semibold text-brand-800">ClearTally reply · {when(t.replied_at)}</p><p className="whitespace-pre-wrap">{t.reply}</p></div>}
            </Card>
          ))}
        </div>
      </div>
    </div>
  )
}


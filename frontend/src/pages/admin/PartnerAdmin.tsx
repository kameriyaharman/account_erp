import { Fragment, useMemo, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { BadgeCheck, BadgeIndianRupee, Crown, FileText, HandCoins, LogIn, Plane, Plus, ShieldCheck, Ticket, Users, XCircle } from 'lucide-react'
import { ApiError, api, post, put } from '../../lib/api'
import { date } from '../../lib/format'
import { useAuth } from '../../lib/auth'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, SearchInput, Select, Spinner, Stat, cx } from '../../components/ui'
import { GstBreakup, ReportButtons, StatusBadge, actionLabel, inr, nice, openFile, plusGst, rupees, useFileUrl, waLink, when, withGst } from '../partner/common'

const useInvalidate = () => {
  const qc = useQueryClient()
  return (...keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }))
}

/** Runs an admin action with busy + error state. */
function useAct() {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key); setError(null)
    try { await fn(); return true } catch (e) { setError(e as ApiError); return false } finally { setBusy('') }
  }
  return { busy, error, run, setError }
}

const small = 'rounded-lg px-2.5 py-1 text-[12px] font-semibold ring-1 disabled:opacity-50'

// ---------------- Partners list ----------------

export function AdminPartners() {
  const { data, error } = useQuery({ queryKey: ['adm-partners'], queryFn: () => api('/admin/partners') })
  const [q, setQ] = useState('')
  const [show, setShow] = useState('all')
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (data?.partners ?? []).filter((p: any) => (show === 'all' || p.status === show || (show === 'kyc' && p.kyc_status === 'submitted') || (show === 'bank' && p.bank_status === 'submitted'))
      && (!s || [p.name, p.code, p.mobile, p.email, p.city, p.firm_name].join(' ').toLowerCase().includes(s)))
  }, [data, q, show])
  const c = data?.counts
  return (
    <div>
      <PageHeader title="Partners" subtitle="Everyone in the ClearTally Partner Program. Open a partner to check KYC, bank, clients and commission." actions={<ReportButtons base="/admin/partner-reports" kind="kyc" />} />
      <ErrorBox error={error} />
      {!data ? <Spinner /> : <>
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Stat label="Partners" value={String(c.total)} sub={`${c.active} active`} icon={<Users />} />
          <Stat label="KYC to check" value={String(c.kyc_waiting)} icon={<ShieldCheck />} tone={c.kyc_waiting ? 'text-amber-700' : ''} />
          <Stat label="Bank to verify" value={String(c.bank_waiting)} icon={<BadgeCheck />} tone={c.bank_waiting ? 'text-amber-700' : ''} />
          <Stat label="Withdrawals open" value={String(c.withdrawals_open)} icon={<HandCoins />} to="/admin/withdrawals" />
          <Stat label="Payments awaited" value={String(c.subscriptions_pending)} icon={<BadgeIndianRupee />} to="/admin/customers" sub="subscriptions" />
          <Stat label="Open tickets" value={String(c.tickets_open)} icon={<Ticket />} to="/admin/tickets" />
        </div>
        <div className="mb-3 flex flex-wrap gap-2">
          <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, partner ID, mobile, email or city" className="min-w-0 flex-1" />
          <div className="w-full sm:w-48"><Select value={show} onChange={(e) => setShow(e.target.value)}><option value="all">All partners</option><option value="kyc">KYC to check</option><option value="bank">Bank to verify</option><option value="pending">Pending</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="inactive">Inactive</option></Select></div>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-[13px]">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2.5 text-left">Partner</th><th className="text-left">Contact</th><th className="px-2 text-left">KYC</th><th className="px-2 text-left">Bank</th><th className="px-2 text-right">Clients</th><th className="px-2 text-right">Sales (FY)</th><th className="px-2 text-right">Commission</th><th className="px-4 text-left">Status</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">{data.partners.length ? 'No partner matches.' : 'No partner has signed up yet. Share the sign-up page: ' + window.location.origin + '/partner/signup'}</td></tr>}
              {rows.map((p: any) => (
                <tr key={p.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                  <td className="px-4 py-2.5"><Link to={`/admin/partners/${p.id}`} className="font-semibold text-brand-800 hover:underline">{p.name}</Link><span className="block text-[11px] text-slate-500">{p.code}{p.firm_name ? ` · ${p.firm_name}` : ''}</span></td>
                  <td>{p.mobile}<span className="block text-[11px] text-slate-500">{p.email} · {p.city}</span></td>
                  <td className="px-2"><StatusBadge s={p.kyc_status} /></td><td className="px-2"><StatusBadge s={p.bank_status} /></td>
                  <td className="px-2 text-right num">{p.clients}</td><td className="px-2 text-right num">{inr(p.fy_sales)}</td><td className="px-2 text-right num">{inr(p.earned)}</td>
                  <td className="px-4"><StatusBadge s={p.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <p className="mt-3 text-xs text-slate-500">Partner sign-up page: <a className="font-medium text-brand-700" href="/partner/signup" target="_blank">{window.location.origin}/partner/signup</a></p>
      </>}
    </div>
  )
}

function DocThumb({ pid, kind, label, has }: { pid: number; kind: string; label: string; has: boolean }) {
  const url = useFileUrl(has && kind === 'photo' ? `/admin/partners/${pid}/files/${kind}` : null)
  return (
    <button disabled={!has} onClick={() => openFile(`/admin/partners/${pid}/files/${kind}`)} className="flex flex-col items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-3 text-[12px] font-medium text-slate-700 hover:border-brand-300 disabled:opacity-40">
      {url ? <img src={url} className="size-16 rounded-lg object-cover" alt="" /> : <FileText className="size-8 text-slate-400" />}
      {label}{!has && <span className="text-[10px] text-slate-400">not uploaded</span>}
    </button>
  )
}

export function AdminPartner() {
  const { id } = useParams()
  const inv = useInvalidate()
  const { viewAs } = useAuth()
  const { data, error } = useQuery({ queryKey: ['adm-partner', id], queryFn: () => api(`/admin/partners/${id}`) })
  const a = useAct()
  const [note, setNote] = useState('')
  const [rate, setRate] = useState<Record<string, string> | null>(null)
  if (error) return <ErrorBox error={error} />
  if (!data) return <Spinner />
  const p = data.partner
  const refresh = () => inv('adm-partner', 'adm-partners')
  const kyc = (decision: string) => a.run('kyc' + decision, () => post(`/admin/partners/${p.id}/kyc`, { decision, note: note || null })).then((ok) => ok && (setNote(''), refresh()))
  const bank = (decision: string) => a.run('bank' + decision, () => post(`/admin/partners/${p.id}/bank`, { decision, note: note || null })).then((ok) => ok && (setNote(''), refresh()))
  const status = (s: string) => {
    const reason = s === 'active' ? '' : window.prompt(`Reason to make this partner ${s}?`) ?? null
    if (reason === null) return
    a.run('st' + s, () => put(`/admin/partners/${p.id}`, { status: s, reason: reason || null })).then((ok) => ok && refresh())
  }
  const r = rate ?? { commission_type: p.commission_type ?? '', commission_value: p.commission_value ?? '', renewal_type: p.renewal_type ?? '', renewal_value: p.renewal_value ?? '' }
  const saveRate = (e: FormEvent) => {
    e.preventDefault()
    a.run('rate', () => put(`/admin/partners/${p.id}`, { commission_type: r.commission_type || null, commission_value: r.commission_value === '' ? null : r.commission_value, renewal_type: r.renewal_type || null, renewal_value: r.renewal_value === '' ? null : r.renewal_value, reason: 'Partner-wise commission' })).then((ok) => ok && (setRate(null), refresh()))
  }
  const rt = (x: [string, number]) => (x[0] === 'fixed' ? inr(x[1]) : `${x[1]}%`)
  return (
    <div>
      <PageHeader title={p.name} subtitle={`${p.code}${p.firm_name ? ` · ${p.firm_name}` : ''} · joined ${date(p.created_at.slice(0, 10))}`} back="/admin/partners"
        actions={<>
          <a href={waLink(p.mobile, `Hello ${p.name}, this is ClearTally.`)} target="_blank" rel="noreferrer"><Button variant="whatsapp">WhatsApp</Button></a>
          <Button variant="secondary" onClick={() => viewAs(p.user_id)}><LogIn className="size-4" /> Open portal</Button>
          {p.status !== 'active' && p.kyc_status === 'approved' && <Button onClick={() => status('active')} loading={a.busy === 'stactive'}>Activate</Button>}
          {p.status === 'active' && <Button variant="secondary" onClick={() => status('inactive')}>Deactivate</Button>}
          {p.status !== 'suspended' && <Button variant="danger" onClick={() => status('suspended')}>Suspend</Button>}
        </>} />
      <ErrorBox error={a.error} />
      <div className="mb-4 flex flex-wrap gap-2"><StatusBadge s={p.status} /><Badge tone={p.kyc_status === 'approved' ? 'green' : 'amber'}>KYC: {nice(p.kyc_status)}</Badge><Badge tone={p.bank_status === 'verified' ? 'green' : 'amber'}>Bank: {nice(p.bank_status)}</Badge>{p.email_verified_at && <Badge tone="green">Email verified</Badge>}{data.leaderboard && <Badge tone="brand">Rank #{data.leaderboard.rank}</Badge>}</div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 font-bold">KYC</h2>
          <dl className="mb-3 grid grid-cols-2 gap-2 text-sm">
            <div><dt className="text-xs text-slate-500">Mobile</dt><dd>{p.mobile}</dd></div><div><dt className="text-xs text-slate-500">Email</dt><dd className="break-all">{p.email}</dd></div>
            <div><dt className="text-xs text-slate-500">PAN</dt><dd className="font-mono">{p.pan_full}</dd></div><div><dt className="text-xs text-slate-500">Aadhaar</dt><dd>{p.aadhaar_last4 ? `XXXX XXXX ${p.aadhaar_last4}` : '—'}</dd></div>
            <div className="col-span-2"><dt className="text-xs text-slate-500">Address</dt><dd>{p.address}, {p.city}, {p.state_name} {p.pincode}</dd></div>
          </dl>
          <div className="mb-3 grid grid-cols-3 gap-2"><DocThumb pid={p.id} kind="photo" label="Photo" has={p.has_photo} /><DocThumb pid={p.id} kind="pan" label="PAN card" has={p.has_pan_doc} /><DocThumb pid={p.id} kind="aadhaar" label="Aadhaar" has={p.has_aadhaar_doc} /></div>
          <p className="mb-2 text-[12px] text-slate-500">Check: photo is clear, name and PAN on the card match, Aadhaar last 4 digits match ({p.aadhaar_last4 ?? '—'}).</p>
          {p.kyc_note && <p className="mb-2 text-[12.5px] text-red-600">Last note: {p.kyc_note}</p>}
          {p.kyc_status !== 'not_started' && <div className="flex flex-wrap gap-2">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (needed to reject)" className="min-w-0 flex-1" />
            {p.kyc_status !== 'approved' && <Button onClick={() => kyc('approved')} loading={a.busy === 'kycapproved'}><BadgeCheck className="size-4" /> Approve KYC</Button>}
            <Button variant="danger" onClick={() => kyc('rejected')} loading={a.busy === 'kycrejected'} disabled={!note}><XCircle className="size-4" /> Reject</Button>
          </div>}
        </Card>
        <Card className="p-5">
          <h2 className="mb-3 font-bold">Bank account</h2>
          {p.bank_account_full ? <dl className="mb-3 grid grid-cols-2 gap-2 text-sm">
            <div><dt className="text-xs text-slate-500">Holder</dt><dd>{p.bank_holder}</dd></div><div><dt className="text-xs text-slate-500">Account</dt><dd className="font-mono">{p.bank_account_full}</dd></div>
            <div><dt className="text-xs text-slate-500">IFSC</dt><dd className="font-mono">{p.bank_ifsc}</dd></div><div><dt className="text-xs text-slate-500">Bank</dt><dd>{p.bank_name}{p.bank_branch ? `, ${p.bank_branch}` : ''}</dd></div>
          </dl> : <p className="mb-3 text-sm text-slate-500">Not given yet.</p>}
          <div className="mb-3 w-32"><DocThumb pid={p.id} kind="bank" label="Cheque / passbook" has={p.has_bank_doc} /></div>
          <p className="mb-2 text-[12px] text-slate-500">Check: holder name matches the PAN name; account number and IFSC match the cheque. Optional: send ₹1 and confirm with the partner.</p>
          {p.bank_account_full && <div className="flex flex-wrap gap-2">
            {p.bank_status !== 'verified' && <Button onClick={() => bank('verified')} loading={a.busy === 'bankverified'}><BadgeCheck className="size-4" /> Mark verified</Button>}
            <Button variant="danger" onClick={() => bank('rejected')} disabled={!note} loading={a.busy === 'bankrejected'}>Reject (note above)</Button>
          </div>}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.3fr]">
        <Card className="p-5">
          <h2 className="mb-1 font-bold">Partner-wise commission</h2>
          <p className="mb-3 text-[12.5px] text-slate-500">Now: new {rt(data.rates.new)}, renewal {rt(data.rates.renewal)}. Leave blank to use the default.</p>
          <form onSubmit={saveRate} className="grid grid-cols-2 gap-3">
            <Field label="New sale"><Select value={r.commission_type} onChange={(e) => setRate({ ...r, commission_type: e.target.value })}><option value="">Default</option><option value="percent">% of plan</option><option value="fixed">Fixed ₹</option></Select></Field>
            <Field label="Value"><Input type="number" step="0.01" value={r.commission_value} onChange={(e) => setRate({ ...r, commission_value: e.target.value })} disabled={!r.commission_type} /></Field>
            <Field label="Renewal"><Select value={r.renewal_type} onChange={(e) => setRate({ ...r, renewal_type: e.target.value })}><option value="">Default</option><option value="percent">% of plan</option><option value="fixed">Fixed ₹</option></Select></Field>
            <Field label="Value"><Input type="number" step="0.01" value={r.renewal_value} onChange={(e) => setRate({ ...r, renewal_value: e.target.value })} disabled={!r.renewal_type} /></Field>
            <div className="col-span-2"><Button loading={a.busy === 'rate'} disabled={!rate}>Save rates</Button></div>
          </form>
        </Card>
        <Card className="p-5">
          <h2 className="mb-3 font-bold">Wallet</h2>
          <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-3">
            {[['Earned', data.wallet.total_earned], ['Available', data.wallet.available], ['Pending (hold)', data.wallet.pending], ['In withdrawal', data.wallet.in_withdrawal], ['Paid', data.wallet.paid]].map(([k, v]) => <div key={k as string} className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">{k}</p><p className="font-bold num">{inr(v as number)}</p></div>)}
          </div>
          <AdjustForm partnerId={p.id} onDone={refresh} />
        </Card>
      </div>

      <h2 className="mb-2 mt-5 font-bold">Clients ({data.clients.length})</h2>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-[13px]">
          <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">Client</th><th className="text-left">Contact</th><th className="px-2 text-left">Plan</th><th className="px-2 text-left">Renewal / trial</th><th className="px-4 text-left">Status</th></tr></thead>
          <tbody>{data.clients.length === 0 ? <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">No clients yet.</td></tr> : data.clients.map((c: any) => (
            <tr key={c.id} className="border-t border-slate-100"><td className="px-4 py-2 font-medium">{c.company_name}<span className="block text-[11px] text-slate-500">{c.customer_code}</span></td><td>{c.owner_name}<span className="block text-[11px] text-slate-500">{c.mobile} · {c.email}</span></td><td className="px-2">{c.plan}</td><td className="px-2">{date(c.renewal_date) || (c.trial_ends_on ? `Trial ${date(c.trial_ends_on)}` : '—')}</td><td className="px-4"><StatusBadge s={c.status} /></td></tr>
          ))}</tbody>
        </table>
      </Card>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <Card className="p-5"><h2 className="mb-2 font-bold">Agreements accepted</h2>
          <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-[12.5px]">{data.acceptances.map((x: any) => <li key={x.id} className="py-1.5">{nice(x.doc_key)} v{x.version} · {when(x.accepted_at)}<span className="block text-[11px] text-slate-500">IP {x.ip}</span></li>)}</ul>
        </Card>
        <Card className="p-5"><h2 className="mb-2 font-bold">Activity and logins</h2>
          <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-[12.5px]">{data.activity.map((x: any) => <li key={x.id} className="py-1.5"><b className={cx(x.action === 'login_failed' && 'text-red-600')}>{actionLabel(x.action)}</b>{x.details ? ` · ${x.details}` : ''}<span className="block text-[11px] text-slate-500">{when(x.created_at)} · {x.ip}</span></li>)}</ul>
        </Card>
      </div>
    </div>
  )
}

function AdjustForm({ partnerId, onDone }: { partnerId: number; onDone: () => void }) {
  const [f, setF] = useState({ amount: '', note: '' })
  const a = useAct()
  const save = (e: FormEvent) => {
    e.preventDefault()
    if (!window.confirm(`Add ${f.amount} to this partner's commission? This is recorded with your name.`)) return
    a.run('adj', () => post('/admin/commissions/adjust', { partner_id: partnerId, amount: Number(f.amount), note: f.note })).then((ok) => ok && (setF({ amount: '', note: '' }), onDone()))
  }
  return (
    <form onSubmit={save} className="mt-4 border-t border-slate-100 pt-4">
      <p className="mb-2 text-sm font-semibold">Adjust commission</p>
      <ErrorBox error={a.error} />
      <div className="flex flex-wrap gap-2">
        <Input type="number" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="₹ (minus to deduct)" className="w-40" required />
        <Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Reason (saved in audit trail)" className="min-w-0 flex-1" required />
        <Button variant="secondary" loading={a.busy === 'adj'}>Add entry</Button>
      </div>
    </form>
  )
}

// ---------------- Commission settings + plans ----------------

export function AdminCommission() {
  const inv = useInvalidate()
  const { data, error } = useQuery({ queryKey: ['adm-settings'], queryFn: () => api('/admin/partner-settings') })
  const { data: ledger } = useQuery({ queryKey: ['adm-ledger'], queryFn: () => api<any[]>('/admin/commissions') })
  const [s, setS] = useState<Record<string, string> | null>(null)
  const [plan, setPlan] = useState<any>(null)
  const a = useAct()
  if (!data) return error ? <ErrorBox error={error} /> : <Spinner />
  const v = s ?? data.settings
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setS({ ...v, [k]: e.target.value })
  const save = (e: FormEvent) => { e.preventDefault(); a.run('s', () => put('/admin/partner-settings', v)).then((ok) => ok && (setS(null), inv('adm-settings'))) }
  const savePlan = (e: FormEvent) => {
    e.preventDefault()
    a.run('p', () => { const body = { ...plan, users_limit: plan.users_limit || null, companies_limit: plan.companies_limit || null }; return plan.id ? put(`/admin/plans/${plan.id}`, body) : post('/admin/plans', body) }).then((ok) => ok && (setPlan(null), inv('adm-settings')))
  }
  return (
    <div>
      <PageHeader title="Plans & commission" subtitle="Subscription plans partners can sell, and how commission is calculated." actions={<ReportButtons base="/admin/partner-reports" kind="partner-commission" />} />
      <ErrorBox error={a.error} />
      <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-bold">Subscription plans</h2><Button variant="secondary" onClick={() => setPlan({ name: '', price: '', months: 12, is_active: true, sort: 0, users_limit: '', companies_limit: '', einvoice: true, eway: true, accounting: 'all', gst_rate: 18, features: '' })}><Plus className="size-4" /> Add plan</Button></div>
          {data.plans.length === 0 ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">No plan yet. Add at least one plan (e.g. "ClearTally Yearly", price for 12 months before GST) so partners can add clients.</p> : (
            <table className="w-full text-[13px]"><thead className="text-[11px] uppercase tracking-wider text-slate-500"><tr><th className="py-1 text-left">Plan</th><th className="text-right">Price</th><th className="text-right">Status</th></tr></thead>
              <tbody>{data.plans.map((p: any) => <tr key={p.id} className="border-t border-slate-100"><td className="py-2 pr-2 font-medium">{p.name}<span className="block text-[11px] font-normal text-slate-500">{p.months} months · GST {Number(p.gst_rate ?? 18)}%</span></td><td className="whitespace-nowrap text-right num font-semibold">{plusGst(p.price)}<span className="block text-[11px] font-normal text-slate-500">Total {inr(p.total ?? p.price)}</span></td><td className="whitespace-nowrap pl-2 text-right">{p.is_active ? <Badge tone="green">On sale</Badge> : <Badge>Hidden</Badge>}<button className="block w-full pt-1 text-right text-[12px] font-semibold text-brand-700 hover:underline" onClick={() => setPlan(p)}>Edit</button></td></tr>)}</tbody></table>
          )}
        </Card>
        <Card className="p-5">
          <h2 className="mb-3 font-bold">Commission rules (default for all partners)</h2>
          <form onSubmit={save} className="grid grid-cols-2 gap-3">
            <Field label="New client"><Select value={v.commission_type} onChange={set('commission_type')}><option value="percent">% of plan amount</option><option value="fixed">Fixed ₹ per sale</option></Select></Field>
            <Field label={v.commission_type === 'fixed' ? '₹ per sale' : 'Percent'}><Input type="number" step="0.01" value={v.commission_value} onChange={set('commission_value')} required /></Field>
            <Field label="Renewal"><Select value={v.renewal_type} onChange={set('renewal_type')}><option value="percent">% of plan amount</option><option value="fixed">Fixed ₹ per renewal</option></Select></Field>
            <Field label={v.renewal_type === 'fixed' ? '₹ per renewal' : 'Percent'}><Input type="number" step="0.01" value={v.renewal_value} onChange={set('renewal_value')} required /></Field>
            <Field label="Hold period (days)" hint="Then commission is available to withdraw"><Input type="number" value={v.hold_days} onChange={set('hold_days')} required /></Field>
            <Field label="Minimum withdrawal ₹"><Input type="number" value={v.min_withdrawal} onChange={set('min_withdrawal')} required /></Field>
            <Field label="Eligibility: minimum plan ₹" hint="Smaller sales earn no commission"><Input type="number" value={v.min_plan_amount} onChange={set('min_plan_amount')} required /></Field>
            <Field label="Free trial days (partner clients)"><Input type="number" value={v.trial_days} onChange={set('trial_days')} required /></Field>
            <Field label="3-day trial extension" className="col-span-2"><Select value={v.trial_ext_rule} onChange={set('trial_ext_rule')}><option value="after_expiry">Only after the free trial ends</option><option value="anytime">Any time during or after the trial</option></Select></Field>
            <Field label="Support email (shown to partners)"><Input type="email" value={v.support_email ?? ''} onChange={set('support_email')} /></Field>
            <Field label="Support WhatsApp number"><Input value={v.support_phone ?? ''} onChange={set('support_phone')} /></Field>
            <div className="col-span-2"><Button loading={a.busy === 's'} disabled={!s}>Save rules</Button></div>
          </form>
        </Card>
      </div>
      <h2 className="mb-2 mt-5 font-bold">Commission ledger (all partners)</h2>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-[13px]">
          <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">Date</th><th className="text-left">Partner</th><th className="text-left">Customer</th><th className="px-2 text-left">Type</th><th className="px-2 text-right">Sale</th><th className="px-2 text-right">Commission</th><th className="px-4 text-left">Status / note</th></tr></thead>
          <tbody>{!ledger ? <tr><td colSpan={7}><Spinner /></td></tr> : ledger.length === 0 ? <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-500">No commission yet.</td></tr> : ledger.map((e) => (
            <tr key={e.id} className="border-t border-slate-100"><td className="px-4 py-2">{date(e.created_at.slice(0, 10))}</td><td>{e.partner?.name}<span className="block text-[11px] text-slate-500">{e.partner?.code}</span></td><td>{e.tenant?.name ?? '—'}<span className="block text-[11px] text-slate-500">{e.tenant?.customer_code}</span></td><td className="px-2"><StatusBadge s={e.type} />{e.rate_label && <span className="block text-[11px] text-slate-500">{e.rate_label}</span>}</td><td className="px-2 text-right num">{e.base_amount ? inr(e.base_amount) : ''}</td><td className={cx('px-2 text-right font-semibold num', e.amount < 0 && 'text-red-600')}>{inr(e.amount)}</td><td className="px-4"><StatusBadge s={e.withdrawal_id ? 'processing' : e.status} />{e.note && <span className="block text-[11px] text-slate-500">{e.note}</span>}</td></tr>
          ))}</tbody>
        </table>
      </Card>
      <Modal open={!!plan} onClose={() => setPlan(null)} title={plan?.id ? 'Edit plan' : 'Add plan'}>
        {plan && <form onSubmit={savePlan} className="space-y-4">
          <Field label="Plan name"><Input value={plan.name} onChange={(e) => setPlan({ ...plan, name: e.target.value })} required placeholder="ClearTally Yearly" /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Price ₹ (before GST)"><Input type="number" step="0.01" value={plan.price} onChange={(e) => setPlan({ ...plan, price: e.target.value })} required /></Field><Field label="Months"><Input type="number" value={plan.months} onChange={(e) => setPlan({ ...plan, months: e.target.value })} required /></Field></div>
          <Field label="GST %" hint={plan.price ? `Shown as ${plusGst(plan.price)}. Customer pays ${rupees(withGst(Number(plan.price), Number(plan.gst_rate ?? 18)).total)}.` : 'Price is shown as "₹2,499/- + GST".'}><Input type="number" step="0.01" value={plan.gst_rate ?? 18} onChange={(e) => setPlan({ ...plan, gst_rate: e.target.value })} required /></Field>
          <Field label="Features (one per line)" hint="Shown on the price cards on the home page."><textarea className="min-h-28 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100" value={plan.features ?? ''} onChange={(e) => setPlan({ ...plan, features: e.target.value })} placeholder={'12 months validity\n1 user\nMaximum 2 companies'} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Users (empty = any)"><Input type="number" value={plan.users_limit ?? ''} onChange={(e) => setPlan({ ...plan, users_limit: e.target.value })} /></Field><Field label="Companies (empty = any)"><Input type="number" value={plan.companies_limit ?? ''} onChange={(e) => setPlan({ ...plan, companies_limit: e.target.value })} /></Field></div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-800" checked={plan.einvoice !== false} onChange={(e) => setPlan({ ...plan, einvoice: e.target.checked })} /> E-invoice</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-800" checked={plan.eway !== false} onChange={(e) => setPlan({ ...plan, eway: e.target.checked })} /> E-way bill</label>
            <label className="flex items-center gap-2">Accounting <Select value={plan.accounting ?? 'all'} onChange={(e) => setPlan({ ...plan, accounting: e.target.value })} className="!h-8 !w-28 text-sm"><option value="basic">Basic</option><option value="all">All</option></Select></label>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand-800" checked={!!plan.is_active} onChange={(e) => setPlan({ ...plan, is_active: e.target.checked })} /> On sale (partners can pick it)</label>
          <Button className="w-full" loading={a.busy === 'p'}>Save plan</Button>
        </form>}
      </Modal>
    </div>
  )
}

// ---------------- Customers + subscriptions ----------------

export function AdminCustomers() {
  const inv = useInvalidate()
  const { data, error } = useQuery({ queryKey: ['adm-customers'], queryFn: () => api('/admin/customers') })
  const [q, setQ] = useState('')
  const [partner, setPartner] = useState('all')
  const [open, setOpen] = useState<number | null>(null)
  const [map, setMap] = useState<any>(null)
  const [sub, setSub] = useState<any>(null)
  const [trial, setTrial] = useState<any>(null)
  const a = useAct()
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (data?.customers ?? []).filter((c: any) => (partner === 'all' || (partner === 'direct' ? !c.partner : partner === 'pending' ? c.pending_subscription : String(c.partner?.id) === partner))
      && (!s || [c.company_name, c.owner_name, c.email, c.mobile, c.customer_code, c.gstin].join(' ').toLowerCase().includes(s)))
  }, [data, q, partner])
  const refresh = () => inv('adm-customers', 'adm-partners')
  const paid = (s: any) => {
    const ref = window.prompt(`Payment received for ${s.ref} (${inr(s.total ?? s.amount)} incl. GST)? Enter payment reference (UPI / UTR / cheque no.):`)
    if (ref === null) return
    a.run('paid' + s.id, () => post(`/admin/subscriptions/${s.id}/paid`, { payment_ref: ref || null })).then((ok) => ok && refresh())
  }
  const cancel = (s: any, status: string) => {
    const note = window.prompt(`${status === 'refunded' ? 'Refund' : 'Cancel'} ${s.ref}? Partner commission on it will be reversed. Reason:`)
    if (note === null) return
    a.run('c' + s.id, () => post(`/admin/subscriptions/${s.id}/cancel`, { status, note })).then((ok) => ok && refresh())
  }
  return (
    <div>
      <PageHeader title="Customers & subscriptions" subtitle="Every ClearTally customer, their partner, trial and subscription. Mark payments here: it switches the licence on and credits the partner." actions={<><ReportButtons base="/admin/partner-reports" kind="acquisition" /></>} />
      <ErrorBox error={error ?? a.error} />
      {!data ? <Spinner /> : <>
        <div className="mb-3 flex flex-wrap gap-2">
          <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search company, owner, mobile, email, customer ID or GSTIN" className="min-w-0 flex-1" />
          <div className="w-full sm:w-56"><Select value={partner} onChange={(e) => setPartner(e.target.value)}><option value="all">All customers</option><option value="pending">Payment awaited</option><option value="direct">Direct (no partner)</option>{data.partners.map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}</Select></div>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-[13px]">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2.5 text-left">Customer</th><th className="text-left">Owner</th><th className="px-2 text-left">Partner</th><th className="px-2 text-left">Plan</th><th className="px-2 text-left">Renewal / trial end</th><th className="px-4 text-left">Status</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No customer matches.</td></tr>}
              {rows.map((c: any) => (
                <Fragment key={c.id}>
                  <tr className="border-t border-slate-100 align-top hover:bg-slate-50/60">
                    <td className="px-4 py-2.5"><button onClick={() => setOpen(open === c.id ? null : c.id)} className="text-left font-semibold text-brand-800 hover:underline">{c.company_name}</button><span className="block text-[11px] text-slate-500">{c.customer_code} · {date(c.registered_on)}</span><div className="mt-1.5 flex flex-wrap gap-1.5">
                      {c.pending_subscription ? <button className={cx(small, 'bg-emerald-600 text-white ring-emerald-600')} onClick={() => paid(c.subscriptions.find((s: any) => s.status === 'pending'))}>Mark paid</button>
                        : <button className={cx(small, 'bg-white text-brand-800 ring-brand-200')} onClick={() => setSub({ tenant: c, plan_id: '', periods: 1, amount: '', paid: true, payment_ref: '' })}>Add subscription</button>}
                      <button className={cx(small, 'bg-white text-slate-700 ring-slate-200')} onClick={() => setMap({ tenant: c, partner_id: c.partner?.id ?? '', reason: '' })}>Partner</button>
                      <button className={cx(small, 'bg-white text-slate-700 ring-slate-200')} onClick={() => setTrial({ tenant: c, trial_ends_at: c.trial_ends_on ?? '', reset_extension: false })}>Trial</button>
                    </div></td>
                    <td className="py-2.5">{c.owner_name}<span className="block text-[11px] text-slate-500">{c.mobile} · {c.email}</span></td>
                    <td className="px-2 py-2.5">{c.partner ? <>{c.partner.name}<span className="block text-[11px] text-slate-500">{c.partner.code}</span></> : <span className="text-slate-500">Direct</span>}</td>
                    <td className="px-2 py-2.5">{c.plan}{c.pending_subscription && <span className="block text-[11px] text-amber-700">{c.pending_subscription.ref}: {inr(c.pending_subscription.total ?? c.pending_subscription.amount)} (incl. GST) awaited</span>}</td>
                    <td className="px-2 py-2.5">{c.renewal_date ? date(c.renewal_date) : c.trial_ends_on ? `Trial ${date(c.trial_ends_on)}` : '—'}{c.trial_extended && <span className="block text-[11px] text-slate-500">trial extended</span>}</td>
                    <td className="px-4 py-2.5"><StatusBadge s={c.status} /></td>
                  </tr>
                  {open === c.id && <tr className="bg-slate-50/60"><td colSpan={6} className="px-4 pb-3">
                    <p className="mb-1 mt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Subscriptions</p>
                    {c.subscriptions.length === 0 ? <p className="text-[12.5px] text-slate-500">None</p> : <table className="w-full rounded-xl bg-white text-[12.5px] ring-1 ring-slate-200"><tbody>{c.subscriptions.map((s: any) => (
                      <tr key={s.id} className="border-t border-slate-100 first:border-0"><td className="px-3 py-1.5 font-mono">{s.ref}</td><td>{s.plan_name} · {nice(s.kind)}</td><td className="text-right num">{inr(s.amount)} + GST<span className="block text-[11px] text-slate-500">{inr(s.total ?? s.amount)}</span></td><td className="px-2">{s.starts_on ? `${date(s.starts_on)} to ${date(s.ends_on)}` : '—'}</td><td>{s.payment_ref ?? ''}</td><td><StatusBadge s={s.status} /></td>
                        <td className="px-3 text-right">{s.status === 'active' && <button className="text-[12px] font-semibold text-red-600 hover:underline" onClick={() => cancel(s, 'refunded')}>Refund</button>}{s.status === 'pending' && <button className="text-[12px] font-semibold text-red-600 hover:underline" onClick={() => cancel(s, 'cancelled')}>Cancel</button>}</td></tr>
                    ))}</tbody></table>}
                  </td></tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
        </Card>
      </>}
      <Modal open={!!map} onClose={() => setMap(null)} title={`Change partner: ${map?.tenant.company_name ?? ''}`}>
        {map && <form onSubmit={(e) => { e.preventDefault(); a.run('map', () => put(`/admin/customers/${map.tenant.id}/partner`, { partner_id: map.partner_id || null, reason: map.reason })).then((ok) => ok && (setMap(null), refresh())) }} className="space-y-4">
          <ErrorBox error={a.error} />
          <Field label="Partner"><Select value={String(map.partner_id)} onChange={(e) => setMap({ ...map, partner_id: e.target.value })}><option value="">Direct (no partner)</option>{data.partners.map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}</Select></Field>
          <Field label="Reason (saved in audit trail)"><Input value={map.reason} onChange={(e) => setMap({ ...map, reason: e.target.value })} required /></Field>
          <p className="text-[12px] text-slate-500">Commission already earned stays with the old partner. Future payments go to the new one.</p>
          <Button className="w-full" loading={a.busy === 'map'}>Save mapping</Button>
        </form>}
      </Modal>
      <Modal open={!!sub} onClose={() => setSub(null)} title={`Subscription: ${sub?.tenant.company_name ?? ''}`}>
        {sub && <form onSubmit={(e) => { e.preventDefault(); a.run('sub', () => post(`/admin/customers/${sub.tenant.id}/subscriptions`, { plan_id: sub.plan_id, periods: sub.periods, amount: sub.amount === '' ? null : sub.amount, paid: sub.paid, payment_ref: sub.payment_ref || null })).then((ok) => ok && (setSub(null), refresh())) }} className="space-y-4">
          <ErrorBox error={a.error} />
          <Field label="Plan"><Select value={sub.plan_id} onChange={(e) => setSub({ ...sub, plan_id: e.target.value })} required><option value="">Select plan</option>{data.plans.map((p: any) => <option key={p.id} value={p.id}>{p.name} · {plusGst(p.price)} / {p.months} months</option>)}</Select></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Periods"><Select value={String(sub.periods)} onChange={(e) => setSub({ ...sub, periods: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field><Field label="Amount ₹ before GST (blank = plan price)"><Input type="number" value={sub.amount} onChange={(e) => setSub({ ...sub, amount: e.target.value })} /></Field></div>
          {(() => { const pl = data.plans.find((p: any) => String(p.id) === String(sub.plan_id)); return pl ? <GstBreakup base={sub.amount !== '' && sub.amount != null ? Number(sub.amount) : pl.price * sub.periods} rate={pl.gst_rate ?? 18} /> : null })()}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand-800" checked={sub.paid} onChange={(e) => setSub({ ...sub, paid: e.target.checked })} /> Payment already received (switch on now)</label>
          {sub.paid && <Field label="Payment reference"><Input value={sub.payment_ref} onChange={(e) => setSub({ ...sub, payment_ref: e.target.value })} /></Field>}
          <Button className="w-full" loading={a.busy === 'sub'}>Save</Button>
        </form>}
      </Modal>
      <Modal open={!!trial} onClose={() => setTrial(null)} title={`Free trial: ${trial?.tenant.company_name ?? ''}`}>
        {trial && <form onSubmit={(e) => { e.preventDefault(); a.run('trial', () => put(`/admin/customers/${trial.tenant.id}/trial`, { trial_ends_at: trial.trial_ends_at, reset_extension: trial.reset_extension })).then((ok) => ok && (setTrial(null), refresh())) }} className="space-y-4">
          <ErrorBox error={a.error} />
          <Field label="Trial ends on"><Input type="date" value={trial.trial_ends_at} onChange={(e) => setTrial({ ...trial, trial_ends_at: e.target.value })} required /></Field>
          {trial.tenant.trial_extended && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand-800" checked={trial.reset_extension} onChange={(e) => setTrial({ ...trial, reset_extension: e.target.checked })} /> Allow the partner's 3-day extension again</label>}
          <Button className="w-full" loading={a.busy === 'trial'}>Save</Button>
        </form>}
      </Modal>
    </div>
  )
}

// ---------------- Withdrawals ----------------

export function AdminWithdrawals() {
  const inv = useInvalidate()
  const { data, error } = useQuery({ queryKey: ['adm-wd'], queryFn: () => api<any[]>('/admin/withdrawals') })
  const [pay, setPay] = useState<any>(null)
  const [show, setShow] = useState('open')
  const a = useAct()
  const act = (w: any, status: string) => {
    let note: string | null = null
    if (status === 'rejected') { note = window.prompt('Reason for rejecting? The amount goes back to the partner wallet.'); if (!note) return }
    a.run(status + w.id, () => put(`/admin/withdrawals/${w.id}`, { status, note })).then((ok) => ok && inv('adm-wd', 'adm-partners'))
  }
  const rows = (data ?? []).filter((w) => show === 'all' || (show === 'open' ? ['pending', 'approved', 'processing'].includes(w.status) : w.status === show))
  return (
    <div>
      <PageHeader title="Withdrawal requests" subtitle="Approve, pay and enter the UTR. The partner is notified at every step." actions={<ReportButtons base="/admin/partner-reports" kind="withdrawals" />} />
      <ErrorBox error={error ?? a.error} />
      <div className="mb-3 w-full sm:w-52"><Select value={show} onChange={(e) => setShow(e.target.value)}><option value="open">Open (to do)</option><option value="paid">Paid</option><option value="rejected">Rejected</option><option value="all">All</option></Select></div>
      {!data ? <Spinner /> : rows.length === 0 ? <Card><Empty icon={<HandCoins className="size-6" />} title="Nothing here" /></Card> : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-[13px]">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2.5 text-left">Request</th><th className="text-left">Partner</th><th className="px-2 text-left">Pay to</th><th className="px-2 text-right">Amount</th><th className="px-2 text-left">Status</th><th className="px-4 text-right">Action</th></tr></thead>
            <tbody>{rows.map((w) => (
              <tr key={w.id} className="border-t border-slate-100 align-top">
                <td className="px-4 py-2.5 font-mono text-[12px]">{w.ref}<span className="block font-sans text-[11px] text-slate-500">{when(w.requested_at)}</span></td>
                <td className="py-2.5"><Link to={`/admin/partners/${w.partner_id}`} className="font-semibold text-brand-800 hover:underline">{w.partner?.name}</Link><span className="block text-[11px] text-slate-500">{w.partner?.code} · {w.partner?.mobile}</span></td>
                <td className="px-2 py-2.5">{w.bank?.holder}<span className="block text-[11px] text-slate-500">{w.bank?.bank} {w.bank?.account} · {w.bank?.ifsc}</span>{w.partner?.bank_status !== 'verified' && <Badge tone="red">bank not verified</Badge>}</td>
                <td className="px-2 py-2.5 text-right text-[15px] font-bold num">{inr(w.amount)}</td>
                <td className="px-2 py-2.5"><StatusBadge s={w.status} />{w.payment_ref && <span className="block text-[11px] text-slate-500">UTR {w.payment_ref}</span>}{w.note && <span className="block text-[11px] text-slate-500">{w.note}</span>}</td>
                <td className="px-4 py-2.5 text-right"><div className="flex flex-wrap justify-end gap-1.5">
                  {w.status === 'pending' && <button className={cx(small, 'bg-white text-brand-800 ring-brand-200')} onClick={() => act(w, 'approved')}>Approve</button>}
                  {w.status === 'approved' && <button className={cx(small, 'bg-white text-sky-700 ring-sky-200')} onClick={() => act(w, 'processing')}>Processing</button>}
                  {['pending', 'approved', 'processing'].includes(w.status) && <>
                    <button className={cx(small, 'bg-emerald-600 text-white ring-emerald-600')} onClick={() => setPay({ w, payment_ref: '', note: '' })}>Mark paid</button>
                    <button className={cx(small, 'bg-white text-red-600 ring-red-200')} onClick={() => act(w, 'rejected')}>Reject</button>
                  </>}
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        </Card>
      )}
      <Modal open={!!pay} onClose={() => setPay(null)} title={`Mark paid: ${pay?.w.ref ?? ''}`}>
        {pay && <form onSubmit={(e) => { e.preventDefault(); a.run('pay', () => put(`/admin/withdrawals/${pay.w.id}`, { status: 'paid', payment_ref: pay.payment_ref, note: pay.note || null })).then((ok) => ok && (setPay(null), inv('adm-wd', 'adm-partners'))) }} className="space-y-4">
          <ErrorBox error={a.error} />
          <p className="text-sm">Pay <b>{inr(pay.w.amount)}</b> to {pay.w.bank?.holder}, {pay.w.bank?.bank} {pay.w.bank?.account} ({pay.w.bank?.ifsc}).</p>
          <Field label="Payment reference number (UTR)"><Input value={pay.payment_ref} onChange={(e) => setPay({ ...pay, payment_ref: e.target.value })} required /></Field>
          <Field label="Note (optional, e.g. TDS deducted)"><Input value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} /></Field>
          <Button className="w-full" loading={a.busy === 'pay'}>Save as paid</Button>
        </form>}
      </Modal>
    </div>
  )
}

// ---------------- Incentives ----------------

export function AdminIncentives() {
  const inv = useInvalidate()
  const { data, error } = useQuery({ queryKey: ['adm-inc'], queryFn: () => api('/admin/incentives') })
  const [edit, setEdit] = useState<any>(null)
  const a = useAct()
  const winner = (prog: any, s: any, remove = false) => a.run('w' + s.partner_id, () => post(`/admin/incentives/${prog.id}/winners`, { partner_id: s.partner_id, remove })).then((ok) => ok && inv('adm-inc'))
  return (
    <div>
      <PageHeader title="Thailand trip & leaderboard" subtitle="Set the annual target and rules. The system adds up each partner's sales; you declare winners." actions={<><ReportButtons base="/admin/partner-reports" kind="incentives" /><Button onClick={() => setEdit({ title: 'Thailand International Trip', starts_on: '', ends_on: '', target_amount: '', min_customers: 0, max_winners: '', rules: '', status: 'open' })}><Plus className="size-4" /> New programme</Button></>} />
      <ErrorBox error={error ?? a.error} />
      {!data ? <Spinner /> : <div className="space-y-4">
        {data.programs.length === 0 && <Card><Empty icon={<Plane className="size-6" />} title="No incentive programme yet" text="Create the Thailand trip programme with its period and sales target." /></Card>}
        {data.programs.map((prog: any) => (
          <Card key={prog.id} className="p-5">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div><p className="text-lg font-bold">{prog.title} <StatusBadge s={prog.status} /></p><p className="text-sm text-slate-500">{date(prog.starts_on)} to {date(prog.ends_on)} · target {inr(prog.target_amount)}{prog.min_customers ? ` and ${prog.min_customers} paying customers` : ''}{prog.max_winners ? ` · up to ${prog.max_winners} winners` : ''}</p></div>
              <Button variant="secondary" onClick={() => setEdit(prog)}>Edit</Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-[13px]">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-3 py-2 text-left">Partner</th><th className="px-2 text-right">Sales</th><th className="px-2 text-right">Customers</th><th className="px-2 text-left">Progress</th><th className="px-2 text-left">Eligible</th><th className="px-3 text-right">Winner</th></tr></thead>
                <tbody>{prog.standings.length === 0 ? <tr><td colSpan={6} className="px-3 py-5 text-center text-slate-500">No active partners.</td></tr> : prog.standings.map((s: any) => (
                  <tr key={s.partner_id} className="border-t border-slate-100"><td className="px-3 py-2 font-medium">{s.name}<span className="block text-[11px] text-slate-500">{s.code} · {s.city}</span></td><td className="px-2 text-right num">{inr(s.sales)}</td><td className="px-2 text-right">{s.customers}</td>
                    <td className="px-2"><div className="h-2 w-28 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-brand-800" style={{ width: `${s.progress}%` }} /></div><span className="text-[11px] text-slate-500">{s.progress}%</span></td>
                    <td className="px-2">{s.eligible ? <Badge tone="green">Eligible</Badge> : <Badge>Not yet</Badge>}</td>
                    <td className="px-3 text-right">{s.winner ? <button onClick={() => winner(prog, s, true)} className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-2 py-1 text-[12px] font-bold text-amber-950"><Crown className="size-3.5" /> Winner ×</button> : <button disabled={a.busy === 'w' + s.partner_id} onClick={() => window.confirm(`Declare ${s.name} a winner of ${prog.title}?`) && winner(prog, s)} className={cx(small, 'bg-white text-slate-700 ring-slate-200')}>Declare winner</button>}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </Card>
        ))}
        <Card className="p-5">
          <h2 className="mb-2 font-bold">Leaderboard {data.fy}</h2>
          <table className="w-full text-[13px]"><thead className="text-[11px] uppercase tracking-wider text-slate-500"><tr><th className="py-1 text-left">#</th><th className="text-left">Partner</th><th className="text-right">Licences</th><th className="text-right">This month</th><th className="text-right">Year</th></tr></thead>
            <tbody>{data.leaderboard.map((r: any) => <tr key={r.partner_id} className="border-t border-slate-100"><td className="py-1.5 font-bold">{r.rank}</td><td>{r.name}<span className="ml-1 text-[11px] text-slate-500">{r.city}</span></td><td className="text-right">{r.licences}</td><td className="text-right num">{inr(r.monthly_sales)}</td><td className="text-right font-semibold num">{inr(r.annual_sales)}</td></tr>)}</tbody></table>
          <div className="mt-3"><ReportButtons base="/admin/partner-reports" kind="partner-sales" /></div>
        </Card>
      </div>}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit programme' : 'New incentive programme'}>
        {edit && <form onSubmit={(e) => { e.preventDefault(); a.run('inc', () => (edit.id ? put(`/admin/incentives/${edit.id}`, edit) : post('/admin/incentives', edit))).then((ok) => ok && (setEdit(null), inv('adm-inc'))) }} className="space-y-3">
          <ErrorBox error={a.error} />
          <Field label="Title"><Input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} required /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="From"><Input type="date" value={edit.starts_on} onChange={(e) => setEdit({ ...edit, starts_on: e.target.value })} required /></Field><Field label="To"><Input type="date" value={edit.ends_on} onChange={(e) => setEdit({ ...edit, ends_on: e.target.value })} required /></Field></div>
          <div className="grid grid-cols-3 gap-3"><Field label="Sales target ₹"><Input type="number" value={edit.target_amount} onChange={(e) => setEdit({ ...edit, target_amount: e.target.value })} required /></Field><Field label="Min. customers"><Input type="number" value={edit.min_customers} onChange={(e) => setEdit({ ...edit, min_customers: e.target.value })} required /></Field><Field label="Max winners"><Input type="number" value={edit.max_winners ?? ''} onChange={(e) => setEdit({ ...edit, max_winners: e.target.value || null })} /></Field></div>
          <Field label="Rules shown to partners"><textarea rows={4} value={edit.rules ?? ''} onChange={(e) => setEdit({ ...edit, rules: e.target.value })} className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100" /></Field>
          <Field label="Status"><Select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}><option value="open">Open</option><option value="closed">Closed</option></Select></Field>
          <Button className="w-full" loading={a.busy === 'inc'}>Save</Button>
        </form>}
      </Modal>
    </div>
  )
}

// ---------------- Legal ----------------

export function AdminLegal() {
  const inv = useInvalidate()
  const { data, error } = useQuery({ queryKey: ['adm-legal'], queryFn: () => api('/admin/legal') })
  const [edit, setEdit] = useState<any>(null)
  const [tab, setTab] = useState<'docs' | 'acc'>('docs')
  const a = useAct()
  if (!data) return error ? <ErrorBox error={error} /> : <Spinner />
  const current = data.documents.filter((d: any) => d.is_current)
  const old = (key: string) => data.documents.filter((d: any) => d.key === key && !d.is_current)
  return (
    <div>
      <PageHeader title="Partner agreements" subtitle="Edit an agreement to publish a new version. Old versions and who accepted them stay on record." />
      <ErrorBox error={a.error} />
      <div className="mb-3 flex gap-2"><Button variant={tab === 'docs' ? 'primary' : 'secondary'} onClick={() => setTab('docs')}>Agreements</Button><Button variant={tab === 'acc' ? 'primary' : 'secondary'} onClick={() => setTab('acc')}>Acceptance records</Button></div>
      {tab === 'docs' ? (
        <Card className="divide-y divide-slate-100">{current.map((d: any) => (
          <div key={d.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <FileText className="size-5 text-brand-700" />
            <div className="min-w-0 flex-1"><p className="font-semibold">{d.title} <span className="text-xs font-normal text-slate-400">v{d.version}</span></p><p className="text-[12px] text-slate-500">Accepted by {d.accepted_by} of {d.partners} partners · updated {when(d.updated_at)}{old(d.key).length ? ` · ${old(d.key).length} older version(s)` : ''}</p></div>
            <Button variant="secondary" onClick={() => setEdit({ key: d.key, title: d.title, body: d.body, needs_fresh_acceptance: true })}>Edit</Button>
          </div>
        ))}</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]"><thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">Partner</th><th className="text-left">Agreement</th><th className="px-2 text-left">Accepted at</th><th className="px-4 text-left">IP</th></tr></thead>
            <tbody>{data.acceptances.map((x: any) => <tr key={x.id} className="border-t border-slate-100"><td className="px-4 py-1.5">{x.partner?.name}<span className="ml-1 text-[11px] text-slate-500">{x.partner?.code}</span></td><td>{nice(x.doc_key)} v{x.version}</td><td className="px-2">{when(x.accepted_at)}</td><td className="px-4 font-mono text-[12px]">{x.ip}</td></tr>)}</tbody></table>
        </Card>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Publish new version">
        {edit && <form onSubmit={(e) => { e.preventDefault(); a.run('legal', () => post(`/admin/legal/${edit.key}`, edit)).then((ok) => ok && (setEdit(null), inv('adm-legal'))) }} className="space-y-3">
          <Field label="Title"><Input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} required /></Field>
          <Field label="Text"><textarea rows={14} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} required className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-[13px] leading-relaxed outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100" /></Field>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-brand-800" checked={edit.needs_fresh_acceptance} onChange={(e) => setEdit({ ...edit, needs_fresh_acceptance: e.target.checked })} /> Partners must accept this version again (they cannot add clients or withdraw until they do)</label>
          <Button className="w-full" loading={a.busy === 'legal'}>Publish version</Button>
        </form>}
      </Modal>
    </div>
  )
}

// ---------------- Tickets + reports ----------------

export function AdminTickets() {
  const inv = useInvalidate()
  const { data, error } = useQuery({ queryKey: ['adm-tickets'], queryFn: () => api<any[]>('/admin/tickets') })
  const [reply, setReply] = useState<Record<number, string>>({})
  const a = useAct()
  const save = (t: any, status: string) => a.run('t' + t.id, () => put(`/admin/tickets/${t.id}`, { reply: reply[t.id] || null, status })).then((ok) => ok && (setReply({ ...reply, [t.id]: '' }), inv('adm-tickets', 'adm-partners')))
  return (
    <div className="max-w-4xl">
      <PageHeader title="Partner support tickets" />
      <ErrorBox error={error ?? a.error} />
      {!data ? <Spinner /> : data.length === 0 ? <Card><Empty icon={<Ticket className="size-6" />} title="No tickets" /></Card> : <div className="space-y-3">{data.map((t) => (
        <Card key={t.id} className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">#{t.id} {t.subject}</p><p className="text-[12px] text-slate-500">{t.partner?.name} ({t.partner?.code}) · {t.partner?.mobile} · {when(t.created_at)}</p></div><StatusBadge s={t.status} /></div>
          <p className="mt-2 whitespace-pre-wrap text-[13px]">{t.message}</p>
          {t.reply && <p className="mt-2 rounded-xl bg-brand-50 p-3 text-[13px]"><b className="text-brand-800">Reply:</b> {t.reply}</p>}
          {t.status !== 'closed' && <div className="mt-3 flex flex-wrap gap-2">
            <Input value={reply[t.id] ?? ''} onChange={(e) => setReply({ ...reply, [t.id]: e.target.value })} placeholder="Write a reply (sent to the partner)" className="min-w-0 flex-1" />
            <Button onClick={() => save(t, 'answered')} disabled={!reply[t.id]} loading={a.busy === 't' + t.id}>Reply</Button>
            <Button variant="secondary" onClick={() => save(t, 'closed')}>Close</Button>
          </div>}
        </Card>
      ))}</div>}
    </div>
  )
}

const ADMIN_REPORTS: [string, string, string][] = [
  ['partner-sales', 'Partner-wise sales', 'Licences and sales of each partner in a period'],
  ['partner-commission', 'Partner-wise commission', 'Earned, pending, available and paid'],
  ['acquisition', 'Customer acquisition', 'Customers who joined in a period, with partner'],
  ['renewals', 'Renewal report', 'All paid customers by renewal date'],
  ['withdrawals', 'Withdrawal report', 'Every request with bank and UTR'],
  ['kyc', 'KYC status report', 'KYC and bank status of each partner'],
  ['incentives', 'Incentive performance', 'Progress of each partner per programme'],
]

export function AdminPartnerReports() {
  const fy = (() => { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-04-01` })()
  const [from, setFrom] = useState(fy)
  const [to, setTo] = useState(new Date().toLocaleDateString('en-CA'))
  return (
    <div className="max-w-4xl">
      <PageHeader title="Partner reports" subtitle="Download in Excel or PDF." />
      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4"><Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field><p className="pb-2 text-[12px] text-slate-500">Period applies to partner-wise sales and customer acquisition.</p></Card>
      <Card className="divide-y divide-slate-100">{ADMIN_REPORTS.map(([k, t, d]) => (
        <div key={k} className="flex flex-wrap items-center gap-3 px-5 py-3"><div className="min-w-0 flex-1"><p className="font-semibold">{t}</p><p className="text-[12px] text-slate-500">{d}</p></div><ReportButtons base="/admin/partner-reports" kind={k} query={{ from, to }} /></div>
      ))}</Card>
    </div>
  )
}

// ---------------- Online payments (Razorpay) ----------------

type RzpSettings = { key_id: string | null; has_secret: boolean; has_webhook_secret: boolean; configured: boolean; test_mode: boolean; webhook_url: string
  recent: { ref: string; customer: string | null; customer_code: string | null; plan: string; total: number; payment_id: string | null; paid_at: string | null }[] }

export function AdminPayments() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['adm-razorpay'], queryFn: () => api<RzpSettings>('/admin/razorpay') })
  const a = useAct()
  const [f, setF] = useState<{ key_id?: string; key_secret: string; webhook_secret: string }>({ key_secret: '', webhook_secret: '' })
  const [saved, setSaved] = useState(false)
  if (!data) return <Spinner />
  const keyId = f.key_id ?? data.key_id ?? ''
  const save = (e: FormEvent) => {
    e.preventDefault(); setSaved(false)
    a.run('s', async () => { qc.setQueryData(['adm-razorpay'], await put('/admin/razorpay', { key_id: keyId, key_secret: f.key_secret, webhook_secret: f.webhook_secret })); setF({ key_secret: '', webhook_secret: '' }); setSaved(true) })
  }
  return (
    <div>
      <PageHeader title="Online payments" subtitle="Customers buy and renew plans with Razorpay (UPI, cards, net banking). The plan switches on by itself after payment." />
      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr] [&>*]:min-w-0">
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold">Razorpay keys</h2>
            {data.configured ? <Badge tone={data.test_mode ? 'amber' : 'green'}>{data.test_mode ? 'On (test mode)' : 'On (live)'}</Badge> : <Badge>Off</Badge>}
          </div>
          <ErrorBox error={a.error && !Object.keys(a.error.errors ?? {}).length ? a.error : null} />
          <form onSubmit={save} className="space-y-4">
            <Field label="Key ID" hint="Starts with rzp_live_ (real money) or rzp_test_ (for trying)." error={a.error?.field('key_id')}><Input value={keyId} onChange={(e) => setF({ ...f, key_id: e.target.value.trim() })} placeholder="rzp_live_xxxxxxxxxxxx" className="font-mono" /></Field>
            <Field label="Key secret" hint={data.has_secret ? 'Saved. Leave empty to keep it.' : 'Shown once in Razorpay when you make the key.'}><Input type="password" autoComplete="new-password" value={f.key_secret} onChange={(e) => setF({ ...f, key_secret: e.target.value.trim() })} placeholder={data.has_secret ? '••••••••••••' : ''} /></Field>
            <Field label="Webhook secret" hint={data.has_webhook_secret ? 'Saved. Leave empty to keep it.' : 'The secret you type when adding the webhook in Razorpay.'}><Input type="password" autoComplete="new-password" value={f.webhook_secret} onChange={(e) => setF({ ...f, webhook_secret: e.target.value.trim() })} placeholder={data.has_webhook_secret ? '••••••••••••' : ''} /></Field>
            <div className="flex items-center gap-3"><Button loading={a.busy === 's'}>Save keys</Button>{saved && <span className="text-sm text-emerald-700">Saved.</span>}</div>
            <p className="text-xs text-slate-500">Keys are stored encrypted and never shown again. Only the master admin can change them.</p>
          </form>
        </Card>
        <Card className="p-5 text-sm">
          <h2 className="mb-3 font-bold">How to switch it on</h2>
          <ol className="list-decimal space-y-2 pl-5 text-slate-700">
            <li>Log in to the Razorpay Dashboard. Go to <b>Account & Settings</b>, then <b>API Keys</b>, and make a key. Copy the Key ID and Key secret here.</li>
            <li>In Razorpay go to <b>Webhooks</b>, then <b>Add new webhook</b>. Paste this URL:
              <div className="mt-1 break-all rounded-lg bg-slate-50 p-2 font-mono text-[12px] ring-1 ring-slate-200">{data.webhook_url}</div>
              Type any secret, tick <b>order.paid</b> and <b>payment.captured</b>, and save. Put the same secret in "Webhook secret" here.</li>
            <li>Try once with a test key (rzp_test_), then change to the live key.</li>
          </ol>
          <p className="mt-3 rounded-xl bg-slate-50 p-3 text-[12.5px] text-slate-600">Customers pay the plan price + GST. Partners get a payment link for each subscription they raise. You can still use "Mark paid" in Customers for cash or bank transfer.</p>
        </Card>
      </div>
      <h2 className="mb-2 mt-5 font-bold">Latest online payments</h2>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">Paid on</th><th className="text-left">Customer</th><th className="text-left">Plan</th><th className="px-2 text-right">Amount</th><th className="px-4 text-left">Razorpay ID</th></tr></thead>
          <tbody>{data.recent.length === 0 ? <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">No online payment yet.</td></tr> : data.recent.map((r) => (
            <tr key={r.ref} className="border-t border-slate-100"><td className="px-4 py-2">{when(r.paid_at)}</td><td>{r.customer}<span className="block text-[11px] text-slate-500">{r.customer_code}</span></td><td>{r.plan}<span className="block text-[11px] text-slate-500">{r.ref}</span></td><td className="px-2 text-right font-semibold num">{inr(r.total)}</td><td className="px-4 font-mono text-[12px]">{r.payment_id}</td></tr>
          ))}</tbody>
        </table>
      </Card>
    </div>
  )
}

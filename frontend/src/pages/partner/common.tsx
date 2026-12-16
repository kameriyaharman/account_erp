import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileDown, FileSpreadsheet } from 'lucide-react'
import { api, download, session } from '../../lib/api'
import { date, money } from '../../lib/format'
import { Badge, Button } from '../../components/ui'

const BASE = import.meta.env.VITE_API_URL ?? '/api/v1'

export const usePartnerMe = () => useQuery({ queryKey: ['partner-me'], queryFn: () => api('/partner/me') })

/** Loads a protected image/file (needs the login token) as an object URL. */
export function useFileUrl(path: string | null) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!path) return setUrl(null)
    let gone = false
    let made: string | null = null
    fetch(BASE + path, { headers: { Authorization: `Bearer ${session.token}` } })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (b && !gone) { made = URL.createObjectURL(b); setUrl(made) } })
    return () => { gone = true; if (made) URL.revokeObjectURL(made) }
  }, [path])
  return url
}

export function openFile(path: string) {
  fetch(BASE + path, { headers: { Authorization: `Bearer ${session.token}` } }).then((r) => r.blob()).then((b) => window.open(URL.createObjectURL(b), '_blank'))
}

const TONES: Record<string, 'green' | 'amber' | 'red' | 'slate' | 'blue' | 'brand'> = {
  active: 'green', approved: 'green', verified: 'green', paid: 'green', available: 'green', answered: 'green', winner: 'green',
  pending: 'amber', submitted: 'amber', processing: 'blue', trial: 'blue', open: 'amber',
  rejected: 'red', suspended: 'red', expired: 'red', trial_expired: 'red', refunded: 'red', cancelled: 'red', reversal: 'red',
  not_started: 'slate', inactive: 'slate', closed: 'slate', new: 'brand', renewal: 'brand', adjustment: 'slate',
}
const LABEL: Record<string, string> = { not_started: 'Not started', trial_expired: 'Trial over', trial: 'On free trial', submitted: 'Waiting for review', pending: 'Pending' }
export const nice = (s: string) => LABEL[s] ?? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ')
export const StatusBadge = ({ s }: { s: string | null | undefined }) => (s ? <Badge tone={TONES[s] ?? 'slate'}>{nice(s)}</Badge> : null)

export const inr = (v: number | string | null | undefined) => '₹' + money(v)

/** Plan prices are before GST: "₹2,499/- + GST". */
export const plusGst = (v: number | string | null | undefined) => '₹' + money(v).replace(/\.00$/, '') + '/- + GST'
/** Whole-rupee amount as "₹2,949/-". */
export const rupees = (v: number | string | null | undefined) => '₹' + money(v).replace(/\.00$/, '') + '/-'
/** GST on a before-GST amount (default 18%). total is rounded to the whole rupee (₹2,948.82 → ₹2,949); roundOff is the difference. */
export const withGst = (base: number, rate = 18) => {
  const gst = Math.round(base * rate) / 100
  const total = Math.round(base + gst)
  return { base, rate, gst, roundOff: Math.round((total - base - gst) * 100) / 100, total }
}

/** "₹2,499 + GST 18% ₹449.82 + round off ₹0.18 = ₹2,949" for checkout screens. */
export function GstBreakup({ base, rate = 18, className = '' }: { base: number; rate?: number; className?: string }) {
  const g = withGst(base, rate)
  return (
    <div className={'rounded-xl bg-slate-50 p-3 text-sm ring-1 ring-slate-200 ' + className}>
      <div className="flex justify-between"><span className="text-slate-600">Plan price</span><span className="num">{inr(g.base)}</span></div>
      <div className="flex justify-between"><span className="text-slate-600">GST {g.rate}%</span><span className="num">{inr(g.gst)}</span></div>
      {g.roundOff !== 0 && <div className="flex justify-between"><span className="text-slate-600">Round off</span><span className="num">{g.roundOff > 0 ? '+' : '−'}{inr(Math.abs(g.roundOff))}</span></div>}
      <div className="mt-1 flex justify-between border-t border-slate-200 pt-1 font-bold"><span>Total to pay</span><span className="num">{inr(g.total)}</span></div>
    </div>
  )
}

/** Excel download + PDF (print) of a report. base = '/partner/reports' or '/admin/partner-reports'. */
export function ReportButtons({ base, kind, query = {} }: { base: string; kind: string; query?: Record<string, string> }) {
  const [busy, setBusy] = useState('')
  const xlsx = async () => { setBusy('x'); try { await download(`${base}/${kind}`, { ...query, format: 'xlsx' }, `${kind}.xlsx`) } finally { setBusy('') } }
  const pdf = async () => {
    setBusy('p')
    try { printTable(await api(`${base}/${kind}`, { query: { ...query, format: 'json' } })) } finally { setBusy('') }
  }
  return (
    <div className="flex gap-2">
      <Button variant="secondary" onClick={xlsx} loading={busy === 'x'}><FileSpreadsheet className="size-4" /> Excel</Button>
      <Button variant="secondary" onClick={pdf} loading={busy === 'p'}><FileDown className="size-4" /> PDF</Button>
    </div>
  )
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Opens a clean printable page (Save as PDF in the print dialog). */
export function printTable(r: { title: string; columns: string[]; rows: unknown[][] }) {
  const w = window.open('', '_blank')
  if (!w) return
  const fmt = (v: unknown) => (typeof v === 'number' ? new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(v) : esc(v))
  w.document.write(`<!doctype html><html><head><title>${esc(r.title)}</title><style>
    @page{size:A4 landscape;margin:12mm} body{font-family:Segoe UI,Arial,sans-serif;font-size:11px;color:#0f172a}
    h1{font-size:16px;margin:0 0 2px;color:#12245a} p{margin:0 0 10px;color:#64748b}
    table{width:100%;border-collapse:collapse} th{background:#12245a;color:#fff;text-align:left;padding:5px 6px;font-size:10px}
    td{padding:4px 6px;border-bottom:1px solid #e2e8f0} tr:nth-child(even) td{background:#f8fafc}
  </style></head><body><h1>ClearTally · ${esc(r.title)}</h1><p>As on ${new Date().toLocaleDateString('en-GB').replace(/\//g, '-')}</p>
  <table><thead><tr>${r.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
  ${r.rows.length ? r.rows.map((row) => `<tr>${row.map((v) => `<td>${fmt(v)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${r.columns.length}">No rows</td></tr>`}
  </tbody></table><script>setTimeout(()=>print(),300)</script></body></html>`)
  w.document.close()
}

export const ACTIONS: Record<string, string> = {
  registered: 'Signed up', login: 'Logged in', login_failed: 'Wrong password tried', kyc_submitted: 'KYC documents uploaded', bank_submitted: 'Bank details given',
  kyc_approved: 'KYC approved', kyc_rejected: 'KYC rejected', bank_verified: 'Bank verified', bank_rejected: 'Bank details rejected', client_created: 'New client created',
  trial_extended: 'Trial extended by 3 days', subscription_paid: 'Subscription paid', subscription_cancelled: 'Subscription cancelled', subscription_refunded: 'Subscription refunded',
  withdrawal_requested: 'Withdrawal requested', withdrawal_approved: 'Withdrawal approved', withdrawal_processing: 'Withdrawal processing', withdrawal_paid: 'Withdrawal paid',
  withdrawal_rejected: 'Withdrawal rejected', renewal_requested: 'Renewal raised', agreements_accepted: 'Agreements accepted', profile_updated: 'Profile updated',
  duplicate_blocked: 'Duplicate client blocked', mapping_changed: 'Client mapping changed', commission_adjusted: 'Commission adjusted', admin_updated: 'Changed by admin',
  ticket_opened: 'Support ticket opened', invite_resent: 'Login link shared again', trial_set_by_admin: 'Trial changed by admin', incentive_winner: 'Declared incentive winner',
  incentive_winner_removed: 'Incentive winner removed', settings_changed: 'Commission settings changed', plan_saved: 'Plan saved', legal_updated: 'Agreement updated', incentive_saved: 'Incentive saved',
}
export const actionLabel = (a: string) => ACTIONS[a] ?? nice(a)

export const when = (iso?: string | null) => (iso ? `${date(iso.slice(0, 10))} ${new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : '')

export function Bars({ data, label }: { data: { month: string; sales: number }[]; label?: string }) {
  const max = Math.max(1, ...data.map((d) => d.sales))
  return (
    <div>
      {label && <p className="mb-2 text-xs text-slate-500">{label}</p>}
      <div className="flex h-36 items-end gap-1.5">
        {data.map((d) => (
          <div key={d.month} className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
            <span className="hidden text-[10px] font-semibold text-slate-700 group-hover:block">{d.sales ? '₹' + new Intl.NumberFormat('en-IN', { notation: 'compact' }).format(d.sales) : ''}</span>
            <div className="w-full max-w-10 rounded-t-md bg-gradient-to-t from-brand-800 to-sky-500 transition-all" style={{ height: `${Math.max(2, (d.sales / max) * 100)}%`, opacity: d.sales ? 1 : 0.18 }} />
            <span className="text-[9.5px] text-slate-500">{d.month.split(' ')[0]}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** wa.me link: free click-to-send WhatsApp message. */
export const waLink = (mobile: string | null | undefined, text: string) => `https://wa.me/${mobile ? '91' + mobile.replace(/\D/g, '').slice(-10) : ''}?text=${encodeURIComponent(text)}`

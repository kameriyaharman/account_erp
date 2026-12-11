import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, CheckCircle2, Coins, FileCheck2, FlaskConical, KeyRound, Radio, Truck, Wallet, XCircle } from 'lucide-react'
import { ApiError, api, put } from '../lib/api'
import { date } from '../lib/format'
import { Badge, Button, Card, ErrorBox, Input, PageHeader, Spinner, Stat } from '../components/ui'

type Usage = {
  from: string; to: string; key_set: boolean; key_hint: string | null; test_mode: boolean; credits_remaining: number | null; credits_seen_at: string | null
  totals: { calls: number; made: number; einvoices?: number; cancelled: number; failed: number; credits: number }
  companies: { company_id: number; company: string; account: string | null; owner_email: string | null; calls: number; made: number; einvoices?: number; cancelled: number; failed: number; credits: number; last_at: string | null }[]
  recent: { at: string; company: string | null; user: string | null; bill: string | null; action: string; ok: boolean; test: boolean; credits: number; ref: string | null; message: string | null }[]
}

const stamp = (iso: string | null) => {
  if (!iso) return '—'
  const d = new Date(iso)
  return `${date(iso.slice(0, 10))} ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
}
const ACTION: Record<string, string> = { generate: 'Make e-way bill', cancel: 'Cancel e-way bill', details: 'Check status', einvoice: 'Make e-invoice', einvoice_cancel: 'Cancel e-invoice', ewb_irn: 'E-way bill from IRN' }
const monthStart = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` }
const iso = (d: Date) => d.toLocaleDateString('en-CA')
const today = () => iso(new Date())
const PERIODS: { label: string; range: () => [string, string] }[] = [
  { label: 'This month', range: () => [monthStart(), today()] },
  { label: 'Last month', range: () => { const d = new Date(); return [iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)), iso(new Date(d.getFullYear(), d.getMonth(), 0))] } },
  { label: 'This year', range: () => { const d = new Date(); const y = d.getMonth() < 3 ? d.getFullYear() - 1 : d.getFullYear(); return [`${y}-04-01`, today()] } },
]

/** Master admin: the gstinapi.in key for the whole service, and who used how many e-way bill credits. */
export function AdminApi() {
  const qc = useQueryClient()
  const [from, setFrom] = useState(monthStart())
  const [to, setTo] = useState(today())
  const { data, error } = useQuery({ queryKey: ['admin-api', from, to], queryFn: () => api<Usage>('/admin/api-usage', { query: { from, to } }) })
  const [key, setKey] = useState('')
  const [editKey, setEditKey] = useState(false)
  const [busy, setBusy] = useState<'' | 'key' | 'mode'>('')
  const [saveErr, setSaveErr] = useState<ApiError | null>(null)
  const [saved, setSaved] = useState('')
  const save = async (what: 'key' | 'mode', test_mode: boolean) => {
    setBusy(what); setSaveErr(null); setSaved('')
    try {
      const r = await put<Usage>(`/admin/api-settings?from=${from}&to=${to}`, { key: what === 'key' ? key.trim() : null, test_mode })
      qc.setQueryData(['admin-api', from, to], r); setKey(''); setEditKey(false)
      setSaved(what === 'key' ? 'Key saved.' : test_mode ? 'Test mode on: practice e-way bills, no credits used.' : 'Live mode on: real e-way bills, credits are used.')
    } catch (e) { setSaveErr(e as ApiError) } finally { setBusy('') }
  }
  const active = PERIODS.find((p) => { const [a, b] = p.range(); return a === from && b === to })?.label

  return (
    <div>
      <PageHeader title="E-way bill & e-invoice API" subtitle="Your gstinapi.in plan: the key, the credits left, and how many credits each account used." />
      <ErrorBox error={error} />
      {!data ? <Spinner /> : (
        <div className="space-y-4">
          <Card className="p-4 md:p-5">
            <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
              <div>
                <p className="flex items-center gap-2 text-[13px] font-semibold text-slate-700"><KeyRound className="size-4 text-brand-700" /> API key</p>
                {data.key_set && !editKey ? (
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200"><CheckCircle2 className="size-4" /> Saved <span className="font-mono">{data.key_hint}</span></span>
                    <Button variant="secondary" onClick={() => { setEditKey(true); setSaved('') }}>Change key</Button>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Input type="password" autoComplete="off" autoFocus={editKey} value={key} onChange={(e) => setKey(e.target.value)} placeholder="gak_..." className="!w-full sm:!w-72" />
                    <Button loading={busy === 'key'} disabled={!key.trim()} onClick={() => save('key', data.test_mode)}>Save key</Button>
                    {editKey && <Button variant="ghost" onClick={() => { setEditKey(false); setKey('') }}>Cancel</Button>}
                  </div>
                )}
                <p className="mt-1.5 text-xs text-slate-500">From gstinapi.in &gt; API keys. Kept locked (encrypted) and never shown again.</p>
              </div>
              <div>
                <p className="text-[13px] font-semibold text-slate-700">Mode</p>
                <div className="mt-2 inline-flex rounded-xl bg-slate-100 p-1">
                  {[{ test: false, label: 'Live', icon: Radio }, { test: true, label: 'Test', icon: FlaskConical }].map((m) => {
                    const on = data.test_mode === m.test
                    return (
                      <button key={m.label} type="button" disabled={!data.key_set || busy !== ''} onClick={() => !on && save('mode', m.test)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm font-semibold transition disabled:cursor-not-allowed ${on ? (m.test ? 'bg-white text-amber-700 shadow-sm' : 'bg-white text-emerald-700 shadow-sm') : 'text-slate-500 hover:text-slate-800'}`}>
                        <m.icon className="size-4" /> {m.label}
                      </button>
                    )
                  })}
                </div>
                <p className="mt-1.5 text-xs text-slate-500">{data.test_mode ? 'Test: practice e-way bills and e-invoices on the sandbox. No credits used.' : 'Live: real e-way bills and e-invoices on the government portal. Each one uses 3 credits.'}</p>
              </div>
            </div>
            <ErrorBox error={saveErr} />
            {saved && <p className="mt-3 flex items-center gap-1.5 text-sm font-medium text-emerald-700"><CheckCircle2 className="size-4" /> {saved}</p>}
          </Card>

          <div className="no-print flex flex-wrap items-end gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 p-1">
              {PERIODS.map((p) => (
                <button key={p.label} type="button" onClick={() => { const [a, b] = p.range(); setFrom(a); setTo(b) }}
                  className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold transition ${active === p.label ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>{p.label}</button>
              ))}
            </div>
            <label className="flex flex-col gap-1 text-xs text-slate-500">From<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="!h-9 !w-40" /></label>
            <label className="flex flex-col gap-1 text-xs text-slate-500">To<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="!h-9 !w-40" /></label>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <div className="col-span-2 md:col-span-1"><Stat label="Credits left" value={data.credits_remaining == null ? '—' : data.credits_remaining.toLocaleString('en-IN')} tone="text-emerald-700" icon={<Wallet />} accent="bg-emerald-50 text-emerald-700" sub={data.credits_seen_at ? `as of ${stamp(data.credits_seen_at)}` : 'shown after the first live call'} /></div>
            <Stat label="Credits used" value={data.totals.credits.toLocaleString('en-IN')} icon={<Coins />} sub="in this period" />
            <Stat label="E-way bills made" value={data.totals.made.toLocaleString('en-IN')} icon={<Truck />} accent="bg-sky-50 text-sky-700" sub="3 credits each" />
            <Stat label="E-invoices made" value={(data.totals.einvoices ?? 0).toLocaleString('en-IN')} icon={<FileCheck2 />} accent="bg-indigo-50 text-indigo-700" sub="3 credits each, e-way bill included" />
            <Stat label="Cancelled" value={data.totals.cancelled.toLocaleString('en-IN')} icon={<Ban />} accent="bg-amber-50 text-amber-700" sub="2 credits each" />
            <Stat label="Failed tries" value={data.totals.failed.toLocaleString('en-IN')} icon={<XCircle />} accent="bg-red-50 text-red-600" sub="no credits used" />
          </div>

          <Card className="overflow-x-auto">
            <div className="border-b border-slate-100 px-4 py-2.5"><p className="font-semibold text-slate-900">Usage by account</p></div>
            <table className="w-full min-w-[840px] text-[13px]">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">Company</th><th className="text-left">Account / owner</th><th className="px-2 text-right">E-way</th><th className="px-2 text-right">E-invoice</th><th className="px-2 text-right">Cancelled</th><th className="px-2 text-right">Failed</th><th className="px-2 text-right">Credits</th><th className="px-4 text-right">Last used</th></tr></thead>
              <tbody>
                {data.companies.map((c) => (
                  <tr key={c.company_id} className="border-t border-slate-100">
                    <td className="px-4 py-2 font-medium text-slate-800">{c.company}</td>
                    <td className="py-2"><p>{c.account ?? '—'}</p><p className="text-[11px] text-slate-500">{c.owner_email}</p></td>
                    <td className="px-2 text-right num">{c.made}</td><td className="px-2 text-right num">{c.einvoices ?? 0}</td><td className="px-2 text-right num">{c.cancelled}</td><td className="px-2 text-right num">{c.failed}</td>
                    <td className="px-2 text-right num font-semibold">{c.credits}</td><td className="px-4 text-right text-slate-600">{stamp(c.last_at)}</td>
                  </tr>
                ))}
                {data.companies.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">No e-way bill API use in this period.</td></tr>}
              </tbody>
            </table>
          </Card>

          <Card className="overflow-x-auto">
            <div className="border-b border-slate-100 px-4 py-2.5"><p className="font-semibold text-slate-900">Every call (latest 200)</p></div>
            <table className="w-full min-w-[860px] text-[13px]">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">When</th><th className="text-left">Company / user</th><th className="text-left">Bill</th><th className="text-left">What</th><th className="px-2 text-right">Credits</th><th className="px-4 text-left">Result</th></tr></thead>
              <tbody>
                {data.recent.map((r, i) => (
                  <tr key={i} className="border-t border-slate-100 align-top">
                    <td className="whitespace-nowrap px-4 py-2 text-slate-600">{stamp(r.at)}</td>
                    <td className="py-2"><p className="font-medium text-slate-800">{r.company ?? '—'}</p><p className="text-[11px] text-slate-500">{r.user}</p></td>
                    <td className="py-2">{r.bill ?? '—'}</td>
                    <td className="py-2">{ACTION[r.action] ?? r.action}{r.test && <Badge tone="amber">test</Badge>}</td>
                    <td className="px-2 py-2 text-right num">{r.credits}</td>
                    <td className="px-4 py-2"><span className={`inline-flex items-start gap-1 ${r.ok ? 'text-emerald-700' : 'text-red-700'}`}>{r.ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" /> : <XCircle className="mt-0.5 size-3.5 shrink-0" />}{r.message}</span></td>
                  </tr>
                ))}
                {data.recent.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500"><Truck className="mx-auto mb-1 size-5 text-slate-400" />No calls yet.</td></tr>}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  )
}

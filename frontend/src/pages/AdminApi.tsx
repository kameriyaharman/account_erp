import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, KeyRound, Truck, XCircle } from 'lucide-react'
import { ApiError, api, put } from '../lib/api'
import { date } from '../lib/format'
import { Badge, Button, Card, ErrorBox, Field, Input, PageHeader, Spinner } from '../components/ui'

type Usage = {
  from: string; to: string; key_set: boolean; key_hint: string | null; test_mode: boolean; credits_remaining: number | null; credits_seen_at: string | null
  totals: { calls: number; made: number; cancelled: number; failed: number; credits: number }
  companies: { company_id: number; company: string; account: string | null; owner_email: string | null; calls: number; made: number; cancelled: number; failed: number; credits: number; last_at: string | null }[]
  recent: { at: string; company: string | null; user: string | null; bill: string | null; action: string; ok: boolean; test: boolean; credits: number; ref: string | null; message: string | null }[]
}

const stamp = (iso: string | null) => {
  if (!iso) return '—'
  const d = new Date(iso)
  return `${date(iso.slice(0, 10))} ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
}
const ACTION: Record<string, string> = { generate: 'Make e-way bill', cancel: 'Cancel', details: 'Check status' }
const monthStart = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` }
const today = () => new Date().toLocaleDateString('en-CA')

/** Master admin: the gstinapi.in key for the whole service, and who used how many e-way bill credits. */
export function AdminApi() {
  const qc = useQueryClient()
  const [from, setFrom] = useState(monthStart())
  const [to, setTo] = useState(today())
  const { data, error } = useQuery({ queryKey: ['admin-api', from, to], queryFn: () => api<Usage>('/admin/api-usage', { query: { from, to } }) })
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [saveErr, setSaveErr] = useState<ApiError | null>(null)
  const [saved, setSaved] = useState('')
  const save = async (test_mode: boolean) => {
    setBusy(true); setSaveErr(null); setSaved('')
    try {
      const r = await put<Usage>(`/admin/api-settings?from=${from}&to=${to}`, { key: key.trim() || null, test_mode })
      qc.setQueryData(['admin-api', from, to], r); setKey(''); setSaved(test_mode ? 'Saved. Test mode is on: no real e-way bills, no credits used.' : 'Saved. Live mode: real e-way bills.')
    } catch (e) { setSaveErr(e as ApiError) } finally { setBusy(false) }
  }

  return (
    <div>
      <PageHeader title="E-way bill API" subtitle="Your gstinapi.in plan: the key, the credits left, and how many credits each account used." />
      <ErrorBox error={error} />
      {!data ? <Spinner /> : (
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <KeyRound className="size-4 text-brand-700" /><p className="font-semibold text-slate-900">API key</p>
              {data.key_set ? <Badge tone="green">Saved {data.key_hint}</Badge> : <Badge tone="red">Not set</Badge>}
              <Badge tone={data.test_mode ? 'amber' : 'green'}>{data.test_mode ? 'Test mode' : 'Live'}</Badge>
            </div>
            <ErrorBox error={saveErr} />
            <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
              <Field label={data.key_set ? 'Change the key (leave empty to keep it)' : 'gstinapi.in API key'} hint="From gstinapi.in > API keys. Kept locked (encrypted); never shown again.">
                <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={data.key_set ? '•••••••• saved' : 'gak_...'} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button loading={busy} onClick={() => save(false)}>Save, live</Button>
                <Button variant="secondary" loading={busy} onClick={() => save(true)}>Save, test mode</Button>
              </div>
            </div>
            {saved && <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-emerald-700"><CheckCircle2 className="size-4" /> {saved}</p>}
          </Card>

          <div className="no-print flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-slate-500">From<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="!h-9 !w-40" /></label>
            <label className="flex flex-col gap-1 text-xs text-slate-500">To<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="!h-9 !w-40" /></label>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Card className="bg-emerald-50 p-3"><p className="text-xs uppercase text-slate-500">Credits left</p><p className="text-lg font-semibold num">{data.credits_remaining ?? '—'}</p><p className="text-[11px] text-slate-500">{data.credits_seen_at ? `as of ${stamp(data.credits_seen_at)}` : 'shown after the first live call'}</p></Card>
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">Credits used</p><p className="text-lg font-semibold num">{data.totals.credits}</p></Card>
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">E-way bills made</p><p className="text-lg font-semibold num">{data.totals.made}</p></Card>
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">Cancelled</p><p className="text-lg font-semibold num">{data.totals.cancelled}</p></Card>
            <Card className="p-3"><p className="text-xs uppercase text-slate-500">Failed tries</p><p className="text-lg font-semibold num">{data.totals.failed}</p><p className="text-[11px] text-slate-500">no credits used</p></Card>
          </div>

          <Card className="overflow-x-auto">
            <div className="border-b border-slate-100 px-4 py-2.5"><p className="font-semibold text-slate-900">Usage by account</p></div>
            <table className="w-full min-w-[760px] text-[13px]">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">Company</th><th className="text-left">Account / owner</th><th className="px-2 text-right">Made</th><th className="px-2 text-right">Cancelled</th><th className="px-2 text-right">Failed</th><th className="px-2 text-right">Credits</th><th className="px-4 text-right">Last used</th></tr></thead>
              <tbody>
                {data.companies.map((c) => (
                  <tr key={c.company_id} className="border-t border-slate-100">
                    <td className="px-4 py-2 font-medium text-slate-800">{c.company}</td>
                    <td className="py-2"><p>{c.account ?? '—'}</p><p className="text-[11px] text-slate-500">{c.owner_email}</p></td>
                    <td className="px-2 text-right num">{c.made}</td><td className="px-2 text-right num">{c.cancelled}</td><td className="px-2 text-right num">{c.failed}</td>
                    <td className="px-2 text-right num font-semibold">{c.credits}</td><td className="px-4 text-right text-slate-600">{stamp(c.last_at)}</td>
                  </tr>
                ))}
                {data.companies.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">No e-way bill API use in this period.</td></tr>}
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

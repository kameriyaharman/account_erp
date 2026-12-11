import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, KeyRound, RefreshCw, Truck, XCircle } from 'lucide-react'
import { ApiError, api, post, put } from '../lib/api'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, Select } from './ui'

type FieldDef = [label: string, secret: boolean, hint: string]
type Provider = { key: string; label: string; fields: Record<string, FieldDef> }
type Account = { provider: string; gstin: string | null; username: string | null; password_set: boolean; client_id: string | null; client_secret_set: boolean; extra: Record<string, string | null>; verified_at: string | null }
type EwaySettingsData = { account: Account | null; providers: Provider[] }

/** Portal times come as 11/12/2026 11:59:59 PM or 2026-12-10: show DD-MM-YYYY. */
const when = (s?: string | null) => {
  if (!s) return '-'
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[3]}-${m[2]}-${m[1]}`
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}:\d{2})(?::\d{2})?\s*([AP]M))?/i)
  return m ? `${m[1]}-${m[2]}-${m[3]}${m[4] ? `, ${m[4]} ${m[5]}` : ''}` : s
}

const TOP = ['username', 'password', 'client_id', 'client_secret']

export function useEwaySettings() {
  return useQuery({ queryKey: ['eway-settings'], queryFn: () => api<EwaySettingsData>('/eway-settings'), staleTime: 60_000 })
}

/** Settings card: the company's own e-way bill API login. Secrets are never shown back, only "saved". */
export function EwaySettings() {
  const qc = useQueryClient()
  const { data } = useEwaySettings()
  const acc = data?.account ?? null
  const [provider, setProvider] = useState('gstinapi')
  const [f, setF] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  useEffect(() => { if (acc) setProvider(acc.provider) }, [acc?.provider]) // eslint-disable-line react-hooks/exhaustive-deps
  const p = data?.providers.find((x) => x.key === provider)
  const saved = (k: string) => {
    if (!acc || acc.provider !== provider) return false
    if (k === 'password') return acc.password_set
    if (k === 'client_secret') return acc.client_secret_set
    if (k === 'username' || k === 'client_id') return !!acc[k]
    return !!acc.extra?.[k]
  }
  const shown = (k: string) => (acc && acc.provider === provider ? (k === 'username' || k === 'client_id' ? acc[k] : acc.extra?.[k]) : null)
  const save = async () => {
    setBusy(true); setError(null); setResult(null)
    const extra: Record<string, string> = {}
    const body: Record<string, unknown> = { provider }
    Object.entries(f).forEach(([k, v]) => { if (TOP.includes(k)) body[k] = v; else extra[k] = v })
    body.extra = extra
    try {
      const r = await put<{ ok: boolean; message: string }>('/eway-settings', body)
      setResult(r); setF({}); qc.invalidateQueries({ queryKey: ['eway-settings'] })
    } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }
  const remove = async () => {
    try { await api('/eway-settings', { method: 'DELETE' }); setResult(null); setF({}); qc.invalidateQueries({ queryKey: ['eway-settings'] }) } catch (e) { setError(e as ApiError) }
  }
  if (!data) return null
  return (
    <Card className="mt-6 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Truck className="size-5 text-brand-700" />
        <p className="font-semibold">E-way bill API (automatic)</p>
        {acc?.verified_at ? <Badge tone="green">Connected</Badge> : acc ? <Badge tone="amber">Not connected</Badge> : <Badge>Not set up</Badge>}
      </div>
      <p className="mb-4 mt-1 text-sm text-slate-500">Enter your own e-way bill API login once. Then make, cancel and check e-way bills from the bill itself, without opening the portal. Passwords are kept locked (encrypted) and are never shown again.</p>
      <ErrorBox error={error} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Provider" hint={provider === 'test' ? 'Try the full flow safely. No real e-way bill is made.' : provider === 'gstinapi' ? 'Recommended. Only your e-way bill API user is needed.' : 'Needs API access from NIC for your GSTIN.'}>
          <Select value={provider} onChange={(e) => { setProvider(e.target.value); setF({}); setResult(null) }}>
            {data.providers.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </Select>
        </Field>
        {p && Object.entries(p.fields).map(([k, [label, secret, hint]]) => {
          const isSaved = saved(k)
          const ph = isSaved ? (secret ? '•••••••• saved (type to change)' : `${shown(k) ?? ''} (type to change)`) : ''
          return (
            <Field key={k} label={label} hint={hint || undefined} className={k === 'public_key' ? 'md:col-span-2' : undefined}>
              {k === 'public_key'
                ? <textarea rows={3} value={f[k] ?? ''} placeholder={ph || '-----BEGIN PUBLIC KEY-----'} onChange={(e) => setF({ ...f, [k]: e.target.value })} className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-mono text-xs outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100" />
                : <Input type={secret ? 'password' : 'text'} autoComplete="off" value={f[k] ?? ''} placeholder={ph} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}
            </Field>
          )
        })}
      </div>
      {provider === 'gstinapi' && (
        <div className="mt-4 rounded-xl bg-slate-50 p-3 text-[13px] text-slate-700 ring-1 ring-slate-200">
          <p className="mb-1 font-semibold text-slate-900">One-time setup on the e-way bill portal (5 minutes)</p>
          <ol className="list-decimal space-y-0.5 pl-5">
            <li>Log in at ewaybillgst.gov.in with your usual e-way bill login.</li>
            <li>Open <b>Registration &gt; For GSP</b>, click Send OTP and verify it.</li>
            <li>Click <b>Add / New</b>. In GSP Name pick <b>Chartered Information Systems Private Limited</b>.</li>
            <li>Finish the username, set a password with only letters and numbers, click Add.</li>
            <li>Type that username and password above and press Save.</li>
          </ol>
        </div>
      )}
      {result && (
        <p className={`mt-3 flex items-center gap-2 text-sm font-medium ${result.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {result.ok ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />}{result.message}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button loading={busy} onClick={save}><KeyRound className="size-4" /> Save and test login</Button>
        {acc && <Button variant="secondary" onClick={remove}>Remove login</Button>}
      </div>
    </Card>
  )
}

const CANCEL_REASONS = [[1, 'Duplicate'], [2, 'Order cancelled'], [3, 'Data entry mistake'], [4, 'Other']] as const

/** On a bill: make the e-way bill through the API (after a confirm), then cancel or check it. */
export function EwayApiPanel({ v }: { v: any }) {
  const qc = useQueryClient()
  const { data } = useEwaySettings()
  const eway = v.meta?.eway ?? {}
  const log: { at: string; what: string; ok: boolean; message: string }[] = v.meta?.eway_log ?? []
  const [t, setT] = useState({ vehicle_no: eway.vehicle_no ?? '', transporter: eway.transporter ?? '', transporter_id: eway.transporter_id ?? '', distance_km: eway.distance_km ? String(eway.distance_km) : '', lr_no: eway.lr_no ?? '' })
  const [confirm, setConfirm] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [reason, setReason] = useState('2')
  const [remark, setRemark] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<{ message: string } | null>(null)
  const [ok, setOk] = useState('')
  if (!data) return null
  const acc = data.account
  const live = eway.ewb_no && eway.status !== 'CNL'
  const run = async (what: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(what); setError(null); setOk('')
    try { await fn(); setOk(done); qc.invalidateQueries({ queryKey: ['voucher'] }) } catch (e) { setError(e as ApiError); qc.invalidateQueries({ queryKey: ['voucher'] }) } finally { setBusy('') }
  }
  const generate = () => { setConfirm(false); run('gen', () => post(`/vouchers/${v.id}/eway/generate`, { ...t, distance_km: t.distance_km ? Number(t.distance_km) : null }), 'E-way bill made and saved on this bill.') }
  const cancel = () => { setCancelOpen(false); run('cancel', () => post(`/vouchers/${v.id}/eway/cancel`, { reason: Number(reason), remark }), 'E-way bill cancelled.') }
  const status = () => run('status', () => api(`/vouchers/${v.id}/eway/status`), 'Status updated.')

  return (
    <Card className="mx-auto mt-4 max-w-[860px] p-4 text-sm no-print">
      <div className="flex flex-wrap items-center gap-2">
        <Truck className="size-4 text-brand-700" /><p className="font-semibold text-slate-900">E-way bill (automatic)</p>
        {eway.ewb_no && <Badge tone={eway.status === 'CNL' ? 'red' : 'green'}>{eway.status === 'CNL' ? 'Cancelled' : 'Active'}</Badge>}
        {acc?.provider === 'test' && <Badge tone="amber">Test mode</Badge>}
      </div>
      {!acc ? (
        <p className="mt-2 text-slate-600">Make the e-way bill from here with your own API login. <Link to="/settings#eway" className="font-medium text-brand-700 underline">Set up in Settings</Link></p>
      ) : (
        <>
          {eway.ewb_no && (
            <div className="mt-3 grid gap-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200 sm:grid-cols-3">
              <div><p className="text-xs text-slate-500">E-way bill no.</p><p className="num font-semibold text-slate-900">{eway.ewb_no}</p></div>
              <div><p className="text-xs text-slate-500">Made on</p><p className="text-slate-900">{when(eway.ewb_date)}</p></div>
              <div><p className="text-xs text-slate-500">{eway.status === 'CNL' ? 'Cancelled on' : 'Valid till'}</p><p className="text-slate-900">{when(eway.status === 'CNL' ? eway.cancelled_at : eway.valid_upto)}</p></div>
            </div>
          )}
          {!live && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Vehicle no."><Input value={t.vehicle_no} onChange={(e) => setT({ ...t, vehicle_no: e.target.value.toUpperCase() })} placeholder="MH12AB1234" /></Field>
              <Field label="Distance (km)" hint="Leave empty: portal works it out"><Input inputMode="numeric" value={t.distance_km} onChange={(e) => setT({ ...t, distance_km: e.target.value.replace(/\D/g, '') })} /></Field>
              <Field label="Transporter name (optional)"><Input value={t.transporter} onChange={(e) => setT({ ...t, transporter: e.target.value })} /></Field>
              <Field label="Transporter ID (optional)"><Input value={t.transporter_id} onChange={(e) => setT({ ...t, transporter_id: e.target.value.toUpperCase() })} /></Field>
              <Field label="LR / doc no. (optional)"><Input value={t.lr_no} onChange={(e) => setT({ ...t, lr_no: e.target.value })} /></Field>
            </div>
          )}
          {error && (
            <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-700">
              <p className="font-semibold">Could not complete it</p><p>{error.message}</p>
              <p className="mt-1 text-xs text-red-600">Fix it and press the button again. A retry never makes a second e-way bill for this bill.</p>
            </div>
          )}
          {ok && <p className="mt-3 flex items-center gap-2 font-medium text-emerald-700"><CheckCircle2 className="size-4" />{ok}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {!live && <Button loading={busy === 'gen'} onClick={() => setConfirm(true)}><Truck className="size-4" /> {error ? 'Retry: make e-way bill' : 'Make e-way bill'}</Button>}
            {live && <Button variant="secondary" loading={busy === 'status'} onClick={status}><RefreshCw className="size-4" /> Check status</Button>}
            {live && <Button variant="danger" loading={busy === 'cancel'} onClick={() => { setRemark(''); setCancelOpen(true) }}><XCircle className="size-4" /> Cancel e-way bill</Button>}
          </div>
          {log.length > 0 && (
            <details className="mt-3"><summary className="cursor-pointer text-xs text-slate-500">History ({log.length})</summary>
              <ul className="mt-1 space-y-0.5 text-xs">{log.map((l, i) => <li key={i} className={l.ok ? 'text-slate-600' : 'text-red-600'}>{new Date(l.at).toLocaleString('en-IN')}: {l.message}</li>)}</ul>
            </details>
          )}
        </>
      )}
      <Modal open={confirm} onClose={() => setConfirm(false)} title={`Make e-way bill for ${v.number}?`}>
        <p className="text-sm text-slate-600">This sends the bill to the e-way bill system{acc?.provider === 'test' ? ' (test mode: no real e-way bill)' : ''}. Value ₹{Number(v.total).toLocaleString('en-IN')}{t.vehicle_no ? `, vehicle ${t.vehicle_no}` : ''}.</p>
        <div className="mt-5 flex gap-2"><Button variant="secondary" className="flex-1" onClick={() => setConfirm(false)}>Not now</Button><Button className="flex-1" onClick={generate}>Yes, make it</Button></div>
      </Modal>
      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title={`Cancel e-way bill ${eway.ewb_no ?? ''}?`}>
        <p className="text-sm text-slate-600">Allowed within 24 hours of making it, if the goods have not moved.</p>
        <div className="mt-4 grid gap-3">
          <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value)}>{CANCEL_REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
          <Field label="Remark"><Input value={remark} maxLength={50} onChange={(e) => setRemark(e.target.value)} placeholder="e.g. Order cancelled by buyer" /></Field>
        </div>
        <div className="mt-5 flex gap-2"><Button variant="secondary" className="flex-1" onClick={() => setCancelOpen(false)}>Keep it</Button><Button variant="danger" className="flex-1" disabled={!remark.trim()} onClick={cancel}>Yes, cancel</Button></div>
      </Modal>
    </Card>
  )
}

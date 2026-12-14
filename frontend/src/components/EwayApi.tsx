import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, KeyRound, RefreshCw, Truck, XCircle } from 'lucide-react'
import { ApiError, api, post, put } from '../lib/api'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, Select } from './ui'
import { useAuth } from '../lib/auth'

type FieldDef = [label: string, secret: boolean, hint: string]
type Provider = { key: string; label: string; fields: Record<string, FieldDef> }
type Account = { provider: string; gstin: string | null; username: string | null; password_set: boolean; client_id: string | null; client_secret_set: boolean; extra: Record<string, string | null>; verified_at: string | null }
type EwaySettingsData = { account: Account | null; providers: Provider[]; switches?: { eway: boolean; einvoice: boolean } }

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
  const [sw, setSw] = useState({ eway: true, einvoice: false })
  useEffect(() => { if (acc) setProvider(acc.provider) }, [acc?.provider]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (data?.switches) setSw(data.switches) }, [data?.switches?.eway, data?.switches?.einvoice]) // eslint-disable-line react-hooks/exhaustive-deps
  const canEinv = provider === 'gstinapi' || provider === 'test'
  const fieldOn = (k: string) => provider !== 'gstinapi' || (k.startsWith('einv_') ? sw.einvoice : sw.eway)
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
    if (canEinv) { extra.use_eway = sw.eway ? '1' : '0'; extra.use_einvoice = sw.einvoice ? '1' : '0' }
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
        <p className="font-semibold">E-way bill &amp; e-invoice API (automatic)</p>
        {acc?.verified_at ? <Badge tone="green">Connected</Badge> : acc ? <Badge tone="amber">Not connected</Badge> : <Badge>Not set up</Badge>}
      </div>
      <p className="mb-4 mt-1 text-sm text-slate-500">Enter your own API login once. Then make, cancel and check e-way bills and e-invoices from the bill itself, without opening the portal. Passwords are kept locked (encrypted) and are never shown again.</p>
      <ErrorBox error={error} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Provider" hint={provider === 'test' ? 'Try the full flow safely. No real e-way bill is made.' : provider === 'gstinapi' ? 'Recommended. Only your e-way bill API user is needed.' : 'Needs API access from NIC for your GSTIN.'}>
          <Select value={provider} onChange={(e) => { setProvider(e.target.value); setF({}); setResult(null) }}>
            {data.providers.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </Select>
        </Field>
        {canEinv && (
          <div className="md:col-span-2">
            <p className="mb-1.5 text-[13px] font-semibold text-slate-700">What should ClearTally make for you?</p>
            <div className="flex flex-wrap gap-2">
              {([['eway', 'E-way bill', 'For moving goods over ₹50,000'], ['einvoice', 'E-invoice (IRN + QR)', 'For B2B bills, if your turnover is over ₹5 crore']] as const).map(([k, label, hint]) => (
                <label key={k} className={`flex cursor-pointer items-start gap-2.5 rounded-xl px-3.5 py-2.5 ring-1 transition ${sw[k] ? 'bg-brand-50 ring-brand-300' : 'bg-white ring-slate-200 hover:ring-slate-300'}`}>
                  <input type="checkbox" className="mt-0.5 size-4 accent-brand-700" checked={sw[k]} onChange={(e) => setSw({ ...sw, [k]: e.target.checked })} />
                  <span><span className="block text-sm font-semibold text-slate-900">{label}</span><span className="block text-xs text-slate-500">{hint}</span></span>
                </label>
              ))}
            </div>
            {sw.eway && sw.einvoice && <p className="mt-1.5 text-xs text-slate-500">Both on: one click on the bill makes the e-invoice and the e-way bill together.</p>}
          </div>
        )}
        {p && Object.entries(p.fields).filter(([k]) => fieldOn(k)).map(([k, [label, secret, hint]]) => {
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
      {provider === 'gstinapi' && sw.einvoice && (
        <div className="mt-4 rounded-xl bg-slate-50 p-3 text-[13px] text-slate-700 ring-1 ring-slate-200">
          <p className="mb-1 font-semibold text-slate-900">One-time setup on the e-invoice portal (5 minutes)</p>
          <ol className="list-decimal space-y-0.5 pl-5">
            <li>Log in at einvoice1.gst.gov.in with your GST login.</li>
            <li>Open <b>API Registration &gt; User Credentials &gt; Create API User</b>, choose <b>Through GSP</b>, verify the OTP.</li>
            <li>In GSP pick <b>Chartered Information Systems Private Limited</b>, set a username and password, and submit.</li>
            <li>Type that username and password above and press Save.</li>
          </ol>
        </div>
      )}
      {provider === 'gstinapi' && sw.eway && (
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

type Act = 'eway' | 'einv' | 'both' | 'irn-eway'
const ACT_TEXT: Record<Act, [string, string]> = {
  eway: ['Make e-way bill', 'E-way bill made and saved on this bill.'],
  einv: ['Make e-invoice', 'E-invoice made: IRN and QR are on the bill now.'],
  both: ['Make e-invoice + e-way bill', 'E-invoice and e-way bill made and saved on this bill.'],
  'irn-eway': ['Make e-way bill', 'E-way bill made from the e-invoice and saved on this bill.'],
}

/** On a bill: make the e-invoice and/or e-way bill through the API (after a confirm), then cancel or check them. */
export function EwayApiPanel({ v }: { v: any }) {
  const qc = useQueryClient()
  const { data } = useEwaySettings()
  const eway = v.meta?.eway ?? {}
  const einv = v.meta?.einvoice ?? {}
  const log: { at: string; what: string; ok: boolean; message: string }[] = v.meta?.eway_log ?? []
  const [t, setT] = useState({ vehicle_no: eway.vehicle_no ?? '', transporter: eway.transporter ?? '', transporter_id: eway.transporter_id ?? '', distance_km: eway.distance_km ? String(eway.distance_km) : '', lr_no: eway.lr_no ?? '' })
  const [confirm, setConfirm] = useState<Act | null>(null)
  const [cancelOpen, setCancelOpen] = useState<'eway' | 'einv' | null>(null)
  const [reason, setReason] = useState('2')
  const [remark, setRemark] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<{ message: string } | null>(null)
  const [ok, setOk] = useState('')
  const { company } = useAuth()
  const fromPin = String((company as any)?.pincode ?? '').replace(/\D/g, '')
  const toPin = String(v.meta?.ship_to?.pincode || v.party?.pincode || '').replace(/\D/g, '')
  const dist = useQuery({ queryKey: ['distance', fromPin, toPin], queryFn: () => api<{ km: number | null }>('/distance', { query: { from: fromPin, to: toPin } }), enabled: fromPin.length === 6 && toPin.length === 6, staleTime: Infinity })
  const km = dist.data?.km
  // our km is only a rough guess: the portal's own PIN-to-PIN figure is often far off it (e.g. 1456 vs 1835), so
  // send 0 and let the portal fill the exact one. A bill that got our guess saved earlier is cleared here.
  useEffect(() => { if (km && eway.distance_from !== 'portal') setT((p) => (p.distance_km === String(km) ? { ...p, distance_km: '' } : p)) }, [km, eway.distance_from])
  const trans = useQuery({ queryKey: ['eway-transporters'], queryFn: () => api<{ name: string; id: string; vehicle_no: string }[]>('/eway-transporters'), staleTime: 60_000 })
  const pickTransporter = (name: string) => {
    const hit = trans.data?.find((x) => x.name.toLowerCase() === name.trim().toLowerCase())
    setT((p) => ({ ...p, transporter: name, transporter_id: hit && !p.transporter_id ? hit.id : p.transporter_id }))
  }
  if (!data) return null
  const acc = data.account
  const sw = data.switches ?? { eway: true, einvoice: false }
  const b2b = ['sales', 'credit_note', 'debit_note'].includes(v.type) && !!(v.party_gstin || v.party?.gstin)
  const einvOn = sw.einvoice && b2b && !!acc && ['gstinapi', 'test'].includes(acc.provider)
  const irnLive = !!einv.irn && einv.status !== 'CNL'
  const live = eway.ewb_no && eway.status !== 'CNL'
  const showEway = sw.eway && v.type !== 'quotation'
  const hasTransport = !!(t.vehicle_no || t.transporter_id)
  const run = async (what: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(what); setError(null); setOk('')
    try { await fn(); setOk(done); qc.invalidateQueries({ queryKey: ['voucher'] }) } catch (e) { setError(e as ApiError); qc.invalidateQueries({ queryKey: ['voucher'] }) } finally { setBusy('') }
  }
  const body = () => ({ ...t, distance_km: t.distance_km ? Number(t.distance_km) : null })
  const go = (a: Act) => {
    setConfirm(null)
    const call = a === 'eway' ? () => post(`/vouchers/${v.id}/eway/generate`, body())
      : a === 'irn-eway' ? () => post(`/vouchers/${v.id}/eway/from-irn`, body())
        : () => post(`/vouchers/${v.id}/einvoice/generate`, { ...body(), with_eway: a === 'both' })
    run(a, call, ACT_TEXT[a][1])
  }
  const cancel = () => {
    const which = cancelOpen; setCancelOpen(null)
    run('cancel', () => post(`/vouchers/${v.id}/${which === 'einv' ? 'einvoice' : 'eway'}/cancel`, { reason: Number(reason), remark }), which === 'einv' ? 'E-invoice cancelled.' : 'E-way bill cancelled.')
  }
  const status = () => run('status', () => api(`/vouchers/${v.id}/eway/status`), 'Status updated.')
  const sync = () => run('sync', () => post(`/vouchers/${v.id}/einvoice/sync`, {}), 'E-invoice details brought from the portal and saved.')
  const canSync = einvOn && acc?.provider === 'gstinapi'
  const actions: Act[] = einvOn
    ? (!irnLive ? (showEway && !live ? ['both', 'einv'] : ['einv']) : (showEway && !live ? ['irn-eway'] : []))
    : (showEway && !live ? ['eway'] : [])
  const needsTransport = (a: Act) => a !== 'einv' && !hasTransport && a !== 'eway'
  const title = einvOn ? (showEway ? 'E-invoice & e-way bill (automatic)' : 'E-invoice (automatic)') : 'E-way bill (automatic)'

  if (acc && !einvOn && !showEway) return null
  return (
    <Card className="mx-auto mt-4 max-w-[860px] p-4 text-sm no-print">
      <div className="flex flex-wrap items-center gap-2">
        <Truck className="size-4 text-brand-700" /><p className="font-semibold text-slate-900">{title}</p>
        {einv.irn && <Badge tone={einv.status === 'CNL' ? 'red' : 'green'}>{einv.status === 'CNL' ? 'IRN cancelled' : 'IRN active'}</Badge>}
        {eway.ewb_no && <Badge tone={eway.status === 'CNL' ? 'red' : 'green'}>{eway.status === 'CNL' ? 'E-way cancelled' : 'E-way active'}</Badge>}
        {acc?.provider === 'test' && <Badge tone="amber">Test mode</Badge>}
      </div>
      {!acc ? (
        <p className="mt-2 text-slate-600">Make the e-way bill and e-invoice from here with your own API login. <Link to="/settings#eway" className="font-medium text-brand-700 underline">Set up in Settings</Link></p>
      ) : (
        <>
          {einv.irn && (
            <div className="mt-3 grid gap-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200 sm:grid-cols-3">
              <div className="min-w-0 sm:col-span-1"><p className="text-xs text-slate-500">IRN</p><p className="truncate font-mono text-xs text-slate-900" title={einv.irn}>{einv.irn}</p></div>
              <div><p className="text-xs text-slate-500">Ack no.</p><p className="num font-semibold text-slate-900">{einv.ack_no ?? '-'}</p></div>
              <div><p className="text-xs text-slate-500">{einv.status === 'CNL' ? 'Cancelled on' : 'Ack date'}</p><p className="text-slate-900">{when(einv.status === 'CNL' ? einv.cancelled_at : einv.ack_date)}</p></div>
            </div>
          )}
          {eway.ewb_no && (
            <div className="mt-3 grid gap-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200 sm:grid-cols-3">
              <div><p className="text-xs text-slate-500">E-way bill no.</p><p className="num font-semibold text-slate-900">{eway.ewb_no}</p></div>
              <div><p className="text-xs text-slate-500">Made on</p><p className="text-slate-900">{when(eway.ewb_date)}</p></div>
              <div><p className="text-xs text-slate-500">{eway.status === 'CNL' ? 'Cancelled on' : 'Valid till'}</p><p className="text-slate-900">{when(eway.status === 'CNL' ? eway.cancelled_at : eway.valid_upto)}</p></div>
              {!!eway.distance_km && <p className="text-xs text-slate-500 sm:col-span-3">Distance: {eway.distance_km} km{eway.distance_from === 'portal' ? ' (as worked out by the portal)' : ''}</p>}
            </div>
          )}
          {showEway && !live && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Vehicle no."><Input value={t.vehicle_no} onChange={(e) => setT({ ...t, vehicle_no: e.target.value.toUpperCase() })} placeholder="MH12AB1234" /></Field>
              <Field label="Distance (km)" hint={t.distance_km ? 'The portal refuses a km more than 10% above its own PIN-to-PIN figure. Leave empty to use the portal\'s exact km.'
                : `Leave empty: the portal fills its exact PIN-to-PIN km${km ? ` (rough guess about ${km} km)` : ''}. Type a km only if your route is different.`}>
                <Input inputMode="numeric" value={t.distance_km} placeholder="Auto (from portal)" onChange={(e) => setT({ ...t, distance_km: e.target.value.replace(/\D/g, '').slice(0, 4) })} /></Field>
              <Field label="Transporter name (optional)" hint={trans.data?.length ? 'Start typing: transporters from earlier bills show up.' : undefined}>
                <Input list="eway-transporters" value={t.transporter} onChange={(e) => pickTransporter(e.target.value)} />
                <datalist id="eway-transporters">{(trans.data ?? []).map((x) => <option key={x.name} value={x.name}>{x.id}</option>)}</datalist></Field>
              <Field label="Transporter ID (optional)"><Input value={t.transporter_id} onChange={(e) => setT({ ...t, transporter_id: e.target.value.toUpperCase() })} /></Field>
              <Field label="LR / doc no. (optional)"><Input value={t.lr_no} onChange={(e) => setT({ ...t, lr_no: e.target.value })} /></Field>
            </div>
          )}
          {error && (
            <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-700">
              <p className="font-semibold">Could not complete it</p><p>{error.message}</p>
              <p className="mt-1 text-xs text-red-600">Fix it and press the button again. A retry never makes a second one for this bill.</p>
            </div>
          )}
          {ok && <p className="mt-3 flex items-center gap-2 font-medium text-emerald-700"><CheckCircle2 className="size-4" />{ok}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {actions.map((a, i) => (
              <Button key={a} variant={i === 0 ? 'primary' : 'secondary'} loading={busy === a} disabled={busy !== '' && busy !== a}
                onClick={() => needsTransport(a) ? setError({ message: 'Enter the vehicle no. or the transporter ID for the e-way bill.' }) : setConfirm(a)}>
                <Truck className="size-4" /> {error && busy === '' && i === 0 ? `Retry: ${ACT_TEXT[a][0].toLowerCase()}` : ACT_TEXT[a][0]}
              </Button>
            ))}
            {live && <Button variant="secondary" loading={busy === 'status'} onClick={status}><RefreshCw className="size-4" /> Check e-way status</Button>}
            {live && !irnLive && <Button variant="danger" loading={busy === 'cancel'} onClick={() => { setRemark(''); setCancelOpen('eway') }}><XCircle className="size-4" /> Cancel e-way bill</Button>}
            {live && irnLive && <Button variant="secondary" loading={busy === 'cancel'} onClick={() => { setRemark(''); setCancelOpen('eway') }}><XCircle className="size-4" /> Cancel e-way bill only</Button>}
            {canSync && einv.irn && !einv.signed_qr && <Button variant="secondary" loading={busy === 'sync'} onClick={sync}><RefreshCw className="size-4" /> Get QR from portal</Button>}
            {irnLive && <Button variant="danger" loading={busy === 'cancel'} onClick={() => { setRemark(''); setCancelOpen('einv') }}><XCircle className="size-4" /> Cancel e-invoice</Button>}
          </div>
          {canSync && !einv.irn && (
            <button type="button" disabled={busy !== ''} onClick={sync} className="mt-2 text-xs font-medium text-brand-700 underline disabled:opacity-50">
              {busy === 'sync' ? 'Checking the portal…' : 'Already made on the portal? Get the IRN and QR here'}
            </button>
          )}
          {log.length > 0 && (
            <details className="mt-3"><summary className="cursor-pointer text-xs text-slate-500">History ({log.length})</summary>
              <ul className="mt-1 space-y-0.5 text-xs">{log.map((l, i) => <li key={i} className={l.ok ? 'text-slate-600' : 'text-red-600'}>{new Date(l.at).toLocaleString('en-IN')}: {l.message}</li>)}</ul>
            </details>
          )}
        </>
      )}
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm ? `${ACT_TEXT[confirm][0]} for ${v.number}?` : ''}>
        <p className="text-sm text-slate-600">This sends the bill to the government {confirm === 'einv' ? 'e-invoice' : confirm === 'both' ? 'e-invoice and e-way bill' : 'e-way bill'} system{acc?.provider === 'test' ? ' (test mode: nothing real is made)' : ''}. Value ₹{Number(v.total).toLocaleString('en-IN')}{confirm !== 'einv' && t.vehicle_no ? `, vehicle ${t.vehicle_no}` : ''}.</p>
        {confirm && confirm !== 'eway' && confirm !== 'irn-eway' && <p className="mt-2 text-xs text-slate-500">After the IRN is made, the bill amounts should not be changed. Cancel within 24 hours if needed.</p>}
        <div className="mt-5 flex gap-2"><Button variant="secondary" className="flex-1" onClick={() => setConfirm(null)}>Not now</Button><Button className="flex-1" onClick={() => confirm && go(confirm)}>Yes, make it</Button></div>
      </Modal>
      <Modal open={!!cancelOpen} onClose={() => setCancelOpen(null)} title={cancelOpen === 'einv' ? 'Cancel e-invoice (IRN)?' : `Cancel e-way bill ${eway.ewb_no ?? ''}?`}>
        <p className="text-sm text-slate-600">{cancelOpen === 'einv' ? 'Allowed within 24 hours of making it. Its e-way bill is cancelled too.' : 'Allowed within 24 hours of making it, if the goods have not moved.'}</p>
        <div className="mt-4 grid gap-3">
          <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value)}>{CANCEL_REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
          <Field label="Remark"><Input value={remark} maxLength={50} onChange={(e) => setRemark(e.target.value)} placeholder="e.g. Order cancelled by buyer" /></Field>
        </div>
        <div className="mt-5 flex gap-2"><Button variant="secondary" className="flex-1" onClick={() => setCancelOpen(null)}>Keep it</Button><Button variant="danger" className="flex-1" disabled={!remark.trim()} onClick={cancel}>Yes, cancel</Button></div>
      </Modal>
    </Card>
  )
}

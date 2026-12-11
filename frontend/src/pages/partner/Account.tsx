import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, Camera, FileDown, FileText, Landmark, Loader2, ScanText, ShieldCheck, Upload } from 'lucide-react'
import { ApiError, api, post, put, upload } from '../../lib/api'
import { date } from '../../lib/format'
import { useStates } from '../../lib/hooks'
import { Badge, Button, Card, ErrorBox, Field, Input, PageHeader, Select, Spinner, cx } from '../../components/ui'
import { PasswordSettings } from '../Settings'
import { StatusBadge, actionLabel, openFile, useFileUrl, usePartnerMe, when } from './common'

function FilePick({ label, accept, file, onFile, has, viewPath, hint }: { label: string; accept: string; file: File | null; onFile: (f: File | null) => void; has?: boolean; viewPath?: string; hint?: string }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div>
      <span className="mb-1.5 block text-[13px] font-semibold text-slate-700">{label}</span>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-3">
        <input ref={ref} type="file" accept={accept} className="hidden" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
        <Button type="button" variant="secondary" onClick={() => ref.current?.click()}><Upload className="size-4" /> {file || has ? 'Change' : 'Choose file'}</Button>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-slate-600">{file ? file.name : has ? 'Uploaded' : 'No file chosen'}</span>
        {has && !file && viewPath && <button type="button" onClick={() => openFile(viewPath)} className="text-[12.5px] font-semibold text-brand-700 hover:underline">View</button>}
      </div>
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </div>
  )
}

function Step({ n, title, status, children }: { n: number; title: string; status: ReactNode; children: ReactNode }) {
  return (
    <Card className="p-5 md:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3"><span className="flex size-8 items-center justify-center rounded-full bg-brand-800 text-sm font-bold text-white">{n}</span><h2 className="text-lg font-bold">{title}</h2></div>
        {status}
      </div>
      {children}
    </Card>
  )
}

/** Reads account number and IFSC from a cheque / passbook photo, in the browser (free, nothing is sent out). */
async function ocrBank(file: File): Promise<{ account?: string; ifsc?: string; text: string }> {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng', 1, { workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr', gzip: true })
  try {
    const { data } = await worker.recognize(file)
    const text = data.text.toUpperCase()
    const ifsc = text.replace(/[ ]/g, '').match(/[A-Z]{4}0[A-Z0-9]{6}/)?.[0]
    const nums = (text.replace(/[ -]/g, '').match(/\d{9,18}/g) ?? []).filter((x) => !/^(\d)\1+$/.test(x))
    const account = nums.sort((a, b) => b.length - a.length)[0]
    return { account, ifsc, text }
  } finally { await worker.terminate() }
}

export function KycBank() {
  const qc = useQueryClient()
  const { data: me, error } = usePartnerMe()
  const p = me?.partner
  const photo = useFileUrl(p?.has_photo ? `/partner/files/photo?v=${p.kyc_submitted_at ?? ''}` : null)
  const [k, setK] = useState<{ photo: File | null; pan_doc: File | null; aadhaar_doc: File | null; aadhaar_last4: string; consent: boolean }>({ photo: null, pan_doc: null, aadhaar_doc: null, aadhaar_last4: '', consent: false })
  const [b, setB] = useState<{ bank_holder: string; bank_account: string; bank_ifsc: string; bank_name: string; bank_branch: string; bank_doc: File | null } | null>(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState<{ k?: ApiError; b?: ApiError }>({})
  const [ocr, setOcr] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [edit, setEdit] = useState({ k: false, b: false })
  if (!me) return error ? <ErrorBox error={error} /> : <Spinner />
  const bank = b ?? { bank_holder: p.bank_holder ?? p.name, bank_account: '', bank_ifsc: p.bank_ifsc ?? '', bank_name: p.bank_name ?? '', bank_branch: p.bank_branch ?? '', bank_doc: null }
  const setBank = (v: Partial<typeof bank>) => setB({ ...bank, ...v })
  const kycLocked = p.kyc_status === 'approved'
  const refresh = () => { qc.invalidateQueries({ queryKey: ['partner-me'] }) }

  const ifscLookup = async (code: string) => {
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(code)) return
    try { const r = await api(`/ifsc/${code}`); setB((x) => ({ ...(x ?? bank), bank_ifsc: code, bank_name: r.bank ?? '', bank_branch: [r.branch, r.city].filter(Boolean).join(', ') })) } catch { /* user can type */ }
  }

  const saveKyc = async (e: FormEvent) => {
    e.preventDefault(); setBusy('k'); setErr({})
    const fd = new FormData()
    if (k.photo) fd.append('photo', k.photo)
    if (k.pan_doc) fd.append('pan_doc', k.pan_doc)
    if (k.aadhaar_doc) fd.append('aadhaar_doc', k.aadhaar_doc)
    fd.append('aadhaar_last4', k.aadhaar_last4); fd.append('consent', k.consent ? '1' : '')
    try { await upload('/partner/kyc', fd); setEdit({ ...edit, k: false }); setK({ photo: null, pan_doc: null, aadhaar_doc: null, aadhaar_last4: '', consent: false }); setPreview(null); refresh() } catch (x) { setErr({ k: x as ApiError }) } finally { setBusy('') }
  }
  const saveBank = async (e: FormEvent) => {
    e.preventDefault(); setBusy('b'); setErr({})
    const fd = new FormData()
    Object.entries(bank).forEach(([key, v]) => { if (v instanceof File) fd.append(key, v); else if (v !== null) fd.append(key, String(v)) })
    try { await upload('/partner/bank', fd); setEdit({ ...edit, b: false }); setB(null); refresh() } catch (x) { setErr({ b: x as ApiError }) } finally { setBusy('') }
  }
  const readCheque = async (f: File | null) => {
    setBank({ bank_doc: f })
    if (!f || !f.type.startsWith('image/')) { setOcr(f ? 'Auto-read works on photos (JPG/PNG). Please type the details.' : ''); return }
    setOcr('reading')
    try {
      const r = await ocrBank(f)
      setB((x) => ({ ...(x ?? bank), bank_doc: f, ...(r.account ? { bank_account: r.account } : {}), ...(r.ifsc ? { bank_ifsc: r.ifsc } : {}) }))
      if (r.ifsc) ifscLookup(r.ifsc)
      setOcr(r.account || r.ifsc ? 'Details read from the photo. Please check them before saving.' : 'Could not read the details clearly. Please type them.')
    } catch { setOcr('Could not read the photo. Please type the details.') }
  }

  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader title="KYC & Bank Details" subtitle="Your account is activated after ClearTally verifies these. Your documents are stored privately and seen only by ClearTally admin." />
      <Step n={1} title="Photo, PAN and Aadhaar" status={<StatusBadge s={p.kyc_status} />}>
        {p.kyc_status === 'rejected' && p.kyc_note && <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">Rejected: {p.kyc_note}. Please upload again.</p>}
        {p.kyc_status === 'submitted' && !edit.k ? (
          <div className="flex flex-wrap items-center gap-4">{photo && <img src={photo} className="size-20 rounded-2xl object-cover ring-1 ring-slate-200" alt="" />}<p className="flex-1 text-sm text-slate-600">Documents received. ClearTally will check them, usually within 1 working day. You will get a notification.</p><Button variant="secondary" onClick={() => setEdit({ ...edit, k: true })}>Upload again</Button></div>
        ) : kycLocked ? (
          <div className="flex flex-wrap items-center gap-4">
            {photo && <img src={photo} className="size-24 rounded-2xl object-cover ring-1 ring-slate-200" alt="Partner" />}
            <dl className="grid flex-1 grid-cols-2 gap-3 text-sm">
              <div><dt className="text-xs text-slate-500">PAN</dt><dd className="font-semibold">{p.pan_masked}</dd></div>
              <div><dt className="text-xs text-slate-500">Aadhaar</dt><dd className="font-semibold">XXXX XXXX {p.aadhaar_last4}</dd></div>
              <div><dt className="text-xs text-slate-500">Verified by</dt><dd className="font-semibold">ClearTally (document check)</dd></div>
              <div><dt className="text-xs text-slate-500">Status</dt><dd className="flex items-center gap-1 font-semibold text-emerald-700"><BadgeCheck className="size-4" /> Approved</dd></div>
            </dl>
          </div>
        ) : (
          <form onSubmit={saveKyc} className="space-y-4">
            <ErrorBox error={err.k && !Object.keys(err.k.errors ?? {}).length ? err.k : null} />
            <div className="grid gap-4 md:grid-cols-[auto_1fr]">
              <div className="flex flex-col items-center gap-2">
                <div className="flex size-28 items-center justify-center overflow-hidden rounded-2xl bg-slate-100 ring-1 ring-slate-200">
                  {preview || photo ? <img src={preview ?? photo!} className="size-full object-cover" alt="" /> : <Camera className="size-8 text-slate-400" />}
                </div>
                <label className="cursor-pointer text-[13px] font-semibold text-brand-700 hover:underline">
                  {p.has_photo || k.photo ? 'Change photo' : 'Upload photo'}
                  <input type="file" accept="image/*" capture="user" className="hidden" onChange={(e) => { const f = e.target.files?.[0] ?? null; setK({ ...k, photo: f }); setPreview(f ? URL.createObjectURL(f) : null) }} />
                </label>
                {err.k?.field('photo') && <span className="text-xs text-red-600">{err.k.field('photo')}</span>}
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div><FilePick label="PAN card" accept="image/*,.pdf" file={k.pan_doc} onFile={(f) => setK({ ...k, pan_doc: f })} has={p.has_pan_doc} viewPath="/partner/files/pan" hint={`PAN given at sign-up: ${p.pan_masked}`} />{err.k?.field('pan_doc') && <span className="text-xs text-red-600">{err.k.field('pan_doc')}</span>}</div>
                <div><FilePick label="Aadhaar card" accept="image/*,.pdf" file={k.aadhaar_doc} onFile={(f) => setK({ ...k, aadhaar_doc: f })} has={p.has_aadhaar_doc} viewPath="/partner/files/aadhaar" hint="Masked Aadhaar (first 8 digits hidden) is best." />{err.k?.field('aadhaar_doc') && <span className="text-xs text-red-600">{err.k.field('aadhaar_doc')}</span>}</div>
                <Field label="Last 4 digits of Aadhaar" hint="We store only these 4 digits, never the full number." error={err.k?.field('aadhaar_last4')}><Input value={k.aadhaar_last4} onChange={(e) => setK({ ...k, aadhaar_last4: e.target.value.replace(/\D/g, '').slice(0, 4) })} inputMode="numeric" placeholder="1234" required /></Field>
              </div>
            </div>
            <label className="flex items-start gap-2 text-[13px] text-slate-700"><input type="checkbox" className="mt-0.5 size-4 accent-brand-800" checked={k.consent} onChange={(e) => setK({ ...k, consent: e.target.checked })} /> I give my consent to ClearTally to verify my identity using these documents. The documents are mine and correct.</label>
            {err.k?.field('consent') && <p className="text-xs text-red-600">{err.k.field('consent')}</p>}
            <Button loading={busy === 'k'}><ShieldCheck className="size-4" /> {p.kyc_status === 'submitted' ? 'Upload again' : 'Submit for verification'}</Button>
          </form>
        )}
      </Step>

      <Step n={2} title="Bank account" status={<StatusBadge s={p.bank_status} />}>
        {p.bank_account_masked && <div className="mb-4 flex items-center gap-3 rounded-xl bg-slate-50 p-3 text-sm ring-1 ring-slate-200"><Landmark className="size-5 text-brand-700" /><span><b>{p.bank_name}</b> {p.bank_account_masked} · {p.bank_ifsc}<span className="block text-xs text-slate-500">{p.bank_holder}{p.bank_branch ? ` · ${p.bank_branch}` : ''}</span></span></div>}
        {p.bank_status === 'submitted' && !edit.b ? <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-slate-600">Bank details received. ClearTally will verify them.</p><Button variant="secondary" onClick={() => setEdit({ ...edit, b: true })}>Change details</Button></div> : p.bank_status === 'verified' ? <p className="flex items-center gap-1.5 text-sm text-emerald-700"><BadgeCheck className="size-4" /> Verified. Withdrawals are paid to this account. To change it, contact support.</p> : (
          <form onSubmit={saveBank} className="space-y-4">
            <ErrorBox error={err.b && !Object.keys(err.b.errors ?? {}).length ? err.b : null} />
            <div>
              <FilePick label="Cancelled cheque or passbook first page" accept="image/*,.pdf" file={bank.bank_doc} onFile={readCheque} has={p.has_bank_doc} viewPath="/partner/files/bank" hint="Upload a clear photo: we read the account number and IFSC from it." />
              {err.b?.field('bank_doc') && <span className="text-xs text-red-600">{err.b.field('bank_doc')}</span>}
              {ocr && <p className={cx('mt-2 flex items-center gap-1.5 text-[12.5px]', ocr === 'reading' ? 'text-brand-700' : 'text-slate-600')}>{ocr === 'reading' ? <><Loader2 className="size-3.5 animate-spin" /> Reading the details from the photo…</> : <><ScanText className="size-3.5" /> {ocr}</>}</p>}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Account holder name" error={err.b?.field('bank_holder')}><Input value={bank.bank_holder} onChange={(e) => setBank({ bank_holder: e.target.value })} required /></Field>
              <Field label="Account number" error={err.b?.field('bank_account')}><Input value={bank.bank_account} onChange={(e) => setBank({ bank_account: e.target.value.replace(/\D/g, '').slice(0, 18) })} inputMode="numeric" required /></Field>
              <Field label="IFSC code" error={err.b?.field('bank_ifsc')}><Input value={bank.bank_ifsc} onChange={(e) => { const v = e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 11); setBank({ bank_ifsc: v }); if (v.length === 11) ifscLookup(v) }} className="font-mono tracking-wider" placeholder="SBIN0001234" required /></Field>
              <Field label="Bank name" error={err.b?.field('bank_name')}><Input value={bank.bank_name} onChange={(e) => setBank({ bank_name: e.target.value })} required /></Field>
              <Field label="Branch" className="md:col-span-2"><Input value={bank.bank_branch} onChange={(e) => setBank({ bank_branch: e.target.value })} /></Field>
            </div>
            <Button loading={busy === 'b'}><Landmark className="size-4" /> Save bank details</Button>
          </form>
        )}
      </Step>
      <p className="text-xs text-slate-500">ClearTally verifies your documents and bank proof by hand. We never ask for your Aadhaar OTP or full Aadhaar number.</p>
    </div>
  )
}

export function PartnerProfile() {
  const qc = useQueryClient()
  const { data: me } = usePartnerMe()
  const { data: states = [] } = useStates()
  const { data: activity } = useQuery({ queryKey: ['partner-activity'], queryFn: () => api<any[]>('/partner/activity') })
  const [f, setF] = useState<Record<string, string> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const photo = useFileUrl(me?.partner?.has_photo ? '/partner/files/photo' : null)
  if (!me) return <Spinner />
  const p = me.partner
  const form = f ?? { firm_name: p.firm_name ?? '', address: p.address ?? '', city: p.city ?? '', state_code: p.state_code ?? '', pincode: p.pincode ?? '' }
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try { await put('/partner/profile', form); setF(null); qc.invalidateQueries({ queryKey: ['partner-me'] }) } catch (x) { setError(x as ApiError) } finally { setBusy(false) }
  }
  const toggle2fa = async () => { await put('/partner/profile', { two_factor: !p.two_factor }); qc.invalidateQueries({ queryKey: ['partner-me'] }) }
  const logins = (activity ?? []).filter((a) => a.action === 'login' || a.action === 'login_failed')
  const other = (activity ?? []).filter((a) => a.action !== 'login' && a.action !== 'login_failed')
  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader title="Partner Profile" />
      <Card className="flex flex-wrap items-center gap-4 p-5">
        {photo ? <img src={photo} className="size-20 rounded-2xl object-cover" alt="" /> : <span className="flex size-20 items-center justify-center rounded-2xl bg-brand-800 text-2xl font-bold text-white">{p.name[0]}</span>}
        <div className="min-w-0 flex-1">
          <p className="text-xl font-bold">{p.name}</p>
          <p className="text-sm text-slate-500">{p.firm_name ? `${p.firm_name} · ` : ''}Partner ID <b>{p.code}</b> · joined {date(p.created_at?.slice(0, 10))}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5"><StatusBadge s={p.status} /><Badge tone={p.kyc_status === 'approved' ? 'green' : 'amber'}>KYC {p.kyc_status === 'approved' ? 'approved' : 'pending'}</Badge>{p.email_verified_at && <Badge tone="green">Email verified</Badge>}</div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm"><dt className="text-slate-500">Mobile</dt><dd>{p.mobile}</dd><dt className="text-slate-500">Email</dt><dd>{p.email}</dd><dt className="text-slate-500">PAN</dt><dd>{p.pan_masked}</dd></dl>
      </Card>
      <Card className="p-5">
        <h2 className="mb-3 font-bold">Address</h2>
        <form onSubmit={save} className="grid gap-4 md:grid-cols-2">
          <ErrorBox error={error} />
          <Field label="Firm / business name" className="md:col-span-2"><Input value={form.firm_name} onChange={(e) => setF({ ...form, firm_name: e.target.value })} /></Field>
          <Field label="Address" className="md:col-span-2"><Input value={form.address} onChange={(e) => setF({ ...form, address: e.target.value })} required /></Field>
          <Field label="City"><Input value={form.city} onChange={(e) => setF({ ...form, city: e.target.value })} required /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="State"><Select value={form.state_code} onChange={(e) => setF({ ...form, state_code: e.target.value })}>{states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</Select></Field>
            <Field label="PIN code"><Input value={form.pincode} onChange={(e) => setF({ ...form, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></Field>
          </div>
          <div><Button loading={busy} disabled={!f}>Save</Button></div>
        </form>
        <p className="mt-3 text-xs text-slate-500">Name, mobile, email and PAN are tied to your KYC. To change them, contact support.</p>
      </Card>
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div><h2 className="font-bold">2-step login</h2><p className="text-sm text-slate-500">Ask for a 6-digit code on email every time you log in.</p></div>
        <button onClick={toggle2fa} className={cx('relative h-7 w-12 rounded-full transition', p.two_factor ? 'bg-emerald-500' : 'bg-slate-300')} aria-label="2-step login"><span className={cx('absolute top-1 size-5 rounded-full bg-white shadow transition', p.two_factor ? 'left-6' : 'left-1')} /></button>
      </Card>
      <Card className="p-5"><h2 className="mb-3 font-bold">Change password</h2><PasswordSettings /></Card>
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card className="p-5"><h2 className="mb-2 font-bold">Login history</h2>
          <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto text-[12.5px]">{logins.length === 0 ? <li className="py-3 text-slate-500">No logins yet.</li> : logins.map((a, i) => <li key={i} className="py-2"><span className={cx('font-semibold', a.action === 'login_failed' && 'text-red-600')}>{actionLabel(a.action)}</span> · {when(a.created_at)}<span className="block truncate text-[11px] text-slate-500">{a.ip} · {a.user_agent}</span></li>)}</ul>
        </Card>
        <Card className="p-5"><h2 className="mb-2 font-bold">Activity log</h2>
          <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto text-[12.5px]">{other.length === 0 ? <li className="py-3 text-slate-500">No activity yet.</li> : other.map((a, i) => <li key={i} className="py-2"><b>{actionLabel(a.action)}</b>{a.details ? ` · ${a.details}` : ''}<span className="block text-[11px] text-slate-500">{when(a.created_at)}</span></li>)}</ul>
        </Card>
      </div>
    </div>
  )
}

type LegalDoc = { id: number; key: string; title: string; version: number; body: string; updated_at: string; accepted_at: string | null }

export function printAgreement(d: { title: string; version: number; body: string }, partner?: { name: string; code: string }, acceptedAt?: string | null) {
  const w = window.open('', '_blank')
  if (!w) return
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
  w.document.write(`<!doctype html><html><head><title>ClearTally ${esc(d.title)} v${d.version}</title><style>@page{size:A4;margin:18mm}body{font-family:Segoe UI,Arial,sans-serif;font-size:12.5px;line-height:1.6;color:#0f172a}h1{color:#12245a;font-size:20px;margin:0}p.m{color:#64748b;margin:2px 0 16px}pre{white-space:pre-wrap;font-family:inherit}.s{margin-top:30px;border-top:1px solid #cbd5e1;padding-top:10px;font-size:11.5px;color:#334155}</style></head><body>
  <h1>ClearTally · ${esc(d.title)}</h1><p class="m">Version ${d.version}</p><pre>${esc(d.body)}</pre>
  ${partner ? `<div class="s">Partner: <b>${esc(partner.name)}</b> (${esc(partner.code)})${acceptedAt ? `<br>Accepted electronically on ${new Date(acceptedAt).toLocaleString('en-IN')}` : ''}</div>` : ''}
  <script>setTimeout(()=>print(),300)</script></body></html>`)
  w.document.close()
}

export function Terms() {
  const qc = useQueryClient()
  const { data: me } = usePartnerMe()
  const { data } = useQuery({ queryKey: ['partner-legal'], queryFn: () => api<{ documents: LegalDoc[]; pending: number[]; history: any[] }>('/partner/legal') })
  const [open, setOpen] = useState<number | null>(null)
  const [ticked, setTicked] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  if (!data) return <Spinner />
  const accept = async () => {
    setBusy(true); setError(null)
    try { await post('/partner/legal/accept', { accepted: data.pending }); setTicked([]); qc.invalidateQueries({ queryKey: ['partner-legal'] }); qc.invalidateQueries({ queryKey: ['partner-me'] }) } catch (x) { setError(x as ApiError) } finally { setBusy(false) }
  }
  const p = me?.partner
  return (
    <div className="max-w-4xl">
      <PageHeader title="Terms & Conditions" subtitle="The agreements you accepted. Download any of them as PDF." />
      <ErrorBox error={error} />
      {data.pending.length > 0 && (
        <Card className="mb-4 border-sky-200 p-5">
          <p className="font-semibold">Please accept the updated agreement{data.pending.length > 1 ? 's' : ''} below.</p>
          <div className="mt-3 space-y-2">{data.documents.filter((d) => data.pending.includes(d.id)).map((d) => (
            <label key={d.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand-800" checked={ticked.includes(d.id)} onChange={(e) => setTicked(e.target.checked ? [...ticked, d.id] : ticked.filter((x) => x !== d.id))} /> I have read and accept <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => setOpen(d.id)}>{d.title} (v{d.version})</button></label>
          ))}</div>
          <Button className="mt-3" onClick={accept} loading={busy} disabled={!data.pending.every((id) => ticked.includes(id))}>Accept</Button>
        </Card>
      )}
      <Card className="divide-y divide-slate-100">
        {data.documents.map((d) => (
          <div key={d.id}>
            <div className="flex flex-wrap items-center gap-3 px-5 py-3">
              <FileText className="size-5 text-brand-700" />
              <button onClick={() => setOpen(open === d.id ? null : d.id)} className="min-w-0 flex-1 text-left"><p className="font-semibold">{d.title} <span className="text-xs font-normal text-slate-400">v{d.version}</span></p>
                <p className="text-[12px] text-slate-500">{d.accepted_at ? `Accepted on ${when(d.accepted_at)}` : 'Not accepted yet'}</p></button>
              {d.accepted_at ? <Badge tone="green">Accepted</Badge> : <Badge tone="amber">Pending</Badge>}
              <Button variant="ghost" onClick={() => printAgreement(d, p, d.accepted_at)}><FileDown className="size-4" /> PDF</Button>
            </div>
            {open === d.id && <pre className="mx-5 mb-4 max-h-96 overflow-y-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-4 font-sans text-[13px] leading-relaxed text-slate-700">{d.body}</pre>}
          </div>
        ))}
      </Card>
      <p className="mt-3 text-xs text-slate-500">For each acceptance we keep the date, time, IP address and agreement version.</p>
    </div>
  )
}

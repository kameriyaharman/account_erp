import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ImagePlus, Pencil, Plus, Trash2 } from 'lucide-react'
import { ApiError, api, post, put, session } from '../lib/api'
import { THEMES, imageToDataUrl, type ThemeKey } from '../lib/themes'
import { GstinField, fillFromGstin } from '../components/GstinField'
import { useAuth } from '../lib/auth'
import { EwaySettings } from '../components/EwayApi'
import { SafeDelete } from '../components/SafeDelete'
import { useLedgers, useStates, type Ledger } from '../lib/hooks'
import { AddAccount, EditAccount } from './Accounts'
import { Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select } from '../components/ui'

const DEFAULT_TERMS = 'Goods once sold will not be taken back.\nInterest @18% p.a. will be charged if payment is delayed beyond the due date.\nSubject to local jurisdiction.'

const blank = { name: '', legal_name: '', gstin: '', gst_type: 'regular', state_code: '', pan: '', address: '', city: '', pincode: '', phone: '', email: '' }

function CompanyFields({ f, set, setAll, error }: { f: typeof blank; set: (k: keyof typeof blank, v: string) => void; setAll: (f: typeof blank) => void; error: ApiError | null }) {
  const { data: states = [] } = useStates()
  return (
    <Card className="grid gap-4 p-5 md:grid-cols-2">
      <Field label="Business name" error={error?.field('name')}><Input value={f.name} onChange={(e) => set('name', e.target.value)} required /></Field>
      <Field label="Legal name"><Input value={f.legal_name} onChange={(e) => set('legal_name', e.target.value)} /></Field>
      <GstinField label="GSTIN" value={f.gstin} error={error?.field('gstin')} onChange={(v) => set('gstin', v)}
        onResult={(r) => setAll(fillFromGstin(f, r, { name: 'name', legal_name: 'legal_name', address: 'address', city: 'city', pincode: 'pincode', pan: 'pan', gst_type: 'gst_type' }))}
        onPartial={(x) => { if (x.state_code) set('state_code', x.state_code); if (x.pan) set('pan', x.pan) }} />
      <Field label="GST registration type" hint={f.gst_type === 'composition' ? 'Your sales bills print as "Bill of Supply" with no GST.' : f.gst_type === 'unregistered' ? 'No GST is charged on your bills.' : 'GST is charged on your bills (Tax Invoice).'}>
        <Select value={f.gst_type} onChange={(e) => set('gst_type', e.target.value)}>
          <option value="regular">Regular GST</option><option value="composition">Composition scheme</option><option value="unregistered">Not registered for GST</option>
        </Select>
      </Field>
      <Field label="State" error={error?.field('state_code')}><Select value={f.state_code} onChange={(e) => set('state_code', e.target.value)} required><option value="">Select</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</Select></Field>
      <Field label="PAN"><Input value={f.pan} maxLength={10} onChange={(e) => set('pan', e.target.value.toUpperCase())} /></Field>
      <Field label="Phone"><Input value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
      <Field label="Address" className="md:col-span-2"><Input value={f.address} onChange={(e) => set('address', e.target.value)} /></Field>
      <Field label="City"><Input value={f.city} onChange={(e) => set('city', e.target.value)} /></Field>
      <Field label="PIN code"><Input value={f.pincode} onChange={(e) => set('pincode', e.target.value)} /></Field>
      <Field label="Email" error={error?.field('email')}><Input type="email" value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
    </Card>
  )
}

const clean = (f: typeof blank) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === '' ? null : v]))

export function Settings() {
  const { company, refresh } = useAuth()
  const [f, setF] = useState(blank)
  const [error, setError] = useState<ApiError | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (company) setF(Object.fromEntries(Object.keys(blank).map((k) => [k, (company as any)[k] ?? ''])) as typeof blank) }, [company])
  const { data: banks = [] } = useLedgers('bank')
  const [inv, setInv] = useState({ invoice_terms: '', invoice_note: '', upi_id: '', invoice_bank_ledger_id: '', invoice_theme: 'navy', invoice_layout: 'modern', logo: '', signature: '', udyam_no: '', udyam_type: '', udyam_activity: '' })
  const [imgErr, setImgErr] = useState('')
  useEffect(() => { if (window.location.hash === '#series') setTimeout(() => document.getElementById('series')?.scrollIntoView({ behavior: 'smooth' }), 400) }, [])
  const [opts, setOpts] = useState({ einvoice_on: false, wa_after_sale: false, show_dispatch: false, ship_same_print: false, hide_ref_no: false, hide_order_no: false, terms_off: false })
  useEffect(() => { const st = company?.settings ?? {}; setOpts({ einvoice_on: !!st.einvoice_on, wa_after_sale: !!st.wa_after_sale, show_dispatch: !!st.show_dispatch, ship_same_print: !!st.ship_same_print, hide_ref_no: !!st.hide_ref_no, hide_order_no: !!st.hide_order_no, terms_off: !!st.terms_off }) }, [company])
  useEffect(() => { const st = company?.settings ?? {}; setInv({ invoice_terms: st.invoice_terms ?? DEFAULT_TERMS, invoice_note: st.invoice_note ?? 'Thank you for your business!', upi_id: st.upi_id ?? '', invoice_bank_ledger_id: st.invoice_bank_ledger_id ? String(st.invoice_bank_ledger_id) : '',
    invoice_theme: st.invoice_theme ?? 'navy', invoice_layout: st.invoice_layout ?? 'modern', logo: st.logo ?? '', signature: st.signature ?? '', udyam_no: st.udyam_no ?? '', udyam_type: st.udyam_type ?? '', udyam_activity: st.udyam_activity ?? '' }) }, [company])
  const pick = (k: 'logo' | 'signature') => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = ''
    if (!file) return
    setImgErr('')
    try { const url = await imageToDataUrl(file, k === 'logo' ? 480 : 360, k === 'logo' ? 240 : 140); setInv((p) => ({ ...p, [k]: url })) } catch (er) { setImgErr((er as Error).message) }
  }
  const save = async () => {
    setError(null); setSaved(false)
    const settings = { ...company?.settings, ...inv, ...opts, upi_id: inv.upi_id || null, invoice_bank_ledger_id: inv.invoice_bank_ledger_id ? Number(inv.invoice_bank_ledger_id) : null, logo: inv.logo || null, signature: inv.signature || null, udyam_no: inv.udyam_no.trim().toUpperCase() || null, udyam_type: inv.udyam_type || null, udyam_activity: inv.udyam_activity || null }
    // send only the settings that changed: the server keeps the rest (smaller request, logo not sent again)
    const before: Record<string, unknown> = company?.settings ?? {}
    const changed = Object.fromEntries(Object.entries(settings).filter(([k, val]) => JSON.stringify(val ?? null) !== JSON.stringify(before[k] ?? null)))
    try { await put('/company', { ...clean(f), settings: changed }); await refresh(); setSaved(true) } catch (e) { setError(e as ApiError) }
  }
  return (
    <div>
      <PageHeader title="Company settings" subtitle="These details print on your invoices." />
      <ErrorBox error={error} />
      <CompanyFields f={f} set={(k, v) => setF((p) => ({ ...p, [k]: v }))} setAll={setF} error={error} />
      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">Invoice settings</h2>
      <Card className="grid gap-4 p-5 md:grid-cols-2">
        <Field label="Bank account shown on invoice" hint="Default for every bill. Add more banks under Bank accounts below, then pick a different bank on any bill.">
          <Select value={inv.invoice_bank_ledger_id} onChange={(e) => setInv({ ...inv, invoice_bank_ledger_id: e.target.value })}>
            <option value="">First bank account with details</option>
            {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </Field>
        <Field label="UPI ID" hint="A QR code to pay is printed on every invoice"><Input value={inv.upi_id} placeholder="yourshop@okhdfcbank" onChange={(e) => setInv({ ...inv, upi_id: e.target.value })} /></Field>
        <Field label="Terms & conditions" hint="One point per line" className="md:col-span-2">
          <textarea rows={4} value={inv.invoice_terms} onChange={(e) => setInv({ ...inv, invoice_terms: e.target.value })} className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgb(15_23_42/.04)] outline-none transition focus:border-brand-500 focus:ring-4 focus:ring-brand-100" />
        </Field>
        <Field label="Udyam (MSME) registration no." hint="Printed on invoices" error={error?.field('settings.udyam_no')}><Input value={inv.udyam_no} onChange={(e) => setInv({ ...inv, udyam_no: e.target.value.toUpperCase() })} placeholder="UDYAM-MH-26-0012345" className="font-mono" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Enterprise type"><Select value={inv.udyam_type} onChange={(e) => setInv({ ...inv, udyam_type: e.target.value })}><option value="">—</option><option>Micro</option><option>Small</option><option>Medium</option></Select></Field>
          <Field label="Activity"><Select value={inv.udyam_activity} onChange={(e) => setInv({ ...inv, udyam_activity: e.target.value })}><option value="">—</option><option>Manufacturing</option><option>Services</option><option>Trading</option></Select></Field>
        </div>
        <Field label="Footer note" className="md:col-span-2"><Input value={inv.invoice_note} onChange={(e) => setInv({ ...inv, invoice_note: e.target.value })} /></Field>
      </Card>

      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">Invoice look</h2>
      <Card className="grid gap-5 p-5 md:grid-cols-2">
        {(['logo', 'signature'] as const).map((k) => (
          <div key={k}>
            <p className="mb-1.5 text-sm font-medium text-slate-700">{k === 'logo' ? 'Business logo' : 'Signature / stamp'}</p>
            <div className="flex items-center gap-3">
              <label className="flex h-20 w-40 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-dashed border-slate-300 bg-slate-50 text-slate-400 hover:border-brand-400 hover:text-brand-700">
                {inv[k] ? <img src={inv[k]} alt={k} className="max-h-full max-w-full object-contain" /> : <span className="flex items-center gap-1.5 text-xs font-semibold"><ImagePlus className="size-4" /> Upload</span>}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={pick(k)} />
              </label>
              {inv[k] && <button type="button" onClick={() => setInv({ ...inv, [k]: '' })} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"><Trash2 className="size-3.5" /> Remove</button>}
            </div>
            <p className="mt-1.5 text-xs text-slate-500">{k === 'logo' ? 'PNG or JPG. Shown at the top of every invoice.' : 'Printed above "Authorised signatory".'}</p>
          </div>
        ))}
        {imgErr && <p className="text-sm text-red-600 md:col-span-2">{imgErr}</p>}
        <div className="md:col-span-2">
          <p className="mb-2 text-sm font-medium text-slate-700">Colour</p>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(THEMES) as ThemeKey[]).map((k) => (
              <button key={k} type="button" onClick={() => setInv({ ...inv, invoice_theme: k })}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition ${inv.invoice_theme === k ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-200' : 'border-slate-200 hover:border-slate-300'}`}>
                <span className="flex overflow-hidden rounded-full ring-1 ring-black/10"><span className="size-4" style={{ background: THEMES[k].c1 }} /><span className="size-4" style={{ background: THEMES[k].c2 }} /></span>{THEMES[k].label}
              </button>
            ))}
          </div>
        </div>
        <div className="md:col-span-2">
          <p className="mb-2 text-sm font-medium text-slate-700">Style</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {([['modern', 'Modern', 'Rounded boxes, colour band on top'], ['classic', 'Classic', 'Black and white, neat boxes (Tally style). Saves printer ink']] as const).map(([k, l, d]) => (
              <button key={k} type="button" onClick={() => setInv({ ...inv, invoice_layout: k })} className={`rounded-xl border p-3 text-left transition ${inv.invoice_layout === k ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-200' : 'border-slate-200 hover:border-slate-300'}`}>
                <p className="font-semibold text-slate-900">{l}</p><p className="text-xs text-slate-500">{d}</p>
              </button>
            ))}
          </div>
        </div>
      </Card>
      <CompanyPassword />
      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">Sales options</h2>
      <Card className="space-y-3 p-5">
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-brand-700" checked={opts.einvoice_on} onChange={(e) => setOpts({ ...opts, einvoice_on: e.target.checked })} />
          <span><b className="text-slate-900">I use e-way bill / e-invoice</b><br /><span className="text-slate-500">Shows the e-way bill and e-invoice (IRN, QR) section on sale bills. Leave off if you don't need it.</span></span></label>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-brand-700" checked={opts.wa_after_sale} onChange={(e) => setOpts({ ...opts, wa_after_sale: e.target.checked })} />
          <span><b className="text-slate-900">Send sale invoice on WhatsApp after saving</b><br /><span className="text-slate-500">WhatsApp opens by itself with the invoice link, ready to send to the customer's number.</span></span></label>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-brand-700" checked={opts.show_dispatch} onChange={(e) => setOpts({ ...opts, show_dispatch: e.target.checked })} />
          <span><b className="text-slate-900">Show "Dispatched through" and "Destination" on invoices</b><br /><span className="text-slate-500">Adds these two boxes on sale bills (like Tally), and prints them on the invoice.</span></span></label>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-brand-700" checked={!opts.hide_ref_no} onChange={(e) => setOpts({ ...opts, hide_ref_no: !e.target.checked })} />
          <span><b className="text-slate-900">Show "Reference no." and "Reference date" on bills</b><br /><span className="text-slate-500">Turn off if you never use them: the two boxes go away from sale bills, quotations and orders. Purchase bills and credit / debit notes always keep their supplier / original invoice no.</span></span></label>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-brand-700" checked={!opts.hide_order_no} onChange={(e) => setOpts({ ...opts, hide_order_no: !e.target.checked })} />
          <span><b className="text-slate-900">Show "Buyer's order no." and "Order date" on bills</b><br /><span className="text-slate-500">Turn off if your customers don't give order numbers.</span></span></label>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-brand-700" checked={!opts.terms_off} onChange={(e) => setOpts({ ...opts, terms_off: !e.target.checked })} />
          <span><b className="text-slate-900">Print terms & conditions on bills</b><br /><span className="text-slate-500">When off, new bills start with "Don't print", so you don't have to choose it every time. You can still print them on one bill.</span></span></label>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-brand-700" checked={opts.ship_same_print} onChange={(e) => setOpts({ ...opts, ship_same_print: e.target.checked })} />
          <span><b className="text-slate-900">Always print "Ship to" on invoices</b><br /><span className="text-slate-500">When the customer's ship-to is the same as billing (ticked in their account), the billing address prints under Ship to too. A different ship-to address saved in the customer's account always comes on new bills by itself, and the e-way bill uses it.</span></span></label>
      </Card>
      {error && <div className="mt-4"><ErrorBox error={error} /></div>}
      <div className="mt-4 flex items-center gap-3"><Button size="lg" onClick={save}>Save changes</Button>{saved && <span className="text-sm text-emerald-700">Saved. New bills use these settings.</span>}</div>
      <DeleteData />

      <div id="eway"><EwaySettings /></div>
      <BankAccounts />
      <div id="series"><SeriesSettings /></div>
      <div id="password"><PasswordSettings /></div>
    </div>
  )
}

/** Change the login password. Other devices are logged out after a change. */
export function PasswordSettings() {
  const { user } = useAuth()
  const [f, setF] = useState({ current_password: '', password: '', password_confirmation: '' })
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  const save = async () => {
    setBusy(true); setError(null); setDone(false)
    try { await put('/auth/password', f); setDone(true); setF({ current_password: '', password: '', password_confirmation: '' }) } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }
  return (
    <Card className="mt-6 p-5">
      <p className="font-semibold">Login and password</p>
      <p className="mb-4 text-sm text-slate-500">You log in as <b className="text-slate-800">{user?.email}</b>. After a change, other phones and laptops are logged out.</p>
      <ErrorBox error={error} />
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Current password" error={error?.field('current_password')}><Input type="password" autoComplete="current-password" value={f.current_password} onChange={set('current_password')} /></Field>
        <Field label="New password" hint="At least 8 characters" error={error?.field('password')}><Input type="password" autoComplete="new-password" value={f.password} onChange={set('password')} /></Field>
        <Field label="Type new password again"><Input type="password" autoComplete="new-password" value={f.password_confirmation} onChange={set('password_confirmation')} /></Field>
      </div>
      <div className="mt-4 flex items-center gap-3"><Button loading={busy} disabled={!f.current_password || f.password.length < 8} onClick={save}>Change password</Button>{done && <span className="text-sm text-emerald-700">Password changed</span>}</div>
    </Card>
  )
}

type Series = { voucher_type: string; name: string; prefix: string; include_fy: boolean; next_number: number; pad: number; numbering?: string; example: string }
const SERIES_LABEL: Record<string, string> = { sales: 'Sales invoice', purchase: 'Purchase (our ref.)', credit_note: 'Credit note', debit_note: 'Debit note', receipt: 'Receipt', payment: 'Payment', contra: 'Contra (bank / cash transfer)', journal: 'Journal', quotation: 'Quotation', proforma: 'Proforma invoice', sales_order: 'Sales order', purchase_order: 'Purchase order', delivery_challan: 'Delivery challan' }

/** Bill numbers: prefix, next number and extra series for sales. */
function SeriesSettings() {
  const qc = useQueryClient()
  const { data = [] } = useQuery({ queryKey: ['series'], queryFn: () => api<Series[]>('/series') })
  const [edit, setEdit] = useState<(Series & { isNew?: boolean }) | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const preview = (s: Series) => {
    const n = String(s.next_number || 1).padStart(s.pad || 1, '0')
    if (!s.include_fy) return s.prefix + n
    const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
    return `${s.prefix ? s.prefix + '/' : ''}${String(y).slice(2)}-${String(y + 1).slice(2)}/${n}`
  }
  const save = async () => {
    if (!edit) return
    setBusy(true); setError(null)
    try { await (edit.isNew ? post : put)('/series', edit); await qc.invalidateQueries({ queryKey: ['series'] }); setEdit(null) } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }
  return (
    <>
      <h2 className="mb-1 mt-10 text-lg font-bold text-slate-900">Bill numbers</h2>
      <p className="mb-3 text-sm text-slate-500">Choose how numbers look, where they start, and if a bill no. can be typed by hand.</p>
      <Card>
        {data.map((s) => (
          <div key={s.voucher_type + s.name} className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0 md:px-5">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-slate-800">{SERIES_LABEL[s.voucher_type]}{s.name !== 'Main' && <span className="ml-2 rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-800">{s.name}</span>}</p>
              <p className="text-xs text-slate-500">Next number: <b className="font-mono text-slate-700">{s.example}</b> · {s.numbering === 'auto' ? 'Automatic' : 'Automatic, can type own no.'}</p>
            </div>
            <button type="button" onClick={() => { setError(null); setEdit(s) }} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">Change</button>
          </div>
        ))}
        <button type="button" onClick={() => { setError(null); setEdit({ voucher_type: 'sales', name: '', prefix: 'B', include_fy: true, next_number: 1, pad: 4, example: '', isNew: true }) }}
          className="flex w-full items-center gap-1.5 px-4 py-3 text-sm font-semibold text-brand-700 md:px-5"><Plus className="size-4" /> Add another invoice series (e.g. Retail, Export, Branch 2)</button>
      </Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.isNew ? 'New invoice series' : `Bill numbers: ${edit ? SERIES_LABEL[edit.voucher_type] : ''}`}>
        {edit && (
          <div className="space-y-4">
            <ErrorBox error={error} />
            {edit.isNew && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Series name" error={error?.field('name')}><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Retail" autoFocus /></Field>
                <Field label="For"><Select value={edit.voucher_type} onChange={(e) => setEdit({ ...edit, voucher_type: e.target.value })}>{Object.entries(SERIES_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
              </div>
            )}
            <div>
              <p className="mb-1.5 text-sm font-medium text-slate-700">How bill no. is given</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {([['auto_manual', 'Automatic + manual', 'Next no. comes by itself, but you can type your own. After you type 547, the next bill gets 548.'],
                  ['auto', 'Automatic', 'Always the next no. from this series. It cannot be changed on the bill.']] as const).map(([k, l, d]) => (
                  <label key={k} className={`flex cursor-pointer gap-2.5 rounded-xl border p-3 text-sm ${(edit.numbering ?? 'auto_manual') === k ? 'border-brand-600 bg-brand-50/60 ring-1 ring-brand-600' : 'border-slate-200'}`}>
                    <input type="radio" name="numbering" checked={(edit.numbering ?? 'auto_manual') === k} onChange={() => setEdit({ ...edit, numbering: k })} className="mt-0.5 size-4 shrink-0 accent-brand-700" />
                    <span><b className="text-slate-900">{l}</b><br /><span className="text-xs text-slate-500">{d}</span></span>
                  </label>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Starts with" error={error?.field('prefix')}><Input value={edit.prefix} onChange={(e) => setEdit({ ...edit, prefix: e.target.value })} className="font-mono" /></Field>
              <Field label="Next number" error={error?.field('next_number')}><Input value={String(edit.next_number)} onChange={(e) => setEdit({ ...edit, next_number: Number(e.target.value.replace(/\D/g, '')) || 1 })} inputMode="numeric" /></Field>
              <Field label="Digits"><Select value={String(edit.pad)} onChange={(e) => setEdit({ ...edit, pad: Number(e.target.value) })}>{[1, 2, 3, 4, 5, 6].map((d) => <option key={d} value={d}>{d === 1 ? 'No zeros (1, 2, 3)' : `${d} (${'1'.padStart(d, '0')})`}</option>)}</Select></Field>
              <label className="flex items-center gap-2 self-end pb-2.5 text-sm"><input type="checkbox" checked={edit.include_fy} onChange={(e) => setEdit({ ...edit, include_fy: e.target.checked })} className="size-4 accent-brand-700" /> Add year (25-26)</label>
            </div>
            <div className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">Next bill will be <b className="font-mono text-slate-900">{preview(edit)}</b></div>
            <Button className="w-full" loading={busy} onClick={save}>Save</Button>
          </div>
        )}
      </Modal>
    </>
  )
}

export function NewCompany() {
  const { switchCompany } = useAuth()
  const navigate = useNavigate()
  const [f, setF] = useState(blank)
  const [error, setError] = useState<ApiError | null>(null)
  const save = async () => {
    setError(null)
    try { const c = await post('/companies', clean(f)); switchCompany(c.id) } catch (e) { setError(e as ApiError) }
  }
  return (
    <div>
      <PageHeader title="Add another company" subtitle="Each company has its own books, GST and invoices." />
      <ErrorBox error={error} />
      <CompanyFields f={f} set={(k, v) => setF((p) => ({ ...p, [k]: v }))} setAll={setF} error={error} />
      <div className="mt-4 flex gap-2"><Button size="lg" onClick={save}>Create company</Button><Button size="lg" variant="secondary" onClick={() => navigate(-1)}>Cancel</Button></div>
    </div>
  )
}

/** Your bank accounts with their details, printed on invoices. Add or edit them here. */
function BankAccounts() {
  const { data: banks = [] } = useLedgers('bank')
  const [editing, setEditing] = useState<Ledger | null>(null)
  const [adding, setAdding] = useState(false)
  return (
    <>
      <div className="mb-3 mt-10 flex items-center justify-between gap-2">
        <div><h2 className="text-lg font-bold text-slate-900">Bank accounts</h2><p className="text-sm text-slate-500">Printed on invoices. Add as many as you have.</p></div>
        <Button variant="secondary" onClick={() => setAdding(true)}><Plus className="size-4" /> Add bank</Button>
      </div>
      <Card>
        {banks.length === 0 && <p className="p-5 text-sm text-slate-500">No bank account yet.</p>}
        {banks.map((b) => (
          <div key={b.id} className="flex items-center gap-3 border-b border-slate-100 px-5 py-3 last:border-0">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-slate-900">{b.name}</p>
              <p className="truncate text-xs text-slate-500">{[b.bank_account_no && `A/c ${b.bank_account_no}`, b.bank_ifsc && `IFSC ${b.bank_ifsc}`, b.bank_name, b.bank_branch].filter(Boolean).join(' · ') || 'No account details yet'}</p>
            </div>
            <Button variant="secondary" onClick={async () => setEditing(await api<Ledger>(`/ledgers/${b.id}`))}><Pencil className="size-4" /> Edit</Button>
          </div>
        ))}
      </Card>
      {editing && <EditAccount ledger={editing} onClose={() => setEditing(null)} />}
      <AddAccount open={adding} onClose={() => setAdding(false)} kind="bank" />
    </>
  )
}

/** Optional password that must be typed every time this company is opened. */
function CompanyPassword() {
  const { company, refresh } = useAuth()
  const has = !!(company as any)?.has_password
  const [on, setOn] = useState(has)
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  useEffect(() => setOn(has), [has])
  const save = async () => {
    setBusy(true); setError(null); setMsg('')
    try { await put('/company/lock', { enabled: on, password: on ? pw : null }); await refresh(); setPw(''); setMsg(on ? 'Password set. It is asked when this company is opened.' : 'Password removed.') } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }
  return (
    <>
      <h2 className="mb-3 mt-8 text-lg font-bold text-slate-900">Company password</h2>
      <Card className="space-y-3 p-5">
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-brand-700" checked={on} onChange={(e) => setOn(e.target.checked)} />
          <span><b className="text-slate-900">Ask a password to open this company</b><br /><span className="text-slate-500">Anyone opening {company?.name} (also from the company list) must type it first, every time it is opened. Deleting data also asks for it.</span></span></label>
        {on && <Field label={has ? 'New password (leave empty to keep the old one)' : 'Password'} hint="At least 4 characters"><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} className="max-w-xs" /></Field>}
        {error && <ErrorBox error={error} />}
        <div className="flex items-center gap-3">
          <Button variant="secondary" loading={busy} disabled={(on && !has && pw.length < 4) || (on === has && !pw)} onClick={save}>{on ? 'Save password' : 'Remove password'}</Button>
          {msg && <span className="text-sm text-emerald-700">{msg}</span>}
        </div>
      </Card>
    </>
  )
}

/** Danger zone: delete all entries (fresh start) or the whole company. Countdown, code and company password; a copy stays for 30 days. */
function DeleteData() {
  const { company, companies, switchCompany } = useAuth()
  const [mode, setMode] = useState<'entries' | 'company' | null>(null)
  const [done, setDone] = useState('')
  return (
    <>
      <h2 className="mb-3 mt-10 text-lg font-bold text-red-700">Delete data</h2>
      <Card className="space-y-3 border-red-200 p-5">
        <p className="text-sm text-slate-600">Only the owner can do this. You get a 20 second countdown and a code to type, and the company password is asked if it has one. Our team keeps a copy for 30 days: mail <b>support@cleartally.in</b> from your login email to get it back.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setMode('entries')}><Trash2 className="size-4" /> Delete all entries</Button>
          <Button variant="danger" onClick={() => setMode('company')}><Trash2 className="size-4" /> Delete this company</Button>
        </div>
        <p className="text-xs text-slate-500">"Delete all entries" keeps your accounts, parties, items and settings (useful before importing from Tally again).</p>
        {done && <p className="text-sm font-medium text-emerald-700">{done}</p>}
      </Card>
      <SafeDelete open={mode !== null} onClose={() => setMode(null)} url="/company/wipe" body={{ mode }}
        title={mode === 'company' ? `Delete ${company?.name ?? 'this company'}?` : 'Delete all entries?'}
        what={mode === 'company' ? 'The company and all its accounts, items, bills and entries will be deleted.' : 'Every bill, receipt, payment, journal and stock entry of this company will be deleted. Accounts, parties and items stay.'}
        onDone={(m) => {
          setMode(null)
          if (mode === 'company') { const other = companies.find((c) => c.id !== company?.id); if (other) switchCompany(other.id); else { session.companyId = null; location.href = '/settings/new-company' } }
          else setDone(m)
        }} />
    </>
  )
}

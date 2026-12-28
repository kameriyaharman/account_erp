import { Fragment, useEffect, useState, type ReactNode } from 'react'
import QRCode from 'qrcode'
import { Mail, MapPin, Phone } from 'lucide-react'
import type { Company } from '../lib/auth'
import { date, money, rupees, VOUCHER_LABEL } from '../lib/format'
import { THEMES, themeVars } from '../lib/themes'

type Print = {
  amount_in_words: string
  place_of_supply: string | null
  bank: { name: string; branch?: string | null; account_no: string | null; ifsc: string | null } | null
  terms: string | null
  note: string | null
  upi: string | null
  hsn_summary: { hsn_sac: string | null; gst_rate: number; taxable: number; cgst: number; sgst: number; igst: number }[]
  ship_state?: string | null; ship_same?: boolean; udyam?: { no: string; type: string | null; activity: string | null } | null; balance?: { previous: number; this_bill: number; total: number } | null
  title?: string; logo?: string | null; theme?: string; layout?: string; signature?: string | null; share_path?: string | null
  company?: Company
}

const TITLE: Record<string, string> = { sales: 'Tax Invoice', purchase: 'Purchase Bill', credit_note: 'Credit Note', debit_note: 'Debit Note', sales_debit_note: 'Debit Note',
  quotation: 'Quotation', proforma: 'Proforma Invoice', sales_order: 'Sales Order', purchase_order: 'Purchase Order', delivery_challan: 'Delivery Challan' }
const DOC_NO: Record<string, string> = { quotation: 'Quotation no.', proforma: 'Proforma no.', sales_order: 'Order no.', purchase_order: 'PO no.', delivery_challan: 'Challan no.' }
const addr = (...p: (string | null | undefined)[]) => p.filter(Boolean).join(', ')
/** Address, City, State - PIN; skips any part the address line already has (portal addresses often include them). */
const fullAddr = (a?: string | null, city?: string | null, state?: string | null, pin?: string | null) => {
  const base = (a ?? '').trim().replace(/[,\s]+$/, '')
  const low = base.toLowerCase()
  const has = (x?: string | null) => !!x && low.includes(x.toLowerCase())
  const tail = [!has(city) && city, !has(state) && state].filter(Boolean).join(', ')
  const pinPart = pin && !has(pin) ? pin : ''
  return [base, [tail, pinPart].filter(Boolean).join(' - ')].filter(Boolean).join(', ')
}
const n = (v: unknown) => Number(v ?? 0)
/** A long number like BREC/HAPB/WCL/JSLM/FAB/RA-03 goes to the next line after a "/", "-" or "_", not over the next box. Dates stay whole. */
const breakable = (s: unknown): ReactNode => typeof s !== 'string' ? s as ReactNode : s.split(/(?<=[/_]|[^\d\s]-)(?=\S)/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)

function Qr({ text, className = 'size-24', dark = '#0d2d57' }: { text: string; className?: string; dark?: string }) {
  const [src, setSrc] = useState('')
  useEffect(() => { QRCode.toDataURL(text, { margin: 0, width: text.length > 300 ? 640 : 260, errorCorrectionLevel: 'L', color: { dark } }).then(setSrc).catch(() => setSrc('')) }, [text, dark])
  return src ? <img src={src} alt="QR code" className={className} /> : null
}
const upiUrl = (upi: string, name: string, amount: number) => `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(name)}&am=${amount.toFixed(2)}&cu=INR`

/** A4-style GST invoice used for sales, purchases, credit and debit notes. Prints cleanly with Ctrl+P. */
/** Copy label printed under the title of a sale invoice (GST rule 48: original, duplicate, triplicate). */
export const COPY_LABELS: [string, string][] = [['original', 'Original for recipient'], ['duplicate', 'Duplicate for transporter'], ['triplicate', 'Triplicate for supplier']]

export function InvoiceDocument({ v, company: own, copy = 'original' }: { v: any; company: Company | null; copy?: string }) {
  const copyLabel = (COPY_LABELS.find((c) => c[0] === copy) ?? COPY_LABELS[0])[1]
  const p: Print = v.print ?? {}
  const company = (p.company ?? own) as Company | null
  const igst = n(v.igst) > 0
  const sales = v.type !== 'purchase' && v.type !== 'debit_note' && v.type !== 'purchase_order'
  const title = p.title ?? (v.type === 'sales' && !company?.gstin ? 'Bill of Supply' : TITLE[v.type] ?? VOUCHER_LABEL[v.type])
  // cash bill with a customer name typed on it: print that name (and mobile) instead of "Cash"
  const cc = v.meta?.cash_customer
  const party = cc?.name && v.party?.type !== 'party' ? { name: cc.name, phone: cc.phone || null } : v.party ?? {}
  const goods = v.items.filter((i: any) => i.line_kind !== 'charge')
  const charges = v.items.filter((i: any) => i.line_kind === 'charge')
  const taxedCharges = charges.filter((i: any) => i.tax_category !== 'non_gst')
  const afterCharges = charges.filter((i: any) => i.tax_category === 'non_gst')
  const totalQty = goods.reduce((s: number, i: any) => s + n(i.qty), 0)
  const totalTax = n(v.cgst) + n(v.sgst) + n(v.igst) + n(v.cess)
  // sale under reverse charge (e.g. transporter / GTA): GST shown for information, paid by the customer, not in the total
  const rcmSale = !!v.reverse_charge && ['sales', 'credit_note', 'sales_debit_note'].includes(v.type)
  const rcmText = rcmSale ? `GST payable by the recipient under Reverse Charge Mechanism (RCM), wherever applicable.` : null
  const rcmTaxText = rcmSale && totalTax > 0 ? `Tax payable by recipient: ${[n(v.igst) > 0 && `IGST ₹${money(n(v.igst))}`, n(v.cgst) > 0 && `CGST ₹${money(n(v.cgst))}`, n(v.sgst) > 0 && `SGST ₹${money(n(v.sgst))}`, n(v.cess) > 0 && `Cess ₹${money(n(v.cess))}`].filter(Boolean).join(', ')} (not included in the total)` : null
  const goodsTaxable = goods.reduce((s: number, i: any) => s + n(i.taxable_value), 0)
  const goodsTax = goods.reduce((s: number, i: any) => s + n(i.cgst) + n(i.sgst) + n(i.igst), 0)
  const initials = (company?.name ?? '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  // "Always print Ship to" (Settings): no separate ship-to means goods go to the billing address
  const ship = v.meta?.ship_to ?? (p.ship_same && ['sales', 'credit_note'].includes(v.type) && party.address
    ? { name: party.name, address: party.address, city: party.city, pincode: party.pincode, gstin: party.gstin, same: true } : null)
  const shipState = v.meta?.ship_to ? p.ship_state : party.state_name
  const hasShip = !!(ship && (ship.address || ship.name))
  const einv = v.meta?.einvoice
  const eway = v.meta?.eway
  const theme = THEMES[(p.theme as keyof typeof THEMES) ?? 'navy'] ?? THEMES.navy
  // foreign-currency (export) bill: amounts print in that currency, books stay in rupees
  const fx = v.meta?.currency
  const fxr = fx?.rate ? n(fx.rate) : 0
  const cv = (x: unknown) => (fxr ? n(x) / fxr : n(x))
  const fm = (x: unknown) => money(cv(x))
  const exportNote = v.meta?.export?.type === 'WOPAY' ? 'Supply meant for export under LUT / bond without payment of IGST' : v.meta?.export?.type === 'WPAY' ? 'Supply meant for export on payment of IGST' : null
  const noLabel = DOC_NO[v.type] ?? (v.type === 'credit_note' ? 'Credit note no.' : v.type === 'debit_note' || v.type === 'sales_debit_note' ? 'Debit note no.' : sales ? 'Invoice no.' : 'Our ref. no.')
  const third: [string, string] = v.type === 'purchase' ? ['Supplier bill no.', v.reference_no || '—']
    : ['credit_note', 'debit_note', 'sales_debit_note'].includes(v.type) ? ['Against invoice', [v.reference_no, v.reference_date && date(v.reference_date)].filter(Boolean).join(' · ') || '—']
    : v.due_date && !DOC_NO[v.type] ? ['Due date', date(v.due_date)] : v.due_date && (v.type === 'quotation' || v.type === 'proforma') ? ['Valid till', date(v.due_date)] : ['Reference', [v.reference_no, v.reference_date && date(v.reference_date)].filter(Boolean).join(' · ') || '—']
  // Tally-style details strip: reference no. & date (when not already in the strip above), order no. & date, dispatch
  const both = (no?: string, d?: string) => [no, d && date(d)].filter(Boolean).join(' dt. ')
  const extras = ([
    !['purchase', 'credit_note', 'debit_note', 'sales_debit_note'].includes(v.type) && third[0] !== 'Reference' && ['Reference no. & date', both(v.reference_no, v.reference_date)],
    [v.type === 'purchase' ? 'Our order no. & date' : "Buyer's order no. & date", both(v.meta?.order_no, v.meta?.order_date)],
    ['Dispatched through', v.meta?.dispatched_through],
    ['Destination', v.meta?.destination],
  ].filter((e) => e && e[1]) as [string, string][])

  usePrintPage([v.number, v.party_name ?? v.party?.name].filter(Boolean).join(' - '))

  // like Tally: a bill with an e-way bill prints the e-way bill on the next page
  const ewbPage = eway?.ewb_no && eway.status !== 'CNL' && <EwayBillPage {...{ v, company, party, ship, shipState, goods, eway }} />
  if (p.layout === 'classic') {
    return <><ClassicInvoice {...{ v, p, company, title, sales, party, goods, taxedCharges, afterCharges, totalQty, goodsTaxable, goodsTax, totalTax, igst, ship, shipState, hasShip, einv, eway, fx, fm, cv, exportNote, noLabel, third, extras, copyLabel, rcmSale, rcmText, rcmTaxText }} />{ewbPage}</>
  }

  return (<>
    <div style={themeVars(p.theme)} className={`print-area doc-page inv-doc relative mx-auto max-w-[860px] print:max-w-none overflow-hidden rounded-2xl bg-white text-[13px] text-slate-700 shadow-lift ring-1 ring-slate-200/70 ${p.layout === 'classic' ? 'inv-classic' : ''}`}>
      {v.status === 'cancelled' && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <span className="-rotate-12 rounded-xl border-4 border-red-500/60 px-6 py-2 font-display text-5xl font-extrabold tracking-widest text-red-500/60">CANCELLED</span>
        </div>
      )}
      <div className="inv-band h-2 bg-gradient-to-r from-[var(--inv1)] to-[var(--inv2)]" />
      <MadeWith />

      <div className="inv-body p-6 md:p-10 print:px-2 print:py-4">
        {einv?.irn && (
          <div className="mb-4 flex items-start justify-between gap-4 rounded-xl border border-slate-300 px-3 py-2 print:mb-3">
            <div className="min-w-0 text-[12px] text-slate-700">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">e-Invoice{einv.status === 'CNL' && <span className="ml-2 text-red-600">IRN cancelled</span>}</p>
              <p className="grid grid-cols-[72px_1fr] gap-x-1"><b className="text-slate-800">IRN</b><span className="break-all font-mono text-[11px]">: {einv.irn}</span></p>
              {einv.ack_no && <p className="grid grid-cols-[72px_1fr] gap-x-1"><b className="text-slate-800">Ack No.</b><span className="num">: {einv.ack_no}</span></p>}
              {einv.ack_date && <p className="grid grid-cols-[72px_1fr] gap-x-1"><b className="text-slate-800">Ack Date</b><span>: {date(einv.ack_date)}</span></p>}
            </div>
            {einv.signed_qr && <div className="shrink-0 text-center"><Qr text={einv.signed_qr} className="size-32 print:size-[30mm]" dark="#000000" /></div>}
          </div>
        )}
        {/* header */}
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="flex items-start gap-4">
            {p.logo ? <img src={p.logo} alt="" className="max-h-16 max-w-[160px] shrink-0 object-contain" />
              : <div className="inv-logo flex size-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--inv1)] to-[var(--inv2)] font-display text-xl font-extrabold text-white">{initials}</div>}
            <div>
              <p className="font-display text-xl font-extrabold text-[var(--inv1)]">{company?.name}</p>
              <p className="max-w-xs text-slate-500">{fullAddr(company?.address, company?.city, company?.state_name, company?.pincode)}</p>
              <p className="mt-1 text-slate-500">{[company?.phone && `Ph: ${company.phone}`, company?.email].filter(Boolean).join(' · ')}</p>
              {company?.gstin && <p className="mt-1 font-semibold text-slate-800">GSTIN: <span className="font-mono tracking-wide">{company.gstin}</span></p>}
              {p.udyam && <p className="text-[12px] text-slate-600">Udyam: <span className="font-mono">{p.udyam.no}</span>{(p.udyam.type || p.udyam.activity) && ` (${[p.udyam.type && `${p.udyam.type} enterprise`, p.udyam.activity].filter(Boolean).join(', ')})`}</p>}
            </div>
          </div>
          <div className="text-right">
            <p className="font-display text-[26px] font-extrabold uppercase leading-none tracking-tight text-[var(--inv1)]">{title}</p>
            {v.type === 'sales' && <p className="mt-1 text-[11px] font-semibold uppercase tracking-[.18em] text-[var(--inv2)]">{copyLabel}</p>}
          </div>
        </div>

        {/* meta strip */}
        <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-slate-200 ring-1 ring-slate-200 md:grid-cols-4 print:grid-cols-4">
          {[
            [noLabel, v.number],
            ['Date', date(v.date)],
            third,
            ['Place of supply', p.place_of_supply ?? '—'],
          ].map(([k, val]) => (
            <div key={k} className="bg-slate-50 px-4 py-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{k}</p>
              <p className="mt-0.5 wrap-anywhere font-semibold text-slate-900">{breakable(val)}</p>
            </div>
          ))}
        </div>

        {eway?.ewb_no && (
          <div className="mt-3 grid gap-x-6 gap-y-1 rounded-xl border border-slate-200 px-4 py-2.5 text-[11.5px] md:grid-cols-2 print:grid-cols-2">
            {eway?.ewb_no && <p><b className="text-slate-800">E-way bill:</b> <span className="font-mono">{eway.ewb_no}</span>{eway.ewb_date && ` · ${date(eway.ewb_date)}`}</p>}
            {(eway?.vehicle_no || eway?.transporter) && <p><b className="text-slate-800">Vehicle:</b> {[eway.vehicle_no, eway.transporter].filter(Boolean).join(' · ')}</p>}
          </div>
        )}

        {extras.length > 0 && (
          <div className="mt-3 grid gap-x-6 gap-y-1 rounded-xl border border-slate-200 px-4 py-2.5 text-[11.5px] md:grid-cols-2 print:grid-cols-2">
            {extras.map(([k, val]) => <p key={k} className="min-w-0 wrap-anywhere"><b className="text-slate-800">{k}:</b> {breakable(val)}</p>)}
          </div>
        )}

        {/* parties */}
        <div className="mt-6 grid gap-4 md:grid-cols-2 print:grid-cols-2">
          <div className="rounded-xl border border-slate-200 p-4">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--inv2)]">{sales ? 'Bill to' : 'Supplier'}</p>
            <p className="mt-1 font-display text-[15px] font-bold text-slate-900">{party.name ?? v.party_name ?? 'Cash sale'}</p>
            <p className="text-slate-500">{fullAddr(party.address, party.city, party.country ? null : party.state_name, party.pincode)}{party.country ? `, ${party.country}` : ''}</p>
            {party.phone && <p className="text-slate-500">Ph: {party.phone}</p>}
            {(party.gstin || v.party_gstin) && <p className="mt-1 font-semibold text-slate-800">GSTIN: <span className="font-mono">{party.gstin || v.party_gstin}</span></p>}
          </div>
          <div className="rounded-xl border border-slate-200 p-4">
            {hasShip ? <>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--inv2)]">{sales ? 'Ship to' : 'Deliver to'}</p>
              <p className="mt-1 font-display text-[15px] font-bold text-slate-900">{ship.name || party.name || v.party_name}</p>
              <p className="text-slate-500">{fullAddr(ship.address, ship.city, shipState, ship.pincode)}</p>
              {ship.gstin && <p className="font-semibold text-slate-800">GSTIN: <span className="font-mono">{ship.gstin}</span></p>}
            </> : <>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--inv2)]">Other details</p>
              {(party.state_name || v.place_of_supply) && <p className="mt-1 text-slate-500">State: <b className="text-slate-700">{party.state_name ?? v.place_of_supply}</b>{party.state_code && ` (${party.state_code})`}</p>}
            </>}
            <p className="mt-1 text-slate-500">Reverse charge: <b className="text-slate-700">{v.reverse_charge ? 'Yes' : 'No'}</b></p>
          </div>
        </div>

        {/* items */}
        <div className="inv-items mt-6 overflow-x-auto rounded-xl ring-1 ring-slate-200">
          <table className="no-grid w-full min-w-[640px]">
            <thead>
              <tr className="inv-head bg-[var(--inv1)] text-left text-[10.5px] font-semibold uppercase tracking-wider text-white">
                <th className="px-3 py-2.5 w-8">#</th>
                <th className="px-3 py-2.5">Item</th>
                <th className="px-3 py-2.5">HSN/SAC</th>
                <th className="px-3 py-2.5 text-right">Qty</th>
                <th className="px-3 py-2.5 text-right">Rate{fx ? ` (${fx.code})` : ''}</th>
                <th className="px-3 py-2.5 text-right">Taxable</th>
                <th className="px-3 py-2.5 text-right">GST</th>
                <th className="px-3 py-2.5 text-right">Amount{fx ? ` (${fx.code})` : ''}</th>
              </tr>
            </thead>
            <tbody>
              {goods.map((i: any, k: number) => (
                <tr key={i.id} className="border-t border-slate-100 odd:bg-white even:bg-slate-50/60">
                  <td className="px-3 py-2.5 text-slate-400">{k + 1}</td>
                  <td className="px-3 py-2.5 font-semibold text-slate-900">{i.description}
                    {i.note && <span className="block whitespace-pre-line text-[11.5px] font-normal text-slate-600">{i.note}</span>}
                    {batchText(i) && <span className="block text-[11px] font-normal text-slate-500">{batchText(i)}</span>}
                    {n(i.discount_amount) > 0 && <span className="block text-[11px] font-normal text-slate-500">Discount {n(i.discount_percent) ? `${n(i.discount_percent)}%` : ''} {fx ? fx.code : '₹'}{fm(i.discount_amount)}</span>}</td>
                  <td className="px-3 py-2.5 font-mono text-slate-500">{i.hsn_sac}</td>
                  <td className="px-3 py-2.5 text-right num">{n(i.qty)} <span className="text-slate-400">{i.unit}</span></td>
                  <td className="px-3 py-2.5 text-right num">{fx ? money(fx.fc_rates?.[k] ?? cv(i.rate)) : money(i.rate)}</td>
                  <td className="px-3 py-2.5 text-right num">{fm(i.taxable_value)}</td>
                  <td className="px-3 py-2.5 text-right num"><span className="block">{fm(n(i.cgst) + n(i.sgst) + n(i.igst))}</span><span className="text-[11px] text-slate-400">{n(i.gst_rate)}%</span></td>
                  <td className="px-3 py-2.5 text-right font-semibold text-slate-900 num">{fm(i.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                <td className="px-3 py-2.5" colSpan={3}>Total</td>
                <td className="px-3 py-2.5 text-right num">{totalQty}</td>
                <td />
                <td className="px-3 py-2.5 text-right num">{fm(goodsTaxable)}</td>
                <td className="px-3 py-2.5 text-right num">{fm(goodsTax)}</td>
                <td className="px-3 py-2.5 text-right num">{fm(goodsTaxable + (rcmSale ? 0 : goodsTax))}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* words + totals */}
        <div className="mt-6 grid grid-cols-1 gap-6 [&>*]:min-w-0 md:grid-cols-[1fr_280px] print:grid-cols-[1fr_260px]">
          <div className="space-y-4">
            <div className="inv-words rounded-xl bg-[var(--inv3)] p-4 ring-1 ring-slate-200/70">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--inv2)]">Amount in words</p>
              <p className="mt-1 font-semibold text-slate-900">{p.amount_in_words}</p>
              {fx && (p as any).amount_in_words_inr && <p className="mt-1 text-[11.5px] text-slate-600">In rupees: {(p as any).amount_in_words_inr}</p>}
            </div>
            {exportNote && <p className="rounded-xl border border-slate-300 px-4 py-2 text-[12px] font-semibold uppercase tracking-wide text-slate-800">{exportNote}</p>}
            {rcmText && <div className="rounded-xl border border-slate-300 px-4 py-2 text-[12px] text-slate-800"><p className="font-semibold">{rcmText}</p>{rcmTaxText && <p className="mt-0.5">{rcmTaxText}</p>}</div>}
            {p.hsn_summary?.length > 0 && totalTax > 0 && (
              <div className="overflow-x-auto">
                <table className="no-grid w-full min-w-[420px] text-[11.5px]">
                  <thead><tr className="border-b border-slate-200 text-left text-[10px] uppercase tracking-wider text-slate-500">
                    <th className="py-1.5">HSN/SAC</th><th className="py-1.5 text-right">Taxable</th><th className="py-1.5 text-right">Rate</th>
                    {igst ? <th className="py-1.5 text-right">IGST</th> : <><th className="py-1.5 text-right">CGST</th><th className="py-1.5 text-right">SGST</th></>}
                    <th className="py-1.5 text-right">Total tax</th>
                  </tr></thead>
                  <tbody>{p.hsn_summary.map((h, k) => (
                    <tr key={k} className="border-b border-slate-100">
                      <td className="py-1.5 font-mono">{h.hsn_sac ?? '—'}</td><td className="py-1.5 text-right num">{fm(h.taxable)}</td><td className="py-1.5 text-right">{h.gst_rate}%</td>
                      {igst ? <td className="py-1.5 text-right num">{fm(h.igst)}</td> : <><td className="py-1.5 text-right num">{fm(h.cgst)}</td><td className="py-1.5 text-right num">{fm(h.sgst)}</td></>}
                      <td className="py-1.5 text-right num">{fm(h.cgst + h.sgst + h.igst)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            {taxedCharges.length > 0 && <Row k="Items value" v={cv(goodsTaxable)} />}
            {taxedCharges.map((c: any) => <Row key={c.id} k={`${c.description} (GST ${n(c.gst_rate)}%)`} v={cv(c.taxable_value)} />)}
            <Row k="Taxable value" v={cv(v.taxable_amount)} />
            {!rcmSale && <>
              {n(v.cgst) > 0 && <Row k="CGST" v={cv(v.cgst)} />}
              {n(v.sgst) > 0 && <Row k="SGST" v={cv(v.sgst)} />}
              {n(v.igst) > 0 && <Row k="IGST" v={cv(v.igst)} />}
              {n(v.cess) > 0 && <Row k="Cess" v={cv(v.cess)} />}
            </>}
            {rcmSale && totalTax > 0 && <Row k="GST (paid by recipient, RCM)" v={0} />}
            {afterCharges.map((c: any) => <Row key={c.id} k={c.description} v={cv(c.taxable_value)} />)}
            {n(v.round_off) !== 0 && <Row k="Round off" v={cv(v.round_off)} />}
            <div className="inv-total !mt-3 flex items-center justify-between rounded-xl bg-gradient-to-r from-[var(--inv1)] to-[var(--inv2)] px-4 py-3 text-white">
              <span className="text-sm font-semibold">Grand total</span>
              <span className="font-display text-xl font-extrabold num">{fx ? `${fx.code} ${money(fx.fc_total ?? cv(v.total))}` : rupees(v.total)}</span>
            </div>
            {fx && <div className="px-1 pt-1 text-[12px] text-slate-600">In rupees <b className="text-slate-900">{rupees(v.total)}</b> · 1 {fx.code} = ₹{n(fx.rate)}</div>}
            {v.meta?.tds?.amount > 0 && <div className="px-1 pt-1 text-[12px] text-slate-500">TDS {v.meta.tds.section ? `u/s ${v.meta.tds.section} ` : ''}₹{money(v.meta.tds.amount)} · Net payable <b className="text-slate-800">{rupees(n(v.total) - n(v.meta.tds.amount))}</b></div>}
            {p.balance && (
              <div className="!mt-3 space-y-1 rounded-xl border border-slate-200 p-3 text-[12.5px]">
                <div className="flex justify-between"><span>Previous balance</span><span className="num">{money(p.balance.previous)}</span></div>
                <div className="flex justify-between"><span>This bill</span><span className="num">{money(p.balance.this_bill)}</span></div>
                <div className="flex justify-between border-t border-slate-200 pt-1 font-bold text-slate-900"><span>Total outstanding</span><span className="num">{rupees(p.balance.total)}</span></div>
              </div>
            )}
          </div>
        </div>

        {/* bank, terms, sign */}
        <div className="mt-8 grid gap-6 border-t border-dashed border-slate-200 pt-6 md:grid-cols-3 print:grid-cols-3">
          <div>
            {sales && p.bank && (
              <>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Bank details</p>
                <p className="mt-1 font-semibold text-slate-900">{p.bank.name}{p.bank.branch && <span className="font-normal text-slate-500">, {p.bank.branch}</span>}</p>
                {p.bank.account_no && <p>A/c no: <span className="font-mono">{p.bank.account_no}</span></p>}
                {p.bank.ifsc && <p>IFSC: <span className="font-mono">{p.bank.ifsc}</span></p>}
              </>
            )}
            {sales && p.upi && !fx && (
              <div className="mt-3 flex items-center gap-3">
                <Qr text={upiUrl(p.upi, company?.name ?? '', n(v.total))} dark={theme.c1} />
                <div><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Scan to pay</p><p className="font-mono text-xs">{p.upi}</p></div>
              </div>
            )}
          </div>
          <div>
            {sales && p.terms && (
              <>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Terms & conditions</p>
                <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-[11.5px] text-slate-500">{p.terms.split('\n').filter(Boolean).map((t) => <li key={t}>{t}</li>)}</ol>
              </>
            )}
            {v.narration && <p className="mt-2 text-[11.5px] text-slate-500"><b className="text-slate-700">Note:</b> {v.narration}</p>}
          </div>
          <div className="flex flex-col items-end justify-between text-right">
            <p className="font-semibold text-slate-900">For {company?.name}</p>
            {p.signature ? <img src={p.signature} alt="" className="mt-2 max-h-16 max-w-[180px] object-contain" /> : <div className="mt-14" />}
            <div className="w-44 border-t border-slate-300 pt-1 text-[11px] text-slate-500">Authorised signatory</div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-6 py-3 text-[11px] text-slate-500 md:px-10">
        <span>{sales && p.note ? p.note : 'This is a computer generated document.'}</span>
      </div>
    </div>
    {ewbPage}
  </>)
}

/** The e-way bill as its own A4 page after the invoice (Tally prints it the same way). */
function EwayBillPage({ v, company, party, ship, shipState, goods, eway }: any) {
  const hsn = [...new Set(goods.map((i: any) => i.hsn_sac).filter(Boolean))].join(', ')
  const outward = !['purchase', 'debit_note'].includes(v.type)
  const from = [company?.name, company?.address, [company?.city, company?.state_name].filter(Boolean).join(', ') + (company?.pincode ? ` - ${company.pincode}` : '')]
  const toAddr = ship ?? party
  const to = [party.name ?? v.party_name, fullAddr(toAddr.address, toAddr.city, ship ? shipState : party.state_name, toAddr.pincode)]
  const row = (k: string, val: ReactNode) => <div className="grid grid-cols-[200px_12px_1fr] border-b border-slate-300 py-1.5 last:border-0"><span>{k}</span><span>:</span><b className="font-semibold text-black">{val || '—'}</b></div>
  return (
    <div className="print-area doc-page ewb-page mx-auto mt-6 max-w-[860px] rounded-2xl bg-white p-8 text-[13px] text-slate-800 shadow-lift ring-1 ring-slate-200/70 print:mt-0 print:max-w-none">
      <div className="flex items-start justify-between gap-4 border-b-2 border-black pb-3">
        <div>
          <p className="text-xl font-extrabold text-black">e-Way Bill</p>
          <p className="mt-1 text-[12px]">Doc no. {v.number} · {date(v.date)}</p>
        </div>
        <Qr text={[eway.ewb_no, company?.gstin, eway.ewb_date].filter(Boolean).join('/')} className="size-28" dark="#000" />
      </div>
      <div className="mt-3 rounded-lg border border-black px-4 py-2">
        {row('E-Way Bill No.', <span className="font-mono text-[15px]">{eway.ewb_no}</span>)}
        {row('E-Way Bill Date', eway.ewb_date && /^\d{4}-/.test(eway.ewb_date) ? date(eway.ewb_date) : eway.ewb_date)}
        {row('Generated By', company?.gstin ? `${company.gstin} - ${company?.name}` : company?.name)}
        {row('Valid Upto', eway.valid_upto)}
      </div>
      <p className="mt-4 font-bold text-black">Part - A</p>
      <div className="mt-1 rounded-lg border border-black px-4 py-2">
        {row('GSTIN of Supplier', outward ? company?.gstin : party.gstin || v.party_gstin)}
        {row('Place of Dispatch', (outward ? from.filter(Boolean).slice(1).join(', ') : fullAddr(party.address, party.city, party.state_name, party.pincode)))}
        {row('GSTIN of Recipient', outward ? party.gstin || v.party_gstin || 'URP' : company?.gstin)}
        {row('Place of Delivery', outward ? to[1] : from.filter(Boolean).slice(1).join(', '))}
        {row('Document No.', v.number)}
        {row('Document Date', date(v.date))}
        {row('Transaction Type', ship && !ship.same ? 'Bill To - Ship To' : 'Regular')}
        {row('Value of Goods', `₹ ${money(v.total)}`)}
        {row('HSN Code', hsn)}
        {row('Reason for Transportation', outward ? 'Outward - Supply' : 'Inward - Supply')}
        {row('Transporter', [eway.transporter, eway.transporter_id].filter(Boolean).join(' - '))}
      </div>
      <p className="mt-4 font-bold text-black">Part - B</p>
      <div className="mt-1 overflow-x-auto rounded-lg border border-black">
        <table className="w-full text-[12px]">
          <thead><tr className="border-b border-black text-left"><th className="px-3 py-1.5">Mode</th><th className="px-3">Vehicle / Trans Doc No. & Dt.</th><th className="px-3">From</th><th className="px-3">Distance</th><th className="px-3">Entered by</th></tr></thead>
          <tbody><tr>
            <td className="px-3 py-1.5">Road</td>
            <td className="px-3 font-semibold text-black">{[eway.vehicle_no, eway.lr_no && `LR ${eway.lr_no}`].filter(Boolean).join(' / ') || '—'}</td>
            <td className="px-3">{company?.city || company?.state_name || '—'}</td>
            <td className="px-3">{eway.distance_km ? `${eway.distance_km} km` : '—'}</td>
            <td className="px-3">{company?.gstin || '—'}</td>
          </tr></tbody>
        </table>
      </div>
      <p className="mt-6 text-[11px] text-slate-500">Printed from ClearTally. Check the original on ewaybillgst.gov.in with the e-way bill no.</p>
    </div>
  )
}

/** While a bill is open: page margin 0 (Chrome then prints no date, URL or title around it) and the bill number as the PDF name. */
function usePrintPage(title: string) {
  useEffect(() => {
    const old = document.title
    if (title) document.title = title
    const st = document.createElement('style')
    st.textContent = '@media print { @page { size: A4; margin: 0; } }'
    document.head.appendChild(st)
    return () => { document.title = old; st.remove() }
  }, [title])
}

/** Classic layout: black and white only, rounded boxes, Tally-like order. Saves printer ink. */
function ClassicInvoice(x: any) {
  const { v, p, company, title, sales, party, goods, taxedCharges, afterCharges, totalQty, goodsTaxable, goodsTax, totalTax, igst, ship, shipState, hasShip, einv, eway, fx, fm, cv, exportNote, noLabel, third, extras, rcmSale, rcmText, rcmTaxText } = x
  const box = 'rounded-lg border border-black'
  const rate = (head: 'cgst' | 'sgst' | 'igst') => {
    const rs = [...new Set((p.hsn_summary ?? []).map((h: any) => n(h.gst_rate)).filter((r: number) => r > 0))] as number[]
    return rs.length === 1 ? ` @ ${head === 'igst' ? rs[0] : rs[0] / 2}%` : ''
  }
  const Line = ({ k, val, strong }: { k: string; val: string; strong?: boolean }) => (
    <div className={`flex justify-between gap-3 px-3 py-1.5 ${strong ? 'text-[15px] font-bold' : ''}`}><span>{k}</span><span className="num">{val}</span></div>
  )
  const tds = v.meta?.tds?.amount > 0 ? n(v.meta.tds.amount) : 0
  return (
    <div className="print-area doc-page inv-doc inv-mono relative mx-auto max-w-[860px] print:max-w-none overflow-hidden rounded-2xl bg-white text-[13px] text-black shadow-lift ring-1 ring-slate-300 print:rounded-none print:shadow-none print:ring-0">
      {v.status === 'cancelled' && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <span className="-rotate-12 rounded-xl border-4 border-black/40 px-6 py-2 text-5xl font-extrabold tracking-widest text-black/40">CANCELLED</span>
        </div>
      )}
      <MadeWith />
      <div className="inv-body px-6 pb-6 pt-2 md:px-10 md:pb-8 print:px-2 print:pb-2">
        {/* header */}
        <div className="flex flex-wrap items-stretch justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            {p.logo && <img src={p.logo} alt="" className="max-h-16 max-w-[120px] shrink-0 object-contain grayscale" />}
            <div className="min-w-0">
              <p className="text-[26px] font-extrabold leading-tight tracking-tight">{company?.name}</p>
              {fullAddr(company?.address, company?.city, company?.state_name, company?.pincode) && <p className="mt-1 flex max-w-md gap-1.5"><MapPin className="mt-0.5 size-3.5 shrink-0" />{fullAddr(company?.address, company?.city, company?.state_name, company?.pincode)}</p>}
              {(company?.phone || company?.email) && (
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2">
                  {company?.phone && <span className="flex items-center gap-1.5"><Phone className="size-3.5" />{company.phone}</span>}
                  {company?.phone && company?.email && <span>|</span>}
                  {company?.email && <span className="flex items-center gap-1.5"><Mail className="size-3.5" />{company.email}</span>}
                </p>
              )}
              {company?.gstin && <p className="mt-1 font-bold">GSTIN: <span className="tracking-wide">{company.gstin}</span></p>}
              {p.udyam && <p className="text-[12px]">Udyam: {p.udyam.no}</p>}
            </div>
          </div>
          <div className="flex items-center gap-4 border-l border-black pl-5">
            <div>
              {einv?.irn && <span className="mb-1.5 inline-block rounded-md border border-black px-2.5 py-0.5 text-[12px] font-bold">E-Invoice</span>}
              <p className="text-[26px] font-extrabold uppercase leading-none">{title}</p>
              {v.type === 'sales' && <p className="mt-1.5">{x.copyLabel}</p>}
            </div>
            {einv?.signed_qr && <Qr text={einv.signed_qr} className="size-28 print:size-[28mm]" dark="#000000" />}
          </div>
        </div>

        {einv?.irn && (
          <div className={`${box} mt-4 px-4 py-2 text-[12.5px]`}>
            <p className="grid grid-cols-[80px_12px_1fr]"><b>IRN</b><span>:</span><span className="break-all">{einv.irn}{einv.status === 'CNL' && <b> (cancelled)</b>}</span></p>
            {einv.ack_no && <p className="grid grid-cols-[80px_12px_1fr]"><b>Ack No.</b><span>:</span><span className="num">{einv.ack_no}</span></p>}
            {einv.ack_date && <p className="grid grid-cols-[80px_12px_1fr]"><b>Ack Date</b><span>:</span><span>{date(einv.ack_date)}</span></p>}
          </div>
        )}

        {/* invoice strip */}
        <div className="mt-4 grid grid-cols-2 border border-black md:grid-cols-4 print:grid-cols-4 [&>div]:border-black [&>div]:px-4 [&>div]:py-2 [&>div:not(:last-child)]:border-r">
          {[[noLabel, v.number], ['Date', date(v.date)], third, ['Place of supply', p.place_of_supply ?? '—']].map(([k, val]: string[]) => (
            <div key={k}><p className="text-[12px]">{k}</p><p className="mt-0.5 wrap-anywhere text-[15px] font-bold leading-snug">{breakable(val)}</p></div>
          ))}
        </div>
        {(eway?.ewb_no || eway?.vehicle_no) && (
          <p className="mt-2 text-[12px]">{eway?.ewb_no && <><b>E-way bill:</b> {eway.ewb_no}{eway.ewb_date && ` (${date(eway.ewb_date)})`}</>}{eway?.ewb_no && eway?.vehicle_no && ' · '}{eway?.vehicle_no && <><b>Vehicle:</b> {[eway.vehicle_no, eway.transporter].filter(Boolean).join(', ')}</>}</p>
        )}
        {extras.length > 0 && (
          <div className="mt-2 grid grid-cols-2 border-l border-t border-black text-[12px] [&>div]:border-b [&>div]:border-r [&>div]:border-black [&>div]:px-4 [&>div]:py-1.5">
            {extras.map(([k, val]: [string, string]) => <div key={k}><p>{k}</p><p className="wrap-anywhere font-bold">{breakable(val)}</p></div>)}
            {extras.length % 2 === 1 && <div />}
          </div>
        )}

        {/* parties */}
        <div className="mt-4 grid gap-4 md:grid-cols-2 print:grid-cols-2">
          <div className={box}>
            <p className="border-b border-black px-4 py-1.5 font-bold">{sales ? 'Bill To' : 'Supplier'}</p>
            <div className="px-4 py-2">
              <p className="text-[15px] font-bold">{party.name ?? v.party_name ?? 'Cash sale'}</p>
              <p>{fullAddr(party.address, party.city, party.country ? null : party.state_name, party.pincode)}{party.country ? `, ${party.country}` : ''}</p>
              {party.phone && <p>Ph: {party.phone}</p>}
              {(party.gstin || v.party_gstin) && <p className="mt-1 font-bold">GSTIN: {party.gstin || v.party_gstin}</p>}
            </div>
          </div>
          <div className={box}>
            <p className="border-b border-black px-4 py-1.5 font-bold">{hasShip ? (sales ? 'Ship To' : 'Deliver To') : 'Other Details'}</p>
            <div className="px-4 py-2">
              {hasShip ? <>
                <p className="text-[15px] font-bold">{ship.name || party.name || v.party_name}</p>
                <p>{fullAddr(ship.address, ship.city, shipState, ship.pincode)}</p>
                {ship.gstin && <p className="mt-1 font-bold">GSTIN: {ship.gstin}</p>}
              </> : <div className="divide-y divide-slate-300">
                {(party.state_name || v.place_of_supply) && <p className="grid grid-cols-[120px_12px_1fr] py-1"><span>State</span><span>:</span><b>{party.state_name ?? v.place_of_supply}{party.state_code && <span className="font-normal"> ({party.state_code})</span>}</b></p>}
                <p className="grid grid-cols-[120px_12px_1fr] py-1"><span>Reverse Charge</span><span>:</span><b>{v.reverse_charge ? 'Yes' : 'No'}</b></p>
                {v.type !== 'purchase' && v.reference_no && <p className="grid grid-cols-[120px_12px_1fr] py-1"><span>Reference</span><span>:</span><b className="wrap-anywhere">{breakable(v.reference_no)}</b></p>}
              </div>}
            </div>
          </div>
        </div>

        {/* items */}
        <div className="inv-items mt-4 overflow-x-auto border border-black">
          <table className="inv-mono-items no-grid w-full min-w-[640px] [&_td]:border-black [&_th]:border-black [&_td:not(:last-child)]:border-r [&_th:not(:last-child)]:border-r">
            <thead><tr className="border-b border-black text-left font-bold">
              <th className="w-8 px-2 py-2">#</th><th className="px-3 py-2">Item Description</th><th className="px-2 py-2">HSN/SAC</th>
              <th className="px-2 py-2 text-right">Qty</th><th className="px-2 py-2 text-right">Rate{fx ? ` (${fx.code})` : ''}</th>
              <th className="px-2 py-2 text-right">Taxable Value</th><th className="px-2 py-2 text-right">GST</th><th className="px-3 py-2 text-right">Amount{fx ? ` (${fx.code})` : ''}</th>
            </tr></thead>
            <tbody>
              {goods.map((i: any, k: number) => (
                <tr key={i.id} className="align-top">
                  <td className="px-2 py-2">{k + 1}</td>
                  <td className="px-3 py-2">{i.description}
                    {i.note && <span className="block whitespace-pre-line text-[11.5px]">{i.note}</span>}
                    {batchText(i) && <span className="block text-[11px]">{batchText(i)}</span>}
                    {n(i.discount_amount) > 0 && <span className="block text-[11px]">Discount {n(i.discount_percent) ? `${n(i.discount_percent)}%` : ''} {fx ? fx.code : '₹'}{fm(i.discount_amount)}</span>}</td>
                  <td className="px-2 py-2">{i.hsn_sac}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-right num">{n(i.qty)} {i.unit}</td>
                  <td className="px-2 py-2 text-right num">{fx ? money(fx.fc_rates?.[k] ?? cv(i.rate)) : money(i.rate)}</td>
                  <td className="px-2 py-2 text-right num">{fm(i.taxable_value)}</td>
                  <td className="px-2 py-2 text-right num">{n(i.gst_rate)}%</td>
                  <td className="px-3 py-2 text-right num">{fm(i.total)}</td>
                </tr>
              ))}
              <tr className="inv-fill" aria-hidden><td /><td /><td /><td /><td /><td /><td /><td /></tr>
            </tbody>
            <tfoot><tr className="border-t border-black font-bold">
              <td className="px-2 py-2" colSpan={3}>Total</td><td className="px-2 py-2 text-right num">{totalQty}</td><td />
              <td className="px-2 py-2 text-right num">{fm(goodsTaxable)}</td><td className="px-2 py-2 text-right num">{fm(goodsTax)}</td><td className="px-3 py-2 text-right num">{fm(goodsTaxable + (rcmSale ? 0 : goodsTax))}</td>
            </tr></tfoot>
          </table>
        </div>

        {/* words, HSN, totals */}
        <div className="mt-4 grid grid-cols-1 gap-4 [&>*]:min-w-0 md:grid-cols-[1fr_300px] print:grid-cols-[1fr_270px]">
          <div className="space-y-3">
            <div className={`${box} px-4 py-2`}>
              <p>Amount in Words</p>
              <p className="font-bold">{p.amount_in_words}</p>
              {fx && p.amount_in_words_inr && <p className="text-[12px]">In rupees: {p.amount_in_words_inr}</p>}
            </div>
            {exportNote && <p className={`${box} px-4 py-2 text-[12px] font-bold uppercase`}>{exportNote}</p>}
            {rcmText && <div className={`${box} px-4 py-2 text-[12px]`}><p className="font-bold">{rcmText}</p>{rcmTaxText && <p>{rcmTaxText}</p>}</div>}
            {p.hsn_summary?.length > 0 && totalTax > 0 && (
              <div className={`${box} overflow-hidden`}>
                <p className="border-b border-black px-4 py-1.5 font-bold">HSN/SAC Summary</p>
                <div className="overflow-x-auto">
                  <table className="no-grid w-full min-w-[400px] text-center text-[12px] [&_td]:border-black [&_th]:border-black [&_td:not(:last-child)]:border-r [&_th:not(:last-child)]:border-r">
                    <thead><tr className="border-b border-black font-bold"><th className="px-2 py-1">HSN/SAC</th><th className="px-2 py-1">Taxable Value</th><th className="px-2 py-1">Rate</th>
                      {igst ? <th className="px-2 py-1">IGST</th> : <><th className="px-2 py-1">CGST</th><th className="px-2 py-1">SGST</th></>}<th className="px-2 py-1">Total Tax</th></tr></thead>
                    <tbody>{p.hsn_summary.map((h: any, k: number) => (
                      <tr key={k} className={k ? 'border-t border-slate-300' : ''}>
                        <td className="px-2 py-1">{h.hsn_sac ?? '—'}</td><td className="px-2 py-1 num">{fm(h.taxable)}</td><td className="px-2 py-1">{h.gst_rate}%</td>
                        {igst ? <td className="px-2 py-1 num">{fm(h.igst)}</td> : <><td className="px-2 py-1 num">{fm(h.cgst)}</td><td className="px-2 py-1 num">{fm(h.sgst)}</td></>}
                        <td className="px-2 py-1 num">{fm(h.cgst + h.sgst + h.igst)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </div>
            )}
            {((sales && p.bank) || (sales && p.terms) || v.narration) && (
              <div className={`${box} grid gap-3 px-4 py-2 text-[12px] ${sales && p.bank && sales && p.terms ? 'md:grid-cols-2 print:grid-cols-2' : ''}`}>
                {sales && p.bank && <div>
                  <p className="font-bold">Bank Details</p>
                  <p>{p.bank.name}{p.bank.branch && `, ${p.bank.branch}`}</p>
                  {p.bank.account_no && <p>A/c No: {p.bank.account_no}</p>}
                  {p.bank.ifsc && <p>IFSC: {p.bank.ifsc}</p>}
                </div>}
                {sales && p.terms && <div>
                  <p className="font-bold">Terms &amp; Conditions</p>
                  <ol className="list-decimal pl-4">{p.terms.split('\n').filter(Boolean).map((t: string) => <li key={t}>{t}</li>)}</ol>
                </div>}
                {v.narration && <p className="md:col-span-2 print:col-span-2"><b>Note:</b> {v.narration}</p>}
              </div>
            )}
          </div>
          <div className="self-start">
            <div className={`${box} divide-y divide-slate-300 overflow-hidden`}>
              {taxedCharges.length > 0 && <Line k="Items value" val={money(cv(goodsTaxable))} />}
              {taxedCharges.map((c: any) => <Line key={c.id} k={`${c.description} (GST ${n(c.gst_rate)}%)`} val={money(cv(c.taxable_value))} />)}
              <Line k="Taxable Value" val={money(cv(v.taxable_amount))} />
              {!rcmSale && n(v.cgst) > 0 && <Line k={`CGST${rate('cgst')}`} val={money(cv(v.cgst))} />}
              {!rcmSale && n(v.sgst) > 0 && <Line k={`SGST${rate('sgst')}`} val={money(cv(v.sgst))} />}
              {!rcmSale && n(v.igst) > 0 && <Line k={`IGST${rate('igst')}`} val={money(cv(v.igst))} />}
              {!rcmSale && n(v.cess) > 0 && <Line k="Cess" val={money(cv(v.cess))} />}
              {rcmSale && totalTax > 0 && <Line k="GST (paid by recipient, RCM)" val="0.00" />}
              {afterCharges.map((c: any) => <Line key={c.id} k={c.description} val={money(cv(c.taxable_value))} />)}
              {n(v.round_off) !== 0 && <Line k="Round Off" val={money(cv(v.round_off))} />}
              <div className="!border-y-2 !border-black px-3 py-2 text-[16px] font-extrabold"><div className="flex justify-between gap-3"><span>Grand Total</span><span className="num">{fx ? `${fx.code} ${money(fx.fc_total ?? cv(v.total))}` : rupees(v.total)}</span></div></div>
              {fx && <Line k="In rupees" val={rupees(v.total)} />}
              {tds > 0 && <Line k={`TDS${v.meta.tds.section ? ` u/s ${v.meta.tds.section}` : ''}`} val={money(tds)} />}
              {tds > 0 && <Line k="Net Payable" val={rupees(n(v.total) - tds)} strong />}
            </div>
            {p.balance && (
              <div className={`${box} mt-3 divide-y divide-slate-300 overflow-hidden text-[12.5px]`}>
                <Line k="Previous balance" val={money(p.balance.previous)} />
                <Line k="This bill" val={money(p.balance.this_bill)} />
                <Line k="Total outstanding" val={rupees(p.balance.total)} strong />
              </div>
            )}
            {sales && p.upi && !fx && (
              <div className="mt-3 flex items-center justify-end gap-3">
                <div className="text-right text-[11px]"><p className="font-bold">Scan to pay</p><p>{p.upi}</p></div>
                <Qr text={upiUrl(p.upi, company?.name ?? '', n(v.total))} className="size-20" dark="#000000" />
              </div>
            )}
          </div>
        </div>

        {/* footer */}
        <div className="mt-6 grid grid-cols-[1fr_auto] items-stretch border-t border-black pt-3">
          <div className="flex items-center pr-4 italic">{sales && p.note ? p.note : 'Thank you for your business!'}</div>
          <div className="flex min-w-[220px] flex-col items-center justify-between border-l border-black pl-6 text-center">
            <p className="font-bold">For {company?.name}</p>
            {p.signature ? <img src={p.signature} alt="" className="my-1 max-h-14 max-w-[180px] object-contain grayscale" /> : <div className="h-12" />}
            <p className="w-full border-t border-black pt-1">Authorised Signatory</p>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Small brand line on top of every printed bill (the browser's own header / footer is switched off). */
function MadeWith() {
  return (
    <div className="flex justify-end px-6 pt-2 text-[11px] text-slate-500 md:px-10 print:px-2 print:pt-0">
      <span>Made with <b className="font-semibold text-navy">Clear</b><b className="font-semibold text-brand-700">Tally</b> · cleartally.in</span>
    </div>
  )
}

const Row = ({ k, v }: { k: string; v: unknown }) => (
  <div className="flex justify-between px-1 text-slate-600"><span>{k}</span><span className="font-medium text-slate-800 num">{money(v as number)}</span></div>
)

/** Receipt / payment / contra / journal voucher, printable. */
export function VoucherDocument({ v, company: own }: { v: any; company: Company | null }) {
  const company = (v.print?.company ?? own) as Company | null
  const dr = v.entries.filter((e: any) => n(e.debit) > 0)
  const cr = v.entries.filter((e: any) => n(e.credit) > 0)
  const p: Print = v.print ?? {}
  usePrintPage([VOUCHER_LABEL[v.type], v.number].filter(Boolean).join(' '))
  return (
    <div style={themeVars(v.print?.theme)} className="print-area doc-page relative mx-auto max-w-[860px] print:max-w-none overflow-hidden rounded-2xl bg-white text-[13px] shadow-lift ring-1 ring-slate-200/70">
      <div className="h-2 bg-gradient-to-r from-[var(--inv1)] to-[var(--inv2)]" />
      <div className="p-6 md:p-10 print:px-2 print:py-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            {v.print?.logo && <img src={v.print.logo} alt="" className="mb-2 max-h-12 max-w-[140px] object-contain" />}
            <p className="font-display text-xl font-extrabold text-[var(--inv1)]">{company?.name}</p>
            <p className="text-slate-500">{addr(company?.address, company?.city, company?.state_name)}</p>
            {company?.gstin && <p className="font-semibold">GSTIN: <span className="font-mono">{company.gstin}</span></p>}
          </div>
          <div className="text-right">
            <p className="font-display text-2xl font-extrabold uppercase text-[var(--inv1)]">{VOUCHER_LABEL[v.type]}</p>
            <p className="font-semibold text-slate-900">{v.number}</p>
            <p className="text-slate-500">{date(v.date)}</p>
          </div>
        </div>
        <div className="mt-6 rounded-2xl bg-gradient-to-r from-[var(--inv3)] to-white p-5 ring-1 ring-slate-200/70">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--inv2)]">Amount</p>
          <p className="font-display text-3xl font-extrabold text-slate-900 num">{rupees(v.total)}</p>
          <p className="mt-1 text-slate-600">{p.amount_in_words}</p>
        </div>
        <table className="no-grid mt-6 w-full">
          <thead><tr className="border-b border-slate-200 text-left text-[10.5px] font-semibold uppercase tracking-wider text-slate-500"><th className="py-2">Account</th><th className="py-2 text-right">Debit ₹</th><th className="py-2 text-right">Credit ₹</th></tr></thead>
          <tbody>{[...dr, ...cr].map((e: any) => (
            <tr key={e.id} className="border-b border-slate-100"><td className="py-2.5 font-medium text-slate-800">{e.ledger.name}</td><td className="py-2.5 text-right num">{n(e.debit) ? money(e.debit) : ''}</td><td className="py-2.5 text-right num">{n(e.credit) ? money(e.credit) : ''}</td></tr>
          ))}</tbody>
        </table>
        {(v.reference_no || v.narration) && <p className="mt-4 wrap-anywhere text-slate-600">{v.reference_no && <>Ref: <b>{breakable(v.reference_no)}</b>. </>}{v.narration}</p>}
        <div className="mt-14 flex justify-between text-[11px] text-slate-500">
          <div className="w-40 border-t border-slate-300 pt-1">Receiver's signature</div>
          <div className="w-40 border-t border-slate-300 pt-1 text-right">Authorised signatory</div>
        </div>
      </div>
    </div>
  )
}

const dmy = (d?: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('-') : '')
/** "Batch B1 · Lot L9 · Mfg 01-01-2026 · Exp 31-12-2027 · Chassis no. MBLHA10", only what was entered (own fields last). */
export const batchText = (i: any) => [i.batch_no && `Batch ${i.batch_no}`, i.lot_no && `Lot ${i.lot_no}`, i.mfg_date && `Mfg ${dmy(i.mfg_date)}`, i.exp_date && `Exp ${dmy(i.exp_date)}`, ...Object.entries(i.custom_values ?? {}).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`)].filter(Boolean).join(' · ')

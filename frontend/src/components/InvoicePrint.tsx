import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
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
  ship_state?: string | null; udyam?: { no: string; type: string | null; activity: string | null } | null; balance?: { previous: number; this_bill: number; total: number } | null
  title?: string; logo?: string | null; theme?: string; layout?: string; signature?: string | null; share_path?: string | null
  company?: Company
}

const TITLE: Record<string, string> = { sales: 'Tax Invoice', purchase: 'Purchase Bill', credit_note: 'Credit Note', debit_note: 'Debit Note',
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

function Qr({ text, className = 'size-24', dark = '#0d2d57' }: { text: string; className?: string; dark?: string }) {
  const [src, setSrc] = useState('')
  useEffect(() => { QRCode.toDataURL(text, { margin: 0, width: text.length > 300 ? 640 : 260, errorCorrectionLevel: 'L', color: { dark } }).then(setSrc).catch(() => setSrc('')) }, [text, dark])
  return src ? <img src={src} alt="QR code" className={className} /> : null
}
const upiUrl = (upi: string, name: string, amount: number) => `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(name)}&am=${amount.toFixed(2)}&cu=INR`

/** A4-style GST invoice used for sales, purchases, credit and debit notes. Prints cleanly with Ctrl+P. */
export function InvoiceDocument({ v, company: own }: { v: any; company: Company | null }) {
  const p: Print = v.print ?? {}
  const company = (p.company ?? own) as Company | null
  const igst = n(v.igst) > 0
  const sales = v.type !== 'purchase' && v.type !== 'debit_note' && v.type !== 'purchase_order'
  const title = p.title ?? (v.type === 'sales' && !company?.gstin ? 'Bill of Supply' : TITLE[v.type] ?? VOUCHER_LABEL[v.type])
  const party = v.party ?? {}
  const goods = v.items.filter((i: any) => i.line_kind !== 'charge')
  const charges = v.items.filter((i: any) => i.line_kind === 'charge')
  const taxedCharges = charges.filter((i: any) => i.tax_category !== 'non_gst')
  const afterCharges = charges.filter((i: any) => i.tax_category === 'non_gst')
  const totalQty = goods.reduce((s: number, i: any) => s + n(i.qty), 0)
  const totalTax = n(v.cgst) + n(v.sgst) + n(v.igst) + n(v.cess)
  const goodsTaxable = goods.reduce((s: number, i: any) => s + n(i.taxable_value), 0)
  const goodsTax = goods.reduce((s: number, i: any) => s + n(i.cgst) + n(i.sgst) + n(i.igst), 0)
  const initials = (company?.name ?? '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  const ship = v.meta?.ship_to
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
  const noLabel = DOC_NO[v.type] ?? (v.type === 'credit_note' ? 'Credit note no.' : v.type === 'debit_note' ? 'Debit note no.' : sales ? 'Invoice no.' : 'Our ref. no.')
  const third: [string, string] = v.type === 'purchase' ? ['Supplier bill no.', v.reference_no || '—']
    : v.type === 'credit_note' || v.type === 'debit_note' ? ['Against invoice', [v.reference_no, v.reference_date && date(v.reference_date)].filter(Boolean).join(' · ') || '—']
    : v.due_date && !DOC_NO[v.type] ? ['Due date', date(v.due_date)] : v.due_date && (v.type === 'quotation' || v.type === 'proforma') ? ['Valid till', date(v.due_date)] : ['Reference', v.reference_no || '—']

  usePrintPage([v.number, v.party_name ?? v.party?.name].filter(Boolean).join(' - '))

  return (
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
            {v.type === 'sales' && <p className="mt-1 text-[11px] font-semibold uppercase tracking-[.18em] text-[var(--inv2)]">Original for recipient</p>}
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
              <p className="mt-0.5 font-semibold text-slate-900">{val}</p>
            </div>
          ))}
        </div>

        {eway?.ewb_no && (
          <div className="mt-3 grid gap-x-6 gap-y-1 rounded-xl border border-slate-200 px-4 py-2.5 text-[11.5px] md:grid-cols-2 print:grid-cols-2">
            {eway?.ewb_no && <p><b className="text-slate-800">E-way bill:</b> <span className="font-mono">{eway.ewb_no}</span>{eway.ewb_date && ` · ${date(eway.ewb_date)}`}</p>}
            {(eway?.vehicle_no || eway?.transporter) && <p><b className="text-slate-800">Vehicle:</b> {[eway.vehicle_no, eway.transporter].filter(Boolean).join(' · ')}</p>}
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
              <p className="text-slate-500">{fullAddr(ship.address, ship.city, p.ship_state, ship.pincode)}</p>
              {ship.gstin && <p className="font-semibold text-slate-800">GSTIN: <span className="font-mono">{ship.gstin}</span></p>}
            </> : <>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--inv2)]">Other details</p>
              {(party.state_name || v.place_of_supply) && <p className="mt-1 text-slate-500">State: <b className="text-slate-700">{party.state_name ?? v.place_of_supply}</b>{party.state_code && ` (${party.state_code})`}</p>}
            </>}
            <p className="mt-1 text-slate-500">Reverse charge: <b className="text-slate-700">{v.reverse_charge ? 'Yes' : 'No'}</b>{v.type !== 'purchase' && v.reference_no && <> · Ref: <b className="text-slate-700">{v.reference_no}</b></>}</p>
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
                <td className="px-3 py-2.5 text-right num">{fm(goodsTaxable + goodsTax)}</td>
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
            {n(v.cgst) > 0 && <Row k="CGST" v={cv(v.cgst)} />}
            {n(v.sgst) > 0 && <Row k="SGST" v={cv(v.sgst)} />}
            {n(v.igst) > 0 && <Row k="IGST" v={cv(v.igst)} />}
            {n(v.cess) > 0 && <Row k="Cess" v={cv(v.cess)} />}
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
        {(v.reference_no || v.narration) && <p className="mt-4 text-slate-600">{v.reference_no && <>Ref: <b>{v.reference_no}</b>. </>}{v.narration}</p>}
        <div className="mt-14 flex justify-between text-[11px] text-slate-500">
          <div className="w-40 border-t border-slate-300 pt-1">Receiver's signature</div>
          <div className="w-40 border-t border-slate-300 pt-1 text-right">Authorised signatory</div>
        </div>
      </div>
    </div>
  )
}

const dmy = (d?: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('-') : '')
/** "Batch B1 · Lot L9 · Mfg 01-01-2026 · Exp 31-12-2027", only what was entered. */
export const batchText = (i: any) => [i.batch_no && `Batch ${i.batch_no}`, i.lot_no && `Lot ${i.lot_no}`, i.mfg_date && `Mfg ${dmy(i.mfg_date)}`, i.exp_date && `Exp ${dmy(i.exp_date)}`].filter(Boolean).join(' · ')

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import type { Company } from '../lib/auth'
import { date, money, rupees, VOUCHER_LABEL } from '../lib/format'

type Print = {
  amount_in_words: string
  place_of_supply: string | null
  bank: { name: string; account_no: string | null; ifsc: string | null } | null
  terms: string | null
  note: string | null
  upi: string | null
  hsn_summary: { hsn_sac: string | null; gst_rate: number; taxable: number; cgst: number; sgst: number; igst: number }[]
}

const TITLE: Record<string, string> = { sales: 'Tax Invoice', purchase: 'Purchase Bill', credit_note: 'Credit Note', debit_note: 'Debit Note' }
const addr = (...p: (string | null | undefined)[]) => p.filter(Boolean).join(', ')
const n = (v: unknown) => Number(v ?? 0)

function UpiQr({ upi, name, amount }: { upi: string; name: string; amount: number }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    const url = `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(name)}&am=${amount.toFixed(2)}&cu=INR`
    QRCode.toDataURL(url, { margin: 0, width: 220, color: { dark: '#0d2d57' } }).then(setSrc).catch(() => setSrc(''))
  }, [upi, name, amount])
  return src ? <img src={src} alt="UPI QR code" className="size-24" /> : null
}

/** A4-style GST invoice used for sales, purchases, credit and debit notes. Prints cleanly with Ctrl+P. */
export function InvoiceDocument({ v, company }: { v: any; company: Company | null }) {
  const p: Print = v.print ?? {}
  const igst = n(v.igst) > 0
  const sales = v.type === 'sales' || v.type === 'credit_note'
  const title = v.type === 'sales' && !company?.gstin ? 'Bill of Supply' : TITLE[v.type] ?? VOUCHER_LABEL[v.type]
  const party = v.party ?? {}
  const totalQty = v.items.reduce((s: number, i: any) => s + n(i.qty), 0)
  const totalTax = n(v.cgst) + n(v.sgst) + n(v.igst) + n(v.cess)
  const initials = (company?.name ?? '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()

  return (
    <div className="print-area relative mx-auto max-w-[860px] print:max-w-none overflow-hidden rounded-2xl bg-white text-[13px] text-slate-700 shadow-lift ring-1 ring-slate-200/70">
      {v.status === 'cancelled' && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <span className="-rotate-12 rounded-xl border-4 border-red-500/60 px-6 py-2 font-display text-5xl font-extrabold tracking-widest text-red-500/60">CANCELLED</span>
        </div>
      )}
      <div className="h-2 bg-gradient-to-r from-navy via-brand-700 to-mint" />

      <div className="p-6 md:p-10 print:px-2 print:py-4">
        {/* header */}
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-navy to-brand-700 font-display text-xl font-extrabold text-white">{initials}</div>
            <div>
              <p className="font-display text-xl font-extrabold text-navy">{company?.name}</p>
              <p className="max-w-xs text-slate-500">{addr(company?.address, company?.city, company?.pincode && `${company?.state_name ?? ''} - ${company.pincode}`)}</p>
              <p className="mt-1 text-slate-500">{[company?.phone && `Ph: ${company.phone}`, company?.email].filter(Boolean).join(' · ')}</p>
              {company?.gstin && <p className="mt-1 font-semibold text-slate-800">GSTIN: <span className="font-mono tracking-wide">{company.gstin}</span></p>}
            </div>
          </div>
          <div className="text-right">
            <p className="font-display text-[26px] font-extrabold uppercase leading-none tracking-tight text-navy">{title}</p>
            {v.type === 'sales' && <p className="mt-1 text-[11px] font-semibold uppercase tracking-[.18em] text-brand-700">Original for recipient</p>}
          </div>
        </div>

        {/* meta strip */}
        <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-slate-200 ring-1 ring-slate-200 md:grid-cols-4 print:grid-cols-4">
          {[
            [sales ? 'Invoice no.' : 'Our ref. no.', v.number],
            ['Date', date(v.date)],
            [v.type === 'purchase' ? 'Supplier bill no.' : v.due_date ? 'Due date' : 'Reference', v.type === 'purchase' ? v.reference_no || '—' : v.due_date ? date(v.due_date) : v.reference_no || '—'],
            ['Place of supply', p.place_of_supply ?? '—'],
          ].map(([k, val]) => (
            <div key={k} className="bg-slate-50 px-4 py-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{k}</p>
              <p className="mt-0.5 font-semibold text-slate-900">{val}</p>
            </div>
          ))}
        </div>

        {/* parties */}
        <div className="mt-6 grid gap-4 md:grid-cols-2 print:grid-cols-2">
          <div className="rounded-xl border border-slate-200 p-4">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-brand-700">{sales ? 'Bill to' : 'Supplier'}</p>
            <p className="mt-1 font-display text-[15px] font-bold text-slate-900">{party.name ?? v.party_name ?? 'Cash sale'}</p>
            <p className="text-slate-500">{addr(party.address, party.city, party.state_name)}</p>
            {party.phone && <p className="text-slate-500">Ph: {party.phone}</p>}
            {(party.gstin || v.party_gstin) && <p className="mt-1 font-semibold text-slate-800">GSTIN: <span className="font-mono">{party.gstin || v.party_gstin}</span></p>}
          </div>
          <div className="rounded-xl border border-slate-200 p-4">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-brand-700">{sales ? 'Ship to' : 'Deliver to'}</p>
            <p className="mt-1 font-display text-[15px] font-bold text-slate-900">{sales ? party.name ?? v.party_name ?? '—' : company?.name}</p>
            <p className="text-slate-500">{sales ? addr(party.address, party.city, party.state_name) : addr(company?.address, company?.city, company?.state_name)}</p>
            <p className="mt-1 text-slate-500">Reverse charge: <b className="text-slate-700">{v.reverse_charge ? 'Yes' : 'No'}</b>{v.type !== 'purchase' && v.reference_no && <> · Ref: <b className="text-slate-700">{v.reference_no}</b></>}</p>
          </div>
        </div>

        {/* items */}
        <div className="mt-6 overflow-x-auto rounded-xl ring-1 ring-slate-200">
          <table className="w-full min-w-[640px]">
            <thead>
              <tr className="bg-navy text-left text-[10.5px] font-semibold uppercase tracking-wider text-white">
                <th className="px-3 py-2.5 w-8">#</th>
                <th className="px-3 py-2.5">Item</th>
                <th className="px-3 py-2.5">HSN/SAC</th>
                <th className="px-3 py-2.5 text-right">Qty</th>
                <th className="px-3 py-2.5 text-right">Rate</th>
                <th className="px-3 py-2.5 text-right">Taxable</th>
                <th className="px-3 py-2.5 text-right">GST</th>
                <th className="px-3 py-2.5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {v.items.map((i: any, k: number) => (
                <tr key={i.id} className="border-t border-slate-100 odd:bg-white even:bg-slate-50/60">
                  <td className="px-3 py-2.5 text-slate-400">{k + 1}</td>
                  <td className="px-3 py-2.5 font-semibold text-slate-900">{i.description}{n(i.discount_amount) > 0 && <span className="block text-[11px] font-normal text-slate-500">Discount {n(i.discount_percent) ? `${n(i.discount_percent)}%` : ''} ₹{money(i.discount_amount)}</span>}</td>
                  <td className="px-3 py-2.5 font-mono text-slate-500">{i.hsn_sac}</td>
                  <td className="px-3 py-2.5 text-right num">{n(i.qty)} <span className="text-slate-400">{i.unit}</span></td>
                  <td className="px-3 py-2.5 text-right num">{money(i.rate)}</td>
                  <td className="px-3 py-2.5 text-right num">{money(i.taxable_value)}</td>
                  <td className="px-3 py-2.5 text-right num"><span className="block">{money(n(i.cgst) + n(i.sgst) + n(i.igst))}</span><span className="text-[11px] text-slate-400">{n(i.gst_rate)}%</span></td>
                  <td className="px-3 py-2.5 text-right font-semibold text-slate-900 num">{money(i.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                <td className="px-3 py-2.5" colSpan={3}>Total</td>
                <td className="px-3 py-2.5 text-right num">{totalQty}</td>
                <td />
                <td className="px-3 py-2.5 text-right num">{money(v.taxable_amount)}</td>
                <td className="px-3 py-2.5 text-right num">{money(totalTax)}</td>
                <td className="px-3 py-2.5 text-right num">{money(n(v.taxable_amount) + totalTax)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* words + totals */}
        <div className="mt-6 grid grid-cols-1 gap-6 [&>*]:min-w-0 md:grid-cols-[1fr_280px] print:grid-cols-[1fr_260px]">
          <div className="space-y-4">
            <div className="rounded-xl bg-brand-50/70 p-4 ring-1 ring-brand-100">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-brand-700">Amount in words</p>
              <p className="mt-1 font-semibold text-slate-900">{p.amount_in_words}</p>
            </div>
            {p.hsn_summary?.length > 0 && totalTax > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-[11.5px]">
                  <thead><tr className="border-b border-slate-200 text-left text-[10px] uppercase tracking-wider text-slate-500">
                    <th className="py-1.5">HSN/SAC</th><th className="py-1.5 text-right">Taxable</th><th className="py-1.5 text-right">Rate</th>
                    {igst ? <th className="py-1.5 text-right">IGST</th> : <><th className="py-1.5 text-right">CGST</th><th className="py-1.5 text-right">SGST</th></>}
                    <th className="py-1.5 text-right">Total tax</th>
                  </tr></thead>
                  <tbody>{p.hsn_summary.map((h, k) => (
                    <tr key={k} className="border-b border-slate-100">
                      <td className="py-1.5 font-mono">{h.hsn_sac ?? '—'}</td><td className="py-1.5 text-right num">{money(h.taxable)}</td><td className="py-1.5 text-right">{h.gst_rate}%</td>
                      {igst ? <td className="py-1.5 text-right num">{money(h.igst)}</td> : <><td className="py-1.5 text-right num">{money(h.cgst)}</td><td className="py-1.5 text-right num">{money(h.sgst)}</td></>}
                      <td className="py-1.5 text-right num">{money(h.cgst + h.sgst + h.igst)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Row k="Taxable value" v={v.taxable_amount} />
            {n(v.cgst) > 0 && <Row k="CGST" v={v.cgst} />}
            {n(v.sgst) > 0 && <Row k="SGST" v={v.sgst} />}
            {n(v.igst) > 0 && <Row k="IGST" v={v.igst} />}
            {n(v.cess) > 0 && <Row k="Cess" v={v.cess} />}
            {n(v.round_off) !== 0 && <Row k="Round off" v={v.round_off} />}
            <div className="!mt-3 flex items-center justify-between rounded-xl bg-gradient-to-r from-navy to-brand-800 px-4 py-3 text-white">
              <span className="text-sm font-semibold">Grand total</span>
              <span className="font-display text-xl font-extrabold num">{rupees(v.total)}</span>
            </div>
          </div>
        </div>

        {/* bank, terms, sign */}
        <div className="mt-8 grid gap-6 border-t border-dashed border-slate-200 pt-6 md:grid-cols-3 print:grid-cols-3">
          <div>
            {sales && p.bank && (
              <>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Bank details</p>
                <p className="mt-1 font-semibold text-slate-900">{p.bank.name}</p>
                {p.bank.account_no && <p>A/c no: <span className="font-mono">{p.bank.account_no}</span></p>}
                {p.bank.ifsc && <p>IFSC: <span className="font-mono">{p.bank.ifsc}</span></p>}
              </>
            )}
            {sales && p.upi && (
              <div className="mt-3 flex items-center gap-3">
                <UpiQr upi={p.upi} name={company?.name ?? ''} amount={n(v.total)} />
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
            <div className="mt-14 w-44 border-t border-slate-300 pt-1 text-[11px] text-slate-500">Authorised signatory</div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-6 py-3 text-[11px] text-slate-500 md:px-10">
        <span>{sales && p.note ? p.note : 'This is a computer generated document.'}</span>
        <span>Made with <b className="text-navy">Clear</b><b className="text-brand-700">Tally</b></span>
      </div>
    </div>
  )
}

const Row = ({ k, v }: { k: string; v: unknown }) => (
  <div className="flex justify-between px-1 text-slate-600"><span>{k}</span><span className="font-medium text-slate-800 num">{money(v as number)}</span></div>
)

/** Receipt / payment / contra / journal voucher, printable. */
export function VoucherDocument({ v, company }: { v: any; company: Company | null }) {
  const dr = v.entries.filter((e: any) => n(e.debit) > 0)
  const cr = v.entries.filter((e: any) => n(e.credit) > 0)
  const p: Print = v.print ?? {}
  return (
    <div className="print-area relative mx-auto max-w-[860px] print:max-w-none overflow-hidden rounded-2xl bg-white text-[13px] shadow-lift ring-1 ring-slate-200/70">
      <div className="h-2 bg-gradient-to-r from-navy via-brand-700 to-mint" />
      <div className="p-6 md:p-10 print:px-2 print:py-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-display text-xl font-extrabold text-navy">{company?.name}</p>
            <p className="text-slate-500">{addr(company?.address, company?.city, company?.state_name)}</p>
            {company?.gstin && <p className="font-semibold">GSTIN: <span className="font-mono">{company.gstin}</span></p>}
          </div>
          <div className="text-right">
            <p className="font-display text-2xl font-extrabold uppercase text-navy">{VOUCHER_LABEL[v.type]}</p>
            <p className="font-semibold text-slate-900">{v.number}</p>
            <p className="text-slate-500">{date(v.date)}</p>
          </div>
        </div>
        <div className="mt-6 rounded-2xl bg-gradient-to-r from-brand-50 to-white p-5 ring-1 ring-brand-100">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-brand-700">Amount</p>
          <p className="font-display text-3xl font-extrabold text-slate-900 num">{rupees(v.total)}</p>
          <p className="mt-1 text-slate-600">{p.amount_in_words}</p>
        </div>
        <table className="mt-6 w-full">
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

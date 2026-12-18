import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Globe2, MapPin, Minus, Plus, Trash2, Truck } from 'lucide-react'
import { ApiError, api, post, put } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useItems, useLedgers, useStates, type Item, type Ledger } from '../lib/hooks'
import { money, rupees, today, VOUCHER_LABEL } from '../lib/format'
import { Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui'
import { Picker } from '../components/Picker'
import { QuickParty } from './Parties'
import { QuickItem, rateOptions } from './Items'
import { TDS_SECTIONS, tdsRate } from '../lib/tds'
import { enterNav, useSaveKeys } from '../lib/shortcuts'
import { CURRENCIES } from '../lib/countries'

type Line = { key: number; item_id: number | null; description: string; hsn_sac: string; qty: string; unit: string; rate: string; discount_percent: string; gst_rate: string; incl: boolean
  note: string; noteOn: boolean; ledger_id: number | null; rcm: boolean; rcmSet?: boolean; batch_no: string; lot_no: string; mfg_date: string; exp_date: string; custom: Record<string, string>
  /** taxable value typed by the user (the rate is worked out from it); null = qty x rate */
  tv?: string | null }

const CONFIG: Record<string, { title: string; party: string; partyKind: 'customer' | 'supplier'; base: string; priceField: 'sale_price' | 'purchase_price' }> = {
  sales: { title: 'Sale invoice', party: 'Customer', partyKind: 'customer', base: '/sales', priceField: 'sale_price' },
  purchase: { title: 'Purchase bill', party: 'Supplier', partyKind: 'supplier', base: '/purchases', priceField: 'purchase_price' },
  credit_note: { title: 'Sales return (credit note)', party: 'Customer', partyKind: 'customer', base: '/sales-returns', priceField: 'sale_price' },
  debit_note: { title: 'Purchase return (debit note)', party: 'Supplier', partyKind: 'supplier', base: '/purchase-returns', priceField: 'purchase_price' },
  sales_debit_note: { title: 'Debit note to customer', party: 'Customer', partyKind: 'customer', base: '/sales-debit-notes', priceField: 'sale_price' },
  quotation: { title: 'Quotation', party: 'Customer', partyKind: 'customer', base: '/quotations', priceField: 'sale_price' },
  proforma: { title: 'Proforma invoice', party: 'Customer', partyKind: 'customer', base: '/proforma-invoices', priceField: 'sale_price' },
  sales_order: { title: 'Sales order', party: 'Customer', partyKind: 'customer', base: '/sales-orders', priceField: 'sale_price' },
  delivery_challan: { title: 'Delivery challan', party: 'Customer', partyKind: 'customer', base: '/delivery-challans', priceField: 'sale_price' },
  purchase_order: { title: 'Purchase order', party: 'Supplier', partyKind: 'supplier', base: '/purchase-orders', priceField: 'purchase_price' },
}

type Charge = { key: number; name: string; amount: string; minus: boolean; gst: string; ledger_id?: number | null }
type Ship = { name: string; address: string; city: string; state_code: string; pincode: string; gstin: string }
type EDoc = { irn: string; ack_no: string; ack_date: string; signed_qr: string; ewb_no: string; ewb_date: string; vehicle_no: string; transporter: string; transporter_id: string; distance_km: string }
const noShip: Ship = { name: '', address: '', city: '', state_code: '', pincode: '', gstin: '' }
const noEDoc: EDoc = { irn: '', ack_no: '', ack_date: '', signed_qr: '', ewb_no: '', ewb_date: '', vehicle_no: '', transporter: '', transporter_id: '', distance_km: '' }
const noNulls = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v ?? '']))
const CHARGE_NAMES = ['Freight', 'Packing', 'Loading', 'Insurance', 'Transport', 'Other charges']

let seq = 1
const blank = (): Line => ({ key: seq++, item_id: null, description: '', hsn_sac: '', qty: '1', unit: '', rate: '', discount_percent: '', gst_rate: '18', incl: false, note: '', noteOn: false, ledger_id: null, rcm: false, batch_no: '', lot_no: '', mfg_date: '', exp_date: '', custom: {} })
const r2 = (n: number) => Math.round(n * 100) / 100
/** Taxable value of a line: qty x rate less discount (GST taken out if the rate includes it). Same maths as the server. */
function lineValue(l: Pick<Line, 'qty' | 'rate' | 'discount_percent' | 'incl' | 'tv'>, gstRate: number) {
  const gross = r2(Number(l.qty || 0) * Number(l.rate || 0))
  const net = r2(gross - r2((gross * Number(l.discount_percent || 0)) / 100))
  const value = l.incl && gstRate > 0 ? r2(net / (1 + gstRate / 100)) : net
  // a typed taxable value is kept to the paisa when it is within rounding of qty x rate
  const typed = l.tv != null && l.tv !== '' ? Number(l.tv) : null
  return typed != null && !Number.isNaN(typed) && Math.abs(typed - value) <= Math.max(0.01, Math.abs(Number(l.qty || 0)) * 0.01) ? r2(typed) : value
}
/** The rate that gives this taxable value for the line's qty, discount and GST (when the rate includes GST). */
function rateFor(l: Pick<Line, 'qty' | 'discount_percent' | 'incl' | 'gst_rate'>, taxable: number) {
  const qty = Number(l.qty || 0)
  const left = 1 - Number(l.discount_percent || 0) / 100
  if (!qty || left <= 0) return ''
  const withTax = l.incl && Number(l.gst_rate) > 0 ? taxable * (1 + Number(l.gst_rate) / 100) : taxable
  return String(r2(withTax / (qty * left)))
}

export default function InvoiceForm({ type }: { type: keyof typeof CONFIG }) {
  const cfg = CONFIG[type]
  const { id } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { company } = useAuth()
  const { data: parties = [] } = useLedgers('party,cash,bank')
  const banks = parties.filter((l) => l.type === 'bank')
  const { data: items = [] } = useItems()
  const { data: states = [] } = useStates()
  const existing = useQuery({ queryKey: ['voucher', id], queryFn: () => api(`/vouchers/${id}`), enabled: !!id })
  const [params] = useSearchParams()
  const fromId = !id ? params.get('from') : null
  // "Duplicate" on a saved bill (like Tally's Duplicate Vch): same party, lines and charges, new no. and today's date
  const dupId = !id && !fromId ? params.get('dup') : null
  const srcId = fromId ?? dupId
  const source = useQuery({ queryKey: ['voucher', srcId], queryFn: () => api(`/vouchers/${srcId}`), enabled: !!srcId })

  const [partyId, setPartyId] = useState<number | null>(null)
  const [partyUnlocked, setPartyUnlocked] = useState(false)
  const [confirmParty, setConfirmParty] = useState(false)
  const [vDate, setVDate] = useState(today())
  const [pos, setPos] = useState('')
  const [refNo, setRefNo] = useState('')
  const [refDate, setRefDate] = useState('')
  const [narration, setNarration] = useState('')
  const [lines, setLines] = useState<Line[]>([blank()])
  const [charges, setCharges] = useState<Charge[]>([])
  const [number, setNumber] = useState('')
  const [series, setSeries] = useState('')
  const [shipOn, setShipOn] = useState(false)
  const [ship, setShip] = useState<Ship>(noShip)
  // ship to another saved party (consignee): picked from the list, address filled from that party
  const [shipPartyId, setShipPartyId] = useState<number | null>(null)
  const [edoc, setEdoc] = useState<EDoc>(noEDoc)
  const [edocOn, setEdocOn] = useState(false)
  const edocSetting = !!company?.settings?.einvoice_on
  const [meta, setMeta] = useState<Record<string, any>>({})
  const [showBal, setShowBal] = useState(false)
  // sales under reverse charge (transporter / GTA): the customer pays the GST; the bill shows it for information
  const [rcmSale, setRcmSale] = useState(false)
  const [inrText, setInrText] = useState<string | null>(null)
  const [tdsOn, setTdsOn] = useState(false)
  const [tdsSection, setTdsSection] = useState('194J')
  const [tdsAmt, setTdsAmt] = useState('')
  const [newParty, setNewParty] = useState<string | null>(null)
  const [newItem, setNewItem] = useState<{ key: number; name: string } | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const nextNo = useQuery({ queryKey: ['next', type, vDate, series], queryFn: () => api('/vouchers/next-number', { query: { type, date: vDate, series: series || undefined } }), enabled: !id })
  const allSeries = useQuery({ queryKey: ['series'], queryFn: () => api<{ voucher_type: string; name: string; numbering?: string }[]>('/series'), staleTime: 60_000 })
  const mySeries = (allSeries.data ?? []).filter((x) => x.voucher_type === type)
  // Settings > Bill numbers: "Automatic" fixes the bill no.; "Automatic + manual" lets it be typed
  const seriesName = (id ? existing.data?.series : series) || 'Main'
  // Settings > Invoice: reference no./date and order no./date can be switched off (purchase and notes always keep theirs)
  const st = company?.settings ?? {}
  const ownRef = !['purchase', 'credit_note', 'debit_note', 'sales_debit_note'].includes(type)
  const hasRef = !ownRef || !st.hide_ref_no || !!refNo || !!refDate
  const hasOrderNo = ['sales', 'proforma', 'delivery_challan', 'purchase'].includes(type) && (type === 'purchase' || !st.hide_order_no || !!meta.order_no || !!meta.order_date)
  const autoOnly = mySeries.find((x) => x.name === seriesName)?.numbering === 'auto'

  useEffect(() => {
    const copy = !existing.data
    const v = existing.data ?? source.data
    if (!v) return
    setPartyId(v.party_ledger_id); setPos(v.place_of_supply ?? ''); setNarration(v.narration ?? '')
    if (copy && dupId) {
      // a duplicate: the supplier's bill no. / reference is not copied (it is a new bill)
      setRefNo(''); setRefDate('')
    } else if (copy) {
      // made from a quotation / order: same lines and party, new number and today's date, source no. as reference (an order's no. as order no.)
      if (v.type === 'sales_order' || v.type === 'purchase_order') { setRefNo(v.reference_no ?? ''); setRefDate(v.reference_date ?? '') } else { setRefNo(v.number ?? ''); setRefDate(v.date ?? '') }
    } else {
      setVDate(v.date); setRefNo(v.reference_no ?? ''); setRefDate(v.reference_date ?? ''); setNumber(v.number ?? '')
    }
    const { converted_to: _c, source: _s, einvoice: _e, ...m } = v.meta ?? {}
    setMeta(copy && dupId ? { ship_to: m.ship_to, bank_ledger_id: m.bank_ledger_id, currency: m.currency, export: m.export, ...(m.terms !== undefined ? { terms: m.terms } : {}), ...(m.terms_hide ? { terms_hide: true } : {}), ...(m.cash_customer ? { cash_customer: m.cash_customer } : {}), ...(m.dispatched_through ? { dispatched_through: m.dispatched_through } : {}), ...(m.destination ? { destination: m.destination } : {}) }
      : copy ? { ship_to: m.ship_to, bank_ledger_id: m.bank_ledger_id, ...(m.terms !== undefined ? { terms: m.terms } : {}), ...(m.terms_hide ? { terms_hide: true } : {}), ...(m.cash_customer ? { cash_customer: m.cash_customer } : {}),
      ...(v.type === 'sales_order' || v.type === 'purchase_order' ? { order_no: v.number, order_date: v.date } : m.order_no ? { order_no: m.order_no, order_date: m.order_date } : {}) } : (v.meta ?? {}))
    setShowBal(!!m.show_balance)
    setRcmSale(!!v.reverse_charge && ['sales', 'credit_note', 'sales_debit_note'].includes(type))
    if (m.tds) { setTdsOn(true); setTdsAmt(String(m.tds.amount)); if (m.tds.section) setTdsSection(m.tds.section) }
    if (m.ship_to) { setShipOn(true); setShip({ ...noShip, ...noNulls(m.ship_to) }) }
    if (!copy && (m.einvoice || m.eway)) { setEdocOn(true); setEdoc({ ...noEDoc, ...noNulls(m.einvoice ?? {}), ...noNulls(m.eway ?? {}) }) }
    setCharges(v.items.filter((i: any) => i.line_kind === 'charge').map((i: any) => ({ key: seq++, name: i.description, amount: String(Math.abs(Number(i.rate))), minus: Number(i.rate) < 0, gst: i.tax_category === 'taxable' ? String(Number(i.gst_rate)) : '', ledger_id: i.ledger_id ?? null })))
    // a foreign-currency bill: show the rates as typed (in that currency), not the rupee value
    const fcr: (number | null)[] = m.currency?.fc_rates ?? []
    const nGoods = v.items.filter((i: any) => i.line_kind !== 'charge').length
    if (m.currency) setCharges((cs) => cs.map((c, k) => (fcr[nGoods + k] != null ? { ...c, amount: String(Math.abs(Number(fcr[nGoods + k]))) } : c)))
    setLines(v.items.filter((i: any) => i.line_kind !== 'charge').map((i: any, k: number) => ({ key: seq++, item_id: i.item_id, description: i.description, hsn_sac: i.hsn_sac ?? '', qty: String(Number(i.qty)), unit: i.unit ?? '', rate: String(fcr[k] != null ? Number(fcr[k]) : Number(i.rate)), discount_percent: Number(i.discount_percent) ? String(Number(i.discount_percent)) : '', gst_rate: String(Number(i.gst_rate)), incl: !!i.price_includes_tax,
      note: i.note ?? '', noteOn: !!i.note, ledger_id: i.ledger_id ?? null, rcm: !!i.rcm, rcmSet: true, batch_no: i.batch_no ?? '', lot_no: i.lot_no ?? '', mfg_date: i.mfg_date ?? '', exp_date: i.exp_date ?? '', custom: i.custom_values ?? {},
      // a taxable value typed on the bill (not exactly qty x rate) stays as it was saved
      tv: !m.currency && Math.abs(lineValue({ qty: String(Number(i.qty)), rate: String(Number(i.rate)), discount_percent: String(Number(i.discount_percent)), incl: !!i.price_includes_tax, tv: null }, Number(i.gst_rate)) - Number(i.taxable_value)) >= 0.005 ? String(Number(i.taxable_value)) : null })))
  }, [existing.data, source.data])

  // Settings > Invoice: terms off -> a new bill starts with "Don't print" (can still be turned on for one bill)
  useEffect(() => {
    if (id || srcId || !company?.settings?.terms_off) return
    setMeta((m) => (m.terms_hide !== undefined || typeof m.terms === 'string' ? m : { ...m, terms_hide: true }))
  }, [company?.id, company?.settings?.terms_off])

  const party = parties.find((p) => p.id === partyId)
  const fromPin = ((company as any)?.pincode ?? '').replace(/\D/g, '')
  const toPin = ((shipOn && ship.pincode) || (party as any)?.pincode || '').replace(/\D/g, '')
  const dist = useQuery({ queryKey: ['distance', fromPin, toPin], queryFn: () => api<{ km: number | null; message: string }>('/distance', { query: { from: fromPin, to: toPin } }),
    enabled: edocOn && fromPin.length === 6 && toPin.length === 6, staleTime: Infinity })
  const km = dist.data?.km
  const transporters = useQuery({ queryKey: ['eway-transporters'], queryFn: () => api<{ name: string; id: string; vehicle_no: string }[]>('/eway-transporters'), enabled: edocOn, staleTime: 60_000 })
  // no auto-fill: our km is a rough guess and the portal's own PIN-to-PIN figure can be far off it; empty = portal fills the exact km
  const distHint = `Leave empty: the e-way bill portal fills its exact PIN-to-PIN km${km ? ` (rough guess about ${km} km)` : ''}. Type a km only if your route is different.`
  // a customer with a saved ship-to address: use it on new bills
  useEffect(() => {
    if (id || srcId || !party) return
    setRcmSale(!!party.rcm_sales)
    const st = party.ship_to
    if (st?.address) { setShipOn(true); setShip({ ...noShip, ...noNulls(st as Record<string, unknown>) } as Ship) } else { setShipOn(false); setShip(noShip) }
  }, [partyId])
  const placeOfSupply = pos || party?.state_code || company?.state_code || ''
  const inter = placeOfSupply !== company?.state_code
  const salesSide = type === 'sales' || type === 'credit_note' || type === 'sales_debit_note'
  const purchaseSide = type === 'purchase' || type === 'debit_note'
  // accounts a purchase line can be booked under (purchase, expenses, fixed assets); one marked RCM turns RCM on
  const { data: allLedgers = [] } = useLedgers()
  const bookUnder = purchaseSide ? allLedgers.filter((l) => l.type !== 'party' && /purchase|expense|fixed asset/i.test(l.group?.name ?? '')) : []
  const pg = (party as any)?.gst_type as string | undefined
  // composition / unregistered business does not charge GST; nor does such a supplier
  const noGst = salesSide ? company?.gst_type === 'composition' || company?.gst_type === 'unregistered' : pg === 'composition' || pg === 'unregistered' || pg === 'consumer'

  // export / foreign party: currency, exchange rate and LUT
  const abroad = pg === 'overseas'
  const fxCode: string = meta.currency?.code ?? ''
  const fxRate = Number(meta.currency?.rate || 0)
  const fxOn = !!fxCode && fxCode !== 'INR'
  const lut = abroad && salesSide && meta.export?.type === 'WOPAY'
  const setFx = (patch: Record<string, unknown>) => setMeta((m) => ({ ...m, currency: { ...(m.currency ?? {}), ...patch } }))
  const setExp = (patch: Record<string, unknown>) => setMeta((m) => ({ ...m, export: { ...(m.export ?? {}), ...patch } }))
  // a new bill for a foreign party starts in that party's currency, under LUT (no IGST)
  useEffect(() => {
    if (id || !party) return
    if (pg === 'overseas') setMeta((m) => ({ ...m, currency: m.currency?.code ? m.currency : { code: party.currency || 'USD', rate: '' }, export: m.export?.type ? m.export : { type: salesSide ? 'WOPAY' : undefined } }))
    else setMeta((m) => { const { currency: _c, export: _e, ...rest } = m; return rest })
  }, [partyId])

  const rcmOn = rcmSale && salesSide && !noGst && !lut
  // live totals, same maths as the server (server is the source of truth on save)
  const totals = useMemo(() => {
    let taxable = 0, tax = 0, rcmTax = 0
    const rows = lines.map((l) => {
      const rate = (noGst && !l.rcm) || lut ? 0 : Number(l.gst_rate)
      const value = lineValue(l, rate)
      const t = inter ? r2((value * rate) / 100) : 2 * r2((value * rate) / 200)
      taxable += value; tax += t
      if (l.rcm) rcmTax += t
      return { value, tax: t }
    })
    let after = 0
    for (const c of charges) {
      const amt = r2(Number(c.amount || 0) * (c.minus ? -1 : 1))
      if (c.gst !== '' && !noGst && !lut) {
        const rate = Number(c.gst)
        taxable += amt; tax += inter ? r2((amt * rate) / 100) : 2 * r2((amt * rate) / 200)
      } else after += amt
    }
    // RCM sale: the customer pays the GST to the government, so it is not in the bill total
    const exact = r2(taxable + (rcmOn ? 0 : tax) + after)
    if (fxOn) return { rows, taxable: r2(taxable), tax: r2(tax), rcmTax: r2(rcmTax), after: r2(after), round: 0, total: exact }
    return { rows, taxable: r2(taxable), tax: r2(tax), rcmTax: r2(rcmTax), after: r2(after), round: r2(Math.round(exact) - exact), total: Math.round(exact) }
  }, [lines, charges, inter, noGst, lut, fxOn, rcmOn])
  const inrTotal = fxOn && fxRate > 0 ? r2(totals.total * fxRate) : 0
  const cur = fxOn ? fxCode : '₹'

  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  // a line with a typed taxable value keeps it: a new qty, discount or GST works out the rate again
  const keepTaxable = (l: Line, patch: Partial<Line>): Partial<Line> => (l.tv != null && l.tv !== '' ? { ...patch, rate: rateFor({ ...l, ...patch }, Number(l.tv)) } : patch)
  const writeText = (key: number, t: string) => {
    setLine(key, { item_id: null, description: t })
    if (lines[lines.length - 1].key === key) setLines((ls) => [...ls, { ...blank(), incl: ls.every((x) => x.incl) }])
  }
  const pickItem = (key: number, itemId: number | null, created?: Item) => {
    const it = created ?? items.find((i) => i.id === itemId)
    if (!it) return setLine(key, { item_id: null })
    setLine(key, { item_id: it.id, description: it.name, hsn_sac: it.hsn_sac ?? '', unit: it.unit?.name ?? '', rate: String(Number(it[cfg.priceField]) || ''), gst_rate: String(Number(it.gst_rate)), incl: !!it.price_includes_tax, tv: null, batch_no: '', lot_no: '', mfg_date: '', exp_date: '', custom: {} })
    if (lines[lines.length - 1].key === key) setLines((ls) => [...ls, { ...blank(), incl: ls.every((x) => x.incl) }])
  }

  // cash / bank bill: an optional customer name and mobile, kept on this bill only (no party account made)
  const cashName = party && party.type !== 'party' ? (meta.cash_customer?.name ?? '').trim() : ''
  const cashPhone = party && party.type !== 'party' ? (meta.cash_customer?.phone ?? '').trim() : ''
  const save = async (andNew = false) => {
    setBusy(true); setError(null)
    const body = {
      type, date: vDate, party_ledger_id: partyId, place_of_supply: pos || null, reference_no: refNo || null, reference_date: refDate || null, narration: narration || null,
      source_id: fromId ? Number(fromId) : null, reverse_charge: purchaseSide ? undefined : rcmOn,
      number: number.trim() || null, tds_amount: tdsOn && (type === 'sales' || type === 'purchase') ? Number(tdsAmt || 0) || null : null, tds_section: tdsOn ? tdsSection : null, series: !id && series ? series : null,
      charges: charges.filter((c) => Number(c.amount)).map((c) => ({ name: c.name, amount: Number(c.amount) * (c.minus ? -1 : 1), gst_rate: c.gst === '' ? null : Number(c.gst), ...(purchaseSide && !c.minus && c.ledger_id ? { ledger_id: c.ledger_id } : {}) })),
      party_name: cashName || null,
      meta: {
        ...meta,
        cash_customer: cashName || cashPhone ? { name: cashName, phone: cashPhone } : null,
        currency: fxOn && fxRate > 0 ? { code: fxCode, rate: fxRate } : null,
        export: abroad && salesSide ? meta.export ?? null : null,
        show_balance: type === 'sales' ? showBal : undefined,
        ship_to: shipOn && (ship.name || ship.address) ? ship : null,
        einvoice: edocOn && edoc.irn ? { irn: edoc.irn.trim(), ack_no: edoc.ack_no, ack_date: edoc.ack_date, signed_qr: edoc.signed_qr.trim() } : null,
        eway: edocOn && (edoc.ewb_no || edoc.vehicle_no || edoc.distance_km) ? { ewb_no: edoc.ewb_no.trim(), ewb_date: edoc.ewb_date, vehicle_no: edoc.vehicle_no.toUpperCase(), transporter: edoc.transporter, transporter_id: edoc.transporter_id.toUpperCase(), distance_km: edoc.distance_km } : null,
      },
      items: lines.filter((l) => l.description || l.item_id).map((l) => ({
        item_id: l.item_id, description: l.description, hsn_sac: l.hsn_sac || null, qty: Number(l.qty), unit: l.unit || null,
        rate: Number(l.rate || 0), discount_percent: Number(l.discount_percent || 0), gst_rate: Number(l.gst_rate), price_includes_tax: l.incl,
        ...(l.tv != null && l.tv !== '' && !Number.isNaN(Number(l.tv)) ? { taxable_value: Number(l.tv) } : {}),
        note: l.note.trim() || null, ...(purchaseSide ? { ledger_id: l.ledger_id, rcm: l.rcmSet ? l.rcm : null } : {}),
        batch_no: l.batch_no || null, lot_no: l.lot_no || null, mfg_date: l.mfg_date || null, exp_date: l.exp_date || null,
        custom_values: Object.keys(l.custom).length ? l.custom : null,
      })),
    }
    // "Send on WhatsApp after saving" (Settings): open the window now, while the click still counts, and fill it after saving
    const waWin = !id && type === 'sales' && company?.settings?.wa_after_sale ? window.open('', '_blank') : null
    try {
      const v = id ? await put(`/vouchers/${id}`, body) : await post('/vouchers', body)
      qc.invalidateQueries()
      if (waWin) {
        const full = await api<any>(`/vouchers/${v.id}`)
        const who = full.party?.name ?? full.party_name
        const link = full.print?.share_path ? window.location.origin + full.print.share_path : ''
        const text = [`${who ? `Dear ${who},\n` : ''}Sale invoice *${full.number}* for *${rupees(full.total)}* from ${company?.name}.`, link && `View / download: ${link}`, full.print?.upi && `Pay by UPI: ${full.print.upi}`, 'Thank you!'].filter(Boolean).join('\n')
        let phone = (full.party?.phone ?? '').replace(/\D/g, '')
        if (phone.length === 10) phone = '91' + phone
        waWin.location.href = `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
      }
      if (andNew) { setLines([blank()]); setCharges([]); setPartyId(null); setRefNo(''); setRefDate(''); setNarration(''); setNumber(''); setShipOn(false); setShip(noShip); setEdoc(noEDoc); setEdocOn(false); setMeta(company?.settings?.terms_off ? { terms_hide: true } : {}) } else navigate(`${cfg.base}/${v.id}${!id && type === 'sales' && !waWin ? '?sent=1' : ''}`)
    } catch (e) {
      waWin?.close()
      setError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }

  useSaveKeys(() => { if (!busy) save() })

  if ((id && existing.isLoading) || (srcId && source.isLoading)) return <Spinner />
  const itemOptions = items.map((i) => ({ id: i.id, label: i.name, sub: [i.hsn_sac && `HSN ${i.hsn_sac}`, `GST ${Number(i.gst_rate)}%`, `₹${money(i[cfg.priceField])}`].filter(Boolean).join(' · ') }))

  // Enter moves field to field (Tally style); Enter on the empty last line ends the items and goes to the note
  const onEnter = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement
    if (e.key === 'Enter' && !e.defaultPrevented && t.tagName === 'INPUT' && !(t as HTMLInputElement).value && t.closest('[data-line-empty="true"]') && t.closest('.col-span-6')) {
      e.preventDefault()
      document.querySelector<HTMLElement>('[data-after-lines]')?.focus()
      return
    }
    enterNav(e)
  }

  return (
    <div data-enter-nav="" onKeyDown={onEnter}>
      <PageHeader title={(id ? 'Edit ' : 'New ') + cfg.title.toLowerCase()} subtitle={id ? existing.data?.number : `No. ${number || nextNo.data?.number || '…'}${source.data ? ` · ${dupId ? 'copy of' : 'from'} ${VOUCHER_LABEL[source.data.type].toLowerCase()} ${source.data.number}` : ''}`} back={cfg.base} />
      {!id && (type === 'debit_note' || type === 'sales_debit_note') && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600">Debit note for</span>
          <div className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
            {[['debit_note', '/purchase-returns/new', 'A supplier (purchase return)'], ['sales_debit_note', '/sales-debit-notes/new', 'A customer (extra amount / rate difference)']].map(([t, to, label]) => (
              <Link key={t} to={to} replace className={`rounded-lg px-3 py-1.5 font-medium ${type === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{label}</Link>
            ))}
          </div>
          {type === 'sales_debit_note' && <p className="w-full text-xs text-slate-500">Billed a customer less? Add the extra amount here (e.g. rate went up). It adds to what the customer owes and to your sales and GST, like a sale. No stock moves.</p>}
        </div>
      )}
      {noGst && (
        <div className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
          {salesSide ? `Your business is ${company?.gst_type === 'composition' ? 'under the composition scheme' : 'not registered for GST'}, so no GST is added. The bill prints as "Bill of Supply".` : `This supplier is ${pg === 'composition' ? 'under composition' : 'not registered for GST'}, so their bill has no GST.`}
        </div>
      )}
      <ErrorBox error={error} />

      <Card className="mb-4 grid gap-4 p-4 md:grid-cols-2 md:p-5 xl:grid-cols-4">
        <Field label={cfg.party} className="md:col-span-2" error={error?.field('party_ledger_id')}>
          {id && partyId && !partyUnlocked ? (
            <div className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2">
              <div className="min-w-0"><p className="truncate font-medium text-slate-900">{party?.name ?? existing.data?.party?.name ?? existing.data?.party_name}</p>
                {(party?.gstin ?? existing.data?.party?.gstin) && <p className="font-mono text-xs text-slate-500">{party?.gstin ?? existing.data?.party?.gstin}</p>}</div>
              <button type="button" onClick={() => setConfirmParty(true)} className="shrink-0 text-sm font-medium text-brand-700 hover:underline">Change</button>
            </div>
          ) : (
          <Picker autoFocus={!id} value={partyId} onChange={(v) => setPartyId(v)} placeholder={`Type ${cfg.party.toLowerCase()} name, GSTIN or phone`}
            options={[...parties].sort((a, b) => Number(a.type !== 'party') - Number(b.type !== 'party') || a.name.localeCompare(b.name))
              .map((p) => ({ id: p.id, label: p.type === 'party' ? p.name : `${p.name} (${cfg.party === 'Customer' ? 'cash sale' : 'cash purchase'})`, sub: p.type === 'party' ? [p.gstin, p.country && p.country !== 'India' ? p.country : p.state_name, p.phone].filter(Boolean).join(' · ') : 'No party name needed, paid on the spot' }))}
            onCreate={(t) => setNewParty(t)} createLabel={`Add new ${cfg.party.toLowerCase()}`} />
          )}
        </Field>
        <Field label="Date" error={error?.field('date')}><Input type="date" value={vDate} onChange={(e) => setVDate(e.target.value)} /></Field>
        <Field label={type === 'purchase' ? 'Our ref. no.' : type === 'sales' ? 'Invoice no.' : 'Note no.'} error={error?.field('number')} hint={autoOnly ? 'Automatic: comes from your series' : id ? 'You can change it' : 'Leave as is, or type your own no.'}>
          <div className="flex gap-2">
            {!id && mySeries.length > 1 && (
              <div className="w-28 shrink-0">
                <Select value={series} onChange={(e) => setSeries(e.target.value)} aria-label="Series">
                  {mySeries.map((x) => <option key={x.name} value={x.name === 'Main' ? '' : x.name}>{x.name}</option>)}
                </Select>
              </div>
            )}
            {autoOnly
              ? <Input value={id ? existing.data?.number ?? '' : nextNo.data?.number ?? ''} readOnly title="Automatic bill no. (change in Settings > Bill numbers)" className="min-w-0 flex-1 bg-slate-50 font-mono text-slate-700" />
              : <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder={nextNo.data?.number ?? ''} className="min-w-0 flex-1 font-mono" />}
          </div>
          {!id && salesSide && <Link to="/settings#series" className="mt-1 inline-block text-xs font-medium text-brand-700 hover:underline">{mySeries.length > 1 ? 'Manage series' : '+ Add another series (e.g. export, branch)'}</Link>}
        </Field>
        <Field label="Place of supply" hint={abroad ? 'Export: outside India' : inter ? 'Other state: IGST applies' : 'Same state: CGST + SGST'}>
          <Select value={placeOfSupply} onChange={(e) => setPos(e.target.value)}>
            {states.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
          </Select>
        </Field>
        {hasRef && (
          <>
            <Field label={type === 'purchase' ? 'Supplier invoice no.' : ['credit_note', 'debit_note', 'sales_debit_note'].includes(type) ? 'Original invoice no.' : 'Reference no.'}><Input value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder={['purchase', 'credit_note', 'debit_note', 'sales_debit_note'].includes(type) ? '' : 'Optional'} /></Field>
            <Field label={type === 'purchase' ? 'Supplier invoice date' : ['credit_note', 'debit_note', 'sales_debit_note'].includes(type) ? 'Original invoice date' : 'Reference date'}><Input type="date" value={refDate} onChange={(e) => setRefDate(e.target.value)} /></Field>
          </>
        )}
        {hasOrderNo && (
          <>
            <Field label={type === 'purchase' ? 'Our order (PO) no.' : "Buyer's order no."}><Input value={meta.order_no ?? ''} maxLength={50} onChange={(e) => setMeta({ ...meta, order_no: e.target.value })} placeholder="Optional" /></Field>
            <Field label="Order date"><Input type="date" value={meta.order_date ?? ''} onChange={(e) => setMeta({ ...meta, order_date: e.target.value })} /></Field>
          </>
        )}
      </Card>

      {party && party.type !== 'party' && (
        <Card className="mb-4 p-4 text-sm">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-brand-700"><MapPin className="size-3.5" /> {cfg.party} name (optional)</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input placeholder={`${cfg.party} name, if you want it on the bill`} maxLength={150} value={meta.cash_customer?.name ?? ''} onChange={(e) => setMeta({ ...meta, cash_customer: { ...meta.cash_customer, name: e.target.value } })} />
            <Input placeholder="Mobile no. (optional)" inputMode="tel" maxLength={15} value={meta.cash_customer?.phone ?? ''} onChange={(e) => setMeta({ ...meta, cash_customer: { ...meta.cash_customer, phone: e.target.value.replace(/[^\d+ ]/g, '') } })} />
          </div>
          <p className="mt-1.5 text-xs text-slate-500">Leave empty for a plain cash bill. If you type a name, it prints on the bill.</p>
        </Card>
      )}

      {party && party.type === 'party' && (
        <div className={`mb-4 grid gap-4 ${salesSide && shipOn ? 'md:grid-cols-2' : ''}`}>
          <Card className="p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-brand-700"><MapPin className="size-3.5" /> {salesSide ? 'Bill to' : 'Supplier address'}</p>
                <p className="font-semibold text-slate-900">{party.name}</p>
                <p className="text-slate-500">{[party.address, party.city, abroad && party.country ? party.country : party.state_name, (party as any).pincode].filter(Boolean).join(', ') || <span className="text-amber-700">No address saved. Add it in Customers & suppliers.</span>}</p>
                {party.gstin && <p className="text-slate-600">GSTIN: <span className="font-mono">{party.gstin}</span></p>}
              </div>
              {salesSide && !shipOn && (
                <button type="button" onClick={() => { setShipOn(true); if (!ship.name) setShip({ ...noShip, name: party.name, state_code: party.state_code ?? '' }) }} className="flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-medium text-brand-700 hover:bg-brand-50"><Plus className="size-4" /> Ship to a different address</button>
              )}
            </div>
          </Card>
          {salesSide && shipOn && (
            <Card className="p-4 text-sm">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-brand-700"><Truck className="size-3.5" /> Ship to</p>
                <button type="button" onClick={() => { setShipOn(false); setShip(noShip); setShipPartyId(null) }} className="text-xs font-medium text-slate-500 hover:text-red-600">Remove</button>
              </div>
              <button type="button" onClick={() => { setShipPartyId(null); setShip({ name: party.name, address: party.address ?? '', city: party.city ?? '', state_code: party.state_code ?? '', pincode: (party as any).pincode ?? '', gstin: party.gstin ?? '' }) }} className="mt-1 text-xs font-medium text-brand-700 hover:underline">Copy the bill-to address here, then change what differs</button>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="col-span-2">
                  <Picker selectOnOpen value={shipPartyId} freeText={shipPartyId ? undefined : ship.name} placeholder="Name: type to pick a saved party, or just write it"
                    options={parties.filter((p) => p.type === 'party').map((p) => ({ id: p.id, label: p.name, sub: [p.gstin, p.city, p.state_name].filter(Boolean).join(' · ') }))}
                    onChange={(pid) => {
                      const p = parties.find((x) => x.id === pid)
                      setShipPartyId(pid)
                      if (p) setShip({ name: p.name, address: p.address ?? '', city: p.city ?? '', state_code: p.state_code ?? '', pincode: (p as any).pincode ?? '', gstin: p.gstin ?? '' })
                    }}
                    onUseText={(t) => { setShipPartyId(null); setShip({ ...ship, name: t }) }} />
                </div>
                <Input className="col-span-2" placeholder="Address" value={ship.address} onChange={(e) => setShip({ ...ship, address: e.target.value })} />
                <Input placeholder="City" value={ship.city} onChange={(e) => setShip({ ...ship, city: e.target.value })} />
                <Input placeholder="PIN code" inputMode="numeric" maxLength={6} value={ship.pincode} onChange={(e) => setShip({ ...ship, pincode: e.target.value })} />
                <Select value={ship.state_code} onChange={(e) => setShip({ ...ship, state_code: e.target.value })}><option value="">State</option>{states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</Select>
                <Input placeholder="GSTIN (optional)" className="font-mono" maxLength={15} value={ship.gstin} onChange={(e) => setShip({ ...ship, gstin: e.target.value.toUpperCase() })} />
              </div>
            </Card>
          )}
        </div>
      )}

      {(abroad || fxOn) && (
        <Card className="mb-4 p-4">
          <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-brand-700"><Globe2 className="size-3.5" /> {salesSide ? 'Export bill' : 'Foreign party'}{party?.country ? ` · ${party.country}` : ''}</p>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <Field label="Bill currency" hint="Rates below are in this currency">
              <Select value={fxCode || 'INR'} onChange={(e) => setFx({ code: e.target.value })}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c === 'INR' ? 'INR (rupees)' : c}</option>)}
              </Select>
            </Field>
            {fxOn && <Field label={`1 ${fxCode} = ₹`} hint="Exchange rate on the bill date" error={fxRate > 0 ? undefined : 'Type the rate'}>
              <Input inputMode="decimal" value={meta.currency?.rate ?? ''} onChange={(e) => setFx({ rate: e.target.value.replace(/[^\d.]/g, '') })} placeholder="e.g. 83.50" />
            </Field>}
            {salesSide && abroad && <Field label="GST on export" hint={lut ? 'No IGST. Bill says "under LUT".' : 'IGST is charged; claim refund later.'}>
              <Select value={meta.export?.type ?? 'WOPAY'} onChange={(e) => setExp({ type: e.target.value })}>
                <option value="WOPAY">Under LUT / bond (no IGST)</option>
                <option value="WPAY">With IGST paid</option>
              </Select>
            </Field>}
            {salesSide && abroad && <Field label="Port code" hint="Only for goods">
              <Input value={meta.export?.port_code ?? ''} onChange={(e) => setExp({ port_code: e.target.value.toUpperCase().slice(0, 6) })} className="font-mono" placeholder="INDEL4" />
            </Field>}
            {salesSide && abroad && <Field label="Shipping bill no." hint="Only for goods"><Input value={meta.export?.shipping_bill_no ?? ''} onChange={(e) => setExp({ shipping_bill_no: e.target.value.replace(/\D/g, '').slice(0, 7) })} inputMode="numeric" className="font-mono" /></Field>}
            {salesSide && abroad && <Field label="Shipping bill date"><Input type="date" value={meta.export?.shipping_bill_date ?? ''} onChange={(e) => setExp({ shipping_bill_date: e.target.value })} /></Field>}
          </div>
        </Card>
      )}

      <Card className="mb-4">
        {!noGst && (
          <label className="flex items-center gap-2 border-b border-slate-100 px-4 py-2.5 text-sm text-slate-700">
            <input type="checkbox" checked={lines.every((l) => l.incl)} onChange={(e) => setLines((ls) => ls.map((l) => ({ ...l, incl: e.target.checked })))} className="size-4 accent-brand-700" />
            Rates include GST <span className="text-slate-400">(GST is worked out from inside the rate)</span>
          </label>
        )}
        <div className="hidden grid-cols-[minmax(0,1fr)_76px_96px_96px_60px_80px_104px_104px_36px] gap-2 border-b border-slate-100 px-4 py-2 text-xs font-medium uppercase text-slate-500 xl:grid">
          <span>Item / service</span><span>HSN</span><span className="text-right">Qty</span><span className="text-right">Rate {cur}</span><span className="text-right">Disc %</span><span className="text-right">GST %</span><span className="text-right" title="Type the taxable value and the rate is worked out from the qty">Taxable {cur}</span><span className="text-right">Amount {cur}</span><span />
        </div>
        {lines.map((l, i) => (
          <div key={l.key} data-line-empty={!l.item_id && !l.description && i === lines.length - 1 ? 'true' : undefined} className="grid grid-cols-6 gap-2 border-b border-slate-100 p-3 xl:grid-cols-[minmax(0,1fr)_76px_96px_96px_60px_80px_104px_104px_36px] xl:items-center xl:px-4 xl:py-2">
            <div className="col-span-6 xl:col-span-1">
              <Picker value={l.item_id} onChange={(v) => pickItem(l.key, v)} options={itemOptions} placeholder="Search item or type description" freeText={l.item_id ? undefined : l.description}
                onCreate={(t) => setNewItem({ key: l.key, name: t })} createLabel="Create new item" onUseText={(t) => writeText(l.key, t)} />
              <LineExtras l={l} item={items.find((x) => x.id === l.item_id)} priceField={cfg.priceField} noGst={noGst} onChange={(patch) => setLine(l.key, patch)}
                purchaseSide={purchaseSide} salesSide={salesSide || ['quotation', 'proforma', 'sales_order', 'delivery_challan'].includes(type)} bookUnder={bookUnder} />
            </div>
            <L label="HSN"><Input placeholder="HSN" value={l.hsn_sac} onChange={(e) => setLine(l.key, { hsn_sac: e.target.value })} /></L>
            <L label="Qty"><QtyInput value={l.qty} unit={l.unit || items.find((x) => x.id === l.item_id)?.unit?.name || ''} onChange={(v) => setLine(l.key, keepTaxable(l, { qty: v }))} /></L>
            <L label={`Rate ${cur}`}><Input className="text-right" inputMode="decimal" placeholder="Rate" value={l.rate} onChange={(e) => setLine(l.key, { rate: e.target.value, tv: null })} /></L>
            <L label="Disc %"><Input className="text-right" inputMode="decimal" placeholder="Disc %" value={l.discount_percent} onChange={(e) => setLine(l.key, keepTaxable(l, { discount_percent: e.target.value }))} /></L>
            <L label="GST"><Select value={l.gst_rate} onChange={(e) => setLine(l.key, keepTaxable(l, { gst_rate: e.target.value }))}>
              {rateOptions(l.gst_rate)}
            </Select></L>
            <L label={`Taxable ${cur}`}><Input className="text-right" inputMode="decimal" placeholder="Taxable" title="Type the taxable value: the rate is worked out from the qty"
              value={l.tv != null ? l.tv : totals.rows[i]?.value ? String(totals.rows[i].value) : ''}
              onChange={(e) => { const t = e.target.value.replace(/[^\d.]/g, ''); setLine(l.key, { tv: t, rate: t === '' ? '' : rateFor(l, Number(t)) }) }} /></L>
            <L label={`Amount ${cur}`}><p className="flex h-11 items-center justify-end font-semibold text-slate-900 num xl:h-10">{money(totals.rows[i]?.value + (rcmOn ? 0 : totals.rows[i]?.tax))}</p></L>
            <button type="button" onClick={() => setLines(lines.length > 1 ? lines.filter((x) => x.key !== l.key) : [blank()])} className="col-span-6 flex items-center justify-center gap-1 justify-self-end rounded-lg p-2 text-xs text-slate-400 hover:bg-red-50 hover:text-red-600 xl:col-span-1" aria-label="Remove line"><Trash2 className="size-4" /><span className="xl:hidden">Remove</span></button>
          </div>
        ))}
        <button type="button" onClick={() => setLines([...lines, blank()])} className="flex items-center gap-1 px-4 py-3 text-sm font-medium text-brand-700"><Plus className="size-4" /> Add line</button>
      </Card>

      <Card className="mb-4">
        {charges.length > 0 && (
          <div className="border-b border-slate-100 p-3 md:px-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Other charges & discount</p>
            {charges.map((c) => {
              const upd = (patch: Partial<Charge>) => setCharges((cs) => cs.map((x) => (x.key === c.key ? { ...x, ...patch } : x)))
              return (
                <div key={c.key} className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:grid-cols-[minmax(0,1fr)_140px_170px_36px] md:items-center">
                  <Input list="charge-names" value={c.name} onChange={(e) => upd({ name: e.target.value })} placeholder={c.minus ? 'Discount' : 'Freight, packing…'} className="col-span-2 md:col-span-1" />
                  <div className="relative"><span className={`absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold ${c.minus ? 'text-red-600' : 'text-slate-400'}`}>{c.minus ? '− ₹' : '+ ₹'}</span><Input className="pl-10 text-right" inputMode="decimal" placeholder="Amount" value={c.amount} onChange={(e) => upd({ amount: e.target.value })} /></div>
                  <Select value={c.gst} onChange={(e) => upd({ gst: e.target.value })} aria-label="GST on this">
                    <option value="">{c.minus ? 'After GST (no GST change)' : 'No GST (added after tax)'}</option>
                    {[5, 12, 18, 28, 40].map((r) => <option key={r} value={r}>{c.minus ? `Before GST · ${r}%` : `With GST ${r}%`}</option>)}
                  </Select>
                  <button type="button" onClick={() => setCharges((cs) => cs.filter((x) => x.key !== c.key))} className="justify-self-end rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove"><Trash2 className="size-4" /></button>
                  {purchaseSide && !c.minus && bookUnder.length > 0 && (
                    <label className="col-span-2 flex items-center gap-2 text-xs text-slate-500 md:col-span-4">Book under
                      <Select value={c.ledger_id ? String(c.ledger_id) : ''} onChange={(e) => upd({ ledger_id: e.target.value ? Number(e.target.value) : null })} className="!h-8 max-w-xs text-xs">
                        <option value="">Same account as the items (purchase)</option>
                        {bookUnder.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </Select></label>
                  )}
                </div>
              )
            })}
            <datalist id="charge-names">{CHARGE_NAMES.map((n) => <option key={n} value={n} />)}</datalist>
          </div>
        )}
        {purchaseSide && charges.length === 0 && <p className="px-4 pt-2 text-[11.5px] text-slate-500">Only an expense bill (freight, rent, repair…)? Leave the item lines empty and add it here as a charge. No item is needed.</p>}
        <div className="flex flex-wrap gap-1 px-2 py-1">
          <button type="button" onClick={() => setCharges([...charges, { key: seq++, name: 'Freight', amount: '', minus: false, gst: '' }])} className="flex items-center gap-1 rounded-lg px-2 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"><Plus className="size-4" /> Freight / other charge</button>
          <button type="button" onClick={() => setCharges([...charges, { key: seq++, name: 'Discount', amount: '', minus: true, gst: '' }])} className="flex items-center gap-1 rounded-lg px-2 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"><Minus className="size-4" /> Discount on bill</button>
          {type === 'sales' && (edocSetting || edocOn) && <button type="button" onClick={() => setEdocOn(!edocOn)} className="flex items-center gap-1 rounded-lg px-2 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"><Truck className="size-4" /> E-way bill / e-invoice <ChevronDown className={`size-4 transition ${edocOn ? 'rotate-180' : ''}`} /></button>}
        </div>
        {type === 'sales' && edocOn && (
          <div className="grid gap-3 border-t border-slate-100 p-3 md:grid-cols-4 md:px-4">
            <p className="text-xs text-slate-500 md:col-span-4">Copy these from the e-way bill / e-invoice portal after you generate them. They print on the invoice with the QR code.</p>
            <Field label="E-way bill no."><Input value={edoc.ewb_no} onChange={(e) => setEdoc({ ...edoc, ewb_no: e.target.value.replace(/\D/g, '').slice(0, 12) })} inputMode="numeric" className="font-mono" placeholder="12 digits" /></Field>
            <Field label="E-way bill date"><Input type="date" value={edoc.ewb_date} onChange={(e) => setEdoc({ ...edoc, ewb_date: e.target.value })} /></Field>
            <Field label="Vehicle no."><Input value={edoc.vehicle_no} onChange={(e) => setEdoc({ ...edoc, vehicle_no: e.target.value.toUpperCase() })} className="font-mono" placeholder="MH12AB1234" /></Field>
            <Field label="Transporter"><Input list="inv-transporters" value={edoc.transporter} onChange={(e) => { const name = e.target.value; const hit = transporters.data?.find((x) => x.name.toLowerCase() === name.trim().toLowerCase()); setEdoc({ ...edoc, transporter: name, transporter_id: hit && !edoc.transporter_id ? hit.id : edoc.transporter_id }) }} />
              <datalist id="inv-transporters">{(transporters.data ?? []).map((x) => <option key={x.name} value={x.name}>{x.id}</option>)}</datalist></Field>
            <Field label="Transporter ID (GSTIN)"><Input value={edoc.transporter_id} onChange={(e) => setEdoc({ ...edoc, transporter_id: e.target.value.toUpperCase() })} className="font-mono" maxLength={15} /></Field>
            <Field label="Distance (km)" hint={distHint}>
              <div className="flex gap-2">
                <Input value={edoc.distance_km} onChange={(e) => setEdoc({ ...edoc, distance_km: e.target.value.replace(/\D/g, '').slice(0, 4) })} inputMode="numeric" placeholder="Auto (from portal)" />
              </div>
            </Field>
            <Field label="IRN (e-invoice)" className="md:col-span-2"><Input value={edoc.irn} onChange={(e) => setEdoc({ ...edoc, irn: e.target.value.trim() })} className="font-mono text-xs" placeholder="64-character IRN" /></Field>
            <Field label="Ack. no."><Input value={edoc.ack_no} onChange={(e) => setEdoc({ ...edoc, ack_no: e.target.value })} className="font-mono" /></Field>
            <Field label="Ack. date"><Input type="date" value={edoc.ack_date} onChange={(e) => setEdoc({ ...edoc, ack_date: e.target.value })} /></Field>
            <Field label="Signed QR code text" hint="Paste the long signed QR text from the e-invoice portal" className="md:col-span-4">
              <textarea rows={2} value={edoc.signed_qr} onChange={(e) => setEdoc({ ...edoc, signed_qr: e.target.value })} className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-mono text-xs outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100" />
            </Field>
          </div>
        )}
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          {salesSide && company?.settings?.show_dispatch && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Dispatched through"><Input value={meta.dispatched_through ?? ''} onChange={(e) => setMeta({ ...meta, dispatched_through: e.target.value })} placeholder="e.g. By road, courier" /></Field>
              <Field label="Destination"><Input value={meta.destination ?? ''} onChange={(e) => setMeta({ ...meta, destination: e.target.value })} placeholder={(shipOn && ship.city) || (party as any)?.city || 'City'} /></Field>
            </div>
          )}
          <Field label="Note (optional)"><Input data-after-lines="" value={narration} onChange={(e) => setNarration(e.target.value)} placeholder="Shown on the invoice" /></Field>
          {(salesSide || ['quotation', 'proforma', 'sales_order'].includes(type)) && banks.length > 1 && (
            <Field label="Bank shown on this bill" hint="For customers who pay into a different bank">
              <Select value={meta.bank_ledger_id ?? ''} onChange={(e) => setMeta({ ...meta, bank_ledger_id: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Default (from Settings)</option>
                {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
          )}
          {!['purchase', 'debit_note', 'purchase_order'].includes(type) && <TermsBox meta={meta} setMeta={setMeta} fallback={company?.settings?.invoice_terms ?? DEFAULT_TERMS} />}
          {salesSide && !noGst && !lut && (
            <label className={`flex items-start gap-2 rounded-xl border p-3 text-sm ${rcmOn ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-700'}`}>
              <input type="checkbox" checked={rcmSale} onChange={(e) => setRcmSale(e.target.checked)} className="mt-0.5 size-4 accent-brand-700" />
              <span>Reverse charge (RCM): the customer pays the GST<span className="block text-xs text-slate-500">For transporters (GTA) and other RCM services. GST is shown on the bill for information but not charged, and it does not go into your GST payable.</span></span>
            </label>
          )}
          {type === 'sales' && <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={showBal} onChange={(e) => setShowBal(e.target.checked)} className="size-4 accent-brand-700" /> Show customer's total outstanding on this bill</label>}
          {(type === 'sales' || type === 'purchase') && (
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={tdsOn} onChange={(e) => { setTdsOn(e.target.checked); if (e.target.checked && !tdsAmt) setTdsAmt(String(Math.round((totals.taxable * tdsRate(tdsSection)) / 100))) }} className="size-4 accent-brand-700" /> {type === 'purchase' ? 'Deduct TDS on this bill' : 'Customer will deduct TDS'}</label>
              {tdsOn && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Select value={tdsSection} onChange={(e) => { setTdsSection(e.target.value); setTdsAmt(String(Math.round((totals.taxable * tdsRate(e.target.value)) / 100))) }}>{TDS_SECTIONS.map((s) => <option key={s.code} value={s.code}>{s.label}{s.rate ? ` (${s.rate}%)` : ''}</option>)}</Select>
                  <Input value={tdsAmt} onChange={(e) => setTdsAmt(e.target.value)} inputMode="decimal" placeholder="TDS ₹" />
                  <p className="col-span-2 text-xs text-slate-500">TDS is worked out on the value before GST. {type === 'purchase' ? 'The supplier is owed' : 'The customer will pay'} ₹{money(totals.total - Number(tdsAmt || 0))}.</p>
                </div>
              )}
            </div>
          )}
        </div>
        <Card className="space-y-1.5 p-4 text-sm">
          <Row label="Taxable value" value={totals.taxable} />
          {!noGst && !rcmOn && (inter ? <Row label="IGST" value={totals.tax} /> : <><Row label="CGST" value={totals.tax / 2} /><Row label="SGST" value={totals.tax / 2} /></>)}
          {rcmOn && <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900">Reverse charge: GST ₹{money(totals.tax)} ({inter ? 'IGST' : `CGST ₹${money(totals.tax / 2)} + SGST ₹${money(totals.tax / 2)}`}) is paid by the customer to the government. It prints on the bill but is not added to the total.</p>}
          {totals.after !== 0 && <Row label={totals.after > 0 ? 'Charges (no GST)' : 'Discount'} value={totals.after} />}
          {totals.rcmTax > 0 && <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900">Reverse charge (RCM): GST ₹{money(totals.rcmTax)} is paid by you to the government, not to the supplier. Supplier is owed ₹{money(totals.total - totals.rcmTax)}.</p>}
          {totals.round !== 0 && <Row label="Round off" value={totals.round} />}
          {fxOn ? <>
            <div className="flex justify-between border-t border-slate-100 pt-2 text-lg font-semibold"><span>Total</span><span className="num">{fxCode} {money(totals.total)}</span></div>
            <label className="flex items-center justify-between gap-3 pt-1 text-slate-600">
              <span>Total in ₹ <span className="block text-[11px] text-slate-500">Goes to your books and GSTR-1. Change it to match the bank.</span></span>
              <Input className="!h-9 !w-36 text-right font-semibold" inputMode="decimal" value={inrText ?? (inrTotal ? String(inrTotal) : '')} placeholder="₹" onBlur={() => setInrText(null)}
                onChange={(e) => { const t = e.target.value.replace(/[^\d.]/g, ''); setInrText(t); const inr = Number(t); if (totals.total > 0 && inr > 0) setFx({ rate: String(Math.round((inr / totals.total) * 1000000) / 1000000) }) }} />
            </label>
          </> : <div className="flex justify-between border-t border-slate-100 pt-2 text-lg font-semibold"><span>Total</span><span className="num">{rupees(totals.total)}</span></div>}
        </Card>
      </div>

      <div className="sticky bottom-20 z-10 mt-5 flex gap-2 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur md:bottom-4">
        <Button size="lg" className="flex-1 md:flex-none" loading={busy} onClick={() => save()}>Save <kbd className="hidden rounded bg-white/20 px-1 text-xs md:inline">Ctrl+A</kbd></Button>
        <span className="hidden items-center text-xs text-slate-500 lg:flex">Enter moves to the next box. Save with Ctrl+A.</span>
        {!id && <Button size="lg" variant="secondary" onClick={() => save(true)} disabled={busy}>Save & new</Button>}
      </div>

      <QuickItem open={newItem !== null} name={newItem?.name ?? ''} priceLabel={cfg.priceField === 'sale_price' ? 'sale' : 'purchase'} onClose={() => setNewItem(null)}
        onCreated={(it) => { if (newItem) pickItem(newItem.key, it.id, it); setNewItem(null) }}
        onUseText={(t) => { if (newItem) writeText(newItem.key, t); setNewItem(null) }} />
      <Modal open={confirmParty} onClose={() => setConfirmParty(false)} title={`Change the ${cfg.party.toLowerCase()} on this bill?`}>
        <p className="text-sm text-slate-600">The bill will move to another {cfg.party.toLowerCase()}'s account. Their outstanding and GST details will change too. Are you sure?</p>
        <div className="mt-5 flex gap-2"><Button variant="secondary" className="flex-1" onClick={() => setConfirmParty(false)}>No, keep it</Button><Button className="flex-1" onClick={() => { setPartyUnlocked(true); setConfirmParty(false) }}>Yes, change</Button></div>
      </Modal>
      <QuickParty open={newParty !== null} name={newParty ?? ''} kind={cfg.partyKind} onClose={() => setNewParty(null)} onCreated={(p) => { setPartyId(p.id); setNewParty(null) }} />
    </div>
  )
}

/** Line cell: a small label on mobile (where there is no table header), plain on desktop. */
function L({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="col-span-2 block xl:col-span-1"><span className="mb-0.5 block text-[11px] font-medium text-slate-500 xl:hidden">{label}</span>{children}</label>
}

/** Qty box with the item's unit (KGS, PCS, LTR…) shown inside it, on the right. */
function QtyInput({ value, unit, onChange }: { value: string; unit: string; onChange: (v: string) => void }) {
  const u = unit.trim()
  return (
    <div className="relative">
      <Input className={`text-right ${u ? 'pr-12' : ''}`} inputMode="decimal" placeholder="Qty" value={value} onChange={(e) => onChange(e.target.value)} />
      {u && <span className="pointer-events-none absolute right-2.5 top-1/2 max-w-10 -translate-y-1/2 truncate text-[11px] font-semibold uppercase text-slate-400" title={u}>{u}</span>}
    </div>
  )
}

function Row({ label, value }: { label: string; value: number }) {
  return <div className="flex justify-between text-slate-600"><span>{label}</span><span className="num">{money(value)}</span></div>
}

/** Under an item line: second unit, GST-inside, description, RCM / account (purchase) and batch / expiry fields. */
const DEFAULT_TERMS = 'Goods once sold will not be taken back.\nInterest @18% p.a. will be charged if payment is delayed beyond the due date.\nSubject to local jurisdiction.'

/** Terms & conditions for this bill: the default from Settings, own text, or none. Kept in meta.terms / meta.terms_hide. */
function TermsBox({ meta, setMeta, fallback }: { meta: Record<string, any>; setMeta: (m: Record<string, any>) => void; fallback: string }) {
  const mode = meta.terms_hide ? 'none' : typeof meta.terms === 'string' ? 'custom' : 'default'
  const set = (m: string) => {
    const { terms: _t, terms_hide: _h, ...rest } = meta
    setMeta(m === 'default' ? rest : m === 'none' ? { ...rest, terms_hide: true } : { ...rest, terms: meta.terms ?? fallback })
  }
  const opt = (k: string, label: string) => (
    <button type="button" onClick={() => set(k)} className={`rounded-lg px-2.5 py-1 text-[12.5px] font-medium ring-1 ${mode === k ? 'bg-brand-800 text-white ring-brand-800' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'}`}>{label}</button>
  )
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="mb-2 text-sm font-medium text-slate-800">Terms & conditions on this bill</p>
      <div className="flex flex-wrap gap-1.5">{opt('default', 'Default')}{opt('custom', 'Change for this bill')}{opt('none', "Don't print")}</div>
      {mode === 'custom' && (
        <textarea rows={4} value={meta.terms} onChange={(e) => setMeta({ ...meta, terms: e.target.value })} placeholder="One term per line" maxLength={3000}
          className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[13px] outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100" />
      )}
      {mode === 'default' && <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-[12px] text-slate-500">{fallback.split('\n').filter(Boolean).map((t, i) => <li key={i}>{t}</li>)}</ol>}
      {mode === 'none' && <p className="mt-2 text-[12px] text-slate-500">No terms will be printed on this bill.</p>}
      {mode === 'default' && <p className="mt-1 text-[11px] text-slate-400">Change the default for all bills in Settings &gt; Invoice.</p>}
    </div>
  )
}

function LineExtras({ l, item, priceField, noGst, onChange, purchaseSide, salesSide, bookUnder }: { l: Line; item?: Item; priceField: 'sale_price' | 'purchase_price'; noGst: boolean; onChange: (p: Partial<Line>) => void; purchaseSide: boolean; salesSide: boolean; bookUnder: Ledger[] }) {
  if (!l.item_id && !l.description) return null
  const base = item?.unit?.name ?? ''
  const alt = item?.alt_unit && Number(item.alt_factor) > 0 ? item.alt_unit : null
  const factor = Number(item?.alt_factor || 1)
  const basePrice = Number(item?.[priceField] || 0)
  const bf = item?.batch_fields ?? []
  const small = '!h-8 !rounded-lg !px-2 text-[12px]'
  return (
    <div className="mt-1 space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-slate-500">
        {alt && (
          <span className="flex items-center gap-1">Unit
            <Select value={l.unit || base} onChange={(e) => {
              const u = e.target.value
              const r = Number(l.rate || 0)
              // switch the rate with the unit: 1 BOX = factor × base units
              const rate = u === alt && (l.unit || base) !== alt ? (r || basePrice) * factor : u !== alt && (l.unit || base) === alt ? r / factor : r
              onChange({ unit: u, rate: rate ? String(Math.round(rate * 100) / 100) : l.rate })
            }} className="!h-7 !w-auto min-w-28 !rounded-md !pl-2 !pr-7 text-[11.5px]">
              <option value={base}>{base || 'Base'}</option>
              <option value={alt}>{alt} (= {factor} {base})</option>
            </Select>
          </span>
        )}
        {!noGst && Number(l.gst_rate) > 0 && <label className="flex items-center gap-1"><input type="checkbox" checked={l.incl} onChange={(e) => onChange({ incl: e.target.checked })} className="size-3.5 accent-brand-700" /> Rate includes GST</label>}
        {purchaseSide && bookUnder.length > 0 && (
          <span className="flex items-center gap-1">Account
            <Select value={l.ledger_id ? String(l.ledger_id) : ''} onChange={(e) => {
              const id = e.target.value ? Number(e.target.value) : null
              onChange({ ledger_id: id, rcm: !!bookUnder.find((x) => x.id === id)?.rcm })
            }} className="!h-7 !w-auto min-w-36 !rounded-md !pl-2 !pr-7 text-[11.5px]">
              <option value="">Purchase (default)</option>
              {bookUnder.map((x) => <option key={x.id} value={x.id}>{x.name}{x.rcm ? ' · RCM' : ''}</option>)}
            </Select>
          </span>
        )}
        {purchaseSide && <label className="flex items-center gap-1" title="Reverse charge: you pay this GST to the government, not the supplier. Check the GST law for this expense."><input type="checkbox" checked={l.rcm} onChange={(e) => onChange({ rcm: e.target.checked, rcmSet: true })} className="size-3.5 accent-brand-700" /> RCM applies</label>}
        {!l.noteOn && <button type="button" onClick={() => onChange({ noteOn: true })} className="font-medium text-brand-700 hover:underline">+ Description</button>}
      </div>
      {l.noteOn && (
        <textarea rows={2} value={l.note} autoFocus={!l.note} onChange={(e) => onChange({ note: e.target.value })} onBlur={() => { if (!l.note.trim()) onChange({ noteOn: false, note: '' }) }}
          placeholder="Description for this item (prints under it)" maxLength={1000}
          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12.5px] outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100" />
      )}
      {bf.length > 0 && <BatchFields l={l} item={item!} fields={bf} pickFromStock={salesSide} onChange={onChange} small={small} />}
      {(item?.custom_fields ?? []).length > 0 && (
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
          {item!.custom_fields!.map((name) => (
            <label key={name} className="text-[11px] text-slate-500">{name}
              <Input className={small} value={l.custom[name] ?? ''} maxLength={100} onChange={(e) => onChange({ custom: { ...l.custom, [name]: e.target.value } })} />
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

/** Batch / lot / mfg / expiry, only the ones switched on for the item. On sales, existing batches are offered with their stock. */
function BatchFields({ l, item, fields, pickFromStock, onChange, small }: { l: Line; item: Item; fields: string[]; pickFromStock: boolean; onChange: (p: Partial<Line>) => void; small: string }) {
  const { data } = useQuery({ queryKey: ['batches', item.id], queryFn: () => api<{ rows: Batch[] }>(`/reports/batches/${item.id}`), enabled: pickFromStock && (fields.includes('batch') || fields.includes('lot')), staleTime: 30_000 })
  const stock = (data?.rows ?? []).filter((b) => b.balance > 0 && (b.batch_no || b.lot_no))
  const listId = `batches-${l.key}`
  const choose = (v: string, key: 'batch_no' | 'lot_no') => {
    const b = stock.find((x) => x[key] === v)
    onChange({ [key]: v, ...(b ? { batch_no: b.batch_no ?? l.batch_no, lot_no: b.lot_no ?? l.lot_no, mfg_date: b.mfg_date ?? l.mfg_date, exp_date: b.exp_date ?? l.exp_date } : {}) })
  }
  const bad = l.mfg_date && l.exp_date && l.mfg_date > l.exp_date
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
      {fields.includes('batch') && <label className="text-[11px] text-slate-500">Batch no.<Input list={listId + 'b'} className={small} value={l.batch_no} onChange={(e) => choose(e.target.value, 'batch_no')} maxLength={40} /></label>}
      {fields.includes('lot') && <label className="text-[11px] text-slate-500">Lot no.<Input list={listId + 'l'} className={small} value={l.lot_no} onChange={(e) => choose(e.target.value, 'lot_no')} maxLength={40} /></label>}
      {fields.includes('mfg') && <label className="text-[11px] text-slate-500">Mfg date<Input type="date" className={small} value={l.mfg_date} onChange={(e) => onChange({ mfg_date: e.target.value })} /></label>}
      {fields.includes('expiry') && <label className="text-[11px] text-slate-500">Expiry date<Input type="date" className={small} value={l.exp_date} onChange={(e) => onChange({ exp_date: e.target.value })} /></label>}
      {bad && <p className="col-span-full text-[11px] text-red-600">Expiry date is before the mfg date.</p>}
      <datalist id={listId + 'b'}>{stock.filter((b) => b.batch_no).map((b) => <option key={b.batch_no! + b.lot_no} value={b.batch_no!}>{`${b.balance} in stock${b.exp_date ? ` · exp ${b.exp_date.split('-').reverse().join('-')}` : ''}`}</option>)}</datalist>
      <datalist id={listId + 'l'}>{stock.filter((b) => b.lot_no).map((b) => <option key={b.lot_no! + b.batch_no} value={b.lot_no!}>{`${b.balance} in stock`}</option>)}</datalist>
    </div>
  )
}

export type Batch = { batch_no: string | null; lot_no: string | null; mfg_date: string | null; exp_date: string | null; qty_in: number; qty_out: number; balance: number; expired: boolean }

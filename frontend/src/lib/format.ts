const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const inr0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })

/** 125000.5 -> "1,25,000.50" (Indian grouping) */
export const money = (v: number | string | null | undefined) => inr.format(Number(v ?? 0))
export const rupees = (v: number | string | null | undefined) => '₹' + inr.format(Number(v ?? 0))
export const rupeesShort = (v: number | string | null | undefined) => {
  const n = Number(v ?? 0)
  if (Math.abs(n) >= 1e7) return '₹' + (n / 1e7).toFixed(2) + ' Cr'
  if (Math.abs(n) >= 1e5) return '₹' + (n / 1e5).toFixed(2) + ' L'
  return '₹' + inr0.format(n)
}

/** Signed balance: positive = Dr, negative = Cr. */
export const drcr = (v: number) => `${money(Math.abs(v))} ${v >= 0 ? 'Dr' : 'Cr'}`

/** "2026-12-09" -> "09-12-2026" */
export const date = (v?: string | null) => (v ? v.slice(0, 10).split('-').reverse().join('-') : '')

export const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD in local time

export const fyStart = (d = today()) => {
  const [y, m] = d.split('-').map(Number)
  return `${m >= 4 ? y : y - 1}-04-01`
}

export const VOUCHER_LABEL: Record<string, string> = {
  sales: 'Sale invoice',
  purchase: 'Purchase bill',
  receipt: 'Money received',
  payment: 'Money paid',
  contra: 'Bank / cash transfer',
  journal: 'Journal',
  credit_note: 'Sales return',
  debit_note: 'Purchase return',
}

export const voucherPath = (type: string) =>
  ({ sales: 'sales', purchase: 'purchases', credit_note: 'sales-returns', debit_note: 'purchase-returns' } as Record<string, string>)[type] ?? 'money'

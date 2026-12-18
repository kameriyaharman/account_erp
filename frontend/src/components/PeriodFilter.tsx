import { useEffect, useState } from 'react'
import { fyStart, today } from '../lib/format'
import { Input, Select } from './ui'

/** Period for a list: all, one month, one quarter, one financial year, or own dates. */
export type PeriodMode = 'all' | 'month' | 'quarter' | 'year' | 'dates'
type State = { mode: PeriodMode; month: string; quarter: string; year: string; from: string; to: string }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number) => String(n).padStart(2, '0')
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate()

export const monthLabel = (ym: string) => { const [y, m] = ym.split('-').map(Number); return `${MONTHS[m - 1]} ${y}` }
export const fyLabel = (start: string) => { const y = Number(start.slice(0, 4)); return `FY ${y}-${String(y + 1).slice(2)}` }
/** First and last date of a month "2026-11". */
export const monthRange = (ym: string): [string, string] => { const [y, m] = ym.split('-').map(Number); return [`${ym}-01`, `${ym}-${pad(lastDay(y, m))}`] }
/** Quarter "2026-Q3" of the financial year starting 1-4-2026: Q1 Apr-Jun, Q2 Jul-Sep, Q3 Oct-Dec, Q4 Jan-Mar. */
export const quarterRange = (q: string): [string, string] => {
  const [y, n] = [Number(q.slice(0, 4)), Number(q.slice(-1))]
  const m1 = 4 + (n - 1) * 3
  const sy = m1 > 12 ? y + 1 : y
  const sm = m1 > 12 ? m1 - 12 : m1
  return [`${sy}-${pad(sm)}-01`, `${sy}-${pad(sm + 2)}-${pad(lastDay(sy, sm + 2))}`]
}
export const quarterLabel = (q: string) => {
  const [a, b] = quarterRange(q)
  return `Q${q.slice(-1)} · ${monthLabel(a.slice(0, 7)).slice(0, 3)}–${monthLabel(b.slice(0, 7))}`
}
const quarterOf = (d: string) => { const fy = fyStart(d); const m = Number(d.slice(5, 7)); return `${fy.slice(0, 4)}-Q${Math.floor(((m + 8) % 12) / 3) + 1}` }

/** The last few financial years, newest first ("2026-04-01", ...). */
export function fyList(count = 5) {
  const y = Number(fyStart().slice(0, 4))
  return Array.from({ length: count }, (_, i) => `${y - i}-04-01`)
}
/** The 12 months of a financial year, April first ("2026-04" ... "2027-03"). */
export function fyMonths(fy: string) {
  const y = Number(fy.slice(0, 4))
  return Array.from({ length: 12 }, (_, i) => { const m = 4 + i; return m > 12 ? `${y + 1}-${pad(m - 12)}` : `${y}-${pad(m)}` })
}

const MODES: [PeriodMode, string][] = [['all', 'All'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year'], ['dates', 'Dates']]

/**
 * Period chips for voucher lists (sales, purchases, notes, payments…): monthly, quarterly or year-wise.
 * Remembered per list while the tab is open, so coming back from a bill keeps the same period.
 */
export function usePeriodFilter(key: string) {
  const t = today()
  const init: State = { mode: 'all', month: t.slice(0, 7), quarter: quarterOf(t), year: fyStart(), from: t.slice(0, 8) + '01', to: t }
  const [s, setS] = useState<State>(() => {
    try { return { ...init, ...JSON.parse(sessionStorage.getItem(`period:${key}`) ?? '{}') } } catch { return init }
  })
  useEffect(() => { sessionStorage.setItem(`period:${key}`, JSON.stringify(s)) }, [key, s])
  const set = (patch: Partial<State>) => setS((x) => ({ ...x, ...patch }))

  const [from, to] = s.mode === 'month' ? monthRange(s.month)
    : s.mode === 'quarter' ? quarterRange(s.quarter)
    : s.mode === 'year' ? [s.year, `${Number(s.year.slice(0, 4)) + 1}-03-31`]
    : s.mode === 'dates' ? [s.from, s.to] : ['', '']
  const label = s.mode === 'month' ? monthLabel(s.month) : s.mode === 'quarter' ? `${quarterLabel(s.quarter)} (${fyLabel(s.quarter.slice(0, 4) + '-04-01')})`
    : s.mode === 'year' ? fyLabel(s.year) : s.mode === 'dates' ? 'Selected dates' : 'All'

  const months = fyList(3).flatMap((fy) => fyMonths(fy).reverse()).filter((m) => m <= t.slice(0, 7))
  const quarters = fyList(3).flatMap((fy) => [4, 3, 2, 1].map((n) => `${fy.slice(0, 4)}-Q${n}`)).filter((q) => quarterRange(q)[0] <= t)

  const bar = (
    <div className="mb-4 flex flex-wrap items-center gap-2 no-print">
      <div className="inline-flex rounded-xl bg-slate-100 p-1 text-sm" role="tablist" aria-label="Period">
        {MODES.map(([m, l]) => (
          <button key={m} type="button" role="tab" aria-selected={s.mode === m} onClick={() => set({ mode: m })}
            className={`rounded-lg px-2.5 py-1.5 font-medium sm:px-3 ${s.mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{l}</button>
        ))}
      </div>
      {s.mode === 'month' && <Select aria-label="Month" value={s.month} onChange={(e) => set({ month: e.target.value })} className="!h-9 !w-40">{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</Select>}
      {s.mode === 'quarter' && <Select aria-label="Quarter" value={s.quarter} onChange={(e) => set({ quarter: e.target.value })} className="!h-9 !w-64">{quarters.map((q) => <option key={q} value={q}>{quarterLabel(q)} ({fyLabel(q.slice(0, 4) + '-04-01')})</option>)}</Select>}
      {s.mode === 'year' && <Select aria-label="Financial year" value={s.year} onChange={(e) => set({ year: e.target.value })} className="!h-9 !w-36">{fyList().map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}</Select>}
      {s.mode === 'dates' && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <Input type="date" aria-label="From" value={s.from} onChange={(e) => set({ from: e.target.value })} className="!h-9 !w-40" />
          <span>to</span>
          <Input type="date" aria-label="To" value={s.to} onChange={(e) => set({ to: e.target.value })} className="!h-9 !w-40" />
        </div>
      )}
    </div>
  )
  return { from, to, mode: s.mode, label, bar, pickMonth: (m: string) => set({ mode: 'month', month: m }), year: s.year, setYear: (y: string) => set({ year: y }) }
}

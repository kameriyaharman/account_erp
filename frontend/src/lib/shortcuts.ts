import { useEffect, useRef } from 'react'

/** Tally Prime voucher keys. The same list drives the key handler and the help list. Ctrl+F9 / Ctrl+F8 (Tally ERP 9) also open the notes. */
export const TALLY_KEYS: { keys: string; label: string; to: string; match: (e: KeyboardEvent) => boolean }[] = [
  { keys: 'F4', label: 'Contra (bank / cash transfer)', to: '/money/new?type=contra', match: (e) => e.key === 'F4' && !e.ctrlKey && !e.altKey },
  { keys: 'F5', label: 'Payment', to: '/money/new?type=payment', match: (e) => e.key === 'F5' && !e.ctrlKey && !e.altKey },
  { keys: 'Alt F5', label: 'Debit note (purchase return, or extra amount to a customer)', to: '/purchase-returns/new', match: (e) => (e.key === 'F5' && e.altKey && !e.ctrlKey) || (e.key === 'F9' && e.ctrlKey) },
  { keys: 'F6', label: 'Receipt', to: '/money/new?type=receipt', match: (e) => e.key === 'F6' && !e.ctrlKey && !e.altKey },
  { keys: 'Alt F6', label: 'Credit note (sales return)', to: '/sales-returns/new', match: (e) => (e.key === 'F6' && e.altKey && !e.ctrlKey) || (e.key === 'F8' && e.ctrlKey) },
  { keys: 'F7', label: 'Journal', to: '/journal/new', match: (e) => e.key === 'F7' && !e.ctrlKey && !e.altKey },
  { keys: 'Alt F7', label: 'Stock journal', to: '/stock-journal/new', match: (e) => e.key === 'F7' && e.altKey },
  { keys: 'F8', label: 'Sales', to: '/sales/new', match: (e) => e.key === 'F8' && !e.ctrlKey && !e.altKey },
  { keys: 'F9', label: 'Purchase', to: '/purchases/new', match: (e) => e.key === 'F9' && !e.ctrlKey && !e.altKey },
  { keys: 'F10', label: 'Quotation / other documents', to: '/quotations/new', match: (e) => e.key === 'F10' && !e.ctrlKey && !e.altKey },
]

/** Other keys shown in the help list (handled in Layout or in each form). */
export const OTHER_KEYS: [string, string][] = [
  ['V', 'Voucher entry: pick a voucher type'],
  ['D', 'Day book'],
  ['Ctrl A', 'Save (accept) the entry you are on'],
  ['Ctrl Enter', 'Save, same as Ctrl A'],
  ['F2', 'In any report or ledger: change period (start and end date)'], ['Alt C', 'In a party / account / item box: create a new one'],
  ['Alt 2', 'On a saved bill or entry: duplicate it (new no., today\'s date)'],
  ['Esc', 'Go back'],
  ['Ctrl K', 'Search or jump anywhere'],
  ['?', 'Show this list'],
]

/** True when the user is typing in a field, so single-letter keys like V should not fire. */
export const typing = () => {
  const el = document.activeElement as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.dataset.select !== undefined || el.isContentEditable)
}

/** Ctrl+A (as in Tally) or Ctrl+Enter saves the form. */
export function useSaveKeys(save: () => void) {
  const ref = useRef(save)
  ref.current = save
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 'a') && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        ref.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/**
 * Enter moves to the next field (like Tally) inside a container marked data-enter-nav.
 * Skips buttons, checkboxes and hidden fields; never saves. Text areas keep Enter for new lines.
 */
const FIELDS = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([disabled]):not([readonly]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), button[data-select]:not([disabled])'

export function focusNext(from: Element | null) {
  const root = from?.closest('[data-enter-nav]')
  if (!root || !from) return false
  const all = Array.from(root.querySelectorAll<HTMLElement>(FIELDS)).filter((el) => el.offsetParent !== null || el === from)
  const i = all.indexOf(from as HTMLElement)
  const next = all[i + 1]
  if (!next) return false
  next.focus()
  if (next instanceof HTMLInputElement && next.type !== 'date') next.select?.()
  return true
}

/** onKeyDown for the container: Enter on a plain field moves on. */
export function enterNav(e: React.KeyboardEvent) {
  if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.defaultPrevented) return
  const t = e.target as HTMLElement
  if (t.tagName === 'TEXTAREA' || (t.tagName === 'BUTTON' && t.dataset.select === undefined)) return
  if (t.tagName === 'INPUT' && ['checkbox', 'radio', 'file', 'submit'].includes((t as HTMLInputElement).type)) return
  if (t.dataset.select !== undefined) return // a dropdown: Enter opens it
  e.preventDefault()
  focusNext(t)
}

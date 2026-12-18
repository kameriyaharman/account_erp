import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, PenLine, Plus } from 'lucide-react'
import { cx } from './ui'
import { focusNext } from '../lib/shortcuts'

export type Option = { id: number; label: string; sub?: string | null }

/**
 * Searchable dropdown that works with keyboard (type, arrows, Enter) and touch.
 * Used for picking parties, accounts and items.
 */
export function Picker({ options, value, onChange, placeholder = 'Search…', onCreate, createLabel, autoFocus, freeText, onUseText, selectOnOpen }: {
  options: Option[]
  value: number | null | undefined
  onChange: (id: number | null, option?: Option) => void
  placeholder?: string
  onCreate?: (text: string) => void
  createLabel?: string
  autoFocus?: boolean
  /** Text written on the line without a saved option (e.g. an item description). Shown as the value. */
  freeText?: string
  /** Offers "Use as description" for what was typed. */
  onUseText?: (text: string) => void
  /** Select the written text when the list opens, so typing searches afresh (e.g. ship-to name). */
  selectOnOpen?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const selected = options.find((o) => o.id === value)

  const filtered = useMemo(() => {
    const q = text.toLowerCase()
    return options.filter((o) => !q || o.label.toLowerCase().includes(q) || o.sub?.toLowerCase().includes(q)).slice(0, 50)
  }, [options, text])

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const input = useRef<HTMLInputElement>(null)
  const pick = (o: Option, viaEnter = false) => {
    onChange(o.id, o); setText(''); setOpen(false)
    // in a form with Enter navigation (invoice), go on to the next field (qty) after a choice
    if (viaEnter && input.current?.closest('[data-enter-nav]')) setTimeout(() => focusNext(input.current), 30)
  }

  return (
    <div className="relative" ref={box}>
      <div className="relative">
        <input
          ref={input}
          autoFocus={autoFocus}
          className="w-full h-11 md:h-10 rounded-xl border border-slate-200 bg-white pl-3.5 pr-8 text-slate-800 shadow-[0_1px_2px_rgb(15_23_42/.04)] outline-none transition hover:border-slate-300 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 placeholder:text-slate-400"
          placeholder={selected ? selected.label : freeText || placeholder}
          value={open ? text : selected?.label ?? freeText ?? ''}
          onMouseDown={() => { if (!open) { setText(selected ? '' : freeText ?? ''); setOpen(true); setActive(0); if (selectOnOpen) setTimeout(() => input.current?.select(), 0) } }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) { setOpen(true); return } setActive((a) => Math.min(a + 1, filtered.length - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
            if (e.key === 'Enter' && open) {
              e.preventDefault()
              if (filtered[active]) pick(filtered[active], true)
              else if (onCreate && text.trim()) { onCreate(text.trim()); setOpen(false) }
            }
            if (e.key === 'Escape') setOpen(false)
            // Tally: Alt+C in an account / party box creates a new one without leaving the entry
            if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'c' && onCreate) { e.preventDefault(); e.stopPropagation(); onCreate(text.trim()); setOpen(false) }
          }}
        />
        <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
      </div>
      {open && (
        <div className="absolute z-30 mt-1.5 max-h-72 w-full min-w-64 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lift">
          {filtered.map((o, i) => (
            <button
              type="button"
              key={o.id}
              onMouseDown={(e) => { e.preventDefault(); pick(o) }}
              className={cx('flex w-full flex-col items-start px-3.5 py-2 text-left text-sm', i === active ? 'bg-brand-50' : 'hover:bg-slate-50')}
            >
              <span className="font-medium text-slate-800">{o.label}</span>
              {o.sub && <span className="text-xs text-slate-500">{o.sub}</span>}
            </button>
          ))}
          {filtered.length === 0 && <p className="px-3.5 py-2 text-sm text-slate-500">{text ? `No match for "${text}"` : 'Nothing here yet'}</p>}
          {(onCreate || onUseText) && (
            <div className="sticky bottom-0 border-t border-slate-100 bg-white">
              {onCreate && (
                <button type="button" onMouseDown={(e) => { e.preventDefault(); onCreate(text.trim()); setOpen(false) }}
                  className={cx('flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm font-semibold text-brand-700 hover:bg-brand-50', filtered.length === 0 && 'bg-brand-50/60')}>
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-brand-100"><Plus className="size-4" /></span> {createLabel ?? 'Add new'}{text.trim() && <span className="truncate font-normal text-slate-600">"{text.trim()}"</span>}<kbd className="ml-auto hidden shrink-0 rounded bg-white px-1.5 text-[10px] font-semibold text-slate-500 ring-1 ring-slate-200 md:inline">Alt+C</kbd>
                </button>
              )}
              {onUseText && text.trim() && (
                <button type="button" onMouseDown={(e) => { e.preventDefault(); onUseText(text.trim()); setText(''); setOpen(false) }}
                  className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-slate-100"><PenLine className="size-3.5" /></span> Just write <span className="truncate font-semibold">"{text.trim()}"</span> on the bill
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Plus } from 'lucide-react'
import { cx } from './ui'

export type Option = { id: number; label: string; sub?: string | null }

/**
 * Searchable dropdown that works with keyboard (type, arrows, Enter) and touch.
 * Used for picking parties, accounts and items.
 */
export function Picker({ options, value, onChange, placeholder = 'Search…', onCreate, createLabel, autoFocus }: {
  options: Option[]
  value: number | null | undefined
  onChange: (id: number | null, option?: Option) => void
  placeholder?: string
  onCreate?: (text: string) => void
  createLabel?: string
  autoFocus?: boolean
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

  const pick = (o: Option) => { onChange(o.id, o); setText(''); setOpen(false) }

  return (
    <div className="relative" ref={box}>
      <div className="relative">
        <input
          autoFocus={autoFocus}
          className="w-full h-11 md:h-10 rounded-xl border border-slate-200 bg-white pl-3 pr-8 outline-none focus:border-brand-500 focus:ring-4 focus:ring-brand-100 placeholder:text-slate-400"
          placeholder={selected ? selected.label : placeholder}
          value={open ? text : selected?.label ?? ''}
          onFocus={() => { setOpen(true); setActive(0) }}
          onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, filtered.length - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
            if (e.key === 'Enter' && open) {
              e.preventDefault()
              if (filtered[active]) pick(filtered[active])
              else if (onCreate && text) { onCreate(text); setOpen(false) }
            }
            if (e.key === 'Escape') setOpen(false)
          }}
        />
        <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
      </div>
      {open && (
        <div className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
          {filtered.map((o, i) => (
            <button
              type="button"
              key={o.id}
              onMouseDown={(e) => { e.preventDefault(); pick(o) }}
              className={cx('flex w-full flex-col items-start px-3 py-2 text-left text-sm', i === active ? 'bg-brand-50' : 'hover:bg-slate-50')}
            >
              <span className="font-medium text-slate-800">{o.label}</span>
              {o.sub && <span className="text-xs text-slate-500">{o.sub}</span>}
            </button>
          ))}
          {filtered.length === 0 && !onCreate && <p className="px-3 py-2 text-sm text-slate-500">Nothing found</p>}
          {onCreate && (
            <button type="button" onMouseDown={(e) => { e.preventDefault(); onCreate(text); setOpen(false) }} className="flex w-full items-center gap-2 border-t border-slate-100 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50">
              <Plus className="size-4" /> {createLabel ?? 'Add new'} {text && `"${text}"`}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

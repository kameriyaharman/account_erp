import { Children, Fragment, isValidElement, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SelectHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { focusNext } from '../lib/shortcuts'
import { Check, ChevronDown, Search } from 'lucide-react'

type Opt = { value: string; label: string; group?: string; disabled?: boolean }

const textOf = (n: ReactNode): string => {
  if (n == null || typeof n === 'boolean') return ''
  if (typeof n === 'string' || typeof n === 'number') return String(n)
  if (Array.isArray(n)) return n.map(textOf).join('')
  if (isValidElement(n)) return textOf((n.props as { children?: ReactNode }).children)
  return ''
}

function collect(children: ReactNode, group: string | undefined, out: Opt[]) {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return
    const p = c.props as { value?: unknown; children?: ReactNode; label?: string; disabled?: boolean }
    if (c.type === 'option') {
      const label = textOf(p.children)
      out.push({ value: p.value === undefined ? label : String(p.value), label, group, disabled: p.disabled })
    } else if (c.type === 'optgroup') collect(p.children, p.label, out)
    else if (c.type === Fragment) collect(p.children, group, out)
  })
  return out
}

/**
 * Drop-in for a native <select> (same <option> children and onChange(e.target.value)),
 * with a search box like select2. Works with keyboard and touch.
 */
export function SearchSelect({ className, children, value, onChange, disabled, required, name, id, autoFocus, title }: SelectHTMLAttributes<HTMLSelectElement>) {
  const opts = useMemo(() => collect(children, undefined, []), [children])
  const current = String(value ?? '')
  const selected = opts.find((o) => o.value === current) ?? (value === undefined ? opts[0] : undefined)
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [pos, setPos] = useState<{ top: number; left: number; width: number; up: boolean }>({ top: 0, left: 0, width: 0, up: false })
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? opts.filter((o) => o.label.toLowerCase().includes(s) || o.group?.toLowerCase().includes(s)) : opts
  }, [opts, q])

  const place = () => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom
    const up = below < 280 && r.top > below
    setPos({ top: up ? r.top - 4 : r.bottom + 4, left: r.left, width: Math.max(r.width, 200), up })
  }
  useLayoutEffect(() => { if (open) place() }, [open])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false)
    }
    const move = (e: Event) => { if (!pop.current?.contains(e.target as Node)) place() }
    document.addEventListener('mousedown', close)
    document.addEventListener('touchstart', close)
    window.addEventListener('scroll', move, true)
    window.addEventListener('resize', move)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('touchstart', close); window.removeEventListener('scroll', move, true); window.removeEventListener('resize', move) }
  }, [open])
  useEffect(() => { list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }) }, [active, open])

  const show = (text = '') => {
    if (disabled) return
    setQ(text)
    const i = opts.findIndex((o) => o.value === selected?.value)
    setActive(text ? 0 : Math.max(i, 0))
    setOpen(true)
  }
  const pick = (o: Opt, viaEnter = false) => {
    if (o.disabled) return
    setOpen(false)
    btn.current?.focus()
    // inside a form with Enter navigation (invoice), Enter on a choice also moves to the next field
    if (viaEnter && btn.current?.closest('[data-enter-nav]')) setTimeout(() => focusNext(btn.current), 0)
    if (o.value !== current) onChange?.({ target: { value: o.value, name }, currentTarget: { value: o.value, name } } as never)
  }
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, filtered.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (filtered[active]) pick(filtered[active], true) }
    else if (e.key === 'Escape' || e.key === 'Tab') { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation() } setOpen(false); btn.current?.focus() }
  }

  let lastGroup: string | undefined
  return (
    <>
      <button
        ref={btn} id={id} type="button" data-select="" disabled={disabled} autoFocus={autoFocus} title={title}
        aria-haspopup="listbox" aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (open) return
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show() }
          else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); show(e.key) }
        }}
        className={`relative flex w-full h-11 md:h-10 items-center rounded-xl border border-slate-200 bg-white pl-3.5 pr-8 text-left text-slate-800 shadow-[0_1px_2px_rgb(15_23_42/.04)] outline-none transition hover:border-slate-300 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500 ${className ?? ''}`}
      >
        <span className={`block min-w-0 flex-1 truncate ${selected?.label ? '' : 'text-slate-400'}`}>{selected?.label.trim() || 'Select'}</span>
        <ChevronDown className={`pointer-events-none absolute right-2.5 size-4 text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {required && <input tabIndex={-1} aria-hidden required value={current} onChange={() => {}} onFocus={() => btn.current?.focus()} className="pointer-events-none absolute h-px w-px opacity-0" />}
      {open && createPortal(
        <div ref={pop} role="listbox" style={{ position: 'fixed', left: pos.left, width: pos.width, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}
          className="z-[100] max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-slate-200 bg-white text-[14px] shadow-lift animate-rise">
          <div className="flex items-center gap-2 border-b border-slate-100 px-3">
            <Search className="size-4 shrink-0 text-slate-400" />
            <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setActive(0) }} onKeyDown={key} placeholder="Type to search…" className="h-10 w-full bg-transparent text-[14px] outline-none placeholder:text-slate-400" />
          </div>
          <div ref={list} className="max-h-64 overflow-y-auto py-1">
            {filtered.length === 0 && <p className="px-3 py-3 text-center text-sm text-slate-500">No match</p>}
            {filtered.map((o, i) => {
              const head = o.group && o.group !== lastGroup ? o.group : null
              lastGroup = o.group
              return (
                <Fragment key={`${o.group ?? ''}|${o.value}|${i}`}>
                  {head && <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{head}</p>}
                  <div
                    data-active={i === active}
                    onMouseEnter={() => setActive(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(o)}
                    className={`flex cursor-pointer items-center gap-2 px-3 py-2 ${o.group ? 'pl-5' : ''} ${o.disabled ? 'cursor-not-allowed text-slate-400' : i === active ? 'bg-brand-50 text-brand-800' : 'text-slate-800'}`}
                  >
                    <span className="min-w-0 flex-1">{o.label || '—'}</span>
                    {o.value === selected?.value && <Check className="size-4 shrink-0 text-brand-700" />}
                  </div>
                </Fragment>
              )
            })}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}

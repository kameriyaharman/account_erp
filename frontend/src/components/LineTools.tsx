import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { EyeOff, RotateCcw, Trash2 } from 'lucide-react'
import { api } from '../lib/api'
import { Button, Modal } from './ui'

/**
 * Tally-style line tools for a ledger or register view.
 * Up/Down move the highlight, Space selects, Enter opens, Alt+R removes the selected lines, Alt+U brings back the last one.
 * A removed line is only hidden from this view (for this user): the entry itself, the books, GST and stock do not change.
 */
export function useRemovedLines(key: string) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['removed-lines', key], queryFn: () => api<{ voucher_ids: number[] }>('/removed-lines', { query: { key } }) })
  const set = (r: { voucher_ids: number[] }) => qc.setQueryData(['removed-lines', key], r)
  const remove = useMutation({ mutationFn: (ids: number[]) => api<{ voucher_ids: number[] }>('/removed-lines', { method: 'POST', body: { key, voucher_ids: ids } }), onSuccess: set })
  const restore = useMutation({ mutationFn: (ids?: number[]) => api<{ voucher_ids: number[] }>('/removed-lines', { method: 'DELETE', body: { key, voucher_ids: ids ?? null } }), onSuccess: set })
  const list = q.data?.voucher_ids ?? []
  return { list, removed: new Set(list), remove: remove.mutateAsync, restore: restore.mutateAsync, busy: remove.isPending || restore.isPending }
}

const typing = (el: EventTarget | null, inDialog = false) => {
  const t = el as HTMLElement | null
  const box = t?.tagName === 'INPUT' && ['checkbox', 'radio', 'button'].includes((t as HTMLInputElement).type)
  return !!t && !box && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable || !!t.closest(inDialog ? '[role="listbox"]' : '[role="dialog"], [role="listbox"]'))
}

/**
 * Keyboard moving / selecting over the rows of one table. `ids` are the voucher ids of the rows shown, in order.
 * `inDialog`: the table sits inside a popup, so keys work there (but not while a second popup is open on top).
 * `enabled: false` pauses the keys (e.g. when another tab of the same popup is showing).
 */
export function useRowNav(ids: number[], opts: { onOpen: (index: number) => void; onRemove: (ids: number[]) => void; onRestoreLast: () => void; inDialog?: boolean; enabled?: boolean }) {
  const [active, setActive] = useState(-1)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const bodyRef = useRef<HTMLTableSectionElement>(null)
  const ref = useRef({ ids, active, selected, opts })
  ref.current = { ids, active, selected, opts }

  // keep the highlight inside the list when filters change
  useEffect(() => { if (active >= ids.length) setActive(ids.length - 1) }, [ids.length, active])
  useEffect(() => { setSelected((s) => { const keep = new Set([...s].filter((id) => ids.includes(id))); return keep.size === s.size ? s : keep }) }, [ids])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { ids, active, selected, opts } = ref.current
      if (opts.enabled === false) return
      if (opts.inDialog ? typing(e.target, true) || document.querySelectorAll('[role="dialog"]').length > 1 : typing(e.target) || document.querySelector('[role="dialog"]')) return
      if (!ids.length) return
      const k = e.key.toLowerCase()
      const go = (i: number) => {
        const n = Math.max(0, Math.min(ids.length - 1, i))
        setActive(n)
        bodyRef.current?.querySelector<HTMLElement>(`[data-row="${n}"]`)?.scrollIntoView({ block: 'nearest' })
      }
      if (e.key === 'ArrowDown' && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); go(active < 0 ? 0 : active + 1) }
      else if (e.key === 'ArrowUp' && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); go(active < 0 ? 0 : active - 1) }
      else if ((e.key === 'Home' || e.key === 'End') && active >= 0) { e.preventDefault(); go(e.key === 'Home' ? 0 : ids.length - 1) }
      else if (e.key === ' ' && active >= 0) {
        e.preventDefault()
        const id = ids[active]
        setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
        go(active + 1) // like Tally, Space selects and moves on
      } else if (e.key === 'Enter' && active >= 0 && !(e.target as HTMLElement)?.closest('a,button')) { e.preventDefault(); opts.onOpen(active) }
      else if (e.altKey && k === 'r') { e.preventDefault(); const pick = selected.size ? [...selected] : active >= 0 ? [ids[active]] : []; if (pick.length) opts.onRemove(pick) }
      else if (e.altKey && k === 'u') { e.preventDefault(); opts.onRestoreLast() }
      else if (e.key === 'Escape' && selected.size) { e.preventDefault(); e.stopImmediatePropagation(); setSelected(new Set()) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const toggle = (id: number) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const rowClass = (i: number, id: number) => i === active ? 'row-active' : selected.has(id) ? 'row-selected' : ''
  return { active, setActive, selected, setSelected, toggle, bodyRef, rowClass }
}

/** The bar above the table: shortcut hints, Remove selected, the removed count with Show / Restore all, and the confirm box. */
export function LineToolbar({ selected, removedCount, showRemoved, setShowRemoved, ask, setAsk, onRemove, onRestoreAll, busy, what = 'entries' }: {
  selected: number; removedCount: number; showRemoved: boolean; setShowRemoved: (v: boolean) => void
  ask: number[] | null; setAsk: (v: number[] | null) => void; onRemove: (ids: number[]) => void; onRestoreAll: () => void; busy: boolean; what?: string
}) {
  return (
    <>
      <div className="no-print mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-500">
        <span className="hidden md:inline"><Kbd>↑</Kbd><Kbd>↓</Kbd> move · <Kbd>Space</Kbd> select · <Kbd>Enter</Kbd> open · <Kbd>Alt+R</Kbd> remove line · <Kbd>Alt+U</Kbd> restore last</span>
        <span className="flex-1" />
        {selected > 0 && <span className="font-medium text-slate-700">{selected} selected</span>}
        {selected > 0 && <Button variant="secondary" className="!h-8 !px-2.5 !text-xs" onClick={() => setAsk([])}><EyeOff className="size-3.5" /> Remove line{selected > 1 ? 's' : ''}</Button>}
        {removedCount > 0 && (
          <>
            <label className="flex cursor-pointer items-center gap-1.5 font-medium text-amber-800"><input type="checkbox" className="size-3.5 accent-amber-600" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Show {removedCount} removed</label>
            <Button variant="secondary" className="!h-8 !px-2.5 !text-xs" loading={busy} onClick={onRestoreAll}><RotateCcw className="size-3.5" /> Restore all</Button>
          </>
        )}
      </div>
      {removedCount > 0 && (
        <p className="no-print mb-2 rounded-lg border border-dashed border-amber-300 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
          {removedCount} {removedCount === 1 ? 'line is' : 'lines are'} removed from this view, so the totals below leave {removedCount === 1 ? 'it' : 'them'} out. This only hides {removedCount === 1 ? 'it' : 'them'} here: the {what} are not deleted and your books, GST and stock do not change.
        </p>
      )}
      <Modal open={ask !== null} onClose={() => setAsk(null)} title="Remove from this view?">
        <p className="text-sm text-slate-700">The {ask?.length || selected} selected {(ask?.length || selected) === 1 ? 'line' : 'lines'} will be hidden here and the totals worked out without {(ask?.length || selected) === 1 ? 'it' : 'them'}.</p>
        <p className="mt-2 text-sm text-slate-500">Nothing is deleted. Bring {(ask?.length || selected) === 1 ? 'it' : 'them'} back any time with Restore (or Alt+U).</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setAsk(null)}>Keep</Button>
          <Button autoFocus loading={busy} onClick={() => onRemove(ask ?? [])}><Trash2 className="size-4" /> Remove line</Button>
        </div>
      </Modal>
    </>
  )
}

function Kbd({ children }: { children: string }) {
  return <kbd className="mx-0.5 rounded border border-slate-300 bg-white px-1 py-px font-sans text-[10px] font-semibold text-slate-600 shadow-[0_1px_0_#cbd5e1]">{children}</kbd>
}

/** The tick box in the first column of a row. */
export function RowTick({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return <input type="checkbox" aria-label={label} checked={checked} onChange={onChange} onClick={(e) => e.stopPropagation()} className="size-3.5 cursor-pointer accent-brand-700 align-middle" />
}

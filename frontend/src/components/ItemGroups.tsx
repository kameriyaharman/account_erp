import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Pencil, Trash2 } from 'lucide-react'
import { ApiError, del, post, put } from '../lib/api'
import { itemGroupTree, useItemGroups, type ItemGroup } from '../lib/hooks'
import { Button, ErrorBox, Field, Input, Modal, Select } from './ui'

const indent = (depth: number) => '\u00a0\u00a0'.repeat(depth)

/** Pick a group for an item, or make a new one on the spot. */
export function ItemGroupSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const qc = useQueryClient()
  const groups = useItemGroups().data ?? []
  const [name, setName] = useState<string | null>(null)
  const [err, setErr] = useState<ApiError | null>(null)
  const add = async () => {
    if (!name?.trim()) return
    setErr(null)
    try {
      const g = await post<ItemGroup>('/item-groups', { name: name.trim(), parent_id: Number(value) || null })
      await qc.invalidateQueries({ queryKey: ['item-groups'] })
      onChange(String(g.id)); setName(null)
    } catch (e) { setErr(e as ApiError) }
  }
  const under = groups.find((g) => g.id === Number(value))?.name
  return (
    <Field label="Group" error={err?.message} hint={name === null ? 'Category of this item, e.g. Bricks, Cement' : under ? `Goes under ${under}` : undefined}>
      {name === null ? (
        <Select value={value} onChange={(e) => (e.target.value === 'new' ? setName('') : onChange(e.target.value))}>
          <option value="">No group</option>
          {itemGroupTree(groups).map(([g, d]) => <option key={g.id} value={g.id}>{indent(d)}{g.name}</option>)}
          <option value="new">+ Make a new group</option>
        </Select>
      ) : (
        <div className="flex gap-2">
          <Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="e.g. Bricks" autoFocus onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); add() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setName(null) } }} />
          <Button type="button" onClick={add}>Add</Button>
          <Button type="button" variant="secondary" onClick={() => { setName(null); setErr(null) }}>Cancel</Button>
        </div>
      )}
    </Field>
  )
}

/** Make, rename and delete item groups. */
export function GroupManager({ open, onClose, groups, onDeleted }: { open: boolean; onClose: () => void; groups: ItemGroup[]; onDeleted: (id: number) => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [parent, setParent] = useState('')
  const [edit, setEdit] = useState<{ id: number; name: string } | null>(null)
  const [removing, setRemoving] = useState<number | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const run = async (work: () => Promise<unknown>) => {
    setError(null)
    try {
      await work()
      await Promise.all(['item-groups', 'items', 'stock'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
      return true
    } catch (e) { setError(e as ApiError); return false }
  }
  const add = async () => { if (name.trim() && await run(() => post('/item-groups', { name: name.trim(), parent_id: Number(parent) || null }))) setName('') }
  const rename = async () => { if (edit?.name.trim() && await run(() => put(`/item-groups/${edit.id}`, { name: edit.name.trim() }))) setEdit(null) }
  const remove = async (id: number) => {
    if (!await run(() => del(`/item-groups/${id}`))) return
    setRemoving(null); onDeleted(id)
    if (parent === String(id)) setParent('')
  }
  return (
    <Modal open={open} onClose={onClose} title="Item groups">
      <p className="mb-3 text-sm text-slate-600">Keep your products category wise, like Tally's stock groups. The stock summary then shows each group with its total.</p>
      <ErrorBox error={error} />
      <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_170px_auto]">
        <Input value={name} maxLength={100} placeholder="New group, e.g. Bricks" aria-label="New group name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
        <Select value={parent} onChange={(e) => setParent(e.target.value)} aria-label="Under">
          <option value="">Main group</option>
          {itemGroupTree(groups).map(([g, d]) => <option key={g.id} value={g.id}>{indent(d)}Under {g.name}</option>)}
        </Select>
        <Button onClick={add} disabled={!name.trim()}>Add</Button>
      </div>
      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 empty:hidden">
        {itemGroupTree(groups).map(([g, d]) => (
          <div key={g.id} className="px-3 py-2 text-sm">
            {edit?.id === g.id ? (
              <div className="flex gap-2">
                <Input value={edit.name} maxLength={100} autoFocus aria-label="Group name" onChange={(e) => setEdit({ ...edit, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); rename() } }} />
                <Button onClick={rename}>Save</Button><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button>
              </div>
            ) : removing === g.id ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex-1">Delete <b>{g.name}</b>? Its items stay{g.parent_id ? ' and move to the group above' : ', without a group'}.</span>
                <Button onClick={() => remove(g.id)}>Delete</Button><Button variant="secondary" onClick={() => setRemoving(null)}>Cancel</Button>
              </div>
            ) : (
              <div className="flex items-center gap-1" style={{ paddingLeft: d * 18 }}>
                <span className="min-w-0 flex-1 truncate font-medium">{g.name}</span>
                <button type="button" aria-label={`Rename ${g.name}`} onClick={() => setEdit({ id: g.id, name: g.name })} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><Pencil className="size-4" /></button>
                <button type="button" aria-label={`Delete ${g.name}`} onClick={() => setRemoving(g.id)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-red-600"><Trash2 className="size-4" /></button>
              </div>
            )}
          </div>
        ))}
      </div>
    </Modal>
  )
}

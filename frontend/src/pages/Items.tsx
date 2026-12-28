import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FolderTree, Package, Plus } from 'lucide-react'
import { ApiError, api, post, put } from '../lib/api'
import { itemGroupTree, useItemGroups, useItems, useUnits, withSubGroups, type Item } from '../lib/hooks'
import { GroupManager, ItemGroupSelect } from '../components/ItemGroups'
import { money } from '../lib/format'
import { HsnInput, type HsnHit } from '../components/HsnInput'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, SearchInput, PageHeader, Select, Spinner } from '../components/ui'
import { useSaveKeys } from '../lib/shortcuts'

export function ItemList() {
  const [search, setSearch] = useState('')
  const { data: found = [], isLoading } = useItems(search)
  const qc = useQueryClient()
  const groups = useItemGroups().data ?? []
  const [groupId, setGroupId] = useState('')
  const [manage, setManage] = useState(false)
  const inGroup = Number(groupId) ? withSubGroups(groups, Number(groupId)) : null
  const data = found.filter((i) => (groupId === '-' ? !i.item_group_id : !inGroup || inGroup.has(i.item_group_id ?? 0)))
  const count = (id: number) => { const ids = withSubGroups(groups, id); return found.filter((i) => ids.has(i.item_group_id ?? 0)).length }
  const groupName = (id?: number | null) => groups.find((g) => g.id === id)?.name
  // tick many items and move them to a group in one go
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [moveTo, setMoveTo] = useState('')
  const [moving, setMoving] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const stopPicking = () => { setPicking(false); setPicked(new Set()); setMoveTo(''); setError(null) }
  const toggle = (id: number) => setPicked((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n })
  const move = async () => {
    setMoving(true); setError(null)
    try {
      await post('/item-groups/assign', { item_ids: [...picked], item_group_id: moveTo === '-' ? null : Number(moveTo) })
      await Promise.all(['items', 'item', 'stock'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
      stopPicking()
    } catch (e) { setError(e as ApiError) } finally { setMoving(false) }
  }
  const stock = useQuery({ queryKey: ['stock'], queryFn: () => api<any[]>('/reports/stock') })
  const qty = (id: number) => stock.data?.find((s) => s.item_id === id)
  return (
    <div>
      <PageHeader title="Items & stock" actions={<><Link to="/reports/stock"><Button variant="secondary">Stock report</Button></Link><Link to="/stock-journal"><Button variant="secondary">Stock journal</Button></Link><Link to="/items/new"><Button><Plus className="size-4" /> Add item</Button></Link></>} />
      <SearchInput placeholder="Search by name, code, HSN or barcode" value={search} onChange={(e) => setSearch(e.target.value)} className="mb-3" />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {groups.length > 0 && <div className="w-full sm:w-64"><Select value={groupId} onChange={(e) => setGroupId(e.target.value)} aria-label="Group">
          <option value="">All groups ({found.length})</option>
          {itemGroupTree(groups).map(([g, d]) => <option key={g.id} value={g.id}>{'\u00a0\u00a0'.repeat(d)}{g.name} ({count(g.id)})</option>)}
          <option value="-">No group ({found.filter((i) => !i.item_group_id).length})</option>
        </Select></div>}
        <Button variant="secondary" onClick={() => setManage(true)}><FolderTree className="size-4" /> Item groups</Button>
        {data.length > 0 && !picking && groups.length > 0 && <Button variant="secondary" onClick={() => setPicking(true)}>Put items in a group</Button>}
      </div>
      <ErrorBox error={error} />
      {picking && (
        <Card className="sticky top-16 z-10 mb-3 flex flex-wrap items-center gap-3 p-3 text-sm">
          <label className="flex items-center gap-2 font-medium"><input type="checkbox" className="size-4 accent-brand-700" checked={data.length > 0 && data.every((i) => picked.has(i.id))} onChange={(e) => setPicked(e.target.checked ? new Set(data.map((i) => i.id)) : new Set())} /> Tick all shown</label>
          <span className="text-slate-500">{picked.size} ticked</span>
          <div className="w-full sm:w-56"><Select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Move to group">
            <option value="">Pick the group</option>
            {itemGroupTree(groups).map(([g, d]) => <option key={g.id} value={g.id}>{'\u00a0\u00a0'.repeat(d)}{g.name}</option>)}
            <option value="-">No group</option>
          </Select></div>
          <Button onClick={move} loading={moving} disabled={!picked.size || !moveTo}>Move</Button>
          <Button variant="secondary" onClick={stopPicking}>Cancel</Button>
        </Card>
      )}
      <GroupManager open={manage} onClose={() => setManage(false)} groups={groups} onDeleted={(id) => { if (groupId === String(id)) setGroupId(''); if (moveTo === String(id)) setMoveTo('') }} />
      <Card>
        {isLoading ? <Spinner /> : data.length === 0 && (groupId || search) ? (
          <p className="px-4 py-10 text-center text-sm text-slate-500">No items here.</p>
        ) : data.length === 0 ? (
          <Empty icon={<Package className="size-6" />} title="No items yet" text="Add the products or services you sell. Price, HSN and GST fill in automatically on invoices." action={<Link to="/items/new"><Button>Add first item</Button></Link>} />
        ) : data.map((i) => {
          const s = qty(i.id)
          return (
            <Link key={i.id} to={`/items/${i.id}/edit`} onClick={(e) => { if (picking) { e.preventDefault(); toggle(i.id) } }} className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0 hover:bg-slate-50">
              {picking && <input type="checkbox" readOnly tabIndex={-1} checked={picked.has(i.id)} className="pointer-events-none size-4 shrink-0 accent-brand-700" />}
              <div className="min-w-0 flex-1">
                <p className="font-medium">{i.name} {i.type === 'service' && <Badge tone="blue">Service</Badge>}</p>
                <p className="text-xs text-slate-500">{[groupName(i.item_group_id), i.hsn_sac && `HSN ${i.hsn_sac}`, `GST ${Number(i.gst_rate)}%`, `Sale ₹${money(i.sale_price)}`].filter(Boolean).join(' · ')}</p>
              </div>
              {s && <span className={s.low ? 'text-sm font-medium text-red-600 num' : 'text-sm text-slate-600 num'}>{s.closing_qty} {s.unit}</span>}
            </Link>
          )
        })}
      </Card>
    </div>
  )
}

export function ItemForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: units = [] } = useUnits()
  const { data: allItems = [] } = useItems()
  const existing = useQuery({ queryKey: ['item', id], queryFn: () => api<Item>(`/items/${id}`), enabled: !!id })
  const [f, setF] = useState({ name: '', type: 'goods', hsn_sac: '', unit_id: '', gst_rate: '18', sale_price: '', purchase_price: '', price_includes_tax: false, alt_on: false, alt_unit: '', alt_factor: '', opening_qty: '', opening_value: '', reorder_level: '', sku: '', barcode: '', batch_fields: [] as string[], custom_fields: [] as string[], item_kind: '', makes_item_id: '', makes_qty: '', item_group_id: '' })
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }))

  useEffect(() => {
    const i = existing.data
    if (i) setF({ name: i.name, type: i.type, hsn_sac: i.hsn_sac ?? '', unit_id: i.unit_id ? String(i.unit_id) : '', gst_rate: String(Number(i.gst_rate)), sale_price: String(Number(i.sale_price) || ''), purchase_price: String(Number(i.purchase_price) || ''), price_includes_tax: i.price_includes_tax, alt_on: !!i.alt_unit, alt_unit: i.alt_unit ?? '', alt_factor: i.alt_factor ? String(Number(i.alt_factor)) : '', opening_qty: String(Number(i.opening_qty) || ''), opening_value: String(Number(i.opening_value) || ''), reorder_level: i.reorder_level ? String(Number(i.reorder_level)) : '', sku: i.sku ?? '', barcode: i.barcode ?? '', batch_fields: i.batch_fields ?? [], custom_fields: i.custom_fields ?? [], item_kind: i.item_kind ?? '', makes_item_id: i.makes_item_id ? String(i.makes_item_id) : '', makes_qty: i.makes_qty ? String(Number(i.makes_qty)) : '', item_group_id: i.item_group_id ? String(i.item_group_id) : '' })
  }, [existing.data])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    const { alt_on, ...rest } = f
    const body = { ...rest, alt_unit: alt_on && f.alt_unit ? f.alt_unit : null, alt_factor: alt_on && f.alt_unit ? f.alt_factor || null : null, unit_id: f.unit_id || null, item_group_id: Number(f.item_group_id) || null, sale_price: f.sale_price || 0, purchase_price: f.purchase_price || 0, opening_qty: f.opening_qty || 0, opening_value: f.opening_value || 0, reorder_level: f.reorder_level || null, item_kind: f.item_kind || null, makes_item_id: f.item_kind === 'raw' && f.makes_item_id ? Number(f.makes_item_id) : null, makes_qty: f.item_kind === 'raw' && f.makes_item_id ? f.makes_qty || 1 : null }
    try {
      id ? await put(`/items/${id}`, body) : await post('/items', body)
      for (const k of ['items', 'item', 'stock']) qc.invalidateQueries({ queryKey: [k] })
      navigate('/items')
    } catch (err) { setError(err as ApiError) } finally { setBusy(false) }
  }

  useSaveKeys(() => { if (!busy) submit({ preventDefault() {} } as React.FormEvent) })
  if (id && existing.isLoading) return <Spinner />
  return (
    <form onSubmit={submit}>
      <PageHeader title={id ? 'Edit item' : 'Add item'} back="/items" />
      <ErrorBox error={error} />
      <Card className="grid gap-4 p-5 md:grid-cols-3">
        <Field label="Item name" error={error?.field('name')} className="md:col-span-2"><Input value={f.name} onChange={set('name')} required autoFocus /></Field>
        <ItemGroupSelect value={f.item_group_id} onChange={(v) => setF((p) => ({ ...p, item_group_id: v }))} />
        <Field label="Type"><Select value={f.type} onChange={set('type')}><option value="goods">Product (has stock)</option><option value="service">Service</option></Select></Field>
        <Field label={f.type === 'goods' ? 'HSN code' : 'SAC code'}><HsnInput value={f.hsn_sac} onChange={(v) => setF((p) => ({ ...p, hsn_sac: v }))} onPick={(h) => setF((p) => fromHsn(p, h))} /></Field>
        <Field label="GST rate"><Select value={f.gst_rate} onChange={set('gst_rate')}>{rateOptions(f.gst_rate)}</Select></Field>
        <Field label="Unit"><Select value={f.unit_id} onChange={set('unit_id')}><option value="">—</option>{units.map((u) => <option key={u.id} value={u.id}>{u.label ?? u.name}</option>)}</Select></Field>
        <Field label="Sale price ₹"><Input value={f.sale_price} onChange={set('sale_price')} inputMode="decimal" /></Field>
        <Field label="Purchase price ₹"><Input value={f.purchase_price} onChange={set('purchase_price')} inputMode="decimal" /></Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={f.price_includes_tax} onChange={(e) => setF({ ...f, price_includes_tax: e.target.checked })} className="size-4 accent-brand-700" /> Prices include GST</label>
        <div className="rounded-xl border border-slate-200 p-3 md:col-span-3">
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={f.alt_on} onChange={(e) => setF({ ...f, alt_on: e.target.checked })} className="size-4 accent-brand-700" /> Also sell / buy in a second unit (e.g. Box of 12 Pcs)</label>
          {f.alt_on && (
            <div className="mt-3 flex flex-wrap items-end gap-2 text-sm">
              <span className="pb-2.5">1</span>
              <Field label="Second unit" error={error?.field('alt_unit')}><Select value={f.alt_unit} onChange={set('alt_unit')} className="w-40"><option value="">Choose</option>{units.filter((u) => String(u.id) !== f.unit_id).map((u) => <option key={u.id} value={u.name}>{u.label ?? u.name}</option>)}</Select></Field>
              <span className="pb-2.5">=</span>
              <Field label="How many" error={error?.field('alt_factor')}><Input value={f.alt_factor} onChange={set('alt_factor')} inputMode="decimal" className="w-24" placeholder="12" /></Field>
              <span className="pb-2.5 font-medium">{units.find((u) => String(u.id) === f.unit_id)?.name ?? 'base unit'}</span>
              <p className="w-full text-xs text-slate-500">On a bill you can pick either unit. Stock is always kept in {units.find((u) => String(u.id) === f.unit_id)?.name ?? 'the base unit'}.</p>
            </div>
          )}
        </div>
        {f.type === 'goods' && (
          <>
            <Field label="Opening stock (qty)"><Input value={f.opening_qty} onChange={set('opening_qty')} inputMode="decimal" /></Field>
            <Field label="Opening stock value ₹"><Input value={f.opening_value} onChange={set('opening_value')} inputMode="decimal" /></Field>
            <Field label="Alert me below (qty)"><Input value={f.reorder_level} onChange={set('reorder_level')} inputMode="decimal" /></Field>
            <Field label="Item code / SKU"><Input value={f.sku} onChange={set('sku')} /></Field>
            <Field label="Barcode"><Input value={f.barcode} onChange={set('barcode')} /></Field>
            <div className="rounded-xl border border-slate-200 p-3 md:col-span-3">
              <p className="text-sm font-medium text-slate-700">Raw material or finished goods</p>
              <p className="mb-2 text-xs text-slate-500">For making goods. Example: 1 bread makes 10 sandwiches. In the stock journal, the finished goods fill in by themselves when you use this raw material.</p>
              <div className="grid gap-3 md:grid-cols-[180px_minmax(0,1fr)_140px]">
                <Field label="This item is">
                  <Select value={f.item_kind} onChange={(e) => setF({ ...f, item_kind: e.target.value })}>
                    <option value="">Normal item</option>
                    <option value="raw">Raw material</option>
                    <option value="finished">Finished goods</option>
                  </Select>
                </Field>
                {f.item_kind === 'raw' && <>
                  <Field label="1 unit of this makes" error={error?.field('makes_item_id')}>
                    <Select value={f.makes_item_id} onChange={(e) => setF({ ...f, makes_item_id: e.target.value })}>
                      <option value="">Pick the finished item</option>
                      {allItems.filter((x) => x.type === 'goods' && String(x.id) !== id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </Select>
                  </Field>
                  <Field label="How many" error={error?.field('makes_qty')}><Input value={f.makes_qty} onChange={set('makes_qty')} inputMode="decimal" placeholder="e.g. 10" /></Field>
                </>}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 p-3 md:col-span-3">
              <p className="text-sm font-medium text-slate-700">Track this item by</p>
              <p className="mb-2 text-xs text-slate-500">Tick only what you need. Ticked boxes show on bills, stock journal and the printed invoice; the rest stay hidden.</p>
              <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                {BATCH_FIELDS.map(([k, label]) => (
                  <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={f.batch_fields.includes(k)} onChange={(e) => setF({ ...f, batch_fields: e.target.checked ? [...f.batch_fields, k] : f.batch_fields.filter((x) => x !== k) })} className="size-4 accent-brand-700" /> {label}</label>
                ))}
              </div>
            </div>
          </>
        )}
        <CustomFieldsEditor value={f.custom_fields} onChange={(v) => setF((p) => ({ ...p, custom_fields: v }))} allItems={allItems} error={error?.field('custom_fields')} />
      </Card>
      <Button size="lg" className="mt-4 w-full md:w-auto" loading={busy}>Save item</Button>
    </form>
  )
}

const FIELD_IDEAS = ['Chassis no.', 'Engine no.', 'Battery no.', 'Key no.', 'Colour', 'Serial no.', 'IMEI no.', 'Model', 'Size']

/** The business's own fields for this item (e.g. Chassis no., Battery no. in a bike showroom), filled on every bill line. */
function CustomFieldsEditor({ value, onChange, allItems, error }: { value: string[]; onChange: (v: string[]) => void; allItems: Item[]; error?: string }) {
  const [text, setText] = useState('')
  const has = (n: string) => value.some((v) => v.toLowerCase() === n.toLowerCase())
  const add = (raw: string) => {
    const n = raw.replace(/\s+/g, ' ').trim().slice(0, 30)
    if (n && !has(n) && value.length < 8) onChange([...value, n])
    setText('')
  }
  // names already used on other items come first, then common ideas
  const used = Array.from(new Set(allItems.flatMap((i) => i.custom_fields ?? [])))
  const ideas = [...used, ...FIELD_IDEAS.filter((x) => !used.some((u) => u.toLowerCase() === x.toLowerCase()))].filter((x) => !has(x)).slice(0, 8)
  return (
    <div className="rounded-xl border border-slate-200 p-3 md:col-span-3">
      <p className="text-sm font-medium text-slate-700">Your own fields</p>
      <p className="mb-2 text-xs text-slate-500">Make your own boxes for this item, for example Chassis no. and Battery no. for a bike. They show on every bill line for this item and print on the invoice.</p>
      {value.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          {value.map((v) => (
            <span key={v} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-3 py-1 text-sm text-brand-800 ring-1 ring-brand-200">
              {v}
              <button type="button" aria-label={`Remove ${v}`} className="ml-1 text-slate-400 hover:text-red-600" onClick={() => onChange(value.filter((x) => x !== v))}>×</button>
            </span>
          ))}
        </div>
      )}
      {value.length < 8 ? (
        <div className="flex gap-2">
          <Input value={text} maxLength={30} placeholder="Field name, e.g. Chassis no." onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); add(text) } }} />
          <Button type="button" variant="secondary" onClick={() => add(text)} disabled={!text.trim()}>Add</Button>
        </div>
      ) : <p className="text-xs text-slate-500">You can add up to 8 fields.</p>}
      {ideas.length > 0 && value.length < 8 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-slate-500">Quick add:</span>
          {ideas.map((x) => <button type="button" key={x} onClick={() => add(x)} className="rounded-full border border-slate-200 px-2 py-0.5 text-slate-600 hover:border-brand-300 hover:bg-brand-50">+ {x}</button>)}
        </div>
      )}
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  )
}

export const BATCH_FIELDS = [['batch', 'Batch no.'], ['lot', 'Lot no.'], ['mfg', 'Manufacturing date'], ['expiry', 'Expiry date']] as const

/** "Add new item" popup used on invoice lines. Saves to Items & Stock and fills the line. */
export function QuickItem({ open, name, priceLabel, onClose, onCreated, onUseText }: { open: boolean; name: string; priceLabel: 'sale' | 'purchase'; onClose: () => void; onCreated: (i: Item) => void; onUseText: (t: string) => void }) {
  const qc = useQueryClient()
  const { data: units = [] } = useUnits()
  const [f, setF] = useState({ name: '', type: 'goods', hsn_sac: '', unit_id: '', gst_rate: '18', price: '', item_group_id: '' })
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setF({ name, type: 'goods', hsn_sac: '', unit_id: '', gst_rate: '18', price: '', item_group_id: '' }); setError(null) } }, [open])
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }))

  const save = async () => {
    setBusy(true); setError(null)
    try {
      const it = await post<Item>('/items', { name: f.name, type: f.type, hsn_sac: f.hsn_sac || null, unit_id: f.unit_id || null, item_group_id: Number(f.item_group_id) || null, gst_rate: f.gst_rate,
        sale_price: priceLabel === 'sale' ? f.price || 0 : 0, purchase_price: priceLabel === 'purchase' ? f.price || 0 : 0 })
      await qc.invalidateQueries({ queryKey: ['items'] })
      onCreated(it)
    } catch (e) { setError(e as ApiError) } finally { setBusy(false) }
  }

  return (
    <Modal open={open} onClose={onClose} title="Add new item">
      <ErrorBox error={error} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Item name" error={error?.field('name')} className="col-span-2"><Input value={f.name} onChange={set('name')} autoFocus /></Field>
        <Field label="Type"><Select value={f.type} onChange={set('type')}><option value="goods">Product</option><option value="service">Service</option></Select></Field>
        <Field label={f.type === 'goods' ? 'HSN code' : 'SAC code'}><HsnInput value={f.hsn_sac} onChange={(v) => setF((p) => ({ ...p, hsn_sac: v }))} onPick={(h) => setF((p) => fromHsn(p, h))} /></Field>
        <Field label="GST rate"><Select value={f.gst_rate} onChange={set('gst_rate')}>{rateOptions(f.gst_rate)}</Select></Field>
        <Field label="Unit"><Select value={f.unit_id} onChange={set('unit_id')}><option value="">—</option>{units.map((u) => <option key={u.id} value={u.id}>{u.label ?? u.name}</option>)}</Select></Field>
        <Field label={priceLabel === 'sale' ? 'Sale price ₹' : 'Purchase price ₹'} className="col-span-2"><Input value={f.price} onChange={set('price')} inputMode="decimal" /></Field>
        <div className="col-span-2"><ItemGroupSelect value={f.item_group_id} onChange={(v) => setF((p) => ({ ...p, item_group_id: v }))} /></div>
      </div>
      <p className="mt-3 text-xs text-slate-500">It is saved in Items & Stock too, so next time just search it.</p>
      <Button className="mt-4 w-full" loading={busy} onClick={save}>Save and use</Button>
      <button type="button" onClick={() => onUseText(f.name)} className="mt-2 w-full py-2 text-sm font-medium text-slate-500 hover:text-slate-800">Just write it on this bill (don't save as item)</button>
    </Modal>
  )
}

const RATES = [0, 0.1, 0.25, 1.5, 3, 5, 12, 18, 28, 40]
export function rateOptions(current: string) {
  const list = RATES.includes(Number(current)) ? RATES : [...RATES, Number(current)].sort((a, b) => a - b)
  return list.map((r) => <option key={r} value={r}>{r}%</option>)
}

/** Fill code, type, GST rate (when the list knows it) and the name (when empty) from a picked HSN/SAC. */
function fromHsn<T extends { hsn_sac: string; type: string; gst_rate: string; name: string }>(p: T, h: HsnHit): T {
  return { ...p, hsn_sac: h.code, type: h.type, gst_rate: h.gst_rate != null ? String(h.gst_rate) : p.gst_rate, name: p.name.trim() ? p.name : h.description.split(/ [—-] /).pop()!.slice(0, 80) }
}

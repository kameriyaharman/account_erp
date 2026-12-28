import { useQuery } from '@tanstack/react-query'
import { api } from './api'

export type Ledger = { id: number; name: string; type: string; gstin: string | null; state_code: string | null; country?: string | null; currency?: string | null; gst_type?: string | null; rcm?: boolean; rcm_rate?: string | number | null; rcm_igst?: boolean; rcm_sales?: boolean; state_name?: string | null; phone: string | null; email: string | null; address: string | null; city: string | null; credit_days: number | null; opening_balance: string; group?: { id: number; name: string; parent_id?: number | null }; side?: 'customer' | 'supplier' | null; system_code: string | null; is_active: boolean; group_id: number; bank_account_no?: string | null; bank_ifsc?: string | null; bank_name?: string | null; bank_branch?: string | null; pincode?: string | null; ship_to?: { name?: string | null; address?: string | null; city?: string | null; state_code?: string | null; pincode?: string | null; gstin?: string | null } | null }
export type Item = { id: number; name: string; type: 'goods' | 'service'; hsn_sac: string | null; gst_rate: string; sale_price: string; purchase_price: string; unit?: { id: number; name: string } | null; unit_id: number | null; sku: string | null; tax_category: string; price_includes_tax: boolean; alt_unit?: string | null; alt_factor?: string | null; opening_qty: string; opening_value: string; reorder_level: string | null; barcode: string | null; batch_fields?: string[] | null; custom_fields?: string[] | null; track_stock?: boolean; item_group_id?: number | null; item_kind?: 'raw' | 'finished' | null; makes_item_id?: number | null; makes_qty?: string | null }
export type State = { code: string; name: string }

export const useStates = () => useQuery({ queryKey: ['states'], queryFn: () => api<State[]>('/states'), staleTime: Infinity })

export const useLedgers = (type?: string, search?: string) =>
  useQuery({ queryKey: ['ledgers', type, search], queryFn: () => api<{ data: Ledger[] }>('/ledgers', { query: { type, search, per_page: 5000 } }).then((r) => r.data) })

export const useItems = (search?: string) =>
  useQuery({ queryKey: ['items', search], queryFn: () => api<{ data: Item[] }>('/items', { query: { search, per_page: 5000 } }).then((r) => r.data) })

export type ItemGroup = { id: number; name: string; parent_id: number | null }
export const useItemGroups = () => useQuery({ queryKey: ['item-groups'], queryFn: () => api<ItemGroup[]>('/item-groups'), staleTime: 60_000 })

/** Groups in tree order, each with its depth. */
export function itemGroupTree(groups: ItemGroup[]): [ItemGroup, number][] {
  const out: [ItemGroup, number][] = []
  const walk = (pid: number | null, depth: number) => groups.filter((g) => (g.parent_id ?? null) === pid).sort((a, b) => a.name.localeCompare(b.name)).forEach((g) => { out.push([g, depth]); if (depth < 10) walk(g.id, depth + 1) })
  walk(null, 0)
  return out
}

/** The group and every group under it. */
export function withSubGroups(groups: ItemGroup[], id: number): Set<number> {
  const ids = [id]
  for (let i = 0; i < ids.length; i++) groups.forEach((g) => { if (g.parent_id === ids[i] && !ids.includes(g.id)) ids.push(g.id) })
  return new Set(ids)
}

export const useUnits = () => useQuery({ queryKey: ['units'], queryFn: () => api<{ id: number; name: string; label?: string }[]>('/units') })

export type Group = { id: number; name: string; parent_id: number | null; system_code: string | null; nature?: string }
export const useGroups = (enabled = true) => useQuery({ queryKey: ['groups'], queryFn: () => api<Group[]>('/groups'), staleTime: 60_000, enabled })

/** Groups under Sundry Debtors (customers) or Sundry Creditors (suppliers), nested ones indented: [group, depth]. */
export function partyGroups(groups: Group[], side: 'customer' | 'supplier'): { root: Group | undefined; subs: [Group, number][] } {
  const root = groups.find((g) => g.system_code === (side === 'supplier' ? 'sundry_creditors' : 'sundry_debtors'))
  const subs: [Group, number][] = []
  const walk = (pid: number, depth: number) => groups.filter((g) => g.parent_id === pid).sort((a, b) => a.name.localeCompare(b.name)).forEach((g) => { subs.push([g, depth]); if (depth < 10) walk(g.id, depth + 1) })
  if (root) walk(root.id, 0)
  return { root, subs }
}

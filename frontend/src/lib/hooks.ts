import { useQuery } from '@tanstack/react-query'
import { api } from './api'

export type Ledger = { id: number; name: string; type: string; gstin: string | null; state_code: string | null; country?: string | null; currency?: string | null; gst_type?: string | null; rcm?: boolean; rcm_rate?: string | number | null; rcm_igst?: boolean; state_name?: string | null; phone: string | null; email: string | null; address: string | null; city: string | null; credit_days: number | null; opening_balance: string; group?: { id: number; name: string }; system_code: string | null; is_active: boolean; group_id: number; bank_account_no?: string | null; bank_ifsc?: string | null; bank_name?: string | null; bank_branch?: string | null; pincode?: string | null; ship_to?: { name?: string | null; address?: string | null; city?: string | null; state_code?: string | null; pincode?: string | null; gstin?: string | null } | null }
export type Item = { id: number; name: string; type: 'goods' | 'service'; hsn_sac: string | null; gst_rate: string; sale_price: string; purchase_price: string; unit?: { id: number; name: string } | null; unit_id: number | null; sku: string | null; tax_category: string; price_includes_tax: boolean; alt_unit?: string | null; alt_factor?: string | null; opening_qty: string; opening_value: string; reorder_level: string | null; barcode: string | null; batch_fields?: string[] | null; custom_fields?: string[] | null; track_stock?: boolean; item_kind?: 'raw' | 'finished' | null; makes_item_id?: number | null; makes_qty?: string | null }
export type State = { code: string; name: string }

export const useStates = () => useQuery({ queryKey: ['states'], queryFn: () => api<State[]>('/states'), staleTime: Infinity })

export const useLedgers = (type?: string, search?: string) =>
  useQuery({ queryKey: ['ledgers', type, search], queryFn: () => api<{ data: Ledger[] }>('/ledgers', { query: { type, search, per_page: 5000 } }).then((r) => r.data) })

export const useItems = (search?: string) =>
  useQuery({ queryKey: ['items', search], queryFn: () => api<{ data: Item[] }>('/items', { query: { search, per_page: 5000 } }).then((r) => r.data) })

export const useUnits = () => useQuery({ queryKey: ['units'], queryFn: () => api<{ id: number; name: string; label?: string }[]>('/units') })

// Small fetch wrapper: adds the login token and the selected company to every call.

const BASE = import.meta.env.VITE_API_URL ?? '/api/v1'

export class ApiError extends Error {
  status: number
  errors: Record<string, string[]>
  constructor(status: number, message: string, errors: Record<string, string[]> = {}) {
    super(message)
    this.status = status
    this.errors = errors
  }
  /** First message for a field, for showing under an input. */
  field(name: string): string | undefined {
    return this.errors[name]?.[0]
  }
}

export const session = {
  get token() { return localStorage.getItem('ct_token') },
  set token(v: string | null) { v ? localStorage.setItem('ct_token', v) : localStorage.removeItem('ct_token') },
  get companyId() { return localStorage.getItem('ct_company') },
  set companyId(v: string | null) { v ? localStorage.setItem('ct_company', v) : localStorage.removeItem('ct_company') },
  /** Set while the master admin is viewing someone's books: the admin's own login, to go back to. */
  get adminToken() { return localStorage.getItem('ct_admin_token') },
  set adminToken(v: string | null) { v ? localStorage.setItem('ct_admin_token', v) : localStorage.removeItem('ct_admin_token') },
}

export async function api<T = any>(path: string, options: { method?: string; body?: unknown; query?: Record<string, unknown> } = {}): Promise<T> {
  const url = new URL(BASE + path, window.location.origin)
  Object.entries(options.query ?? {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
  })
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (session.token) headers.Authorization = `Bearer ${session.token}`
  if (session.companyId) headers['X-Company-Id'] = session.companyId

  const res = await fetch(url, { method: options.method ?? 'GET', headers, body: options.body !== undefined ? JSON.stringify(options.body) : undefined })
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    if (res.status === 401 && session.adminToken) {
      // the 2-hour "view as" login ended: back to the master admin's own login
      session.token = session.adminToken; session.adminToken = null; session.companyId = null
      location.href = '/admin'
    } else if (res.status === 401) {
      session.token = null
      if (!location.pathname.startsWith('/login')) location.href = '/login'
    }
    if (res.status === 423 && data.company_locked) window.dispatchEvent(new CustomEvent('company-locked', { detail: data.company_id }))
    throw new ApiError(res.status, data.message ?? 'Something went wrong. Please try again.', data.errors)
  }
  return data as T
}

export const post = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'POST', body })
export const put = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body })
export const del = (path: string) => api(path, { method: 'DELETE' })

/** A plain-English message when the server (or the host in front of it) sent no JSON. */
export function serverTrouble(status: number) {
  if (status === 413) return 'The file is too big for the server to take in one go.'
  if (status === 502 || status === 503 || status === 504 || status === 524) return 'The server took too long to answer. Please try again.'
  if (status === 406 || status === 403) return 'The server refused this file (error ' + status + ').'
  return `Upload failed (server error ${status}). Please try again.`
}

/** Multipart upload (files). */
export async function upload<T = any>(path: string, form: FormData): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (session.token) headers.Authorization = `Bearer ${session.token}`
  if (session.companyId) headers['X-Company-Id'] = session.companyId
  const res = await fetch(BASE + path, { method: 'POST', headers, body: form })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data.message ?? serverTrouble(res.status), data.errors)
  return data as T
}

/** Downloads a file response (e.g. Tally XML) and saves it. */
export async function download(path: string, query: Record<string, string>, fallbackName: string) {
  const url = new URL(BASE + path, window.location.origin)
  Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, v))
  const headers: Record<string, string> = {}
  if (session.token) headers.Authorization = `Bearer ${session.token}`
  if (session.companyId) headers['X-Company-Id'] = session.companyId
  const res = await fetch(url, { headers })
  if (!res.ok) throw new ApiError(res.status, 'Download failed.')
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName
  const a = document.createElement('a')
  a.href = URL.createObjectURL(await res.blob())
  a.download = name
  a.click()
}

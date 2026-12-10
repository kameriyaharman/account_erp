import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, post, session } from './api'

export type Company = { id: number; name: string; gstin: string | null; state_code: string; state_name?: string; address?: string; city?: string; pincode?: string; phone?: string; email?: string; pan?: string; books_begin: string; gst_type: string; settings?: Record<string, any> | null }
export type User = { id: number; name: string; email: string; is_super_admin?: boolean }

type AuthState = {
  user: User | null
  companies: Company[]
  company: Company | null
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  signup: (data: Record<string, unknown>) => Promise<void>
  logout: () => Promise<void>
  switchCompany: (id: number) => void
  /** Master admin: open a user's books (returns via backToAdmin). */
  viewAs: (userId: number) => Promise<void>
  backToAdmin: () => Promise<void>
  viewing: boolean
  refresh: () => Promise<void>
}

const Ctx = createContext<AuthState>(null!)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [companies, setCompanies] = useState<Company[]>([])
  const [loading, setLoading] = useState(!!session.token)

  const accept = (data: { token?: string; user: User; companies: Company[]; company_id?: number }) => {
    if (data.token) session.token = data.token
    setUser(data.user)
    setCompanies(data.companies)
    const wanted = data.company_id ?? Number(session.companyId)
    const pick = data.companies.find((c) => c.id === wanted) ?? data.companies[0]
    session.companyId = pick ? String(pick.id) : null
  }

  const refresh = async () => {
    if (!session.token) return setLoading(false)
    try {
      accept(await api('/auth/me'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { refresh() }, [])

  const company = companies.find((c) => String(c.id) === session.companyId) ?? null

  return (
    <Ctx.Provider
      value={{
        user, companies, company, loading, refresh,
        login: async (email, password) => accept(await post('/auth/login', { email, password })),
        signup: async (data) => accept(await post('/auth/register', data)),
        logout: async () => {
          await post('/auth/logout', {}).catch(() => {})
          if (session.adminToken) {
            const admin = session.adminToken
            session.adminToken = null
            session.token = admin
            await post('/auth/logout', {}).catch(() => {})
          }
          session.token = null
          session.companyId = null
          setUser(null)
        },
        viewing: !!session.adminToken,
        viewAs: async (userId) => {
          const r = await post<{ token: string }>(`/admin/users/${userId}/impersonate`, {})
          session.adminToken = session.token
          session.token = r.token
          session.companyId = null
          location.href = '/'
        },
        backToAdmin: async () => {
          await post('/auth/logout', {}).catch(() => {})
          session.token = session.adminToken
          session.adminToken = null
          session.companyId = null
          location.href = '/admin'
        },
        switchCompany: (id) => {
          session.companyId = String(id)
          location.href = '/'
        },
      }}
    >
      {children}
    </Ctx.Provider>
  )
}

export const useAuth = () => useContext(Ctx)

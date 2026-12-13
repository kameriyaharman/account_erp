import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, post, session } from './api'

export type Company = { id: number; name: string; gstin: string | null; state_code: string; state_name?: string; address?: string; city?: string; pincode?: string; phone?: string; email?: string; pan?: string; books_begin: string; gst_type: string; settings?: Record<string, any> | null }
export type User = { id: number; name: string; email: string; phone?: string | null; is_super_admin?: boolean }
export type Partner = { id: number; code: string; name: string; firm_name: string | null; mobile: string; email: string; address: string | null; city: string | null; state_code: string | null; pincode: string | null; status: 'pending' | 'active' | 'inactive' | 'suspended'; kyc_status: 'not_started' | 'submitted' | 'approved' | 'rejected'; kyc_note: string | null; bank_status: 'not_started' | 'submitted' | 'verified' | 'rejected'; aadhaar_last4: string | null; pan_masked: string | null; bank_holder: string | null; bank_account_masked: string | null; bank_ifsc: string | null; bank_name: string | null; bank_branch: string | null; has_photo: boolean; has_pan_doc: boolean; has_aadhaar_doc: boolean; has_bank_doc: boolean; two_factor: boolean; email_verified_at: string | null; created_at: string; commission_type: string | null; commission_value: number | null; renewal_type: string | null; renewal_value: number | null }

type AuthState = {
  user: User | null
  partner: Partner | null
  companies: Company[]
  company: Company | null
  loading: boolean
  /** Returns true when a 2-step email code is needed (call again with otp). */
  login: (email: string, password: string, otp?: string) => Promise<boolean>
  partnerSignup: (data: Record<string, unknown>) => Promise<void>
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
  const [partner, setPartner] = useState<Partner | null>(null)
  const [companies, setCompanies] = useState<Company[]>([])
  const [loading, setLoading] = useState(!!session.token)

  const accept = (data: { token?: string; user: User; companies: Company[]; company_id?: number; partner?: Partner | null }) => {
    if (data.token) session.token = data.token
    setPartner(data.partner ?? null)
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
        user, partner, companies, company, loading, refresh,
        login: async (email, password, otp) => {
          const r = await post('/auth/login', { email, password, otp })
          if (r?.otp_required) return true
          accept(r)
          return false
        },
        partnerSignup: async (data) => accept(await post('/partner/register', data)),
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
          setPartner(null)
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
        switchCompany: async (id) => {
          // a company with a password asks for it every time it is opened
          await post('/companies/relock', {}).catch(() => {})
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

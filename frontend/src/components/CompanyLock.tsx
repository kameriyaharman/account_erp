import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Lock } from 'lucide-react'
import { ApiError, post } from '../lib/api'
import { useAuth } from '../lib/auth'
import { Button, ErrorBox, Input } from './ui'

/** A company with its own password: asks for it before the books open (once per login, for 12 hours). */
export function CompanyLock() {
  const { companies, company, switchCompany } = useAuth()
  const qc = useQueryClient()
  const [lockedId, setLockedId] = useState<number | null>(null)
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  useEffect(() => {
    const on = (e: Event) => setLockedId(Number((e as CustomEvent).detail) || company?.id || null)
    window.addEventListener('company-locked', on)
    return () => window.removeEventListener('company-locked', on)
  }, [company?.id])
  if (!lockedId) return null
  const name = companies.find((c) => c.id === lockedId)?.name ?? company?.name
  const unlock = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try { await post(`/companies/${lockedId}/unlock`, { password: pw }); setLockedId(null); setPw(''); qc.invalidateQueries() } catch (er) { setError(er as ApiError) } finally { setBusy(false) }
  }
  const others = companies.filter((c) => c.id !== lockedId)
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
      <form onSubmit={unlock} className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl">
        <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-800"><Lock className="size-5" /></span>
        <h2 className="text-center text-lg font-bold text-slate-900">{name}</h2>
        <p className="mb-4 text-center text-sm text-slate-500">This company has a password. Enter it to open the books.</p>
        <Input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Company password" />
        {error && <div className="mt-2"><ErrorBox error={error} /></div>}
        <Button className="mt-4 w-full" size="lg" loading={busy} disabled={!pw}>Open company</Button>
        {others.length > 0 && (
          <div className="mt-4 border-t border-slate-100 pt-3 text-center text-sm">
            <p className="mb-1 text-xs text-slate-500">Or open another company</p>
            <div className="flex flex-wrap justify-center gap-1.5">{others.slice(0, 6).map((c) => <button key={c.id} type="button" onClick={() => switchCompany(c.id)} className="rounded-lg px-2.5 py-1 font-medium text-brand-700 ring-1 ring-slate-200 hover:bg-brand-50">{c.name}</button>)}</div>
          </div>
        )}
      </form>
    </div>
  )
}

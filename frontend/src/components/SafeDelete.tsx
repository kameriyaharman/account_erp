import { useEffect, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { ApiError, api, post } from '../lib/api'
import { Button, ErrorBox, Field, Input, Modal } from './ui'

/**
 * Big deletes (a party with its entries, all entries, the whole company): a 20 second countdown,
 * a code to type back, the company password when it has one. A copy is kept for 30 days.
 */
export function SafeDelete({ open, onClose, title, what, url, body, onDone, action = 'Delete', children }: {
  open: boolean; onClose: () => void; title: string; what: string
  url: string; body?: Record<string, unknown>; onDone: (message: string) => void; action?: string; children?: React.ReactNode
}) {
  const [code, setCode] = useState<{ code: string; wait: number; needs_password: boolean } | null>(null)
  const [left, setLeft] = useState(20)
  const [typed, setTyped] = useState('')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)

  const fresh = () => {
    setTyped(''); setError(null); setCode(null)
    api('/delete-code').then((c) => { setCode(c); setLeft(c.wait) }).catch((e) => setError(e))
  }
  useEffect(() => { if (open) { setPw(''); fresh() } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !code || left <= 0) return
    const t = setTimeout(() => setLeft((s) => s - 1), 1000)
    return () => clearTimeout(t)
  }, [open, code, left])

  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try { const r = await post(url, { ...body, code: typed, password: pw || null }); onDone(r.message) } catch (er) { setError(er as ApiError) } finally { setBusy(false) }
  }
  const ready = left <= 0 && typed.trim().length > 0 && (!code?.needs_password || pw.length > 0)

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <form onSubmit={go} className="space-y-4">
        <div className="flex gap-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          <ShieldAlert className="mt-0.5 size-5 shrink-0" />
          <p>{what} If this is a mistake, mail <b>support@cleartally.in</b> from your login email within 30 days and our team can bring it back.</p>
        </div>
        {children}
        {code ? (
          <div className="text-center">
            <p className="text-xs text-slate-500">Type this code below</p>
            <p className="mx-auto mt-1 w-fit select-none rounded-xl bg-slate-900 px-5 py-2 font-mono text-2xl font-bold tracking-[0.4em] text-white [text-decoration:line-through_rgba(255,255,255,.25)]">{code.code}</p>
          </div>
        ) : !error && <p className="text-center text-sm text-slate-500">Getting a code…</p>}
        <Field label="Code" error={error?.field('code')}><Input value={typed} onChange={(e) => setTyped(e.target.value.toUpperCase())} autoComplete="off" maxLength={10} placeholder="5 letters" /></Field>
        {code?.needs_password && <Field label="Company password" error={error?.field('password')}><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="off" /></Field>}
        {error && !error.field('code') && !error.field('password') && <ErrorBox error={error} />}
        {error?.field('code') && <button type="button" onClick={fresh} className="text-xs font-medium text-brand-700 hover:underline">Get a new code</button>}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>Keep it</Button>
          <Button type="submit" variant="danger" className="flex-1" loading={busy} disabled={!ready}>{left > 0 ? `Wait ${left} sec` : action}</Button>
        </div>
      </form>
    </Modal>
  )
}

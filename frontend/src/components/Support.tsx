import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LifeBuoy, Mail } from 'lucide-react'
import { ApiError, api, post } from '../lib/api'
import { date } from '../lib/format'
import { Button, ErrorBox, Field, Input, Modal } from './ui'

type Ticket = { id: number; subject: string; message: string; status: string; reply: string | null; replied_at: string | null; created_at: string }

/** "Help & support" on the dashboard: the client writes the issue, our team gets it (admin panel + support mail). */
export function SupportButton({ className = '' }: { className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-sm font-semibold text-brand-800 ring-1 ring-slate-200 transition hover:bg-brand-50 ${className}`}>
        <LifeBuoy className="size-4" /> Help &amp; support
      </button>
      {/* on body: the dashboard's entry animation would otherwise trap the dimmed backdrop inside it */}
      {createPortal(<SupportModal open={open} onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

function SupportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const mine = useQuery({ queryKey: ['support'], queryFn: () => api<{ email: string; tickets: Ticket[] }>('/support'), enabled: open })
  const [f, setF] = useState({ subject: '', message: '', contact: '' })
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const email = mine.data?.email ?? 'support@cleartally.in'

  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try { await post('/support', f); setSent(true); setF({ subject: '', message: '', contact: '' }); qc.invalidateQueries({ queryKey: ['support'] }) } catch (er) { setError(er as ApiError) } finally { setBusy(false) }
  }

  return (
    <Modal open={open} onClose={() => { setSent(false); onClose() }} title="Help & support">
      <div className="space-y-4">
        <p className="flex items-start gap-2 text-sm text-slate-600"><Mail className="mt-0.5 size-4 shrink-0 text-brand-700" /><span>Write your issue or idea. It reaches our team at <a href={`mailto:${email}`} className="font-semibold text-brand-700 hover:underline">{email}</a></span></p>
        {sent && <p className="rounded-xl bg-emerald-50 p-3 text-sm font-medium text-emerald-800">Sent. We will reply here and on your email.</p>}
        <form onSubmit={send} className="space-y-3">
          <Field label="Subject" error={error?.field('subject')}><Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} maxLength={150} placeholder="e.g. GSTR-1 total looks wrong" required /></Field>
          <Field label="Your issue or feedback" error={error?.field('message')}>
            <textarea rows={4} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} maxLength={5000} required
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgb(15_23_42/.04)] outline-none transition focus:border-brand-500 focus:ring-4 focus:ring-brand-100" />
          </Field>
          <Field label="Mobile number to call you (optional)"><Input value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} maxLength={120} inputMode="tel" /></Field>
          {error && !error.field('subject') && !error.field('message') && <ErrorBox error={error} />}
          <Button className="w-full" loading={busy} disabled={!f.subject.trim() || !f.message.trim()}>Send to support</Button>
        </form>
        {!!mine.data?.tickets.length && (
          <div className="border-t border-slate-100 pt-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Your requests</p>
            <ul className="max-h-56 space-y-2 overflow-y-auto">
              {mine.data.tickets.map((t) => (
                <li key={t.id} className="rounded-xl bg-slate-50 p-3 text-sm">
                  <div className="flex items-center justify-between gap-2"><b className="truncate text-slate-900">{t.subject}</b><span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${t.status === 'open' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>{t.status === 'open' ? 'Waiting' : t.status === 'answered' ? 'Answered' : 'Closed'}</span></div>
                  <p className="text-xs text-slate-500">{date(t.created_at.slice(0, 10))}</p>
                  {t.reply && <p className="mt-1.5 whitespace-pre-line rounded-lg bg-white p-2 text-slate-700 ring-1 ring-slate-200"><b>Reply:</b> {t.reply}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  )
}

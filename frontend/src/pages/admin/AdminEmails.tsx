import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Eye, Mail, MailWarning, Pencil, Send } from 'lucide-react'
import { ApiError, api, post, put } from '../../lib/api'
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Spinner, Stat, cx } from '../../components/ui'
import { when } from '../partner/common'

type Template = {
  key: string; group: string; to: 'customer' | 'partner' | 'admin'; label: string; enabled: boolean; subject: string; body: string
  changed: boolean; default_subject: string; default_body: string; button: string | null; fields: string[]
}
type EmailSettings = {
  provider: 'resend' | 'brevo' | 'smtp' | null; configured: boolean; has_key: boolean; key_hint: string | null; env_key: boolean
  from_email: string | null; from_name: string; admin_email: string; templates: Template[]
  stats: { sent_today: number; failed_7d: number }
  log: { id: number; event: string; to: string; subject: string; status: 'sent' | 'failed'; provider: string | null; error: string | null; created_at: string }[]
}

const WHO: Record<Template['to'], { label: string; tone: 'blue' | 'indigo' | 'amber' }> = {
  customer: { label: 'To customer', tone: 'blue' }, partner: { label: 'To partner', tone: 'indigo' }, admin: { label: 'To admin', tone: 'amber' },
}
const PROVIDER: Record<string, string> = { resend: 'Resend', brevo: 'Brevo', smtp: 'Server mail (SMTP)' }
const area = 'w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100'

/** Master admin: Resend key, sender, which automatic emails go out and their words, and the email log. */
export function AdminEmails() {
  const qc = useQueryClient()
  const { data, error } = useQuery({ queryKey: ['adm-email'], queryFn: () => api<EmailSettings>('/admin/email') })
  const [f, setF] = useState<{ api_key: string; from_email?: string; from_name?: string; admin_email?: string }>({ api_key: '' })
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState<ApiError | null>(null)
  const [msg, setMsg] = useState('')
  const [testTo, setTestTo] = useState('')
  const [edit, setEdit] = useState<Template | null>(null)
  if (error) return <ErrorBox error={error} />
  if (!data) return <Spinner />

  const run = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key); setErr(null); setMsg('')
    try { await fn(); if (done) setMsg(done); return true } catch (e) { setErr(e as ApiError); return false } finally { setBusy('') }
  }
  const store = (d: EmailSettings) => qc.setQueryData(['adm-email'], d)
  const v = { from_email: f.from_email ?? data.from_email ?? '', from_name: f.from_name ?? data.from_name ?? '', admin_email: f.admin_email ?? data.admin_email ?? '' }
  const save = (e: FormEvent) => {
    e.preventDefault()
    run('save', async () => { store(await put<EmailSettings>('/admin/email', { api_key: f.api_key || null, ...v })); setF({ api_key: '' }) }, 'Saved.')
  }
  const toggle = (t: Template) => run('t' + t.key, async () => store(await put<EmailSettings>(`/admin/email/templates/${t.key}`, { enabled: !t.enabled })))
  const groups = [...new Set(data.templates.map((t) => t.group))]

  return (
    <div>
      <PageHeader title="Emails" subtitle="Automatic emails to customers, partners and you: welcome on sign-up, KYC steps and payments. Sent with Resend." />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Email service" value={data.provider ? PROVIDER[data.provider] : 'Off'} icon={<Mail />} tone={data.configured ? 'text-emerald-700' : 'text-amber-700'} sub={data.configured ? 'Emails are going out' : 'Add the Resend key to start'} />
        <Stat label="Sent today" value={String(data.stats.sent_today)} icon={<CheckCircle2 />} />
        <Stat label="Failed (7 days)" value={String(data.stats.failed_7d)} icon={<MailWarning />} tone={data.stats.failed_7d ? 'text-red-600' : ''} />
        <Stat label="Emails switched on" value={`${data.templates.filter((t) => t.enabled).length} of ${data.templates.length}`} icon={<Send />} />
      </div>
      <ErrorBox error={err && !Object.keys(err.errors ?? {}).length ? err : null} />

      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr] [&>*]:min-w-0">
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold">Resend settings</h2>
            {data.provider === 'resend' ? <Badge tone="green">Resend is on</Badge> : data.provider ? <Badge tone="amber">Using {PROVIDER[data.provider]}</Badge> : <Badge>Off</Badge>}
          </div>
          <form onSubmit={save} className="space-y-4">
            <Field label="Resend API key" hint={data.has_key ? `Saved (${data.key_hint}). Leave empty to keep it.` : data.env_key ? 'Taken from the server .env file. Paste a key here to change it.' : 'Starts with re_. Make it in Resend under API Keys (Sending access is enough).'} error={err?.field('api_key')}>
              <Input type="password" autoComplete="new-password" value={f.api_key} onChange={(e) => setF({ ...f, api_key: e.target.value.trim() })} placeholder={data.has_key ? '••••••••••••' : 're_xxxxxxxxxxxx'} className="font-mono" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="From email" hint="Must be on a domain you verified in Resend, e.g. hello@cleartally.in" error={err?.field('from_email')}><Input type="email" value={v.from_email} onChange={(e) => setF({ ...f, from_email: e.target.value.trim() })} placeholder="hello@cleartally.in" /></Field>
              <Field label="From name" error={err?.field('from_name')}><Input value={v.from_name} onChange={(e) => setF({ ...f, from_name: e.target.value })} placeholder="ClearTally" /></Field>
            </div>
            <Field label="Admin alerts go to" hint="New sign-up, new partner, KYC to check and payment received." error={err?.field('admin_email')}><Input type="email" value={v.admin_email} onChange={(e) => setF({ ...f, admin_email: e.target.value.trim() })} placeholder="support@cleartally.in" /></Field>
            <div className="flex flex-wrap items-center gap-3">
              <Button loading={busy === 'save'}>Save</Button>
              {data.has_key && <Button type="button" variant="secondary" loading={busy === 'remove'} onClick={() => window.confirm('Remove the Resend key? Emails stop until a new key is saved.') && run('remove', async () => store(await put<EmailSettings>('/admin/email', { remove_key: true })), 'Key removed.')}>Remove key</Button>}
              {msg && <span className="text-sm text-emerald-700">{msg}</span>}
            </div>
            <p className="text-xs text-slate-500">The key is stored encrypted and never shown again.</p>
          </form>
          <div className="mt-5 border-t border-slate-100 pt-4">
            <h3 className="mb-2 text-sm font-semibold">Send a test email</h3>
            <div className="flex flex-wrap gap-2">
              <Input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value.trim())} placeholder="your@email.com" className="min-w-0 flex-1" />
              <Button variant="secondary" disabled={!testTo || !data.configured} loading={busy === 'test'} onClick={() => run('test', () => post('/admin/email/test', { to: testTo }), `Test email sent to ${testTo}. Check the inbox (and spam).`)}><Send className="size-4" /> Send test</Button>
            </div>
            {err?.field('to') && <p className="mt-1 text-xs text-red-600">{err.field('to')}</p>}
          </div>
        </Card>
        <Card className="p-5 text-sm">
          <h2 className="mb-3 font-bold">How to switch it on</h2>
          <ol className="list-decimal space-y-2 pl-5 text-slate-700">
            <li>Make a free account on <b>resend.com</b> (3,000 emails a month free).</li>
            <li>Go to <b>Domains</b>, add <b>cleartally.in</b> and put the DNS records Resend shows in your domain panel (BigRock). Wait till it says <b>Verified</b>.</li>
            <li>Go to <b>API Keys</b>, make a key with <b>Sending access</b> and paste it here.</li>
            <li>Type the From email (for example hello@cleartally.in), save, and send a test email.</li>
          </ol>
          <p className="mt-3 rounded-xl bg-slate-50 p-3 text-[12.5px] text-slate-600">Login codes, password reset links and the GSTR-1 mail to the CA also go through Resend once it is on. Below you can switch any automatic email off or change its words.</p>
        </Card>
      </div>

      {groups.map((g) => (
        <div key={g}>
          <h2 className="mb-2 mt-6 font-bold">{g} emails</h2>
          <Card className="divide-y divide-slate-100">
            {data.templates.filter((t) => t.group === g).map((t) => (
              <div key={t.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <button type="button" role="switch" aria-checked={t.enabled} aria-label={`${t.label}: ${t.enabled ? 'on' : 'off'}`} disabled={busy === 't' + t.key} onClick={() => toggle(t)}
                  className={cx('relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50', t.enabled ? 'bg-emerald-500' : 'bg-slate-300')}>
                  <span className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow transition-all', t.enabled ? 'left-[22px]' : 'left-0.5')} />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><span className={cx('font-semibold', !t.enabled && 'text-slate-400')}>{t.label}</span><Badge tone={WHO[t.to].tone}>{WHO[t.to].label}</Badge>{t.changed && <Badge tone="brand">Words changed</Badge>}</div>
                  <p className="truncate text-[12.5px] text-slate-500">Subject: {t.subject}</p>
                </div>
                <Button variant="secondary" onClick={() => setEdit(t)}><Pencil className="size-3.5" /> Edit</Button>
              </div>
            ))}
          </Card>
        </div>
      ))}

      <h2 className="mb-2 mt-6 font-bold">Latest emails</h2>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-[13px]">
          <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700"><tr><th className="px-4 py-2 text-left">When</th><th className="text-left">To</th><th className="text-left">Subject</th><th className="px-4 text-left">Status</th></tr></thead>
          <tbody>{data.log.length === 0 ? <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500">No email sent yet.</td></tr> : data.log.map((l) => (
            <tr key={l.id} className="border-t border-slate-100 align-top">
              <td className="whitespace-nowrap px-4 py-2">{when(l.created_at)}</td><td className="break-all">{l.to}</td>
              <td>{l.subject}<span className="block text-[11px] text-slate-500">{data.templates.find((t) => t.key === l.event)?.label ?? (l.event === 'test' ? 'Test email' : l.event)}</span></td>
              <td className="px-4 py-2">{l.status === 'sent' ? <Badge tone="green">Sent</Badge> : <><Badge tone="red">Failed</Badge><span className="mt-1 block max-w-xs text-[11px] text-red-600">{l.error}</span></>}</td>
            </tr>
          ))}</tbody>
        </table>
      </Card>

      {edit && <EditTemplate t={edit} onClose={() => setEdit(null)} onSaved={(d) => { store(d); setEdit(null) }} />}
    </div>
  )
}

function EditTemplate({ t, onClose, onSaved }: { t: Template; onClose: () => void; onSaved: (d: EmailSettings) => void }) {
  const [subject, setSubject] = useState(t.subject)
  const [body, setBody] = useState(t.body)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState<ApiError | null>(null)
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null)
  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setErr(null)
    try { await fn() } catch (e) { setErr(e as ApiError) } finally { setBusy('') }
  }
  return (
    <Modal open onClose={onClose} title={t.label} wide>
      <ErrorBox error={err} />
      <div className="space-y-4">
        <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} /></Field>
        <Field label="Message" hint="Leave an empty line to start a new paragraph. The mail starts with “Hello (name),” by itself.">
          <textarea className={cx(area, 'min-h-48')} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} />
        </Field>
        <div className="rounded-xl bg-slate-50 p-3 text-[12.5px] text-slate-600">
          <p className="mb-1.5 font-medium">Words you can use (they are filled in by themselves):</p>
          <div className="flex flex-wrap gap-1.5">{t.fields.map((x) => <button key={x} type="button" onClick={() => setBody((b) => `${b}{${x}}`)} className="rounded-md bg-white px-2 py-0.5 font-mono text-[12px] ring-1 ring-slate-200 hover:ring-brand-300">{`{${x}}`}</button>)}</div>
          {t.button && <p className="mt-2">This mail also has a “{t.button}” button.</p>}
        </div>
        {preview && <div className="rounded-xl ring-1 ring-slate-200">
          <p className="border-b border-slate-100 px-3 py-2 text-[12.5px]"><b>Subject:</b> {preview.subject}</p>
          <iframe title="Email preview" srcDoc={preview.html} sandbox="" className="h-96 w-full rounded-b-xl bg-white" />
        </div>}
        <div className="flex flex-wrap items-center gap-2">
          <Button loading={busy === 'save'} onClick={() => act('save', async () => onSaved(await put<EmailSettings>(`/admin/email/templates/${t.key}`, { subject, body })))}>Save</Button>
          <Button variant="secondary" loading={busy === 'preview'} onClick={() => act('preview', async () => setPreview(await post(`/admin/email/templates/${t.key}/preview`, { subject, body })))}><Eye className="size-4" /> Preview</Button>
          {(subject !== t.default_subject || body !== t.default_body) && <Button variant="ghost" onClick={() => { setSubject(t.default_subject); setBody(t.default_body); setPreview(null) }}>Use the built-in words</Button>}
        </div>
      </div>
    </Modal>
  )
}

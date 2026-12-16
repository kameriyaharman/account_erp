import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { plusGst, rupees, withGst } from './partner/common'
import { ArrowRight, X, BarChart3, Building2, Check, FileJson, FileText, Keyboard, Landmark, LogIn, MessageCircle, Package, Receipt, ShieldCheck, Smartphone, Truck, Upload } from 'lucide-react'
import { Wordmark } from '../components/Logo'
import { LegalFooter } from './Legal'
import { SUPPORT_EMAIL } from '../lib/brand'

const FEATURES = [
  { icon: FileText, title: 'GST invoices in seconds', text: 'Pick party and item, tax is worked out for you. Print on A4 with UPI QR, or share as a link.' },
  { icon: FileJson, title: 'GSTR-1 ready', text: 'All tables in the GST portal format. Download JSON or Excel, or send it to your CA.' },
  { icon: Truck, title: 'E-invoice and e-way bill', text: 'Make the portal JSON from your bill. Distance is filled in from the PIN codes.' },
  { icon: Landmark, title: 'Bank statement to entries', text: 'Upload the PDF, Excel or CSV. We read it, suggest accounts, and post in bulk.' },
  { icon: Package, title: 'Stock and items', text: 'Stock in and out with every bill, two units, stock journal and item-wise ledger.' },
  { icon: BarChart3, title: 'All reports', text: 'P&L, balance sheet, trial balance, day book, outstanding, GST summary and registers.' },
  { icon: Upload, title: 'Tally import and export', text: 'Bring your Tally masters and day book in one click. Send entries back to Tally anytime.' },
  { icon: Building2, title: 'Many companies, one login', text: 'Run every business you have from one login and switch in one tap.' },
  { icon: Smartphone, title: 'Phone, laptop or tablet', text: 'Works in the browser, installs like an app on your phone. Nothing to set up.' },
]

const STEPS = [
  { n: '1', title: 'Sign up free', text: 'Type your GSTIN and we fill the business name, state and PAN.' },
  { n: '2', title: 'Bring your data', text: 'Import from Tally, or add parties and items as you go.' },
  { n: '3', title: 'Bill and file', text: 'Make invoices, match the bank, and download GSTR-1 at month end.' },
]

const FAQ = [
  ['Is it hard to learn?', 'No. Screens use simple words, not accounting jargon. If you know Tally, the same keys work: F4 contra, F5 payment, F6 receipt, F7 journal, F8 sales, F9 purchase.'],
  ['Can I move my data from Tally?', 'Yes. Export the day book XML from Tally and upload it. Masters, entries and balances come in. You can also export back to Tally.'],
  ['Is my data safe?', 'Each business sees only its own books, and every change is logged.'],
  ['Does it work on mobile?', 'Yes. Open it in your phone browser and add it to the home screen. It works like an app.'],
]

function MockApp() {
  const bars = [38, 52, 44, 66, 58, 80]
  return (
    <div className="relative mx-auto w-full max-w-[540px]">
      <div className="absolute -inset-6 rounded-[40px] bg-sky-400/20 blur-3xl" />
      <div className="relative overflow-hidden rounded-2xl bg-white/95 shadow-2xl ring-1 ring-white/20">
        <div className="flex items-center gap-1.5 border-b border-slate-200 bg-slate-100 px-3 py-2">
          <i className="size-2.5 rounded-full bg-red-400" /><i className="size-2.5 rounded-full bg-amber-400" /><i className="size-2.5 rounded-full bg-emerald-400" />
          <span className="ml-3 flex-1 truncate rounded-md bg-white px-2 py-0.5 text-[10px] text-slate-500">ClearTally · Dashboard</span>
          <span className="rounded bg-emerald-100 px-1.5 text-[9px] font-bold text-emerald-700">LIVE</span>
        </div>
        <div className="grid grid-cols-[64px_1fr]">
          <div className="sidebar-radiant space-y-2 p-2.5">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className={`h-2 rounded-full ${i === 0 ? 'bg-white/70' : 'bg-white/20'}`} />)}</div>
          <div className="space-y-2.5 p-3 text-slate-900">
            <div className="hero-radiant rounded-xl p-3 text-white"><p className="text-[9px] text-white/70">Money in cash & bank</p><p className="text-lg font-extrabold">₹8,42,300</p></div>
            <div className="grid grid-cols-3 gap-2">
              {[['Sales this month', '₹4.8 L'], ['GST to pay', '₹38,240'], ['Customers owe', '₹2.1 L']].map(([a, b]) => (
                <div key={a} className="rounded-lg border border-slate-200 p-2"><p className="text-[8.5px] text-slate-500">{a}</p><p className="text-[13px] font-bold">{b}</p></div>
              ))}
            </div>
            <div className="flex items-end gap-2 rounded-lg border border-slate-200 p-2.5" style={{ height: 96 }}>
              {bars.map((h, i) => <div key={i} className="flex h-full flex-1 items-end gap-0.5"><div className="w-1/2 rounded-t bg-brand-700" style={{ height: `${h}%` }} /><div className="w-1/2 rounded-t bg-brand-300" style={{ height: `${h * 0.6}%` }} /></div>)}
            </div>
          </div>
        </div>
      </div>
      {[['GST invoice', 'left-0 -top-4', Receipt], ['GSTR-1 JSON', '-right-2 top-10', FileJson], ['Bank PDF', '-left-4 bottom-10', Landmark], ['Tally', 'right-4 -bottom-4', Upload]].map(([label, pos, Icon]: any) => (
        <span key={label} className={`absolute ${pos} hidden items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-white ring-1 ring-white/25 backdrop-blur-md sm:flex`}><Icon className="size-3.5" /> {label}</span>
      ))}
    </div>
  )
}

export function Landing() {
  return (
    <div className="min-h-dvh bg-white text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5 md:px-8">
          <Link to="/" className="flex items-center gap-2"><img src="/icon.svg" className="size-9" alt="" /><Wordmark className="text-xl" /></Link>
          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex">
            <a href="#features" className="hover:text-brand-800">Features</a><a href="#tally" className="hover:text-brand-800">For Tally users</a><a href="#how" className="hover:text-brand-800">How it works</a><a href="#pricing" className="hover:text-brand-800">Pricing</a><a href="#faq" className="hover:text-brand-800">FAQ</a><Link to="/partner/signup" className="hover:text-brand-800">Partners</Link>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Link to="/login" className="hidden h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 sm:flex"><LogIn className="size-4" /> Log in</Link>
            <Link to="/signup" className="flex h-10 items-center gap-1.5 rounded-xl bg-radiant px-4 text-sm font-semibold text-white shadow-[0_6px_16px_-4px_rgb(18_36_90/.4)] hover:brightness-110">Start free</Link>
          </div>
        </div>
      </header>

      <section className="hero-radiant relative overflow-hidden text-white">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 md:px-8 py-14 md:py-20 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[.2em] text-sky-200/80">GST accounting for Indian business</p>
            <h1 className="mt-4 text-[40px] font-extrabold leading-[1.05] tracking-tight md:text-[56px]">Billing, GST, books.<br /><span className="text-radiant-light">Made simple.</span></h1>
            <p className="mt-5 max-w-lg text-[16px] leading-relaxed text-white/75">Make GST bills, track stock and bank, and download GSTR-1, all in one place. Easy enough for anyone, familiar for Tally users.</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link to="/signup" className="flex h-12 items-center gap-2 rounded-xl bg-gradient-to-r from-sky-400 to-indigo-400 px-5 font-semibold text-white shadow-[0_10px_24px_-8px_rgb(56_189_248/.7)] hover:brightness-110">Start free trial <ArrowRight className="size-4" /></Link>
              <Link to="/login" className="flex h-12 items-center gap-2 rounded-xl bg-white/10 px-5 font-semibold text-white ring-1 ring-white/25 hover:bg-white/15"><LogIn className="size-4" /> Log in</Link>
            </div>
            <div className="mt-9 grid max-w-md grid-cols-3 gap-4">
              {[['14 days', 'free trial'], ['GSTR-1', 'JSON + Excel'], ['Tally', 'import / export']].map(([a, b]) => (
                <div key={a}><p className="text-2xl font-extrabold text-radiant-light">{a}</p><p className="text-[12px] text-white/60">{b}</p></div>
              ))}
            </div>
          </div>
          <MockApp />
        </div>
      </section>

      <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-5 md:px-8 py-16 md:py-20">
        <p className="text-center text-[11px] font-semibold uppercase tracking-[.2em] text-brand-700">Everything in one place</p>
        <h2 className="mt-2 text-center text-3xl font-extrabold tracking-tight md:text-4xl">All your daily accounting, done</h2>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card transition hover:-translate-y-0.5 hover:shadow-lift">
              <span className="icon-tile size-11"><f.icon className="size-5" /></span>
              <h3 className="mt-4 text-[16px] font-bold">{f.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="tally" className="scroll-mt-16 bg-slate-50 py-16 md:py-20">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 md:px-8 lg:grid-cols-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[.2em] text-brand-700">For Tally users</p>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight md:text-4xl">Feels like Tally. Works anywhere.</h2>
            <p className="mt-3 text-slate-600">Same Dr / Cr, same groups, same voucher keys. Your accountant feels at home, and you can open your books from your phone.</p>
            <ul className="mt-6 space-y-2.5">
              {['Tally layout for P&L and balance sheet', 'Group summary, ledger and day book like Tally', 'Import day book XML, export back anytime', 'Share ledgers and invoices on WhatsApp'].map((x) => (
                <li key={x} className="flex items-center gap-3 text-[15px]"><span className="flex size-6 items-center justify-center rounded-full bg-brand-100 text-brand-800"><Check className="size-3.5" strokeWidth={3} /></span>{x}</li>
              ))}
            </ul>
          </div>
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-lift">
            <p className="mb-4 flex items-center gap-2 font-semibold"><Keyboard className="size-5 text-brand-700" /> Keys you already know</p>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {[['F4', 'Contra'], ['F5', 'Payment'], ['F6', 'Receipt'], ['F7', 'Journal'], ['F8', 'Sales'], ['F9', 'Purchase'], ['Ctrl+A', 'Save'], ['Alt+C', 'Create'], ['Esc', 'Back']].map(([k, v]) => (
                <div key={k} className="flex items-center gap-2.5 rounded-xl border border-slate-200 px-3 py-2.5"><kbd className="rounded-md bg-brand-800 px-2 py-0.5 font-mono text-[12px] font-bold text-white">{k}</kbd><span className="text-sm text-slate-700">{v}</span></div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section id="how" className="mx-auto max-w-6xl scroll-mt-20 px-5 md:px-8 py-16 md:py-20">
        <h2 className="text-center text-3xl font-extrabold tracking-tight md:text-4xl">Start in 3 steps</h2>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {STEPS.map((s) => (
            <div key={s.n} className="rounded-2xl border border-slate-200 p-6">
              <span className="flex size-10 items-center justify-center rounded-xl bg-radiant text-lg font-extrabold text-white">{s.n}</span>
              <h3 className="mt-4 text-lg font-bold">{s.title}</h3><p className="mt-1 text-sm text-slate-600">{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      <Pricing />

      <section id="faq" className="scroll-mt-16 bg-slate-50 py-16 md:py-20">
        <div className="mx-auto max-w-3xl px-4">
          <h2 className="text-center text-3xl font-extrabold tracking-tight">Questions</h2>
          <div className="mt-8 space-y-3">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
                <summary className="flex cursor-pointer list-none items-center justify-between font-semibold">{q}<span className="ml-4 text-xl text-brand-700 transition group-open:rotate-45">+</span></summary>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="px-4 py-16">
        <div className="hero-radiant mx-auto max-w-6xl overflow-hidden rounded-3xl px-6 py-12 text-center text-white md:py-14">
          <ShieldCheck className="mx-auto size-9 text-sky-300" />
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight md:text-4xl">Your books, <span className="text-radiant-light">always ready.</span></h2>
          <p className="mx-auto mt-3 max-w-xl text-white/70">Try ClearTally free for 14 days. No card needed.</p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Link to="/signup" className="flex h-12 items-center gap-2 rounded-xl bg-gradient-to-r from-sky-400 to-indigo-400 px-6 font-semibold text-white hover:brightness-110">Start free trial <ArrowRight className="size-4" /></Link>
            <a href="#faq" className="flex h-12 items-center gap-2 rounded-xl bg-white/10 px-5 font-semibold ring-1 ring-white/25 hover:bg-white/15"><MessageCircle className="size-4" /> Questions</a>
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-200">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 md:px-8 pt-6 text-sm text-slate-500">
          <span className="flex items-center gap-2"><img src="/icon.svg" className="size-6" alt="" /> ClearTally · Powered by Chatturai Productions Pvt Ltd</span>
          <span className="flex flex-wrap gap-x-4 gap-y-1 whitespace-nowrap"><Link to="/login" className="hover:text-brand-800">Log in</Link><Link to="/signup" className="hover:text-brand-800">Sign up</Link><Link to="/partner/signup" className="hover:text-brand-800">Become a partner</Link><a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-brand-700 hover:text-brand-800">{SUPPORT_EMAIL}</a></span>
        </div>
      </footer>
      <LegalFooter />
    </div>
  )
}

type PublicPlan = { id: number; name: string; price: number; months: number; gst_rate: number; features: string | null }

export function Pricing() {
  const { data: plans = [] } = useQuery({ queryKey: ['public-plans'], queryFn: () => api<PublicPlan[]>('/plans'), staleTime: 300_000 })
  if (!plans.length) return null
  const best = plans.length >= 3 ? plans[1].id : null
  return (
    <section id="pricing" className="scroll-mt-16 border-t border-slate-100 py-16 md:py-20">
      <div className="mx-auto max-w-6xl px-5 md:px-8">
        <p className="text-center text-xs font-semibold uppercase tracking-[.2em] text-brand-700">Pricing</p>
        <h2 className="mt-2 text-center text-3xl font-extrabold tracking-tight md:text-4xl">Choose the right plan for your business</h2>
        <p className="mt-2 text-center text-slate-600">Start with a free trial. All prices are yearly, plus 18% GST.</p>
        <div className={`mx-auto mt-10 grid gap-5 ${plans.length >= 3 ? 'md:grid-cols-3' : plans.length === 2 ? 'max-w-3xl md:grid-cols-2' : 'max-w-sm'}`}>
          {plans.map((p) => {
            const top = p.id === best
            const total = withGst(Number(p.price), Number(p.gst_rate ?? 18)).total
            const per = p.months === 12 ? 'per year' : `for ${p.months} months`
            return (
              <div key={p.id} className={`relative flex flex-col rounded-3xl border p-6 ${top ? 'border-brand-800 bg-white shadow-[0_20px_50px_-20px_rgb(18_36_90/.45)] ring-2 ring-brand-800' : 'border-slate-200 bg-white'}`}>
                {top && <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-radiant px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-white">Most popular</span>}
                <h3 className="text-sm font-bold uppercase tracking-wider text-brand-800">{p.name}</h3>
                <p className="mt-4 text-[34px] font-extrabold leading-none tracking-tight text-slate-900">{plusGst(p.price).replace(' + GST', '')}<span className="ml-1 text-base font-bold text-slate-600">+ GST</span></p>
                <p className="mt-1 text-sm text-slate-500">{per} · {rupees(total)} with GST</p>
                <ul className="mt-5 flex-1 space-y-2 text-sm text-slate-700">
                  {(p.features ?? '').split('\n').map((f) => f.trim()).filter(Boolean).map((f) => {
                    const no = /not available/i.test(f)
                    return <li key={f} className={`flex items-start gap-2 ${no ? 'text-slate-400' : ''}`}>{no ? <X className="mt-0.5 size-4 shrink-0 text-slate-300" /> : <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />}{f}</li>
                  })}
                </ul>
                <Link to="/signup" className={`mt-6 flex h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold ${top ? 'bg-radiant text-white hover:brightness-110' : 'bg-white text-brand-800 ring-1 ring-brand-800/30 hover:bg-brand-50'}`}>Start free trial <ArrowRight className="size-4" /></Link>
              </div>
            )
          })}
        </div>
        <p className="mt-6 text-center text-xs text-slate-500">Prices are yearly subscription prices before GST. Contact us for a live demo: <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-brand-700 hover:underline">{SUPPORT_EMAIL}</a></p>
      </div>
    </section>
  )
}

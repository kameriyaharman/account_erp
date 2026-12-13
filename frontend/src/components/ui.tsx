import { forwardRef, useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { pageIcon } from '../lib/pageIcons'
import { SearchSelect } from './SearchSelect'
import { Loader2, Search } from 'lucide-react'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'whatsapp'; loading?: boolean; size?: 'md' | 'lg' }
export function Button({ variant = 'primary', loading, size = 'md', className, children, disabled, ...rest }: BtnProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex select-none items-center justify-center gap-2 rounded-xl font-semibold transition-all duration-150 active:scale-[.98] disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-100',
        size === 'lg' ? 'h-11 px-5 text-[14px]' : 'h-9 px-3.5 text-[13px]',
        variant === 'primary' && 'bg-radiant text-white shadow-[0_1px_0_rgb(255_255_255/.18)_inset,0_6px_16px_-4px_rgb(18_36_90/.35)] hover:brightness-110',
        variant === 'secondary' && 'bg-white text-slate-700 ring-1 ring-slate-200 shadow-sm hover:bg-slate-50 hover:ring-slate-300',
        variant === 'ghost' && 'text-slate-600 hover:bg-slate-100',
        variant === 'whatsapp' && 'bg-whatsapp text-white shadow-[0_6px_16px_-4px_rgb(34_197_94/.45)] hover:brightness-105',
        variant === 'danger' && 'bg-white text-red-600 ring-1 ring-red-200 hover:bg-red-50',
        className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  )
}

export function Field({ label, hint, error, children, className }: { label: string; hint?: string; error?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 block text-[13px] font-semibold text-slate-700">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-red-600">{error}</span> : hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  )
}

const inputCls = 'w-full h-11 md:h-10 rounded-xl border border-slate-200 bg-white px-3.5 text-slate-800 shadow-[0_1px_2px_rgb(15_23_42/.04)] outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-brand-500 focus:ring-4 focus:ring-brand-100'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} {...rest} className={cx(inputCls, className)} />
})

/** Every dropdown in forms: searchable, like select2. Same props as a native <select>. */
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <SearchSelect {...props} />
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('rounded-2xl border border-slate-200/70 bg-white shadow-card', className)}>{children}</div>
}

export function PageHeader({ title, subtitle, actions, back }: { title: string; subtitle?: string; actions?: ReactNode; back?: string }) {
  const Icon = pageIcon(useLocation().pathname)
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {back && <Link to={back} className="mb-1.5 inline-flex items-center gap-1 text-[13px] font-medium text-slate-500 hover:text-brand-700 no-print">← Back</Link>}
        <div className="flex items-center gap-3">
          <span className="icon-tile size-10 no-print"><Icon className="size-5" /></span>
          <div className="min-w-0">
            <h1 className="text-[20px] font-bold leading-tight text-slate-900 md:text-[22px]">{title}</h1>
            {subtitle && <p className="mt-0.5 text-[13px] text-slate-500">{subtitle}</p>}
          </div>
        </div>
      </div>
      {actions && <div className="flex flex-wrap gap-2 no-print">{actions}</div>}
    </div>
  )
}

export function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'indigo' | 'brand' }) {
  const tones = { slate: 'bg-slate-100 text-slate-700 ring-slate-200', green: 'bg-emerald-50 text-emerald-700 ring-emerald-200', red: 'bg-red-50 text-red-700 ring-red-200', amber: 'bg-amber-50 text-amber-800 ring-amber-200', blue: 'bg-sky-50 text-sky-700 ring-sky-200', indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-200', brand: 'bg-brand-50 text-brand-800 ring-brand-200' }
  return <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset', tones[tone])}>{children}</span>
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      {icon && <div className="mb-4 rounded-2xl bg-gradient-to-br from-brand-50 to-brand-100 p-4 text-brand-700 ring-1 ring-brand-100">{icon}</div>}
      <p className="font-display text-base font-semibold text-slate-800">{title}</p>
      {text && <p className="mt-1 max-w-sm text-sm text-slate-500">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function Spinner() {
  return <div className="flex justify-center py-16 text-brand-700"><Loader2 className="size-6 animate-spin" /></div>
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null
  return <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{(error as Error).message}</div>
}

export function Stat({ label, value, tone, sub, to, icon, accent = 'icon-tile' }: { label: string; value: string; tone?: string; sub?: string; to?: string; icon?: ReactNode; accent?: string }) {
  const body = (
    <Card className="group h-full p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lift md:p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] font-medium text-slate-500">{label}</p>
        {icon && <span className={cx('rounded-xl p-2 [&>svg]:size-4', accent)}>{icon}</span>}
      </div>
      <p className={cx('mt-2 font-display text-[20px] font-bold tracking-tight text-slate-900 num md:text-[23px]', tone)}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
    </Card>
  )
  return to ? <Link to={to}>{body}</Link> : body
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  // Esc closes, even while typing in a field inside
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  // rendered on <body> so a moving/transformed parent can never push it off the screen
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm md:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" className={cx('animate-rise max-h-[92vh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl md:rounded-3xl md:p-6', wide ? 'md:max-w-5xl' : 'md:max-w-lg')} onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-lg px-2 text-2xl leading-none text-slate-400 hover:bg-slate-100" aria-label="Close">×</button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}

export { cx }

export function SearchInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={cx('relative', className)}>
      <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
      <Input {...rest} className="pl-10" />
    </div>
  )
}

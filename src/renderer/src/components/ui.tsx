import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'
import { cn } from '../lib/format'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'sm' | 'md'

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-indigo-500 hover:bg-indigo-400 text-white shadow-sm shadow-indigo-500/20',
  secondary: 'bg-neutral-800 hover:bg-neutral-700 text-neutral-100 ring-1 ring-white/10',
  ghost: 'bg-transparent hover:bg-white/5 text-neutral-300',
  danger: 'bg-rose-500/90 hover:bg-rose-500 text-white'
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }): ReactNode {
  return (
    <button
      {...props}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-40',
        size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-2 text-sm',
        VARIANTS[variant],
        className
      )}
    />
  )
}

export function Card({ children, className }: { children: ReactNode; className?: string }): ReactNode {
  return (
    <div className={cn('rounded-xl border border-white/8 bg-neutral-900/60 p-4', className)}>{children}</div>
  )
}

export function SectionTitle({ children, hint }: { children: ReactNode; hint?: string }): ReactNode {
  return (
    <div className="mb-3">
      <h2 className="text-sm font-semibold tracking-wide text-neutral-200 uppercase">{children}</h2>
      {hint ? <p className="mt-1 text-xs text-neutral-500">{hint}</p> : null}
    </div>
  )
}

export function Badge({
  children,
  className
}: {
  children: ReactNode
  className?: string
}): ReactNode {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset',
        className
      )}
    >
      {children}
    </span>
  )
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>): ReactNode {
  return (
    <input
      {...props}
      className={cn(
        'w-full rounded-lg border border-white/10 bg-neutral-950/70 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-400/60 focus:outline-none',
        className
      )}
    />
  )
}

export function Select({
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>): ReactNode {
  return (
    <select
      {...props}
      className={cn(
        'w-full rounded-lg border border-white/10 bg-neutral-950/70 px-3 py-2 text-sm text-neutral-100 focus:border-indigo-400/60 focus:outline-none',
        className
      )}
    >
      {children}
    </select>
  )
}

export function Field({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: ReactNode
}): ReactNode {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-neutral-400">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] text-neutral-500">{hint}</span> : null}
    </label>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  hint
}: {
  checked: boolean
  onChange: (value: boolean) => void
  label: string
  hint?: string
}): ReactNode {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-lg border border-white/8 bg-neutral-950/40 px-3 py-2 text-start hover:bg-white/5"
    >
      <span>
        <span className="block text-sm text-neutral-200">{label}</span>
        {hint ? <span className="block text-[11px] text-neutral-500">{hint}</span> : null}
      </span>
      <span
        className={cn(
          'relative h-5 w-9 shrink-0 rounded-full transition',
          checked ? 'bg-indigo-500' : 'bg-neutral-700'
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 h-4 w-4 rounded-full bg-white transition',
            checked ? 'start-[18px]' : 'start-0.5'
          )}
        />
      </span>
    </button>
  )
}

export function ProgressBar({ value, max }: { value: number; max: number }): ReactNode {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-800">
      <div className="h-full rounded-full bg-indigo-500 transition-[width]" style={{ width: `${pct}%` }} />
    </div>
  )
}

export function EmptyState({ title, hint }: { title: string; hint?: string }): ReactNode {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/10 py-16 text-center">
      <p className="text-sm font-medium text-neutral-300">{title}</p>
      {hint ? <p className="mt-1 max-w-md text-xs text-neutral-500">{hint}</p> : null}
    </div>
  )
}

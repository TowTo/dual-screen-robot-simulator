import { useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { ChevronDown, Minus, Plus } from 'lucide-react'

import type { SimStatus } from '@/sim/config'
import { cn } from '@/shared/lib/cn'
import { useMagnetic } from '@/shared/lib/motion'

export function Panel({
  title,
  icon,
  children,
  actions,
  className,
  bodyClassName,
  defaultOpen = true,
  collapsible = true,
}: {
  title: string
  icon?: ReactNode
  children: ReactNode
  actions?: ReactNode
  className?: string
  bodyClassName?: string
  defaultOpen?: boolean
  collapsible?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section
      className={cn(
        'panel-sheen animate-fade-in flex flex-col overflow-hidden rounded-md border border-border bg-surface shadow-sm transition-shadow duration-200 hover:shadow-md',
        className,
      )}
    >
      {title && (
        <header className="flex h-10 shrink-0 items-center gap-2 border-b border-hairline px-3">
          {icon}
          <h2 className="min-w-0 truncate whitespace-nowrap font-display text-caption font-semibold tracking-wide text-foreground">{title}</h2>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {actions}
            {collapsible && (
              <button
                type="button"
                aria-label={open ? '收起面板' : '展开面板'}
                onClick={() => setOpen((value) => !value)}
                className="flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <ChevronDown className={cn('size-4 transition-transform', open ? '' : '-rotate-90')} />
              </button>
            )}
          </div>
        </header>
      )}
      {open && <div className={cn('min-h-0 flex-1 overflow-y-auto scroll-y p-3', bodyClassName)}>{children}</div>}
    </section>
  )
}

export function Section({ title, right, children, className }: { title?: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('space-y-2', className)}>
      {(title || right) && (
        <div className="flex items-center justify-between">
          <span className="text-caption font-medium uppercase tracking-wider text-muted-foreground">{title}</span>
          {right}
        </div>
      )}
      {children}
    </div>
  )
}

type BtnVariant = 'default' | 'primary' | 'ghost' | 'danger' | 'warning'

const BTN_VARIANT: Record<BtnVariant, string> = {
  default: 'border-border bg-surface text-foreground hover:bg-accent active:bg-accent',
  primary: 'border-primary bg-primary text-primary-foreground hover:opacity-90 active:opacity-95',
  ghost: 'border-transparent bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
  danger: 'border-danger bg-danger text-danger-foreground hover:opacity-90',
  warning: 'border-warning bg-warning text-warning-foreground hover:opacity-90',
}

export function Btn({
  variant = 'default',
  size = 'md',
  active,
  magnetic = false,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: BtnVariant
  size?: 'sm' | 'md'
  active?: boolean
  magnetic?: boolean
}) {
  const magneticRef = useMagnetic<HTMLButtonElement>(magnetic)
  return (
    <button
      ref={magneticRef}
      type="button"
      className={cn(
        'motion-press inline-flex items-center justify-center gap-1.5 rounded-sm border font-medium transition-all duration-150 disabled:pointer-events-none disabled:opacity-40',
        magnetic && 'motion-magnetic',
        size === 'md' ? 'h-9 px-3 text-body' : 'h-8 px-2.5 text-caption',
        BTN_VARIANT[variant],
        active && 'border-primary bg-primary/15 text-primary ring-1 ring-primary/30',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
  dense = false,
  hideLabelOnMobile = false,
}: {
  value: T
  options: Array<{ value: T; label: string; icon?: ReactNode }>
  onChange: (value: T) => void
  className?: string
  dense?: boolean
  hideLabelOnMobile?: boolean
}) {
  const index = Math.max(0, options.findIndex((option) => option.value === value))
  const pad = dense ? 2 : 4
  return (
    <div
      className={cn(
        'relative flex rounded-md border border-border bg-muted',
        dense ? 'p-0.5' : 'p-1',
        className,
      )}
    >
      <span
        aria-hidden
        className="motion-segment-thumb pointer-events-none absolute rounded-sm bg-primary shadow-sm"
        style={{
          top: pad,
          bottom: pad,
          left: pad,
          width: `calc((100% - ${pad * 2}px) / ${options.length})`,
          transform: `translateX(${index * 100}%)`,
        }}
      />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-label={option.label}
          onClick={() => onChange(option.value)}
          className={cn(
            'relative z-10 flex flex-1 items-center justify-center gap-1 rounded-sm text-caption font-medium transition-colors duration-200 delay-100',
            dense ? 'h-6 px-1' : 'h-8 px-2',
            value === option.value ? 'text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.icon}
          <span className={cn('whitespace-nowrap', hideLabelOnMobile && 'hidden sm:inline')}>{option.label}</span>
        </button>
      ))}
    </div>
  )
}

export function Stepper({
  value,
  min,
  max,
  step = 1,
  onChange,
  suffix,
}: {
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  suffix?: string
}) {
  return (
    <div className="flex h-8 items-center gap-1 rounded-sm border border-border bg-surface px-1">
      <button
        type="button"
        aria-label="减小"
        onClick={() => onChange(Math.max(min, value - step))}
        className="flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <Minus className="size-3.5" />
      </button>
      <span className="min-w-8 text-center font-mono text-caption tabular-nums">
        {value}
        {suffix}
      </span>
      <button
        type="button"
        aria-label="增大"
        onClick={() => onChange(Math.min(max, value + step))}
        className="flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <Plus className="size-3.5" />
      </button>
    </div>
  )
}

const STATUS_STYLE: Record<SimStatus, { label: string; className: string }> = {
  IDLE: { label: '待机', className: 'border-border bg-muted text-muted-foreground' },
  RUNNING: { label: '运行中', className: 'border-success/40 bg-success/10 text-success' },
  PAUSED: { label: '已暂停', className: 'border-warning/40 bg-warning/10 text-warning' },
  ESTOP: { label: '急停', className: 'border-danger/50 bg-danger/10 text-danger' },
  DONE: { label: '已完成', className: 'border-success/40 bg-success/10 text-success' },
  ERROR: { label: '故障', className: 'border-danger/50 bg-danger/10 text-danger' },
}

export function StatusBadge({ status, pulse, compact }: { status: SimStatus; pulse?: boolean; compact?: boolean }) {
  const meta = STATUS_STYLE[status]
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-caption font-medium',
        meta.className,
        (status === 'ESTOP' || status === 'ERROR') && 'motion-glitch',
      )}
    >
      <span className={cn('size-1.5 rounded-full bg-current', pulse && 'animate-pulse')} />
      <span className={cn(compact && 'hidden sm:inline')}>{meta.label}</span>
    </span>
  )
}

export function Meter({
  value,
  tone = 'primary',
  active = false,
}: {
  value: number
  tone?: 'primary' | 'success' | 'danger'
  active?: boolean
}) {
  const bar = tone === 'success' ? 'bg-success' : tone === 'danger' ? 'bg-danger' : 'bg-primary'
  return (
    <div className={cn('relative h-1.5 w-full overflow-hidden rounded-full bg-muted', active && 'motion-meter')}>
      <div
        className={cn('relative h-full overflow-hidden rounded-full transition-[width] duration-300 ease-out', bar)}
        style={{ width: `${Math.max(0, Math.min(100, value * 100))}%` }}
      >
        {active && <span className="animate-shimmer absolute inset-0" />}
      </div>
    </div>
  )
}

export function KV({ label, value, mono = true }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0 rounded-sm border border-border bg-surface px-1.5 py-1">
      <p className="truncate text-caption text-muted-foreground">{label}</p>
      <p className={cn('truncate text-caption font-medium text-foreground', mono && 'font-mono tabular-nums')}>{value}</p>
    </div>
  )
}

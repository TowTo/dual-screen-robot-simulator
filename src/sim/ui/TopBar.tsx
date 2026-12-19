import { useEffect, useRef, useState } from 'react'
import {
  AlertOctagon,
  ChevronDown,
  Clapperboard,
  Gauge,
  GraduationCap,
  Hand,
  ListChecks,
  Moon,
  Play,
  Radio,
  ShieldCheck,
  Sun,
  Trophy,
} from 'lucide-react'

import logo from '@/assets/robot-arm.svg'
import type { RobotController, UiSnapshot } from '@/sim/control'
import type { SimMode } from '@/sim/config'
import { cn } from '@/shared/lib/cn'
import type { ExperienceKind } from './ExperiencePanel'
import { DisplayMenu, type LayoutPreference } from './DisplayMenu'
import { Btn, Segmented, StatusBadge } from './primitives'

const MODE_ITEMS: Array<{ value: SimMode; label: string; icon: typeof Hand }> = [
  { value: 'manual', label: '手动', icon: Hand },
  { value: 'program', label: '编程', icon: ListChecks },
  { value: 'auto', label: '自动', icon: Play },
]

const EXPERIENCE_ITEMS: Array<{ value: ExperienceKind; label: string; icon: typeof Hand }> = [
  { value: 'teach', label: '教学模式', icon: GraduationCap },
  { value: 'challenge', label: '实战模式', icon: Trophy },
  { value: 'showcase', label: '场景演示', icon: Clapperboard },
]

export function TopBar({
  controller,
  snapshot,
  fps,
  experience,
  onExperienceChange,
  landscape = false,
  layoutPreference = 'portrait',
  onLayoutChange,
  appearance = 'dark',
  onToggleAppearance,
  onOpenLan,
  lanHost = null,
}: {
  controller: RobotController
  snapshot: UiSnapshot
  fps: number
  experience: ExperienceKind | null
  onExperienceChange: (kind: ExperienceKind) => void
  landscape?: boolean
  layoutPreference?: LayoutPreference
  onLayoutChange?: (value: LayoutPreference) => void
  appearance?: 'dark' | 'light'
  onToggleAppearance?: () => void
  onOpenLan?: () => void
  lanHost?: { code: string; remotes: number } | null
}) {
  const estop = snapshot.status === 'ESTOP'
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [menuOpen])
  return (
    <header className={cn('flex w-full items-center gap-2 px-2.5 md:px-3.5', landscape ? 'h-11' : 'h-14')}>
      <img src={logo} alt="" className={cn('shrink-0 rounded-md', landscape ? 'size-7' : 'size-8 sm:size-9')} />
      <div className="hidden min-w-0 sm:block">
        <h1 className="motion-rise truncate font-display text-body font-semibold leading-tight text-foreground md:text-title">双屏机械手仿真器</h1>
        {!landscape && <p className="hidden truncate text-caption text-muted-foreground md:block">装配单元 · 示教 / 编程 / 自动</p>}
      </div>

      <div className="ml-auto flex items-center gap-1.5">
        <Segmented
          value={snapshot.mode}
          onChange={(mode) => controller.setMode(mode)}
          dense
          hideLabelOnMobile
          className="shrink-0"
          options={MODE_ITEMS.map(({ value, label, icon: Icon }) => ({
            value,
            label,
            icon: <Icon className="size-3.5" />,
          }))}
        />

        <div className="relative" ref={menuRef}>
          <Btn
            size="sm"
            variant={experience ? 'primary' : 'ghost'}
            magnetic
            className="h-7 px-1.5"
            aria-label="体验模式"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            title="教学模式 / 实战模式 / 场景演示"
            onClick={() => setMenuOpen((value) => !value)}
          >
            <GraduationCap className="size-3.5" />
            <span className="hidden sm:inline">{experience ? '体验中' : '体验'}</span>
            <ChevronDown className={cn('size-3 transition-transform', menuOpen ? 'rotate-180' : '')} />
          </Btn>
          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-8 z-40 w-36 rounded-md border border-border bg-surface p-1 shadow-lg"
            >
              {EXPERIENCE_ITEMS.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onExperienceChange(value)
                    setMenuOpen(false)
                  }}
                  className={cn(
                    'motion-pop flex w-full items-center gap-1.5 rounded-sm px-2 py-1.5 text-left text-caption transition-colors hover:bg-accent',
                    experience === value ? 'text-primary' : 'text-foreground',
                  )}
                  style={{ animationDelay: `${EXPERIENCE_ITEMS.findIndex((item) => item.value === value) * 40}ms` }}
                >
                  <Icon className="size-3.5" />
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {onOpenLan && (
          <Btn
            size="sm"
            variant={lanHost ? 'primary' : 'ghost'}
            className="h-7 shrink-0 px-1.5"
            aria-label="局域网模式"
            data-tour="lan"
            title={lanHost ? `局域网主机 · 房间 ${lanHost.code}` : '局域网模式：一台显示，一台遥控'}
            onClick={onOpenLan}
          >
            <Radio className="size-3.5" />
            <span className="hidden md:inline">{lanHost ? `主机 ${lanHost.code}` : '局域网'}</span>
          </Btn>
        )}

        <StatusBadge status={snapshot.status} pulse={snapshot.status === 'RUNNING' || snapshot.status === 'ESTOP' || snapshot.status === 'ERROR'} compact />

        {onToggleAppearance && (
          <Btn
            size="sm"
            variant={appearance === 'light' ? 'primary' : 'default'}
            className="h-7 gap-1 px-1.5"
            aria-label={appearance === 'dark' ? '切换到明亮模式' : '切换到暗色模式'}
            title={appearance === 'dark' ? '切换到明亮模式' : '切换到暗色模式'}
            onClick={onToggleAppearance}
          >
            {appearance === 'dark' ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
            <span className="hidden sm:inline">{appearance === 'dark' ? '明亮' : '暗色'}</span>
          </Btn>
        )}

        {onLayoutChange && (
          <DisplayMenu
            landscape={landscape}
            preference={layoutPreference}
            onPreferenceChange={onLayoutChange}
            appearance={appearance}
            onAppearanceChange={onToggleAppearance}
          />
        )}

        <span
          className={cn(
            'items-center gap-1 rounded-sm border border-border px-1.5 py-0.5 font-mono text-caption tabular-nums',
            landscape ? 'hidden xl:flex' : 'hidden lg:flex',
            fps >= 55 ? 'text-success' : 'text-warning',
          )}
          title="实时帧率"
        >
          <Gauge className="size-3" />
          {fps} fps
        </span>

        <Btn
          size="md"
          variant={estop ? 'warning' : 'danger'}
          className={cn('px-3', landscape ? 'h-8' : 'h-9')}
          data-tour="estop"
          aria-label={estop ? '解除急停' : '急停'}
          title={estop ? '解除急停' : '急停'}
          onClick={() => (estop ? controller.resetEstop() : controller.emergencyStop())}
        >
          {estop ? <ShieldCheck className="size-4" /> : <AlertOctagon className="size-4" />}
          <span className="hidden sm:inline">{estop ? '解除急停' : '急停'}</span>
        </Btn>
      </div>
    </header>
  )
}

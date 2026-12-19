import { useEffect, useRef, useState } from 'react'
import { Crosshair, Trash2 } from 'lucide-react'

import type { RobotController, UiSnapshot } from '@/sim/control'
import { cn } from '@/shared/lib/cn'
import { useCardMotion } from '@/shared/lib/motion'
import { Panel } from './primitives'

function PointCard({
  index,
  name,
  tcpLabel,
  active,
  onJump,
  onDelete,
}: {
  index: number
  name: string
  tcpLabel: string
  active: boolean
  onJump: () => void
  onDelete: () => void
}) {
  const motionRef = useCardMotion<HTMLDivElement>()
  return (
    <div
      ref={motionRef}
      style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
      className={cn(
        'motion-card motion-spotlight motion-rise flex items-center gap-1 rounded-sm border bg-surface px-1.5 py-0.5 transition-all duration-200 max-lg:py-0',
        active
          ? 'border-primary bg-primary-soft shadow-sm'
          : 'border-border hover:border-primary/40 hover:shadow-sm',
      )}
    >
      <button type="button" onClick={onJump} className="min-w-0 flex-1 text-left" title={`复现 ${name}`}>
        <p className={cn('truncate text-caption font-medium', active ? 'text-primary' : 'text-foreground')}>{name}</p>
        <p className="hidden truncate font-mono text-caption tabular-nums text-muted-foreground sm:block">{tcpLabel}</p>
      </button>
      <button
        type="button"
        onClick={onJump}
        className="shrink-0 rounded-sm px-1.5 py-0.5 text-caption font-medium text-primary transition-all duration-150 hover:bg-primary-soft active:scale-90"
        title={`回到 ${name}`}
      >
        复现
      </button>
      <button
        type="button"
        aria-label="删除点位"
        title="删除点位"
        onClick={onDelete}
        className="flex size-7 max-lg:size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-all duration-150 hover:bg-danger/10 hover:text-danger active:scale-90"
      >
        <Trash2 className="size-3.5" />
      </button>
    </div>
  )
}

/** 点位网格：复现 / 删除，一屏尽量多放 */
export function PointGrid({
  controller,
  snapshot,
  className,
  compact = false,
}: {
  controller: RobotController
  snapshot: UiSnapshot
  className?: string
  compact?: boolean
}) {
  const [activeId, setActiveId] = useState<string | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const lastCount = useRef(snapshot.points.length)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    if (snapshot.points.length > lastCount.current) {
      const grid = gridRef.current
      if (grid) {
        const last = grid.lastElementChild as HTMLElement | null
        last?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      }
    }
    lastCount.current = snapshot.points.length
  }, [snapshot.points.length])

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current) }, [])

  const jump = (id: string) => {
    controller.jumpToPoint(id)
    setActiveId(id)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setActiveId(null), 1500)
  }

  return (
    <Panel
      title={compact ? '' : '点位库'}
      collapsible={!compact}
      icon={<Crosshair className="size-4 text-primary" />}
      className={className}
      actions={
        compact ? undefined : (
          <span className="font-mono text-caption text-muted-foreground">{snapshot.points.length} 点</span>
        )
      }
      bodyClassName="space-y-1.5 p-2"
    >
      {compact && (
        <div className="flex items-center justify-between">
          <span className="text-caption font-medium text-foreground">点位库</span>
          <span className="font-mono text-caption text-muted-foreground">{snapshot.points.length} 点</span>
        </div>
      )}
      {snapshot.points.length === 0 ? (
        <p className="rounded-sm border border-dashed border-border px-3 py-4 text-center text-caption text-muted-foreground">
          摆好姿态后点「记录当前姿态」，点位会按顺序生成
        </p>
      ) : (
        <div
          ref={gridRef}
          className={compact ? 'grid grid-cols-1 gap-0' : 'grid grid-cols-2 gap-1.5 md:grid-cols-3 2xl:grid-cols-4'}
        >
          {snapshot.points.map((point, index) => (
            <PointCard
              key={point.id}
              index={index}
              name={point.name}
              tcpLabel={`X ${point.tcp.x.toFixed(2)} · Z ${point.tcp.z.toFixed(2)}`}
              active={activeId === point.id}
              onJump={() => jump(point.id)}
              onDelete={() => controller.deletePoint(point.id)}
            />
          ))}
        </div>
      )}
      <p className="hidden text-caption text-muted-foreground 2xl:block">
        「复现」按关节插值回到该点位；删除后引用它的指令会标红。
      </p>
    </Panel>
  )
}

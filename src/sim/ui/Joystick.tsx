import { useEffect, useRef, useState } from 'react'

import type { RobotController } from '@/sim/control'
import { JOINTS } from '@/sim/config'
import { cn } from '@/shared/lib/cn'

/** 视觉刻度：0=右，按 45° 逆时针，世界 X / Z（屏幕上 = -Z） */
const DIRECTIONS = [
  { id: 0, arrow: '→', x: 1, z: 0 },
  { id: 1, arrow: '↗', x: 1, z: -1 },
  { id: 2, arrow: '↑', x: 0, z: -1 },
  { id: 3, arrow: '↖', x: -1, z: -1 },
  { id: 4, arrow: '←', x: -1, z: 0 },
  { id: 5, arrow: '↙', x: -1, z: 1 },
  { id: 6, arrow: '↓', x: 0, z: 1 },
  { id: 7, arrow: '↘', x: 1, z: 1 },
] as const

/** 按住持续移动的方向键（升降用） */
export function JogHold({
  direction,
  label,
  sub,
  controller,
  disabled,
  compact = false,
}: {
  direction: [number, number, number]
  label: string
  sub?: string
  controller: RobotController
  disabled?: boolean
  compact?: boolean
}) {
  const [pressed, setPressed] = useState(false)
  const start = () => {
    if (disabled) return
    setPressed(true)
    controller.setJogDirection(direction)
  }
  const end = () => {
    setPressed(false)
    controller.setJogDirection(null)
  }
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      onPointerDown={(event) => {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        start()
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onContextMenu={(event) => event.preventDefault()}
      className={cn(
        'flex select-none flex-col items-center justify-center gap-0.5 rounded-md border text-caption font-medium touch-none transition-all duration-150 active:scale-95',
        compact ? 'h-16 w-[52px]' : 'h-[74px] w-[62px]',
        pressed
          ? 'scale-95 border-primary bg-primary text-primary-foreground shadow-md'
          : 'border-border bg-surface text-foreground hover:border-primary/50 hover:shadow-sm',
        disabled && 'opacity-40',
      )}
    >
      <span className="text-title leading-none">{label}</span>
      {sub && <span className="text-caption">{sub}</span>}
    </button>
  )
}

/** 连续角度摇杆：拖动方向即 TCP 移动方向，松手回中 */
export function Joystick({
  controller,
  disabled,
  size = 140,
}: {
  controller: RobotController
  disabled?: boolean
  size?: number
}) {
  const padRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  const [vector, setVector] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const [nearest, setNearest] = useState<number | null>(null)

  const apply = (vx: number, vy: number) => {
    const magnitude = Math.hypot(vx, vy)
    if (magnitude < 0.18 || disabled) {
      setNearest(null)
      controller.setJogDirection(null)
      return
    }
    const nx = vx / magnitude
    const nz = vy / magnitude
    const angle = Math.atan2(-vy, vx)
    const index = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8
    setNearest(index)
    controller.setJogDirection([nx, 0, nz])
  }

  const move = (clientX: number, clientY: number) => {
    const rect = padRef.current?.getBoundingClientRect()
    if (!rect) return
    let vx = (clientX - rect.left - rect.width / 2) / (rect.width / 2)
    let vy = (clientY - rect.top - rect.height / 2) / (rect.height / 2)
    const magnitude = Math.hypot(vx, vy)
    if (magnitude > 1) {
      vx /= magnitude
      vy /= magnitude
    }
    setVector({ x: vx, y: vy })
    apply(vx, vy)
  }

  const stop = () => {
    draggingRef.current = false
    setDragging(false)
    setVector({ x: 0, y: 0 })
    apply(0, 0)
  }

  useEffect(() => () => controller.setJogDirection(null), [controller])

  const travel = size / 2 - 36

  return (
    <div
      ref={padRef}
      role="application"
      aria-label="TCP 连续角度摇杆"
      data-tour="joystick"
      className={cn(
        'relative select-none rounded-full border-2 bg-muted touch-none transition-[box-shadow,border-color] duration-200',
        dragging ? 'border-primary/70 ring-4 ring-primary/10' : 'border-border',
        disabled && 'opacity-50',
      )}
      style={{ width: size, height: size }}
      onPointerDown={(event) => {
        if (disabled) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        draggingRef.current = true
        setDragging(true)
        move(event.clientX, event.clientY)
      }}
      onPointerMove={(event) => {
        if (draggingRef.current) move(event.clientX, event.clientY)
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div
        className={cn(
          'pointer-events-none absolute inset-4 rounded-full border border-dashed transition-colors duration-200',
          dragging ? 'border-primary/40' : 'border-border',
        )}
      />
      {DIRECTIONS.map((dir) => {
        const angle = (dir.id * Math.PI) / 4
        return (
          <span
            key={dir.id}
            className={cn(
              'pointer-events-none absolute text-caption transition-all duration-150',
              nearest === dir.id ? 'scale-125 font-bold text-primary' : 'text-muted-foreground',
            )}
            style={{
              left: `${50 + Math.cos(angle) * 39}%`,
              top: `${50 - Math.sin(angle) * 39}%`,
              transform: 'translate(-50%, -50%)',
            }}
          >
            {dir.arrow}
          </span>
        )
      })}
      <div
        className={cn(
          'pointer-events-none absolute left-1/2 top-1/2 flex size-12 items-center justify-center rounded-full border-2 bg-surface',
          nearest !== null ? 'border-primary shadow-lg' : 'border-border shadow-md',
        )}
        style={{
          transform: `translate(calc(-50% + ${vector.x * travel}px), calc(-50% + ${vector.y * travel}px)) scale(${dragging ? 1.08 : 1})`,
          transition: dragging ? 'none' : 'transform 200ms cubic-bezier(0.2, 0, 0, 1)',
        }}
      >
        <span className={cn('text-caption font-medium transition-colors', nearest !== null ? 'text-primary' : 'text-muted-foreground')}>
          {nearest !== null ? DIRECTIONS[nearest].arrow : 'TCP'}
        </span>
      </div>
    </div>
  )
}


/** 关节摇杆方向：上 / 右推为正转，下 / 左推为反转；死区 0.18 */
export function jointJogDir(x: number, y: number): number {
  const magnitude = Math.hypot(x, y)
  if (magnitude < 0.18) return 0
  const raw = Math.abs(y) >= Math.abs(x) ? -y : x
  return Math.max(-1, Math.min(1, raw))
}

/** 关节双摇杆中的一个：独立选轴，推杆持续正 / 反转，松手回中 */
export function JointStick({
  slotLabel,
  axis,
  onAxisChange,
  onDir,
  value,
  disabled,
  size = 140,
  className,
}: {
  slotLabel: string
  axis: number
  onAxisChange: (index: number) => void
  onDir: (dir: number) => void
  value?: number
  disabled?: boolean
  size?: number
  className?: string
}) {
  const padRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  const dirRef = useRef(onDir)
  dirRef.current = onDir
  const [vector, setVector] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)

  const move = (clientX: number, clientY: number) => {
    const rect = padRef.current?.getBoundingClientRect()
    if (!rect) return
    let vx = (clientX - rect.left - rect.width / 2) / (rect.width / 2)
    let vy = (clientY - rect.top - rect.height / 2) / (rect.height / 2)
    const magnitude = Math.hypot(vx, vy)
    if (magnitude > 1) {
      vx /= magnitude
      vy /= magnitude
    }
    setVector({ x: vx, y: vy })
    dirRef.current(jointJogDir(vx, vy))
  }

  const stop = () => {
    if (!draggingRef.current && vector.x === 0 && vector.y === 0) return
    draggingRef.current = false
    setDragging(false)
    setVector({ x: 0, y: 0 })
    dirRef.current(0)
  }

  useEffect(() => {
    if (disabled) {
      draggingRef.current = false
      setDragging(false)
      setVector({ x: 0, y: 0 })
      dirRef.current(0)
    }
  }, [disabled])

  useEffect(() => () => dirRef.current(0), [])

  const direction = jointJogDir(vector.x, vector.y)
  const spec = JOINTS[axis]
  const knobLeft = 50 + vector.x * 31
  const knobTop = 50 + vector.y * 31

  return (
    <div
      className={cn('flex w-full min-w-0 flex-col items-center gap-1 rounded-lg border border-border bg-surface p-1.5', disabled && 'opacity-45', className)}
      style={{ maxWidth: size }}
    >
      <div className="flex w-full items-center gap-1">
        <span className="shrink-0 text-caption text-muted-foreground">{slotLabel}</span>
        <select
          value={axis}
          disabled={disabled}
          onChange={(event) => {
            dirRef.current(0)
            onAxisChange(Number(event.target.value))
          }}
          aria-label={`${slotLabel}关节`}
          className="h-6 min-w-0 flex-1 rounded-sm border border-border bg-surface px-1 text-caption text-foreground"
        >
          {JOINTS.map((joint) => (
            <option key={joint.id} value={joint.id}>
              {joint.label} {joint.name}
            </option>
          ))}
        </select>
      </div>
      <div
        ref={padRef}
        role="application"
        aria-label={`${slotLabel}摇杆`}
        className="relative aspect-square w-full touch-none select-none rounded-full border border-border bg-muted/40"
        onPointerDown={(event) => {
          if (disabled) return
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          draggingRef.current = true
          setDragging(true)
          move(event.clientX, event.clientY)
        }}
        onPointerMove={(event) => {
          if (draggingRef.current) move(event.clientX, event.clientY)
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
        onContextMenu={(event) => event.preventDefault()}
      >
        <span className="pointer-events-none absolute inset-3 rounded-full border border-dashed border-border" />
        <span
          className={cn(
            'pointer-events-none absolute left-1/2 top-1.5 -translate-x-1/2 text-caption leading-none transition-colors',
            direction > 0.05 ? 'text-primary' : 'text-muted-foreground',
          )}
        >
          ↻
        </span>
        <span
          className={cn(
            'pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 text-caption leading-none transition-colors',
            direction < -0.05 ? 'text-primary' : 'text-muted-foreground',
          )}
        >
          ↺
        </span>
        <span
          className={cn(
            'pointer-events-none absolute flex size-10 items-center justify-center rounded-full border-2 bg-surface shadow-sm transition-[border-color]',
            dragging ? 'border-primary' : 'border-border',
          )}
          style={{ left: `${knobLeft}%`, top: `${knobTop}%`, transform: 'translate(-50%, -50%)' }}
        >
          <span className="font-mono text-caption font-semibold text-foreground">{spec.label}</span>
        </span>
      </div>
      <span className="font-mono text-caption tabular-nums text-muted-foreground">
        {value !== undefined ? `${value.toFixed(1)}°` : '\u00a0'}
      </span>
    </div>
  )
}

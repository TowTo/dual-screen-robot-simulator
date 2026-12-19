import { useEffect, useRef, useState } from 'react'

import type { RobotController } from '@/sim/control'
import { JOINTS } from '@/sim/config'
import { sceneCss } from '@/sim/palette'
import { cn } from '@/shared/lib/cn'

const SERIES = [
  { key: 'v' as const, label: '速度', unit: '°/s', min: 30, tone: 'text-primary' },
  { key: 'a' as const, label: '加速度', unit: '°/s²', min: 150, tone: 'text-success' },
  { key: 'j' as const, label: 'Jerk', unit: '°/s³', min: 1200, tone: 'text-warning' },
]

interface ScopeStats {
  v: number
  a: number
  j: number
  pv: number
  pa: number
  pj: number
}

const EMPTY_STATS: ScopeStats = { v: 0, a: 0, j: 0, pv: 0, pa: 0, pj: 0 }

function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1
  const exponent = Math.floor(Math.log10(value))
  const base = 10 ** exponent
  const normalized = value / base
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10
  return step * base
}

function formatValue(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 10000) return `${(value / 1000).toFixed(0)}k`
  if (abs >= 1000) return `${(value / 1000).toFixed(1)}k`
  if (abs >= 100) return value.toFixed(0)
  if (abs >= 10) return value.toFixed(1)
  return value.toFixed(2)
}

function paint(canvas: HTMLCanvasElement, controller: RobotController, axis: number): void {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (width < 20 || height < 20) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const pixelWidth = Math.round(width * dpr)
  const pixelHeight = Math.round(height * dpr)
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth
    canvas.height = pixelHeight
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  const trail = controller.motionTrail
  const rowHeight = height / SERIES.length
  const grid = sceneCss('--border')
  const text = sceneCss('--muted-foreground')
  const colors = {
    v: sceneCss('--primary'),
    a: sceneCss('--success'),
    j: sceneCss('--warning'),
  }

  SERIES.forEach((series, row) => {
    const top = row * rowHeight
    const labelHeight = 16
    const chartTop = top + labelHeight
    const chartBottom = top + rowHeight - 5
    const mid = (chartTop + chartBottom) / 2
    const half = Math.max(4, (chartBottom - chartTop) / 2)
    const values = trail.map((sample) => sample[series.key][axis])
    const peak = Math.max(series.min, ...values.map((value) => Math.abs(value)))
    const scale = niceMax(peak)

    ctx.strokeStyle = grid
    ctx.lineWidth = 1
    ctx.setLineDash([3, 4])
    ctx.beginPath()
    ctx.moveTo(0, top + 0.5)
    ctx.lineTo(width, top + 0.5)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.strokeStyle = text
    ctx.globalAlpha = 0.35
    ctx.beginPath()
    ctx.moveTo(0, mid + 0.5)
    ctx.lineTo(width, mid + 0.5)
    ctx.stroke()
    ctx.globalAlpha = 1

    if (values.length > 1) {
      const path = new Path2D()
      values.forEach((value, index) => {
        const x = (index / (values.length - 1)) * width
        const y = mid - (value / scale) * half
        if (index === 0) path.moveTo(x, y)
        else path.lineTo(x, y)
      })
      ctx.save()
      ctx.globalAlpha = 0.1
      ctx.fillStyle = colors[series.key]
      ctx.beginPath()
      ctx.moveTo(0, mid)
      ctx.lineTo(0, mid - (values[0] / scale) * half)
      values.forEach((value, index) => {
        const x = (index / (values.length - 1)) * width
        ctx.lineTo(x, mid - (value / scale) * half)
      })
      ctx.lineTo(width, mid)
      ctx.closePath()
      ctx.fill()
      ctx.restore()

      ctx.strokeStyle = colors[series.key]
      ctx.lineWidth = 1.6
      ctx.stroke(path)

      const lastX = width - 1
      const lastY = mid - (values[values.length - 1] / scale) * half
      ctx.fillStyle = colors[series.key]
      ctx.beginPath()
      ctx.arc(lastX, lastY, 2.2, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.fillStyle = text
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.textBaseline = 'top'
    ctx.textAlign = 'left'
    ctx.fillText(`${series.label} ${series.unit}`, 6, top + 3)
    ctx.textAlign = 'right'
    ctx.fillText(`±${formatValue(scale)}`, width - 6, top + 3)
    ctx.textAlign = 'left'
  })

  if (trail.length < 2) {
    ctx.fillStyle = text
    ctx.font = '12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('等待运动数据…', width / 2, height / 2)
    ctx.textAlign = 'left'
  }
}

export function MotionScope({
  controller,
  activeAxis,
  onAxisChange,
  className,
}: {
  controller: RobotController
  activeAxis: number
  onAxisChange?: (axis: number) => void
  className?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [stats, setStats] = useState<ScopeStats>(EMPTY_STATS)

  useEffect(() => {
    const timer = window.setInterval(() => {
      const trail = controller.motionTrail
      const last = trail[trail.length - 1]
      if (!last) return
      let pv = 0
      let pa = 0
      let pj = 0
      for (const sample of trail) {
        pv = Math.max(pv, Math.abs(sample.v[activeAxis]))
        pa = Math.max(pa, Math.abs(sample.a[activeAxis]))
        pj = Math.max(pj, Math.abs(sample.j[activeAxis]))
      }
      setStats({ v: last.v[activeAxis], a: last.a[activeAxis], j: last.j[activeAxis], pv, pa, pj })
    }, 180)
    return () => window.clearInterval(timer)
  }, [controller, activeAxis])

  useEffect(() => {
    let frame = 0
    const canvas = canvasRef.current
    if (!canvas) return
    const draw = () => {
      frame = requestAnimationFrame(draw)
      paint(canvas, controller, activeAxis)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [controller, activeAxis])

  const spec = JOINTS[activeAxis]

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-caption font-medium text-foreground">
          {spec.label} · {spec.name}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          {JOINTS.map((joint) => (
            <button
              key={joint.id}
              type="button"
              onClick={() => onAxisChange?.(joint.id)}
              className={cn(
                'h-5 rounded-sm px-1 font-mono text-caption',
                activeAxis === joint.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent',
              )}
            >
              {joint.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {SERIES.map((series) => {
          const current = stats[series.key]
          const peak = series.key === 'v' ? stats.pv : series.key === 'a' ? stats.pa : stats.pj
          return (
            <div key={series.key} className="rounded-sm border border-border bg-surface px-1.5 py-1">
              <p className="text-caption text-muted-foreground">{series.label}</p>
              <p className={cn('font-mono text-caption tabular-nums', series.tone)}>
                {formatValue(current)} <span className="text-caption text-muted-foreground">{series.unit}</span>
              </p>
              <p className="font-mono text-caption tabular-nums text-muted-foreground">峰值 {formatValue(peak)}</p>
            </div>
          )
        })}
      </div>
      <canvas ref={canvasRef} className="h-[260px] w-full" aria-label="速度、加速度与 Jerk 实时曲线" />
      <p className="text-caption text-muted-foreground">曲线由关节角差分得到，含轻量低通；按 1–6 切换轴。</p>
    </div>
  )
}

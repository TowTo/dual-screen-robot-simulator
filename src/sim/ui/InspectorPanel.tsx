import { useState } from 'react'
import { Activity, Camera, Crosshair, Gauge, RotateCcw, ScanEye, X } from 'lucide-react'

import type { RobotController, UiSnapshot } from '@/sim/control'
import type { Selection } from '@/sim/interaction'
import { MODE_LABEL } from '@/sim/config'
import { cn } from '@/shared/lib/cn'
import { Btn, KV, Meter, Panel } from './primitives'
import { MotionScope } from './MotionScope'

const LOG_TONE = {
  info: 'text-muted-foreground',
  warn: 'text-warning',
  error: 'text-danger',
} as const

export function ObjectPanel({
  snapshot,
  selection,
  onFocus,
  onClearSelection,
  onResetView,
  onTopView,
}: {
  snapshot: UiSnapshot
  selection: Selection | null
  onFocus: () => void
  onClearSelection: () => void
  onResetView: () => void
  onTopView: () => void
}) {
  const piece = selection ? snapshot.pieces.find((item) => item.id === selection.info.id) : undefined
  const pieceStateLabel = piece
    ? {
        bin: '料盘待取',
        station: '工位就位',
        tray: '成品托盘',
        held: '夹持中',
        falling: '自由落体',
        settled: '已落位',
        buffer: '台面缓冲区',
      }[piece.state]
    : ''
  return (
    <Panel
      title="对象属性"
      icon={<ScanEye className="size-4 text-primary" />}
      bodyClassName="space-y-2"
      actions={<span className="font-mono text-caption text-muted-foreground">{selection ? '已选中' : '未选中'}</span>}
    >
      {selection ? (
        <>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-body font-semibold text-foreground">{selection.info.label}</p>
              <p className="mt-0.5 text-caption text-muted-foreground">{selection.info.meta}</p>
            </div>
            <button
              type="button"
              aria-label="取消选中"
              onClick={onClearSelection}
              className="flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
          {piece && (
            <div className="rounded-sm border border-border bg-surface px-2 py-1.5">
              <div className="flex items-center justify-between text-caption">
                <span className="text-muted-foreground">物理状态</span>
                <span
                  className={cn(
                    'rounded-full border px-1.5 py-0.5 font-medium',
                    piece.state === 'held' && 'border-primary/40 bg-primary/10 text-primary',
                    piece.state === 'falling' && 'border-warning/40 bg-warning/10 text-warning',
                    piece.state === 'tray' && 'border-success/40 bg-success/10 text-success',
                    piece.state === 'buffer' && 'border-warning/40 bg-warning/10 text-warning',
                    (piece.state === 'bin' || piece.state === 'station' || piece.state === 'settled') &&
                      'border-border bg-muted text-muted-foreground',
                  )}
                >
                  {pieceStateLabel}
                </span>
              </div>
              <div className="mt-1 grid grid-cols-3 gap-1 font-mono text-caption tabular-nums text-muted-foreground">
                <span>{piece.mass.toFixed(2)} kg</span>
                <span>μ {piece.friction.toFixed(2)}</span>
                <span>e {piece.restitution.toFixed(2)}</span>
              </div>
              <p className="mt-0.5 text-caption text-muted-foreground">
                碰撞接触 {piece.collisions} 次 · 夹持判定不隔空吸附
              </p>
            </div>
          )}
          <Btn size="sm" variant="primary" className="w-full" onClick={onFocus}>
            <Crosshair className="size-3.5" /> 聚焦到该部件
          </Btn>
        </>
      ) : (
        <p className="rounded-sm border border-dashed border-border px-2 py-2.5 text-caption text-muted-foreground">
          在上方场景中点击机械臂、料盘、工位、托盘等部件查看属性。
        </p>
      )}

      <div className="grid grid-cols-3 gap-1">
        {(['x', 'y', 'z'] as const).map((axis) => (
          <div key={axis} className="rounded-sm border border-border bg-surface px-1.5 py-1">
            <p className="text-caption uppercase text-muted-foreground">TCP {axis}</p>
            <p className="font-mono text-caption tabular-nums text-foreground">{snapshot.tcp[axis].toFixed(3)}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-1">
        <Btn size="sm" onClick={onResetView}>
          <RotateCcw className="size-3.5" /> 复位视角
        </Btn>
        <Btn size="sm" onClick={onTopView}>
          <Camera className="size-3.5" /> 俯视
        </Btn>
      </div>
    </Panel>
  )
}

export function StatusPanel({ snapshot }: { snapshot: UiSnapshot }) {
  const progress = snapshot.steps.length === 0 ? 0 : Math.min(snapshot.pc, snapshot.steps.length) / snapshot.steps.length
  return (
    <Panel title="运行状态" icon={<Gauge className="size-4 text-primary" />} bodyClassName="space-y-1.5">
      <div className="flex items-center justify-between text-caption">
        <span className="text-muted-foreground">指令进度</span>
        <span className="font-mono tabular-nums">
          {snapshot.status === 'IDLE' ? '—' : `${Math.min(snapshot.pc + 1, snapshot.steps.length)} / ${snapshot.steps.length}`}
        </span>
      </div>
      <Meter value={progress} tone={snapshot.status === 'ERROR' ? 'danger' : 'primary'} />
      <div className="grid grid-cols-3 gap-1">
        <KV label="模式" value={MODE_LABEL[snapshot.mode]} mono={false} />
        <KV label="整段" value={`${snapshot.runCount}/${snapshot.loopTarget}`} />
        <KV label="循环" value={snapshot.cycleCount} />
        <KV label="成品" value={`${snapshot.piecesDone} 件`} />
        <KV label="当前节拍" value={`${Math.max(0, snapshot.currentCycle).toFixed(1)}s`} />
        <KV label="上次节拍" value={snapshot.lastCycle > 0 ? `${snapshot.lastCycle.toFixed(1)}s` : '—'} />
      </div>
    </Panel>
  )
}

export function MonitorPanel({
  controller,
  snapshot,
  activeAxis,
  onAxisChange,
  className,
}: {
  controller: RobotController
  snapshot: UiSnapshot
  activeAxis: number
  onAxisChange?: (axis: number) => void
  className?: string
}) {
  const [tab, setTab] = useState<'scope' | 'log'>('scope')
  return (
    <Panel
      title="运行监视"
      icon={<Activity className="size-4 text-primary" />}
      className={cn('min-h-0 flex-1', className)}
      bodyClassName="p-2"
      actions={
        <div className="flex items-center rounded-sm border border-border bg-muted p-0.5">
          <button
            type="button"
            onClick={() => setTab('scope')}
            className={cn(
              'h-5 rounded-sm px-1.5 text-caption transition-colors',
              tab === 'scope' ? 'bg-surface text-foreground shadow-sm' : 'text-muted-foreground',
            )}
          >
            曲线
          </button>
          <button
            type="button"
            onClick={() => setTab('log')}
            className={cn(
              'h-5 rounded-sm px-1.5 text-caption transition-colors',
              tab === 'log' ? 'bg-surface text-foreground shadow-sm' : 'text-muted-foreground',
            )}
          >
            日志 {snapshot.logs.length}
          </button>
        </div>
      }
    >
      {tab === 'scope' ? (
        <div key="scope" className="animate-fade-in">
          <MotionScope controller={controller} activeAxis={activeAxis} onAxisChange={onAxisChange} />
        </div>
      ) : (
        <div key="log" className="animate-fade-in space-y-0.5">
          {snapshot.logs.map((entry) => (
            <div key={entry.id} className="flex items-start gap-1.5 rounded-sm px-1 py-0.5 hover:bg-accent/60">
              <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">{entry.time}</span>
              <span className={cn('min-w-0 break-words text-caption', LOG_TONE[entry.level])}>{entry.text}</span>
            </div>
          ))}
          {snapshot.logs.length === 0 && (
            <p className="px-1 py-2 text-caption text-muted-foreground">运行程序后，指令会按顺序记录在这里。</p>
          )}
        </div>
      )}
    </Panel>
  )
}

export function InspectorPanel(props: {
  controller: RobotController
  snapshot: UiSnapshot
  activeAxis: number
  selection: Selection | null
  onFocus: () => void
  onClearSelection: () => void
  onResetView: () => void
  onTopView: () => void
}) {
  return (
    <div className="space-y-2.5">
      <ObjectPanel
        snapshot={props.snapshot}
        selection={props.selection}
        onFocus={props.onFocus}
        onClearSelection={props.onClearSelection}
        onResetView={props.onResetView}
        onTopView={props.onTopView}
      />
      <StatusPanel snapshot={props.snapshot} />
      <MonitorPanel
        controller={props.controller}
        snapshot={props.snapshot}
        activeAxis={props.activeAxis}
        className="flex-none"
      />
    </div>
  )
}

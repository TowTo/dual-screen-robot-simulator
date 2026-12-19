import { CircleStop, Pause, Play, PlayCircle, RotateCcw, StepForward, Timer } from 'lucide-react'

import type { RobotController, UiSnapshot } from '@/sim/control'
import { cn } from '@/shared/lib/cn'
import { AnimatedNumber } from '@/shared/lib/motion'
import { Btn, Meter, StatusBadge, Stepper } from './primitives'

export function RunBar({
  controller,
  snapshot,
  compact = false,
}: {
  controller: RobotController
  snapshot: UiSnapshot
  compact?: boolean
}) {
  const running = snapshot.status === 'RUNNING'
  const paused = snapshot.status === 'PAUSED'
  const canRun = snapshot.issues.length === 0 && snapshot.status !== 'ESTOP' && snapshot.steps.length > 0
  const slow = snapshot.playbackScale < 0.9
  const progress = snapshot.steps.length === 0 ? 0 : Math.min(snapshot.pc, snapshot.steps.length) / snapshot.steps.length

  return (
    <div
      className={cn(
        'pointer-events-auto flex items-center rounded-lg border border-border bg-surface/95 shadow-lg backdrop-blur-md',
        compact ? 'flex-nowrap gap-1 px-1.5 py-0.5' : 'flex-wrap gap-x-2 gap-y-1.5 px-2.5 py-1.5',
      )}
    >
      <div className="flex items-center gap-1.5">
        <StatusBadge status={snapshot.status} pulse={running} />
        <span
          className={cn(
            'font-mono text-caption tabular-nums text-muted-foreground',
            compact ? 'hidden xl:inline' : 'hidden sm:inline',
          )}
        >
          {snapshot.steps.length === 0 ? '无程序' : `${Math.min(snapshot.pc + 1, snapshot.steps.length)}/${snapshot.steps.length}`}
        </span>
        <span className={cn('ml-1 text-caption text-muted-foreground', compact ? 'hidden' : 'lg:hidden')}>
          成品 <AnimatedNumber value={snapshot.piecesDone} />
        </span>
      </div>

      {!compact && (
        <div className="hidden w-16 md:block">
          <Meter value={progress} active={running} tone={snapshot.status === 'ERROR' ? 'danger' : running ? 'success' : 'primary'} />
        </div>
      )}

      <div className="flex items-center gap-1">
        {running ? (
          <Btn size="sm" variant="primary" data-tour="pause" onClick={() => controller.pause()} title="暂停">
            <Pause className="size-3.5" /> <span className={compact ? 'hidden xl:inline' : ''}>暂停</span>
          </Btn>
        ) : paused ? (
          <Btn size="sm" variant="primary" data-tour="pause" onClick={() => controller.resume()} title="继续">
            <Play className="size-3.5" /> <span className={compact ? 'hidden xl:inline' : ''}>继续</span>
          </Btn>
        ) : (
          <Btn size="sm" variant="primary" magnetic data-tour="start" onClick={() => controller.start()} disabled={!canRun} title="开始">
            <Play className="size-3.5" /> <span className={compact ? 'hidden xl:inline' : ''}>开始</span>
          </Btn>
        )}
        <Btn size="sm" onClick={() => controller.stepOnce()} disabled={snapshot.status === 'ESTOP'} title="单步">
          <StepForward className="size-3.5" /> <span className={compact ? 'hidden xl:inline' : 'hidden sm:inline'}>单步</span>
        </Btn>
        <Btn size="sm" onClick={() => controller.stop()} disabled={!(running || paused)} title="停止">
          <CircleStop className="size-3.5" /> <span className={compact ? 'hidden xl:inline' : 'hidden sm:inline'}>停止</span>
        </Btn>
        <Btn size="sm" onClick={() => controller.resetCell()} title="工件回到料仓、清空成品计数">
          <RotateCcw className="size-3.5" />
        </Btn>
        <Btn
          size="sm"
          className={cn(slow && 'border-primary text-primary')}
          onClick={() => controller.setPlaybackScale(slow ? 1 : 0.35)}
          title="慢放 0.35×"
        >
          <Timer className="size-3.5" /> <span className={compact ? 'hidden xl:inline' : 'hidden sm:inline'}>慢放</span>
        </Btn>
      </div>

      {compact ? (
        <span className="ml-1 flex shrink-0 items-center gap-1 text-caption text-muted-foreground">
          <PlayCircle className="size-3" /> <AnimatedNumber value={snapshot.piecesDone} />
        </span>
      ) : (
        <div className="ml-auto hidden items-center gap-2 lg:flex">
          <span className="text-caption text-muted-foreground">整段重复</span>
          <Stepper value={snapshot.loopTarget} min={1} max={9} onChange={(value) => controller.setLoopTarget(value)} />
          <div className="flex items-center gap-2 border-l border-hairline pl-2">
            <span className="text-caption text-muted-foreground">节拍</span>
            <span className="font-mono text-caption tabular-nums text-foreground">
              {snapshot.lastCycle > 0 ? <AnimatedNumber value={snapshot.lastCycle} digits={1} suffix="s" /> : '—'}
            </span>
            <span className="flex items-center gap-1 text-caption text-muted-foreground">
              <PlayCircle className="size-3" /> 成品 <AnimatedNumber value={snapshot.piecesDone} />
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

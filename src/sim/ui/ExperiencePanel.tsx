import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Clapperboard,
  GraduationCap,
  Play,
  RotateCcw,
  Square,
  Trophy,
  X,
} from 'lucide-react'

import type { RobotController, UiSnapshot } from '@/sim/control'
import type { SimMode, SimStatus, TrayModeId, Vec3 } from '@/sim/config'
import { stepSummary } from '@/sim/program'
import { cn } from '@/shared/lib/cn'
import { AnimatedNumber, useCardMotion } from '@/shared/lib/motion'
import { Btn, Meter } from './primitives'

export type ExperienceKind = 'teach' | 'challenge' | 'showcase'

const EXPERIENCE_META: Record<ExperienceKind, { title: string; icon: typeof GraduationCap }> = {
  teach: { title: '教学模式', icon: GraduationCap },
  challenge: { title: '实战模式', icon: Trophy },
  showcase: { title: '场景演示', icon: Clapperboard },
}

function Section({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('rounded-sm border border-border bg-surface px-2 py-1.5', className)}>{children}</div>
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'primary' | 'warning' | 'success' }) {
  return (
    <div className="rounded-sm border border-border bg-muted/40 px-1.5 py-1">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p
        className={cn(
          'font-mono text-body font-semibold tabular-nums',
          tone === 'primary' && 'text-primary',
          tone === 'warning' && 'text-warning',
          tone === 'success' && 'text-success',
          !tone && 'text-foreground',
        )}
      >
        {value}
      </p>
    </div>
  )
}

// ---------------------------------------------------------------- 教学

interface TeachBase {
  tcp: Vec3
  joints: number[]
  points: number
  steps: number
  status: SimStatus
}

interface TeachFlags {
  paused: boolean
  estop: boolean
}

export interface TeachFocus {
  index: number
  title: string
  target?: string
  mode?: SimMode
  mobileTab?: 'control' | 'program' | 'monitor'
  programView?: 'teach' | 'steps'
  compact?: 'teachpad' | 'program' | 'monitor'
}

interface TeachStep {
  title: string
  body: string
  hint: string
  target?: string
  mode?: SimMode
  mobileTab?: 'control' | 'program' | 'monitor'
  programView?: 'teach' | 'steps'
  compact?: 'teachpad' | 'program' | 'monitor'
  check?: (snapshot: UiSnapshot, base: TeachBase, flags: TeachFlags) => boolean
}

const TEACH_STEPS: TeachStep[] = [
  {
    title: '认识工作区',
    body: '上方是 3D 装配单元，下方左侧是示教台。教学会自动切到对应画面，只保留这一步要用的区域。',
    hint: '点“下一步”，教学会打开手动控制画面。',
    mode: 'manual',
    mobileTab: 'control',
    compact: 'teachpad',
  },
  {
    title: '摇杆点动 TCP',
    body: '拖动高亮的圆形摇杆，TCP 会沿拖动方向移动；松手后摇杆自动回中。',
    hint: '任意方向拖动一小段，检测到 TCP 位移后自动进入下一步。',
    target: 'joystick',
    mode: 'manual',
    mobileTab: 'control',
    compact: 'teachpad',
    check: (snapshot, base) =>
      Math.hypot(snapshot.tcp.x - base.tcp.x, snapshot.tcp.y - base.tcp.y, snapshot.tcp.z - base.tcp.z) > 0.04,
  },
  {
    title: '关节模式精确摆姿态',
    body: '点高亮的“关节”，用两个摇杆分别选轴并推动旋转，可同时控制两个不同关节；需要精细对位时展开“精确微调”拖滑杆或长按 − / +。角度实时显示，接近限位会变橙。',
    hint: '切到关节模式即算完成，可以继续微调。',
    target: 'joint-toggle',
    mode: 'manual',
    mobileTab: 'control',
    compact: 'teachpad',
    check: (snapshot) => snapshot.jogMode === 'joint',
  },
  {
    title: '记录一个点位',
    body: '摆好姿态后点高亮的“记录当前姿态”，会生成 P1…Pn。点位库里的“复现”可以按关节插值回到该点位。',
    hint: '点位保存六个关节角，TCP 由正运动学计算。',
    target: 'record',
    mode: 'manual',
    mobileTab: 'control',
    compact: 'teachpad',
    check: (snapshot, base) => snapshot.points.length > base.points,
  },
  {
    title: '添加一条 MOVJ',
    body: '教学会自动切到编程界面。点高亮的“MOVJ”，新增一条关节运动指令，再选择目标点位。',
    hint: 'MOVJ 走关节插值；MOVL 走 TCP 直线。点位库在“示教”子页。',
    target: 'add-movj',
    mode: 'program',
    mobileTab: 'program',
    programView: 'steps',
    compact: 'program',
    check: (snapshot, base) => snapshot.steps.length > base.steps,
  },
  {
    title: '启动自动运行',
    body: '教学会切到自动画面。点高亮的“开始”，运行条显示总进度、节拍与成品数。',
    hint: '运行中会逐条高亮当前指令，日志按执行顺序记录。',
    target: 'start',
    mode: 'auto',
    mobileTab: 'monitor',
    compact: 'monitor',
    check: (snapshot) => snapshot.status === 'RUNNING' || snapshot.status === 'DONE',
  },
  {
    title: '暂停与继续',
    body: '点高亮的“暂停”，机械臂和计时冻结；按钮会变成“继续”，再点一次从当前进度接着走。',
    hint: '暂停时手动示教会被锁定，姿态不会跳变。',
    target: 'pause',
    mode: 'auto',
    mobileTab: 'monitor',
    compact: 'monitor',
    check: (snapshot, _base, flags) => flags.paused && snapshot.status === 'RUNNING',
  },
  {
    title: '急停与解除',
    body: '点右上角高亮的“急停”，所有动作立即停止；按钮变成“解除急停”，再点一次回到待机。',
    hint: '急停优先级高于所有模式，急停中程序不能启动。',
    target: 'estop',
    mode: 'auto',
    mobileTab: 'monitor',
    compact: 'monitor',
    check: (snapshot, _base, flags) => flags.estop && snapshot.status === 'IDLE',
  },
]

function TeachFlowBody({
  snapshot,
  onFocus,
  onExit,
}: {
  snapshot: UiSnapshot
  onFocus: (focus: TeachFocus | null) => void
  onExit: () => void
}) {
  const [step, setStep] = useState(0)
  const [finished, setFinished] = useState(false)
  const [advancing, setAdvancing] = useState(false)
  const base = useRef<TeachBase | null>(null)
  const flags = useRef<TeachFlags>({ paused: false, estop: false })
  const timer = useRef<number | null>(null)

  useEffect(() => {
    base.current = {
      tcp: { ...snapshot.tcp },
      joints: [...snapshot.jointsDeg],
      points: snapshot.points.length,
      steps: snapshot.steps.length,
      status: snapshot.status,
    }
    flags.current = { paused: false, estop: false }
    const spec = TEACH_STEPS[step]
    onFocus({
      index: step,
      title: spec.title,
      target: spec.target,
      mode: spec.mode,
      mobileTab: spec.mobileTab,
      programView: spec.programView,
      compact: spec.compact,
    })
    // 进入新步骤时重置检测基线
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  useEffect(() => {
    if (finished || !base.current) return
    if (snapshot.status === 'PAUSED') flags.current.paused = true
    if (snapshot.status === 'ESTOP') flags.current.estop = true
    const spec = TEACH_STEPS[step]
    if (!spec.check || advancing) return
    if (!spec.check(snapshot, base.current, flags.current)) return
    setAdvancing(true)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      if (step >= TEACH_STEPS.length - 1) setFinished(true)
      else setStep((value) => value + 1)
      setAdvancing(false)
      timer.current = null
    }, 650)
  }, [snapshot, step, finished, advancing])

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current)
    },
    [],
  )

  useEffect(() => {
    if (finished) onFocus(null)
    // 教学完成后清空高亮与精简布局，恢复完整界面
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished])

  const advance = () => {
    if (finished) return
    if (step >= TEACH_STEPS.length - 1) setFinished(true)
    else setStep((value) => value + 1)
    setAdvancing(false)
  }

  const restart = () => {
    setStep(0)
    setFinished(false)
    setAdvancing(false)
    base.current = null
  }

  if (finished) {
    return (
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-success/10 text-success">
          <Check className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-caption font-semibold text-foreground">教学完成 · {TEACH_STEPS.length}/{TEACH_STEPS.length}</p>
          <p className="truncate text-caption text-muted-foreground">示教、点位、编程、自动运行与安全操作全部完成</p>
        </div>
        <Btn size="sm" className="shrink-0" onClick={restart}>
          <RotateCcw className="size-3.5" /> <span className="hidden sm:inline">重新教学</span>
        </Btn>
        <button
          type="button"
          aria-label="退出教学"
          onClick={onExit}
          className="flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
    )
  }

  const spec = TEACH_STEPS[step]
  return (
    <div className="space-y-1 px-2.5 py-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="shrink-0 font-mono text-caption text-primary">
          {step + 1}/{TEACH_STEPS.length}
        </span>
        <span className="shrink-0 text-caption font-semibold text-foreground">{spec.title}</span>
        <span className="order-last w-full truncate text-caption text-muted-foreground sm:order-none sm:w-auto sm:min-w-0 sm:flex-1">{spec.body}</span>
        {advancing && <span className="shrink-0 text-caption text-success">已检测到操作</span>}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Btn
            size="sm"
            onClick={() => setStep((value) => Math.max(0, value - 1))}
            disabled={step === 0}
            title="上一步"
          >
            <ChevronLeft className="size-3.5" />
            <span className="hidden sm:inline">上一步</span>
          </Btn>
          <Btn size="sm" variant="primary" magnetic onClick={advance}>
            下一步
          </Btn>
          <button
            type="button"
            aria-label="退出教学"
            onClick={onExit}
            className="flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>
      <Meter value={(step + 1) / TEACH_STEPS.length} active tone="primary" />
    </div>
  )
}

export function TeachDock({
  controller,
  onFocus,
  onExit,
}: {
  controller: RobotController
  onFocus: (focus: TeachFocus | null) => void
  onExit: () => void
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  return (
    <div className="shrink-0 border-b border-border bg-surface">
      <TeachFlowBody snapshot={snapshot} onFocus={onFocus} onExit={onExit} />
    </div>
  )
}

// ---------------------------------------------------------------- 实战

interface ChallengeResult {
  score: number
  grade: string
  seconds: number
  pieces: number
  collisions: number
  empty: number
  completed: boolean
}

function ChallengeFlow({ controller, snapshot }: { controller: RobotController; snapshot: UiSnapshot }) {
  const [phase, setPhase] = useState<'idle' | 'running' | 'done'>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [result, setResult] = useState<ChallengeResult | null>(null)
  const startedAt = useRef(0)
  const baselineLogId = useRef(0)
  const backup = useRef<string | null>(null)
  const backupTray = useRef<TrayModeId | null>(null)

  const stats = useMemo(() => {
    const logs = snapshot.logs.filter((entry) => entry.id > baselineLogId.current)
    return {
      collisions: logs.filter((entry) => entry.text.includes('碰撞：')).length,
      empty: logs.filter((entry) => entry.text.includes('空抓')).length,
    }
  }, [snapshot.logs])

  useEffect(() => {
    if (phase !== 'running') return
    const id = window.setInterval(() => setElapsed((performance.now() - startedAt.current) / 1000), 200)
    return () => window.clearInterval(id)
  }, [phase])

  const finish = (completed: boolean) => {
    const seconds = (performance.now() - startedAt.current) / 1000
    const pieces = controller.getSnapshot().piecesDone
    const logs = controller.getSnapshot().logs.filter((entry) => entry.id > baselineLogId.current)
    const collisions = logs.filter((entry) => entry.text.includes('碰撞：')).length
    const empty = logs.filter((entry) => entry.text.includes('空抓')).length
    const score = Math.max(
      0,
      Math.round(100 + pieces * 15 - Math.max(0, seconds - 35) * 2 - collisions * 4 - empty * 8),
    )
    const grade = !completed ? 'C' : score >= 125 ? 'S' : score >= 100 ? 'A' : score >= 75 ? 'B' : 'C'
    setResult({ score, grade, seconds, pieces, collisions, empty, completed })
    setElapsed(seconds)
    setPhase('done')
    controller.stop()
  }

  useEffect(() => {
    if (phase !== 'running') return
    if (snapshot.status === 'DONE' || snapshot.status === 'ERROR') {
      finish(snapshot.status === 'DONE')
    } else if (elapsed > 90) {
      finish(false)
    } else if (snapshot.status === 'IDLE' && elapsed > 1.5) {
      finish(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.status, elapsed, phase])

  useEffect(
    () => () => {
      controller.stop()
      if (backup.current) {
        controller.importProgram(backup.current)
        backup.current = null
      }
      if (backupTray.current) {
        controller.setTrayMode(backupTray.current)
        backupTray.current = null
      }
    },
    [controller],
  )

  const start = () => {
    if (!backup.current) backup.current = controller.exportProgram()
    if (!backupTray.current) backupTray.current = snapshot.trayMode
    controller.stop()
    controller.setTrayMode('row3')
    controller.resetCell()
    controller.resetProgram()
    controller.setMode('auto')
    controller.setPlaybackScale(1)
    baselineLogId.current = controller.getSnapshot().logs[0]?.id ?? 0
    startedAt.current = performance.now()
    setElapsed(0)
    setResult(null)
    setPhase('running')
    controller.start()
  }

  const liveScore = Math.max(
    0,
    Math.round(100 + snapshot.piecesDone * 15 - Math.max(0, elapsed - 35) * 2 - stats.collisions * 4 - stats.empty * 8),
  )

  return (
    <div className="space-y-2">
      <Section>
        <p className="text-body font-semibold text-foreground">90 秒装配挑战</p>
        <p className="mt-1 text-caption text-muted-foreground">
          使用默认演示完成 3 件成品。基准 100 分，每件 +15；超过 35 秒每秒 −2；每次碰撞 −4，空抓 −8。
        </p>
      </Section>

      <div className="grid grid-cols-2 gap-1">
        <Stat label="用时" value={`${elapsed.toFixed(1)} s`} tone={elapsed > 75 ? 'warning' : undefined} />
        <Stat label="成品" value={`${snapshot.piecesDone} / 3`} tone="success" />
        <Stat label="异常碰撞" value={`${stats.collisions}`} tone={stats.collisions > 0 ? 'warning' : undefined} />
        <Stat label="空抓" value={`${stats.empty}`} tone={stats.empty > 0 ? 'warning' : undefined} />
      </div>
      <Meter value={snapshot.piecesDone / 3} active={phase === 'running'} tone="success" />
      <div className="flex items-center justify-between text-caption">
        <span className="text-muted-foreground">实时得分</span>
        <span className="font-mono text-body font-semibold text-primary">
          <AnimatedNumber value={liveScore} />
        </span>
      </div>

      {result && (
        <Section
          className={cn(
            'space-y-1',
            result.grade === 'S' || result.grade === 'A'
              ? 'border-success/40 bg-success/5'
              : result.grade === 'B'
                ? 'border-primary/30 bg-primary/5'
                : 'border-warning/40 bg-warning/5',
          )}
        >
          <div className="flex items-center gap-3">
            <ScoreRing value={result.score} max={150} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between">
                <span className="text-caption text-muted-foreground">挑战结果</span>
                <span
                  className={cn(
                    'font-mono text-title font-semibold',
                    result.grade === 'S' || result.grade === 'A'
                      ? 'text-success'
                      : result.grade === 'B'
                        ? 'text-primary'
                        : 'text-warning',
                  )}
                >
                  {result.grade}
                </span>
              </div>
              <p className="font-mono text-body text-foreground">
                <AnimatedNumber value={result.score} /> 分 · {result.seconds.toFixed(1)} s
              </p>
              <p className="text-caption text-muted-foreground">成品 {result.pieces} 件</p>
              <p className="text-caption text-muted-foreground">
                碰撞 {result.collisions} 次 · 空抓 {result.empty} 次
                {!result.completed && ' · 未完成'}
              </p>
            </div>
          </div>
        </Section>
      )}

      {phase === 'running' && (
        <Btn size="sm" variant="danger" className="w-full" onClick={() => finish(false)}>
          <Square className="size-3.5" /> 放弃挑战
        </Btn>
      )}
      {phase !== 'running' && (
        <Btn size="sm" variant="primary" magnetic className="w-full" onClick={start}>
          <Play className="size-3.5" /> {phase === 'done' ? '再来一次' : '开始挑战'}
        </Btn>
      )}

    </div>
  )
}

// ---------------------------------------------------------------- 场景演示

interface ShowcaseScene {
  id: string
  title: string
  body: string
  scale: number
  step: boolean
}

function ScoreRing({ value, max }: { value: number; max: number }) {
  const radius = 26
  const circumference = 2 * Math.PI * radius
  const ratio = Math.max(0, Math.min(1, value / max))
  const strong = ratio >= 0.9
  return (
    <div className="relative size-16 shrink-0">
      <svg viewBox="0 0 64 64" className="size-16 -rotate-90">
        <circle cx="32" cy="32" r={radius} fill="none" strokeWidth="6" style={{ stroke: 'rgb(var(--muted))' }} />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
          style={{ stroke: strong ? 'rgb(var(--success))' : 'rgb(var(--primary))', transition: 'stroke-dashoffset 1s var(--motion-ease-out)' }}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-mono text-caption font-semibold text-foreground">
        {Math.round(value)}
      </span>
    </div>
  )
}

function SceneCard({ scene, index, onPlay }: { scene: ShowcaseScene; index: number; onPlay: () => void }) {
  const ref = useCardMotion<HTMLDivElement>()
  return (
    <div
      ref={ref}
      style={{ animationDelay: `${index * 40}ms` }}
      className="motion-card motion-spotlight motion-rise rounded-sm border border-border bg-surface px-2 py-1.5 transition-colors hover:border-primary/40"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-body font-semibold text-foreground">{scene.title}</p>
          <p className="mt-0.5 text-caption text-muted-foreground">{scene.body}</p>
        </div>
        <Btn size="sm" variant="primary" magnetic className="shrink-0" onClick={onPlay}>
          <Play className="size-3.5" /> 播放
        </Btn>
      </div>
    </div>
  )
}

const SCENES: ShowcaseScene[] = [
  {
    id: 'standard',
    title: '标准装配',
    body: '1×3 来料，取料 → 工位压合 → 成品入托，正常节拍。',
    scale: 1,
    step: false,
  },
  {
    id: 'slow',
    title: '慢动作拆解',
    body: '0.35× 播放，观察夹爪吸附、抬起、放置与碰撞回弹。',
    scale: 0.35,
    step: false,
  },
  {
    id: 'step',
    title: '逐条指令讲解',
    body: '每条指令执行后暂停 1.7 秒，配合下方字幕讲解。',
    scale: 1,
    step: true,
  },
]

function ShowcaseFlow({ controller, snapshot }: { controller: RobotController; snapshot: UiSnapshot }) {
  const [playing, setPlaying] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  const backup = useRef<string | null>(null)
  const backupTray = useRef<TrayModeId | null>(null)

  const clearTimer = () => {
    if (timer.current) {
      window.clearInterval(timer.current)
      timer.current = null
    }
  }

  useEffect(
    () => () => {
      clearTimer()
      controller.stop()
      if (backup.current) {
        controller.importProgram(backup.current)
        backup.current = null
      }
      if (backupTray.current) {
        controller.setTrayMode(backupTray.current)
        backupTray.current = null
      }
    },
    [controller],
  )

  useEffect(() => {
    if (playing && snapshot.status === 'DONE') clearTimer()
  }, [playing, snapshot.status])

  const play = (scene: ShowcaseScene) => {
    clearTimer()
    if (!backup.current) backup.current = controller.exportProgram()
    if (!backupTray.current) backupTray.current = snapshot.trayMode
    controller.stop()
    controller.setTrayMode('row3')
    controller.resetCell()
    controller.resetProgram()
    controller.setMode('auto')
    controller.setPlaybackScale(scene.scale)
    setPlaying(scene.id)
    if (scene.step) {
      controller.stepOnce()
      timer.current = window.setInterval(() => {
        if (controller.getSnapshot().status === 'PAUSED') controller.stepOnce()
      }, 1700)
    } else {
      controller.start()
    }
  }

  const stop = () => {
    clearTimer()
    controller.stop()
    setPlaying(null)
  }

  const active = SCENES.find((scene) => scene.id === playing) ?? null
  const currentStep = snapshot.steps[snapshot.pc]
  const currentLabel = currentStep ? stepSummary(currentStep, snapshot.points) : '—'

  return (
    <div className="space-y-2">
      {!active && (
        <div className="space-y-1.5">
          {SCENES.map((scene, index) => (
            <SceneCard key={scene.id} scene={scene} index={index} onPlay={() => play(scene)} />
          ))}
          <p className="text-caption text-muted-foreground">播放前会复位工件并载入默认演示，退出时恢复你原来的程序。</p>
        </div>
      )}

      {active && (
        <div className="space-y-2">
          <Section className="border-primary/30 bg-primary/5">
            <div className="flex items-center justify-between">
              <p className="text-body font-semibold text-foreground">{active.title}</p>
              <span className="font-mono text-caption text-primary">{active.scale.toFixed(2)}×</span>
            </div>
            <p className="mt-0.5 text-caption text-muted-foreground">{active.body}</p>
          </Section>

          <div className="flex items-center justify-between text-caption">
            <span className="text-muted-foreground">当前指令</span>
            <span className="font-mono text-foreground">
              {snapshot.status === 'DONE' ? '演示完成' : `${snapshot.pc + 1} / ${snapshot.steps.length}`}
            </span>
          </div>
          <Meter
            value={snapshot.steps.length ? snapshot.pc / snapshot.steps.length : 0}
            active={snapshot.status === 'RUNNING' || snapshot.status === 'PAUSED'}
            tone="primary"
          />
          <Section className="min-h-[54px]">
            <p className="text-caption text-muted-foreground">字幕</p>
            <p className="mt-0.5 text-body font-medium text-foreground">
              {currentStep ? `${currentStep.kind} · ${currentLabel}` : snapshot.status === 'DONE' ? '全部指令执行完毕' : '准备中…'}
            </p>
          </Section>

          <div className="flex gap-1">
            <Btn size="sm" variant="danger" className="flex-1" onClick={stop}>
              <Square className="size-3.5" /> 停止
            </Btn>
            <Btn size="sm" className="flex-1" onClick={() => play(active)}>
              <RotateCcw className="size-3.5" /> 重播
            </Btn>
          </div>
          <p className="text-caption text-muted-foreground">场景演示会临时使用默认程序，退出体验时自动恢复原程序。</p>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- 面板

export function ExperiencePanel({
  controller,
  experience,
  onClose,
}: {
  controller: RobotController
  experience: ExperienceKind
  onClose: () => void
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const [collapsed, setCollapsed] = useState(false)
  if (experience === 'teach') return null
  const meta = EXPERIENCE_META[experience]
  const Icon = meta.icon

  return (
    <aside
      className={cn(
        'motion-pop pointer-events-auto absolute z-20 flex flex-col overflow-hidden rounded-md border border-border bg-surface/95 shadow-lg backdrop-blur-md',
        'max-lg:inset-x-3 max-lg:top-auto max-lg:bottom-16 lg:right-3 lg:top-[64px] lg:w-[360px]',
        collapsed ? 'max-lg:h-10 lg:h-10' : 'max-lg:h-[178px] lg:h-[calc(50%-72px)]',
      )}
    >
      <div className="motion-aurora" aria-hidden />
      <header className="relative z-10 flex h-10 shrink-0 items-center gap-1.5 border-b border-hairline px-2">
        <Icon className="size-4 text-primary" />
        <span className="whitespace-nowrap text-caption font-semibold text-foreground">{meta.title}</span>
        <button
          type="button"
          aria-label={collapsed ? '展开面板' : '收起面板'}
          onClick={() => setCollapsed((value) => !value)}
          className="ml-auto flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <ChevronDown className={cn('size-3.5 transition-transform', collapsed ? '-rotate-90' : '')} />
        </button>
        <button
          type="button"
          aria-label="退出体验"
          onClick={onClose}
          className="flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </header>
      {!collapsed && (
        <div className="relative z-10 min-h-0 flex-1 overflow-y-auto scroll-y p-2">
          {experience === 'challenge' && <ChallengeFlow controller={controller} snapshot={snapshot} />}
          {experience === 'showcase' && <ShowcaseFlow controller={controller} snapshot={snapshot} />}
        </div>
      )}
    </aside>
  )
}

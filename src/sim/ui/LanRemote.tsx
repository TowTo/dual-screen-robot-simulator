import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertOctagon,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Download,
  Grip,
  ListChecks,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  RotateCw,
  Shield,
  Square,
  StepForward,
  Timer,
  Trash2,
  Upload,
  WifiOff,
} from 'lucide-react'

import type { LanOp, LanStateData, LanStepPatch } from '@/sim/net/lan'
import { DEG, JOINTS } from '@/sim/config'
import { analyzeSingularity, forwardKinematics, nearLimit, solveIk, tcpDistance } from '@/sim/kinematics'
import { cn } from '@/shared/lib/cn'
import { storage } from '@/shared/lib/storage'
import { invokeNative } from '@/shared/bridge'
import { Btn, Segmented, StatusBadge } from './primitives'

type Tab = 'manual' | 'program' | 'auto' | 'monitor'

const TRAYS: Array<{ id: string; label: string }> = [
  { id: 'single', label: '单件' },
  { id: 'row3', label: '1×3' },
  { id: 'grid2', label: '2×2' },
  { id: 'grid6', label: '3×2' },
]

const STEP_LABEL: Record<string, string> = {
  MOVJ: '关节运动',
  MOVL: '直线运动',
  GRIP: '夹爪',
  DELAY: '延时',
  WAIT: '等待 DI',
  LOOP: '循环',
}

type Program = NonNullable<LanStateData['program']>

function clampJoint(index: number, degree: number): number {
  return Math.min(JOINTS[index].max, Math.max(JOINTS[index].min, degree))
}

/** 遥控器：完整操作台（手动 / 程序 / 自动 / 监视），20Hz 推关节目标 */
export function LanRemote({
  state,
  connected,
  deviceName,
  onCmd,
  onOp,
  onEstop,
  onHome,
  onExit,
}: {
  state: LanStateData | null
  connected: boolean
  deviceName: string
  onCmd: (joints: number[], speed: number, ts: number) => void
  onOp: (op: LanOp) => void
  onEstop: () => void
  onHome: () => void
  onExit: () => void
}) {
  const [tab, setTab] = useState<Tab>('manual')
  const [jogMode, setJogMode] = useState<'cartesian' | 'joint'>('cartesian')
  const [selectedJoint, setSelectedJoint] = useState(0)
  const [landscape, setLandscape] = useState(() => storage.get<boolean>('lan.remoteLandscape', false))
  const [speed, setSpeedState] = useState(500)
  const [program, setProgram] = useState<Program | undefined>(undefined)
  const [programPane, setProgramPane] = useState<'points' | 'steps' | 'add'>('points')

  const leftRef = useRef({ x: 0, y: 0 })
  const rightRef = useRef({ x: 0, y: 0 })
  const speedRef = useRef(500)
  const joints = useRef<number[] | null>(null)
  const active = useRef(false)
  const jogModeRef = useRef<'cartesian' | 'joint'>('cartesian')
  const selectedJointRef = useRef(0)
  const speedAdopted = useRef(false)
  const modeAdopted = useRef(false)
  const blockedRef = useRef(false)
  const [blocked, setBlocked] = useState(false)

  const disabled = !connected
  const jogDisabled = disabled || (state?.estop ?? false) || state?.status === 'RUNNING' || state?.status === 'PAUSED'

  const setSpeed = useCallback(
    (next: number) => {
      speedRef.current = next
      setSpeedState(next)
      onOp({ t: 'op', a: 'speed', v: next })
    },
    [onOp],
  )

  const changeJogMode = useCallback(
    (next: 'cartesian' | 'joint') => {
      jogModeRef.current = next
      setJogMode(next)
      leftRef.current = { x: 0, y: 0 }
      rightRef.current = { x: 0, y: 0 }
      onOp({ t: 'op', a: 'jogMode', v: next })
    },
    [onOp],
  )

  const markBlocked = useCallback((next: boolean) => {
    if (blockedRef.current === next) return
    blockedRef.current = next
    setBlocked(next)
  }, [])

  const pickJoint = useCallback((index: number) => {
    selectedJointRef.current = index
    setSelectedJoint(index)
  }, [])

  const setLeft = useCallback((next: { x: number; y: number }) => {
    leftRef.current = next
  }, [])

  const setRight = useCallback((next: { x: number; y: number }) => {
    rightRef.current = next
  }, [])

  // 让遥控器与主机初始状态一致（速度 / 关节模式），只在第一次收到状态时采纳
  useEffect(() => {
    if (!state) return
    if (!speedAdopted.current) {
      speedAdopted.current = true
      const value = Math.round(state.jogSpeed * 1000)
      speedRef.current = value
      setSpeedState(value)
    }
    if (!modeAdopted.current) {
      modeAdopted.current = true
      jogModeRef.current = state.jogMode
      setJogMode(state.jogMode)
    }
  }, [state])

  useEffect(() => {
    if (!state || active.current) return
    joints.current = state.j.map((value) => value * DEG)
  }, [state])

  useEffect(() => {
    if (state?.appearance) document.documentElement.dataset.theme = state.appearance
  }, [state?.appearance])

  useEffect(() => {
    if (state?.program) setProgram(state.program)
  }, [state?.program])

  // 帧发送走 ref：避免每 100ms 状态刷新重建 20Hz 定时器（会打乱节奏、发卡）
  const cmdRef = useRef(onCmd)
  useEffect(() => {
    cmdRef.current = onCmd
  }, [onCmd])

  const send = useCallback((next: number[]) => {
    cmdRef.current(next.map((value) => value / DEG), speedRef.current, Date.now())
  }, [])

  // 20Hz：笛卡尔双杆 / 关节选轴，均按连续量推动
  useEffect(() => {
    if (!connected) return
    let last = performance.now()
    const timer = window.setInterval(() => {
      const current = joints.current
      if (!current) return
      const now = performance.now()
      const dt = Math.min(0.12, (now - last) / 1000)
      last = now
      const left = leftRef.current
      const right = rightRef.current
      const moving = Math.hypot(left.x, left.y) > 0.18 || Math.abs(right.x) > 0.18 || Math.abs(right.y) > 0.18
      active.current = moving
      if (!moving) {
        markBlocked(false)
        return
      }
      const speedMs = speedRef.current / 1000
      const rotSpeed = speedRef.current * 0.16 // 关节模式：1000mm/s ≈ 160°/s
      let next = current
      let changed = false

      // 笛卡尔点动：不可达 / 奇异 / 超速 / 近限位一律拦下，和本地示教台一致
      const moveTo = (target: { x: number; y: number; z: number }): boolean => {
        if (target.y < 0.12 || target.y > 3.1) {
          markBlocked(true)
          return false
        }
        const solution = solveIk(target, next)
        if (!solution) {
          markBlocked(true)
          return false
        }
        const singularity = analyzeSingularity(solution.joints)
        if (singularity.level === 'singular') {
          markBlocked(true)
          return false
        }
        for (let index = 0; index < 6; index += 1) {
          if (Math.abs(solution.joints[index] - next[index]) > JOINTS[index].maxSpeed * DEG * dt * 2.2) {
            markBlocked(true)
            return false
          }
        }
        if (nearLimit(solution.joints, 2.5) !== null) {
          markBlocked(true)
          return false
        }
        if (tcpDistance(forwardKinematics(solution.joints), target) > 0.004) {
          markBlocked(true)
          return false
        }
        next = solution.joints
        return true
      }

      if (jogModeRef.current === 'cartesian') {
        if (Math.hypot(left.x, left.y) > 0.18) {
          const tcp = forwardKinematics(next)
          if (moveTo({ x: tcp.x + left.x * speedMs * dt, y: tcp.y, z: tcp.z + left.y * speedMs * dt })) changed = true
        }
        if (Math.abs(right.y) > 0.18) {
          const tcp = forwardKinematics(next)
          if (moveTo({ x: tcp.x, y: tcp.y - right.y * speedMs * dt, z: tcp.z })) changed = true
        }
        if (Math.abs(right.x) > 0.18) {
          next = [...next]
          next[4] = clampJoint(4, next[4] / DEG + right.x * rotSpeed * 0.6 * dt) * DEG
          changed = true
        }
      } else {
        if (Math.hypot(left.x, left.y) > 0.18) {
          next = [...next]
          if (Math.abs(left.y) > 0.18) {
            const index = selectedJointRef.current
            next[index] = clampJoint(index, next[index] / DEG + left.y * rotSpeed * dt) * DEG
          }
          if (Math.abs(left.x) > 0.18) next[0] = clampJoint(0, next[0] / DEG + left.x * rotSpeed * dt) * DEG
          changed = true
        }
        if (Math.abs(right.y) > 0.18) {
          next = [...next]
          next[4] = clampJoint(4, next[4] / DEG + right.y * rotSpeed * dt) * DEG
          changed = true
        }
        if (Math.abs(right.x) > 0.18) {
          next = [...next]
          next[5] = clampJoint(5, next[5] / DEG + right.x * rotSpeed * dt) * DEG
          changed = true
        }
      }
      if (!changed) return
      markBlocked(false)
      joints.current = next
      send(next)
    }, 50)
    return () => {
      window.clearInterval(timer)
      active.current = false
    }
  }, [connected, send, markBlocked])

  // 页签只是遥控器自己的视图，不改主机模式（避免切页把正在跑的程序停掉）
  const changeTab = useCallback((next: Tab) => {
    setTab(next)
    leftRef.current = { x: 0, y: 0 }
    rightRef.current = { x: 0, y: 0 }
  }, [])

  const stopped = state?.estop ?? false
  const points = program?.points ?? []
  const steps = program?.steps ?? []

  const grid = landscape
    ? 'grid grid-cols-1 content-start items-start gap-2 sm:grid-cols-2'
    : 'flex flex-col gap-2'

  return (
    <div className="flex h-screen-dvh w-full flex-col overflow-hidden bg-background text-foreground">
      <header className="flex items-center gap-2 border-b border-border bg-surface px-3 pb-2 pt-safe-top">
        <div className="flex min-w-0 flex-1 items-center gap-2 py-2">
          <span className={cn('size-2 rounded-full', disabled ? 'bg-danger' : 'bg-success')} />
          <div className="min-w-0">
            <p className="truncate text-body font-semibold leading-tight">{deviceName || '遥控器'}</p>
            <p className="truncate text-caption text-muted-foreground">{connected ? '已直连 · 点对点' : '连接断开'}</p>
          </div>
        </div>
        {state && <StatusBadge status={state.status as never} />}
        <Btn
          size="sm"
          aria-label="切换横竖屏"
          title={landscape ? '切回竖屏布局' : '切换横屏布局'}
          onClick={() => {
            const next = !landscape
            setLandscape(next)
            storage.set('lan.remoteLandscape', next)
            void invokeNative('setScreenOrientation', { orientation: next ? 'landscape' : 'portrait' }).catch(() => {})
          }}
        >
          <RotateCw className="size-3.5" />
        </Btn>
        <Btn size="sm" onClick={onExit}>
          退出
        </Btn>
      </header>

      <div className="shrink-0 px-2.5 pt-2">
        <Segmented
          value={tab}
          onChange={changeTab}
          options={[
            { value: 'manual', label: '手动', icon: <Crosshair className="size-3.5" /> },
            { value: 'program', label: '程序', icon: <ListChecks className="size-3.5" /> },
            { value: 'auto', label: '自动', icon: <Play className="size-3.5" /> },
            { value: 'monitor', label: '监视', icon: <Radio className="size-3.5" /> },
          ]}
        />
      </div>

      <div className={cn('min-h-0 flex-1 overflow-y-auto scroll-y p-2.5', grid)}>
        {disabled && (
          <div className="flex items-center gap-2 rounded-md border border-warning/35 bg-warning/10 px-2.5 py-2 text-caption text-foreground sm:col-span-2">
            <WifiOff className="size-4 shrink-0 text-warning" />
            没有连上主机，控件已置灰。回到配对窗口重新连接。
          </div>
        )}

        {tab === 'manual' && (
          <>
            <div className="flex min-w-0 flex-col gap-2">
              <Segmented
                dense
                value={jogMode}
                onChange={changeJogMode}
                options={[
                  { value: 'cartesian', label: '摇杆' },
                  { value: 'joint', label: '关节' },
                ]}
              />

              {jogMode === 'cartesian' ? (
                <div className="grid grid-cols-2 gap-2">
                  <Pad label="平移 X / Z" disabled={jogDisabled} onChange={setLeft} />
                  <Pad label="升降 / 腕部" disabled={jogDisabled} onChange={setRight} />
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-6 gap-1">
                    {JOINTS.map((joint, index) => (
                      <button
                        key={joint.id}
                        type="button"
                        onClick={() => pickJoint(index)}
                        className={cn(
                          'rounded-sm border py-1 text-caption transition-colors',
                          selectedJoint === index
                            ? 'border-primary bg-primary/15 text-primary'
                            : 'border-border bg-surface text-muted-foreground',
                        )}
                      >
                        {joint.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Pad label="所选轴 / J1" disabled={jogDisabled} onChange={setLeft} />
                    <Pad label="J5 / J6" disabled={jogDisabled} onChange={setRight} />
                  </div>
                  <div className="flex items-center justify-between rounded-md border border-border bg-surface px-2 py-1.5 text-caption">
                    <span className="text-muted-foreground">当前选中</span>
                    <span className="font-mono tabular-nums text-foreground">
                      {JOINTS[selectedJoint].label} · {(state?.j[selectedJoint] ?? 0).toFixed(1)}°
                    </span>
                  </div>
                </>
              )}

              {blocked && (
                <p className="rounded-md border border-warning/40 bg-warning/10 px-2 py-1 text-caption text-warning">
                  该方向不可达或接近奇异点：换个方向，或先用关节模式调整姿态
                </p>
              )}

              <div className="rounded-lg border border-border bg-surface px-2.5 py-2">
                <div className="flex items-center justify-between text-caption">
                  <span className="text-muted-foreground">点动速度</span>
                  <span className="font-mono tabular-nums text-foreground">{speed} mm/s</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={2000}
                  step={50}
                  value={speed}
                  disabled={disabled}
                  onChange={(event) => {
                    const next = Number(event.target.value)
                    speedRef.current = next
                    setSpeedState(next)
                  }}
                  onPointerUp={() => setSpeed(speedRef.current)}
                  onKeyUp={() => setSpeed(speedRef.current)}
                  onBlur={() => setSpeed(speedRef.current)}
                  className="sim-range w-full"
                  aria-label="点动速度"
                />
              </div>
            </div>

            <div className="flex min-w-0 flex-col gap-2">
              <div className="grid grid-cols-2 gap-1.5">
                <Btn size="sm" disabled={disabled} onClick={() => onOp({ t: 'op', a: 'gripper', open: true })}>
                  <Grip className="size-3.5" /> 张开
                </Btn>
                <Btn size="sm" disabled={disabled} onClick={() => onOp({ t: 'op', a: 'gripper', open: false })}>
                  <Grip className="size-3.5" /> 闭合
                </Btn>
                <Btn size="sm" disabled={disabled} onClick={() => onOp({ t: 'op', a: 'home' })}>
                  <RotateCcw className="size-3.5" /> 回零
                </Btn>
                <Btn size="sm" disabled={disabled} onClick={() => onOp({ t: 'op', a: 'safe' })}>
                  <Shield className="size-3.5" /> 安全位
                </Btn>
              </div>

              <div className="rounded-lg border border-border bg-surface px-2.5 py-2">
                <div className="flex items-center gap-2 text-caption">
                  <span className="shrink-0 text-muted-foreground">料盘</span>
                  <select
                    value={state?.trayMode ?? 'row3'}
                    disabled={disabled}
                    onChange={(event) => onOp({ t: 'op', a: 'tray', v: event.target.value })}
                    className="h-7 min-w-0 flex-1 rounded-sm border border-border bg-surface px-1 text-caption text-foreground"
                    aria-label="料盘模式"
                  >
                    {TRAYS.map((tray) => (
                      <option key={tray.id} value={tray.id}>
                        {tray.label}
                      </option>
                    ))}
                  </select>
                  <span className="shrink-0 text-muted-foreground">夹爪 {state && state.gripper < 0.5 ? '闭合' : '张开'}</span>
                </div>
              </div>

              <div className="grid grid-cols-6 gap-1">
                {(state?.j ?? [0, 0, 0, 0, 0, 0]).map((value, index) => (
                  <div key={index} className="rounded-sm border border-border bg-muted/40 px-0.5 py-1 text-center">
                    <button
                      type="button"
                      aria-label={`J${index + 1} 负向`}
                      disabled={disabled}
                      onClick={() => onOp({ t: 'op', a: 'joint', i: index, d: -1 })}
                      className="w-full text-caption text-muted-foreground disabled:opacity-40"
                    >
                      −
                    </button>
                    <p aria-label={`J${index + 1} 角度`} className="font-mono text-[11px] tabular-nums text-foreground">
                      {value.toFixed(0)}°
                    </p>
                    <button
                      type="button"
                      aria-label={`J${index + 1} 正向`}
                      disabled={disabled}
                      onClick={() => onOp({ t: 'op', a: 'joint', i: index, d: 1 })}
                      className="w-full text-caption text-muted-foreground disabled:opacity-40"
                    >
                      +
                    </button>
                    <p className="text-[10px] text-muted-foreground">J{index + 1}</p>
                  </div>
                ))}
              </div>

              <p aria-label="TCP 坐标" className="font-mono text-caption tabular-nums text-muted-foreground">
                TCP {state ? `${state.tcp.x.toFixed(3)} / ${state.tcp.y.toFixed(3)} / ${state.tcp.z.toFixed(3)}` : '—'}
              </p>
            </div>
          </>
        )}

        {tab === 'program' && (
          <>
            <div className="flex min-w-0 flex-col gap-2 sm:col-span-2">
              <div className="grid grid-cols-4 gap-1.5">
                <Btn variant="primary" size="sm" className="col-span-4" disabled={disabled} onClick={() => onOp({ t: 'op', a: 'record' })}>
                  <Plus className="size-3.5" /> 记录当前姿态 · {points.length} 点
                </Btn>
                <ProgramResetButton disabled={disabled} onOp={onOp} />
              </div>
              <Segmented
                dense
                value={programPane}
                onChange={setProgramPane}
                options={[
                  { value: 'points', label: `点位 ${points.length}` },
                  { value: 'steps', label: `指令 ${steps.length}` },
                  { value: 'add', label: '添加指令' },
                ]}
              />
            </div>

            {programPane === 'points' && (
              <div className="flex min-w-0 flex-col sm:col-span-2">
                <div className="rounded-lg border border-border bg-surface">
                  <div className="max-h-[56vh] overflow-y-auto scroll-y p-1">
                    {points.map((point) => (
                      <div key={point.id} className="flex items-center gap-1 rounded-sm px-1 py-1 hover:bg-accent/60">
                        <NameField
                          name={point.name}
                          disabled={disabled}
                          onCommit={(name) => onOp({ t: 'op', a: 'pointRename', id: point.id, name })}
                        />
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => onOp({ t: 'op', a: 'pointPlay', id: point.id })}
                          className="rounded-sm px-1.5 py-0.5 text-caption text-primary disabled:opacity-40"
                        >
                          复现
                        </button>
                        <button
                          type="button"
                          aria-label={`覆盖 ${point.name}`}
                          title="用当前姿态覆盖"
                          disabled={disabled}
                          onClick={() => onOp({ t: 'op', a: 'pointOverwrite', id: point.id })}
                          className="rounded-sm p-1 text-muted-foreground hover:text-foreground disabled:opacity-40"
                        >
                          <Crosshair className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`删除 ${point.name}`}
                          disabled={disabled}
                          onClick={() => onOp({ t: 'op', a: 'pointDelete', id: point.id })}
                          className="rounded-sm p-1 text-muted-foreground hover:text-danger disabled:opacity-40"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ))}
                    {points.length === 0 && <p className="px-2 py-6 text-center text-caption text-muted-foreground">还没有点位：手动摆好姿态后点「记录当前姿态」</p>}
                  </div>
                </div>
              </div>
            )}

            {programPane === 'add' && (
              <div className="flex min-w-0 flex-col gap-2 sm:col-span-2">
                <div className="rounded-lg border border-border bg-surface p-2">
                  <p className="mb-1 text-caption font-semibold">运动指令</p>
                  <div className="flex gap-1.5">
                    <select
                      value=""
                      disabled={disabled}
                      aria-label="选择点位并新增 MOVJ"
                      onChange={(event) => {
                        if (!event.target.value) return
                        onOp({ t: 'op', a: 'stepAdd', kind: 'MOVJ', pointId: event.target.value })
                        event.target.value = ''
                      }}
                      className="h-8 min-w-0 flex-1 rounded-sm border border-border bg-surface px-1 text-caption"
                    >
                      <option value="">MOVJ → 选择点位…</option>
                      {points.map((point) => (
                        <option key={point.id} value={point.id}>
                          {point.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value=""
                      disabled={disabled}
                      aria-label="选择点位并新增 MOVL"
                      onChange={(event) => {
                        if (!event.target.value) return
                        onOp({ t: 'op', a: 'stepAdd', kind: 'MOVL', pointId: event.target.value })
                        event.target.value = ''
                      }}
                      className="h-8 min-w-0 flex-1 rounded-sm border border-border bg-surface px-1 text-caption"
                    >
                      <option value="">MOVL → 选择点位…</option>
                      {points.map((point) => (
                        <option key={point.id} value={point.id}>
                          {point.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <p className="mb-1 mt-2 text-caption font-semibold">动作指令</p>
                  <div className="grid grid-cols-4 gap-1.5">
                    <Btn size="sm" disabled={disabled} onClick={() => onOp({ t: 'op', a: 'stepAdd', kind: 'GRIP' })}>夹爪</Btn>
                    <Btn size="sm" disabled={disabled} onClick={() => onOp({ t: 'op', a: 'stepAdd', kind: 'DELAY' })}>延时</Btn>
                    <Btn size="sm" disabled={disabled} onClick={() => onOp({ t: 'op', a: 'stepAdd', kind: 'WAIT' })}>等待</Btn>
                    <Btn size="sm" disabled={disabled} onClick={() => onOp({ t: 'op', a: 'stepAdd', kind: 'LOOP' })}>循环</Btn>
                  </div>
                  <p className="mt-2 text-caption text-muted-foreground">新指令追加到末尾，参数在「指令」页里改。</p>
                </div>
              </div>
            )}

            {programPane === 'steps' && (
              <div className="flex min-w-0 flex-col gap-2 sm:col-span-2">
                <StepList
                  steps={steps}
                  points={points}
                  pc={state?.pc ?? 0}
                  status={state?.status ?? 'IDLE'}
                  disabled={disabled}
                  onOp={onOp}
                />
              </div>
            )}
          </>
        )}

        {tab === 'auto' && (
          <>
            <div className="rounded-lg border border-border bg-surface p-2.5">
              <div className="grid grid-cols-2 gap-1.5">
                <Btn
                  variant="primary"
                  disabled={disabled || !state || state.estop || state.status === 'RUNNING' || state.status === 'PAUSED' || state.stepCount === 0 || state.issueCount > 0}
                  title={state?.issueCount ? '程序有校验问题，先在「程序」页修好' : undefined}
                  onClick={() => onOp({ t: 'op', a: 'start' })}
                >
                  <Play className="size-4" /> 开始
                </Btn>
                <Btn
                  disabled={disabled || !state || !(state.status === 'RUNNING' || state.status === 'PAUSED')}
                  onClick={() => onOp({ t: 'op', a: state?.status === 'PAUSED' ? 'resume' : 'pause' })}
                >
                  {state?.status === 'PAUSED' ? <Play className="size-4" /> : <Pause className="size-4" />}
                  {state?.status === 'PAUSED' ? '继续' : '暂停'}
                </Btn>
                <Btn disabled={disabled} onClick={() => onOp({ t: 'op', a: 'step' })}>
                  <StepForward className="size-4" /> 单步
                </Btn>
                <Btn disabled={disabled} onClick={() => onOp({ t: 'op', a: 'stop' })}>
                  <Square className="size-4" /> 停止
                </Btn>
                <Btn disabled={disabled} onClick={() => onOp({ t: 'op', a: 'resetCell' })}>
                  <RotateCcw className="size-4" /> 复位单元
                </Btn>
                <Btn
                  disabled={disabled}
                  onClick={() => onOp({ t: 'op', a: 'playback', v: Math.abs((state?.playback ?? 1) - 0.35) < 0.01 ? 1 : 0.35 })}
                >
                  <Timer className="size-4" /> {Math.abs((state?.playback ?? 1) - 0.35) < 0.01 ? '恢复速度' : '慢放 0.35×'}
                </Btn>
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                <span className="shrink-0 text-caption text-muted-foreground">循环</span>
                {[1, 2, 5].map((count) => (
                  <Btn
                    key={count}
                    size="sm"
                    active={state?.loopTarget === count}
                    disabled={disabled}
                    onClick={() => onOp({ t: 'op', a: 'loop', v: count })}
                  >
                    ×{count}
                  </Btn>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Metric label="当前指令" value={state ? `${Math.min(state.pc + 1, stepCount(state.stepCount))} / ${state.stepCount}` : '—'} />
              <Metric label="成品" value={state ? `${state.piecesDone} 件` : '—'} />
              <Metric label="节拍" value={state && state.lastCycle > 0 ? `${state.lastCycle.toFixed(1)} s` : '—'} />
              <Metric label="循环" value={state ? `${state.loopDone}/${state.loopTarget}` : '—'} />
            </div>

            <div className="rounded-lg border border-border bg-surface p-2">
              <p className="mb-1 text-caption font-semibold">当前指令</p>
              <p className="truncate text-caption text-foreground">
                {steps.length && state ? describe(steps[Math.min(state.pc, steps.length - 1)], points) : '—'}
              </p>
              {!!state?.issueCount && (
                <p className="mt-1 text-caption text-danger">程序有 {state.issueCount} 项校验问题，运行会被拦截</p>
              )}
            </div>
          </>
        )}

        {tab === 'monitor' && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Metric label="TCP X" value={state ? state.tcp.x.toFixed(3) : '—'} />
              <Metric label="TCP Y" value={state ? state.tcp.y.toFixed(3) : '—'} />
              <Metric label="TCP Z" value={state ? state.tcp.z.toFixed(3) : '—'} />
              <Metric label="速度" value={state ? `${state.speed.toFixed(2)} m/s` : '—'} />
              <Metric label="负载" value={state ? `${state.load.toFixed(0)}%` : '—'} />
              <Metric label="温度" value={state ? `${state.temp.toFixed(0)}°` : '—'} />
              <Metric label="电量" value={state ? `${state.battery.toFixed(0)}%` : '—'} />
              <Metric label="模式" value={state ? `${state.mode} · ${state.status}` : '—'} />
            </div>

            <div className="rounded-lg border border-border bg-surface p-2">
              <p className="mb-1 text-caption font-semibold">关节</p>
              <div className="grid grid-cols-3 gap-1">
                {(state?.j ?? [0, 0, 0, 0, 0, 0]).map((value, index) => (
                  <div key={index} className="rounded-sm border border-border bg-muted/40 px-1 py-1 text-center">
                    <p className="text-caption text-muted-foreground">J{index + 1}</p>
                    <p className="font-mono text-caption tabular-nums">{value.toFixed(1)}°</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-border bg-surface p-2">
              <p className="mb-1 text-caption font-semibold">运行日志</p>
              <div className="max-h-[34vh] space-y-0.5 overflow-y-auto scroll-y">
                {(state?.logs ?? []).map((entry, index) => (
                  <p key={`${entry.time}-${index}`} className="truncate text-caption text-muted-foreground">
                    <span className="mr-1 font-mono tabular-nums opacity-70">{entry.time}</span>
                    {entry.text}
                  </p>
                ))}
                {(!state || state.logs.length === 0) && <p className="text-caption text-muted-foreground">暂无日志</p>}
              </div>
            </div>
          </>
        )}
      </div>

      <footer className="shrink-0 border-t border-border bg-surface px-2.5 py-2 pb-safe-bottom">
        <div className="flex gap-1.5">
          <Btn variant="default" disabled={disabled} onClick={onHome} className="flex-1">
            <RotateCcw className="size-4" /> 复位回零
          </Btn>
          <Btn variant={stopped ? 'primary' : 'danger'} disabled={disabled && !stopped} onClick={onEstop} className="flex-1">
            <AlertOctagon className="size-4" /> {stopped ? '解除急停' : '急停'}
          </Btn>
        </div>
      </footer>
    </div>
  )
}

function ProgramResetButton({ disabled, onOp }: { disabled: boolean; onOp: (op: LanOp) => void }) {
  const [confirm, setConfirm] = useState<'reset' | 'clear' | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!confirm) return
    const timer = window.setTimeout(() => setConfirm(null), 3000)
    return () => window.clearTimeout(timer)
  }, [confirm])
  return (
    <>
      <Btn
        size="sm"
        variant={confirm === 'reset' ? 'warning' : 'default'}
        disabled={disabled}
        onClick={() => {
          if (confirm === 'reset') {
            onOp({ t: 'op', a: 'programReset' })
            setConfirm(null)
          } else setConfirm('reset')
        }}
      >
        <RotateCcw className="size-3.5" /> {confirm === 'reset' ? '确认初始化' : '初始化'}
      </Btn>
      <Btn
        size="sm"
        variant={confirm === 'clear' ? 'danger' : 'default'}
        disabled={disabled}
        onClick={() => {
          if (confirm === 'clear') {
            onOp({ t: 'op', a: 'programClear' })
            setConfirm(null)
          } else setConfirm('clear')
        }}
      >
        <Trash2 className="size-3.5" /> {confirm === 'clear' ? '确认清空' : '清空'}
      </Btn>
      <Btn size="sm" disabled={disabled} onClick={() => onOp({ t: 'op', a: 'programExport' })}>
        <Download className="size-3.5" /> 导出
      </Btn>
      <Btn size="sm" disabled={disabled} onClick={() => fileRef.current?.click()}>
        <Upload className="size-3.5" /> 导入
      </Btn>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          void file.text().then((json) => {
            if (json.length > 200_000) return
            onOp({ t: 'op', a: 'programImport', json })
          })
        }}
      />
    </>
  )
}

function StepList({
  steps,
  points,
  pc,
  status,
  disabled,
  onOp,
}: {
  steps: Program['steps']
  points: Program['points']
  pc: number
  status: string
  disabled: boolean
  onOp: (op: LanOp) => void
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  const missing = useMemo(() => {
    const ids = new Set(points.map((point) => point.id))
    return new Set(
      steps.filter((step) => (step.kind === 'MOVJ' || step.kind === 'MOVL') && (!step.pointId || !ids.has(step.pointId))).map((step) => step.id),
    )
  }, [steps, points])

  return (
    <div className="rounded-lg border border-border bg-surface">
      <p className="flex items-center justify-between border-b border-hairline px-2 py-1.5 text-caption font-semibold">
        指令
        <span className={cn('font-mono', missing.size ? 'text-danger' : 'text-muted-foreground')}>
          {steps.length} 条{missing.size ? ` · ${missing.size} 处引用缺失` : ''}
        </span>
      </p>
      <div className="max-h-[56vh] overflow-y-auto scroll-y p-1">
        {steps.map((step, index) => {
          const current = pc === index && (status === 'RUNNING' || status === 'PAUSED')
          const invalid = missing.has(step.id)
          const open = openId === step.id
          return (
            <div
              key={step.id}
              className={cn(
                'rounded-sm border px-1 py-0.5',
                current ? 'border-primary bg-primary/10' : invalid ? 'border-danger/50 bg-danger/5' : 'border-transparent',
              )}
            >
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setOpenId(open ? null : step.id)}
                  className="flex min-w-0 flex-1 items-center gap-1 text-left"
                  aria-label={`展开指令 ${index + 1}`}
                >
                  <span className="w-5 shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">{index + 1}</span>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{step.kind}</span>
                  <span className={cn('min-w-0 flex-1 truncate text-caption', invalid ? 'text-danger' : 'text-foreground')}>
                    {summary(step, points)}
                  </span>
                  <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
                </button>
                <button
                  type="button"
                  aria-label="上移"
                  disabled={disabled || index === 0}
                  onClick={() => onOp({ t: 'op', a: 'stepMove', from: index, to: index - 1 })}
                  className="rounded-sm p-0.5 text-muted-foreground disabled:opacity-30"
                >
                  <ChevronLeft className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="下移"
                  disabled={disabled || index === steps.length - 1}
                  onClick={() => onOp({ t: 'op', a: 'stepMove', from: index, to: index + 1 })}
                  className="rounded-sm p-0.5 text-muted-foreground disabled:opacity-30"
                >
                  <ChevronRight className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="删除指令"
                  disabled={disabled}
                  onClick={() => onOp({ t: 'op', a: 'stepRemove', id: step.id })}
                  className="rounded-sm p-0.5 text-muted-foreground hover:text-danger disabled:opacity-40"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
              {open && <StepParams step={step} points={points} disabled={disabled} invalid={invalid} onOp={onOp} />}
            </div>
          )
        })}
        {steps.length === 0 && <p className="px-2 py-3 text-center text-caption text-muted-foreground">程序为空</p>}
      </div>
    </div>
  )
}

function StepParams({
  step,
  points,
  disabled,
  invalid,
  onOp,
}: {
  step: Program['steps'][number]
  points: Program['points']
  disabled: boolean
  invalid: boolean
  onOp: (op: LanOp) => void
}) {
  const update = (patch: LanStepPatch) => onOp({ t: 'op', a: 'stepUpdate', id: step.id, patch })
  const cls = cn(
    'h-7 min-w-0 flex-1 rounded-sm border bg-surface px-1.5 text-caption',
    invalid ? 'border-danger text-danger' : 'border-border text-foreground',
  )

  return (
    <div className="mt-1 rounded-sm bg-muted/40 p-1.5">
      {(step.kind === 'MOVJ' || step.kind === 'MOVL') && (
        <select value={step.pointId ?? ''} disabled={disabled} onChange={(event) => update({ pointId: event.target.value })} className={cls} aria-label="目标点位">
          {!step.pointId && <option value="">未指定点位</option>}
          {points.every((point) => point.id !== step.pointId) && step.pointId && <option value={step.pointId}>⚠ 点位已删除</option>}
          {points.map((point) => (
            <option key={point.id} value={point.id}>
              {point.name}
            </option>
          ))}
        </select>
      )}

      {step.kind === 'GRIP' && (
        <div className="flex gap-1.5">
          <Btn size="sm" className="flex-1" active={step.gripper === 'open'} disabled={disabled} onClick={() => update({ gripper: 'open' })}>
            张开
          </Btn>
          <Btn size="sm" className="flex-1" active={step.gripper === 'close'} disabled={disabled} onClick={() => update({ gripper: 'close' })}>
            闭合
          </Btn>
        </div>
      )}

      {step.kind === 'DELAY' && (
        <NumberField
          value={step.ms ?? 0}
          min={0}
          max={60000}
          step={100}
          suffix="ms"
          disabled={disabled}
          invalid={invalid}
          onCommit={(value) => update({ ms: value })}
        />
      )}

      {step.kind === 'WAIT' && (
        <select
          value={step.signal ?? 'DI0'}
          disabled={disabled}
          onChange={(event) => update({ signal: event.target.value as 'DI0' | 'DI1' })}
          className={cls}
          aria-label="等待信号"
        >
          <option value="DI0">DI0 · 料仓有料</option>
          <option value="DI1">DI1 · 工位就绪</option>
        </select>
      )}

      {step.kind === 'LOOP' && (
        <NumberField
          value={step.count ?? 1}
          min={1}
          max={20}
          step={1}
          suffix="次 · 跳回开头"
          disabled={disabled}
          invalid={invalid}
          onCommit={(value) => update({ count: value })}
        />
      )}
    </div>
  )
}

function NumberField({
  value,
  min,
  max,
  step,
  suffix,
  disabled,
  invalid,
  onCommit,
}: {
  value: number
  min: number
  max: number
  step: number
  suffix?: string
  disabled: boolean
  invalid?: boolean
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(value))
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setDraft(String(value))
  }, [value])

  const commit = () => {
    focused.current = false
    const parsed = Number(draft)
    const next = Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.round(parsed / step) * step)) : value
    setDraft(String(next))
    if (next !== value) onCommit(next)
  }

  return (
    <div className="flex items-center gap-1">
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={draft}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={() => {
          focused.current = true
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        className={cn(
          'h-7 w-24 rounded-sm border bg-surface px-1.5 font-mono text-caption tabular-nums',
          invalid ? 'border-danger text-danger' : 'border-border text-foreground',
        )}
        aria-label="参数值"
      />
      {suffix && <span className="truncate text-caption text-muted-foreground">{suffix}</span>}
    </div>
  )
}

function NameField({ name, disabled, onCommit }: { name: string; disabled: boolean; onCommit: (name: string) => void }) {
  const [draft, setDraft] = useState(name)
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setDraft(name)
  }, [name])

  const commit = () => {
    focused.current = false
    const trimmed = draft.trim()
    if (trimmed && trimmed !== name) onCommit(trimmed)
    else setDraft(name)
  }

  return (
    <input
      value={draft}
      disabled={disabled}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={() => {
        focused.current = true
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
      className="min-w-0 flex-1 rounded-sm bg-transparent px-1 py-0.5 text-caption font-semibold text-foreground outline-none focus:bg-accent disabled:opacity-50"
      aria-label="点位名称"
    />
  )
}

function stepCount(value: number): number {
  return Math.max(1, value)
}

function summary(step: Program['steps'][number], points: Program['points']): string {
  if (step.kind === 'MOVJ' || step.kind === 'MOVL') {
    return points.find((point) => point.id === step.pointId)?.name ?? '未指定点位'
  }
  if (step.kind === 'DELAY') return `${step.ms ?? 0} ms`
  if (step.kind === 'LOOP') return `×${step.count ?? 1}`
  if (step.kind === 'GRIP') return step.gripper === 'close' ? '闭合' : '张开'
  return step.signal ?? ''
}

function describe(step: Program['steps'][number], points: Program['points']): string {
  if (step.kind === 'MOVJ' || step.kind === 'MOVL') return `${STEP_LABEL[step.kind]} → ${summary(step, points)}`
  if (step.kind === 'DELAY') return `延时 ${step.ms ?? 0} ms`
  if (step.kind === 'LOOP') return `循环 ×${step.count ?? 1}`
  if (step.kind === 'GRIP') return step.gripper === 'close' ? '夹爪闭合' : '夹爪张开'
  return `等待 ${step.signal ?? ''}`
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-muted/40 px-2 py-1.5">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p className="truncate font-mono text-caption tabular-nums text-foreground">{value}</p>
    </div>
  )
}

/** 摇杆：knob 自行维护，避免每帧把整页重渲染 */
const Pad = memo(function Pad({
  label,
  disabled,
  onChange,
}: {
  label: string
  disabled?: boolean
  onChange: (next: { x: number; y: number }) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const [knob, setKnob] = useState({ x: 0, y: 0 })

  const move = (clientX: number, clientY: number) => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return
    let x = (clientX - rect.left - rect.width / 2) / (rect.width / 2)
    let y = (clientY - rect.top - rect.height / 2) / (rect.height / 2)
    const magnitude = Math.hypot(x, y)
    if (magnitude > 1) {
      x /= magnitude
      y /= magnitude
    }
    setKnob({ x, y })
    onChange({ x, y })
  }

  const release = () => {
    dragging.current = false
    setKnob({ x: 0, y: 0 })
    onChange({ x: 0, y: 0 })
  }

  return (
    <div className={cn('rounded-lg border border-border bg-surface p-1.5', disabled && 'opacity-45')}>
      <div
        ref={ref}
        role="group"
        aria-label={label}
        className="relative aspect-square w-full touch-none rounded-full border border-border bg-muted/40"
        onPointerDown={(event) => {
          if (disabled) return
          dragging.current = true
          event.currentTarget.setPointerCapture(event.pointerId)
          move(event.clientX, event.clientY)
        }}
        onPointerMove={(event) => {
          if (dragging.current) move(event.clientX, event.clientY)
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={() => dragging.current && release()}
      >
        <span className="pointer-events-none absolute inset-5 rounded-full border border-dashed border-border" />
        <span
          className="pointer-events-none absolute left-1/2 top-1/2 flex size-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface text-muted-foreground shadow-sm"
          style={{ transform: `translate(calc(-50% + ${knob.x * 42}px), calc(-50% + ${knob.y * 42}px))` }}
        >
          <ArrowUp className="size-3.5" />
        </span>
        <span className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap text-caption text-muted-foreground">
          {label}
        </span>
      </div>
    </div>
  )
})

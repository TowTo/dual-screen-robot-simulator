import * as THREE from 'three'

import {
  DEG,
  JOINTS,
  LAYOUT,
  PHYSICS,
  PIECE_HALF_HEIGHT,
  RAD,
  SAFE_POSE,
  SIM,
  TABLE_TOP,
  TRAY_MODES,
  WORKPIECE_SLOTS,
  type ProgramPoint,
  type ProgramStep,
  type SimMode,
  type SimStatus,
  type StepKind,
  type TrayModeId,
  type Vec3,
} from './config'
import { analyzeSingularity, checkLimits, forwardKinematics, nearLimit, solveIk, tcpDistance } from './kinematics'
import type { CellModel, PieceState, WorkpieceModel } from './models'
import { sceneColor } from './palette'
import {
  MAX_LOG_ENTRIES,
  PROGRAM_STORAGE_KEY,
  blankStep,
  createDefaultProgram,
  makePointFromJoints,
  parseProgram,
  serializeProgram,
  validateProgram,
  type ProgramFile,
  type ProgramIssue,
} from './program'
import { storage } from '@/shared/lib/storage'

export interface LogEntry {
  id: number
  time: string
  level: 'info' | 'warn' | 'error'
  text: string
}

export interface MotionSample {
  /** 各轴角速度（度/秒） */
  v: number[]
  /** 各轴角加速度（度/秒²） */
  a: number[]
  /** 各轴加加速度（度/秒³） */
  j: number[]
}

export interface PieceSnapshot {
  id: string
  state: PieceState
  slot: string
  mass: number
  friction: number
  restitution: number
  collisions: number
}

export interface UiSnapshot {
  mode: SimMode
  trayMode: TrayModeId
  status: SimStatus
  jogBlocked: string | null
  jogMode: 'cartesian' | 'joint'
  jogSpeed: number
  jointsDeg: number[]
  targetsDeg: number[]
  tcp: Vec3
  gripper: number
  speedScale: number
  playbackScale: number
  loopTarget: number
  runCount: number
  loopDone: number
  pc: number
  cycleCount: number
  currentCycle: number
  lastCycle: number
  piecesDone: number
  pieces: PieceSnapshot[]
  motorPosition: number[]
  peakTorque: number[]
  points: ProgramPoint[]
  steps: ProgramStep[]
  issues: ProgramIssue[]
  logs: LogEntry[]
  version: number
  programVersion: number
}

interface MoveState {
  kind: 'MOVJ' | 'MOVL'
  pointName: string
  targetJoints: number[]
  startTcp: Vec3
  targetTcp: Vec3
  totalDistance: number
  progress: number
}

interface GraspAnim {
  piece: WorkpieceModel
  elapsed: number
}

interface DropAnim {
  piece: WorkpieceModel
  target: Vec3
  slot: 'bin' | 'station' | 'tray' | 'buffer'
  velocityY: number
  elapsed: number
  landed: boolean
  bounces: number
}

interface ImpactAnim {
  mesh: THREE.Mesh
  material: THREE.MeshBasicMaterial
  elapsed: number
}

interface ParticleAnim {
  mesh: THREE.Mesh
  material: THREE.MeshBasicMaterial
  velocity: THREE.Vector3
  elapsed: number
  life: number
}

type Phase = 'enter' | 'move' | 'grip' | 'wait' | 'delay'

function nowLabel(): string {
  const date = new Date()
  const pad = (value: number) => value.toString().padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function lerpPoint(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  }
}

/**
 * 机械手唯一的真状态：六个关节角 + 目标角 + 夹爪开合。
 * 所有动作都由「当前角 → 目标角」按每轴最大角速度插值驱动，不使用时间轴动画。
 * 程序状态机也只改目标角 / 生成 MOVL 路径点，渲染循环不参与运动计算。
 */
export class RobotController {
  readonly cell: CellModel
  onNotice: ((message: string, tone?: 'info' | 'warning' | 'danger') => void) | null = null

  joints: number[] = SAFE_POSE.map((degree) => degree * DEG)
  targets: number[] = [...this.joints]
  gripper = 1
  gripperTarget = 1
  mode: SimMode = 'manual'
  status: SimStatus = 'IDLE'
  speedScale = 1
  playbackScale = 1
  loopTarget = 1
  trayMode: TrayModeId = 'row3'
  jogDirection: [number, number, number] | null = null
  jogMode: 'cartesian' | 'joint' = 'cartesian'
  jogSpeed = 0.5
  jogBlocked: string | null = null
  /** 关节模式双摇杆：两个槽位各自选一个关节，dir 取 -1..1（右/上为正转） */
  private jointJog: Array<{ index: number; dir: number }> = [
    { index: 0, dir: 0 },
    { index: 1, dir: 0 },
  ]
  /** 遥控器目标姿态：60Hz 平滑跟随，避免 20Hz 遥测帧在渲染上成台阶 */
  private remoteTarget: number[] | null = null

  /** 最近约 10 秒的速度 / 加速度 / Jerk 采样（60Hz），供曲线面板实时读取 */
  readonly motionTrail: MotionSample[] = []
  private lastSampledJoints: number[] = [...this.joints]
  private peakTorque = new Array(6).fill(0)
  private smoothedVelocity = new Array(6).fill(0)
  private smoothedAccel = new Array(6).fill(0)
  private smoothedJerk = new Array(6).fill(0)
  private prevVelocityValue = new Array(6).fill(0)
  private prevAccelValue = new Array(6).fill(0)

  points: ProgramPoint[] = []
  steps: ProgramStep[] = []
  /** 程序版本：只在点位 / 指令 / 循环次数变化时 +1（局域网按需推整份程序） */
  programVersion = 0

  private pc = 0
  private phase: Phase = 'enter'
  private move: MoveState | null = null
  private delayLeft = 0
  private loopDone = 0
  private runCount = 0
  private stepMode = false
  private programElapsed = 0
  private cycleStart = 0
  private cycleCount = 0
  private lastCycle = 0
  private overflowIndex = 0
  private trayOccupancy: boolean[] = WORKPIECE_SLOTS.tray.map(() => false)
  private graspAnims: GraspAnim[] = []
  private dropAnims: DropAnim[] = []
  private impactAnims: ImpactAnim[] = []
  private particleAnims: ParticleAnim[] = []

  private logs: LogEntry[] = []
  private logId = 0
  private lastNotice = { text: '', at: 0 }

  private snapshot: UiSnapshot
  private version = 0
  private listeners = new Set<() => void>()
  private lastPublish = 0
  private pendingPublish = false

  constructor(cell: CellModel) {
    this.cell = cell
    this.loadProgram()
    this.cell.robot.applyJoints(this.joints)
    this.cell.robot.setGripper(this.gripper)
    this.snapshot = this.buildSnapshot()
    this.log('info', '仿真单元就绪 · 手动模式')
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): UiSnapshot => this.snapshot

  private buildSnapshot(): UiSnapshot {
    return {
      mode: this.mode,
      trayMode: this.trayMode,
      status: this.status,
      jogBlocked: this.jogBlocked,
      jogMode: this.jogMode,
      jogSpeed: this.jogSpeed,
      jointsDeg: this.joints.map((value) => value * RAD),
      targetsDeg: this.targets.map((value) => value * RAD),
      tcp: forwardKinematics(this.joints),
      gripper: this.gripper,
      speedScale: this.speedScale,
      playbackScale: this.playbackScale,
      loopTarget: this.loopTarget,
      runCount: this.runCount,
      loopDone: this.loopDone,
      pc: this.pc,
      cycleCount: this.cycleCount,
      currentCycle: this.programElapsed - this.cycleStart,
      lastCycle: this.lastCycle,
      piecesDone: this.cell.releaseTrayCount(),
      motorPosition: this.joints.map((value) => Math.round(value * RAD * (4096 / 360))),
      peakTorque: [...this.peakTorque],
      pieces: this.cell.workpieces
        .filter((piece) => piece.group.visible)
        .map((piece) => ({
          id: piece.id,
          state: piece.state,
          slot: piece.slot,
          mass: PHYSICS.pieceMass,
          friction: PHYSICS.friction,
          restitution: PHYSICS.restitution,
          collisions: piece.collisions,
        })),
      points: this.points,
      steps: this.steps,
      issues: validateProgram(this.points, this.steps),
      logs: this.logs,
      version: this.version,
      programVersion: this.programVersion,
    }
  }

  private publish(now: number, force = false): void {
    if (!force && now - this.lastPublish < SIM.uiThrottleMs) {
      this.pendingPublish = true
      return
    }
    this.lastPublish = now
    this.pendingPublish = false
    this.version += 1
    this.snapshot = this.buildSnapshot()
    this.listeners.forEach((listener) => listener())
  }

  private log(level: LogEntry['level'], text: string): void {
    this.logId += 1
    this.logs = [{ id: this.logId, time: nowLabel(), level, text }, ...this.logs].slice(0, MAX_LOG_ENTRIES)
    this.publish(performance.now(), true)
  }

  private notify(text: string, tone: 'info' | 'warning' | 'danger' = 'warning'): void {
    const now = performance.now()
    if (this.lastNotice.text === text && now - this.lastNotice.at < 1600) return
    this.lastNotice = { text, at: now }
    this.onNotice?.(text, tone)
  }

  tcp(): Vec3 {
    return forwardKinematics(this.joints)
  }

  // ---------------------------------------------------------------- 模式与手动

  setMode(mode: SimMode): void {
    if (mode === this.mode) return
    if (this.status === 'RUNNING' || this.status === 'PAUSED') this.stop()
    this.clearRemoteTarget()
    this.jogDirection = null
    this.mode = mode
    this.log('info', `切换至${mode === 'manual' ? '手动' : mode === 'program' ? '编程' : '自动'}模式`)
    this.publish(performance.now(), true)
  }

  /** 目标角（弧度）受关节限位约束，超限直接拦截并提示 */
  setJointTarget(index: number, radians: number): boolean {
    if (this.status === 'ESTOP') {
      this.notify('急停中：先解除急停再操作')
      return false
    }
    if (index < 0 || index > 5) return false
    const spec = JOINTS[index]
    const min = spec.min * DEG
    const max = spec.max * DEG
    const clamped = Math.min(max, Math.max(min, radians))
    if (Math.abs(clamped - radians) > 1e-6) {
      this.notify(`${spec.label} 超出限位 ${spec.min}°…${spec.max}°`)
      this.log('warn', `${spec.label} 目标 ${(radians * RAD).toFixed(1)}° 超限，已拦截`)
    }
    this.clearRemoteTarget()
    this.targets[index] = clamped
    this.publish(performance.now(), true)
    return Math.abs(clamped - radians) < 1e-6
  }

  nudgeJoint(index: number, deltaDeg: number): void {
    if (this.status === 'RUNNING' || this.status === 'PAUSED') {
      this.notify('程序运行中，先暂停或停止再点动')
      return
    }
    this.setJointTarget(index, this.targets[index] + deltaDeg * DEG)
  }

  setSpeedScale(value: number): void {
    this.speedScale = Math.min(2, Math.max(0.1, value))
    this.publish(performance.now(), true)
  }

  setPlaybackScale(value: number): void {
    this.playbackScale = Math.min(1, Math.max(0.25, value))
    this.publish(performance.now(), true)
  }

  setLoopTarget(value: number): void {
    this.loopTarget = Math.min(9, Math.max(1, Math.round(value)))
    this.persist()
    this.publish(performance.now(), true)
  }

  setTrayMode(mode: TrayModeId): void {
    if (mode === this.trayMode) return
    if (this.status === 'ESTOP') {
      this.notify('急停中：先解除急停再切换料盘')
      return
    }
    if (this.status === 'RUNNING' || this.status === 'PAUSED') this.stop()
    this.jogDirection = null
    this.trayMode = mode
    this.overflowIndex = 0
    this.trayOccupancy = WORKPIECE_SLOTS.tray.map(() => false)
    this.graspAnims = []
    this.dropAnims = []
    this.clearEffects()
    this.cell.setTrayMode(mode)
    const spec = TRAY_MODES[mode]
    const loopStep = this.steps.find((step) => step.kind === 'LOOP')
    const overshoot = Boolean(loopStep?.count && loopStep.count > spec.count)
    this.log('info', `料盘模式切换：${spec.label} · ${spec.count} 工位`)
    if (overshoot) {
      this.log('warn', `料盘 ${spec.count} 工位，少于程序循环 ${loopStep?.count} 次，后续会空抓`)
      this.notify(`料盘仅 ${spec.count} 工位，循环 ${loopStep?.count} 次会空抓`, 'warning')
    } else {
      this.notify(`料盘已切换为${spec.label}`, 'info')
    }
    this.publish(performance.now(), true)
  }

  /** 线性点动：世界坐标方向，长按持续移动 */
  setJogDirection(direction: [number, number, number] | null): void {
    if (direction && (this.status === 'ESTOP' || this.status === 'RUNNING' || this.status === 'PAUSED')) {
      if (this.status === 'ESTOP') this.notify('急停中：先解除急停')
      else this.notify('程序运行中不能线性点动')
      return
    }
    this.clearRemoteTarget()
    this.jogDirection = direction
    if (direction) {
      this.targets = [...this.joints]
      this.jogBlocked = null
    }
    this.publish(performance.now(), true)
  }

  /**
   * 局域网遥控：接收对端姿态。限位内直接采纳为目标，渲染循环里按 60Hz 平滑跟随
   * （首帧直接对齐，避免拖杆起始时从旧姿态长距离滑行）。
   */
  applyRemotePose(jointsDeg: number[]): void {
    if (this.status === 'ESTOP' || this.status === 'ERROR') return
    if (this.status === 'RUNNING' || this.status === 'PAUSED') return
    const next = this.joints.map((_, index) => {
      const value = (jointsDeg[index] ?? 0) * DEG
      return Math.min(JOINTS[index].max * DEG, Math.max(JOINTS[index].min * DEG, value))
    })
    // 对端已长时间不同步（重连、刚复位）：直接对齐；否则交给平滑跟随，避免跳变
    const drift = Math.max(...next.map((value, index) => Math.abs(value - this.joints[index])))
    if (!this.remoteTarget || drift > 0.44) {
      this.joints = [...next]
    }
    this.remoteTarget = next
    this.targets = [...next]
    this.jogDirection = null
    this.publish(performance.now())
  }

  private clearRemoteTarget(): void {
    if (this.remoteTarget) {
      this.remoteTarget = null
      this.targets = [...this.joints]
    }
  }

  /** 指数逼近：时间常数 ~55ms，插帧后动作连续，同时保持跟手 */
  private followRemote(dt: number): void {
    const target = this.remoteTarget
    if (!target) return
    const k = 1 - Math.exp(-dt / 0.055)
    for (let index = 0; index < 6; index += 1) {
      const delta = target[index] - this.joints[index]
      this.joints[index] = Math.abs(delta) < 1e-4 ? target[index] : this.joints[index] + delta * k
    }
    this.targets = [...target]
  }

  setJogMode(mode: 'cartesian' | 'joint'): void {
    if (this.jogMode === mode) return
    this.jogMode = mode
    this.jogDirection = null
    this.clearJointJog()
    this.publish(performance.now(), true)
  }

  /** 关节摇杆槽位选轴（0/1 两个摇杆各自独立） */
  setJointJogAxis(slot: 0 | 1, index: number): void {
    const next = Math.min(5, Math.max(0, Math.round(index)))
    this.jointJog[slot] = { index: next, dir: 0 }
  }

  /** 关节摇杆方向：-1..1，0 为居中停止 */
  setJointJog(slot: 0 | 1, dir: number): void {
    if (this.status === 'ESTOP' || this.status === 'RUNNING' || this.status === 'PAUSED') return
    if (this.jogMode !== 'joint') return
    this.jointJog[slot].dir = Math.max(-1, Math.min(1, dir))
  }

  private clearJointJog(): void {
    this.jointJog[0].dir = 0
    this.jointJog[1].dir = 0
  }

  setJogSpeed(speed: number): void {
    this.jogSpeed = Math.min(2, Math.max(0.01, speed))
    this.publish(performance.now(), true)
  }

  private blockJog(message: string): void {
    this.jogDirection = null
    if (this.jogBlocked !== message) {
      this.jogBlocked = message
      this.log('warn', message)
      this.notify(message, 'warning')
    }
    this.publish(performance.now(), true)
  }

  /** 笛卡尔点动：单步移动 TCP，失败时拦截并说明原因 */
  private applyJog(dt: number): void {
    const direction = this.jogDirection
    if (!direction) return
    if (this.status === 'RUNNING' || this.status === 'PAUSED' || this.status === 'ESTOP') return

    const step = this.jogSpeed * dt
    const current = this.tcp()
    const target = {
      x: current.x + direction[0] * step,
      y: current.y + direction[1] * step,
      z: current.z + direction[2] * step,
    }
    if (target.y < 0.12) {
      this.blockJog('已到达最低高度')
      return
    }
    if (target.y > 3.1) {
      this.blockJog('已到达最高高度')
      return
    }
    const solution = solveIk(target, this.joints)
    if (!solution) {
      this.blockJog('超出工作范围或关节限位')
      return
    }
    const singularity = analyzeSingularity(solution.joints)
    if (singularity.level === 'singular') {
      this.blockJog(`接近奇异点：${singularity.reasons[0] ?? '不可解'}`)
      return
    }
    for (let index = 0; index < 6; index += 1) {
      const maxStep = JOINTS[index].maxSpeed * DEG * dt * 2.2
      if (Math.abs(solution.joints[index] - this.joints[index]) > maxStep) {
        this.blockJog('接近奇异点：关节速度超限')
        return
      }
    }
    const limitIndex = nearLimit(solution.joints, 2.5)
    if (limitIndex !== null) {
      this.blockJog(`${JOINTS[limitIndex].label} 接近限位`)
      return
    }
    const drift = tcpDistance(forwardKinematics(solution.joints), target)
    if (drift > 0.004) {
      this.blockJog('接近奇异点：该方向精度不足')
      return
    }

    this.joints = [...solution.joints]
    this.targets = [...solution.joints]
    this.jogBlocked = null
  }

  /** 关节双摇杆点动：按点动速度换算成角速度，持续推动目标角并夹在限位内 */
  private applyJointJog(dt: number): void {
    if (this.jogMode !== 'joint' || this.remoteTarget) return
    if (this.status === 'RUNNING' || this.status === 'PAUSED' || this.status === 'ESTOP') return
    const degPerSec = this.jogSpeed * 1000 * 0.16
    let changed = false
    for (const slot of this.jointJog) {
      if (Math.abs(slot.dir) < 0.05) continue
      const spec = JOINTS[slot.index]
      const perSec = Math.min(degPerSec, spec.maxSpeed)
      const delta = slot.dir * perSec * dt * DEG
      const next = Math.min(spec.max * DEG, Math.max(spec.min * DEG, this.targets[slot.index] + delta))
      if (next !== this.targets[slot.index]) {
        this.targets[slot.index] = next
        changed = true
      } else if (this.jogBlocked !== `${spec.label} 已达限位`) {
        this.jogBlocked = `${spec.label} 已达限位`
        this.notify(`${spec.label} 已达限位`, 'warning')
      }
    }
    if (changed) this.jogBlocked = null
  }

  setGripper(open: boolean): void {
    if (this.status === 'ESTOP') {
      this.notify('急停中：夹爪已锁定')
      return
    }
    if (open) {
      this.gripperTarget = 1
      const attached = this.cell.workpieces.find((piece) => piece.attached)
      if (attached) this.releasePiece(attached)
      this.log('info', '夹爪张开')
    } else {
      this.gripperTarget = 0
      const picked = this.tryGrasp()
      if (picked) {
        this.log('info', `夹爪闭合 · 夹取 ${picked.id}`)
      } else {
        this.log('warn', '夹爪闭合 · 空抓：夹爪范围内没有工件')
        this.notify('空抓：夹爪需对准工件再闭合', 'warning')
      }
    }
    this.publish(performance.now(), true)
  }

  goHome(): void {
    this.moveToPreset(JOINTS.map((joint) => joint.zero), '回零')
  }

  goSafe(): void {
    this.moveToPreset(SAFE_POSE, '回安全位')
  }

  private moveToPreset(degrees: number[], label: string): void {
    if (this.status === 'ESTOP') {
      this.notify('急停中：先解除急停')
      return
    }
    if (this.status === 'RUNNING' || this.status === 'PAUSED') this.stop()
    this.clearRemoteTarget()
    this.clearJointJog()
    this.jogDirection = null
    this.targets = degrees.map((value) => value * DEG)
    this.log('info', `${label}：目标角已下发`)
    this.publish(performance.now(), true)
  }

  emergencyStop(): void {
    if (this.status === 'ESTOP') return
    this.remoteTarget = null
    this.clearJointJog()
    this.jogDirection = null
    this.status = 'ESTOP'
    this.move = null
    this.pc = 0
    this.phase = 'enter'
    this.stepMode = false
    this.targets = [...this.joints]
    this.gripperTarget = this.gripper
    this.log('error', '急停触发 · 所有轴与程序已冻结')
    this.notify('急停已触发，动作停止', 'danger')
    this.publish(performance.now(), true)
  }

  resetEstop(): void {
    if (this.status !== 'ESTOP') return
    this.status = 'IDLE'
    this.targets = [...this.joints]
    this.log('info', '急停已解除 · 返回待机')
    this.notify('急停已解除', 'info')
    this.publish(performance.now(), true)
  }

  // ---------------------------------------------------------------- 程序运行

  start(): void {
    if (this.status === 'ESTOP') {
      this.notify('急停中：先解除急停')
      return
    }
    this.clearRemoteTarget()
    this.clearJointJog()
    const issues = validateProgram(this.points, this.steps)
    if (issues.length > 0) {
      this.log('error', `程序校验未通过：${issues[0].message}`)
      this.notify(`程序未通过校验：${issues[0].message}`)
      this.publish(performance.now(), true)
      return
    }
    if (this.mode !== 'auto') this.mode = 'auto'
    this.jogDirection = null
    this.resetRun()
    this.status = 'RUNNING'
    this.log('info', `开始运行 · ${this.steps.length} 条指令 · 整段重复 ${this.loopTarget} 次`)
    this.publish(performance.now(), true)
  }

  pause(): void {
    if (this.status !== 'RUNNING') return
    this.status = 'PAUSED'
    this.log('info', '已暂停 · 计时与运动冻结')
    this.publish(performance.now(), true)
  }

  resume(): void {
    if (this.status !== 'PAUSED') return
    this.status = 'RUNNING'
    this.log('info', '继续运行')
    this.publish(performance.now(), true)
  }

  stop(): void {
    if (this.status === 'ESTOP') return
    this.jogDirection = null
    this.status = 'IDLE'
    this.move = null
    this.pc = 0
    this.phase = 'enter'
    this.stepMode = false
    this.loopDone = 0
    this.runCount = 0
    this.programElapsed = 0
    this.cycleStart = 0
    this.targets = [...this.joints]
    this.log('info', '已停止 · 保持当前姿态')
    this.publish(performance.now(), true)
  }

  stepOnce(): void {
    if (this.status === 'ESTOP') {
      this.notify('急停中：先解除急停')
      return
    }
    const issues = validateProgram(this.points, this.steps)
    if (issues.length > 0) {
      this.log('error', `程序校验未通过：${issues[0].message}`)
      this.notify(`程序未通过校验：${issues[0].message}`)
      this.publish(performance.now(), true)
      return
    }
    if (this.status === 'IDLE' || this.status === 'DONE' || this.status === 'ERROR') this.resetRun()
    if (this.mode !== 'auto') this.mode = 'auto'
    this.jogDirection = null
    this.stepMode = true
    this.status = 'RUNNING'
    this.log('info', '单步执行')
    this.publish(performance.now(), true)
  }

  private resetRun(): void {
    this.pc = 0
    this.phase = 'enter'
    this.move = null
    this.loopDone = 0
    this.runCount = 0
    this.stepMode = false
    this.programElapsed = 0
    this.cycleStart = 0
    this.cycleCount = 0
    this.lastCycle = 0
    this.peakTorque = new Array(6).fill(0)
  }

  private finishProgram(): void {
    this.recordCycle()
    this.move = null
    this.pc = 0
    this.phase = 'enter'
    this.runCount += 1
    if (this.runCount < this.loopTarget && this.status === 'RUNNING') {
      this.log('info', `整段重复 ${this.runCount + 1}/${this.loopTarget}`)
      return
    }
    this.status = 'DONE'
    this.targets = [...this.joints]
    this.log('info', `程序完成 · 节拍 ${this.lastCycle.toFixed(1)} s · 成品 ${this.cell.releaseTrayCount()} 件`)
  }

  private recordCycle(): void {
    const elapsed = this.programElapsed - this.cycleStart
    if (elapsed < 0.2) return
    this.lastCycle = elapsed
    this.cycleCount += 1
    this.cycleStart = this.programElapsed
    this.log('info', `循环 ${this.cycleCount} 完成 · 节拍 ${elapsed.toFixed(1)} s`)
  }

  private raiseError(message: string): void {
    this.status = 'ERROR'
    this.targets = [...this.joints]
    this.move = null
    this.stepMode = false
    this.log('error', message)
    this.notify(message)
    this.publish(performance.now(), true)
  }

  // ---------------------------------------------------------------- 点位与程序编辑

  recordPoint(): ProgramPoint {
    const existing = new Set(this.points.map((point) => point.name))
    let index = this.points.length + 1
    let name = `P${index}`
    while (existing.has(name)) {
      index += 1
      name = `P${index}`
    }
    const point = makePointFromJoints(name, this.joints, this.gripper)
    this.points = [...this.points, point]
    this.persist()
    this.log('info', `记录点位 ${name} · J1 ${(this.joints[0] * RAD).toFixed(1)}°`)
    this.notify(`已记录点位 ${name}`, 'info')
    this.publish(performance.now(), true)
    return point
  }

  renamePoint(id: string, name: string): void {
    const trimmed = name.trim()
    if (!trimmed) return
    this.points = this.points.map((point) => (point.id === id ? { ...point, name: trimmed } : point))
    this.persist()
    this.publish(performance.now(), true)
  }

  overwritePoint(id: string): void {
    this.points = this.points.map((point) =>
      point.id === id ? makePointFromJoints(point.name, this.joints, this.gripper) : point,
    )
    const target = this.points.find((point) => point.id === id)
    this.log('info', `覆盖点位 ${target?.name ?? id}`)
    this.persist()
    this.publish(performance.now(), true)
  }

  deletePoint(id: string): void {
    const target = this.points.find((point) => point.id === id)
    this.points = this.points.filter((point) => point.id !== id)
    this.log('warn', `删除点位 ${target?.name ?? id}（引用它的指令会标红）`)
    this.persist()
    this.publish(performance.now(), true)
  }

  jumpToPoint(id: string): void {
    if (this.status === 'ESTOP') {
      this.notify('急停中：先解除急停')
      return
    }
    const point = this.points.find((item) => item.id === id)
    if (!point) {
      this.notify('点位不存在')
      return
    }
    if (this.status === 'RUNNING' || this.status === 'PAUSED') this.stop()
    this.targets = [...point.joints]
    this.log('info', `跳回点位 ${point.name}`)
    this.publish(performance.now(), true)
  }

  addStep(kind: StepKind): void {
    this.steps = [...this.steps, blankStep(kind, this.points)]
    this.persist()
    this.log('info', `新增指令 ${kind}`)
    this.publish(performance.now(), true)
  }

  updateStep(id: string, patch: Partial<ProgramStep>): void {
    this.steps = this.steps.map((step) => (step.id === id ? { ...step, ...patch, id: step.id } : step))
    this.persist()
    this.publish(performance.now(), true)
  }

  removeStep(id: string): void {
    this.steps = this.steps.filter((step) => step.id !== id)
    this.persist()
    this.publish(performance.now(), true)
  }

  moveStep(from: number, to: number): void {
    if (from === to || from < 0 || to < 0 || from >= this.steps.length || to >= this.steps.length) return
    const next = [...this.steps]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    this.steps = next
    this.persist()
    this.publish(performance.now(), true)
  }

  clearProgram(): void {
    this.steps = []
    this.persist()
    this.log('warn', '已清空程序序列（点位保留）')
    this.publish(performance.now(), true)
  }

  /** 复位单元：停止运行、工件回到当前料盘、清空托盘计数与落料动画 */
  resetCell(): void {
    if (this.status === 'RUNNING' || this.status === 'PAUSED') this.stop()
    this.cell.resetWorkpieces()
    this.trayOccupancy = WORKPIECE_SLOTS.tray.map(() => false)
    this.overflowIndex = 0
    this.graspAnims = []
    this.dropAnims = []
    this.clearEffects()
    this.targets = [...this.joints]
    if (this.status !== 'ESTOP') this.status = 'IDLE'
    this.log('info', '演示单元已复位 · 工件回到料盘')
    this.publish(performance.now(), true)
  }

  /** 恢复初始演示程序（点位 + 指令 + 整段次数），不影响当前机械臂姿态 */
  resetProgram(): void {
    if (this.status === 'RUNNING' || this.status === 'PAUSED') this.stop()
    const preset = createDefaultProgram()
    if (preset.points.length === 0 || preset.steps.length === 0) {
      this.log('error', '默认演示生成失败：逆解无有效点位')
      this.notify('默认演示生成失败，请检查关节参数', 'danger')
      this.publish(performance.now(), true)
      return
    }
    this.points = preset.points
    this.steps = preset.steps
    this.loopTarget = preset.loopTarget
    this.pc = 0
    this.phase = 'enter'
    this.loopDone = 0
    this.runCount = 0
    this.move = null
    this.stepMode = false
    this.jogDirection = null
    this.targets = [...this.joints]
    if (this.status !== 'ESTOP') this.status = 'IDLE'
    this.persist()
    this.log('info', `程序已初始化 · ${preset.points.length} 点 / ${preset.steps.length} 条`)
    this.notify('已恢复默认演示程序', 'info')
    this.publish(performance.now(), true)
  }

  exportProgram(): string {
    const file: ProgramFile = { version: 1, loopTarget: this.loopTarget, points: this.points, steps: this.steps }
    return serializeProgram(file)
  }

  importProgram(text: string): boolean {
    try {
      const file = parseProgram(text)
      const issues = validateProgram(file.points, file.steps)
      if (issues.length > 0) {
        this.log('error', `导入被拒绝：${issues[0].message}`)
        this.notify(`导入失败：${issues[0].message}`)
        return false
      }
      if (this.status === 'RUNNING' || this.status === 'PAUSED') this.stop()
      this.points = file.points
      this.steps = file.steps
      this.loopTarget = file.loopTarget
      this.persist()
      this.log('info', `导入程序：${file.points.length} 个点位 · ${file.steps.length} 条指令`)
      this.notify('程序已导入')
      this.publish(performance.now(), true)
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : '无法解析 JSON'
      this.log('error', `导入失败：${message}`)
      this.notify(`导入失败：${message}`)
      return false
    }
  }

  private persist(): void {
    this.programVersion += 1
    try {
      storage.set(PROGRAM_STORAGE_KEY, JSON.parse(this.exportProgram()) as ProgramFile)
    } catch {
      /* 存储不可用时静默降级，程序仍在内存中可用 */
    }
  }

  /** 旧版内置演示（8 点 / 18 步纯搬运）识别，仅用于一次性升级到新版演示 */
  private isLegacyPreset(file: ProgramFile): boolean {
    const legacyNames = [
      'P1 料盘上方',
      'P2 料盘抓取',
      'P3 槽1上方',
      'P4 槽1放置',
      'P5 槽2上方',
      'P6 槽2放置',
      'P7 槽3上方',
      'P8 槽3放置',
    ]
    if (file.points.length === 8 && file.steps.length === 18) {
      if (file.steps.some((step) => step.kind === 'WAIT' || step.kind === 'DELAY' || step.kind === 'LOOP')) {
        return false
      }
      return legacyNames.every((name) => file.points.some((point) => point.name === name))
    }
    const v2Names = [
      'P1 料盘上方',
      'P2 料盘取料',
      'P3 工位上方',
      'P4 工位放置',
      'P5 槽1上方',
      'P6 槽1放置',
      'P7 槽2上方',
      'P8 槽2放置',
      'P9 槽3上方',
      'P10 槽3放置',
      'P11 安全位',
    ]
    if (file.points.length === 11 && file.steps.length === 58) {
      return v2Names.every((name) => file.points.some((point) => point.name === name))
    }
    const v3Names = [
      'P1 料盘上方·中',
      'P2 料盘取料·中',
      'P3 料盘上方·左',
      'P4 料盘取料·左',
      'P5 料盘上方·右',
      'P6 料盘取料·右',
      'P7 工位上方',
      'P8 工位放置',
      'P9 槽1上方',
      'P10 槽1放置',
      'P11 槽2上方',
      'P12 槽2放置',
      'P13 槽3上方',
      'P14 槽3放置',
      'P15 安全位',
    ]
    if (file.points.length === 15 && file.steps.length === 58 && (file.presetVersion ?? 1) < 2) {
      return v3Names.every((name) => file.points.some((point) => point.name === name))
    }
    return false
  }

  private loadProgram(): void {
    const saved = storage.get<ProgramFile | null>(PROGRAM_STORAGE_KEY, null)
    if (saved && Array.isArray(saved.points) && Array.isArray(saved.steps)) {
      try {
        const file = parseProgram(JSON.stringify(saved))
        const empty = file.points.length === 0 || file.steps.length === 0
        if (!empty && !this.isLegacyPreset(file)) {
          this.points = file.points
          this.steps = file.steps
          this.loopTarget = file.loopTarget
          return
        }
      } catch {
        /* 损坏的缓存直接忽略，回落到演示程序 */
      }
    }
    const preset = createDefaultProgram()
    this.points = preset.points
    this.steps = preset.steps
    this.loopTarget = preset.loopTarget
    if (preset.points.length > 0) {
      storage.set(PROGRAM_STORAGE_KEY, preset)
    }
  }

  private findPoint(id?: string): ProgramPoint | undefined {
    return id ? this.points.find((point) => point.id === id) : undefined
  }

  // ---------------------------------------------------------------- 每帧仿真步

  tick(dtRaw: number): void {
    const dt = Math.min(0.05, Math.max(0, dtRaw))
    const now = performance.now()

    if (this.status === 'ESTOP') {
      this.targets = [...this.joints]
      this.applyToModel()
      this.updateBeacon()
      this.sampleMotion(dt)
      this.publish(now)
      return
    }

    const manualScale = this.mode === 'auto' ? this.playbackScale : this.speedScale

    if (this.status !== 'PAUSED') {
      if (this.remoteTarget) this.followRemote(dt)
      else this.interpolateJoints(dt, manualScale)
      this.applyJog(dt)
      this.applyJointJog(dt)
      this.updateGripper(dt)
      this.updatePieceAnims(dt)
      this.updateImpacts(dt)
    }
    if (this.status === 'RUNNING') {
      this.advanceProgram(dt, this.playbackScale)
    }
    this.applyToModel()
    this.updateBeacon()
    this.sampleMotion(dt)
    this.publish(now)
    if (this.pendingPublish && now - this.lastPublish >= SIM.uiThrottleMs) this.publish(now)
  }

  private interpolateJoints(dt: number, scale: number): void {
    const scaleValue = Math.min(2.5, Math.max(0.02, scale))
    for (let index = 0; index < 6; index += 1) {
      const spec = JOINTS[index]
      const maxStep = spec.maxSpeed * DEG * dt * scaleValue
      const delta = this.targets[index] - this.joints[index]
      if (Math.abs(delta) <= maxStep) this.joints[index] = this.targets[index]
      else this.joints[index] += Math.sign(delta) * maxStep
    }
  }

  private updateGripper(dt: number): void {
    const step = SIM.gripperSpeed * dt
    const delta = this.gripperTarget - this.gripper
    if (Math.abs(delta) <= step) this.gripper = this.gripperTarget
    else this.gripper += Math.sign(delta) * step
  }

  /** 由关节角差分得到速度 / 加速度 / Jerk，并做轻量低通，供实时波形使用 */
  private sampleMotion(dt: number): void {
    if (dt <= 0) return
    const v = new Array<number>(6)
    const a = new Array<number>(6)
    const j = new Array<number>(6)
    for (let index = 0; index < 6; index += 1) {
      const rawV = ((this.joints[index] - this.lastSampledJoints[index]) / dt) * RAD
      this.smoothedVelocity[index] += (rawV - this.smoothedVelocity[index]) * 0.35
      const rawA = (this.smoothedVelocity[index] - this.prevVelocityValue[index]) / dt
      this.smoothedAccel[index] += (rawA - this.smoothedAccel[index]) * 0.3
      const rawJ = (this.smoothedAccel[index] - this.prevAccelValue[index]) / dt
      this.smoothedJerk[index] += (rawJ - this.smoothedJerk[index]) * 0.22
      this.prevVelocityValue[index] = this.smoothedVelocity[index]
      this.prevAccelValue[index] = this.smoothedAccel[index]
      v[index] = this.smoothedVelocity[index]
      a[index] = this.smoothedAccel[index]
      j[index] = this.smoothedJerk[index]

      const inertia = [1.15, 1.55, 0.95, 0.3, 0.2, 0.09][index]
      const gravity =
        index === 1
          ? 2.2 * Math.cos(this.joints[1])
          : index === 2
            ? 1.6 * Math.cos(this.joints[1] + this.joints[2])
            : index === 4
              ? 0.45 * Math.cos(this.joints[4])
              : 0
      const torque =
        Math.abs(a[index] * DEG) * inertia + Math.abs(v[index] * DEG) * 0.1 + Math.abs(gravity) + 0.25
      if (torque > this.peakTorque[index]) this.peakTorque[index] = torque
    }
    this.lastSampledJoints = [...this.joints]
    this.motionTrail.push({ v, a, j })
    if (this.motionTrail.length > 640) this.motionTrail.shift()
  }

  private applyToModel(): void {
    this.cell.robot.applyJoints(this.joints)
    this.cell.robot.setGripper(this.gripper)
  }

  private updateBeacon(): void {
    const beacon = this.cell.beacon
    beacon.red.emissiveIntensity = this.status === 'ESTOP' || this.status === 'ERROR' ? 1.4 : 0.06
    beacon.green.emissiveIntensity = this.status === 'RUNNING' ? 1.3 : 0.06
    beacon.amber.emissiveIntensity =
      this.status === 'PAUSED' || this.status === 'IDLE' || this.status === 'DONE' ? 1.1 : 0.06
  }

  private updatePieceAnims(dt: number): void {
    this.graspAnims = this.graspAnims.filter((anim) => {
      anim.elapsed += dt
      anim.piece.group.position.lerp(new THREE.Vector3(0, 0, 0), Math.min(1, dt * 24))
      return anim.elapsed < 0.18
    })
    this.dropAnims = this.dropAnims.filter((anim) => {
      anim.elapsed += dt
      const piece = anim.piece
      const position = piece.group.position
      const dx = anim.target.x - position.x
      const dz = anim.target.z - position.z
      const horizontal = Math.hypot(dx, dz)
      if (horizontal > 0.0005) {
        const step = Math.min(horizontal, PHYSICS.slideSpeed * dt)
        position.x += (dx / horizontal) * step
        position.z += (dz / horizontal) * step
      }

      anim.velocityY -= PHYSICS.gravity * dt
      const nextY = position.y + anim.velocityY * dt
      if (nextY > anim.target.y + 0.0005) {
        position.y = nextY
        return anim.elapsed < 3
      }

      position.y = anim.target.y
      if (!anim.landed) {
        anim.landed = true
        piece.collisions += 1
        this.spawnImpact(
          { x: position.x, y: anim.target.y - PIECE_HALF_HEIGHT, z: position.z },
          anim.slot === 'buffer' ? 'warn' : 'ok',
        )
        this.log(
          'info',
          anim.slot === 'buffer'
            ? `碰撞接触 · ${piece.id} 落到台面缓冲区`
            : `碰撞接触 · ${piece.id} 落位到${anim.slot === 'tray' ? '成品托盘' : anim.slot === 'station' ? '装配工位' : '台面'}`,
        )
      }

      if (Math.abs(anim.velocityY) > PHYSICS.settleSpeed && anim.bounces < PHYSICS.maxBounces) {
        anim.velocityY = Math.abs(anim.velocityY) * PHYSICS.restitution
        anim.bounces += 1
        return true
      }

      position.x = anim.target.x
      position.z = anim.target.z
      piece.state = anim.slot === 'tray' ? 'tray' : anim.slot === 'station' ? 'station' : anim.slot === 'buffer' ? 'buffer' : 'settled'
      return false
    })
  }

  private spawnImpact(point: Vec3, tone: 'ok' | 'warn'): void {
    const material = new THREE.MeshBasicMaterial({
      color: sceneColor(tone === 'warn' ? '--scene-beacon-amber' : '--scene-accent'),
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false,
      depthTest: false,
    })
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.145, 40), material)
    mesh.renderOrder = 30
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(point.x, point.y + 0.012, point.z)
    this.cell.root.add(mesh)
    this.impactAnims.push({ mesh, material, elapsed: 0 })

    for (let index = 0; index < 7; index += 1) {
      const particleMaterial = new THREE.MeshBasicMaterial({
        color: sceneColor(index % 2 === 0 ? '--scene-accent-bright' : '--scene-workpiece'),
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      })
      const particle = new THREE.Mesh(new THREE.SphereGeometry(0.012 + Math.random() * 0.006, 6, 5), particleMaterial)
      particle.position.set(point.x, point.y + 0.02, point.z)
      const angle = (Math.PI * 2 * index) / 7 + Math.random() * 0.5
      const speed = 0.45 + Math.random() * 0.55
      this.cell.root.add(particle)
      this.particleAnims.push({
        mesh: particle,
        material: particleMaterial,
        velocity: new THREE.Vector3(Math.cos(angle) * speed, 0.7 + Math.random() * 0.5, Math.sin(angle) * speed),
        elapsed: 0,
        life: 0.5 + Math.random() * 0.15,
      })
    }
  }

  private clearEffects(): void {
    this.impactAnims.forEach((anim) => {
      this.cell.root.remove(anim.mesh)
      anim.mesh.geometry.dispose()
      anim.material.dispose()
    })
    this.impactAnims = []
    this.particleAnims.forEach((particle) => {
      this.cell.root.remove(particle.mesh)
      particle.mesh.geometry.dispose()
      particle.material.dispose()
    })
    this.particleAnims = []
  }

  private updateImpacts(dt: number): void {
    this.impactAnims = this.impactAnims.filter((anim) => {
      anim.elapsed += dt
      const t = anim.elapsed / 0.6
      if (t >= 1) {
        this.cell.root.remove(anim.mesh)
        anim.mesh.geometry.dispose()
        anim.material.dispose()
        return false
      }
      anim.mesh.scale.setScalar(1 + t * 2.8)
      anim.material.opacity = 0.82 * (1 - t)
      return true
    })

    this.particleAnims = this.particleAnims.filter((particle) => {
      particle.elapsed += dt
      const t = particle.elapsed / particle.life
      if (t >= 1) {
        this.cell.root.remove(particle.mesh)
        particle.mesh.geometry.dispose()
        particle.material.dispose()
        return false
      }
      particle.velocity.y -= 3.2 * dt
      particle.mesh.position.addScaledVector(particle.velocity, dt)
      particle.material.opacity = 0.9 * (1 - t)
      particle.mesh.scale.setScalar(Math.max(0.15, 1 - t * 0.8))
      return true
    })
  }

  private advanceProgram(dt: number, scale: number): void {
    this.programElapsed += dt * scale
    if (this.steps.length === 0) {
      this.finishProgram()
      return
    }
    if (this.pc >= this.steps.length) {
      this.finishProgram()
      return
    }
    if (this.phase === 'enter') this.enterStep(this.steps[this.pc])
    if (this.status !== 'RUNNING') return

    switch (this.phase) {
      case 'move':
        this.advanceMove(dt, scale)
        break
      case 'grip':
        if (Math.abs(this.gripper - this.gripperTarget) < 0.02) this.completeStep()
        break
      case 'wait':
        if (this.signalActive(this.steps[this.pc]?.signal)) this.completeStep()
        break
      case 'delay':
        this.delayLeft -= dt * scale
        if (this.delayLeft <= 0.0001) this.completeStep()
        break
      default:
        break
    }
  }

  private enterStep(step: ProgramStep): void {
    switch (step.kind) {
      case 'MOVJ': {
        const point = this.findPoint(step.pointId)
        if (!point) {
          this.raiseError('引用了不存在的点位')
          return
        }
        const violations = checkLimits(point.joints)
        if (violations.length > 0) {
          this.raiseError(`${point.name} 的 ${JOINTS[violations[0].index].label} 超限`)
          return
        }
        this.targets = [...point.joints]
        this.move = {
          kind: 'MOVJ',
          pointName: point.name,
          targetJoints: [...point.joints],
          startTcp: this.tcp(),
          targetTcp: point.tcp,
          totalDistance: 0,
          progress: 0,
        }
        this.phase = 'move'
        this.log('info', `MOVJ → ${point.name}`)
        break
      }
      case 'MOVL': {
        const point = this.findPoint(step.pointId)
        if (!point) {
          this.raiseError('引用了不存在的点位')
          return
        }
        const start = this.tcp()
        const totalDistance = tcpDistance(start, point.tcp)
        if (totalDistance < 0.004) {
          this.completeStep()
          return
        }
        const solution = solveIk(point.tcp, this.joints)
        if (!solution) {
          this.raiseError(`目标 ${point.name} 不可达`)
          return
        }
        this.move = {
          kind: 'MOVL',
          pointName: point.name,
          targetJoints: solution.joints,
          startTcp: start,
          targetTcp: point.tcp,
          totalDistance,
          progress: 0,
        }
        this.phase = 'move'
        this.log('info', `MOVL → ${point.name} · ${totalDistance.toFixed(2)} m`)
        break
      }
      case 'GRIP': {
        const open = step.gripper === 'open'
        this.gripperTarget = open ? 1 : 0
        this.phase = 'grip'
        if (open) {
          const attached = this.cell.workpieces.find((piece) => piece.attached)
          if (attached) this.releasePiece(attached)
          this.log('info', 'GRIP 张开')
        } else {
          const picked = this.tryGrasp()
          if (picked) {
            this.log('info', `GRIP 闭合 · 夹取 ${picked.id}`)
          } else {
            this.log('warn', 'GRIP 闭合 · 空抓：夹爪范围内没有工件')
            this.notify('空抓：夹爪需对准工件再闭合', 'warning')
          }
        }
        break
      }
      case 'WAIT': {
        this.phase = 'wait'
        this.log('info', `WAIT ${step.signal === 'DI1' ? 'DI1 工位就绪' : 'DI0 料仓有料'}`)
        break
      }
      case 'DELAY': {
        this.delayLeft = (step.ms ?? 0) / 1000
        this.phase = 'delay'
        this.log('info', `DELAY ${step.ms ?? 0} ms`)
        break
      }
      case 'LOOP': {
        const count = Math.max(1, step.count ?? 1)
        this.loopDone += 1
        if (this.loopDone < count) {
          this.recordCycle()
          this.log('info', `LOOP 回到开头 · ${this.loopDone + 1}/${count}`)
          this.pc = 0
          this.phase = 'enter'
        } else {
          this.loopDone = 0
          this.log('info', `LOOP 完成 · 共 ${count} 次`)
          this.completeStep()
        }
        break
      }
    }
  }

  private advanceMove(dt: number, scale: number): void {
    const move = this.move
    if (!move) {
      this.completeStep()
      return
    }
    if (move.kind === 'MOVJ') {
      const arrived = this.joints.every(
        (value, index) => Math.abs(value - move.targetJoints[index]) < SIM.jointEpsilon,
      )
      if (arrived) this.completeStep()
      return
    }

    const remaining = move.totalDistance * (1 - move.progress)
    if (remaining <= 0.0008) {
      this.completeStep()
      return
    }
    const stepDistance = Math.min(SIM.linearSpeed * scale * dt, remaining)
    const advance = stepDistance / move.totalDistance
    let nextProgress = Math.min(1, move.progress + advance)

    let solution = solveIk(lerpPoint(move.startTcp, move.targetTcp, nextProgress), this.joints)
    if (!solution) {
      this.raiseError(`MOVL 路径不可达（${move.pointName}）`)
      return
    }

    let ratio = 1
    for (let index = 0; index < 6; index += 1) {
      const limit = JOINTS[index].maxSpeed * DEG * dt * Math.max(0.05, scale)
      if (limit <= 0) continue
      const needed = Math.abs(solution.joints[index] - this.joints[index])
      ratio = Math.max(ratio, needed / limit)
    }
    if (ratio > 1) {
      nextProgress = move.progress + advance / ratio
      const retry = solveIk(lerpPoint(move.startTcp, move.targetTcp, nextProgress), this.joints)
      if (!retry) {
        this.raiseError(`MOVL 路径不可达（${move.pointName}）`)
        return
      }
      solution = retry
    }

    this.joints = [...solution.joints]
    this.targets = [...solution.joints]
    move.progress = nextProgress

    if (nextProgress >= 0.9995) {
      const final = solveIk(move.targetTcp, this.joints)
      if (!final) {
        this.raiseError(`MOVL 终点不可达（${move.pointName}）`)
        return
      }
      this.joints = [...final.joints]
      this.targets = [...final.joints]
      this.completeStep()
    }
  }

  private completeStep(): void {
    if (this.status !== 'RUNNING') return
    this.move = null
    this.phase = 'enter'
    this.pc += 1
    if (this.pc >= this.steps.length) {
      this.finishProgram()
      return
    }
    if (this.stepMode) {
      this.stepMode = false
      this.status = 'PAUSED'
      this.log('info', '单步完成 · 已暂停')
      this.publish(performance.now(), true)
    }
  }

  private signalActive(signal?: 'DI0' | 'DI1'): boolean {
    if (signal === 'DI0') return this.cell.workpieces.some((piece) => piece.slot === 'bin' && !piece.attached)
    if (signal === 'DI1') return this.cell.workpieces.some((piece) => piece.slot === 'station' && !piece.attached)
    return true
  }

  // ---------------------------------------------------------------- 抓取与释放

  private tryGrasp(): WorkpieceModel | null {
    const tcp = this.tcp()
    let best: WorkpieceModel | null = null
    let bestDistance: number = SIM.graspRadius
    for (const piece of this.cell.workpieces) {
      if (piece.attached || !piece.group.visible) continue
      const position = piece.group.getWorldPosition(new THREE.Vector3())
      const distance = Math.hypot(position.x - tcp.x, position.y - tcp.y, position.z - tcp.z)
      if (distance < bestDistance) {
        bestDistance = distance
        best = piece
      }
    }
    if (!best) return null
    this.cell.robot.tcp.attach(best.group)
    // 工件保持世界竖直，不随夹爪翻转
    const tcpRotation = this.cell.robot.tcp.getWorldQuaternion(new THREE.Quaternion())
    best.group.quaternion.copy(tcpRotation.invert())
    best.attached = true
    best.slot = 'held'
    best.state = 'held'
    this.graspAnims.push({ piece: best, elapsed: 0 })
    this.log('info', `夹取工件 ${best.id} · 夹持偏差 ${(bestDistance * 1000).toFixed(0)} mm`)
    return best
  }

  private releasePiece(piece: WorkpieceModel): void {
    this.graspAnims = this.graspAnims.filter((anim) => anim.piece !== piece)
    const tcp = this.tcp()
    this.cell.root.attach(piece.group)
    piece.attached = false

    const station = WORKPIECE_SLOTS.station
    const traySlots = WORKPIECE_SLOTS.tray
    let nearest = -1
    let nearestDistance = 0.24
    traySlots.forEach((slot, index) => {
      const distance = Math.hypot(tcp.x - slot.x, tcp.z - slot.z)
      if (distance < nearestDistance) {
        nearestDistance = distance
        nearest = index
      }
    })
    const trayArea = Math.hypot(tcp.x - LAYOUT.tray.x, tcp.z - LAYOUT.tray.z) < 0.56

    let target: Vec3
    let dropSlot: DropAnim['slot'] = 'bin'
    if (Math.hypot(tcp.x - station.x, tcp.z - station.z) < 0.42) {
      target = { x: station.x, y: station.y, z: station.z }
      piece.slot = 'station'
      dropSlot = 'station'
      this.log('info', '工件放置到装配工位 · DI1 置位')
    } else if (trayArea && nearest >= 0 && !this.trayOccupancy[nearest]) {
      this.trayOccupancy[nearest] = true
      const slot = traySlots[nearest]
      target = { x: slot.x, y: slot.y, z: slot.z }
      piece.slot = 'tray'
      dropSlot = 'tray'
      this.cell.registerTrayRelease()
      this.log('info', `成品入托 · 槽 ${nearest + 1} · 累计 ${this.cell.releaseTrayCount()} 件`)
    } else if (trayArea) {
      const index = this.overflowIndex % 5
      this.overflowIndex += 1
      target = { x: 1.12 - index * 0.16, y: TABLE_TOP + PIECE_HALF_HEIGHT, z: 1.5 }
      piece.slot = 'bin'
      dropSlot = 'buffer'
      this.log('warn', nearest >= 0 ? '碰撞：目标槽位已占用，工件移到台面缓冲区' : '碰撞：未对准托盘槽位，工件移到台面缓冲区')
      this.notify('槽位已占用，工件移到台面缓冲区', 'warning')
    } else {
      const onTable =
        Math.abs(tcp.x) < LAYOUT.workbench.width / 2 && Math.abs(tcp.z - LAYOUT.workbench.z) < LAYOUT.workbench.depth / 2
      target = {
        x: Math.max(-1.15, Math.min(1.15, tcp.x)),
        y: onTable ? TABLE_TOP + PIECE_HALF_HEIGHT : PIECE_HALF_HEIGHT,
        z: tcp.z,
      }
      piece.slot = 'bin'
      dropSlot = 'buffer'
      this.log('warn', '释放点不在工位/托盘，工件落到最近平面')
    }

    piece.state = 'falling'
    this.dropAnims.push({
      piece,
      target,
      slot: dropSlot,
      velocityY: 0,
      elapsed: 0,
      landed: false,
      bounces: 0,
    })
  }
}
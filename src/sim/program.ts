import { DEG, JOINTS, SAFE_POSE, SIM, type ProgramPoint, type ProgramStep, type StepKind, type Vec3 } from './config'
import { checkLimits, forwardKinematics, solveIk } from './kinematics'

export interface ProgramIssue {
  stepId?: string
  pointId?: string
  message: string
}

export interface ProgramFile {
  version: 1
  /** 内置演示几何版本：夹爪/工具链变化时用于自动升级旧默认程序 */
  presetVersion?: number
  loopTarget: number
  points: ProgramPoint[]
  steps: ProgramStep[]
}

let stepCounter = 0

export function newStepId(): string {
  stepCounter += 1
  return `s_${Date.now().toString(36)}_${stepCounter}`
}

export function newPointId(): string {
  stepCounter += 1
  return `p_${Date.now().toString(36)}_${stepCounter}`
}

export function defaultPointName(index: number): string {
  return `P${index + 1}`
}

/** 用当前关节角生成点位（关节角是唯一状态，TCP 由正解得到） */
export function makePointFromJoints(
  name: string,
  joints: number[],
  gripper: number,
): ProgramPoint {
  const rounded = joints.map((value) => Number(value.toFixed(5)))
  const tcp = forwardKinematics(rounded)
  return {
    id: newPointId(),
    name,
    joints: rounded,
    gripper: Number(gripper.toFixed(3)),
    tcp: { x: Number(tcp.x.toFixed(4)), y: Number(tcp.y.toFixed(4)), z: Number(tcp.z.toFixed(4)) },
  }
}

function makePointAt(name: string, target: Vec3, gripper: number, seed: number[]): ProgramPoint | null {
  const solution = solveIk(target, seed)
  if (!solution) return null
  return {
    id: newPointId(),
    name,
    joints: solution.joints.map((value) => Number(value.toFixed(5))),
    gripper,
    tcp: {
      x: Number(solution.tcp.x.toFixed(4)),
      y: Number(solution.tcp.y.toFixed(4)),
      z: Number(solution.tcp.z.toFixed(4)),
    },
  }
}

/**
 * 开箱即用的完整演示：来料检测 → 取料 → 装配工位放置/压合/再取件 → 成品托盘，
 * 连续完成 3 件后回安全位。覆盖 MOVJ / MOVL / GRIP / DELAY / WAIT(DI0、DI1) / LOOP。
 * 点位由解析逆解生成；任一关键点不可解时回落到空程序，由界面提示。
 */
export function createDefaultProgram(): ProgramFile {
  let seed = [0, 0.5, 1.0, 0, 0.9, 0]
  const candidates: Array<{ name: string; target: Vec3; gripper: number }> = [
    { name: 'P1 料盘上方·中', target: { x: -0.78, y: 1.12, z: 1.08 }, gripper: 1 },
    { name: 'P2 料盘取料·中', target: { x: -0.78, y: 0.995, z: 1.08 }, gripper: 1 },
    { name: 'P3 料盘上方·左', target: { x: -0.96, y: 1.12, z: 1.08 }, gripper: 1 },
    { name: 'P4 料盘取料·左', target: { x: -0.96, y: 0.995, z: 1.08 }, gripper: 1 },
    { name: 'P5 料盘上方·右', target: { x: -0.6, y: 1.12, z: 1.08 }, gripper: 1 },
    { name: 'P6 料盘取料·右', target: { x: -0.6, y: 0.995, z: 1.08 }, gripper: 1 },
    { name: 'P7 工位上方', target: { x: 0.04, y: 1.23, z: 1.16 }, gripper: 1 },
    { name: 'P8 工位放置', target: { x: 0.04, y: 1.075, z: 1.16 }, gripper: 0 },
    { name: 'P9 槽1上方', target: { x: 0.5, y: 1.19, z: 0.88 }, gripper: 0 },
    { name: 'P10 槽1放置', target: { x: 0.5, y: 1.01, z: 0.88 }, gripper: 0 },
    { name: 'P11 槽2上方', target: { x: 0.74, y: 1.19, z: 0.88 }, gripper: 0 },
    { name: 'P12 槽2放置', target: { x: 0.74, y: 1.01, z: 0.88 }, gripper: 0 },
    { name: 'P13 槽3上方', target: { x: 0.5, y: 1.19, z: 1.16 }, gripper: 0 },
    { name: 'P14 槽3放置', target: { x: 0.5, y: 1.01, z: 1.16 }, gripper: 0 },
  ]
  const points: ProgramPoint[] = []
  for (const item of candidates) {
    const point = makePointAt(item.name, item.target, item.gripper, seed)
    if (!point) {
      console.warn('[program] 默认演示点位逆解失败', item.name, item.target)
      return { version: 1, presetVersion: 2, loopTarget: 1, points: [], steps: [] }
    }
    seed = point.joints
    points.push(point)
  }
  points.push(makePointFromJoints('P15 安全位', SAFE_POSE.map((degree) => degree * DEG), 1))

  if (points.length !== 15) return { version: 1, presetVersion: 2, loopTarget: 1, points: [], steps: [] }

  const [
    binMidAbove,
    binMidPick,
    binLeftAbove,
    binLeftPick,
    binRightAbove,
    binRightPick,
    stationAbove,
    stationPlace,
    s1Above,
    s1,
    s2Above,
    s2,
    s3Above,
    s3,
    safe,
  ] = points
  const steps: ProgramStep[] = [
    { id: newStepId(), kind: 'WAIT', signal: 'DI0' },
    { id: newStepId(), kind: 'MOVJ', pointId: safe.id },
  ]

  const cycles: Array<{
    binAbove: ProgramPoint
    binPick: ProgramPoint
    above: ProgramPoint
    place: ProgramPoint
  }> = [
    { binAbove: binMidAbove, binPick: binMidPick, above: s1Above, place: s1 },
    { binAbove: binLeftAbove, binPick: binLeftPick, above: s2Above, place: s2 },
    { binAbove: binRightAbove, binPick: binRightPick, above: s3Above, place: s3 },
  ]
  for (const slot of cycles) {
    steps.push(
      { id: newStepId(), kind: 'MOVJ', pointId: slot.binAbove.id },
      { id: newStepId(), kind: 'MOVL', pointId: slot.binPick.id },
      { id: newStepId(), kind: 'DELAY', ms: 200 },
      { id: newStepId(), kind: 'GRIP', gripper: 'close' },
      { id: newStepId(), kind: 'DELAY', ms: 120 },
      { id: newStepId(), kind: 'MOVL', pointId: slot.binAbove.id },
      { id: newStepId(), kind: 'MOVJ', pointId: stationAbove.id },
      { id: newStepId(), kind: 'MOVL', pointId: stationPlace.id },
      { id: newStepId(), kind: 'GRIP', gripper: 'open' },
      { id: newStepId(), kind: 'DELAY', ms: 350 },
      { id: newStepId(), kind: 'WAIT', signal: 'DI1' },
      { id: newStepId(), kind: 'GRIP', gripper: 'close' },
      { id: newStepId(), kind: 'DELAY', ms: 120 },
      { id: newStepId(), kind: 'MOVL', pointId: stationAbove.id },
      { id: newStepId(), kind: 'MOVJ', pointId: slot.above.id },
      { id: newStepId(), kind: 'MOVL', pointId: slot.place.id },
      { id: newStepId(), kind: 'GRIP', gripper: 'open' },
      { id: newStepId(), kind: 'DELAY', ms: 250 },
    )
  }

  steps.push(
    { id: newStepId(), kind: 'MOVJ', pointId: safe.id },
    { id: newStepId(), kind: 'LOOP', count: 1 },
  )

  return { version: 1, presetVersion: 2, loopTarget: 1, points, steps }
}

export function blankStep(kind: StepKind, points: ProgramPoint[]): ProgramStep {
  switch (kind) {
    case 'MOVJ':
    case 'MOVL':
      return { id: newStepId(), kind, pointId: points[0]?.id }
    case 'GRIP':
      return { id: newStepId(), kind, gripper: 'close' }
    case 'DELAY':
      return { id: newStepId(), kind, ms: 500 }
    case 'WAIT':
      return { id: newStepId(), kind, signal: 'DI0' }
    case 'LOOP':
      return { id: newStepId(), kind, count: 2 }
  }
}

export function validateProgram(points: ProgramPoint[], steps: ProgramStep[]): ProgramIssue[] {
  const issues: ProgramIssue[] = []
  const byId = new Map(points.map((point) => [point.id, point]))

  for (const point of points) {
    if (!point.name.trim()) issues.push({ pointId: point.id, message: '点位名称为空' })
    if (!Array.isArray(point.joints) || point.joints.length !== 6 || point.joints.some((v) => !Number.isFinite(v))) {
      issues.push({ pointId: point.id, message: `${point.name || '未命名点位'} 的关节角无效` })
      continue
    }
    const violations = checkLimits(point.joints)
    if (violations.length > 0) {
      const first = violations[0]
      issues.push({
        pointId: point.id,
        message: `${point.name} 的 ${JOINTS[first.index].label} 超限（${first.degree.toFixed(1)}°）`,
      })
    }
  }

  if (steps.length === 0) issues.push({ message: '程序为空' })

  for (const step of steps) {
    if (step.kind === 'MOVJ' || step.kind === 'MOVL') {
      if (!step.pointId) {
        issues.push({ stepId: step.id, message: '运动指令没有关联点位' })
        continue
      }
      const point = byId.get(step.pointId)
      if (!point) {
        issues.push({ stepId: step.id, message: '引用了不存在的点位' })
        continue
      }
      if (checkLimits(point.joints).length > 0) {
        issues.push({ stepId: step.id, message: `目标点位 ${point.name} 超限` })
      }
      if (step.kind === 'MOVL') {
        const distance = Math.hypot(point.tcp.x, point.tcp.y, point.tcp.z)
        if (distance > 2.2) issues.push({ stepId: step.id, message: `直线目标 ${point.name} 超出工作范围` })
      }
    }
    if (step.kind === 'DELAY' && (!step.ms || step.ms <= 0)) {
      issues.push({ stepId: step.id, message: '延时时长必须大于 0' })
    }
    if (step.kind === 'LOOP' && (!step.count || step.count < 1 || step.count > 20)) {
      issues.push({ stepId: step.id, message: '循环次数需在 1–20 之间' })
    }
    if (step.kind === 'GRIP' && step.gripper !== 'open' && step.gripper !== 'close') {
      issues.push({ stepId: step.id, message: '夹爪动作无效' })
    }
  }

  if (steps.length > 0 && !steps.some((step) => step.kind === 'MOVJ' || step.kind === 'MOVL')) {
    issues.push({ message: '程序里没有运动指令' })
  }

  return issues
}

export function issueStepIds(issues: ProgramIssue[]): Set<string> {
  const set = new Set<string>()
  for (const issue of issues) if (issue.stepId) set.add(issue.stepId)
  return set
}

export function issuePointIds(issues: ProgramIssue[]): Set<string> {
  const set = new Set<string>()
  for (const issue of issues) if (issue.pointId) set.add(issue.pointId)
  return set
}

export function serializeProgram(file: ProgramFile): string {
  return JSON.stringify({ ...file, exportedAt: new Date().toISOString() }, null, 2)
}

function sanitizeJoints(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length !== 6) return null
  const joints = value.map((item) => Number(item))
  if (joints.some((item) => !Number.isFinite(item))) return null
  return joints
}

export function parseProgram(text: string): ProgramFile {
  const raw = JSON.parse(text) as Partial<ProgramFile> & { points?: unknown; steps?: unknown }
  if (!raw || typeof raw !== 'object') throw new Error('文件不是有效的 JSON 对象')
  if (!Array.isArray(raw.points) || !Array.isArray(raw.steps)) throw new Error('缺少 points / steps')

  const points: ProgramPoint[] = (raw.points as unknown as Array<Record<string, unknown>>).map((item, index) => {
    const joints = sanitizeJoints(item.joints)
    if (!joints) throw new Error(`第 ${index + 1} 个点位关节角无效`)
    const tcp = forwardKinematics(joints)
    return {
      id: typeof item.id === 'string' ? item.id : newPointId(),
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : defaultPointName(index),
      joints,
      gripper: typeof item.gripper === 'number' ? item.gripper : 0,
      tcp,
    }
  })

  const steps: ProgramStep[] = (raw.steps as unknown as Array<Record<string, unknown>>).map((item) => {
    const kind = item.kind as StepKind
    const step: ProgramStep = {
      id: typeof item.id === 'string' ? item.id : newStepId(),
      kind,
    }
    if (typeof item.pointId === 'string') step.pointId = item.pointId
    if (item.gripper === 'open' || item.gripper === 'close') step.gripper = item.gripper
    if (typeof item.ms === 'number') step.ms = item.ms
    if (typeof item.count === 'number') step.count = item.count
    if (item.signal === 'DI0' || item.signal === 'DI1') step.signal = item.signal
    return step
  })

  return {
    version: 1,
    presetVersion: typeof raw.presetVersion === 'number' ? raw.presetVersion : undefined,
    loopTarget: typeof raw.loopTarget === 'number' ? Math.min(9, Math.max(1, Math.round(raw.loopTarget))) : 1,
    points,
    steps,
  }
}

/** 程序/工件的 UI 摘要 */
export function stepSummary(step: ProgramStep, points: ProgramPoint[]): string {
  const point = step.pointId ? points.find((item) => item.id === step.pointId) : undefined
  switch (step.kind) {
    case 'MOVJ':
      return point ? point.name : '未指定点位'
    case 'MOVL':
      return point ? point.name : '未指定点位'
    case 'GRIP':
      return step.gripper === 'close' ? '闭合' : '张开'
    case 'DELAY':
      return `${step.ms ?? 0} ms`
    case 'WAIT':
      return step.signal === 'DI0' ? 'DI0 料仓有料' : 'DI1 工位就绪'
    case 'LOOP':
      return `回到开头 × ${step.count ?? 1}`
  }
}

export const PROGRAM_STORAGE_KEY = 'robot-cell.program.v2'
export const MAX_LOG_ENTRIES = 160
export const WORKPIECE_TOLERANCE = SIM.graspRadius

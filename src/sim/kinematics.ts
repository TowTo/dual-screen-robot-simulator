import { ARM, DEG, JOINTS, SIM, TOOL_CHAIN, type Vec3 } from './config'

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

export function normalizeAngle(angle: number): number {
  let value = angle
  while (value > Math.PI) value -= Math.PI * 2
  while (value < -Math.PI) value += Math.PI * 2
  return value
}

export function jointsToDeg(joints: number[]): number[] {
  return joints.map((value, index) => clamp(value * (180 / Math.PI), JOINTS[index].min, JOINTS[index].max))
}

export function degToJoints(degrees: number[]): number[] {
  return degrees.map((value, index) => clamp(value * DEG, JOINTS[index].min * DEG, JOINTS[index].max * DEG))
}

export function limitOf(index: number): { min: number; max: number } {
  return { min: JOINTS[index].min * DEG, max: JOINTS[index].max * DEG }
}

/** 正运动学：与 models.ts 里的 pivot 层级严格一致（J4/J6 自转不影响 TCP 位置） */
export function forwardKinematics(joints: number[]): Vec3 {
  const [t1, t2, t3, , t5] = joints
  const t23 = t2 + t3
  const r1 = ARM.upperArm * Math.sin(t2)
  const y1 = ARM.shoulderY + ARM.upperArm * Math.cos(t2)
  const r2 = r1 + ARM.foreArm * Math.sin(t23)
  const y2 = y1 + ARM.foreArm * Math.cos(t23)
  const r3 = r2 + ARM.wristLink * Math.sin(t23)
  const y3 = y2 + ARM.wristLink * Math.cos(t23)
  const tEnd = t23 + t5
  const r4 = r3 + TOOL_CHAIN * Math.sin(tEnd)
  const y4 = y3 + TOOL_CHAIN * Math.cos(tEnd)
  return { x: Math.sin(t1) * r4, y: y4, z: Math.cos(t1) * r4 }
}

export interface IkSolution {
  joints: number[]
  tcp: Vec3
  error: number
}

function twoLink(
  wristR: number,
  wristY: number,
  preferLowElbow: boolean,
): { t2: number; t3: number } | null {
  const dr = wristR
  const dy = wristY - ARM.shoulderY
  const distance = Math.hypot(dr, dy)
  const l1 = ARM.upperArm
  const l2 = ARM.foreArm
  if (distance > l1 + l2 - 0.002) return null
  if (distance < Math.abs(l1 - l2) + 0.02) return null
  if (distance < 1e-4) return null
  const phi = Math.atan2(dr, dy)
  const cosBeta = clamp((l1 * l1 + distance * distance - l2 * l2) / (2 * l1 * distance), -1, 1)
  const beta = Math.acos(cosBeta)
  const candidates = preferLowElbow ? [phi - beta, phi + beta] : [phi + beta, phi - beta]
  for (const t2 of candidates) {
    const elbowR = l1 * Math.sin(t2)
    const elbowY = ARM.shoulderY + l1 * Math.cos(t2)
    const t3 = normalizeAngle(Math.atan2(wristR - elbowR, wristY - elbowY) - t2)
    if (t2 < JOINTS[1].min * DEG || t2 > JOINTS[1].max * DEG) continue
    if (t3 < JOINTS[2].min * DEG || t3 > JOINTS[2].max * DEG) continue
    return { t2, t3 }
  }
  return null
}

function solve3x3(m: number[][], r: number[]): number[] | null {
  const det =
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  if (Math.abs(det) < 1e-10) return null
  const x =
    r[0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (r[1] * m[2][2] - m[1][2] * r[2]) +
    m[0][2] * (r[1] * m[2][1] - m[1][1] * r[2])
  const y =
    m[0][0] * (r[1] * m[2][2] - m[1][2] * r[2]) -
    r[0] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * r[2] - r[1] * m[2][0])
  const z =
    m[0][0] * (m[1][1] * r[2] - r[1] * m[2][1]) -
    m[0][1] * (m[1][0] * r[2] - r[1] * m[2][0]) +
    r[0] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  return [x / det, y / det, z / det]
}

/** 数值精修：用位置雅可比的阻尼最小二乘把 TCP 误差压到毫米级 */
function refineIk(target: Vec3, seed: number[], iterations = 5): number[] | null {
  const q = [...seed]
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const tcp = forwardKinematics(q)
    const ex = target.x - tcp.x
    const ey = target.y - tcp.y
    const ez = target.z - tcp.z
    if (Math.hypot(ex, ey, ez) < 0.0004) break

    const cols: number[][] = []
    for (let index = 0; index < 6; index += 1) {
      const step = 1e-4
      const probe = [...q]
      probe[index] += step
      const next = forwardKinematics(probe)
      cols.push([(next.x - tcp.x) / step, (next.y - tcp.y) / step, (next.z - tcp.z) / step])
    }

    const matrix = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ]
    for (let a = 0; a < 3; a += 1) {
      for (let b = 0; b < 3; b += 1) {
        let sum = 0
        for (let index = 0; index < 6; index += 1) sum += cols[index][a] * cols[index][b]
        matrix[a][b] = sum
      }
    }
    const damping = 0.01
    matrix[0][0] += damping
    matrix[1][1] += damping
    matrix[2][2] += damping

    const delta = solve3x3(matrix, [ex, ey, ez])
    if (!delta) return null
    const dq: number[] = []
    for (let index = 0; index < 6; index += 1) {
      dq.push(cols[index][0] * delta[0] + cols[index][1] * delta[1] + cols[index][2] * delta[2])
    }
    let scale = 1
    for (const value of dq) scale = Math.min(scale, 0.25 / Math.max(1e-6, Math.abs(value)))
    for (let index = 0; index < 6; index += 1) {
      const limit = limitOf(index)
      q[index] = Math.min(limit.max, Math.max(limit.min, q[index] + dq[index] * scale))
    }
  }
  const tcp = forwardKinematics(q)
  if (tcpDistance(tcp, target) > 0.0015) return null
  return q
}

/**
 * 解析逆解：J1 对准目标方位，J2/J3 两连杆求腕心，J5 把工具扳到竖直向下。
 * J4 / J6 保持当前值（不参与位置）。解不出来返回 null。
 */
export function solveIk(target: Vec3, seed: number[], preferLowElbow = true): IkSolution | null {
  const radius = Math.hypot(target.x, target.z)
  const theta1 = Math.atan2(target.x, target.z)
  if (Math.abs(theta1) > JOINTS[0].max * DEG) return null

  let wristR = radius
  let wristY = target.y + TOOL_CHAIN
  let solution: { t2: number; t3: number } | null = null

  for (let iteration = 0; iteration < 4; iteration += 1) {
    solution = twoLink(wristR, wristY, preferLowElbow)
    if (!solution) return null
    const t23 = solution.t2 + solution.t3
    wristR = radius - ARM.wristLink * Math.sin(t23)
    wristY = target.y + TOOL_CHAIN - ARM.wristLink * Math.cos(t23)
  }

  if (!solution) return null
  const { t2, t3 } = solution
  const t5 = normalizeAngle(Math.PI - t2 - t3)
  if (t5 < JOINTS[4].min * DEG || t5 > JOINTS[4].max * DEG) return null

  const joints = [theta1, t2, t3, seed[3] ?? 0, t5, seed[5] ?? 0]
  for (let index = 0; index < 6; index += 1) {
    const limit = limitOf(index)
    if (joints[index] < limit.min - 1e-6 || joints[index] > limit.max + 1e-6) return null
  }
  const tcp = forwardKinematics(joints)
  const error = Math.hypot(tcp.x - target.x, tcp.y - target.y, tcp.z - target.z)
  if (error > SIM.ikTolerance) return null
  const refined = refineIk(target, joints)
  if (refined) {
    const refinedTcp = forwardKinematics(refined)
    return { joints: refined, tcp: refinedTcp, error: tcpDistance(refinedTcp, target) }
  }
  return { joints, tcp, error }
}

export interface LimitViolation {
  index: number
  degree: number
  min: number
  max: number
}

export function checkLimits(joints: number[]): LimitViolation[] {
  const violations: LimitViolation[] = []
  joints.forEach((value, index) => {
    const spec = JOINTS[index]
    const degree = value * (180 / Math.PI)
    if (degree < spec.min - 0.001 || degree > spec.max + 0.001) {
      violations.push({ index, degree, min: spec.min, max: spec.max })
    }
  })
  return violations
}

export function isPoseValid(joints: number[]): boolean {
  return joints.length === 6 && checkLimits(joints).length === 0
}

/** TCP 到目标点的距离 */
export function tcpDistance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

export interface SingularityReport {
  level: 'ok' | 'near' | 'singular'
  reasons: string[]
}

/**
 * 奇异点近似判定（用于笛卡尔点动前拦截）：
 * - 腕部：J5 接近 0°，工具轴与腕轴共线；
 * - 肘部：肩到腕心距离接近两连杆和（伸直）或差（折叠）；
 * - 肩部：腕心落在底座回转轴附近，方位角不可靠。
 */
export function analyzeSingularity(joints: number[]): SingularityReport {
  const [, t2, t3, , t5] = joints
  const reasons: string[] = []
  let level: 'ok' | 'near' | 'singular' = 'ok'
  const mark = (next: 'near' | 'singular', reason: string) => {
    reasons.push(reason)
    if (next === 'singular' || level === 'ok') level = next
  }

  const wristAngle = Math.abs(normalizeAngle(t5))
  if (wristAngle < 3 * DEG) mark('singular', '腕部奇异')
  else if (wristAngle < 8 * DEG) mark('near', '腕部接近奇异')

  const t23 = t2 + t3
  const wristR = ARM.upperArm * Math.sin(t2) + ARM.foreArm * Math.sin(t23)
  const wristY = ARM.shoulderY + ARM.upperArm * Math.cos(t2) + ARM.foreArm * Math.cos(t23)
  const reach = Math.hypot(wristR, wristY - ARM.shoulderY)
  const maxReach = ARM.upperArm + ARM.foreArm
  const minReach = Math.abs(ARM.upperArm - ARM.foreArm)
  if (reach > maxReach - 0.03) mark('singular', '肘部伸直奇异')
  else if (reach > maxReach - 0.1) mark('near', '肘部接近伸直')
  if (reach < minReach + 0.06) mark('singular', '肘部折叠奇异')

  if (Math.abs(wristR) < 0.18) mark('near', '肩部奇异')

  return { level, reasons }
}

/** 关节是否接近限位（余量，度） */
export function nearLimit(joints: number[], margin = 3): number | null {
  for (let index = 0; index < 6; index += 1) {
    const spec = JOINTS[index]
    const degree = joints[index] * (180 / Math.PI)
    if (degree < spec.min + margin || degree > spec.max - margin) return index
  }
  return null
}

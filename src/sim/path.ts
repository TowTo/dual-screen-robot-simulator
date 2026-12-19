import { DEG, SAFE_POSE, type ProgramPoint, type ProgramStep, type Vec3 } from './config'
import { forwardKinematics } from './kinematics'

export interface PathSegment {
  kind: 'joint' | 'linear'
  held: boolean
  points: Vec3[]
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/**
 * 程序路径预览：
 * - MOVJ 在关节空间插值，MOVL 在 TCP 空间走直线；
 * - 夹爪闭合后视为携带工件，直到下一次张开；
 * - 只生成一遍程序的轨迹，不展开 LOOP。
 */
export function buildPathSegments(points: ProgramPoint[], steps: ProgramStep[]): PathSegment[] {
  if (points.length === 0 || steps.length === 0) return []
  const byId = new Map(points.map((point) => [point.id, point]))
  let joints = SAFE_POSE.map((degree) => degree * DEG)
  let tcp = forwardKinematics(joints)
  let held = false
  const segments: PathSegment[] = []

  for (const step of steps) {
    if (step.kind === 'MOVJ' || step.kind === 'MOVL') {
      const point = step.pointId ? byId.get(step.pointId) : undefined
      if (!point) continue
      if (step.kind === 'MOVJ') {
        const start = [...joints]
        const path: Vec3[] = []
        for (let index = 0; index <= 18; index += 1) {
          const t = index / 18
          path.push(forwardKinematics(start.map((value, axis) => lerp(value, point.joints[axis], t))))
        }
        segments.push({ kind: 'joint', held, points: path })
        joints = [...point.joints]
        tcp = forwardKinematics(joints)
      } else {
        const start = tcp
        const path: Vec3[] = []
        for (let index = 0; index <= 14; index += 1) {
          const t = index / 14
          path.push({
            x: lerp(start.x, point.tcp.x, t),
            y: lerp(start.y, point.tcp.y, t),
            z: lerp(start.z, point.tcp.z, t),
          })
        }
        segments.push({ kind: 'linear', held, points: path })
        joints = [...point.joints]
        tcp = { ...point.tcp }
      }
    } else if (step.kind === 'GRIP') {
      held = step.gripper === 'close'
    }
  }

  return segments
}

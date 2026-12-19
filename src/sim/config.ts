/**
 * 双屏机械手仿真器：全部常量与机械参数。
 * 关节角以弧度存于运行时，面板与配置里用角度书写。
 */

export const DEG = Math.PI / 180
export const RAD = 180 / Math.PI

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface JointSpec {
  id: number
  label: string
  name: string
  /** 关节限位（度） */
  min: number
  max: number
  /** 最大角速度（度/秒） */
  maxSpeed: number
  /** 回零角（度） */
  zero: number
}

/** 六轴：J1 底座回转、J2 肩、J3 肘、J4 腕转、J5 腕摆、J6 法兰转 */
export const JOINTS: JointSpec[] = [
  { id: 0, label: 'J1', name: '底座回转', min: -170, max: 170, maxSpeed: 150, zero: 0 },
  { id: 1, label: 'J2', name: '大臂俯仰', min: -70, max: 115, maxSpeed: 130, zero: 0 },
  { id: 2, label: 'J3', name: '小臂俯仰', min: -150, max: 115, maxSpeed: 150, zero: 0 },
  { id: 3, label: 'J4', name: '腕部回转', min: -180, max: 180, maxSpeed: 320, zero: 0 },
  { id: 4, label: 'J5', name: '腕部摆动', min: -130, max: 130, maxSpeed: 300, zero: 0 },
  { id: 5, label: 'J6', name: '法兰旋转', min: -360, max: 360, maxSpeed: 420, zero: 0 },
]

/** 连杆几何（米）。肩部距底座顶 0.63，肩高 0.95。 */
export const ARM = {
  baseTop: 0.32,
  shoulderY: 0.95,
  upperArm: 0.82,
  foreArm: 0.76,
  /** J4 腕心 → J5 */
  wristLink: 0.2,
  /** J5 → J6 */
  wristLink2: 0.16,
  /** J6 → 法兰盘 */
  flange: 0.14,
  /** 法兰 → TCP（落在夹爪两指中心） */
  tool: 0.075,
} as const

/** J5 之后到 TCP 的直线段长度（用于解析逆解与正解） */
export const TOOL_CHAIN = ARM.wristLink2 + ARM.flange + ARM.tool

/** 机械臂工作台面高度 */
export const TABLE_TOP = 0.92

export const LAYOUT = {
  floorSize: 26,
  workbench: { x: 0, z: 1.10, width: 2.26, depth: 0.96, height: TABLE_TOP, thickness: 0.07 },
  bin: { x: -0.78, z: 1.08, height: 0.13 },
  station: { x: 0.04, z: 1.16, size: 0.4 },
  tray: { x: 0.62, z: 1.02, size: 0.52 },
  conveyor: { z: -1.34, length: 3.6, width: 0.56, height: 0.58 },
  beacon: { x: 1.78, z: -1.85 },
} as const

/** 工件尺寸（米）：直径 0.14、高 0.07 */
export const PIECE_RADIUS = 0.07
export const PIECE_HALF_HEIGHT = 0.035
/** 成品托盘码垛层距 */
export const TRAY_LAYER_STEP = 0.072
export const TRAY_LAYERS = 2

/** 点位与抓取判定 */
export const SIM = {
  tickIntervalMs: 16,
  /** 关节到位判定（弧度） */
  jointEpsilon: 0.004,
  /** 夹爪有效夹持半径（米）：只有工件中心进入两指之间才吸附 */
  graspRadius: 0.085,
  /** 逆解 TCP 误差上限（米） */
  ikTolerance: 0.03,
  /** MOVL 线速度（米/秒） */
  linearSpeed: 0.34,
  /** 夹爪开合速度（每秒） */
  gripperSpeed: 3.2,
  /** 程序状态刷新到界面的间隔（毫秒） */
  uiThrottleMs: 90,
} as const

/** 工件物理属性（轻量刚体近似，用于抓取与落料表现） */
export const PHYSICS = {
  /** 重力加速度 m/s² */
  gravity: 9.81,
  /** 单件质量 kg */
  pieceMass: 0.36,
  /** 台面 / 托盘摩擦系数 */
  friction: 0.42,
  /** 接触回弹系数 */
  restitution: 0.18,
  /** 低于该竖直速度即视为静止 m/s */
  settleSpeed: 0.28,
  /** 最多回弹次数 */
  maxBounces: 2,
  /** 释放时水平跟随速度 m/s */
  slideSpeed: 0.9,
} as const

export const WORKPIECE_SLOTS = {
  station: { x: LAYOUT.station.x, y: TABLE_TOP + 0.1 + PIECE_HALF_HEIGHT, z: LAYOUT.station.z },
  tray: [
    { x: 0.5, y: TABLE_TOP + 0.03 + PIECE_HALF_HEIGHT, z: 0.88 },
    { x: 0.74, y: TABLE_TOP + 0.03 + PIECE_HALF_HEIGHT, z: 0.88 },
    { x: 0.5, y: TABLE_TOP + 0.03 + PIECE_HALF_HEIGHT, z: 1.16 },
    { x: 0.74, y: TABLE_TOP + 0.03 + PIECE_HALF_HEIGHT, z: 1.16 },
  ],
} as const

export type TrayModeId = 'single' | 'row3' | 'grid2' | 'grid6'

export interface TrayModeSpec {
  id: TrayModeId
  label: string
  short: string
  count: number
  binWidth: number
  binDepth: number
  slots: Vec3[]
}

const TRAY_CENTER = { x: -0.78, z: 1.08 } as const
const TRAY_Y = TABLE_TOP + 0.02 + PIECE_HALF_HEIGHT

function traySlot(x: number, z: number): Vec3 {
  return { x, y: TRAY_Y, z }
}

/** 来料料盘模式：所有模式都以料盘中心为基准，默认程序对准中心即可夹到最近一件 */
export const TRAY_MODES: Record<TrayModeId, TrayModeSpec> = {
  single: {
    id: 'single',
    label: '单工位料盘',
    short: '单件',
    count: 1,
    binWidth: 0.3,
    binDepth: 0.3,
    slots: [traySlot(TRAY_CENTER.x, TRAY_CENTER.z)],
  },
  row3: {
    id: 'row3',
    label: '三工位直线料盘',
    short: '1×3',
    count: 3,
    binWidth: 0.54,
    binDepth: 0.3,
    slots: [-0.18, 0, 0.18].map((dx) => traySlot(TRAY_CENTER.x + dx, TRAY_CENTER.z)),
  },
  grid2: {
    id: 'grid2',
    label: '2×2 矩阵料盘',
    short: '2×2',
    count: 4,
    binWidth: 0.4,
    binDepth: 0.36,
    slots: [
      [-0.09, -0.08],
      [0.09, -0.08],
      [-0.09, 0.08],
      [0.09, 0.08],
    ].map(([dx, dz]) => traySlot(TRAY_CENTER.x + dx, TRAY_CENTER.z + dz)),
  },
  grid6: {
    id: 'grid6',
    label: '3×2 矩阵料盘',
    short: '3×2',
    count: 6,
    binWidth: 0.54,
    binDepth: 0.36,
    slots: [-0.18, 0, 0.18].flatMap((dx) =>
      [-0.08, 0.08].map((dz) => traySlot(TRAY_CENTER.x + dx, TRAY_CENTER.z + dz)),
    ),
  },
}

export const TRAY_MODE_LIST: TrayModeSpec[] = (['single', 'row3', 'grid2', 'grid6'] as TrayModeId[]).map(
  (id) => TRAY_MODES[id],
)

/** 安全位（度）：折臂待机，工具朝下，TCP 悬在工作台中部上方 */
export const SAFE_POSE = [0, 30, 60, 0, 90, 0]

export const MODE_LABEL = {
  manual: '手动',
  program: '编程',
  auto: '自动',
} as const

export type SimMode = keyof typeof MODE_LABEL

export type SimStatus = 'IDLE' | 'RUNNING' | 'PAUSED' | 'ESTOP' | 'DONE' | 'ERROR'

export type StepKind = 'MOVJ' | 'MOVL' | 'WAIT' | 'GRIP' | 'DELAY' | 'LOOP'

export interface ProgramStep {
  id: string
  kind: StepKind
  pointId?: string
  gripper?: 'open' | 'close'
  ms?: number
  count?: number
  signal?: 'DI0' | 'DI1'
}

export interface ProgramPoint {
  id: string
  name: string
  joints: number[]
  gripper: number
  tcp: Vec3
}

export const STEP_LABEL: Record<StepKind, string> = {
  MOVJ: '关节运动',
  MOVL: '直线运动',
  WAIT: '等待信号',
  GRIP: '夹爪',
  DELAY: '延时',
  LOOP: '循环',
}

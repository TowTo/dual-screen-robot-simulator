import * as THREE from 'three'

import { ARM, LAYOUT, PIECE_HALF_HEIGHT, PIECE_RADIUS, TABLE_TOP, TRAY_MODES, WORKPIECE_SLOTS, type TrayModeId, type Vec3 } from './config'
import { sceneColor } from './palette'

export interface SelectableInfo {
  id: string
  label: string
  meta: string
}

export interface AssemblyNode {
  id: string
  label: string
  object: THREE.Object3D
  explode?: Vec3
  children?: AssemblyNode[]
}

export interface AssemblyPart {
  id: string
  label: string
  object: THREE.Object3D
}

export interface AssemblyGroup {
  id: string
  label: string
  parts: AssemblyPart[]
  expandable: boolean
}

export interface RobotModel {
  root: THREE.Group
  pivots: THREE.Object3D[]
  tcp: THREE.Object3D
  setGripper: (open: number) => void
  applyJoints: (joints: number[]) => void
  highlightParts: THREE.Object3D[]
  assembly: AssemblyNode[]
  parts: AssemblyGroup[]
}

export type PieceState = 'bin' | 'station' | 'tray' | 'held' | 'falling' | 'settled' | 'buffer'

export interface WorkpieceModel {
  id: string
  group: THREE.Group
  slot: 'bin' | 'station' | 'tray' | 'held'
  state: PieceState
  attached: boolean
  /** 落地接触次数，用于属性面板展示碰撞状态 */
  collisions: number
}

export interface BeaconLights {
  red: THREE.MeshStandardMaterial
  amber: THREE.MeshStandardMaterial
  green: THREE.MeshStandardMaterial
}

export interface CellModel {
  root: THREE.Group
  robot: RobotModel
  assembly: AssemblyNode[]
  parts: AssemblyGroup[]
  renderParts: THREE.Object3D[]
  workpieces: WorkpieceModel[]
  beacon: BeaconLights
  stationGlow: THREE.MeshStandardMaterial
  releaseTrayCount: () => number
  registerTrayRelease: () => void
  resetWorkpieces: () => void
  setTrayMode: (mode: TrayModeId) => void
}

function standard(color: THREE.Color, roughness = 0.55, metalness = 0.25): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness })
}

function emissive(color: THREE.Color, intensity = 0.9): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color.clone(),
    emissiveIntensity: intensity,
    roughness: 0.5,
    metalness: 0.1,
  })
}

function radialTexture(alpha: number, tint: THREE.Color, size = 256): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    const rgb = `${Math.round(tint.r * 255)}, ${Math.round(tint.g * 255)}, ${Math.round(tint.b * 255)}`
    gradient.addColorStop(0, `rgba(${rgb}, ${alpha})`)
    gradient.addColorStop(0.55, `rgba(${rgb}, ${alpha * 0.55})`)
    gradient.addColorStop(1, `rgba(${rgb}, 0)`)
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, size, size)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function markSelectable(object: THREE.Object3D, info: SelectableInfo): void {
  object.userData.selectable = info
  object.traverse((child) => {
    if (!child.userData.selectable) child.userData.selectable = info
  })
}

function addBox(
  parent: THREE.Object3D,
  size: [number, number, number],
  position: [number, number, number],
  material: THREE.Material,
  options: { cast?: boolean; receive?: boolean; rotation?: [number, number, number] } = {},
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material)
  mesh.position.set(position[0], position[1], position[2])
  if (options.rotation) mesh.rotation.set(options.rotation[0], options.rotation[1], options.rotation[2])
  mesh.castShadow = options.cast ?? true
  mesh.receiveShadow = options.receive ?? true
  parent.add(mesh)
  return mesh
}

function addCylinder(
  parent: THREE.Object3D,
  radiusTop: number,
  radiusBottom: number,
  height: number,
  position: [number, number, number],
  material: THREE.Material,
  options: { cast?: boolean; receive?: boolean; rotation?: [number, number, number]; radial?: number } = {},
): THREE.Mesh {
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, options.radial ?? 28)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.set(position[0], position[1], position[2])
  if (options.rotation) mesh.rotation.set(options.rotation[0], options.rotation[1], options.rotation[2])
  mesh.castShadow = options.cast ?? true
  mesh.receiveShadow = options.receive ?? true
  parent.add(mesh)
  return mesh
}

/** 六轴机械手：六个 pivot 各自只有一个自由度，关节角是唯一状态来源 */
export function createRobot(): RobotModel {
  const body = standard(sceneColor('--scene-robot-body'), 0.52, 0.06)
  const bodyMid = standard(sceneColor('--scene-robot-body-light'), 0.5, 0.06)
  const bodyDeep = standard(sceneColor('--scene-robot-body-deep'), 0.55, 0.1)
  const dark = standard(sceneColor('--scene-robot-joint'), 0.35, 0.72)
  const graphite = standard(sceneColor('--scene-robot-joint-light'), 0.38, 0.68)
  const accent = standard(sceneColor('--scene-accent'), 0.42, 0.3)
  const accentBright = standard(sceneColor('--scene-accent-bright'), 0.42, 0.3)
  body.emissive.copy(body.color).multiplyScalar(0.05)
  bodyMid.emissive.copy(bodyMid.color).multiplyScalar(0.06)
  bodyDeep.emissive.copy(bodyDeep.color).multiplyScalar(0.05)

  const root = new THREE.Group()
  root.name = 'robot'

  // 底座
  const base = new THREE.Group()
  root.add(base)
  addCylinder(base, 0.46, 0.5, 0.1, [0, 0.05, 0], graphite, { radial: 40 })
  addCylinder(base, 0.38, 0.44, 0.16, [0, 0.17, 0], dark, { radial: 40 })
  addCylinder(base, 0.3, 0.3, 0.03, [0, 0.265, 0], accent, { radial: 40 })
  for (let i = 0; i < 4; i += 1) {
    const angle = (Math.PI / 2) * i + Math.PI / 4
    addBox(
      base,
      [0.16, 0.05, 0.1],
      [Math.cos(angle) * 0.55, 0.025, Math.sin(angle) * 0.55],
      graphite,
      { rotation: [0, -angle, 0] },
    )
  }
  markSelectable(base, { id: 'robot-base', label: '底座 / J1', meta: '回转轴 · 减速机壳体' })

  // J1 回转
  const j1 = new THREE.Group()
  j1.position.y = ARM.baseTop
  base.add(j1)
  addCylinder(j1, 0.27, 0.3, 0.3, [0, 0.15, 0], body, { radial: 36 })
  addCylinder(j1, 0.285, 0.285, 0.05, [0, 0.02, 0], accentBright, { radial: 36 })
  addBox(j1, [0.34, 0.12, 0.34], [0, 0.28, 0], bodyMid)
  markSelectable(j1, { id: 'robot-j1', label: 'J1 底座回转', meta: '限位 ±170° · 150°/s' })

  // J2 肩
  const j2 = new THREE.Group()
  j2.position.y = 0.63
  j1.add(j2)
  addCylinder(j2, 0.2, 0.2, 0.44, [0, 0, 0], dark, { rotation: [0, 0, Math.PI / 2], radial: 30 })
  addCylinder(j2, 0.225, 0.225, 0.06, [0.23, 0, 0], accent, { rotation: [0, 0, Math.PI / 2], radial: 30 })
  addCylinder(j2, 0.225, 0.225, 0.06, [-0.23, 0, 0], accent, { rotation: [0, 0, Math.PI / 2], radial: 30 })
  markSelectable(j2, { id: 'robot-j2', label: 'J2 大臂俯仰', meta: '限位 -70°…115° · 130°/s' })

  // 大臂
  addBox(j2, [0.26, ARM.upperArm - 0.1, 0.3], [0, ARM.upperArm / 2, 0], body)
  addBox(j2, [0.1, ARM.upperArm - 0.16, 0.32], [0.18, ARM.upperArm / 2, 0], bodyDeep)
  addBox(j2, [0.1, ARM.upperArm - 0.16, 0.32], [-0.18, ARM.upperArm / 2, 0], bodyDeep)
  addBox(j2, [0.28, 0.05, 0.31], [0, 0.2, 0], accent)

  // J3 肘
  const j3 = new THREE.Group()
  j3.position.y = ARM.upperArm
  j2.add(j3)
  addCylinder(j3, 0.165, 0.165, 0.36, [0, 0, 0], dark, { rotation: [0, 0, Math.PI / 2], radial: 28 })
  addCylinder(j3, 0.185, 0.185, 0.05, [0.2, 0, 0], accent, { rotation: [0, 0, Math.PI / 2], radial: 28 })
  addCylinder(j3, 0.185, 0.185, 0.05, [-0.2, 0, 0], accent, { rotation: [0, 0, Math.PI / 2], radial: 28 })
  markSelectable(j3, { id: 'robot-j3', label: 'J3 小臂俯仰', meta: '限位 -150°…115° · 150°/s' })

  // 小臂
  addBox(j3, [0.2, ARM.foreArm - 0.08, 0.24], [0, ARM.foreArm / 2, 0], body)
  addBox(j3, [0.215, 0.045, 0.255], [0, 0.24, 0], bodyDeep)
  addBox(j3, [0.215, 0.045, 0.255], [0, ARM.foreArm - 0.24, 0], bodyDeep)

  // J4 腕部回转
  const j4 = new THREE.Group()
  j4.position.y = ARM.foreArm
  j3.add(j4)
  addCylinder(j4, 0.115, 0.13, 0.12, [0, 0.01, 0], dark, { radial: 26 })
  addCylinder(j4, 0.12, 0.12, 0.16, [0, ARM.wristLink / 2, 0], bodyMid, { radial: 26 })
  addCylinder(j4, 0.125, 0.125, 0.035, [0, ARM.wristLink - 0.03, 0], accent, { radial: 26 })
  markSelectable(j4, { id: 'robot-j4', label: 'J4 腕部回转', meta: '限位 ±180° · 320°/s' })

  // J5 腕部摆动
  const j5 = new THREE.Group()
  j5.position.y = ARM.wristLink
  j4.add(j5)
  addCylinder(j5, 0.1, 0.1, 0.24, [0, 0, 0], dark, { rotation: [0, 0, Math.PI / 2], radial: 24 })
  addCylinder(j5, 0.105, 0.105, 0.16, [0, ARM.wristLink2 / 2, 0], body, { radial: 24 })
  markSelectable(j5, { id: 'robot-j5', label: 'J5 腕部摆动', meta: '限位 ±130° · 300°/s' })

  // J6 法兰旋转
  const j6 = new THREE.Group()
  j6.position.y = ARM.wristLink2
  j5.add(j6)
  addCylinder(j6, 0.085, 0.085, 0.05, [0, 0.03, 0], accentBright, { radial: 24 })
  addCylinder(j6, 0.095, 0.095, 0.14, [0, 0.12, 0], graphite, { radial: 24 })
  addBox(j6, [0.2, 0.06, 0.13], [0, 0.21, 0], graphite)
  markSelectable(j6, { id: 'robot-j6', label: 'J6 法兰旋转', meta: '限位 ±360° · 420°/s' })

  // 夹爪
  const gripper = new THREE.Group()
  gripper.position.y = ARM.flange
  j6.add(gripper)
  addBox(gripper, [0.26, 0.05, 0.16], [0, 0, 0], dark)
  addBox(gripper, [0.05, 0.03, 0.13], [0, 0.028, 0], accent)

  const fingerL = addBox(gripper, [0.03, 0.095, 0.06], [-0.07, 0.0725, 0], graphite)
  const fingerR = addBox(gripper, [0.03, 0.095, 0.06], [0.07, 0.0725, 0], graphite)
  addBox(gripper, [0.035, 0.03, 0.065], [-0.07, 0.13, 0], accentBright)
  addBox(gripper, [0.035, 0.03, 0.065], [0.07, 0.13, 0], accentBright)
  markSelectable(gripper, { id: 'robot-gripper', label: '夹爪', meta: '两指平行夹爪 · 行程 26mm' })

  const tcp = new THREE.Object3D()
  tcp.name = 'tcp'
  tcp.position.y = ARM.tool
  gripper.add(tcp)

  const tcpMarker = new THREE.Mesh(
    new THREE.SphereGeometry(0.018, 12, 10),
    new THREE.MeshBasicMaterial({ color: sceneColor('--scene-accent'), transparent: true, opacity: 0.9 }),
  )
  tcp.add(tcpMarker)

  const applyJoints = (joints: number[]) => {
    j1.rotation.y = joints[0]
    j2.rotation.x = joints[1]
    j3.rotation.x = joints[2]
    j4.rotation.y = joints[3]
    j5.rotation.x = joints[4]
    j6.rotation.y = joints[5]
  }

  applyJoints([0, 0, 0, 0, 0, 0])

  // 关节显影用：圆柱壳体 / 端盖与 J6 法兰标记为关节件，其余臂杆保持普通零件
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    if (mesh.geometry instanceof THREE.CylinderGeometry) mesh.userData.jointPart = true
  })
  for (const child of j6.children) {
    if ((child as THREE.Mesh).isMesh) child.userData.jointPart = true
  }
  gripper.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (mesh.isMesh) mesh.userData.jointPart = true
  })

  const partGroups: AssemblyGroup[] = []
  const pushPartGroup = (id: string, label: string, object: THREE.Object3D, labels: string[]) => {
    const meshes = object.children.filter((child) => (child as THREE.Mesh).isMesh) as THREE.Mesh[]
    partGroups.push({
      id,
      label,
      expandable: true,
      parts: meshes.map((mesh, index) => ({
        id: `${id}-${index}`,
        label: labels[index] ?? `零件 ${index + 1}`,
        object: mesh,
      })),
    })
  }
  pushPartGroup('base', '底座', base, ['底座壳体', '底座法兰', '底座端盖', '地脚 1', '地脚 2', '地脚 3', '地脚 4'])
  pushPartGroup('j1', 'J1 底座回转', j1, ['回转壳体', '回转环', '连接块'])
  pushPartGroup('j2', 'J2 大臂', j2, ['关节轴', '左端盖', '右端盖', '大臂', '左护板', '右护板', '加强筋'])
  pushPartGroup('j3', 'J3 小臂', j3, ['关节轴', '左端盖', '右端盖', '小臂', '上端板', '下端板'])
  pushPartGroup('j4', 'J4 腕部回转', j4, ['回转壳体', '连接段', '腕部环'])
  pushPartGroup('j5', 'J5 腕部摆动', j5, ['摆动轴', '连接段'])
  pushPartGroup('j6', 'J6 法兰', j6, ['法兰环', '法兰座', '法兰块'])
  pushPartGroup('gripper', '夹爪', gripper, ['夹爪基座', '夹爪盖', '左指', '右指', '左指尖', '右指尖'])

  const assembly: AssemblyNode[] = [
    {
      id: 'robot-base',
      label: '底座 / J1 回转',
      object: base,
      explode: { x: 0, y: 0, z: 0 },
      children: [
        {
          id: 'robot-j1',
          label: 'J1 底座回转',
          object: j1,
          explode: { x: 0, y: 0.08, z: 0 },
          children: [
            {
              id: 'robot-j2',
              label: 'J2 大臂',
              object: j2,
              explode: { x: 0, y: 0.18, z: 0 },
              children: [
                {
                  id: 'robot-j3',
                  label: 'J3 小臂',
                  object: j3,
                  explode: { x: 0, y: 0.18, z: 0 },
                  children: [
                    {
                      id: 'robot-j4',
                      label: 'J4 腕部回转',
                      object: j4,
                      explode: { x: 0, y: 0.14, z: 0 },
                      children: [
                        {
                          id: 'robot-j5',
                          label: 'J5 腕部摆动',
                          object: j5,
                          explode: { x: 0, y: 0.12, z: 0 },
                          children: [
                            {
                              id: 'robot-j6',
                              label: 'J6 法兰',
                              object: j6,
                              explode: { x: 0, y: 0.1, z: 0 },
                              children: [
                                {
                                  id: 'robot-gripper',
                                  label: '夹爪',
                                  object: gripper,
                                  explode: { x: 0, y: 0.1, z: 0 },
                                },
                              ],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ]

  return {
    root,
    pivots: [j1, j2, j3, j4, j5, j6],
    tcp,
    applyJoints,
    highlightParts: [base, j1, j2, j3, j4, j5, j6, gripper],
    assembly,
    parts: partGroups,
    setGripper(open: number) {
      const offset = 0.085 + open * 0.05
      fingerL.position.x = -offset
      fingerR.position.x = offset
    },
  }
}

function createWorkpiece(index: number): WorkpieceModel {
  const group = new THREE.Group()
  group.name = `workpiece-${index}`
  const shell = standard(sceneColor('--scene-workpiece'), 0.45, 0.25)
  const dark = standard(sceneColor('--scene-workpiece-deep'), 0.5, 0.3)
  const metal = standard(sceneColor('--scene-metal-light'), 0.3, 0.7)

  addCylinder(group, PIECE_RADIUS, PIECE_RADIUS, PIECE_HALF_HEIGHT * 2, [0, 0, 0], shell, { radial: 32 })
  addCylinder(group, 0.026, 0.026, PIECE_HALF_HEIGHT * 2 + 0.004, [0, 0, 0], metal, { radial: 24 })
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.006, 8, 32), dark)
  ring.rotation.x = Math.PI / 2
  ring.position.y = PIECE_HALF_HEIGHT
  ring.castShadow = true
  group.add(ring)
  for (let i = 0; i < 4; i += 1) {
    const angle = (Math.PI / 2) * i
    addCylinder(
      group,
      0.011,
      0.011,
      0.01,
      [Math.cos(angle) * 0.056, PIECE_HALF_HEIGHT + 0.003, Math.sin(angle) * 0.056],
      metal,
      { radial: 12 },
    )
  }
  const model: WorkpieceModel = {
    id: `piece-${index}`,
    group,
    slot: 'bin',
    state: 'bin',
    attached: false,
    collisions: 0,
  }
  markSelectable(group, { id: model.id, label: `工件 W${index + 1}`, meta: '法兰盘 · 来料' })
  return model
}

export function createCell(): CellModel {
  const root = new THREE.Group()
  root.name = 'assembly-cell'

  const floorMat = standard(sceneColor('--scene-floor'), 0.96, 0.02)
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(LAYOUT.floorSize, LAYOUT.floorSize), floorMat)
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  root.add(floor)

  const grid = new THREE.GridHelper(
    LAYOUT.floorSize,
    LAYOUT.floorSize * 2,
    sceneColor('--scene-grid'),
    sceneColor('--scene-grid'),
  )
  grid.position.y = 0.003
  const gridMaterial = grid.material as THREE.LineBasicMaterial
  gridMaterial.transparent = true
  gridMaterial.opacity = 0.55
  root.add(grid)

  const accent = standard(sceneColor('--scene-accent'), 0.5, 0.25)
  const steel = standard(sceneColor('--scene-workbench'), 0.55, 0.4)
  const steelDark = standard(sceneColor('--scene-metal-graphite'), 0.4, 0.65)
  const crateMat = standard(sceneColor('--scene-crate'), 0.7, 0.12)
  const beltMat = standard(sceneColor('--scene-conveyor-belt'), 0.85, 0.05)
  const conveyorMat = standard(sceneColor('--scene-conveyor'), 0.5, 0.5)

  // 安全范围环
  const zone = new THREE.Mesh(
    new THREE.RingGeometry(1.86, 1.9, 72),
    new THREE.MeshBasicMaterial({ color: sceneColor('--scene-accent'), transparent: true, opacity: 0.4, side: THREE.DoubleSide }),
  )
  zone.rotation.x = -Math.PI / 2
  zone.position.y = 0.005
  root.add(zone)

  // 工作台（整组，可单独隐藏）
  const bench = LAYOUT.workbench
  const benchGroup = new THREE.Group()
  benchGroup.position.set(bench.x, 0, bench.z)
  root.add(benchGroup)
  addBox(
    benchGroup,
    [bench.width, bench.thickness, bench.depth],
    [0, TABLE_TOP - bench.thickness / 2, 0],
    steel,
    { receive: true },
  )
  markSelectable(benchGroup, { id: 'workbench', label: '装配工作台', meta: `台面 ${TABLE_TOP.toFixed(2)} m · 钢结构` })
  const legOffsetX = bench.width / 2 - 0.16
  const legOffsetZ = bench.depth / 2 - 0.14
  const legHeight = TABLE_TOP - bench.thickness
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addBox(benchGroup, [0.1, legHeight, 0.1], [sx * legOffsetX, legHeight / 2, sz * legOffsetZ], steelDark)
    }
  }
  addBox(benchGroup, [bench.width - 0.3, 0.06, 0.07], [0, 0.16, -legOffsetZ], steelDark)
  addBox(benchGroup, [0.07, 0.06, bench.depth - 0.3], [-legOffsetX, 0.16, 0], steelDark)

  // 棚拍地面：柔光池 + 工作台接触阴影（程序化生成的径向渐变，无外部贴图）
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(8.4, 8.4),
    new THREE.MeshBasicMaterial({
      map: radialTexture(0.1, sceneColor('--scene-metal-light')),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  )
  pool.rotation.x = -Math.PI / 2
  pool.position.y = 0.002
  pool.renderOrder = 1
  root.add(pool)

  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(bench.width + 1.1, bench.depth + 1.1),
    new THREE.MeshBasicMaterial({
      map: radialTexture(0.3, sceneColor('--scene-metal-graphite')),
      transparent: true,
      depthWrite: false,
    }),
  )
  contact.rotation.x = -Math.PI / 2
  contact.position.set(bench.x, 0.004, bench.z)
  contact.renderOrder = 1
  root.add(contact)

  // 来料料盘（开口朝上，按模式重建槽位）
  const bin = LAYOUT.bin
  const binGroup = new THREE.Group()
  binGroup.position.set(bin.x, TABLE_TOP, bin.z)
  root.add(binGroup)
  const slotRingMaterial = new THREE.MeshBasicMaterial({
    color: sceneColor('--scene-metal-deep'),
    transparent: true,
    opacity: 0.5,
  })

  const rebuildBin = (mode: TrayModeId) => {
    for (const child of [...binGroup.children]) {
      binGroup.remove(child)
      child.traverse((object) => {
        const mesh = object as THREE.Mesh
        mesh.geometry?.dispose()
      })
    }
    const spec = TRAY_MODES[mode]
    const width = spec.binWidth
    const depth = spec.binDepth
    const height = bin.height
    addBox(binGroup, [width, 0.02, depth], [0, 0.01, 0], crateMat)
    addBox(binGroup, [width, height, 0.02], [0, height / 2, -depth / 2], crateMat)
    addBox(binGroup, [width, height, 0.02], [0, height / 2, depth / 2], crateMat)
    addBox(binGroup, [0.02, height, depth], [-width / 2, height / 2, 0], crateMat)
    addBox(binGroup, [0.02, height, depth], [width / 2, height / 2, 0], crateMat)
    addBox(binGroup, [width + 0.03, 0.025, 0.03], [0, height, -depth / 2], accent)
    addBox(binGroup, [width + 0.03, 0.025, 0.03], [0, height, depth / 2], accent)
    for (const slot of spec.slots) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.078, 0.09, 24), slotRingMaterial)
      ring.rotation.x = -Math.PI / 2
      ring.position.set(slot.x - bin.x, 0.024, slot.z - bin.z)
      binGroup.add(ring)
    }
    markSelectable(binGroup, {
      id: 'bin',
      label: '来料料盘',
      meta: `${spec.label} · ${spec.count} 工位 · DI0 来料检测`,
    })
  }

  // 装配工位
  const station = LAYOUT.station
  const stationGroup = new THREE.Group()
  stationGroup.position.set(station.x, TABLE_TOP, station.z)
  root.add(stationGroup)
  addBox(stationGroup, [station.size, 0.06, station.size], [0, 0.03, 0], steelDark)
  addBox(stationGroup, [station.size - 0.1, 0.04, station.size - 0.1], [0, 0.08, 0], steel)
  const stationGlow = emissive(sceneColor('--scene-accent'), 0.12)
  addBox(stationGroup, [0.02, 0.12, 0.02], [-0.12, 0.16, -0.12], stationGlow)
  addBox(stationGroup, [0.02, 0.12, 0.02], [0.12, 0.16, -0.12], stationGlow)
  addBox(stationGroup, [0.02, 0.12, 0.02], [-0.12, 0.16, 0.12], stationGlow)
  addBox(stationGroup, [0.02, 0.12, 0.02], [0.12, 0.16, 0.12], stationGlow)
  const stationRing = new THREE.Mesh(
    new THREE.RingGeometry(0.2, 0.215, 40),
    new THREE.MeshBasicMaterial({ color: sceneColor('--scene-accent-bright'), transparent: true, opacity: 0.55 }),
  )
  stationRing.rotation.x = -Math.PI / 2
  stationRing.position.y = 0.102
  stationGroup.add(stationRing)
  markSelectable(stationGroup, { id: 'station', label: '装配工位', meta: '定位夹具 · DI1 工位就绪' })

  // 成品托盘
  const tray = LAYOUT.tray
  const trayGroup = new THREE.Group()
  trayGroup.position.set(tray.x, TABLE_TOP, tray.z)
  root.add(trayGroup)
  addBox(trayGroup, [tray.size, 0.03, tray.size], [0, 0.015, 0], crateMat)
  addBox(trayGroup, [tray.size, 0.05, 0.02], [0, 0.04, -tray.size / 2], crateMat)
  addBox(trayGroup, [tray.size, 0.05, 0.02], [0, 0.04, tray.size / 2], crateMat)
  addBox(trayGroup, [0.02, 0.05, tray.size], [-tray.size / 2, 0.04, 0], crateMat)
  addBox(trayGroup, [0.02, 0.05, tray.size], [tray.size / 2, 0.04, 0], crateMat)
  for (const slot of WORKPIECE_SLOTS.tray) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.075, 0.088, 28),
      new THREE.MeshBasicMaterial({ color: sceneColor('--scene-metal-deep'), transparent: true, opacity: 0.6 }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.set(slot.x - tray.x, 0.032, slot.z - tray.z)
    trayGroup.add(ring)
  }
  markSelectable(trayGroup, { id: 'tray', label: '成品托盘', meta: '四个槽位 · 成品计数' })

  // 输送带
  const conveyor = LAYOUT.conveyor
  const conv = new THREE.Group()
  conv.position.set(0, 0, conveyor.z)
  root.add(conv)
  addBox(conv, [conveyor.length, 0.08, conveyor.width], [0, conveyor.height, 0], conveyorMat)
  addBox(conv, [conveyor.length - 0.1, 0.02, conveyor.width - 0.12], [0, conveyor.height + 0.05, 0], beltMat)
  addBox(conv, [conveyor.length, 0.06, 0.05], [0, conveyor.height + 0.08, -conveyor.width / 2 + 0.03], accent)
  addBox(conv, [conveyor.length, 0.06, 0.05], [0, conveyor.height + 0.08, conveyor.width / 2 - 0.03], accent)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addBox(conv, [0.08, conveyor.height, 0.08], [sx * (conveyor.length / 2 - 0.2), conveyor.height / 2, sz * (conveyor.width / 2 - 0.08)], steelDark)
    }
  }
  for (let i = 0; i < 9; i += 1) {
    const x = -conveyor.length / 2 + 0.4 + i * ((conveyor.length - 0.8) / 8)
    addCylinder(conv, 0.035, 0.035, conveyor.width - 0.1, [x, conveyor.height + 0.06, 0], steelDark, {
      rotation: [Math.PI / 2, 0, 0],
      radial: 16,
    })
  }
  markSelectable(conv, { id: 'conveyor', label: '输送带', meta: '节拍来料 · 双导轨' })

  // 状态灯塔
  const beaconGroup = new THREE.Group()
  beaconGroup.position.set(LAYOUT.beacon.x, 0, LAYOUT.beacon.z)
  beaconGroup.scale.setScalar(0.82)
  root.add(beaconGroup)
  addCylinder(beaconGroup, 0.06, 0.075, 1.55, [0, 0.775, 0], steelDark, { radial: 18 })
  addCylinder(beaconGroup, 0.14, 0.14, 0.05, [0, 0.05, 0], steelDark, { radial: 24 })
  const beaconBase = addCylinder(beaconGroup, 0.125, 0.125, 0.22, [0, 1.62, 0], steelDark, { radial: 24 })
  beaconBase.castShadow = true
  const beaconRed = emissive(sceneColor('--scene-beacon-red'), 0.15)
  const beaconAmber = emissive(sceneColor('--scene-beacon-amber'), 0.15)
  const beaconGreen = emissive(sceneColor('--scene-beacon-green'), 0.15)
  addCylinder(beaconGroup, 0.11, 0.11, 0.14, [0, 1.79, 0], beaconRed, { radial: 24 })
  addCylinder(beaconGroup, 0.11, 0.11, 0.14, [0, 1.94, 0], beaconAmber, { radial: 24 })
  addCylinder(beaconGroup, 0.11, 0.11, 0.14, [0, 2.09, 0], beaconGreen, { radial: 24 })
  addCylinder(beaconGroup, 0.13, 0.13, 0.04, [0, 2.19, 0], steelDark, { radial: 24 })
  markSelectable(beaconGroup, { id: 'beacon', label: '状态灯塔', meta: '红 / 黄 / 绿 三色指示' })

  // 机械手
  const robot = createRobot()
  root.add(robot.root)
  robot.root.position.set(0, 0, 0)

  // 工件：最多 6 件，按料盘模式显示与摆放
  const workpieces: WorkpieceModel[] = []
  for (let index = 0; index < 6; index += 1) {
    const piece = createWorkpiece(index)
    piece.group.visible = false
    root.add(piece.group)
    workpieces.push(piece)
  }

  let trayCount = 0
  let activeTrayMode: TrayModeId = 'row3'

  const applyTrayMode = (mode: TrayModeId) => {
    activeTrayMode = mode
    rebuildBin(mode)
    trayCount = 0
    const spec = TRAY_MODES[mode]
    workpieces.forEach((piece, index) => {
      const slot = spec.slots[index]
      if (!slot) {
        piece.group.visible = false
        piece.attached = false
        piece.slot = 'bin'
        piece.state = 'bin'
        return
      }
      root.attach(piece.group)
      piece.group.position.set(slot.x, slot.y, slot.z)
      piece.group.quaternion.identity()
      piece.group.visible = true
      piece.slot = 'bin'
      piece.state = 'bin'
      piece.attached = false
      piece.collisions = 0
    })
  }

  applyTrayMode(activeTrayMode)

  const benchMeshes = benchGroup.children.filter((child) => (child as THREE.Mesh).isMesh) as THREE.Mesh[]
  const benchLabels = ['台面', '台腿 1', '台腿 2', '台腿 3', '台腿 4', '横撑 1', '横撑 2']
  const singleGroup = (id: string, label: string, object: THREE.Object3D): AssemblyGroup => ({
    id,
    label,
    expandable: false,
    parts: [{ id, label: '整体', object }],
  })
  const parts: AssemblyGroup[] = [
    ...robot.parts,
    {
      id: 'workbench',
      label: '装配工作台',
      expandable: true,
      parts: benchMeshes.map((mesh, index) => ({
        id: `workbench-${index}`,
        label: benchLabels[index] ?? `构件 ${index + 1}`,
        object: mesh,
      })),
    },
    singleGroup('bin', '来料料盘', binGroup),
    singleGroup('station', '装配工位', stationGroup),
    singleGroup('tray', '成品托盘', trayGroup),
    singleGroup('conveyor', '输送带', conv),
    singleGroup('beacon', '状态灯塔', beaconGroup),
  ]

  const assembly: AssemblyNode[] = [
    { id: 'robot', label: '六轴机械臂', object: robot.root, children: robot.assembly },
    { id: 'workbench', label: '装配工作台', object: benchGroup },
    { id: 'bin', label: '来料料盘', object: binGroup },
    { id: 'station', label: '装配工位', object: stationGroup },
    { id: 'tray', label: '成品托盘', object: trayGroup },
    { id: 'conveyor', label: '输送带', object: conv },
    { id: 'beacon', label: '状态灯塔', object: beaconGroup },
  ]

  return {
    root,
    robot,
    assembly,
    parts,
    renderParts: [benchGroup, binGroup, stationGroup, trayGroup, conv, beaconGroup, robot.root],
    workpieces,
    beacon: { red: beaconRed, amber: beaconAmber, green: beaconGreen },
    stationGlow,
    releaseTrayCount: () => trayCount,
    registerTrayRelease: () => {
      trayCount += 1
    },
    resetWorkpieces: () => {
      applyTrayMode(activeTrayMode)
    },
    setTrayMode: (mode) => {
      applyTrayMode(mode)
    },
  }
}

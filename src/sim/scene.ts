import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

import type { Vec3 } from './config'
import type { AssemblyNode, CellModel } from './models'
import type { PathSegment } from './path'
import { sceneColor } from './palette'

export type RenderMode = 'solid' | 'xray' | 'section' | 'wire' | 'assembly' | 'explode'

interface MeshState {
  mesh: THREE.Mesh
  original: THREE.Material | THREE.Material[]
  cloned?: THREE.Material | THREE.Material[]
  isRobot: boolean
  isJoint: boolean
}

type MaterialStyle = RenderMode | 'joint' | 'ghost'

interface CameraTween {
  fromPosition: THREE.Vector3
  toPosition: THREE.Vector3
  fromTarget: THREE.Vector3
  toTarget: THREE.Vector3
  elapsed: number
  duration: number
}

/**
 * 只负责渲染与相机：场景搭建、灯光、OrbitControls、每帧渲染。
 * 机械臂运动与程序状态机在 control.ts，按固定步长独立推进，不写在这里。
 */
export class SceneManager {
  readonly scene = new THREE.Scene()
  readonly camera: THREE.PerspectiveCamera
  readonly renderer: THREE.WebGLRenderer
  readonly controls: OrbitControls
  readonly cell: CellModel

  private canvas: HTMLCanvasElement
  private frameId = 0
  private resizeObserver: ResizeObserver
  private tween: CameraTween | null = null
  /** 上一次画布的宽高比，用来判断是不是横竖屏切换 */
  private lastAspect = 0
  private meshStates: MeshState[] = []
  private assemblyPositions = new Map<THREE.Object3D, THREE.Vector3>()
  private assemblyExplode = new Map<THREE.Object3D, Vec3>()
  private sectionPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0.3)
  private pathGroup = new THREE.Group()
  private pathVisible = true
  private fpsWindow = { frames: 0, elapsed: 0, value: 0 }
  private onFps?: (fps: number) => void
  private frameListeners = new Set<() => void>()
  private userMoved = false
  private disposed = false
  private mode: RenderMode = 'solid'
  private jointIsolate = false
  private hemi: THREE.HemisphereLight
  private key: THREE.DirectionalLight
  private fill: THREE.DirectionalLight
  private rim: THREE.DirectionalLight

  constructor(canvas: HTMLCanvasElement, cell: CellModel, onFps?: (fps: number) => void) {
    this.canvas = canvas
    this.cell = cell
    this.onFps = onFps

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.24

    this.scene.fog = new THREE.FogExp2(sceneColor('--scene-sky-bottom'), 0.018)

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 90)
    this.camera.position.set(3.55, 2.75, 4.35)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.target.set(0.05, 0.98, 0.78)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.075
    this.controls.rotateSpeed = 0.7
    this.controls.panSpeed = 0.65
    this.controls.zoomSpeed = 0.85
    // 最近距离要能贴近末端：执行器 / 工位 / 料盘 / 托盘几个预设是 0.9–1.6 m，
    // 之前卡在 2.5 m，点这些视角只会轻微靠近，看起来像“没对准 TCP”。
    this.controls.minDistance = 0.85
    this.controls.maxDistance = 11
    this.controls.minPolarAngle = 0.2
    this.controls.maxPolarAngle = Math.PI / 2 - 0.055
    this.controls.screenSpacePanning = false
    this.controls.addEventListener('start', () => {
      this.userMoved = true
    })
    this.controls.update()

    this.scene.add(cell.root)
    this.renderer.localClippingEnabled = true

    const robotSet = new Set<THREE.Object3D>()
    cell.robot.root.traverse((object) => robotSet.add(object))
    cell.renderParts.forEach((part) => {
      part.traverse((object) => {
        const mesh = object as THREE.Mesh
        if (!(mesh as THREE.Mesh).isMesh) return
        this.meshStates.push({
          mesh,
          original: mesh.material,
          isRobot: robotSet.has(mesh),
          isJoint: mesh.userData.jointPart === true,
        })
      })
    })
    const collectAssembly = (nodes: AssemblyNode[]) => {
      nodes.forEach((node) => {
        this.assemblyPositions.set(node.object, node.object.position.clone())
        if (node.explode) this.assemblyExplode.set(node.object, node.explode)
        if (node.children) collectAssembly(node.children)
      })
    }
    collectAssembly(cell.assembly)
    this.pathGroup.renderOrder = 14
    this.scene.add(this.pathGroup)

    this.hemi = new THREE.HemisphereLight(
      sceneColor('--scene-sky-top'),
      sceneColor('--scene-floor'),
      2.0,
    )
    this.scene.add(this.hemi)

    const key = new THREE.DirectionalLight(sceneColor('--scene-metal-light'), 3.6)
    key.position.set(4.6, 7.4, 4.2)
    key.target.position.set(0, 0.82, 0.62)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.camera.near = 1
    key.shadow.camera.far = 26
    key.shadow.camera.left = -4.2
    key.shadow.camera.right = 4.2
    key.shadow.camera.top = 4.2
    key.shadow.camera.bottom = -4.2
    key.shadow.bias = -0.0004
    key.shadow.normalBias = 0.022
    key.shadow.radius = 2.5
    this.key = key
    this.scene.add(key)
    this.scene.add(key.target)

    this.fill = new THREE.DirectionalLight(sceneColor('--scene-sky-top'), 0.9)
    this.fill.position.set(-5, 3.2, -4)
    this.scene.add(this.fill)

    // 冷色轮廓光：只勾机械臂与台面的边缘，增加金属层次，不改变主光方向
    this.rim = new THREE.DirectionalLight(sceneColor('--scene-accent'), 0.55)
    this.rim.position.set(-4.5, 2.6, -5.2)
    this.scene.add(this.rim)

    this.resizeObserver = new ResizeObserver(() => this.resize())
    if (canvas.parentElement) this.resizeObserver.observe(canvas.parentElement)
    this.resize()

    this.loop = this.loop.bind(this)
    this.frameId = requestAnimationFrame(this.loop)
  }

  private resize(): void {
    const parent = this.canvas.parentElement
    if (!parent) return
    const width = Math.max(1, parent.clientWidth)
    const height = Math.max(1, parent.clientHeight)
    const aspect = width / height
    // 横竖屏切换会让画布长宽比大幅变化（竖屏 0.5、横屏 2+）。这时如果还沿用
    // 切换前的镜头距离和朝向，机械手很容易整个跑出画面，所以按新画布重新取景。
    const switched = this.lastAspect > 0 && Math.abs(aspect - this.lastAspect) > this.lastAspect * 0.15
    this.lastAspect = aspect
    this.renderer.setSize(width, height, false)
    this.camera.aspect = aspect
    this.camera.updateProjectionMatrix()
    if (switched) this.resetView()
    else if (!this.userMoved) this.frameForAspect()
  }

  /** 竖屏 / 窄视口自动拉远取景，避免机械臂占满画面 */
  private frameForAspect(): void {
    const target = this.controls.target
    const direction = new THREE.Vector3(0.67, 0.33, 0.66).normalize()
    const aspect = Math.max(0.3, this.camera.aspect)
    const distance = aspect < 0.85 ? 6.7 : aspect < 1.4 ? 5.15 : aspect < 3 ? 4.25 : 3.6
    this.camera.position.copy(target).addScaledVector(direction, distance)
    this.camera.lookAt(target)
    this.controls.update()
  }

  private loop(): void {
    if (this.disposed) return
    this.frameId = requestAnimationFrame(this.loop)
    const delta = Math.min(0.05, this.tickClock())
    this.advanceTween(delta)
    this.controls.update()
    this.clampCamera()
    this.frameListeners.forEach((listener) => listener())
    this.renderer.render(this.scene, this.camera)
    this.measureFps(delta)
  }

  private clock = new THREE.Clock()

  private tickClock(): number {
    return this.clock.getDelta()
  }

  private clampCamera(): void {
    const camera = this.camera
    if (camera.position.y < 0.42) {
      camera.position.y = 0.42
      this.controls.update()
    }
    const target = this.controls.target
    target.x = THREE.MathUtils.clamp(target.x, -4.5, 4.5)
    target.y = THREE.MathUtils.clamp(target.y, 0.2, 2.6)
    target.z = THREE.MathUtils.clamp(target.z, -4.5, 4.5)
  }

  private measureFps(delta: number): void {
    this.fpsWindow.frames += 1
    this.fpsWindow.elapsed += delta
    if (this.fpsWindow.elapsed >= 0.5) {
      this.fpsWindow.value = Math.round(this.fpsWindow.frames / this.fpsWindow.elapsed)
      this.fpsWindow.frames = 0
      this.fpsWindow.elapsed = 0
      this.onFps?.(this.fpsWindow.value)
    }
  }

  private advanceTween(delta: number): void {
    if (!this.tween) return
    const tween = this.tween
    tween.elapsed += delta
    const progress = Math.min(1, tween.elapsed / tween.duration)
    const eased = progress < 0.5 ? 4 * progress * progress * progress : 1 - Math.pow(-2 * progress + 2, 3) / 2
    this.camera.position.lerpVectors(tween.fromPosition, tween.toPosition, eased)
    this.controls.target.lerpVectors(tween.fromTarget, tween.toTarget, eased)
    if (progress >= 1) this.tween = null
  }

  private startTween(position: THREE.Vector3, target: THREE.Vector3): void {
    this.tween = {
      fromPosition: this.camera.position.clone(),
      toPosition: position,
      fromTarget: this.controls.target.clone(),
      toTarget: target,
      elapsed: 0,
      duration: 0.72,
    }
  }

  /** 平滑推镜到某个可选中对象 */
  /** 注册渲染前回调（只用于选中框等视觉跟随，不承载运动逻辑） */
  onFrame(listener: () => void): () => void {
    this.frameListeners.add(listener)
    return () => {
      this.frameListeners.delete(listener)
    }
  }

  focusObject(object: THREE.Object3D): void {
    const box = new THREE.Box3().setFromObject(object)
    if (box.isEmpty()) return
    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    const radius = Math.max(0.16, size.length() * 0.5)
    this.focusPoint({ x: center.x, y: center.y, z: center.z }, Math.max(1.5, radius * 3.1))
  }

  /** 平滑推镜到空间中的一点 */
  focusPoint(point: Vec3, distance = 2.6): void {
    const direction = new THREE.Vector3()
      .subVectors(this.camera.position, this.controls.target)
      .normalize()
    if (direction.y < 0.16) direction.y = 0.16
    direction.normalize()
    const target = new THREE.Vector3(point.x, point.y, point.z)
    const position = target.clone().add(direction.multiplyScalar(distance))
    position.y = Math.max(0.5, position.y)
    this.startTween(position, target)
  }

  resetView(): void {
    this.userMoved = false
    const target = new THREE.Vector3(0.05, 1.05, 0.9)
    const direction = new THREE.Vector3(0.67, 0.33, 0.66).normalize()
    const distance = this.camera.aspect < 0.85 ? 7.2 : this.camera.aspect < 1.4 ? 5.6 : this.camera.aspect < 3 ? 4.6 : 3.9
    this.startTween(target.clone().addScaledVector(direction, distance), target)
  }

  topView(): void {
    this.startTween(new THREE.Vector3(0.1, 6.4, 0.9), new THREE.Vector3(0.1, 0.95, 0.9))
  }

  setRenderMode(mode: RenderMode): void {
    this.mode = mode
    this.applyMaterials()
  }

  /** 关节显影：关节件保持实心并加自发光，其余零件退成极淡的幽灵层 */
  setJointIsolate(on: boolean): void {
    this.jointIsolate = on
    this.applyMaterials()
  }

  /** 暗 / 明两档光照：明亮模式只提亮视口，不改零件固有色 */
  setBrightness(level: 'dark' | 'light'): void {
    const light = level === 'light'
    this.renderer.toneMappingExposure = light ? 1.55 : 1.3
    this.hemi.intensity = light ? 2.5 : 2.1
    this.key.intensity = light ? 4.1 : 3.55
    this.fill.intensity = light ? 1.0 : 0.9
    this.rim.intensity = light ? 0.7 : 0.55
    if (this.scene.fog instanceof THREE.FogExp2) this.scene.fog.density = light ? 0.011 : 0.015
  }

  private applyMaterials(): void {
    this.restorePositions()
    this.restoreMaterials()
    if (this.mode === 'explode') this.applyExplode()
    for (const state of this.meshStates) {
      if (this.mode === 'assembly' && !state.isRobot) continue
      const style = this.styleFor(state)
      if (!style) continue
      state.cloned = style
      state.mesh.material = style
    }
  }

  private styleFor(state: MeshState): THREE.Material | THREE.Material[] | null {
    if (this.jointIsolate) {
      if (state.isJoint) return this.cloneMaterial(state.original, 'joint', state.isRobot)
      return this.cloneMaterial(state.original, 'ghost', state.isRobot)
    }
    if (this.mode === 'solid' || this.mode === 'explode') return null
    return this.cloneMaterial(state.original, this.mode, state.isRobot)
  }

  private cloneMaterial(
    material: THREE.Material | THREE.Material[],
    mode: MaterialStyle,
    isRobot: boolean,
  ): THREE.Material | THREE.Material[] {
    if (Array.isArray(material)) return material.map((item) => this.cloneOne(item, mode, isRobot))
    return this.cloneOne(material, mode, isRobot)
  }

  private cloneOne(material: THREE.Material, mode: MaterialStyle, isRobot: boolean): THREE.Material {
    const cloned = material.clone()
    const standard = cloned as THREE.MeshStandardMaterial
    if (mode === 'xray') {
      cloned.transparent = true
      cloned.opacity = 0.16
      cloned.depthWrite = false
      cloned.side = THREE.DoubleSide
    } else if (mode === 'wire') {
      if ('wireframe' in standard) standard.wireframe = true
      cloned.transparent = true
      cloned.opacity = 0.85
      cloned.depthWrite = false
    } else if (mode === 'assembly') {
      cloned.transparent = true
      cloned.opacity = 0.45
      cloned.depthWrite = false
      cloned.side = THREE.DoubleSide
      if (isRobot && 'emissive' in standard) standard.emissive.copy(standard.color).multiplyScalar(0.08)
    } else if (mode === 'section') {
      cloned.clippingPlanes = [this.sectionPlane]
      cloned.clipShadows = true
    } else if (mode === 'joint') {
      cloned.transparent = false
      cloned.depthWrite = true
      if ('emissive' in standard) {
        standard.emissive.copy(standard.color).multiplyScalar(0.45)
        standard.emissiveIntensity = 1
      }
    } else if (mode === 'ghost') {
      cloned.transparent = true
      cloned.opacity = 0.08
      cloned.depthWrite = false
      cloned.side = THREE.DoubleSide
    }
    return cloned
  }

  private disposeMaterial(material: THREE.Material | THREE.Material[]): void {
    if (Array.isArray(material)) material.forEach((item) => item.dispose())
    else material.dispose()
  }

  private restoreMaterials(): void {
    this.meshStates.forEach((state) => {
      if (state.cloned) {
        this.disposeMaterial(state.cloned)
        state.cloned = undefined
      }
      state.mesh.material = state.original
    })
  }

  private restorePositions(): void {
    this.assemblyPositions.forEach((position, object) => object.position.copy(position))
  }

  private applyExplode(): void {
    this.assemblyExplode.forEach((offset, object) => {
      const base = this.assemblyPositions.get(object)
      if (!base) return
      object.position.set(base.x + offset.x, base.y + offset.y, base.z + offset.z)
    })
  }

  setSection(value: number): void {
    this.sectionPlane.constant = -1.6 + Math.max(0, Math.min(1, value)) * 3.4
  }

  frontView(): void {
    this.userMoved = false
    this.startTween(new THREE.Vector3(0.05, 1.38, 4.5), new THREE.Vector3(0.05, 1.0, 1.0))
  }

  setPathSegments(segments: PathSegment[]): void {
    for (const child of [...this.pathGroup.children]) {
      const line = child as THREE.Line
      line.geometry.dispose()
      if (Array.isArray(line.material)) line.material.forEach((material) => material.dispose())
      else line.material.dispose()
      this.pathGroup.remove(line)
    }
    segments.forEach((segment) => {
      if (segment.points.length < 2) return
      const geometry = new THREE.BufferGeometry().setFromPoints(
        segment.points.map((point) => new THREE.Vector3(point.x, point.y, point.z)),
      )
      const colorKey =
        segment.kind === 'joint'
          ? segment.held
            ? '--scene-path-joint-held'
            : '--scene-path-joint'
          : segment.held
            ? '--scene-path-linear-held'
            : '--scene-path-linear'
      const material = new THREE.LineBasicMaterial({
        color: sceneColor(colorKey),
        transparent: true,
        opacity: segment.held ? 0.95 : 0.66,
        depthTest: false,
        depthWrite: false,
      })
      const line = new THREE.Line(geometry, material)
      line.renderOrder = 15
      line.frustumCulled = false
      this.pathGroup.add(line)
    })
    this.pathGroup.visible = this.pathVisible
  }

  setPathVisible(visible: boolean): void {
    this.pathVisible = visible
    this.pathGroup.visible = visible
  }

  dispose(): void {
    this.disposed = true
    this.restoreMaterials()
    this.setPathSegments([])
    cancelAnimationFrame(this.frameId)
    this.resizeObserver.disconnect()
    this.controls.dispose()
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (mesh.geometry) mesh.geometry.dispose()
      const material = mesh.material
      if (Array.isArray(material)) material.forEach((item) => item.dispose())
      else if (material) material.dispose()
    })
    this.renderer.dispose()
  }
}

import * as THREE from 'three'

import type { CellModel, SelectableInfo } from './models'
import { sceneColor } from './palette'

export interface Selection {
  object: THREE.Object3D
  info: SelectableInfo
}

/** Raycaster 选中 + 橙色包围盒高亮；不参与机械臂运动 */
export class InteractionManager {
  private raycaster = new THREE.Raycaster()
  private pointer = new THREE.Vector2()
  private press: { x: number; y: number; time: number } | null = null
  private helper: THREE.BoxHelper | null = null
  private selection: Selection | null = null
  private frameOff?: () => void

  constructor(
    private canvas: HTMLCanvasElement,
    private camera: THREE.PerspectiveCamera,
    private scene: THREE.Scene,
    private cell: CellModel,
    private onChange: (selection: Selection | null) => void,
    registerFrame?: (listener: () => void) => () => void,
  ) {
    canvas.addEventListener('pointerdown', this.handleDown)
    canvas.addEventListener('pointerup', this.handleUp)
    canvas.addEventListener('pointermove', this.handleMove)
    canvas.addEventListener('pointerleave', this.handleLeave)
    if (registerFrame) this.frameOff = registerFrame(() => this.helper?.update())
  }

  private handleDown = (event: PointerEvent): void => {
    this.press = { x: event.clientX, y: event.clientY, time: performance.now() }
  }

  private handleUp = (event: PointerEvent): void => {
    const press = this.press
    this.press = null
    if (!press) return
    const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y)
    if (moved > 7 || performance.now() - press.time > 650) return
    this.pick(event.clientX, event.clientY)
  }

  private handleLeave = (): void => {
    this.press = null
    this.canvas.style.cursor = 'grab'
  }

  private handleMove = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse') return
    const hit = this.raycast(event.clientX, event.clientY)
    this.canvas.style.cursor = hit ? 'pointer' : 'grab'
  }

  private raycast(clientX: number, clientY: number): Selection | null {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hits = this.raycaster.intersectObject(this.cell.root, true)
    for (const hit of hits) {
      let node: THREE.Object3D | null = hit.object
      while (node && !node.userData.selectable) node = node.parent
      if (node?.userData.selectable) {
        return { object: node, info: node.userData.selectable as SelectableInfo }
      }
    }
    return null
  }

  private pick(clientX: number, clientY: number): void {
    const hit = this.raycast(clientX, clientY)
    if (!hit) {
      this.clear()
      return
    }
    if (this.selection?.object === hit.object) {
      this.onChange(hit)
      return
    }
    this.apply(hit)
  }

  private apply(selection: Selection): void {
    this.selection = selection
    if (this.helper) {
      this.scene.remove(this.helper)
      this.helper.geometry.dispose()
      const material = this.helper.material as THREE.Material
      material.dispose()
      this.helper = null
    }
    const helper = new THREE.BoxHelper(selection.object, sceneColor('--scene-selection'))
    const material = helper.material as THREE.LineBasicMaterial
    material.depthTest = false
    material.transparent = true
    material.opacity = 0.92
    helper.renderOrder = 20
    this.scene.add(helper)
    this.helper = helper
    this.onChange(selection)
  }

  getSelection(): Selection | null {
    return this.selection
  }

  clear(): void {
    this.selection = null
    if (this.helper) {
      this.scene.remove(this.helper)
      this.helper.geometry.dispose()
      ;(this.helper.material as THREE.Material).dispose()
      this.helper = null
    }
    this.onChange(null)
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.handleDown)
    this.canvas.removeEventListener('pointerup', this.handleUp)
    this.canvas.removeEventListener('pointermove', this.handleMove)
    this.canvas.removeEventListener('pointerleave', this.handleLeave)
    this.frameOff?.()
    this.clear()
  }
}

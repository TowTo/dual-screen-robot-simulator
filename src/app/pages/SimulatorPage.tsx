import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Camera, Crosshair, Focus, Radio, RotateCcw, Route, X } from 'lucide-react'

import { RobotController } from '@/sim/control'
import { InteractionManager, type Selection } from '@/sim/interaction'
import { createCell } from '@/sim/models'
import { SceneManager } from '@/sim/scene'
import { RunBar } from '@/sim/ui/RunBar'
import { ExperiencePanel, TeachDock, type ExperienceKind, type TeachFocus } from '@/sim/ui/ExperiencePanel'
import { LanDialog } from '@/sim/ui/LanDialog'
import { LanRemote } from '@/sim/ui/LanRemote'
import { type SimMode, type StepKind, type TrayModeId } from '@/sim/config'
import { lanAvailable } from '@/sim/net/lan'
import { pairingReady } from '@/sim/net/pairing'
import { lanBus } from '@/sim/net/lanBus'
import { LandscapeControls, LandscapeInfo } from '@/sim/ui/LandscapePanels'
import { TopBar } from '@/sim/ui/TopBar'
import type { LayoutPreference } from '@/sim/ui/DisplayMenu'
import { Btn, Segmented } from '@/sim/ui/primitives'
import { useToast } from '@/shared/ui/Toast'
import { invokeNative } from '@/shared/bridge'
import { storage } from '@/shared/lib/storage'
import { cn } from '@/shared/lib/cn'
import { AnimatedNumber, useCursorGlow, useRipple } from '@/shared/lib/motion'

interface Runtime {
  controller: RobotController
  scene: SceneManager
  interaction: InteractionManager
}

const TUTORIAL_SEEN_KEY = 'robot-cell.tutorial.seen'
const LAN_GUIDE_KEY = 'robot-cell.lanGuide.seen'


function TopBarConnected({
  runtime,
  fps,
  experience,
  onExperienceChange,
  landscape,
  layoutPreference,
  onLayoutChange,
  appearance,
  onToggleAppearance,
  onOpenLan,
  lanHost,
}: {
  runtime: Runtime
  fps: number
  experience: ExperienceKind | null
  onExperienceChange: (kind: ExperienceKind) => void
  landscape: boolean
  layoutPreference: LayoutPreference
  onLayoutChange: (value: LayoutPreference) => void
  appearance: 'dark' | 'light'
  onToggleAppearance: () => void
  onOpenLan: () => void
  lanHost: { code: string; remotes: number } | null
}) {
  const snapshot = useSyncExternalStore(runtime.controller.subscribe, runtime.controller.getSnapshot)
  return (
    <TopBar
      controller={runtime.controller}
      snapshot={snapshot}
      fps={fps}
      experience={experience}
      onExperienceChange={onExperienceChange}
      landscape={landscape}
      layoutPreference={layoutPreference}
      onLayoutChange={onLayoutChange}
      appearance={appearance}
      onToggleAppearance={onToggleAppearance}
      onOpenLan={onOpenLan}
      lanHost={lanHost}
    />
  )
}

const PIECE_STATE_LABEL: Record<string, string> = {
  bin: '料盘待取',
  station: '工位就位',
  tray: '成品托盘',
  held: '夹持中',
  falling: '自由落体',
  settled: '已落位',
  buffer: '台面缓冲区',
}

function SelectionHud({
  runtime,
  selection,
  onClose,
}: {
  runtime: Runtime
  selection: Selection
  onClose: () => void
}) {
  const snapshot = useSyncExternalStore(runtime.controller.subscribe, runtime.controller.getSnapshot)
  const piece = snapshot.pieces.find((item) => item.id === selection.info.id)
  return (
    <div className="motion-rise pointer-events-auto absolute left-3 top-3 z-10 w-[208px] rounded-md border border-border bg-surface/95 p-2 shadow-md backdrop-blur-md max-lg:w-[184px]">
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <p className="truncate text-caption font-semibold text-foreground">{selection.info.label}</p>
          <p className="truncate text-caption text-muted-foreground">{selection.info.meta}</p>
        </div>
        <button
          type="button"
          aria-label="取消选中"
          onClick={onClose}
          className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      </div>
      {piece && (
        <div className="mt-1.5 space-y-1 rounded-sm border border-border bg-muted/40 px-1.5 py-1">
          <div className="flex items-center justify-between text-caption">
            <span className="text-muted-foreground">物理状态</span>
            <span
              className={cn(
                'rounded-full border px-1.5 py-0.5 font-medium',
                piece.state === 'held' && 'border-primary/40 bg-primary/10 text-primary',
                piece.state === 'falling' && 'border-warning/40 bg-warning/10 text-warning',
                piece.state === 'buffer' && 'border-warning/40 bg-warning/10 text-warning',
                piece.state === 'tray' && 'border-success/40 bg-success/10 text-success',
                (piece.state === 'bin' || piece.state === 'station' || piece.state === 'settled') &&
                  'border-border bg-surface text-muted-foreground',
              )}
            >
              {PIECE_STATE_LABEL[piece.state] ?? piece.state}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1 font-mono text-caption tabular-nums text-muted-foreground">
            <span>{piece.mass.toFixed(2)} kg</span>
            <span>μ {piece.friction.toFixed(2)}</span>
            <span>e {piece.restitution.toFixed(2)}</span>
          </div>
          <p className="text-caption text-muted-foreground">碰撞接触 <AnimatedNumber value={piece.collisions} /> 次</p>
        </div>
      )}
      <Btn size="sm" className="mt-1.5 w-full" onClick={() => runtime.scene.focusObject(selection.object)}>
        <Crosshair className="size-3.5" /> 聚焦
      </Btn>
    </div>
  )
}

function TourHighlight({ target }: { target?: string }) {
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null)

  useEffect(() => {
    if (!target) {
      setRect(null)
      return
    }
    const update = () => {
      const element = document.querySelector<HTMLElement>(`[data-tour="${target}"]`)
      if (!element) {
        setRect(null)
        return
      }
      const box = element.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) {
        setRect(null)
        return
      }
      setRect({ left: box.left, top: box.top, width: box.width, height: box.height })
    }
    update()
    const timer = window.setInterval(update, 140)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [target])

  if (!rect) return null
  return (
    <div
      data-tour-highlight={target}
      className="pointer-events-none fixed z-[93]"
      style={{ left: rect.left - 5, top: rect.top - 5, width: rect.width + 10, height: rect.height + 10 }}
    >
      <span
        className="motion-pulse-ring absolute inset-0 rounded-md border border-primary"
        style={{ boxShadow: '0 0 0 4px rgb(var(--primary) / 0.18)' }}
      />
    </div>
  )
}

/** 首次进入：指向右上「局域网」按钮的引导，点开会打开主机 / 遥控器配对 */
function LanOnboarding({ onOpen, onDismiss }: { onOpen: () => void; onDismiss: () => void }) {
  return (
    <>
      <div className="fixed inset-0 z-[92] bg-background/45" aria-hidden onClick={onDismiss} />
      <TourHighlight target="lan" />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="lan-guide-title"
        className="motion-pop fixed right-3 z-[95] w-[min(92vw,360px)] overflow-hidden rounded-lg border border-border bg-surface shadow-md"
        style={{ top: 'calc(env(safe-area-inset-top, 0px) + 56px)' }}
      >
        <header className="flex items-start gap-2 border-b border-hairline px-3 py-2.5">
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
            <Radio className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="lan-guide-title" className="text-body font-semibold leading-tight text-foreground">
              局域网双屏连接
            </h2>
            <p className="text-caption text-muted-foreground">两台设备连同一个 WiFi</p>
          </div>
          <button
            type="button"
            aria-label="关闭引导"
            onClick={onDismiss}
            className="flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="space-y-1.5 px-3 py-2.5">
          <p className="flex gap-2 text-caption text-foreground">
            <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-caption text-primary">1</span>
            这台选「主机」——只负责显示仿真
          </p>
          <p className="flex gap-2 text-caption text-foreground">
            <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-caption text-primary">2</span>
            另一台选「遥控器」——负责全部操作
          </p>
          <p className="pl-6 text-caption text-muted-foreground">
            输入主机屏幕上的 4 位房间号即可直连，数据点对点，不经过服务器。
          </p>
        </div>

        <footer className="flex gap-1.5 border-t border-hairline px-3 py-2.5">
          <Btn size="sm" variant="ghost" className="flex-1" onClick={onDismiss}>
            稍后再说
          </Btn>
          <Btn size="sm" variant="primary" className="flex-1" onClick={onOpen}>
            <Radio className="size-3.5" /> 打开局域网设置
          </Btn>
        </footer>
        <p className="px-3 pb-2.5 text-caption text-muted-foreground">也可以先单机试玩，之后随时点右上角「局域网」。</p>
      </section>
    </>
  )
}

function ViewportActions({
  scene,
  top = false,
  pathVisible = true,
  onTogglePath,
  jointIsolate = false,
  onToggleJoint,
}: {
  scene: SceneManager
  top?: boolean
  pathVisible?: boolean
  onTogglePath?: () => void
  jointIsolate?: boolean
  onToggleJoint?: () => void
}) {
  return (
    <div className={cn('pointer-events-none absolute right-3 z-10 flex gap-1', top ? 'top-2' : 'bottom-3')}>
      <Btn
        size="sm"
        active={jointIsolate}
        className="pointer-events-auto bg-surface/95 backdrop-blur-md"
        onClick={onToggleJoint}
        title="关节显影：关节实心高亮，其余零件幽灵化"
      >
        <Focus className="size-3.5" /> 关节
      </Btn>
      <Btn
        size="sm"
        active={pathVisible}
        className="pointer-events-auto bg-surface/95 backdrop-blur-md"
        onClick={onTogglePath}
        title="显示 / 隐藏程序轨迹"
      >
        <Route className="size-3.5" /> 路径
      </Btn>
      <Btn size="sm" className="pointer-events-auto bg-surface/95 backdrop-blur-md" onClick={() => scene.resetView()} title="复位视角">
        <RotateCcw className="size-3.5" /> 视角
      </Btn>
      <Btn size="sm" className="pointer-events-auto bg-surface/95 backdrop-blur-md" onClick={() => scene.topView()} title="俯视">
        <Camera className="size-3.5" /> 俯视
      </Btn>
    </div>
  )
}

function LandscapeRunOverlay({ controller }: { controller: RobotController }) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-3">
      <RunBar controller={controller} snapshot={snapshot} compact />
    </div>
  )
}

/**
 * 布局只有两端：竖屏 / 横屏。由按钮直接决定，**不跟随重力感应，也不跟随窗口比例**；
 * 手动选择会本地记住，App 内同时调用原生 setScreenOrientation 把屏幕真正翻过去。
 * 首次进入按屏幕比例给一个初始值，此后一律以手动选择为准。
 */
function useLayoutPreference(): {
  landscape: boolean
  preference: LayoutPreference
  setPreference: (value: LayoutPreference) => void
} {
  const [preference, setPreferenceState] = useState<LayoutPreference>(() => {
    const saved = storage.get<string>('robot-cell.layout.preference', '')
    if (saved === 'landscape' || saved === 'on') return 'landscape'
    if (saved === 'portrait' || saved === 'off') return 'portrait'
    return window.matchMedia('(min-aspect-ratio: 5/4)').matches ? 'landscape' : 'portrait'
  })

  useEffect(() => {
    if (import.meta.env.VITE_APP_TARGET === 'pwa') return
    void invokeNative('setScreenOrientation', { orientation: preference }).catch(() => {
      // 网页预览 / 旧版壳不支持时只切换布局，不阻断操作
    })
  }, [preference])

  const setPreference = (value: LayoutPreference) => {
    setPreferenceState(value)
    storage.set('robot-cell.layout.preference', value)
  }

  return { landscape: preference === 'landscape', preference, setPreference }
}

export function SimulatorPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { toast } = useToast()
  const toastRef = useRef(toast)
  toastRef.current = toast
  const [runtime, setRuntime] = useState<Runtime | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [experience, setExperience] = useState<ExperienceKind | null>(null)
  const [lanGuide, setLanGuide] = useState(() => !storage.get<boolean>(LAN_GUIDE_KEY, false))
  const [teachFocus, setTeachFocus] = useState<TeachFocus | null>(null)
  const glowRef = useCursorGlow<HTMLElement>()
  const ripple = useRipple<HTMLDivElement>()
  const [fps, setFps] = useState(60)
  const [error, setError] = useState<string | null>(null)
  const [pathVisible, setPathVisible] = useState(true)
  // 浏览器里没法真正旋转设备：选横屏且窗口是竖的时，把整个界面绕左上角转 90° 铺满
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))
  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [])

  const [jointIsolate, setJointIsolate] = useState(false)
  const [appearance, setAppearance] = useState<'dark' | 'light'>(() =>
    storage.get<'dark' | 'light'>('robot-cell.appearance', 'dark'),
  )
  const { landscape, preference: layoutPreference, setPreference: setLayoutPreference } = useLayoutPreference()
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 639px)').matches)
  const [pane, setPane] = useState<'controls' | 'info'>('controls')
  const [activeAxis, setActiveAxis] = useState(0)
  const [lanOpen, setLanOpen] = useState(false)
  const [lanReady, setLanReady] = useState<boolean | null>(null)
  const lan = useSyncExternalStore(lanBus.subscribe, lanBus.getSnapshot)
  const runtimeRef = useRef<Runtime | null>(null)
  runtimeRef.current = runtime
  const stateSeq = useRef(0)
  const lastTcp = useRef<{ tcp: { x: number; y: number; z: number }; at: number } | null>(null)
  const hostSince = useRef(0)
  const lastProgramVersion = useRef(-1)
  const paneHint = useRef(false)

  // 只有「装不下三栏」时才叠成上下两段，与设备方向和重力感应无关；
  // 浏览器里被整体旋转时，可用宽度已经是屏幕高度，按三栏排。
  const stacked = !landscape || (narrow && size.w >= size.h)

  useEffect(() => {
    const query = window.matchMedia('(max-width: 639px)')
    const sync = () => setNarrow(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])

  // 教学引导会切到对应的画面（操作 / 信息）
  useEffect(() => {
    if (!teachFocus?.mobileTab) return
    setPane(teachFocus.mobileTab === 'monitor' ? 'info' : 'controls')
  }, [teachFocus?.mobileTab])

  // 关节显影 / 曲线面板的 1–6 选轴、自动模式空格起停
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const element = event.target as HTMLElement | null
      if (element && ['INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName)) return
      if (event.key >= '1' && event.key <= '6') {
        setActiveAxis(Number(event.key) - 1)
        return
      }
      if (event.code === 'Space' && runtime) {
        const { controller } = runtime
        if (controller.mode !== 'auto') return
        event.preventDefault()
        if (controller.status === 'RUNNING') controller.pause()
        else if (controller.status === 'PAUSED') controller.resume()
        else controller.start()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [runtime])

  useEffect(() => {
    if (!landscape || paneHint.current) return
    paneHint.current = true
    toastRef.current({ title: '横屏工作站：左列操作，中间仿真，右列实时数据', tone: 'info' })
  }, [landscape])

  useEffect(() => {
    document.documentElement.dataset.theme = appearance
    storage.set('robot-cell.appearance', appearance)
    runtime?.scene.setBrightness(appearance)
  }, [appearance, runtime])

  useEffect(() => {
    runtime?.scene.setJointIsolate(jointIsolate)
  }, [jointIsolate, runtime])

  useEffect(() => {
    if (experience !== 'teach') setTeachFocus(null)
  }, [experience])

  const dismissLanGuide = () => {
    storage.set(LAN_GUIDE_KEY, true)
    setLanGuide(false)
  }

  useEffect(() => {
    if (!runtime) return
    // 首次引导优先；引导关闭后再进教学模式，两者不叠在一起
    if (lanGuide) return
    if (lan.role !== 'off') return
    if (storage.get<boolean>(TUTORIAL_SEEN_KEY, false)) return
    storage.set(TUTORIAL_SEEN_KEY, true)
    setExperience('teach')
  }, [runtime, lanGuide, lan.role])

  useEffect(() => {
    if (!runtime || !teachFocus?.mode) return
    if (runtime.controller.mode !== teachFocus.mode) runtime.controller.setMode(teachFocus.mode)
  }, [runtime, teachFocus?.mode])

  useEffect(() => {
    document.title = '双屏机械手仿真器'
    // 遥控器不渲染 3D，只发指令
    if (lan.role === 'guest') return
    const canvas = canvasRef.current
    if (!canvas) return

    let cell: ReturnType<typeof createCell>
    let controller: RobotController
    let scene: SceneManager
    let interaction: InteractionManager

    try {
      cell = createCell()
      controller = new RobotController(cell)
      controller.onNotice = (message, tone) => {
        toastRef.current({
          title: message,
          tone: tone === 'danger' ? 'danger' : tone === 'info' ? 'info' : 'warning',
        })
      }
      scene = new SceneManager(canvas, cell, setFps)
      interaction = new InteractionManager(
        canvas,
        scene.camera,
        scene.scene,
        cell,
        setSelection,
        (listener) => scene.onFrame(listener),
      )
    } catch (cause) {
      console.error(cause)
      setError('3D 渲染初始化失败，请确认浏览器支持 WebGL。')
      return
    }

    setRuntime({ controller, scene, interaction })

    let last = performance.now()
    let accumulator = 0
    const timer = window.setInterval(() => {
      const now = performance.now()
      const delta = Math.min(0.12, (now - last) / 1000)
      last = now
      accumulator += delta
      let steps = 0
      while (accumulator >= 1 / 60 && steps < 6) {
        controller.tick(1 / 60)
        accumulator -= 1 / 60
        steps += 1
      }
      if (steps === 6) accumulator = 0
    }, 8)

    return () => {
      window.clearInterval(timer)
      interaction.dispose()
      scene.dispose()
      setSelection(null)
      setRuntime(null)
    }
    // 切到遥控器时销毁 3D 释放 GPU，切回来再建
  }, [lan.role === 'guest'])

  // ---- 局域网直连（连接在 lanBus 单例里，不随页面卸载关闭） ----
  useEffect(() => {
    if (!lanOpen) return
    let alive = true
    void lanAvailable().then((ok) => {
      if (alive) setLanReady(ok || pairingReady())
    })
    return () => {
      alive = false
    }
  }, [lanOpen])

  // 主机：把遥控器的帧交给控制器（cmd = 六轴目标角）
  useEffect(() => {
    lanBus.onFrame = (frame) => {
      const controller = runtimeRef.current?.controller
      if (!controller) return
      if (frame.t === 'cmd') {
        // 直接对齐姿态：不做目标插值，避免 20Hz 遥控流被限速拖成滞后/顿挫
        controller.applyRemotePose(frame.j)
        return
      }
      if (frame.t === 'home') {
        controller.resetEstop()
        controller.goHome()
        return
      }
      if (frame.t === 'estop') {
        if (frame.on) controller.emergencyStop()
        else controller.resetEstop()
        return
      }
      if (frame.t !== 'op') return
      switch (frame.a) {
        case 'mode': controller.setMode(frame.v as SimMode); break
        case 'jogMode': controller.setJogMode(frame.v); break
        case 'speed': controller.setJogSpeed(frame.v); break
        case 'gripper': controller.setGripper(frame.open); break
        case 'home': controller.resetEstop(); controller.goHome(); break
        case 'safe': controller.goSafe(); break
        case 'record': controller.recordPoint(); break
        case 'tray': controller.setTrayMode(frame.v as TrayModeId); break
        case 'start': controller.start(); break
        case 'pause': controller.pause(); break
        case 'resume': controller.resume(); break
        case 'stop': controller.stop(); break
        case 'step': controller.stepOnce(); break
        case 'playback': controller.setPlaybackScale(frame.v); break
        case 'loop': controller.setLoopTarget(frame.v); break
        case 'joint': controller.nudgeJoint(frame.i, frame.d); break
        case 'pointPlay': controller.jumpToPoint(frame.id); break
        case 'pointDelete': controller.deletePoint(frame.id); break
        case 'stepAdd': {
          controller.addStep(frame.kind as StepKind)
          if (frame.pointId) {
            const steps = controller.getSnapshot().steps
            const last = steps[steps.length - 1]
            if (last) controller.updateStep(last.id, { pointId: frame.pointId })
          }
          break
        }
        case 'stepRemove': controller.removeStep(frame.id); break
        case 'stepMove': controller.moveStep(frame.from, frame.to); break
        case 'stepUpdate': controller.updateStep(frame.id, frame.patch); break
        case 'pointRename': controller.renamePoint(frame.id, frame.name); break
        case 'pointOverwrite': controller.overwritePoint(frame.id); break
        case 'programReset': controller.resetProgram(); break
        case 'programClear': controller.clearProgram(); break
        case 'programImport': controller.importProgram(frame.json); break
        case 'programExport': lanBus.send({ t: 'program', json: controller.exportProgram() }); break
        case 'resetCell': controller.resetCell(); break
      }
    }
    return () => {
      lanBus.onFrame = null
    }
  }, [])

  // 遥控器：主机回传的程序 JSON 直接下载
  useEffect(() => {
    lanBus.onProgram = (json) => {
      const blob = new Blob([json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'robot-program.json'
      anchor.click()
      URL.revokeObjectURL(url)
    }
    return () => {
      lanBus.onProgram = null
    }
  }, [])

  // 主机：10Hz 推 state
  useEffect(() => {
    if (lan.role !== 'host' || lan.status !== 'open') {
      hostSince.current = 0
      return
    }
    hostSince.current = Date.now()
    lastProgramVersion.current = -1
    const timer = window.setInterval(() => {
      const controller = runtimeRef.current?.controller
      if (!controller) return
      const snap = controller.getSnapshot()
      const now = performance.now()
      const previous = lastTcp.current
      const speed = previous
        ? Math.hypot(snap.tcp.x - previous.tcp.x, snap.tcp.y - previous.tcp.y, snap.tcp.z - previous.tcp.z) /
          Math.max(0.001, (now - previous.at) / 1000)
        : 0
      lastTcp.current = { tcp: snap.tcp, at: now }
      const load = Math.min(100, (Math.max(...snap.peakTorque) / 32) * 100)
      const minutes = hostSince.current ? (Date.now() - hostSince.current) / 60000 : 0
      const programDirty = lastProgramVersion.current !== snap.programVersion
      if (programDirty) lastProgramVersion.current = snap.programVersion
      stateSeq.current += 1
      lanBus.send({
        t: 'state',
        seq: stateSeq.current,
        d: {
          j: snap.jointsDeg,
          tcp: snap.tcp,
          speed: Number(speed.toFixed(3)),
          load: Number(load.toFixed(1)),
          temp: Number((32 + load * 0.4).toFixed(1)),
          battery: Number(Math.max(0, 100 - minutes * 0.6).toFixed(1)),
          estop: snap.status === 'ESTOP',
          ts: Date.now(),
          appearance,
          mode: snap.mode,
          status: snap.status,
          gripper: snap.gripper,
          trayMode: snap.trayMode,
          jogMode: snap.jogMode,
          jogSpeed: snap.jogSpeed,
          playback: snap.playbackScale,
          loopTarget: snap.loopTarget,
          loopDone: snap.loopDone,
          piecesDone: snap.piecesDone,
          lastCycle: snap.lastCycle,
          pc: snap.pc,
          stepCount: snap.steps.length,
          logs: snap.logs.slice(-30).map((entry) => ({ time: entry.time, text: entry.text, level: entry.level })),
          pv: snap.programVersion,
          issueCount: snap.issues.length,
          program: programDirty
            ? {
                points: snap.points.map((point) => ({ id: point.id, name: point.name })),
                steps: snap.steps.map((step) => ({
                  id: step.id,
                  kind: step.kind,
                  pointId: step.pointId,
                  gripper: step.gripper,
                  ms: step.ms,
                  count: step.count,
                  signal: step.signal,
                })),
              }
            : undefined,
        },
      })
    }, 100)
    return () => {
      window.clearInterval(timer)
      lastTcp.current = null
    }
  }, [lan.role, lan.status])

  const teachDock =
    experience === 'teach' && runtime ? (
      <TeachDock
        controller={runtime.controller}
        onFocus={setTeachFocus}
        onExit={() => {
          setExperience(null)
          setTeachFocus(null)
        }}
      />
    ) : null

  const hosting = lan.role === 'host' && lan.status === 'open'

  // 连上就收起配对弹窗，直接把画面让出来
  useEffect(() => {
    if (lan.status === 'open') setLanOpen(false)
  }, [lan.status])

  if (lan.role === 'guest') {
    const stopped = lan.remote?.estop ?? false
    return (
      <LanRemote
        state={lan.remote}
        connected={lan.status === 'open'}
        deviceName={lan.deviceName}
        onCmd={(joints, speed, ts) =>
          lanBus.send({ t: 'cmd', seq: Date.now(), j: joints, v: speed, ts })
        }
        onEstop={() => lanBus.send({ t: 'estop', on: !stopped, ts: Date.now() })}
        onHome={() => lanBus.send({ t: 'op', a: 'home' })}
        onOp={(op) => lanBus.send(op)}
        onExit={() => {
          lanBus.stop()
          setLanOpen(true)
        }}
      />
    )
  }

  const rotate = landscape && size.w < size.h

  const content = (
    <div
      className={cn(
        'app-backdrop relative flex w-full flex-col overflow-hidden bg-background text-foreground',
        rotate ? 'h-full' : 'h-screen-dvh',
        hosting && 'pt-safe-top',
      )}
    >
      {!hosting && (
      <div className="relative z-20 shrink-0 border-b border-border bg-surface pt-safe-top">
        {runtime ? (
          <TopBarConnected
            runtime={runtime}
            fps={fps}
            experience={experience}
            onExperienceChange={setExperience}
            landscape={landscape}
            layoutPreference={layoutPreference}
            onLayoutChange={setLayoutPreference}
            appearance={appearance}
            onToggleAppearance={() => setAppearance((value) => (value === 'dark' ? 'light' : 'dark'))}
            onOpenLan={() => setLanOpen(true)}
            lanHost={lan.role === 'host' && lan.status === 'open' ? { code: lan.room, remotes: 1 } : null}
          />
        ) : (
          <div className="h-14" />
        )}
      </div>
      )}

      {landscape && !hosting && teachDock}

      <div className={cn('relative flex min-h-0 flex-1', stacked ? 'flex-col' : 'flex-row')}>
        {runtime && !stacked && !hosting && (
          <LandscapeControls
            controller={runtime.controller}
            scene={runtime.scene}
            focus={experience === 'teach' ? teachFocus : null}
            pathVisible={pathVisible}
            onPathVisibleChange={() => setPathVisible((value) => !value)}
            jointIsolate={jointIsolate}
            onToggleJoint={() => setJointIsolate((value) => !value)}
            locked={lan.role === 'host'}
            className="flex"
          />
        )}

        <section
          ref={glowRef}
          onPointerDown={ripple.onPointerDown}
          className={cn(
            'relative min-h-0 overflow-hidden',
            stacked ? 'h-1/2 min-h-[200px] shrink-0 border-b border-border max-lg:h-[42%]' : 'min-w-0 flex-1',
          )}
        >
          <canvas ref={canvasRef} className="absolute inset-0 block size-full touch-none" />
          <div ref={ripple.ref} className="motion-ripple-layer" />
          <div className="motion-glow-layer" />
          <div className="viewport-vignette" aria-hidden />
          {runtime && selection && (
            <SelectionHud runtime={runtime} selection={selection} onClose={() => runtime.interaction.clear()} />
          )}
          {runtime && !hosting && (
            <ViewportActions
              scene={runtime.scene}
              top
              pathVisible={pathVisible}
              onTogglePath={() => setPathVisible((value) => !value)}
              jointIsolate={jointIsolate}
              onToggleJoint={() => setJointIsolate((value) => !value)}
            />
          )}
          {runtime && hosting && (
            <div className="pointer-events-auto absolute left-3 top-3 z-10 flex items-center gap-2 rounded-md border border-border bg-surface/90 px-2.5 py-1.5 text-caption text-foreground shadow-sm backdrop-blur-md">
              <span className="size-1.5 rounded-full bg-success" />
              <span className="font-medium">主机 · 房间 {lan.room}</span>
              <span className="text-muted-foreground">{lan.deviceName}</span>
              <Btn size="sm" className="h-6 px-2" onClick={() => lanBus.stop()}>
                断开
              </Btn>
            </div>
          )}
          {runtime && !hosting && <LandscapeRunOverlay controller={runtime.controller} />}
          {!runtime && !error && (
            <div className="absolute inset-0 grid place-items-center bg-background/50">
              <div className="w-44 space-y-2">
                <div className="motion-skeleton h-4 w-3/4 rounded-sm" />
                <div className="motion-skeleton h-4 w-full rounded-sm" />
                <div className="motion-skeleton h-4 w-2/3 rounded-sm" />
                <p className="pt-1 text-center text-caption text-muted-foreground">初始化仿真单元…</p>
              </div>
            </div>
          )}
          {error && (
            <div className="absolute inset-0 grid place-items-center p-6">
              <div className="max-w-sm rounded-lg border border-danger/40 bg-surface px-4 py-3 text-center">
                <p className="text-body text-danger">{error}</p>
              </div>
            </div>
          )}
        </section>

        {stacked && !hosting && (
          <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-surface px-2 py-1">
            <Segmented
              dense
              value={pane}
              onChange={setPane}
              options={[
                { value: 'controls', label: '操作' },
                { value: 'info', label: '信息' },
              ]}
              className="w-[176px] shrink-0"
            />
            <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">仿真常驻上方</span>
          </div>
        )}

        {!landscape && !hosting && teachDock}

        {runtime && stacked && !hosting &&
          (pane === 'controls' ? (
            <LandscapeControls
              controller={runtime.controller}
              scene={runtime.scene}
              focus={experience === 'teach' ? teachFocus : null}
              stacked
              widthClass="w-full"
              pathVisible={pathVisible}
              onPathVisibleChange={() => setPathVisible((value) => !value)}
              jointIsolate={jointIsolate}
              onToggleJoint={() => setJointIsolate((value) => !value)}
              locked={lan.role === 'host'}
              className="flex flex-1"
            />
          ) : (
            <LandscapeInfo
              controller={runtime.controller}
              stacked
              widthClass="w-full"
              activeAxis={activeAxis}
              onAxisChange={setActiveAxis}
              className="flex flex-1"
            />
          ))}

        {runtime && !stacked && !hosting && (
          <LandscapeInfo
            controller={runtime.controller}
            activeAxis={activeAxis}
            onAxisChange={setActiveAxis}
            className="flex"
          />
        )}
      </div>
      <LanDialog
        open={lanOpen}
        available={lanReady}
        state={lan}
        onClose={() => setLanOpen(false)}
        onSaveName={(value) => lanBus.setDeviceName(value)}
        onHost={() => void lanBus.host()}
        onJoin={(room) => void lanBus.join(room)}
        onStop={() => lanBus.stop()}
      />
      {experience === 'teach' && <TourHighlight target={teachFocus?.target} />}
      {lanGuide && !hosting && lan.role === 'off' && (
        <LanOnboarding
          onOpen={() => {
            // 用户选了局域网路线：不再叠加教学模式
            storage.set(TUTORIAL_SEEN_KEY, true)
            dismissLanGuide()
            setLanOpen(true)
          }}
          onDismiss={dismissLanGuide}
        />
      )}
      {experience && experience !== 'teach' && runtime && (
        <ExperiencePanel
          key={experience}
          controller={runtime.controller}
          experience={experience}
          onClose={() => {
            setExperience(null)
            setTeachFocus(null)
          }}
        />
      )}
    </div>
  )

  // 关键：无论旋不旋转都保持同一棵 DOM 树，只切 class / style。
  // 之前按 rotate 返回不同结构，会让 canvas 被重挂载，旧的渲染实例还在画已卸载的画布 → 仿真黑屏。
  return (
    <div className={cn('h-full w-full', rotate && 'fixed inset-0 overflow-hidden bg-background')}>
      <div
        className={cn(rotate && 'absolute left-0 top-0 origin-top-left')}
        style={
          rotate
            ? { width: size.h, height: size.w, transform: `translateX(${size.w}px) rotate(90deg)` }
            : undefined
        }
      >
        {content}
      </div>
    </div>
  )
}

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  ArrowDownToLine,
  Activity,
  Box,
  Boxes,
  Camera,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  Focus,
  Grid3x3,
  Layers,
  Package,
  Route,
  ScanEye,
  SplitSquareVertical,
  Target,
  X,
} from 'lucide-react'

import type { RobotController } from '@/sim/control'
import type { TeachFocus } from './ExperiencePanel'
import type { AssemblyGroup, AssemblyPart } from '@/sim/models'
import { buildPathSegments } from '@/sim/path'
import { stepSummary } from '@/sim/program'
import type { RenderMode, SceneManager } from '@/sim/scene'
import { LAYOUT } from '@/sim/config'
import { cn } from '@/shared/lib/cn'
import { Btn, Meter, Segmented, StatusBadge } from './primitives'
import { ActionBar } from './ActionBar'
import { ProgramEditor } from './ProgramEditor'
import { PointGrid } from './QuickTeach'
import { TeachPad } from './TeachPad'
import { MonitorPanel } from './InspectorPanel'

const RENDER_MODES: Array<{ id: RenderMode; label: string; icon: typeof Box }> = [
  { id: 'solid', label: '实体', icon: Box },
  { id: 'xray', label: 'X 光', icon: ScanEye },
  { id: 'section', label: '剖面', icon: SplitSquareVertical },
  { id: 'wire', label: '线框', icon: Grid3x3 },
  { id: 'assembly', label: '装配', icon: Boxes },
  { id: 'explode', label: '爆炸', icon: Layers },
]

type CameraPreset = 'professional' | 'front' | 'station' | 'bin' | 'tray' | 'actuator' | 'top'

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string; icon: typeof Camera }> = [
  { id: 'professional', label: '专业', icon: Camera },
  { id: 'front', label: '正面', icon: Crosshair },
  { id: 'station', label: '工位', icon: Target },
  { id: 'bin', label: '料盘', icon: Package },
  { id: 'tray', label: '托盘', icon: Box },
  { id: 'actuator', label: '执行器', icon: Focus },
  { id: 'top', label: '俯视', icon: ArrowDownToLine },
]

function RailSection({
  title,
  icon,
  action,
  children,
}: {
  title: string
  icon: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="panel-sheen space-y-1.5 rounded-sm border border-border bg-surface p-1.5">
      <div className="flex items-center gap-1">
        <span className="text-primary">{icon}</span>
        <h3 className="font-display text-caption font-semibold text-foreground">{title}</h3>
        <div className="ml-auto">{action}</div>
      </div>
      {children}
    </section>
  )
}

function PartsTree({
  groups,
  hidden,
  open,
  onToggleOpen,
  onTogglePart,
  onToggleGroup,
}: {
  groups: AssemblyGroup[]
  hidden: Set<string>
  open: Set<string>
  onToggleOpen: (id: string) => void
  onTogglePart: (part: AssemblyPart) => void
  onToggleGroup: (group: AssemblyGroup) => void
}) {
  return (
    <div className="space-y-0.5">
      {groups.map((group) => {
        const hiddenCount = group.parts.filter((part) => hidden.has(part.id)).length
        const allHidden = hiddenCount === group.parts.length
        const expanded = open.has(group.id)
        return (
          <div key={group.id} className="rounded-sm border border-border/60 bg-surface-muted/30">
            <div className="flex items-center gap-1 px-1 py-0.5">
              {group.expandable ? (
                <button
                  type="button"
                  aria-label={expanded ? `收起 ${group.label}` : `展开 ${group.label}`}
                  onClick={() => onToggleOpen(group.id)}
                  className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <ChevronRight className={cn('size-3 transition-transform', expanded && 'rotate-90')} />
                </button>
              ) : (
                <span className="size-5 shrink-0" />
              )}
              <button
                type="button"
                onClick={() => onToggleGroup(group)}
                className={cn(
                  'min-w-0 flex-1 truncate text-left text-caption font-medium transition-colors hover:text-primary',
                  allHidden ? 'text-muted-foreground' : 'text-foreground',
                )}
                title={group.expandable ? '点击显隐整组零件（不影响下游）' : '点击显隐'}
              >
                {group.label}
              </button>
              <span className="shrink-0 font-mono text-caption tabular-nums text-muted-foreground">
                {group.parts.length - hiddenCount}/{group.parts.length}
              </span>
              <button
                type="button"
                aria-label={allHidden ? `显示 ${group.label}` : `隐藏 ${group.label}`}
                onClick={() => onToggleGroup(group)}
                className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                {allHidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              </button>
            </div>
            {expanded && group.expandable && (
              <div className="space-y-px border-t border-hairline px-1 py-1">
                {group.parts.map((part) => {
                  const off = hidden.has(part.id)
                  return (
                    <button
                      key={part.id}
                      type="button"
                      onClick={() => onTogglePart(part)}
                      className={cn(
                        'flex w-full items-center gap-1 rounded-sm px-1 py-0.5 text-left text-caption transition-colors hover:bg-accent',
                        off ? 'text-muted-foreground' : 'text-foreground',
                      )}
                    >
                      <span className={cn('size-1.5 shrink-0 rounded-full', off ? 'bg-muted-foreground/40' : 'bg-primary')} />
                      <span className="min-w-0 flex-1 truncate">{part.label}</span>
                      {off ? <EyeOff className="size-3 shrink-0" /> : <Eye className="size-3 shrink-0" />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function LandscapeControls({
  controller,
  scene,
  active = true,
  focus = null,
  widthClass,
  onClose,
  stacked = false,
  pathVisible = true,
  onPathVisibleChange = () => {},
  jointIsolate = false,
  onToggleJoint = () => {},
  locked = false,
  className,
}: {
  controller: RobotController
  scene: SceneManager
  active?: boolean
  focus?: TeachFocus | null
  widthClass?: string
  onClose?: () => void
  stacked?: boolean
  pathVisible?: boolean
  onPathVisibleChange?: () => void
  jointIsolate?: boolean
  onToggleJoint?: () => void
  locked?: boolean
  className?: string
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const [renderMode, setRenderMode] = useState<RenderMode>('solid')
  const [sectionValue, setSectionValue] = useState(0.55)
  const [camera, setCamera] = useState<CameraPreset>('professional')
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set(['j2', 'j3', 'gripper']))
  const [programView, setProgramView] = useState<'points' | 'steps'>('points')

  useEffect(() => {
    if (focus?.programView === 'steps') setProgramView('steps')
    if (focus?.programView === 'teach') setProgramView('points')
  }, [focus?.programView])

  useEffect(() => {
    if (!active) {
      scene.setRenderMode('solid')
      return
    }
    scene.setRenderMode(renderMode)
  }, [scene, renderMode, active])

  useEffect(() => {
    scene.setSection(sectionValue)
  }, [scene, sectionValue])


  useEffect(() => {
    scene.setPathSegments(buildPathSegments(snapshot.points, snapshot.steps))
  }, [scene, snapshot.points, snapshot.steps])

  useEffect(() => {
    scene.setPathVisible(pathVisible)
  }, [scene, pathVisible])

  useEffect(
    () => () => {
      scene.setRenderMode('solid')
      scene.setJointIsolate(false)
      scene.setPathVisible(false)
      scene.cell.parts.forEach((group) => {
        group.parts.forEach((part) => {
          part.object.visible = true
        })
      })
    },
    [scene],
  )

  const togglePart = (part: AssemblyPart) => {
    const next = new Set(hidden)
    if (next.has(part.id)) {
      next.delete(part.id)
      part.object.visible = true
    } else {
      next.add(part.id)
      part.object.visible = false
    }
    setHidden(next)
  }

  // 只显隐本组零件，不动父级与下游链路
  const toggleGroup = (group: AssemblyGroup) => {
    const next = new Set(hidden)
    const allHidden = group.parts.every((part) => next.has(part.id))
    group.parts.forEach((part) => {
      if (allHidden) {
        next.delete(part.id)
        part.object.visible = true
      } else {
        next.add(part.id)
        part.object.visible = false
      }
    })
    setHidden(next)
  }

  const toggleOpen = (id: string) => {
    setOpenGroups((value) => {
      const next = new Set(value)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const showAll = () => {
    scene.cell.parts.forEach((group) => {
      group.parts.forEach((part) => {
        part.object.visible = true
      })
    })
    setHidden(new Set())
  }

  const focusCamera = (preset: CameraPreset) => {
    setCamera(preset)
    if (preset === 'professional') scene.resetView()
    else if (preset === 'front') scene.frontView()
    else if (preset === 'top') scene.topView()
    else if (preset === 'actuator') scene.focusPoint(snapshot.tcp, 0.9)
    else if (preset === 'station') scene.focusPoint({ x: LAYOUT.station.x, y: 1.1, z: LAYOUT.station.z }, 1.6)
    else if (preset === 'bin') scene.focusPoint({ x: LAYOUT.bin.x, y: 1.0, z: LAYOUT.bin.z }, 1.5)
    else if (preset === 'tray') scene.focusPoint({ x: LAYOUT.tray.x, y: 1.0, z: LAYOUT.tray.z }, 1.5)
  }

  const speedMm = Math.round(snapshot.jogSpeed * 1000)
  return (
    <aside
      className={cn(
        'flex-col gap-2 overflow-y-auto scroll-y bg-background p-2',
        stacked ? 'min-h-0 flex-1' : 'shrink-0 border-r border-border',
        widthClass ?? (snapshot.mode === 'program' ? 'w-[300px] xl:w-[400px] 2xl:w-[440px]' : 'w-[188px] md:w-[198px] xl:w-[300px] 2xl:w-[320px]'),
        className,
      )}
    >
      {!stacked && (
        <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">
          <p className="text-caption font-semibold text-foreground">横屏工作站</p>
          <p className="text-caption text-muted-foreground">操作 / 视角 / 装配</p>
        </div>
        <StatusBadge status={snapshot.status} compact />
        {onClose && (
          <button
            type="button"
            aria-label="收起操作侧栏"
            onClick={onClose}
            className="flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        )}
        </div>
      )}

      {locked && (
        <div className="rounded-md border border-warning/35 bg-warning/10 px-2 py-1.5 text-caption text-foreground">
          主机模式：本机操作已锁定，请用遥控器操作
        </div>
      )}

      <div className={cn(locked && 'pointer-events-none select-none opacity-55')}>
      {snapshot.mode === 'manual' && (
        <RailSection title="手动示教" icon={<Crosshair className="size-3.5" />}>
          <TeachPad controller={controller} snapshot={snapshot} compact />
          <div className="flex items-center justify-between text-caption">
            <span className="text-muted-foreground">点动速度</span>
            <span className="font-mono tabular-nums text-foreground">{speedMm} mm/s</span>
          </div>
          <input
            type="range"
            min={50}
            max={2000}
            step={50}
            value={speedMm}
            onChange={(event) => controller.setJogSpeed(Number(event.target.value) / 1000)}
            className="sim-range w-full"
            style={{
              background: `linear-gradient(to right, rgb(var(--primary)) ${((speedMm - 50) / 1950) * 100}%, rgb(var(--muted)) ${((speedMm - 50) / 1950) * 100}%)`,
            }}
            aria-label="横屏点动速度"
          />
          <div className="flex items-center gap-1 text-caption">
            <span className="shrink-0 text-muted-foreground">料盘</span>
            <select
              value={snapshot.trayMode}
              onChange={(event) => controller.setTrayMode(event.target.value as typeof snapshot.trayMode)}
              className="h-6 min-w-0 flex-1 rounded-sm border border-border bg-surface px-1 text-caption text-foreground"
              aria-label="横屏料盘模式"
            >
              {(['single', 'row3', 'grid2', 'grid6'] as const).map((mode) => (
                <option key={mode} value={mode}>
                  {mode === 'single' ? '单件' : mode === 'row3' ? '1×3' : mode === 'grid2' ? '2×2' : '3×2'}
                </option>
              ))}
            </select>
          </div>
          <div className="border-t border-hairline pt-1.5">
            <ActionBar controller={controller} snapshot={snapshot} />
          </div>
        </RailSection>
      )}

      {snapshot.mode === 'program' && (
        <RailSection title="程序" icon={<Route className="size-3.5" />}>
          <Segmented
            dense
            value={programView}
            onChange={setProgramView}
            options={[
              { value: 'points', label: '点位' },
              { value: 'steps', label: '指令' },
            ]}
          />
          {programView === 'points' ? (
            <div className="min-w-0 space-y-1">
              <TeachPad controller={controller} snapshot={snapshot} compact />
              <PointGrid controller={controller} snapshot={snapshot} compact />
            </div>
          ) : (
            <div className="flex min-h-[280px] min-w-0 flex-col">
              <ProgramEditor controller={controller} snapshot={snapshot} showPoints={false} dense />
            </div>
          )}
        </RailSection>
      )}

      {snapshot.mode === 'auto' && (
        <RailSection title="运行程序" icon={<Activity className="size-3.5" />}>
          <div className="flex items-center justify-between text-caption">
            <span className="text-muted-foreground">
              当前 {snapshot.steps.length === 0 ? '—' : `${Math.min(snapshot.pc + 1, snapshot.steps.length)} / ${snapshot.steps.length}`}
            </span>
            <span className="font-mono tabular-nums text-muted-foreground">
              {snapshot.loopDone}/{snapshot.loopTarget}
            </span>
          </div>
          <ol className="max-h-[220px] space-y-0.5 overflow-y-auto scroll-y pr-0.5">
            {snapshot.steps.map((step, index) => {
              const current = snapshot.pc === index && (snapshot.status === 'RUNNING' || snapshot.status === 'PAUSED')
              return (
                <li
                  key={step.id}
                  className={cn(
                    'flex items-center gap-1 rounded-sm px-1 py-0.5 text-caption',
                    current ? 'bg-primary-soft text-primary' : 'text-muted-foreground',
                  )}
                >
                  <span className="w-4 shrink-0 font-mono tabular-nums">{index + 1}</span>
                  <span className={cn('w-9 shrink-0 font-mono', current ? 'text-primary' : 'text-foreground/70')}>{step.kind}</span>
                  <span className="min-w-0 flex-1 truncate">{stepSummary(step, snapshot.points)}</span>
                </li>
              )
            })}
          </ol>
          <p className="text-caption text-muted-foreground">运行中指令只读，改程序请切到「编程」。</p>
        </RailSection>
      )}

      </div>

      <RailSection title="渲染模式" icon={<Layers className="size-3.5" />}>
        <div className="grid grid-cols-2 gap-1">
          {RENDER_MODES.map(({ id, label, icon: Icon }) => (
            <Btn
              key={id}
              size="sm"
              active={renderMode === id}
              onClick={() => setRenderMode(id)}
              className="h-7 justify-start px-1.5"
            >
              <Icon className="size-3.5" />
              <span className="truncate text-caption">{label}</span>
            </Btn>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-1 border-t border-hairline pt-1">
          <Btn
            size="sm"
            active={jointIsolate}
            onClick={onToggleJoint}
            className="h-7 justify-start px-1.5"
            title="关节保持实心，其余零件退成幽灵层"
          >
            <Focus className="size-3.5" />
            <span className="truncate text-caption">关节显影</span>
          </Btn>
          <Btn
            size="sm"
            active={pathVisible}
            onClick={onPathVisibleChange}
            className="h-7 justify-start px-1.5"
            title="显示或隐藏程序轨迹"
          >
            <Route className="size-3.5" />
            <span className="truncate text-caption">路径</span>
          </Btn>
        </div>
        {renderMode === 'section' && (
          <div className="space-y-1">
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(sectionValue * 100)}
              onChange={(event) => setSectionValue(Number(event.target.value) / 100)}
              className="sim-range w-full"
              style={{
                background: `linear-gradient(to right, rgb(var(--primary)) ${sectionValue * 100}%, rgb(var(--muted)) ${sectionValue * 100}%)`,
              }}
              aria-label="剖面位置"
            />
            <p className="text-caption text-muted-foreground">剖切位置 {Math.round(sectionValue * 100)}%</p>
          </div>
        )}
      </RailSection>

      <RailSection title="相机视角" icon={<Camera className="size-3.5" />}>
        <div className="grid grid-cols-2 gap-1">
          {CAMERA_PRESETS.map(({ id, label, icon: Icon }) => (
            <Btn
              key={id}
              size="sm"
              active={camera === id}
              onClick={() => focusCamera(id)}
              className="h-7 justify-start px-1.5"
            >
              <Icon className="size-3.5" />
              <span className="truncate text-caption">{label}</span>
            </Btn>
          ))}
        </div>
      </RailSection>

      <RailSection
        title="装配树"
        icon={<Boxes className="size-3.5" />}
        action={
          <button type="button" onClick={showAll} className="text-caption text-primary hover:underline">
            全部显示
          </button>
        }
      >
        <p className="text-caption text-muted-foreground">展开分组可单独显隐每个零件，不影响下游链路。</p>
        <div className="max-h-52 overflow-y-auto scroll-y pr-0.5">
          <PartsTree
            groups={scene.cell.parts}
            hidden={hidden}
            open={openGroups}
            onToggleOpen={toggleOpen}
            onTogglePart={togglePart}
            onToggleGroup={toggleGroup}
          />
        </div>
      </RailSection>

      <RailSection
        title="路径预览"
        icon={<Route className="size-3.5" />}
        action={
          <button
            type="button"
            onClick={onPathVisibleChange}
            className={cn('text-caption', pathVisible ? 'text-primary' : 'text-muted-foreground')}
          >
            {pathVisible ? '已显示' : '已隐藏'}
          </button>
        }
      >
        <div className="grid grid-cols-2 gap-1 text-caption text-muted-foreground">
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full" style={{ background: 'rgb(var(--scene-path-joint))' }} />
            关节移动
          </span>
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full" style={{ background: 'rgb(var(--scene-path-linear))' }} />
            直线移动
          </span>
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full" style={{ background: 'rgb(var(--scene-path-joint-held))' }} />
            抓取路径
          </span>
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full" style={{ background: 'rgb(var(--scene-path-linear-held))' }} />
            携带路径
          </span>
        </div>
      </RailSection>
    </aside>
  )
}

function InfoRow({ label, value, tone }: { label: string; value: string; tone?: 'warning' | 'success' }) {
  return (
    <div className="flex items-center justify-between gap-1 text-caption">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span
        className={cn(
          'min-w-0 truncate font-mono tabular-nums',
          tone === 'warning' ? 'text-warning' : tone === 'success' ? 'text-success' : 'text-foreground',
        )}
      >
        {value}
      </span>
    </div>
  )
}

function InfoSections({ snapshot }: { snapshot: ReturnType<RobotController['getSnapshot']> }) {
  const joints = snapshot.jointsDeg
  const motors = snapshot.motorPosition
  const torque = snapshot.peakTorque
  const maxTorque = Math.max(25, ...torque)
  return (
    <>
      <RailSection title="TCP 坐标" icon={<Focus className="size-3.5" />}>
        <div className="grid grid-cols-3 gap-1 text-center">
          {(['x', 'y', 'z'] as const).map((axis) => (
            <div key={axis} className="rounded-sm border border-border bg-muted/40 px-1 py-1">
              <p className="text-caption text-muted-foreground">{axis.toUpperCase()}</p>
              <p className="font-mono text-caption tabular-nums text-foreground">{snapshot.tcp[axis].toFixed(3)}</p>
            </div>
          ))}
        </div>
        <p className="pt-1 text-caption text-muted-foreground">单位 m · 基座坐标系 · Y 向上</p>
      </RailSection>

      <RailSection title="关节坐标" icon={<Crosshair className="size-3.5" />}>
        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
          {joints.map((value, index) => (
            <InfoRow key={index} label={`J${index + 1}`} value={`${value.toFixed(1)}°`} />
          ))}
        </div>
      </RailSection>

      <RailSection title="电机位置" icon={<Grid3x3 className="size-3.5" />}>
        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
          {motors.map((value, index) => (
            <InfoRow key={index} label={`M${index + 1}`} value={value.toString()} />
          ))}
        </div>
      </RailSection>

      <RailSection title="峰值力矩 · 估算" icon={<Layers className="size-3.5" />}>
        <div className="space-y-1">
          {torque.map((value, index) => (
            <div key={index} className="space-y-0.5">
              <div className="flex items-center justify-between text-caption">
                <span className="text-muted-foreground">J{index + 1}</span>
                <span className={cn('font-mono tabular-nums', value > maxTorque * 0.8 ? 'text-warning' : 'text-foreground')}>
                  {value.toFixed(1)} Nm
                </span>
              </div>
              <Meter value={value / maxTorque} tone={value > maxTorque * 0.8 ? 'danger' : 'primary'} />
            </div>
          ))}
        </div>
      </RailSection>

      <RailSection title="当前节拍" icon={<Target className="size-3.5" />}>
        <InfoRow label="节拍" value={snapshot.lastCycle > 0 ? `${snapshot.lastCycle.toFixed(1)} s` : '—'} />
        <InfoRow label="成品" value={`${snapshot.piecesDone} 件`} tone="success" />
        <InfoRow label="循环" value={`${snapshot.loopDone}/${snapshot.loopTarget}`} />
      </RailSection>
    </>
  )
}

export function LandscapeInfo({
  controller,
  widthClass,
  onClose,
  stacked = false,
  className,
  activeAxis = 0,
  onAxisChange,
}: {
  controller: RobotController
  widthClass?: string
  onClose?: () => void
  stacked?: boolean
  className?: string
  activeAxis?: number
  onAxisChange?: (axis: number) => void
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const [view, setView] = useState<'live' | 'monitor'>('live')
  return (
    <aside
      className={cn(
        'flex-col gap-2 bg-background p-2',
        stacked ? 'min-h-0 flex-1' : 'shrink-0 border-l border-border',
        widthClass ?? 'w-[172px] xl:w-[276px] 2xl:w-[300px]',
        className,
      )}
    >
      <div className="flex shrink-0 items-center gap-1">
        <div className="min-w-0 flex-1">
          <p className="text-caption font-semibold text-foreground">实时信息</p>
          <p className="text-caption text-muted-foreground">坐标 / 电机 / 力矩 / 曲线</p>
        </div>
        <StatusBadge status={snapshot.status} compact />
        {onClose && (
          <button
            type="button"
            aria-label="收起信息侧栏"
            onClick={onClose}
            className="flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      <Segmented
        dense
        value={view}
        onChange={setView}
        options={[
          { value: 'live', label: '实时' },
          { value: 'monitor', label: '曲线 / 日志' },
        ]}
        className="shrink-0"
      />

      <div className="min-h-0 flex-1 overflow-y-auto scroll-y">
        {view === 'live' ? (
          <InfoSections snapshot={snapshot} />
        ) : (
          <MonitorPanel controller={controller} snapshot={snapshot} activeAxis={activeAxis} onAxisChange={onAxisChange} />
        )}
      </div>
    </aside>
  )
}

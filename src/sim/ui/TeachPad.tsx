import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'

import type { RobotController, UiSnapshot } from '@/sim/control'
import { JOINTS, TRAY_MODE_LIST, type TrayModeId } from '@/sim/config'
import { cn } from '@/shared/lib/cn'
import { Btn, Panel, Segmented } from './primitives'
import { JogHold, JointStick, Joystick } from './Joystick'

function JointRow({
  index,
  controller,
  snapshot,
  disabled,
  dense = false,
  showSlider = true,
  active = false,
  onSelect,
}: {
  index: number
  controller: RobotController
  snapshot: UiSnapshot
  disabled: boolean
  dense?: boolean
  showSlider?: boolean
  active?: boolean
  onSelect?: () => void
}) {
  const spec = JOINTS[index]
  const current = snapshot.jointsDeg[index]
  const target = snapshot.targetsDeg[index]
  const nearLimit = current < spec.min + 2 || current > spec.max - 2
  const hold = useRef<number | null>(null)

  const stopHold = () => {
    if (hold.current !== null) {
      window.clearInterval(hold.current)
      hold.current = null
    }
  }

  const startHold = (direction: number) => {
    if (disabled) return
    controller.nudgeJoint(index, direction)
    stopHold()
    hold.current = window.setInterval(() => controller.nudgeJoint(index, direction), 40)
  }

  useEffect(() => stopHold, [])

  const percent = ((target - spec.min) / (spec.max - spec.min)) * 100

  return (
    <div
      onPointerDown={onSelect}
      className={cn(
        'flex items-center rounded-sm px-1 transition-colors duration-150 hover:bg-accent/60',
        dense ? 'gap-1.5 py-0' : 'gap-1.5 py-0.5',
        active && 'bg-primary/[0.07] ring-1 ring-inset ring-primary/30',
      )}
    >
      <span className={cn('shrink-0 font-mono font-semibold text-foreground', dense ? 'w-4 text-caption' : 'w-5 text-caption')}>
        {spec.label}
      </span>
      <span
        className={cn(
          'shrink-0 text-right font-mono text-caption tabular-nums',
          dense ? 'w-10' : 'w-11',
          nearLimit ? 'text-warning' : 'text-foreground',
        )}
        title={spec.name}
      >
        {current.toFixed(1)}°
      </span>
      {showSlider && (
        <input
          type="range"
          min={spec.min}
          max={spec.max}
          step={0.5}
          value={Math.round(target * 10) / 10}
          onChange={(event) => controller.setJointTarget(index, (Number(event.target.value) * Math.PI) / 180)}
          className="sim-range min-w-0 flex-1"
          style={{
            background: `linear-gradient(to right, rgb(var(--primary)) ${percent}%, rgb(var(--muted)) ${percent}%)`,
          }}
          aria-label={`${spec.label} ${spec.name}`}
        />
      )}
      <button
        type="button"
        aria-label={`${spec.label} 反向微调`}
        disabled={disabled}
        onPointerDown={(event) => {
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          startHold(-1)
        }}
        onPointerUp={stopHold}
        onPointerCancel={stopHold}
        onLostPointerCapture={stopHold}
        className={cn(
          'flex shrink-0 items-center justify-center rounded-sm border border-border bg-surface text-caption transition-all duration-150 hover:border-primary/50 active:scale-90 disabled:opacity-40',
          dense ? 'size-6' : 'size-7',
        )}
      >
        −
      </button>
      <button
        type="button"
        aria-label={`${spec.label} 正向微调`}
        disabled={disabled}
        onPointerDown={(event) => {
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          startHold(1)
        }}
        onPointerUp={stopHold}
        onPointerCancel={stopHold}
        onLostPointerCapture={stopHold}
        className={cn(
          'flex shrink-0 items-center justify-center rounded-sm border border-border bg-surface text-caption transition-all duration-150 hover:border-primary/50 active:scale-90 disabled:opacity-40',
          dense ? 'size-6' : 'size-7',
        )}
      >
        +
      </button>
    </div>
  )
}

function JointList({
  controller,
  snapshot,
  disabled,
  dense = false,
  showSlider = true,
  selected = 0,
  onSelect,
}: {
  controller: RobotController
  snapshot: UiSnapshot
  disabled: boolean
  dense?: boolean
  showSlider?: boolean
  selected?: number
  onSelect?: (index: number) => void
}) {
  return (
    <div className={dense ? 'space-y-0' : 'space-y-0.5'}>
      {JOINTS.map((joint) => (
        <JointRow
          key={joint.id}
          index={joint.id}
          controller={controller}
          snapshot={snapshot}
          disabled={disabled}
          dense={dense}
          showSlider={showSlider}
          active={selected === joint.id}
          onSelect={() => onSelect?.(joint.id)}
        />
      ))}
    </div>
  )
}

/** 示教台：摇杆 / 关节两种控制方式 + 速度、记录、料盘 */
export function TeachPad({
  controller,
  snapshot,
  compact = false,
  horizontal = false,
}: {
  controller: RobotController
  snapshot: UiSnapshot
  compact?: boolean
  horizontal?: boolean
}) {
  const jogDisabled = snapshot.status === 'RUNNING' || snapshot.status === 'PAUSED' || snapshot.status === 'ESTOP'
  const speedMm = Math.round(snapshot.jogSpeed * 1000)
  const control = snapshot.jogMode
  const [selectedJoint, setSelectedJoint] = useState(0)
  const [stickAxes, setStickAxes] = useState<[number, number]>([0, 1])

  useEffect(() => {
    controller.setJointJogAxis(0, stickAxes[0])
    controller.setJointJogAxis(1, stickAxes[1])
  }, [controller, stickAxes])

  useEffect(() => {
    return () => {
      controller.setJointJog(0, 0)
      controller.setJointJog(1, 0)
    }
  }, [controller])

  useEffect(() => {
    if (control !== 'joint' || jogDisabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      const element = event.target as HTMLElement | null
      if (element && ['INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName)) return
      if (event.key >= '1' && event.key <= '6') {
        setSelectedJoint(Number(event.key) - 1)
        return
      }
      const direction =
        event.key === 'ArrowUp' || event.key === 'ArrowRight'
          ? 1
          : event.key === 'ArrowDown' || event.key === 'ArrowLeft'
            ? -1
            : 0
      if (!direction) return
      event.preventDefault()
      controller.nudgeJoint(selectedJoint, direction)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [control, jogDisabled, selectedJoint, controller])

  const switchControl = (next: 'cartesian' | 'joint') => {
    controller.setJogDirection(null)
    controller.setJointJog(0, 0)
    controller.setJointJog(1, 0)
    controller.setJogMode(next)
  }

  const setStickAxis = (slot: 0 | 1, index: number) => {
    setStickAxes((prev) => (slot === 0 ? [index, prev[1]] : [prev[0], index]))
  }

  const jointSticks = (size: number) => (
    <div className="grid grid-cols-2 justify-items-center gap-1.5">
      <JointStick
        slotLabel="左"
        axis={stickAxes[0]}
        value={snapshot.jointsDeg[stickAxes[0]]}
        onAxisChange={(index) => setStickAxis(0, index)}
        onDir={(dir) => controller.setJointJog(0, dir)}
        disabled={jogDisabled}
        size={size}
      />
      <JointStick
        slotLabel="右"
        axis={stickAxes[1]}
        value={snapshot.jointsDeg[stickAxes[1]]}
        onAxisChange={(index) => setStickAxis(1, index)}
        onDir={(dir) => controller.setJointJog(1, dir)}
        disabled={jogDisabled}
        size={size}
      />
    </div>
  )

  const jointList = (dense: boolean, showSlider: boolean) => (
    <JointList
      controller={controller}
      snapshot={snapshot}
      disabled={jogDisabled}
      dense={dense}
      showSlider={showSlider}
      selected={selectedJoint}
      onSelect={setSelectedJoint}
    />
  )

  const modeSwitch = (dense = false) => (
    <div data-tour="joint-toggle">
      <Segmented
        dense={dense}
      value={control}
      onChange={switchControl}
        options={[
          { value: 'cartesian', label: '摇杆' },
          { value: 'joint', label: '关节' },
        ]}
      />
    </div>
  )

  const recordButton = (
    <Btn
      variant="primary"
      size="md"
      magnetic
      data-tour="record"
      className={cn('w-full', compact ? 'h-6' : 'h-7')}
      onClick={() => controller.recordPoint()}
    >
      <Plus className={compact ? 'size-3.5' : 'size-4'} />
      <span className="truncate">
        {compact || horizontal ? `记录点位 · ${snapshot.points.length}` : `记录当前姿态 · ${snapshot.points.length} 点`}
      </span>
    </Btn>
  )

  const speedBlock = (
    <div className="space-y-0">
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
        aria-label="点动速度"
      />
    </div>
  )

  const tcpRow = (
    <div className="flex items-center justify-between gap-1 whitespace-nowrap font-mono text-caption tabular-nums">
      <span className="shrink-0 text-muted-foreground">TCP · X/Y/Z</span>
      <span className="flex-1 text-right text-foreground">
        {snapshot.tcp.x.toFixed(2)} / {snapshot.tcp.y.toFixed(2)} / {snapshot.tcp.z.toFixed(2)}
      </span>
    </div>
  )

  const trayRow = (
    <div className="flex items-center gap-1.5">
      <span className="shrink-0 text-caption text-muted-foreground">料盘</span>
      <select
        value={snapshot.trayMode}
        onChange={(event) => controller.setTrayMode(event.target.value as TrayModeId)}
        className="h-6 min-w-0 flex-1 rounded-sm border border-border bg-surface px-1 text-caption text-foreground"
        aria-label="来料料盘模式"
      >
        {TRAY_MODE_LIST.map((spec) => (
          <option key={spec.id} value={spec.id}>
            {spec.short} · {spec.count} 件
          </option>
        ))}
      </select>
    </div>
  )

  if (compact) {
    return (
      <Panel title="" collapsible={false} bodyClassName="space-y-0.5 p-0.5">
        {modeSwitch(true)}
        {control === 'cartesian' ? (
          <div className="flex items-start justify-center gap-1.5">
            <Joystick controller={controller} disabled={jogDisabled} size={124} />
            <div className="flex flex-col gap-1.5">
              <JogHold direction={[0, 1, 0]} label="升" sub="Y+" controller={controller} disabled={jogDisabled} compact />
              <JogHold direction={[0, -1, 0]} label="降" sub="Y−" controller={controller} disabled={jogDisabled} compact />
            </div>
          </div>
        ) : (
          jointSticks(104)
        )}
        {recordButton}
      </Panel>
    )
  }

  if (horizontal) {
    return (
      <Panel title="" collapsible={false} bodyClassName="p-1.5">
        <div className="mb-1">{modeSwitch(true)}</div>
        {control === 'cartesian' ? (
          <div className="flex items-start gap-2">
            <div className="flex shrink-0 gap-1.5">
              <Joystick controller={controller} disabled={jogDisabled} size={124} />
              <div className="flex flex-col gap-1.5">
                <JogHold direction={[0, 1, 0]} label="升" sub="Y+" controller={controller} disabled={jogDisabled} compact />
                <JogHold direction={[0, -1, 0]} label="降" sub="Y−" controller={controller} disabled={jogDisabled} compact />
              </div>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              {recordButton}
              {speedBlock}
              {tcpRow}
              {trayRow}
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            {jointSticks(112)}
            {recordButton}
            <p className="text-center text-caption text-muted-foreground">上 / 右 ↻ 正转 · 下 / 左 ↺ 反转</p>
            <details className="rounded-sm border border-border bg-surface/60 px-2 py-1">
              <summary className="cursor-pointer text-caption text-muted-foreground">精确微调（滑杆 / 方向键）</summary>
              <div className="pt-1">{jointList(true, true)}</div>
            </details>
          </div>
        )}
      </Panel>
    )
  }

  return (
    <Panel title="" collapsible={false} bodyClassName="space-y-1 p-1.5">
      {modeSwitch(true)}
      {control === 'cartesian' ? (
        <>
          <div className="flex items-start justify-center gap-2">
            <Joystick controller={controller} disabled={jogDisabled} size={124} />
            <div className="flex flex-col gap-1.5">
              <JogHold direction={[0, 1, 0]} label="升" sub="Y+" controller={controller} disabled={jogDisabled} />
              <JogHold direction={[0, -1, 0]} label="降" sub="Y−" controller={controller} disabled={jogDisabled} />
            </div>
          </div>
          {recordButton}
          {speedBlock}
          {tcpRow}
          {trayRow}
        </>
      ) : (
        <>
          {jointSticks(132)}
          {recordButton}
          {speedBlock}
          <p className="text-center text-caption text-muted-foreground">上 / 右 ↻ 正转 · 下 / 左 ↺ 反转（速度跟随点动速度）</p>
          <details className="rounded-sm border border-border bg-surface/60 px-2 py-1">
            <summary className="cursor-pointer text-caption text-muted-foreground">精确微调（滑杆 / 方向键）</summary>
            <div className="space-y-1 pt-1">
              {jointList(false, true)}
              <p className="text-caption text-muted-foreground">1–6 选轴 · 方向键微调 · 长按 − / + 持续转动</p>
            </div>
          </details>
        </>
      )}
    </Panel>
  )
}

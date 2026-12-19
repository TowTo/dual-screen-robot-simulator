import { useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Download,
  FileJson,
  GripVertical,
  Layers,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react'

import type { RobotController, UiSnapshot } from '@/sim/control'
import { STEP_LABEL, type ProgramStep, type StepKind } from '@/sim/config'
import { issuePointIds, issueStepIds } from '@/sim/program'
import { cn } from '@/shared/lib/cn'
import { Btn, Panel } from './primitives'
import { PointLibrary } from './PointLibrary'

const KIND_TONE: Record<StepKind, string> = {
  MOVJ: 'border-primary/40 bg-primary-soft text-primary',
  MOVL: 'border-primary/40 bg-primary-soft text-primary',
  GRIP: 'border-warning/40 bg-warning/10 text-warning',
  WAIT: 'border-border bg-muted text-muted-foreground',
  DELAY: 'border-border bg-muted text-muted-foreground',
  LOOP: 'border-success/40 bg-success/10 text-success',
}

const ADDABLE: StepKind[] = ['MOVJ', 'MOVL', 'GRIP', 'DELAY', 'WAIT', 'LOOP']

function StepParams({
  step,
  points,
  controller,
  invalid,
}: {
  step: ProgramStep
  points: UiSnapshot['points']
  controller: RobotController
  invalid: boolean
}) {
  const inputClass =
    'h-7 rounded-sm border border-border bg-surface px-1.5 text-caption text-foreground outline-none focus:border-primary'
  const selectClass = cn(inputClass, 'min-w-0 max-w-[190px]', invalid && 'border-danger text-danger')

  switch (step.kind) {
    case 'MOVJ':
    case 'MOVL':
      return (
        <select
          value={step.pointId ?? ''}
          onChange={(event) => controller.updateStep(step.id, { pointId: event.target.value })}
          className={selectClass}
          aria-label="目标点位"
        >
          {!step.pointId && <option value="">未指定点位</option>}
          {step.pointId && !points.some((point) => point.id === step.pointId) && (
            <option value={step.pointId}>⚠ 点位已删除</option>
          )}
          {points.map((point) => (
            <option key={point.id} value={point.id}>
              {point.name}
            </option>
          ))}
        </select>
      )
    case 'GRIP':
      return (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => controller.updateStep(step.id, { gripper: 'open' })}
            className={cn(
              'h-7 rounded-sm border px-2 text-caption',
              step.gripper === 'open' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface',
            )}
          >
            张开
          </button>
          <button
            type="button"
            onClick={() => controller.updateStep(step.id, { gripper: 'close' })}
            className={cn(
              'h-7 rounded-sm border px-2 text-caption',
              step.gripper === 'close' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface',
            )}
          >
            闭合
          </button>
        </div>
      )
    case 'DELAY':
      return (
        <div className="flex items-center gap-1">
          <input
            type="number"
            min={0}
            max={60000}
            step={100}
            value={step.ms ?? 0}
            onChange={(event) => controller.updateStep(step.id, { ms: Number(event.target.value) })}
            className={cn(inputClass, 'w-[92px] font-mono tabular-nums', invalid && 'border-danger text-danger')}
            aria-label="延时毫秒"
          />
          <span className="text-caption text-muted-foreground">ms</span>
        </div>
      )
    case 'WAIT':
      return (
        <select
          value={step.signal ?? 'DI0'}
          onChange={(event) => controller.updateStep(step.id, { signal: event.target.value as 'DI0' | 'DI1' })}
          className={selectClass}
          aria-label="等待信号"
        >
          <option value="DI0">DI0 · 料仓有料</option>
          <option value="DI1">DI1 · 工位就绪</option>
        </select>
      )
    case 'LOOP':
      return (
        <div className="flex items-center gap-1">
          <input
            type="number"
            min={1}
            max={20}
            value={step.count ?? 1}
            onChange={(event) => controller.updateStep(step.id, { count: Number(event.target.value) })}
            className={cn(inputClass, 'w-[70px] font-mono tabular-nums', invalid && 'border-danger text-danger')}
            aria-label="循环次数"
          />
          <span className="text-caption text-muted-foreground">次，跳回开头</span>
        </div>
      )
    default:
      return null
  }
}

export function ProgramEditor({
  controller,
  snapshot,
  showPoints = true,
  dense = false,
}: {
  controller: RobotController
  snapshot: UiSnapshot
  showPoints?: boolean
  dense?: boolean
}) {
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const stepIssues = useMemo(() => issueStepIds(snapshot.issues), [snapshot.issues])
  const pointIssues = useMemo(() => issuePointIds(snapshot.issues), [snapshot.issues])
  const globalIssues = snapshot.issues.filter((issue) => !issue.stepId && !issue.pointId)
  const issueOf = (id: string) => snapshot.issues.find((issue) => issue.stepId === id)

  const exportFile = () => {
    const blob = new Blob([controller.exportProgram()], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'robot-program.json'
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const importFile = async (file: File | undefined) => {
    if (!file) return
    const text = await file.text()
    controller.importProgram(text)
  }

  return (
    <div
      className={cn(
        'grid min-h-0 grid-cols-1 gap-2.5 lg:h-full',
        showPoints ? 'lg:grid-cols-[272px_minmax(0,1fr)]' : 'lg:grid-cols-1',
      )}
    >
      {showPoints && <PointLibrary controller={controller} snapshot={snapshot} className="lg:h-full lg:max-h-none" />}
      <Panel
      className="lg:h-full"
      title={dense ? '指令' : '程序指令'}
      icon={<Layers className="size-4 text-primary" />}
      collapsible
      actions={
        <div className="flex shrink-0 items-center gap-1">
          <Btn size="sm" variant="ghost" className="whitespace-nowrap" onClick={() => fileRef.current?.click()} title="导入 JSON">
            <Upload className="size-3.5" />
            <span className={dense ? 'hidden' : 'hidden sm:inline'}>导入</span>
          </Btn>
          <Btn size="sm" variant="ghost" className="whitespace-nowrap" onClick={exportFile} title="导出 JSON">
            <Download className="size-3.5" />
            <span className={dense ? 'hidden' : 'hidden sm:inline'}>导出</span>
          </Btn>
          <Btn
            size="sm"
            variant={confirmReset ? 'primary' : 'ghost'}
            className="whitespace-nowrap"
            onClick={() => {
              if (!confirmReset) {
                setConfirmReset(true)
                window.setTimeout(() => setConfirmReset(false), 3000)
              } else {
                controller.resetProgram()
                setConfirmReset(false)
              }
            }}
            title={confirmReset ? '再次点击确认初始化' : '恢复默认演示程序'}
          >
            <RotateCcw className="size-3.5" />
            <span>{confirmReset ? '确认' : dense ? '' : '初始化'}</span>
          </Btn>
          <Btn
            size="sm"
            variant={confirmClear ? 'danger' : 'ghost'}
            className="whitespace-nowrap"
            onClick={() => {
              if (!confirmClear) {
                setConfirmClear(true)
                window.setTimeout(() => setConfirmClear(false), 3000)
              } else {
                controller.clearProgram()
                setConfirmClear(false)
              }
            }}
            title="清空程序"
          >
            <Trash2 className="size-3.5" />
            <span className={confirmClear ? '' : 'hidden sm:inline'}>{confirmClear ? '确认' : '清空'}</span>
          </Btn>
        </div>
      }
      bodyClassName="space-y-2 p-2 lg:flex-1"
    >
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 text-caption text-muted-foreground">添加</span>
        {ADDABLE.map((kind) => (
          <Btn key={kind} size="sm" data-tour={kind === 'MOVJ' ? 'add-movj' : undefined} onClick={() => controller.addStep(kind)}>
            <span className="font-mono text-caption">{kind}</span>
            <span className="hidden text-caption text-muted-foreground sm:inline">{STEP_LABEL[kind]}</span>
          </Btn>
        ))}
        <span className="ml-auto flex items-center gap-1 font-mono text-caption text-muted-foreground">
          {snapshot.steps.length} 条
          <ArrowRight className="size-3" />
          整段 ×{snapshot.loopTarget}
        </span>
      </div>

      {globalIssues.length > 0 && (
        <div className="space-y-0.5 rounded-sm border border-danger/40 bg-danger/5 px-2 py-1.5">
          {globalIssues.slice(0, 3).map((issue, index) => (
            <p key={index} className="text-caption text-danger">
              校验：{issue.message}
            </p>
          ))}
        </div>
      )}

      {snapshot.steps.length === 0 && (
        <p className="rounded-sm border border-dashed border-border px-3 py-6 text-center text-caption text-muted-foreground">
          程序为空：用上面的按钮添加 MOVJ / MOVL / 夹爪 / 延时 / 等待 / 循环
        </p>
      )}

      <ol className="space-y-1">
        {snapshot.steps.map((step, index) => {
          const invalid = stepIssues.has(step.id)
          const current = snapshot.pc === index && (snapshot.status === 'RUNNING' || snapshot.status === 'PAUSED')
          return (
            <li
              key={step.id}
              draggable
              onDragStart={(event) => {
                setDragIndex(index)
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', String(index))
              }}
              onDragOver={(event) => {
                event.preventDefault()
                setOverIndex(index)
              }}
              onDragLeave={() => setOverIndex((value) => (value === index ? null : value))}
              onDrop={(event) => {
                event.preventDefault()
                const from = dragIndex ?? Number(event.dataTransfer.getData('text/plain'))
                if (Number.isFinite(from)) controller.moveStep(from, index)
                setDragIndex(null)
                setOverIndex(null)
              }}
              onDragEnd={() => {
                setDragIndex(null)
                setOverIndex(null)
              }}
              style={{ animationDelay: `${Math.min(index, 7) * 25}ms` }}
              className={cn(
                'motion-rise flex items-start gap-1.5 rounded-sm border px-1.5 py-1 transition-all',
                current && 'border-primary bg-primary-soft/70',
                invalid && !current && 'border-danger/50 bg-danger/5',
                overIndex === index && dragIndex !== null && 'border-primary/70 border-dashed',
                dragIndex === index && 'scale-[1.01] opacity-90 shadow-md',
                !current && !invalid && 'border-border bg-surface/70',
              )}
            >
              <div className="flex w-10 shrink-0 flex-col items-center gap-0.5 pt-1">
                <GripVertical className="size-3.5 cursor-grab text-muted-foreground" />
                <span className={cn('font-mono text-caption tabular-nums', current ? 'text-primary' : 'text-muted-foreground')}>
                  {index + 1}
                </span>
              </div>
              <span
                className={cn(
                  'mt-0.5 inline-flex h-5 shrink-0 items-center rounded-full border px-1.5 font-mono text-caption',
                  KIND_TONE[step.kind],
                )}
              >
                {step.kind}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1">
                  <StepParams step={step} points={snapshot.points} controller={controller} invalid={invalid} />
                </div>
                {issueOf(step.id) && <p className="mt-0.5 text-caption text-danger">{issueOf(step.id)?.message}</p>}
              </div>
              <button
                type="button"
                aria-label="删除指令"
                onClick={() => controller.removeStep(step.id)}
                className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-danger/10 hover:text-danger"
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          )
        })}
      </ol>

      <div className="flex items-center justify-between border-t border-hairline pt-1.5">
        <span className="text-caption text-muted-foreground">
          {pointIssues.size > 0 ? `${pointIssues.size} 个点位异常` : '拖拽行可调整顺序'}
        </span>
        <span className={cn('flex items-center gap-1 text-caption', snapshot.issues.length > 0 ? 'text-danger' : 'text-success')}>
          <FileJson className="size-3.5" />
          {snapshot.issues.length > 0 ? `${snapshot.issues.length} 项校验问题` : '校验通过'}
        </span>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(event) => {
          void importFile(event.target.files?.[0])
          event.target.value = ''
        }}
      />
      </Panel>
    </div>
  )
}

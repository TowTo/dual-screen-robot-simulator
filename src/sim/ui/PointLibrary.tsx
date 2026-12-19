import { useEffect, useState } from 'react'
import { Crosshair, Plus, Trash2 } from 'lucide-react'

import type { RobotController, UiSnapshot } from '@/sim/control'
import { Btn, Panel } from './primitives'

function PointRow({
  name,
  tcpLabel,
  onRename,
  onJump,
  onOverwrite,
  onDelete,
}: {
  name: string
  tcpLabel: string
  onRename: (value: string) => void
  onJump: () => void
  onOverwrite: () => void
  onDelete: () => void
}) {
  const [draft, setDraft] = useState(name)
  useEffect(() => setDraft(name), [name])
  const commit = () => {
    if (draft.trim() && draft.trim() !== name) onRename(draft.trim())
    else setDraft(name)
  }
  return (
    <div className="rounded-sm border border-border bg-surface px-1.5 py-1">
      <div className="flex items-center gap-1">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          className="min-w-0 flex-1 rounded-sm bg-transparent px-0.5 text-caption font-semibold text-foreground outline-none focus:bg-accent"
          aria-label="点位名称"
        />
        <button
          type="button"
          onClick={onJump}
          className="rounded-sm px-1.5 py-0.5 text-caption font-medium text-primary hover:bg-primary-soft"
        >
          跳回
        </button>
        <button
          type="button"
          title="用当前姿态覆盖"
          aria-label="用当前姿态覆盖"
          onClick={onOverwrite}
          className="flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Crosshair className="size-3.5" />
        </button>
        <button
          type="button"
          title="删除点位"
          aria-label="删除点位"
          onClick={onDelete}
          className="flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-danger/10 hover:text-danger"
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
      <p className="px-0.5 pt-0.5 font-mono text-caption tabular-nums text-muted-foreground">TCP {tcpLabel}</p>
    </div>
  )
}

export function PointLibrary({
  controller,
  snapshot,
  className,
}: {
  controller: RobotController
  snapshot: UiSnapshot
  className?: string
}) {
  return (
    <Panel
      title="点位库"
      icon={<Crosshair className="size-4 text-primary" />}
      className={className}
      actions={<span className="font-mono text-caption text-muted-foreground">{snapshot.points.length} 点</span>}
      bodyClassName="space-y-1.5 p-2 lg:flex-1"
    >
      <Btn variant="primary" size="sm" className="w-full" onClick={() => controller.recordPoint()}>
        <Plus className="size-3.5" /> 记录当前姿态
      </Btn>
      {snapshot.points.length === 0 && (
        <p className="rounded-sm border border-dashed border-border px-2 py-3 text-center text-caption text-muted-foreground">
          还没有点位：手动摆好姿态后点「记录当前姿态」
        </p>
      )}
      <div className="space-y-1">
        {snapshot.points.map((point) => (
          <PointRow
            key={point.id}
            name={point.name}
            tcpLabel={`X${point.tcp.x.toFixed(2)} Z${point.tcp.z.toFixed(2)}`}
            onRename={(value) => controller.renamePoint(point.id, value)}
            onJump={() => controller.jumpToPoint(point.id)}
            onOverwrite={() => controller.overwritePoint(point.id)}
            onDelete={() => controller.deletePoint(point.id)}
          />
        ))}
      </div>
    </Panel>
  )
}

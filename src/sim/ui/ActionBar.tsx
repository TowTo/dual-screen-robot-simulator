import { RotateCcw, ShieldCheck } from 'lucide-react'

import type { RobotController, UiSnapshot } from '@/sim/control'
import { Btn, Meter, Segmented } from './primitives'

/** 跨栏的手动动作条：夹爪、回零、安全位与键盘提示 */
export function ActionBar({ controller, snapshot }: { controller: RobotController; snapshot: UiSnapshot }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-caption text-muted-foreground">夹爪</span>
      <Segmented
        value={snapshot.gripper > 0.5 ? 'open' : 'close'}
        onChange={(value) => controller.setGripper(value === 'open')}
        options={[
          { value: 'open', label: '张开' },
          { value: 'close', label: '闭合' },
        ]}
        className="w-[96px]"
      />
      <div className="flex w-16 items-center gap-1">
        <Meter value={snapshot.gripper} active={snapshot.gripper > 0.02 && snapshot.gripper < 0.98} />
        <span className="w-8 text-right font-mono text-caption tabular-nums">
          {Math.round(snapshot.gripper * 100)}%
        </span>
      </div>

      <span className="mx-1 hidden h-4 w-px bg-border sm:block" />

      <Btn size="sm" onClick={() => controller.goHome()} title="所有关节回到 0°">
        <RotateCcw className="size-3.5" />
        <span className="hidden sm:inline">回零</span>
      </Btn>
      <Btn size="sm" onClick={() => controller.goSafe()} title="折臂安全待机姿态">
        <ShieldCheck className="size-3.5" />
        <span className="hidden sm:inline">安全位</span>
      </Btn>
    </div>
  )
}

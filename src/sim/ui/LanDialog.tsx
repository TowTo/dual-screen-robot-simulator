import { useEffect, useRef, useState } from 'react'
import { Loader2, Monitor, Radio, Smartphone, Wifi, X } from 'lucide-react'

import type { LanBusState } from '@/sim/net/lanBus'
import { Btn } from './primitives'

/** 局域网直连：先起设备名 → 选主机/遥控器 → 4 位房间号配对 */
export function LanDialog({
  open,
  available,
  state,
  onClose,
  onSaveName,
  onHost,
  onJoin,
  onStop,
}: {
  open: boolean
  available: boolean | null
  state: LanBusState
  onClose: () => void
  onSaveName: (name: string) => void
  onHost: () => void
  onJoin: (room: string) => void
  onStop: () => void
}) {
  const [name, setName] = useState(state.deviceName)
  const [room, setRoom] = useState('')
  const roomRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) setName(state.deviceName)
  }, [open, state.deviceName])

  useEffect(() => {
    if (!open) setRoom('')
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const paired = state.status === 'open'
  const waiting = state.role === 'host' && state.status !== 'open'
  const connecting = state.role === 'guest' && state.status !== 'open'

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-background/70 p-3 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="motion-pop w-full max-w-[380px] rounded-xl border border-border bg-surface p-4 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-start gap-2">
          <span className="mt-0.5 flex size-7 items-center justify-center rounded-md bg-primary/12 text-primary">
            <Radio className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-body font-semibold text-foreground">
              {paired ? '已连接' : waiting ? '主机 · 等待遥控器加入' : connecting ? '遥控器 · 正在连接' : '局域网直连'}
            </p>
            <p className="text-caption text-muted-foreground">同 WiFi 点对点，不经过服务器</p>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        {state.channel && (
          <p className="mb-2 text-caption text-muted-foreground">
            配对方式：{state.channel === 'backend' ? '后端信令（两台设备联网即可）' : '本机配对服务（npm run lan）'}
          </p>
        )}

        {available === false && (
          <div className="mb-3 rounded-md border border-warning/35 bg-warning/10 px-2.5 py-2 text-caption text-foreground">
            <p className="font-medium">当前地址没有配对服务</p>
            <p className="mt-1 text-muted-foreground">
              电脑上执行 <span className="font-mono">npm run lan</span>，两台设备打开终端打印的
              <span className="font-mono"> http://本机IP:5180/ </span>
              再配对。配对服务只交换一次连接信息，之后数据不经过它。
            </p>
          </div>
        )}

        {/* 设备名 */}
        <div className="mb-3 flex items-center gap-2">
          <input
            value={name}
            onChange={(event) => setName(event.target.value.slice(0, 16))}
            placeholder={state.deviceName || "设备名称（本机保存）"}
            aria-label="设备名称"
            className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-caption text-foreground outline-none placeholder:text-muted-foreground/60 focus:border-primary"
          />
          <Btn
            size="sm"
            disabled={name === state.deviceName}
            onClick={() => onSaveName(name)}
            className="h-9 shrink-0"
          >
            保存
          </Btn>
        </div>

        {!paired && state.role === 'off' && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={available === false}
                onClick={onHost}
                className="flex flex-col items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2 py-4 text-center transition hover:border-primary/50 hover:bg-primary/8 disabled:opacity-40"
              >
                <Monitor className="size-6 text-primary" />
                <span className="text-body font-medium text-foreground">主机</span>
                <span className="text-caption text-muted-foreground">只负责显示仿真</span>
              </button>
              <button
                type="button"
                disabled={available === false}
                onClick={() => roomRef.current?.focus()}
                className="flex flex-col items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2 py-4 text-center transition hover:border-primary/50 hover:bg-primary/8 disabled:opacity-40"
              >
                <Smartphone className="size-6 text-primary" />
                <span className="text-body font-medium text-foreground">遥控器</span>
                <span className="text-caption text-muted-foreground">负责实际操作</span>
              </button>
            </div>

            <div className="mt-3 flex items-center gap-2">
              <input
                ref={roomRef}
                value={room}
                onChange={(event) => setRoom(event.target.value.replace(/\D/g, '').slice(0, 4))}
                inputMode="numeric"
                placeholder="输入 4 位房间号"
                aria-label="房间号"
                className="h-10 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-center font-mono text-body tracking-[0.4em] tabular-nums text-foreground outline-none placeholder:font-sans placeholder:text-caption placeholder:tracking-normal focus:border-primary"
              />
              <Btn
                variant="primary"
                disabled={room.length !== 4 || available === false}
                onClick={() => onJoin(room)}
                className="h-10 px-4"
              >
                连接
              </Btn>
            </div>
            <p className="mt-2 text-caption text-muted-foreground">房间号显示在主机屏幕上。</p>
          </>
        )}

        {waiting && (
          <div className="space-y-2">
            <div className="rounded-lg border border-border bg-background px-3 py-4 text-center">
              <p className="text-caption text-muted-foreground">房间号</p>
              <p className="font-mono text-[40px] font-semibold leading-none tracking-[0.3em] text-foreground">{state.room}</p>
              <p className="mt-3 flex items-center justify-center gap-1.5 text-caption text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                等待遥控器加入
              </p>
            </div>
            <Btn variant="ghost" onClick={onStop} className="w-full">
              取消配对
            </Btn>
          </div>
        )}

        {connecting && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-2 text-caption text-muted-foreground">
              <Wifi className="size-4 text-primary" />
              正在连接房间 {state.room}…
            </div>
            <Btn variant="ghost" onClick={onStop} className="w-full">
              取消
            </Btn>
          </div>
        )}

        {paired && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 rounded-md border border-success/35 bg-success/10 px-2.5 py-2 text-caption text-foreground">
              <Wifi className="size-4 text-success" />
              已与 {state.role === 'host' ? '遥控器' : '主机'} 建立点对点通道
            </div>
            <Btn variant="danger" onClick={onStop} className="w-full">
              断开连接
            </Btn>
          </div>
        )}

        {(state.status === 'failed' || state.status === 'closed') && (
          <p className="mt-2 text-caption text-danger">{state.error}</p>
        )}
        {state.hint && <p className="mt-2 text-caption text-warning">{state.hint}</p>}

      </div>
    </div>
  )
}

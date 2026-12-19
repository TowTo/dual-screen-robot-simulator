import { useEffect, useRef, useState } from 'react'
import { ChevronDown, MonitorSmartphone, Ruler, Sun } from 'lucide-react'

import { cn } from '@/shared/lib/cn'
import { getScreenSize, hasDeviceBridge, type ScreenSize } from '@/sim/device/display'
import { Btn, Segmented } from './primitives'

/** 布局只有两种：竖屏 / 横屏，由按钮直接翻，不跟随重力感应 */
export type LayoutPreference = 'portrait' | 'landscape'

function tierOf(width: number): '手机' | '平板' | '桌面' | '大屏' {
  if (width < 640) return '手机'
  if (width < 1024) return '平板'
  if (width < 1440) return '桌面'
  return '大屏'
}

const LAYOUT_OPTIONS: Array<{ value: LayoutPreference; label: string }> = [
  { value: 'portrait', label: '竖屏' },
  { value: 'landscape', label: '横屏' },
]

export function DisplayMenu({
  landscape,
  preference,
  onPreferenceChange,
  appearance = 'dark',
  onAppearanceChange,
}: {
  landscape: boolean
  preference: LayoutPreference
  onPreferenceChange: (value: LayoutPreference) => void
  appearance?: 'dark' | 'light'
  onAppearanceChange?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [bridge] = useState(() => hasDeviceBridge())
  const [screen, setScreen] = useState<ScreenSize | null>(null)
  const [tier, setTier] = useState<'手机' | '平板' | '桌面' | '大屏'>(() => tierOf(window.innerWidth))
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const sync = () => setTier(tierOf(window.innerWidth))
    sync()
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [])

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])

  useEffect(() => {
    if (!bridge) return
    let alive = true
    void (async () => {
      const size = await getScreenSize()
      if (!alive) return
      setScreen(size)
    })()
    return () => {
      alive = false
    }
  }, [bridge])

  return (
    <div className="relative" ref={ref}>
      <Btn
        size="sm"
        variant={open ? 'primary' : 'default'}
        className="h-7 px-1.5"
        aria-label="显示与屏幕设置"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="布局 / 自动旋转 / 屏幕尺寸"
        onClick={() => setOpen((value) => !value)}
      >
        <MonitorSmartphone className="size-3.5" />
        <span className="hidden md:inline">{landscape ? '横屏' : '竖屏'}</span>
        <ChevronDown className={cn('size-3 transition-transform', open ? 'rotate-180' : '')} />
      </Btn>

      {open && (
        <div
          role="dialog"
          aria-label="显示与屏幕设置"
          className="motion-pop absolute right-0 top-9 z-50 w-[268px] rounded-md border border-border bg-surface p-2 shadow-lg"
        >
          {onAppearanceChange && (
            <div className="mb-2 space-y-1.5 border-b border-hairline pb-2">
              <div className="flex items-center gap-1.5">
                <Sun className="size-3.5 text-primary" />
                <span className="text-caption font-semibold text-foreground">界面模式</span>
                <span className="ml-auto text-caption text-muted-foreground">{appearance === 'dark' ? '暗色' : '明亮'}</span>
              </div>
              <Segmented
                dense
                value={appearance}
                onChange={(value) => {
                  if (value !== appearance) onAppearanceChange()
                }}
                options={[
                  { value: 'dark', label: '暗色' },
                  { value: 'light', label: '明亮' },
                ]}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <MonitorSmartphone className="size-3.5 text-primary" />
              <span className="text-caption font-semibold text-foreground">界面布局</span>
            </div>
            <Segmented
              dense
              value={preference}
              onChange={(value) => {
                onPreferenceChange(value)
                setOpen(false)
              }}
              options={LAYOUT_OPTIONS}
            />
            <p className="text-caption text-muted-foreground">
              点一下直接翻：竖屏是上方仿真 + 下方操作 / 信息，横屏是左操作 / 中仿真 / 右数据，两种布局的功能完全一致。
              {bridge ? 'App 内直接翻转系统屏幕方向，不受重力感应影响。' : '网页里没有系统旋转权限，会把整个界面转 90° 铺满屏幕。'}
            </p>
          </div>

          <div className="mt-2 space-y-1 border-t border-hairline pt-2">
            <div className="flex items-center gap-1.5">
              <Ruler className="size-3.5 text-primary" />
              <span className="text-caption font-semibold text-foreground">屏幕尺寸</span>
              <span className="ml-auto font-mono text-caption tabular-nums text-muted-foreground">
                {screen ? `${screen.width} × ${screen.height}` : bridge ? '未读取' : `${window.innerWidth} × ${window.innerHeight}`}
              </span>
            </div>
            <p className="text-caption text-muted-foreground">
              当前档位 <span className="font-medium text-foreground">{tier}</span> · 面板宽度、操作密度与横竖屏布局按屏幕尺寸自动调整。
            </p>
          </div>
        </div>
      )}
    </div>
  )
}

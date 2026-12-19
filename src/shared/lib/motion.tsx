import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function hasFinePointer(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(pointer: fine)').matches
}

/** 磁吸按钮：指针进入 80px 范围时朝指针偏移，最多 8px，并轻微放大 */
export function useMagnetic<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T | null>(null)

  useEffect(() => {
    const element = ref.current
    if (!element || !enabled || prefersReducedMotion() || !hasFinePointer()) return

    const reset = () => {
      element.style.setProperty('--mx', '0px')
      element.style.setProperty('--my', '0px')
      element.style.setProperty('--mscale', '1')
    }
    const move = (event: PointerEvent) => {
      const rect = element.getBoundingClientRect()
      const dx = event.clientX - (rect.left + rect.width / 2)
      const dy = event.clientY - (rect.top + rect.height / 2)
      const distance = Math.hypot(dx, dy)
      if (distance > 80 || distance < 1) {
        reset()
        return
      }
      const pull = 1 - distance / 80
      element.style.setProperty('--mx', `${(dx / distance) * 8 * pull}px`)
      element.style.setProperty('--my', `${(dy / distance) * 8 * pull}px`)
      element.style.setProperty('--mscale', `${1 + 0.06 * pull}`)
    }

    element.addEventListener('pointermove', move)
    element.addEventListener('pointerleave', reset)
    reset()
    return () => {
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerleave', reset)
    }
  }, [enabled])

  return ref
}

/** 卡片三维倾斜 + 聚光灯：--rx/--ry 倾斜，--sx/--sy 聚光位置 */
export function useCardMotion<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T | null>(null)

  useEffect(() => {
    const element = ref.current
    if (!element || !enabled || prefersReducedMotion() || !hasFinePointer()) return

    const reset = () => {
      element.style.setProperty('--rx', '0deg')
      element.style.setProperty('--ry', '0deg')
      element.style.setProperty('--sx', '50%')
      element.style.setProperty('--sy', '50%')
    }
    const move = (event: PointerEvent) => {
      const rect = element.getBoundingClientRect()
      const x = (event.clientX - rect.left) / Math.max(1, rect.width)
      const y = (event.clientY - rect.top) / Math.max(1, rect.height)
      element.style.setProperty('--ry', `${(x - 0.5) * 16}deg`)
      element.style.setProperty('--rx', `${(0.5 - y) * 16}deg`)
      element.style.setProperty('--sx', `${x * 100}%`)
      element.style.setProperty('--sy', `${y * 100}%`)
    }

    element.addEventListener('pointermove', move)
    element.addEventListener('pointerleave', reset)
    reset()
    return () => {
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerleave', reset)
    }
  }, [enabled])

  return ref
}

/** 3D 视口光标柔光：--gx/--gy 跟随指针，触屏不做跟随 */
export function useCursorGlow<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)

  useEffect(() => {
    const element = ref.current
    if (!element || prefersReducedMotion() || !hasFinePointer()) return

    const move = (event: PointerEvent) => {
      const rect = element.getBoundingClientRect()
      element.style.setProperty('--gx', `${event.clientX - rect.left}px`)
      element.style.setProperty('--gy', `${event.clientY - rect.top}px`)
      element.style.setProperty('--glow-opacity', '1')
    }
    const leave = () => element.style.setProperty('--glow-opacity', '0')

    element.addEventListener('pointermove', move)
    element.addEventListener('pointerleave', leave)
    return () => {
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerleave', leave)
    }
  }, [])

  return ref
}

/** 点击涟漪：600ms 扩散到 3 倍后移除 */
export function useRipple<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)

  const spawn = (event: ReactPointerEvent<T>) => {
    if (prefersReducedMotion()) return
    const element = ref.current
    if (!element) return
    const rect = element.getBoundingClientRect()
    const size = Math.max(28, Math.min(rect.width, rect.height) * 0.22)
    const dot = document.createElement('span')
    dot.className = 'motion-ripple'
    dot.style.width = `${size}px`
    dot.style.height = `${size}px`
    dot.style.left = `${event.clientX - rect.left - size / 2}px`
    dot.style.top = `${event.clientY - rect.top - size / 2}px`
    element.appendChild(dot)
    window.setTimeout(() => dot.remove(), 720)
  }

  return { ref, onPointerDown: spawn }
}

/** 数值缓动：变化时从当前显示值滚动到目标值 */
export function useCountUp(value: number, duration = 1200): number {
  const [display, setDisplay] = useState(value)
  const displayRef = useRef(value)
  const frame = useRef<number | null>(null)

  useEffect(() => {
    if (prefersReducedMotion()) {
      displayRef.current = value
      setDisplay(value)
      return
    }
    const from = displayRef.current
    const start = performance.now()
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      const next = from + (value - from) * eased
      displayRef.current = next
      setDisplay(next)
      if (progress < 1) frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
    return () => {
      if (frame.current) cancelAnimationFrame(frame.current)
    }
  }, [value, duration])

  return display
}

export function AnimatedNumber({
  value,
  digits = 0,
  suffix = '',
  className,
}: {
  value: number
  digits?: number
  suffix?: string
  className?: string
}) {
  const display = useCountUp(value)
  return (
    <span className={className}>
      {display.toFixed(digits)}
      {suffix}
    </span>
  )
}

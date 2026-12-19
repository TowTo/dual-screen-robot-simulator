/**
 * 主屏显示控制（连接器 ic_atomic_990000）的原子能力封装。
 * 仅在 App 壳内（BuilderAppHost WebView）可用：网页预览没有 window.mcp，调用方按环境降级。
 * 能力：自动旋转开关 / 自动旋转状态 / 物理屏幕尺寸。
 */
export interface ScreenSize {
  width: number
  height: number
}

interface McpResult {
  content?: unknown
  isError?: boolean
  errorCode?: number | string
}

interface McpBridge {
  connect?: () => Promise<unknown>
  callTool?: (name: string, args?: Record<string, unknown>) => Promise<McpResult>
}

declare global {
  interface Window {
    mcp?: McpBridge
  }
}

const CONNECTOR_ID = 'ic_atomic_990000'
let connected = false

export function hasDeviceBridge(): boolean {
  return typeof window !== 'undefined' && typeof window.mcp?.callTool === 'function'
}

function textOf(result: unknown): string {
  if (!result) return ''
  if (typeof result === 'string') return result
  const value = result as McpResult
  const content = value.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : (part as { text?: string })?.text ?? ''))
      .join(' ')
  }
  return ''
}

async function ensureConnected(): Promise<McpBridge> {
  if (!hasDeviceBridge()) throw new Error('device-bridge-unavailable')
  const bridge = window.mcp as McpBridge
  if (!connected) {
    if (bridge.connect) await bridge.connect()
    connected = true
  }
  return bridge
}

async function call(name: string, args?: Record<string, unknown>): Promise<string> {
  const bridge = await ensureConnected()
  const result = await bridge.callTool?.(name, args)
  if (!result || result.isError || (result.errorCode !== undefined && Number(result.errorCode) !== 0)) {
    console.warn('[device] 调用失败', { connector_id: CONNECTOR_ID, capability: name })
    throw new Error('device-call-failed')
  }
  return textOf(result)
}

/** 自动旋转是否开启；查询失败返回 null */
export async function getAutoRotation(): Promise<boolean | null> {
  try {
    const text = await call('settings_get_auto_rotation_state')
    if (/关闭|关/.test(text)) return false
    if (/开启|开/.test(text)) return true
    return null
  } catch {
    return null
  }
}

/** 打开 / 关闭系统自动旋转；返回是否成功 */
export async function setAutoRotation(open: boolean): Promise<boolean> {
  try {
    await call('settings_auto_rotation_switch', { openState: open })
    return true
  } catch {
    return false
  }
}

/** 物理屏幕分辨率（px）；读取失败返回 null */
export async function getScreenSize(): Promise<ScreenSize | null> {
  try {
    const text = await call('common_ability_get_screen_size')
    const match = text.match(/(\d{3,5})\s*[x×*]\s*(\d{3,5})/i)
    if (!match) return null
    const width = Number(match[1])
    const height = Number(match[2])
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null
    return { width, height }
  } catch {
    return null
  }
}

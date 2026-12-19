/* =============================================================================
 * 局域网连接单例（模块级，不随页面卸载关闭）
 *
 * 页面只负责「用」这条连接：订阅状态、注册收帧回调、按角色发帧。
 * 连接本身、定时器、配对流程都在这里，切换页面 / 组件重挂载都不会断开。
 * ========================================================================== */
import { storage } from '@/shared/lib/storage'
import { LanLink, OPEN_TIMEOUT_MS, type LanFrame, type LanRole, type LanStateData, type LanStatus } from './lan'
import { dropRoom, openRoom, pairingChannel, readAnswer, readOffer, writeAnswer, type PairingChannel } from './roomStore'

export interface LanBusState {
  role: LanRole
  status: LanStatus
  room: string
  deviceName: string
  error: string | null
  hint: string | null
  /** 遥控器看到的主机状态 */
  remote: LanStateData | null
  sentSeq: number
  receivedSeq: number
  /** 房间走的是后端信令还是本机服务 */
  channel: PairingChannel | null
}

const NAME_KEY = 'lan.deviceName'
const SEED_KEY = 'lan.deviceSeed'

/** 没填名称时的默认名：优先用局域网 IPv4，拿不到就用本地持久化的短标识，避免两台设备重名 */
export function defaultDeviceName(): string {
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && host !== '127.0.0.1') return host
  }
  let seed = storage.get<string>(SEED_KEY, '')
  if (!seed) {
    seed = Math.random().toString(36).slice(2, 6).toUpperCase()
    storage.set(SEED_KEY, seed)
  }
  return `设备-${seed}`
}

class LanBus {
  private link: LanLink | null = null
  private listeners = new Set<() => void>()
  private pollTimer: number | null = null
  private openTimer: number | null = null
  private state: LanBusState = {
    role: 'off',
    status: 'idle',
    room: '',
    deviceName: storage.get<string>(NAME_KEY, '') || defaultDeviceName(),
    error: null,
    hint: null,
    remote: null,
    sentSeq: 0,
    receivedSeq: 0,
    channel: null,
  }

  /** 主机收到遥控器帧（cmd / home / estop） */
  onFrame: ((frame: LanFrame) => void) | null = null
  /** 遥控器收到主机状态 */
  onState: ((data: LanStateData) => void) | null = null
  /** 遥控器收到主机导出的程序 JSON */
  onProgram: ((json: string) => void) | null = null

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): LanBusState => this.state

  private patch(next: Partial<LanBusState>): void {
    this.state = { ...this.state, ...next }
    for (const listener of this.listeners) listener()
  }

  setDeviceName(name: string): void {
    const trimmed = name.trim().slice(0, 16)
    storage.set(NAME_KEY, trimmed)
    this.patch({ deviceName: trimmed || defaultDeviceName() })
  }

  private clearTimers(): void {
    if (this.pollTimer) window.clearInterval(this.pollTimer)
    if (this.openTimer) window.clearTimeout(this.openTimer)
    this.pollTimer = null
    this.openTimer = null
  }

  private watchOpenTimeout(): void {
    this.openTimer = window.setTimeout(() => {
      if (this.state.status !== 'open') {
        this.patch({ status: 'failed', error: '25 秒内没有建立通道，重新配对试试' })
        this.clearTimers()
      }
    }, OPEN_TIMEOUT_MS)
  }

  /** 主机：建房 → 写 offer → 每 1.5 秒取 answer */
  async host(): Promise<void> {
    this.stop(true)
    this.patch({ role: 'host', status: 'pairing', room: '', error: null, hint: null, remote: null })
    void pairingChannel().then((channel) => this.patch({ channel }))
    const link = new LanLink()
    this.link = link
    link.onFrame = (frame) => {
      if (frame.t === 'state') return
      this.onFrame?.(frame)
    }
    link.onOpen = () => {
      this.clearTimers()
      void dropRoom(this.state.room)
      this.patch({ status: 'open', receivedSeq: 0 })
    }
    link.onClose = () => {
      this.patch({ status: 'closed', error: '遥控器已断开，可重新配对' })
    }
    link.onFailed = () => {
      this.patch({ status: 'failed', error: '连接失败：确认两台设备在同一 WiFi，或路由器关闭了 AP 隔离' })
    }
    try {
      const { code, candidates } = await link.createOffer()
      if (candidates === 0) {
        this.patch({ hint: '没有收集到局域网地址：确认同一 WiFi，或路由器开了 AP 隔离' })
      }
      const room = await openRoom(code)
      this.patch({ room })
      this.watchOpenTimeout()
      this.pollTimer = window.setInterval(() => {
        void (async () => {
          const current = this.link
          if (!current || (this.state.status as LanStatus) === 'open') return
          try {
            const answer = await readAnswer(room)
            if (!answer || (this.state.status as LanStatus) === 'open') return
            if (this.pollTimer) {
              window.clearInterval(this.pollTimer)
              this.pollTimer = null
            }
            await current.acceptAnswer(answer)
          } catch {
            // 下一轮再试
          }
        })()
      }, 1500)
    } catch {
      this.patch({ status: 'failed', error: '创建房间失败：配对服务未启动（npm run lan）' })
      this.stop(true)
    }
  }

  /** 遥控器：读 offer → 写 answer → 等通道打开 */
  async join(room: string): Promise<void> {
    this.stop(true)
    this.patch({ role: 'guest', status: 'connecting', room, error: null, hint: null, remote: null })
    void pairingChannel().then((channel) => this.patch({ channel }))
    const link = new LanLink()
    this.link = link
    link.onFrame = (frame) => {
      if (frame.t === 'cmd') return
      if (frame.t === 'state') {
        this.patch({ remote: frame.d, receivedSeq: this.state.receivedSeq + 1 })
        this.onState?.(frame.d)
      }
      if (frame.t === 'program') this.onProgram?.(frame.json)
    }
    link.onOpen = () => {
      this.clearTimers()
      void dropRoom(room)
      this.patch({ status: 'open' })
    }
    link.onClose = () => {
      this.patch({ status: 'closed', error: '连接已断开，可重新配对' })
    }
    link.onFailed = () => {
      this.patch({ status: 'failed', error: '连接失败：确认两台设备在同一 WiFi，或路由器关闭了 AP 隔离' })
    }
    try {
      const offer = await readOffer(room)
      if (!offer) {
        this.patch({ status: 'failed', error: '房间号不存在或已过期，让主机重新生成' })
        this.stop(true)
        return
      }
      const { code, candidates } = await link.acceptOffer(offer)
      if (candidates === 0) {
        this.patch({ hint: '没有收集到局域网地址：确认同一 WiFi，或路由器开了 AP 隔离' })
      }
      await writeAnswer(room, code)
      this.watchOpenTimeout()
    } catch {
      this.patch({ status: 'failed', error: '配对失败：确认配对服务在运行' })
      this.stop(true)
    }
  }

  /**
   * 发一帧（未 open 自动丢弃）。
   * 不在这里 patch 状态：摇杆 20Hz 发帧若每次都通知订阅者，整页 20Hz 重渲染，操作会卡。
   */
  send(frame: LanFrame): void {
    this.link?.send(frame)
    this.state.sentSeq += 1
  }

  /** keepRole：内部重连时保留角色，避免界面闪一下 */
  stop(keepRole = false): void {
    this.clearTimers()
    this.link?.close()
    this.link = null
    this.patch({
      role: keepRole ? this.state.role : 'off',
      status: 'idle',
      room: keepRole ? this.state.room : '',
      channel: keepRole ? this.state.channel : null,
      remote: null,
      error: null,
      hint: null,
    })
  }
}

export const lanBus = new LanBus()

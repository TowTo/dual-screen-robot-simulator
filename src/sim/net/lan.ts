/* =============================================================================
 * 同 WiFi 双端直连
 *
 * - 传输：WebRTC DataChannel，iceServers 传空数组（只走 host candidate，不出内网）；
 *   通道 ordered:false + maxRetransmits:0（不可靠、无序，适合 20Hz 遥控帧）。
 * - 配对：只交换一次 SDP。房间 + 角色（host / guest）+ payload 存在临时表里，
 *   主机写 offer，遥控器读 offer 写 answer，主机每 1.5 秒取回，配对成功后立即删记录，
 *   5 分钟自然过期。
 * - SDP 压缩：deflate-raw + base64url，前缀 "z."；不支持压缩时 "r." + 原串。
 * - 只交换 SDP，不传任何凭据。
 * ========================================================================== */

export type LanRole = 'off' | 'host' | 'guest'
export type LanStatus = 'idle' | 'pairing' | 'connecting' | 'open' | 'failed' | 'closed'

/** 通道内的一帧（全部是 JSON 文本帧） */
export interface LanProgramStep {
  id: string
  kind: string
  pointId?: string
  gripper?: 'open' | 'close'
  ms?: number
  count?: number
  signal?: 'DI0' | 'DI1'
}

export interface LanStateData {
  j: number[]
  tcp: { x: number; y: number; z: number }
  speed: number
  load: number
  temp: number
  battery: number
  estop: boolean
  ts: number
  /** 主机当前明暗，遥控器跟着切 */
  appearance: 'dark' | 'light'
  mode: string
  status: string
  gripper: number
  trayMode: string
  jogMode: 'cartesian' | 'joint'
  jogSpeed: number
  playback: number
  loopTarget: number
  loopDone: number
  piecesDone: number
  lastCycle: number
  pc: number
  stepCount: number
  logs: Array<{ time: string; text: string; level: string }>
  /** 程序版本：变化时才带 program，避免 10Hz 重复推整份程序 */
  pv: number
  /** 校验问题数量（引用缺失点位、超限等），遥控器标红用 */
  issueCount: number
  program?: {
    points: Array<{ id: string; name: string }>
    steps: LanProgramStep[]
  }
}

export interface LanStepPatch {
  pointId?: string
  gripper?: 'open' | 'close'
  ms?: number
  count?: number
  signal?: 'DI0' | 'DI1'
}

/** 离散操作（不是 20Hz 的摇杆流） */
export type LanOp =
  | { t: 'op'; a: 'mode'; v: string }
  | { t: 'op'; a: 'jogMode'; v: 'cartesian' | 'joint' }
  | { t: 'op'; a: 'speed'; v: number }
  | { t: 'op'; a: 'gripper'; open: boolean }
  | { t: 'op'; a: 'home' }
  | { t: 'op'; a: 'safe' }
  | { t: 'op'; a: 'record' }
  | { t: 'op'; a: 'tray'; v: string }
  | { t: 'op'; a: 'start' }
  | { t: 'op'; a: 'pause' }
  | { t: 'op'; a: 'resume' }
  | { t: 'op'; a: 'stop' }
  | { t: 'op'; a: 'step' }
  | { t: 'op'; a: 'playback'; v: number }
  | { t: 'op'; a: 'loop'; v: number }
  | { t: 'op'; a: 'joint'; i: number; d: number }
  | { t: 'op'; a: 'pointPlay'; id: string }
  | { t: 'op'; a: 'pointDelete'; id: string }
  | { t: 'op'; a: 'stepAdd'; kind: string; pointId?: string }
  | { t: 'op'; a: 'stepRemove'; id: string }
  | { t: 'op'; a: 'stepMove'; from: number; to: number }
  | { t: 'op'; a: 'stepUpdate'; id: string; patch: LanStepPatch }
  | { t: 'op'; a: 'pointRename'; id: string; name: string }
  | { t: 'op'; a: 'pointOverwrite'; id: string }
  | { t: 'op'; a: 'programReset' }
  | { t: 'op'; a: 'programClear' }
  | { t: 'op'; a: 'programImport'; json: string }
  | { t: 'op'; a: 'programExport' }
  | { t: 'op'; a: 'resetCell' }

export type LanFrame =
  | { t: 'cmd'; seq: number; j: number[]; v: number; ts: number }
  | { t: 'state'; seq: number; d: LanStateData }
  | LanOp
  | { t: 'hello'; ts: number }
  | { t: 'home'; ts: number }
  | { t: 'estop'; on: boolean; ts: number }
  /** 主机响应导出请求：完整程序 JSON（含关节角） */
  | { t: 'program'; json: string }

/* ------------------------------------------------------------------ 信令 */

const API = '/lan/api'

async function jsonFetch<T>(path: string, init?: RequestInit): Promise<T | null> {
  const response = await fetch(`${API}${path}`, { cache: 'no-store', ...init })
  if (response.status === 204) return null
  if (!response.ok) throw new Error(`${path} ${response.status}`)
  return (await response.json()) as T
}

export async function lanAvailable(): Promise<boolean> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 1600)
    const data = await jsonFetch<{ ok?: boolean; service?: string }>('/health', { signal: controller.signal })
    clearTimeout(timer)
    return data?.ok === true && data.service === 'robot-cell-lan'
  } catch {
    return false
  }
}

export async function createRoom(): Promise<string> {
  const data = await jsonFetch<{ ok?: boolean; code?: string }>('/room', { method: 'POST' })
  if (!data?.ok || !data.code) throw new Error('create-room-failed')
  return data.code
}

export async function putPayload(room: string, role: 'host' | 'guest', sdp: string): Promise<void> {
  await jsonFetch(`/room/${room}/${role}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sdp }),
  })
}

export async function getPayload(room: string, role: 'host' | 'guest'): Promise<string | null> {
  const data = await jsonFetch<{ sdp?: string }>(`/room/${room}/${role}`)
  return data?.sdp ?? null
}

/** 配对成功立即删记录 */
export async function closeRoom(room: string): Promise<void> {
  try {
    await jsonFetch(`/room/${room}`, { method: 'DELETE' })
  } catch {
    // 删不掉也会 5 分钟自然过期
  }
}

/* ------------------------------------------------------------ SDP 编解码 */

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): Uint8Array {
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

async function pipe(bytes: Uint8Array, transform: 'compress' | 'decompress'): Promise<Uint8Array> {
  const has = transform === 'compress' ? typeof CompressionStream !== 'undefined' : typeof DecompressionStream !== 'undefined'
  if (!has) throw new Error('no-compression')
  const stream =
    transform === 'compress'
      ? new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))
      : new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** deflate-raw + base64url，前缀 z.；压不了就用 r. + 原串 */
export async function encodeSdp(sdp: string): Promise<string> {
  const raw = new TextEncoder().encode(sdp)
  try {
    const packed = await pipe(raw, 'compress')
    if (packed.byteLength < raw.byteLength) return `z.${toBase64Url(packed)}`
  } catch {
    // 落到明文
  }
  return `r.${toBase64Url(raw)}`
}

export async function decodeSdp(code: string): Promise<string> {
  const trimmed = code.trim()
  const prefix = trimmed.slice(0, 2)
  const body = trimmed.slice(2)
  const bytes = fromBase64Url(body)
  const raw = prefix === 'z.' ? await pipe(bytes, 'decompress') : bytes
  return new TextDecoder().decode(raw)
}

/* --------------------------------------------------------------- 连接 */

const ICE_TIMEOUT = 6000
const OPEN_TIMEOUT = 25000

export interface SdpResult {
  code: string
  candidates: number
}

function countCandidates(sdp: string): number {
  return (sdp.match(/^a=candidate:/gm) ?? []).length
}

/** 等 ICE 收集完（6 秒超时），返回收集到的 candidate 数量 */
function gatherIce(pc: RTCPeerConnection): Promise<number> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve(countCandidates(pc.localDescription?.sdp ?? ''))
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      pc.removeEventListener('icegatheringstatechange', check)
      resolve(countCandidates(pc.localDescription?.sdp ?? ''))
    }
    const check = () => {
      if (pc.iceGatheringState === 'complete') finish()
    }
    const timer = setTimeout(finish, ICE_TIMEOUT)
    pc.addEventListener('icegatheringstatechange', check)
  })
}

export class LanLink {
  private pc: RTCPeerConnection
  private channel: RTCDataChannel | null = null
  private disposed = false

  onFrame: ((frame: LanFrame) => void) | null = null
  onOpen: (() => void) | null = null
  onClose: (() => void) | null = null
  onFailed: (() => void) | null = null
  lastCandidates = 0

  constructor() {
    this.pc = new RTCPeerConnection({ iceServers: [], iceCandidatePoolSize: 0 })
    this.pc.onconnectionstatechange = () => {
      if (this.disposed) return
      const state = this.pc.connectionState
      if (state === 'failed') this.onFailed?.()
      else if (state === 'closed' || state === 'disconnected') this.onClose?.()
    }
  }

  private bind(channel: RTCDataChannel): void {
    this.channel = channel
    channel.onopen = () => {
      if (!this.disposed) this.onOpen?.()
    }
    channel.onclose = () => {
      if (!this.disposed) this.onClose?.()
    }
    channel.onmessage = (event) => {
      try {
        this.onFrame?.(JSON.parse(String(event.data)) as LanFrame)
      } catch {
        // 忽略坏帧
      }
    }
  }

  async createOffer(): Promise<SdpResult> {
    // 不可靠 + 无序：摇杆帧过时就直接丢掉，不排队
    this.bind(this.pc.createDataChannel('robot-cell', { ordered: false, maxRetransmits: 0 }))
    const offer = await this.pc.createOffer()
    await this.pc.setLocalDescription(offer)
    this.lastCandidates = await gatherIce(this.pc)
    return { code: await encodeSdp(this.pc.localDescription?.sdp ?? ''), candidates: this.lastCandidates }
  }

  async acceptOffer(code: string): Promise<SdpResult> {
    this.pc.ondatachannel = (event) => this.bind(event.channel)
    await this.pc.setRemoteDescription({ type: 'offer', sdp: await decodeSdp(code) })
    const answer = await this.pc.createAnswer()
    await this.pc.setLocalDescription(answer)
    this.lastCandidates = await gatherIce(this.pc)
    return { code: await encodeSdp(this.pc.localDescription?.sdp ?? ''), candidates: this.lastCandidates }
  }

  async acceptAnswer(code: string): Promise<void> {
    await this.pc.setRemoteDescription({ type: 'answer', sdp: await decodeSdp(code) })
  }

  /** 未 open 时直接丢弃，不排队 */
  send(frame: LanFrame): void {
    if (this.channel?.readyState !== 'open') return
    try {
      this.channel.send(JSON.stringify(frame))
    } catch {
      // 通道刚断开
    }
  }

  get isOpen(): boolean {
    return this.channel?.readyState === 'open'
  }

  close(): void {
    this.disposed = true
    try {
      this.channel?.close()
    } catch {
      // ignore
    }
    try {
      this.pc.close()
    } catch {
      // ignore
    }
  }
}

export const OPEN_TIMEOUT_MS = OPEN_TIMEOUT

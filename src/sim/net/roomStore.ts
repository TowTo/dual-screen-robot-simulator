/**
 * 房间存放的两种实现：
 * - backend：平台内置后端（Supabase 的 robot_pairing 表），两台设备只要联网即可配对；
 * - local：本机跑的极轻信令服务（npm run lan），适合完全离线的现场。
 * 两条路都只交换一次 SDP，之后控制数据走 WebRTC 直连。
 */
import { supabase } from '@/shared/track'
import { clearSignal, pairingReady, publishSignal, randomRoom, readSignal } from './pairing'
import { closeRoom, createRoom, getPayload, putPayload } from './lan'

export type PairingChannel = 'backend' | 'local'

let resolved: PairingChannel | null = null
let probing: Promise<PairingChannel> | null = null

/** 后端是否真的能用：连得上、表存在。不可用就回落到本机配对服务。 */
async function probeBackend(): Promise<boolean> {
  if (!pairingReady() || !supabase) return false
  try {
    const { error } = await supabase.from('robot_pairing').select('room').limit(1)
    return !error
  } catch {
    return false
  }
}

export function pairingChannel(): Promise<PairingChannel> {
  if (resolved) return Promise.resolve(resolved)
  if (probing) return probing
  probing = probeBackend().then((ok) => {
    resolved = ok ? 'backend' : 'local'
    probing = null
    return resolved
  })
  return probing
}

export async function openRoom(offer: string): Promise<string> {
  if ((await pairingChannel()) === 'backend') {
    const room = randomRoom()
    await publishSignal(room, 'host', offer)
    return room
  }
  const room = await createRoom()
  await putPayload(room, 'host', offer)
  return room
}

export async function readOffer(room: string): Promise<string | null> {
  return (await pairingChannel()) === 'backend' ? readSignal(room, 'host') : getPayload(room, 'host')
}

export async function writeAnswer(room: string, answer: string): Promise<void> {
  if ((await pairingChannel()) === 'backend') {
    await publishSignal(room, 'guest', answer)
    return
  }
  await putPayload(room, 'guest', answer)
}

export async function readAnswer(room: string): Promise<string | null> {
  return (await pairingChannel()) === 'backend' ? readSignal(room, 'guest') : getPayload(room, 'guest')
}

export async function dropRoom(room: string): Promise<void> {
  return (await pairingChannel()) === 'backend' ? clearSignal(room) : closeRoom(room)
}

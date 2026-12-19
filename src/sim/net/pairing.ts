/**
 * 房间号信令（Supabase）：只交换一次 SDP，配对成功立即删记录，5 分钟过期。
 * 后端未启用时 supabase 为 null，调用方自动回落到本地配对服务。
 */
import { supabase } from '@/shared/track'

export const ROOM_TTL_MS = 5 * 60 * 1000

export function pairingReady(): boolean {
  return supabase !== null
}

export function randomRoom(): string {
  return String(Math.floor(1000 + Math.random() * 9000))
}

export async function publishSignal(room: string, role: 'host' | 'guest', payload: string): Promise<void> {
  if (!supabase) throw new Error('backend-unavailable')
  const { error } = await supabase
    .from('robot_pairing')
    .upsert({ room, role, payload, updated_at: new Date().toISOString() }, { onConflict: 'room,role' })
  if (error) throw new Error('publish-failed')
}

export async function readSignal(room: string, role: 'host' | 'guest'): Promise<string | null> {
  if (!supabase) throw new Error('backend-unavailable')
  const { data, error } = await supabase
    .from('robot_pairing')
    .select('payload, updated_at')
    .eq('room', room)
    .eq('role', role)
    .maybeSingle()
  if (error) throw new Error('read-failed')
  if (!data) return null
  if (Date.now() - new Date(String(data.updated_at)).getTime() > ROOM_TTL_MS) return null
  return String(data.payload)
}

export async function clearSignal(room: string): Promise<void> {
  if (!supabase) return
  try {
    await supabase.from('robot_pairing').delete().eq('room', room)
  } catch {
    // 删不掉也会 5 分钟过期
  }
}

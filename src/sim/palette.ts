import * as THREE from 'three'

/**
 * 三维场景颜色全部来自 tokens.css 的 --scene-* 变量，代码里不写色值字面量。
 * 变量格式为空格分隔的 RGB 通道（与设计 token 一致）。
 */
const FALLBACKS: Record<string, string> = {
  '--scene-sky-top': '26 28 34',
  '--scene-sky-bottom': '42 45 52',
  '--scene-floor': '40 42 48',
  '--scene-grid': '68 72 80',
  '--scene-metal-light': '236 236 240',
  '--scene-metal-mid': '164 168 176',
  '--scene-metal-deep': '102 106 114',
  '--scene-metal-graphite': '46 50 57',
  '--scene-accent': '200 200 208',
  '--scene-accent-bright': '232 232 238',
  '--scene-workbench': '92 96 104',
  '--scene-conveyor': '54 58 66',
  '--scene-conveyor-belt': '30 32 37',
  '--scene-crate': '66 70 78',
  '--scene-workpiece': '232 33 39',
  '--scene-workpiece-deep': '150 20 26',
  '--scene-beacon-red': '255 69 58',
  '--scene-beacon-amber': '255 214 10',
  '--scene-beacon-green': '48 209 88',
  '--scene-selection': '100 168 255',
  '--scene-robot-body': '122 24 26',
  '--scene-robot-body-light': '160 38 40',
  '--scene-robot-body-deep': '82 16 18',
  '--scene-robot-joint': '26 26 30',
  '--scene-robot-joint-light': '52 52 58',
  '--scene-path-joint': '201 201 207',
  '--scene-path-joint-held': '232 33 39',
  '--scene-path-linear': '11 111 224',
  '--scene-path-linear-held': '100 168 255',
}

const parsed = new Map<string, THREE.Color>()

function parseChannels(raw: string): [number, number, number] | null {
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map((value) => Number.parseFloat(value))
    .filter((value) => Number.isFinite(value))
  if (parts.length < 3) return null
  return [parts[0] / 255, parts[1] / 255, parts[2] / 255]
}

function readChannels(name: string): [number, number, number] {
  const fallback = FALLBACKS[name] ?? '128 128 128'
  if (typeof document === 'undefined') return parseChannels(fallback) ?? [0.5, 0.5, 0.5]
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name)
  return parseChannels(raw) ?? parseChannels(fallback) ?? [0.5, 0.5, 0.5]
}

/** 取一个可安全修改的颜色副本（不要直接改缓存实例） */
export function sceneColor(name: string): THREE.Color {
  const cached = parsed.get(name)
  if (cached) return cached.clone()
  const [r, g, b] = readChannels(name)
  const color = new THREE.Color(r, g, b)
  parsed.set(name, color)
  return color.clone()
}

export function sceneCss(name: string): string {
  const [r, g, b] = readChannels(name)
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`
}

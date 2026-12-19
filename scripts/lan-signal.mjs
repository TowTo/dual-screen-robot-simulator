#!/usr/bin/env node
/**
 * 局域网信令（只做配对，不转发控制数据）
 *
 * 作用：让两台设备用一个 4 位房间号「碰上头」。
 *   - 主机建房 → PUT 自己的 WebRTC offer；
 *   - 遥控器输入房间号 → GET offer → PUT answer；
 *   - 主机取到 answer 后，两台设备之间建立点对点通道。
 * 配对完成后，摇杆 / 状态等所有数据都走 WebRTC DataChannel，不经过本服务。
 *
 * 同时静态托管 dist/client/web，两台设备打开同一个地址即可（避免跨域）。
 *
 * 用法：npm run lan   （默认端口 5180，可用 LAN_PORT 覆盖）
 */
import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { networkInterfaces } from 'node:os'

const ROOT = resolve('dist/client/web')
const PORT = Number(process.env.LAN_PORT || 5180)
const ROOM_TTL = 1000 * 60 * 5

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

/** code -> { offer, answer, updated } */
const rooms = new Map()

function newCode() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const code = String(Math.floor(1000 + Math.random() * 9000))
    if (!rooms.has(code)) return code
  }
  return String(Date.now()).slice(-4)
}

function json(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  })
  res.end(text)
}

async function readJson(req, limit = 32 * 1024) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('payload too large')
    chunks.push(chunk)
  }
  if (!chunks.length) return null
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function serveStatic(req, res, pathname) {
  if (pathname === '/sdk/capsule.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end('/* capsule sdk is only injected inside the App shell */\n')
    return
  }
  const clean = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '')
  const filePath = join(ROOT, clean)
  if (!filePath.startsWith(ROOT + sep) && filePath !== ROOT) {
    res.writeHead(403)
    res.end('forbidden')
    return
  }
  const target = clean === '/' || clean === '' ? join(ROOT, 'index.html') : filePath
  try {
    const info = await stat(target)
    if (!info.isFile()) throw new Error('not a file')
    res.writeHead(200, {
      'Content-Type': MIME[extname(target).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': target.endsWith('index.html') ? 'no-store' : 'public, max-age=300',
    })
    createReadStream(target).pipe(res)
  } catch {
    if (extname(clean)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('not found')
      return
    }
    try {
      const html = join(ROOT, 'index.html')
      const info = await stat(html)
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Content-Length': info.size, 'Cache-Control': 'no-store' })
      createReadStream(html).pipe(res)
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('还没有构建产物：先执行 npm run build')
    }
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  const path = url.pathname

  if (!path.startsWith('/lan/api/')) {
    await serveStatic(req, res, path)
    return
  }

  if (req.method === 'OPTIONS') {
    json(res, 204, {})
    return
  }

  if (path === '/lan/api/health') {
    json(res, 200, { ok: true, service: 'robot-cell-lan', version: 2 })
    return
  }

  if (path === '/lan/api/room' && req.method === 'POST') {
    const code = newCode()
    rooms.set(code, { host: null, guest: null, updated: Date.now() })
    json(res, 200, { ok: true, code })
    return
  }

  const match = path.match(/^\/lan\/api\/room\/(\d{4})\/(host|guest)$/)
  if (match) {
    const [, code, field] = match
    const room = rooms.get(code)
    if (!room) {
      json(res, 404, { ok: false, error: 'room-not-found' })
      return
    }
    room.updated = Date.now()

    if (req.method === 'PUT' || req.method === 'POST') {
      try {
        const body = await readJson(req)
        const value = typeof body?.sdp === 'string' ? body.sdp : ''
        if (!value) {
          json(res, 400, { ok: false, error: 'missing-sdp' })
          return
        }
        room[field] = value
        json(res, 200, { ok: true })
      } catch (error) {
        json(res, 400, { ok: false, error: String(error) })
      }
      return
    }

    if (req.method === 'DELETE') {
      rooms.delete(code)
      json(res, 200, { ok: true })
      return
    }

    if (req.method === 'GET') {
      const value = room[field]
      if (!value) {
        json(res, 204, { ok: true, pending: true })
        return
      }
      json(res, 200, { ok: true, sdp: value })
      return
    }
  }

  json(res, 404, { ok: false, error: 'unknown-endpoint' })
})

setInterval(() => {
  const now = Date.now()
  for (const [code, room] of rooms) {
    if (now - room.updated > ROOM_TTL) rooms.delete(code)
  }
}, 30000).unref?.()

function addresses() {
  const list = []
  for (const infos of Object.values(networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family === 'IPv4' && !info.internal) list.push(info.address)
    }
  }
  return list
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('')
  console.log('  双屏机械手仿真器 · 局域网直连（4 位码配对）')
  console.log(`  本机：   http://localhost:${PORT}/`)
  for (const ip of addresses()) console.log(`  同网设备：http://${ip}:${PORT}/`)
  console.log('')
  console.log('  这台服务只做配对（交换一次连接信息），之后两台设备点对点直连，控制数据不经过它。')
  console.log('')
})

#!/usr/bin/env node
/**
 * AgentDock · 桌面节点
 *
 * 职责：
 *   1. 静态托管前端构建产物（dist/），手机浏览器可直接打开；
 *   2. 提供同一 Wi-Fi 下的 WebSocket 通道，把手机的指令转成真实 CodeBuddy CLI 调用；
 *   3. 首次连接用 6 位配对码换取长期 token（只在磁盘保存 SHA-256）。
 *
 * 启动：npm run node
 * 环境变量：PORT（默认 8787）、CB_POCKET_HOME、CB_CLI
 */
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomInt } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import qrcode from 'qrcode-terminal'
import { browserPairUrl, buildPairLink } from '../shared/pairLink.mjs'
import { findProject, scanProjects } from './lib/projects.mjs'
import { readProjectDiff } from './lib/diff.mjs'
import {
  createToken,
  hashToken,
  loadNodeStore,
  loadThreads,
  saveNodeStore,
  saveThreads,
} from './lib/store.mjs'
import { getDriver, listAgents, normalizeAgentId } from './lib/agent.mjs'
import { normalizePermissionMode, PERMISSION_MODES } from './lib/permission.mjs'
import { reconcileInterruptedThreads, runningTurns } from './lib/threadState.mjs'
import { sliceFromEnd } from './lib/threadPage.mjs'
import { normalizeChatMode, promptForChatMode } from './lib/chatMode.mjs'
import { sameTailnetUser } from './lib/tailscale.mjs'
import { APP_VERSION } from './lib/version.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(root, 'dist')
const PORT = Number(process.env.PORT || 8787)
const VERSION = APP_VERSION
const APK_NAME = `AgentDock-v${VERSION}.apk`
const APK_FILE = path.join(root, 'release', APK_NAME)
const NODE_NAME = 'AgentDock Node'
let apkCache = null

const store = loadNodeStore()
const threadStore = loadThreads()
const threads = threadStore.threads
const notices = []
const runs = new Map()
const pendingAsks = new Map()
const resolvingAsks = new Set()
const ASK_TIMEOUT_MS = Number(process.env.CB_ASK_TIMEOUT_MS || 10 * 60_000)
let projectsCache = []
let pairCode = ''
let pairCodeDigits = ''
let seq = 0
let currentAgentId = normalizeAgentId(store.agent) || 'codebuddy'
let modelsCache = { agentId: null, models: [] }
let pairCodeFixed = false

/* --------------------------------- 工具函数 -------------------------------- */

function nowIso() {
  return new Date().toISOString()
}

function nextId(prefix) {
  seq += 1
  return `${prefix}-${Date.now().toString(36)}-${seq}`
}

function driver() {
  return getDriver(currentAgentId)
}

function driverLabel() {
  return driver().label || 'CodeBuddy'
}

function cachedModels() {
  return modelsCache.agentId === currentAgentId ? modelsCache.models : []
}

async function refreshModels() {
  const agentId = currentAgentId
  const current = getDriver(agentId)
  try {
    const models = await current.listModels()
    if (agentId === currentAgentId) {
      const clean = [...new Set((Array.isArray(models) ? models : []).filter((item) => typeof item === 'string' && item.trim()))]
      modelsCache = { agentId, models: clean }
    }
  } catch (error) {
    console.warn(`[node] 读取 ${current.label} 模型列表失败：${error.message}`)
    if (agentId === currentAgentId) modelsCache = { agentId, models: [] }
  }
  return cachedModels()
}

async function reloadProjects() {
  const agentId = currentAgentId
  try {
    const list = await scanProjects(agentId)
    if (agentId === currentAgentId) projectsCache = Array.isArray(list) ? list : []
  } catch (error) {
    console.warn(`[node] 扫描 ${getDriver(agentId).label} 工作空间失败：${error.message}`)
    if (agentId === currentAgentId) projectsCache = []
  }
  return projectsCache
}

function broadcast(message) {
  const payload = JSON.stringify(message)
  for (const client of wss.clients) {
    if (client.readyState === 1 && client.cbAuthed) client.send(payload)
  }
}

function send(ws, message) {
  if (ws.readyState === 1) ws.send(JSON.stringify(message))
}

function fail(ws, message, requestId, projectId) {
  const payload = { type: 'error', message }
  if (requestId) payload.requestId = requestId
  if (projectId) payload.projectId = projectId
  send(ws, payload)
}

function publicProjects() {
  return projectsCache.map((project) => ({
    ...project,
    note: store.notes[project.id] || '',
    favorite: Boolean(store.favorites?.[project.id]),
  }))
}

function nodeInfo() {
  const current = driver()
  const models = cachedModels()
  return {
    name: NODE_NAME,
    version: VERSION,
    host: os.hostname(),
    platform: `${process.platform} ${os.release()}`,
    model: models.includes(store.model) ? store.model : models[0] || current.defaultModelLabel || 'CLI 默认',
    models,
    cliReady: Boolean(current.resolveEntry()),
    agent: currentAgentId,
    agentLabel: current.label || 'CodeBuddy',
    agents: listAgents(),
  }
}

function sessionModelKey(projectId, sessionId) {
  return `${projectId}:${sessionId || 'new'}`
}

function persistThreads() {
  clearTimeout(persistThreads.timer)
  persistThreads.timer = setTimeout(() => {
    try {
      saveThreads(threads)
    } catch (error) {
      console.warn(`[node] 保存会话线程失败：${error.message}`)
    }
  }, 400)
}

function saveStoreSafe(ws, requestId, projectId) {
  try {
    saveNodeStore(store)
    return true
  } catch (error) {
    console.warn(`[node] 保存节点状态失败：${error.message}`)
    fail(ws, `节点保存状态失败：${error.message}`, requestId, projectId)
    return false
  }
}

/** 权限询问发给手机的字段：不包含内部解析函数，长文本截断。 */
function sanitizeInput(rawInput) {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) return {}
  const output = {}
  let budget = 12_000
  for (const [key, value] of Object.entries(rawInput)) {
    if (typeof value === 'string') {
      const text = value.slice(0, Math.min(4000, Math.max(0, budget)))
      budget -= text.length
      output[key] = text
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      output[key] = value
    } else if (value && typeof value === 'object') {
      try {
        const text = JSON.stringify(value).slice(0, 2000)
        output[key] = text
      } catch {
        output[key] = ''
      }
    }
  }
  return output
}

function publicAsk(ask) {
  return {
    id: ask.id,
    projectId: ask.projectId,
    turnRequestId: ask.turnRequestId,
    messageId: ask.messageId,
    toolCallId: ask.toolCallId,
    toolName: ask.toolName,
    title: ask.title,
    kind: ask.kind,
    rawInput: ask.rawInput,
    createdAt: ask.createdAt,
  }
}

function resolveAsk(id, decision, reason = '') {
  const ask = pendingAsks.get(id)
  if (!ask) return false
  clearTimeout(ask.timer)
  pendingAsks.delete(id)
  broadcast({
    type: 'approval:resolved',
    id,
    projectId: ask.projectId,
    turnRequestId: ask.turnRequestId,
    decision: decision === 'allow' ? 'allow' : 'reject',
    reason,
  })
  ask.resolve(decision === 'allow' ? 'allow' : 'reject')
  return true
}

function resolveAsksFor(filter, decision, reason) {
  for (const ask of [...pendingAsks.values()]) {
    if (filter(ask)) resolveAsk(ask.id, decision, reason)
  }
}

function threadFor(projectId) {
  const existing = threads[projectId]
  if (existing && (!existing.agent || existing.agent === currentAgentId)) {
    if (!existing.agent) existing.agent = currentAgentId
    return existing
  }
  threads[projectId] = { projectId, agent: currentAgentId, sessionId: null, updatedAt: nowIso(), messages: [] }
  return threads[projectId]
}

/**
 * 不同 Agent 各自保留实时线程：切到另一个驱动时把旧线程暂存到 `${projectId}::${agent}`，
 * 切回来时恢复；避免把 CodeBuddy 的 sessionId 交给 Codex 续聊。
 */
function ensureThreadForAgent(projectId) {
  const current = threads[projectId]
  if (current && !current.agent) {
    current.agent = currentAgentId
    return current
  }
  if (current && current.agent === currentAgentId) return current
  if (current) {
    threads[`${projectId}::${current.agent}`] = current
  }
  const previousKey = `${projectId}::${currentAgentId}`
  const previous = threads[previousKey]
  if (previous) {
    delete threads[previousKey]
    threads[projectId] = previous
    return previous
  }
  delete threads[projectId]
  return null
}

function threadSummary() {
  const summary = {}
  for (const [projectId, thread] of Object.entries(threads)) {
    if (projectId.includes('::')) continue
    if (thread.agent && thread.agent !== currentAgentId) continue
    const last = thread.messages[thread.messages.length - 1]
    const text = last
      ? last.role === 'user'
        ? last.text || ''
        : (last.blocks || []).filter((block) => block.kind === 'text').map((block) => block.text).join(' ').slice(0, 120)
      : ''
    summary[projectId] = {
      updatedAt: thread.updatedAt,
      messageCount: thread.messages.length,
      preview: text,
      sessionId: thread.sessionId,
      model: thread.model || (thread.sessionId && store.sessionModels[sessionModelKey(projectId, thread.sessionId)]) || store.model,
    }
  }
  return summary
}

function pushNotice(notice) {
  notices.unshift({ ...notice, id: nextId('n'), at: nowIso(), read: false })
  if (notices.length > 60) notices.length = 60
  broadcast({ type: 'notice', notice: notices[0] })
}

function textOfBlock(block) {
  return (block.text || '').trim()
}

/* --------------------------------- 静态托管 -------------------------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
}

/** 当前版本 APK（release/AgentDock-v<version>.apk）的元数据；不存在时返回 null。 */
function appApkInfo() {
  if (!existsSync(APK_FILE)) return null
  const stat = statSync(APK_FILE)
  if (apkCache && apkCache.size === stat.size && apkCache.mtimeMs === stat.mtimeMs) return apkCache
  const sha256 = createHash('sha256').update(readFileSync(APK_FILE)).digest('hex')
  apkCache = { name: APK_NAME, size: stat.size, mtimeMs: stat.mtimeMs, sha256 }
  return apkCache
}

function serveStatic(req, res, urlPath) {  if (!existsSync(distDir)) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(
      '<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;background:#0b0d0b;color:#eef0e4;padding:40px">' +
        '<h1>还没有前端构建产物</h1><p>先运行 <code>npm run build</code>，再重新启动节点。</p></body>',
    )
    return
  }
  let clean
  try {
    clean = decodeURIComponent(urlPath.split('?')[0])
  } catch {
    res.writeHead(400).end('bad request')
    return
  }
  const relative = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '')
  let file = path.resolve(distDir, relative)
  if (file !== distDir && !file.startsWith(distDir + path.sep)) {
    res.writeHead(403).end('forbidden')
    return
  }
  if (!existsSync(file) || statSync(file).isDirectory()) {
    file = path.join(distDir, 'index.html')
  }
  if (!existsSync(file)) {
    res.writeHead(404).end('not found')
    return
  }
  const ext = path.extname(file).toLowerCase()
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
  })
  const stream = createReadStream(file)
  stream.on('error', () => res.destroy())
  stream.pipe(res)
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > 32 * 1024) req.destroy()
    })
    req.on('end', () => resolve(body))
    req.on('error', () => resolve(''))
  })
}

function cors(res) {
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-headers', 'content-type, authorization')
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
}

const APP_ORIGIN = 'http://appassets.androidplatform.net'

function isDevOrigin(origin) {
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:') return false
    if (url.port !== '5173' && url.port !== '4173') return false
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || localAddresses().includes(url.hostname)
  } catch {
    return false
  }
}

function isNodeHost(hostHeader) {
  let name = String(hostHeader || '').trim().toLowerCase()
  if (!name) return false
  try {
    name = new URL(`http://${name}`).hostname.toLowerCase().replace(/^\[|\]$/g, '')
  } catch {
    return false
  }
  if (name === 'localhost' || name === '127.0.0.1' || name === '::1') return true
  if (localAddresses().includes(name)) return true
  if (name === os.hostname().toLowerCase()) return true
  return name.endsWith('.ts.net') || name.endsWith('.local')
}

/**
 * /api/pair 不使用通配 CORS：只允许 App 自身、开发服务器和「Host 确实是本节点」的同源页面。
 * 防止同账户机器上的任意网页借 Tailscale 信任静默领取 token（CSRF / DNS rebinding）。
 */
function pairCors(req, res) {
  const origin = String(req.headers.origin || '')
  res.removeHeader('access-control-allow-origin')
  res.removeHeader('access-control-allow-headers')
  res.removeHeader('access-control-allow-methods')
  if (!origin) return { allowed: true, origin: '' }
  const host = String(req.headers.host || '')
  const sameOrigin = origin === `http://${host}` || origin === `https://${host}`
  if (origin !== APP_ORIGIN && !isDevOrigin(origin) && !(sameOrigin && isNodeHost(host))) {
    return { allowed: false, origin }
  }
  res.setHeader('access-control-allow-origin', origin)
  res.setHeader('vary', 'Origin')
  res.setHeader('access-control-allow-headers', 'content-type, authorization')
  res.setHeader('access-control-allow-methods', 'POST, OPTIONS')
  return { allowed: true, origin }
}

function requestToken(req) {
  return String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
}

function authorized(req) {
  const token = requestToken(req)
  return Boolean(token) && store.tokens.some((item) => item.hash === hashToken(token))
}

const pairAttempts = new Map()

function rateLimited(ip) {
  const now = Date.now()
  for (const [key, record] of pairAttempts) {
    if (now > record.reset + 60_000) pairAttempts.delete(key)
  }
  const record = pairAttempts.get(ip) ?? { count: 0, reset: now + 60_000 }
  if (now > record.reset) {
    record.count = 0
    record.reset = now + 60_000
  }
  record.count += 1
  pairAttempts.set(ip, record)
  return record.count > 12
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  cors(res)
  const pairRoute = url.pathname === '/api/pair'
  const pairOrigin = pairRoute ? pairCors(req, res) : { allowed: true, origin: '' }

  if (req.method === 'OPTIONS') {
    if (pairRoute && !pairOrigin.allowed) {
      res.writeHead(403).end()
      return
    }
    res.writeHead(204).end()
    return
  }

  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: true, name: NODE_NAME, version: VERSION, paired: store.tokens.length > 0 }))
    return
  }

  if (url.pathname === '/api/app-version') {
    if (!authorized(req)) {
      res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'unauthorized' }))
      return
    }
    const apk = appApkInfo()
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(
      JSON.stringify({
        ok: true,
        version: VERSION,
        apk: apk ? { url: '/api/app.apk', name: apk.name, size: apk.size, sha256: apk.sha256 } : null,
      }),
    )
    return
  }

  if (url.pathname === '/api/app.apk' && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!authorized(req)) {
      res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'unauthorized' }))
      return
    }
    const apk = appApkInfo()
    if (!apk) {
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: `release/${APK_NAME} 不存在` }))
      return
    }
    res.writeHead(200, {
      'content-type': 'application/vnd.android.package-archive',
      'content-length': String(apk.size),
      'content-disposition': `attachment; filename="${apk.name}"`,
      'cache-control': 'no-store',
    })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    const stream = createReadStream(APK_FILE)
    stream.on('error', () => res.destroy())
    stream.pipe(res)
    return
  }

  if (url.pathname === '/api/pair' && req.method === 'POST') {
    if (!pairOrigin.allowed) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'origin not allowed' }))
      return
    }
    const ip = req.socket.remoteAddress || 'unknown'
    if (rateLimited(ip)) {
      res.writeHead(429, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: '尝试次数太多，请稍后再试。' }))
      return
    }
    let payload = {}
    try {
      payload = JSON.parse(await readBody(req))
    } catch {
      payload = {}
    }
    const digits = String(payload.code || '').replace(/\D/g, '')
    let via = 'code'
    if (digits !== pairCodeDigits) {
      // 同一 Tailscale 账户的设备可以免配对码；其它情况仍然拒绝。
      const trusted = await sameTailnetUser(ip)
      if (!trusted) {
        res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: '配对码不正确，看一下电脑端终端里的 6 位数字。' }))
        return
      }
      via = 'tailscale'
      console.log(`[node] Tailscale 同账户设备 ${trusted.host || trusted.ip} 免配对码连接`)
    }
    const token = createToken()
    const tokenRecord = { hash: hashToken(token), createdAt: nowIso(), label: String(payload.label || '手机').slice(0, 40), via }
    store.tokens.push(tokenRecord)
    try {
      saveNodeStore(store)
    } catch (error) {
      store.tokens = store.tokens.filter((item) => item !== tokenRecord)
      console.warn(`[node] 保存配对 token 失败：${error.message}`)
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: `节点保存配对状态失败：${error.message}` }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: true, token, via, node: nodeInfo(), projects: projectsCache.length }))
    return
  }

  if (url.pathname === '/api/node') {
    if (!authorized(req)) {
      res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'unauthorized' }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: true, node: nodeInfo(), projects: publicProjects() }))
    return
  }

  if (url.pathname.startsWith('/api/')) {
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: false, error: 'not found' }))
    return
  }

  serveStatic(req, res, url.pathname)
})

/* -------------------------------- WebSocket -------------------------------- */

const wss = new WebSocketServer({ noServer: true })

// 协议层心跳：WS 客户端会自动回 pong；连续两个周期没有 pong 的 socket 直接终止，
// 避免半死连接让节点一直以为手机还在线。
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.cbAlive === false) {
      ws.terminate()
      continue
    }
    ws.cbAlive = false
    try {
      ws.ping()
    } catch {
      /* ignore */
    }
  }
}, 30_000)
heartbeat.unref?.()
wss.on('close', () => clearInterval(heartbeat))

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  if (url.pathname !== '/ws') {
    socket.destroy()
    return
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.cbAuthed = false
    wss.emit('connection', ws, req)
  })
})

function authFromUrl(req) {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    const token = url.searchParams.get('token') || ''
    return store.tokens.some((item) => item.hash === hashToken(token)) ? token : null
  } catch {
    return null
  }
}

function markAuthed(ws) {
  ws.cbAuthed = true
  clearTimeout(ws.cbAuthTimer)
  send(ws, {
    type: 'ready',
    node: nodeInfo(),
    projects: publicProjects(),
    threads: threadSummary(),
    notices,
    pendingAsks: [...pendingAsks.values()].map(publicAsk),
    running: runningTurns(runs, currentAgentId),
    serverTime: nowIso(),
  })
}

wss.on('connection', (ws, req) => {
  ws.cbAlive = true
  ws.on('pong', () => {
    ws.cbAlive = true
  })
  const urlToken = authFromUrl(req)
  if (urlToken) markAuthed(ws)
  else {
    ws.cbAuthTimer = setTimeout(() => {
      if (!ws.cbAuthed) {
        send(ws, { type: 'unauthorized', message: '配对已失效，请重新输入配对码。' })
        ws.close(4001, 'unauthorized')
      }
    }, 6000)
  }

  ws.on('close', () => clearTimeout(ws.cbAuthTimer))

  ws.on('message', async (raw) => {
    let message
    try {
      message = JSON.parse(String(raw))
    } catch {
      return
    }

    if (message.type === 'hello' || message.type === 'auth') {
      const token = String(message.token || '')
      if (store.tokens.some((item) => item.hash === hashToken(token))) {
        markAuthed(ws)
      } else {
        send(ws, { type: 'unauthorized', message: '配对已失效，请重新输入配对码。' })
        ws.close(4001, 'unauthorized')
      }
      return
    }

    if (!ws.cbAuthed) {
      send(ws, { type: 'unauthorized', message: '请先完成配对。' })
      return
    }

    switch (message.type) {
      case 'ping':
        send(ws, { type: 'pong', at: Date.now(), id: typeof message.id === 'string' ? message.id : undefined })
        break

      case 'projects:refresh': {
        await reloadProjects()
        await refreshModels()
        broadcast({ type: 'projects', projects: publicProjects() })
        broadcast({ type: 'node', node: nodeInfo() })
        break
      }

      case 'diff:get': {
        const projectId = String(message.projectId || '')
        const requestId = typeof message.requestId === 'string' ? message.requestId : undefined
        const project = findProject(projectsCache, projectId)
        if (!project) {
          send(ws, { type: 'diff', projectId, requestId, files: [], truncated: false, error: '找不到这个项目，刷新一下项目列表。' })
          break
        }
        if (project.exists === false) {
          send(ws, { type: 'diff', projectId, requestId, files: [], truncated: false, error: '项目目录不存在，无法查看改动。' })
          break
        }
        const result = await readProjectDiff(project.path)
        send(ws, {
          type: 'diff',
          projectId,
          requestId,
          files: result.files,
          truncated: result.truncated,
          ...(result.error ? { error: result.error } : {}),
        })
        break
      }

      case 'agent:set': {
        const requestId = typeof message.requestId === 'string' ? message.requestId : undefined
        const next = normalizeAgentId(message.agent)
        if (!next) {
          fail(ws, '不支持的 Agent 驱动。', requestId)
          break
        }
        if (next === currentAgentId) {
          broadcast({ type: 'node', node: nodeInfo() })
          break
        }
        if (runs.size > 0) {
          fail(ws, '有轮次正在运行，结束或停止后再切换 Agent。', requestId)
          break
        }
        const nextDriver = getDriver(next)
        if (!nextDriver.resolveEntry()) {
          fail(ws, `未检测到 ${nextDriver.label} CLI，请先安装并登录后再切换。`, requestId)
          break
        }
        const previousAgent = store.agent
        store.agent = next
        if (!saveStoreSafe(ws, requestId)) {
          store.agent = previousAgent
          break
        }
        currentAgentId = next
        // 切换驱动后按新驱动重建工作空间/项目列表，再刷新模型并广播（先 projects 后 node，让前端先切换列表）。
        await reloadProjects()
        await refreshModels()
        broadcast({ type: 'projects', projects: publicProjects() })
        broadcast({ type: 'node', node: nodeInfo() })
        break
      }

      case 'favorite:set': {
        const projectId = String(message.projectId || '')
        const favorite = Boolean(message.favorite)
        const requestId = typeof message.requestId === 'string' ? message.requestId : undefined
        const project = findProject(projectsCache, projectId)
        if (!project) {
          fail(ws, '找不到这个空间，刷新列表后重试。', requestId, projectId)
          break
        }
        const had = Object.prototype.hasOwnProperty.call(store.favorites, projectId)
        const previous = store.favorites[projectId]
        if (favorite) store.favorites[projectId] = true
        else delete store.favorites[projectId]
        if (!saveStoreSafe(ws, requestId, projectId)) {
          if (had) store.favorites[projectId] = previous
          else delete store.favorites[projectId]
          break
        }
        broadcast({ type: 'favorite', projectId, favorite })
        break
      }

      case 'note:set': {
        const projectId = String(message.projectId || '')
        const project = findProject(projectsCache, projectId)
        const requestId = typeof message.requestId === 'string' ? message.requestId : undefined
        if (!project) {
          fail(ws, '找不到这个空间，刷新列表后重试。', requestId, projectId)
          break
        }
        const note = String(message.note ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80)
        const previous = store.notes[projectId]
        if (note) store.notes[projectId] = note
        else delete store.notes[projectId]
        if (!saveStoreSafe(ws, requestId, projectId)) {
          if (previous === undefined) delete store.notes[projectId]
          else store.notes[projectId] = previous
          break
        }
        broadcast({ type: 'note', projectId, note })
        break
      }

      case 'skills:list': {
        const projectId = String(message.projectId || '')
        const project = projectId ? findProject(projectsCache, projectId) : null
        if (projectId && !project) {
          fail(ws, '找不到这个项目，刷新一下项目列表。')
          break
        }
        send(ws, { type: 'skills', projectId, skills: driver().listSkills({ cwd: project?.path || root }) })
        break
      }

      case 'sessions:list': {
        const projectId = String(message.projectId || '')
        const project = findProject(projectsCache, projectId)
        if (!project) {
          fail(ws, '找不到这个项目，刷新一下项目列表。')
          break
        }
        send(ws, { type: 'sessions', projectId, sessions: driver().listSessions(project) })
        break
      }

      case 'thread:get': {
        const projectId = String(message.projectId || '')
        const project = findProject(projectsCache, projectId)
        if (!project) {
          fail(ws, '找不到这个项目，刷新一下项目列表。')
          break
        }
        const sessionId = typeof message.sessionId === 'string' ? message.sessionId : ''
        // fallback：重连补拉时允许在历史会话已读不到（被清理或 CLI 偶发超时）时回退到实时线程，
        // 而不是弹错误并丢掉当前执行状态。用户主动点历史列表时不带这个标记，仍按原语义报错。
        const fallback = message.fallback === true
        // 历史会话分页：limit 缺省时保持旧行为（一次返回全部）；offset 表示已从末尾加载过多少条。
        const limit = Number.isInteger(message.limit) && message.limit > 0 ? Math.min(message.limit, 240) : 0
        const offset = Number.isInteger(message.offset) && message.offset > 0 ? message.offset : 0
        if (sessionId) {
          const history = driver().readSession(project, sessionId)
          if (history) {
            const models = cachedModels()
            const savedModel = store.sessionModels[sessionModelKey(projectId, sessionId)]
            const model = models.length
              ? models.includes(savedModel) ? savedModel : nodeInfo().model
              : null
            const allMessages = history.messages.map((message) => ({
              id: message.id,
              role: message.role,
              time: message.time,
              text: message.role === 'user' ? message.text : undefined,
              blocks: message.role === 'assistant' ? [{ id: `${message.id}-text`, kind: 'text', text: message.text }] : undefined,
            }))
            const { items: pageMessages, page } = sliceFromEnd(allMessages, { limit, offset })
            send(ws, {
              type: 'thread',
              projectId,
              thread: {
                projectId,
                agent: currentAgentId,
                sessionId,
                model,
                history: true,
                updatedAt: history.updatedAt,
                messages: pageMessages,
                ...(limit ? { page } : {}),
              },
              history: {
                title: history.title,
                preview: history.preview,
                messageCount: history.messageCount,
                truncated: history.truncated,
              },
            })
            break
          }
          if (!fallback) {
            fail(ws, '找不到这个历史会话，可能已被清理或属于其他项目。')
            break
          }
        }
        const thread = ensureThreadForAgent(projectId)
        send(ws, {
          type: 'thread',
          projectId,
          ...(sessionId ? { missingSessionId: sessionId } : {}),
          thread:
            thread ??
            {
              projectId,
              agent: currentAgentId,
              sessionId: null,
              model: nodeInfo().model,
              updatedAt: nowIso(),
              messages: [],
            },
        })
        break
      }

      case 'thread:model': {
        const projectId = String(message.projectId || '')
        const project = findProject(projectsCache, projectId)
        const model = String(message.model || '')
        const sessionId = typeof message.sessionId === 'string' ? message.sessionId : ''
        if (!project) {
          fail(ws, '找不到这个项目，刷新一下项目列表。')
          break
        }
        if (!cachedModels().includes(model)) {
          fail(ws, `这个模型不在桌面 ${driverLabel()} 当前可用列表中。`)
          break
        }
        if (sessionId && !driver().readSession(project, sessionId)) {
          fail(ws, '找不到这个会话，不能为它保存模型。')
          break
        }
        const modelKey = sessionModelKey(projectId, sessionId)
        const previous = store.sessionModels[modelKey]
        store.sessionModels[modelKey] = model
        if (!saveStoreSafe(ws)) {
          if (previous === undefined) delete store.sessionModels[modelKey]
          else store.sessionModels[modelKey] = previous
          break
        }
        const current = threads[projectId]
        if (current && (!sessionId ? !current.sessionId : current.sessionId === sessionId)) {
          current.model = model
          persistThreads()
        }
        broadcast({ type: 'thread:model', projectId, sessionId, model })
        break
      }

      case 'thread:reset': {
        const projectId = String(message.projectId || '')
        resolveAsksFor((ask) => ask.projectId === projectId, 'reject', 'reset')
        runs.get(projectId)?.stop()
        runs.delete(projectId)
        threads[projectId] = { projectId, agent: currentAgentId, sessionId: null, updatedAt: nowIso(), messages: [] }
        persistThreads()
        broadcast({ type: 'thread', projectId, thread: threads[projectId] })
        break
      }

      case 'model:set': {
        const model = String(message.model || '')
        if (!cachedModels().includes(model)) {
          fail(ws, '不支持这个模型。')
          break
        }
        const previous = store.model
        store.model = model
        if (!saveStoreSafe(ws)) {
          store.model = previous
          break
        }
        broadcast({ type: 'node', node: nodeInfo() })
        break
      }

      case 'chat:send':
        startTurn(ws, message)
        break

      case 'chat:stop': {
        const projectId = String(message.projectId || '')
        resolveAsksFor((ask) => ask.projectId === projectId, 'reject', 'stopped')
        const run = runs.get(projectId)
        if (run) {
          try {
            run.stop()
          } catch (error) {
            console.warn(`[node] 停止轮次失败：${error.message}`)
            pushNotice({
              type: 'error',
              title: '停止失败',
              body: `停止本轮时出错：${error.message}`,
              projectId,
            })
          }
        } else {
          // 没有在跑的轮次（例如上一轮的 turn:done 在弱网下丢失）：补一帧结束，解除手机的“执行中”。
          send(ws, {
            type: 'turn:done',
            projectId,
            requestId: '',
            messageId: '',
            ok: true,
            stopped: true,
            sessionId: threads[projectId]?.sessionId ?? null,
          })
        }
        break
      }

      case 'permission:set': {
        const projectId = String(message.projectId || '')
        const mode = String(message.mode || '')
        const requestId = typeof message.requestId === 'string' ? message.requestId : undefined
        if (!PERMISSION_MODES.includes(mode)) {
          fail(ws, '不支持的权限模式。', requestId, projectId)
          break
        }
        const run = runs.get(projectId)
        if (run?.setPermissionMode) {
          run.setPermissionMode(mode).catch((error) => {
            console.warn(`[node] 切换权限模式失败：${error.message}`)
            fail(ws, `切换权限模式失败：${error.message}`, requestId, projectId)
          })
        }
        break
      }

      case 'approval:respond':
        handleApprovalRespond(ws, message)
        break

      default:
        fail(ws, `未知指令：${message.type}`)
    }
  })
})

/* --------------------------------- 对话轮次 -------------------------------- */

async function handleApprovalRespond(ws, message) {
  const id = String(message.id || '')
  const decision = message.decision === 'allow' ? 'allow' : 'reject'
  const requestId = typeof message.requestId === 'string' ? message.requestId : undefined
  const ask = pendingAsks.get(id)
  if (!ask) {
    fail(ws, '这个确认请求已经结束。', requestId, typeof message.projectId === 'string' ? message.projectId : undefined)
    return
  }
  if (resolvingAsks.has(id)) {
    fail(ws, '这个确认请求正在处理，请稍候。', requestId, ask.projectId)
    return
  }
  resolvingAsks.add(id)
  try {
    const wantsFull = decision === 'allow' && message.permissionMode === 'full'
    if (wantsFull) {
      const run = runs.get(ask.projectId)
      if (!run?.setPermissionMode) {
        fail(ws, '当前轮次已经结束，无法切换完全访问。', requestId, ask.projectId)
        return
      }
      try {
        await run.setPermissionMode('full')
      } catch (error) {
        console.warn(`[node] 切换完全访问失败：${error.message}`)
        fail(ws, `切换完全访问失败：${error.message}`, requestId, ask.projectId)
        return
      }
      // 等待 set_mode 期间可能已超时、被停止或已由另一端处理：只有确认仍待决时才放行。
      if (!pendingAsks.has(id)) {
        fail(ws, '这个确认请求已经结束。', requestId, ask.projectId)
        return
      }
    }
    resolveAsk(id, decision, wantsFull ? 'user-full' : 'user')
  } finally {
    resolvingAsks.delete(id)
  }
}

function startTurn(ws, message) {
  const projectId = String(message.projectId || '')
  const text = String(message.text || '').trim().slice(0, 8000)
  const requestId = String(message.requestId || nextId('r'))
  const permissionMode = normalizePermissionMode(message.permissionMode, message.allowWrite)
  const allowWrite = permissionMode !== 'ask'
  const chatMode = normalizeChatMode(message.chatMode)
  const cliPrompt = promptForChatMode(chatMode, text)
  const requestedSessionId = typeof message.sessionId === 'string' ? message.sessionId : ''
  const model = String(message.model || '')
  const availableModels = cachedModels()
  const project = findProject(projectsCache, projectId)

  if (!project) {
    fail(ws, '找不到这个项目，刷新一下项目列表。', requestId, projectId)
    return
  }
  if (!text) {
    fail(ws, '指令不能为空。', requestId, projectId)
    return
  }
  if (runs.has(projectId)) {
    fail(ws, '这个项目还有一轮在跑，等它结束或先停止。', requestId, projectId)
    return
  }
  if (!driver().resolveEntry()) {
    fail(ws, driver().notFoundMessage, requestId, projectId)
    return
  }
  if (model && !availableModels.includes(model)) {
    fail(ws, `所选模型已不在桌面 ${driverLabel()} 可用列表中，请重新选择。`, requestId, projectId)
    return
  }
  const selectedHistory = requestedSessionId ? driver().readSession(project, requestedSessionId) : null
  if (requestedSessionId && !selectedHistory) {
    fail(ws, '找不到所选历史会话，刷新会话列表后重试。', requestId, projectId)
    return
  }

  ensureThreadForAgent(projectId)
  const currentThread = threads[projectId]
  const thread =
    requestedSessionId && currentThread?.sessionId !== requestedSessionId
      ? {
          projectId,
          agent: currentAgentId,
          sessionId: requestedSessionId,
          model: availableModels.length
            ? store.sessionModels[sessionModelKey(projectId, requestedSessionId)] || nodeInfo().model
            : null,
          history: true,
          updatedAt: selectedHistory.updatedAt,
          messages: selectedHistory.messages.map((item) => ({
            id: item.id,
            role: item.role,
            time: item.time,
            text: item.role === 'user' ? item.text : undefined,
            blocks: item.role === 'assistant' ? [{ id: `${item.id}-text`, kind: 'text', text: item.text }] : undefined,
          })),
        }
      : threadFor(projectId)
  threads[projectId] = thread
  thread.agent = currentAgentId
  if (requestedSessionId) thread.sessionId = requestedSessionId
  const savedModel =
    thread.model || (thread.sessionId && store.sessionModels[sessionModelKey(projectId, thread.sessionId)]) || ''
  const turnModel = model
    ? model
    : availableModels.length
      ? availableModels.includes(savedModel)
        ? savedModel
        : availableModels.includes(store.model)
          ? store.model
          : availableModels[0]
      : null
  thread.model = turnModel
  if (turnModel) {
    if (thread.sessionId) store.sessionModels[sessionModelKey(projectId, thread.sessionId)] = turnModel
    else store.sessionModels[sessionModelKey(projectId, '')] = turnModel
    try {
      saveNodeStore(store)
    } catch (error) {
      console.warn(`[node] 保存轮次模型失败：${error.message}`)
      fail(ws, `节点保存会话模型失败：${error.message}`, requestId, projectId)
      return
    }
  }
  const userMessage = { id: nextId('u'), role: 'user', time: nowIso(), text }
  const botMessage = {
    id: nextId('a'),
    role: 'assistant',
    time: nowIso(),
    streaming: true,
    blocks: [],
  }
  thread.messages.push(userMessage, botMessage)
  thread.updatedAt = nowIso()
  if (thread.messages.length > 240) thread.messages.splice(0, thread.messages.length - 240)
  persistThreads()

  broadcast({
    type: 'turn:start',
    projectId,
    requestId,
    messageId: botMessage.id,
    userMessage,
    at: botMessage.time,
    resumed: Boolean(thread.sessionId),
    allowWrite,
    permissionMode,
    chatMode,
    sessionId: thread.sessionId,
    model: turnModel,
  })

  const blocks = botMessage.blocks
  let hasText = false
  let stall = false
  let actualCliModel = null

  const upsertTool = (blockId, patch) => {
    let block = blocks.find((item) => item.id === blockId)
    if (!block) {
      block = { id: blockId, kind: 'tool', name: patch.name || '工具', input: {}, status: 'running', output: '' }
      blocks.push(block)
    }
    Object.assign(block, patch)
    return block
  }

  const handleEvent = (event) => {
    if (event.type === 'approval-dismiss') {
      // 底层 Agent 已自行取消/结束该审批（例如 Codex 的 serverRequest/resolved），收起手机上的确认窗。
      resolveAsksFor(
        (ask) => ask.turnRequestId === requestId && (!event.toolCallId || ask.toolCallId === event.toolCallId),
        'reject',
        'cancelled',
      )
      return
    }

    if (event.type === 'init') {
      if (event.sessionId && event.sessionId !== thread.sessionId) {
        thread.sessionId = event.sessionId
      }
      if (typeof event.model === 'string' && event.model) actualCliModel = event.model
      return
    }

    if (event.type === 'text') {
      let block = blocks.find((item) => item.id === event.blockId)
      if (!block) {
        block = { id: event.blockId, kind: 'text', text: '' }
        blocks.push(block)
      }
      if (event.text) block.text = `${block.text || ''}${event.text}`.slice(0, 200_000)
      if ((block.text || '').trim()) hasText = true
      if (!event.text && !event.done) return
      broadcast({
        type: 'turn:text',
        projectId,
        requestId,
        messageId: botMessage.id,
        blockId: event.blockId,
        text: event.text || '',
        done: Boolean(event.done),
      })
      return
    }

    if (event.type === 'tool') {
      const block = upsertTool(event.blockId, {
        name: event.name || '工具',
        toolId: event.toolId,
        input: event.input || {},
      })
      broadcast({
        type: 'turn:tool',
        projectId,
        requestId,
        messageId: botMessage.id,
        blockId: block.id,
        toolId: event.toolId,
        name: block.name,
        input: block.input,
        status: block.status,
        done: Boolean(event.done),
      })
      return
    }

    if (event.type === 'tool-result') {
      let block = event.blockId ? blocks.find((item) => item.id === event.blockId) : null
      if (!block && event.toolId) {
        block = blocks.find((item) => item.kind === 'tool' && item.toolId === event.toolId)
      }
      if (!block) return
      block.toolId = event.toolId || block.toolId
      block.output = String(event.output || '').slice(0, 12_000)
      block.isError = Boolean(event.isError)
      block.status = event.isError ? 'error' : 'done'
      broadcast({
        type: 'turn:tool-result',
        projectId,
        requestId,
        messageId: botMessage.id,
        blockId: block.id,
        toolId: block.toolId,
        output: block.output,
        isError: block.isError,
        status: block.status,
      })
      return
    }
  }

  const execute = async (useResume) => {
    blocks.length = 0
    hasText = false
    const run = driver().runTurn({
      project,
      prompt: cliPrompt,
      sessionId: useResume ? thread.sessionId : null,
      allowWrite,
      permissionMode,
      chatMode,
      model: turnModel,
      onEvent: handleEvent,
      onPermissionRequest: (request) =>
        new Promise((resolve) => {
          const askId = nextId('ask')
          const timer = setTimeout(() => {
            if (!pendingAsks.has(askId)) return
            resolveAsk(askId, 'reject', 'timeout')
            pushNotice({
              type: 'info',
              title: `${project.name} · 操作确认超时`,
              body: `操作确认超过 ${Math.round(ASK_TIMEOUT_MS / 60_000)} 分钟没有响应，已自动拒绝。`,
              projectId,
            })
          }, ASK_TIMEOUT_MS)
          const ask = {
            id: askId,
            projectId,
            turnRequestId: requestId,
            messageId: botMessage.id,
            toolCallId: request.toolCallId,
            toolName: request.toolName,
            title: request.title,
            kind: request.kind,
            rawInput: sanitizeInput(request.rawInput),
            createdAt: nowIso(),
            timer,
            resolve,
          }
          pendingAsks.set(askId, ask)
          broadcast({ type: 'approval:request', approval: publicAsk(ask) })
        }),
    })
    // 供 ready 快照恢复手机的“执行中”状态：记录本轮的可公开元数据。
    run.cbTurn = {
      requestId,
      messageId: botMessage.id,
      sessionId: thread.sessionId || null,
      startedAt: nowIso(),
      agent: currentAgentId,
    }
    runs.set(projectId, run)
    const payload = await run.done
    runs.delete(projectId)
    return payload
  }

  const finishTurn = async () => {
    let payload = await execute(Boolean(thread.sessionId))
    resolveAsksFor((ask) => ask.turnRequestId === requestId, 'reject', 'ended')
    const produced = blocks.length > 0
    // 旧会话可能已经失效：仅在恢复会话明确失败且没有产出时退化为新会话重试一次；
    // 未登录、模型错误等普通失败不能丢弃有效 sessionId 或新建空线程。
    const resumeFailure = /恢复历史会话失败|thread not found|session.*not found|找不到.*(会话|线程)/i.test(
      String(payload.error || ''),
    )
    if (!payload.ok && !payload.stopped && thread.sessionId && !produced && !requestedSessionId && resumeFailure) {
      const stale = thread.sessionId
      thread.sessionId = null
      broadcast({ type: 'turn:reset', projectId, requestId, messageId: botMessage.id })
      pushNotice({
        type: 'info',
        title: `${project.name} · 旧会话已失效`,
        body: '恢复会话失败，已自动开启一个新会话重试。',
        projectId,
      })
      payload = await execute(false)
      resolveAsksFor((ask) => ask.turnRequestId === requestId, 'reject', 'ended')
      stall = true
    }

    if (payload.ok && !hasText && payload.text) {
      const block = { id: 'b-final', kind: 'text', text: payload.text }
      blocks.push(block)
      broadcast({
        type: 'turn:text',
        projectId,
        requestId,
        messageId: botMessage.id,
        blockId: block.id,
        text: block.text,
        done: true,
      })
    }
    if (payload.sessionId) {
      thread.sessionId = payload.sessionId
      if (turnModel) {
        store.sessionModels[sessionModelKey(projectId, payload.sessionId)] = turnModel
        delete store.sessionModels[sessionModelKey(projectId, '')]
        try {
          saveNodeStore(store)
        } catch (error) {
          console.warn(`[node] 保存会话模型失败：${error.message}`)
        }
      }
    }

    for (const block of blocks) {
      if (block.kind === 'tool' && block.status === 'running') {
        block.status = block.output ? (block.isError ? 'error' : 'done') : 'done'
      }
    }

    botMessage.streaming = false
    botMessage.durationMs = payload.durationMs ?? null
    botMessage.ok = Boolean(payload.ok)
    botMessage.error = payload.ok ? undefined : payload.error
    botMessage.stopped = Boolean(payload.stopped)
    thread.updatedAt = nowIso()
    persistThreads()

    broadcast({
      type: 'turn:done',
      projectId,
      requestId,
      messageId: botMessage.id,
      ok: Boolean(payload.ok),
      error: payload.error,
      durationMs: payload.durationMs ?? null,
      stopped: Boolean(payload.stopped),
      sessionId: thread.sessionId,
      cliModel: actualCliModel,
      autoRetried: stall,
    })

    if (payload.ok) {
      const summary = blocks
        .filter((block) => block.kind === 'text')
        .map(textOfBlock)
        .filter(Boolean)
        .join(' ')
        .slice(0, 140)
      pushNotice({
        type: 'done',
        title: `${project.name} · 本轮完成`,
        body: summary || `${driverLabel()} 已完成这一轮指令。`,
        projectId,
      })
    } else if (!payload.stopped) {
      pushNotice({
        type: 'error',
        title: `${project.name} · 执行失败`,
        body: String(payload.error || '未知错误').slice(0, 200),
        projectId,
      })
    }
  }

  finishTurn().catch((error) => {
    runs.delete(projectId)
    resolveAsksFor((ask) => ask.turnRequestId === requestId, 'reject', 'ended')
    botMessage.streaming = false
    botMessage.error = error.message
    persistThreads()
    broadcast({
      type: 'turn:done',
      projectId,
      requestId,
      messageId: botMessage.id,
      ok: false,
      error: `节点内部错误：${error.message}`,
    })
  })
}

/* ---------------------------------- 启动 ---------------------------------- */

function localAddresses() {
  const list = []
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) list.push(entry.address)
    }
  }
  return list
}

function makePairCode() {
  const argCode = process.argv.slice(2).find((item) => item.startsWith('--pair-code='))
  const requested = String(
    process.env.CB_PAIR_CODE || (argCode ? argCode.slice('--pair-code='.length) : ''),
  ).replace(/\D/g, '')
  if (requested.length === 6) {
    pairCodeDigits = requested
    pairCodeFixed = true
  } else {
    pairCodeFixed = false
    if (requested || process.env.CB_PAIR_CODE || argCode) {
      console.warn('  ! 配对码必须是 6 位数字（CB_PAIR_CODE 或 --pair-code=123456），已改用随机配对码')
    }
    pairCodeDigits = String(randomInt(100000, 1000000))
  }
  pairCode = `${pairCodeDigits.slice(0, 3)} ${pairCodeDigits.slice(3)}`
}

async function main() {
  makePairCode()
  for (const [key, thread] of Object.entries(threads)) {
    if (thread && typeof thread === 'object' && !key.includes('::') && !thread.agent) thread.agent = 'codebuddy'
  }
  // 上次进程退出时还在 streaming 的助手消息没人收尾，重连后会永远显示“执行中”。
  const interrupted = reconcileInterruptedThreads(threads)
  if (interrupted) {
    try {
      saveThreads(threads)
      console.log(`  收尾了 ${interrupted} 条上次未完成的助手消息（标记为已中断）。`)
    } catch (error) {
      console.warn(`[node] 保存中断线程失败：${error.message}`)
    }
  }
  await reloadProjects()
  await refreshModels()
  server.listen(PORT, '0.0.0.0', () => {
    const models = cachedModels()
    const fallbackModel = models.includes(store.model) ? store.model : models[0] || driver().defaultModelLabel || 'CLI 默认'
    const addresses = localAddresses()
    const primary = addresses.find((ip) => ip.startsWith('100.')) || addresses[0]
    const deepLinks = addresses.map((ip) => ({
      ip,
      link: buildPairLink({ base: `http://${ip}:${PORT}`, code: pairCodeDigits }),
    }))
    const lines = [
      '',
      '  ┌──────────────────────────────────────────────┐',
      '  │  AgentDock · 桌面节点已启动                  │',
      '  └──────────────────────────────────────────────┘',
      '',
      `  配对码：${pairCode}${pairCodeFixed ? '（固定）' : ''}`,
      '',
      '  手机打开下面任一地址（同一 Wi-Fi / Tailscale）：',
      ...addresses.map((ip) => `    http://${ip}:${PORT}`),
      `    http://localhost:${PORT}`,
      '',
      '  免手输地址：点开配对链接，或扫下面的二维码（地址 + 配对码自动填好）：',
      ...deepLinks.map((item) => `    ${item.link}`),
      ...(primary ? [`    浏览器配对：${browserPairUrl(`http://${primary}:${PORT}`, pairCodeDigits)}`] : []),
      '',
      `  识别到 ${projectsCache.length} 个真实空间，Agent：${driverLabel()}，CLI：${driver().resolveEntry() ? '已找到' : '未找到'}`,
      `  模型：${fallbackModel}`,
      '',
      pairCodeFixed
        ? '  配对码由 CB_PAIR_CODE / --pair-code 固定；手机配对后 token 保存在本地。'
        : '  配对码每次启动都会更换；手机配对后 token 保存在本地。',
      '  Ctrl+C 停止节点。',
      '',
    ]
    console.log(lines.join('\n'))
    const qrTarget = addresses.find((ip) => ip === primary)
    if (qrTarget) {
      const nodeBase = `http://${qrTarget}:${PORT}`
      const qrLink = buildPairLink({ base: nodeBase, code: pairCodeDigits, compact: true })
      const qrOptions = process.env.NO_COLOR || process.env.CB_QR_SMALL ? { small: true } : { small: false }
      qrcode.generate(qrLink, qrOptions, (qr) => {
        const block = qr
          .split('\n')
          .filter((line) => line.length > 0)
          .map((line) => `  ${line}`)
          .join('\n')
        console.log(block)
        console.log('')
        console.log(`  配对码：${pairCode}`)
        console.log(`  配对链接：${buildPairLink({ base: nodeBase, code: pairCodeDigits })}`)
        console.log('')
      })
    }
    if (!driver().resolveEntry()) {
      console.warn(`  ! ${driver().notFoundMessage}\n`)
    }
  })
}

process.on('SIGINT', () => {
  for (const run of runs.values()) run.stop()
  process.exit(0)
})

main().catch((error) => {
  console.error('节点启动失败：', error)
  process.exit(1)
})

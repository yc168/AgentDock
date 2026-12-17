#!/usr/bin/env node
/**
 * 真实链路冒烟测试：
 *   启动独立节点（临时状态目录 + 8799 端口）→ 配对 → WebSocket 握手 →
 *   扫描项目 / 技能 / 历史会话 → 指定模型发真实 ACP 对话 → 读取会话记录 →
 *   显式选择 sessionId 续聊 → 校验线程持久化。
 *   可用 SMOKE_MODEL=hy4flash-free 指定免费模型绕过付费额度限制。
 *
 * 用法：npm run smoke
 * 需要本机已安装并登录 CodeBuddy CLI。
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.SMOKE_PORT || 8799)
const base = `http://127.0.0.1:${PORT}`
const stateDir = mkdtempSync(path.join(tmpdir(), 'cb-pocket-smoke-'))

const logs = []
let server

function cleanup() {
  try {
    server?.kill()
  } catch {
    /* ignore */
  }
  try {
    rmSync(stateDir, { recursive: true, force: true })
  } catch {
    /* ignore */
  }
}

function fail(message) {
  console.error(`\n✗ ${message}`)
  cleanup()
  process.exit(1)
}

function waitFor(predicate, timeout, label) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const timer = setInterval(() => {
      let value
      try {
        value = predicate()
      } catch (error) {
        clearInterval(timer)
        reject(error)
        return
      }
      if (value) {
        clearInterval(timer)
        resolve(value)
      } else if (Date.now() - started > timeout) {
        clearInterval(timer)
        reject(new Error(`等待超时：${label}`))
      }
    }, 150)
  })
}

function startServer() {
  return new Promise((resolve, reject) => {
    server = spawn(process.execPath, [path.join(root, 'node', 'server.mjs')], {
      cwd: root,
      env: { ...process.env, PORT: String(PORT), CB_POCKET_HOME: stateDir },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let output = ''
    const onData = (chunk) => {
      output += String(chunk)
      logs.push(String(chunk))
      const match = output.match(/配对码：(\d{3}) (\d{3})/)
      if (match) {
        server.stdout.off('data', onData)
        resolve({ code: `${match[1]}${match[2]}`, output })
      }
    }

    server.stdout.setEncoding('utf8')
    server.stdout.on('data', onData)
    server.stderr.setEncoding('utf8')
    server.stderr.on('data', (chunk) => {
      logs.push(String(chunk))
      if (/EADDRINUSE/.test(String(chunk))) reject(new Error(`端口 ${PORT} 已被占用`))
    })
    server.on('error', reject)
    server.on('exit', (code) => {
      reject(new Error(`节点提前退出（code ${code}）\n${output}`))
    })
    setTimeout(() => reject(new Error(`节点 10s 内没有打印配对码：\n${output}`)), 10_000)
  })
}

async function pair(code) {
  const wrong = await fetch(`${base}/api/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: '000000' }),
  })
  if (wrong.status !== 401) fail(`错误配对码应返回 401，实际 ${wrong.status}`)
  console.log('✓ 错误配对码被拒绝')

  const response = await fetch(`${base}/api/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  })
  const payload = await response.json()
  if (!response.ok || !payload.ok || !payload.token) fail(`正确配对码失败：${JSON.stringify(payload)}`)
  console.log(`✓ 配对成功，节点识别到 ${payload.projects} 个项目`)
  return payload.token
}

function connect(token) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`)
    const state = { socket, ready: null, messages: [], turn: null }

    socket.on('open', () => socket.send(JSON.stringify({ type: 'hello', token })))
    socket.on('message', (raw) => {
      const message = JSON.parse(String(raw))
      state.messages.push(message)
      if (message.type === 'ready') {
        state.ready = message
        resolve(state)
      }
      if (message.type === 'unauthorized') reject(new Error(`token 被拒绝：${message.message}`))
    })
    socket.on('error', reject)
    setTimeout(() => reject(new Error('WebSocket 10s 内没有收到 ready')), 10_000)
  })
}

function requestFrame(state, frame, type, projectId, timeout = 10_000) {
  const before = state.messages.length
  state.socket.send(JSON.stringify(frame))
  return waitFor(
    () => state.messages.slice(before).find((message) => message.type === type && (!projectId || message.projectId === projectId)),
    timeout,
    `${frame.type} → ${type}`,
  )
}

function runTurn(state, projectId, text, timeout, { sessionId, model } = {}) {
  return new Promise((resolve, reject) => {
    let requestId = ''
    let streamed = ''
    let startedWithModel = ''
    let startedResumed = false
    const blocks = new Map()
    const listener = (raw) => {
      const message = JSON.parse(String(raw))
      if (message.requestId && requestId && message.requestId !== requestId) return
      if (message.type === 'turn:start') {
        requestId = message.requestId
        startedWithModel = message.model || ''
        startedResumed = Boolean(message.resumed)
      }
      if (message.type === 'turn:text') {
        streamed = streamed + message.text
        blocks.set(message.blockId, streamed)
      }
      if (message.type === 'turn:tool') {
        console.log(`  · 工具 ${message.name} ${message.done ? '(完成)' : '(开始)'}`)
        blocks.set(message.blockId, message.name)
      }
      if (message.type === 'turn:done') {
        state.socket.off('message', listener)
        clearTimeout(timer)
        resolve({ ...message, streamed, requestId, blockCount: blocks.size, startedWithModel, startedResumed })
      }
      if (message.type === 'error') {
        state.socket.off('message', listener)
        clearTimeout(timer)
        reject(new Error(message.message))
      }
    }
    state.socket.on('message', listener)
    const timer = setTimeout(() => {
      state.socket.off('message', listener)
      reject(new Error(`这一轮 ${timeout / 1000}s 内没有结束`))
    }, timeout)
    state.socket.send(
      JSON.stringify({
        type: 'chat:send',
        projectId,
        text,
        requestId: `smoke-${Date.now()}`,
        allowWrite: false,
        ...(sessionId ? { sessionId } : {}),
        ...(model ? { model } : {}),
      }),
    )
  })
}

async function main() {
  console.log('AgentDock · 真实链路冒烟测试\n')
  const { code } = await startServer()
  console.log(`✓ 节点启动于 ${base}，配对码 ${code.slice(0, 3)} ${code.slice(3)}`)

  const health = await (await fetch(`${base}/api/health`)).json()
  if (!health.ok) fail('健康检查失败')
  console.log(`✓ 健康检查通过（v${health.version}）`)

  const token = await pair(code)

  const evilOrigin = await fetch(`${base}/api/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://evil.example' },
    body: JSON.stringify({ code: '', label: 'smoke' }),
  })
  if (evilOrigin.status !== 403) fail('跨站来源的配对请求应被拒绝')

  const noCode = await fetch(`${base}/api/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: '', label: 'smoke' }),
  })
  if (noCode.status !== 401) fail('非 Tailscale 来源的无码配对应被拒绝')

  const tailscaleIp = Object.values(networkInterfaces())
    .flat()
    .find((item) => item && item.family === 'IPv4' && !item.internal && item.address.startsWith('100.'))?.address
  if (tailscaleIp) {
    const trusted = await fetch(`http://${tailscaleIp}:${PORT}/api/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: '', label: 'smoke-tailscale' }),
    })
    const payload = await trusted.json()
    if (trusted.status !== 200 || payload.via !== 'tailscale') fail('同账户 Tailscale 免码配对失败')
    console.log(`✓ 同账户 Tailscale 免配对码（${tailscaleIp}）`)
  } else {
    console.log('· 跳过同账户 Tailscale 免码检查（没有 100.x 地址）')
  }

  const unauthorized = await fetch(`${base}/api/app-version`)
  if (unauthorized.status !== 401) fail('应用更新接口未要求配对 token')
  const appVersion = await (
    await fetch(`${base}/api/app-version`, { headers: { authorization: `Bearer ${token}` } })
  ).json()
  if (!appVersion.ok || appVersion.version !== health.version) fail('应用版本接口与健康检查版本不一致')
  if (appVersion.apk) {
    const response = await fetch(`${base}/api/app.apk`, { headers: { authorization: `Bearer ${token}` } })
    if (!response.ok) fail('APK 下载失败')
    if (response.headers.get('content-type') !== 'application/vnd.android.package-archive') fail('APK content-type 错误')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength !== appVersion.apk.size) fail('APK 大小与声明不一致')
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    if (sha256 !== appVersion.apk.sha256) fail('APK SHA-256 与声明不一致')
    console.log(
      `✓ 应用更新接口：v${appVersion.version}，APK ${(bytes.byteLength / 1024 / 1024).toFixed(2)} MB，SHA-256 校验一致（需配对 token）`,
    )
  } else {
    console.log(`✓ 应用更新接口：v${appVersion.version}（当前没有 release APK，跳过下载校验）`)
  }

  const state = await connect(token)
  const projects = state.ready.projects ?? []
  console.log(`✓ WebSocket 已认证，模型 ${state.ready.node?.model}，项目 ${projects.length} 个`)
  if (projects.length === 0) fail('没有扫描到真实项目，先在电脑上用 CodeBuddy 打开一个项目')
  if (!Array.isArray(state.ready.node?.models) || !state.ready.node.models.includes(state.ready.node.model)) {
    fail('节点没有返回与默认模型匹配的 CLI 可用模型列表')
  }
  console.log(`✓ CLI 动态模型列表 ${state.ready.node.models.length} 个`)
  console.log(`  项目示例：${projects.slice(0, 3).map((item) => `${item.name}(${item.branch})`).join('、')}`)

  const skillFrame = await requestFrame(state, { type: 'skills:list' }, 'skills')
  if (!Array.isArray(skillFrame.skills)) fail('技能列表响应格式错误')
  console.log(`✓ 桌面技能目录扫描完成：${skillFrame.skills.length} 个可选技能`)

  const target = projects.find((item) => /codebuddy/i.test(item.name) || /codebuddy/i.test(item.path)) ?? projects[0]
  const preferredModel = process.env.SMOKE_MODEL || 'deepseek-v4.1-flash'
  const model = state.ready.node.models.includes(preferredModel) ? preferredModel : state.ready.node.model
  if (process.env.SMOKE_MODEL && model !== preferredModel) {
    fail(`指定模型 ${preferredModel} 不在节点可用列表中`)
  }

  const invalidModel = await requestFrame(
    state,
    { type: 'chat:send', projectId: target.id, text: '不应运行', model: 'not-a-real-model', requestId: 'smoke-invalid-model' },
    'error',
    undefined,
  )
  if (!/模型/.test(invalidModel.message || '')) fail('无效模型没有被节点拒绝')
  console.log('✓ 未知模型在调用 CLI 前被拒绝')

  console.log(`\n→ 第一轮（只读）发送到 ${target.name}：只回复「收到」，不要调用工具。`)
  const first = await runTurn(
    state,
    target.id,
    '只回复「收到」两个字，不要调用任何工具，也不要解释。',
    180_000,
    { model },
  )
  if (!first.ok) fail(`第一轮失败：${first.error}`)
  if (first.startedWithModel !== model) fail(`节点没有使用请求模型：期望 ${model}，实际 ${first.startedWithModel}`)
  if (first.cliModel !== model) fail(`CodeBuddy CLI 实际报告模型不匹配：期望 ${model}，实际 ${first.cliModel || '未报告'}`)
  console.log(
    `✓ 第一轮完成，${first.durationMs ?? '?'}ms，CLI 实际模型 ${first.cliModel}，流式文本 ${first.streamed.trim().length} 字：${first.streamed.trim().slice(0, 60)}`,
  )
  if (!first.streamed.trim()) fail('第一轮没有任何文本输出')

  const listed = await requestFrame(state, { type: 'sessions:list', projectId: target.id }, 'sessions', target.id)
  if (!listed.sessions?.some((item) => item.sessionId === first.sessionId)) {
    fail('项目历史会话列表没有包含刚刚创建的 CLI session')
  }
  const historical = await requestFrame(
    state,
    { type: 'thread:get', projectId: target.id, sessionId: first.sessionId },
    'thread',
    target.id,
  )
  const historicalMessages = historical.thread?.messages ?? []
  if (historical.thread?.sessionId !== first.sessionId || historicalMessages.length < 2) {
    fail('读取历史会话没有还原刚刚的 user/assistant 消息')
  }
  console.log(`✓ 项目历史会话可读取：${listed.sessions.length} 个会话，当前记录 ${historicalMessages.length} 条消息`)

  const alternateModel = state.ready.node.models.find((item) => item !== model)
  if (alternateModel) {
    await requestFrame(
      state,
      { type: 'thread:model', projectId: target.id, sessionId: first.sessionId, model: alternateModel },
      'thread:model',
      target.id,
    )
    const savedModel = await requestFrame(
      state,
      { type: 'thread:get', projectId: target.id, sessionId: first.sessionId },
      'thread',
      target.id,
    )
    if (savedModel.thread?.model !== alternateModel) fail('会话模型没有按 sessionId 保存')
    await requestFrame(
      state,
      { type: 'thread:model', projectId: target.id, sessionId: first.sessionId, model },
      'thread:model',
      target.id,
    )
    console.log(`✓ 会话模型独立保存：${String(first.sessionId).slice(0, 8)}… → ${alternateModel}`)
  }

  const otherProject = projects.find((item) => item.id !== target.id)
  if (otherProject) {
    const rejected = await requestFrame(
      state,
      { type: 'thread:get', projectId: otherProject.id, sessionId: first.sessionId },
      'error',
    )
    if (!/历史会话/.test(rejected.message || '')) fail('节点没有拒绝跨项目读取 sessionId')
    console.log('✓ 历史 sessionId 不能跨项目读取')
  }

  console.log('\n→ 第二轮（显式选择历史会话验证 ACP session/load）发送：刚才我让你回复哪两个字？只回答那两个字。')
  const second = await runTurn(
    state,
    target.id,
    '刚才我让你回复哪两个字？只回答那两个字，不要解释。',
    180_000,
    { sessionId: first.sessionId, model },
  )
  if (!second.ok) fail(`第二轮失败：${second.error}`)
  if (!second.startedResumed || second.sessionId !== first.sessionId) fail('第二轮没有继续指定的历史会话')
  if (second.cliModel !== model) fail(`续聊 CLI 实际模型不匹配：期望 ${model}，实际 ${second.cliModel || '未报告'}`)
  if (!/收到/.test(second.streamed)) fail(`session/load 可能未生效，第二轮回答里没有「收到」：${second.streamed.slice(0, 120)}`)
  console.log(`✓ 第二轮完成，CLI 实际模型 ${second.cliModel}、继续会话 ${String(second.sessionId ?? '').slice(0, 8)}…，回答：${second.streamed.trim().slice(0, 40)}`)

  const threads = state.messages.filter((message) => message.type === 'thread')
  state.socket.send(JSON.stringify({ type: 'thread:get', projectId: target.id }))
  const threadMessage = await waitFor(
    () => state.messages.filter((message) => message.type === 'thread').length > threads.length
      ? state.messages.filter((message) => message.type === 'thread').at(-1)
      : null,
    10_000,
    'thread:get 返回',
  )
  const thread = threadMessage.thread
  const userCount = thread.messages.filter((message) => message.role === 'user').length
  if (userCount < 2) fail(`线程里应有 2 条用户消息，实际 ${userCount}`)
  console.log(`✓ 线程持久化正常：${thread.messages.length} 条消息，会话 ${String(thread.sessionId ?? '').slice(0, 8)}…`)

  state.socket.close()
  cleanup()
  console.log('\n✓ 全部通过：配对、项目/技能/历史会话读取、指定模型、历史会话续聊、线程持久化。')
}

main().catch((error) => {
  console.error(`\n✗ 冒烟测试失败：${error.message}`)
  if (logs.length) console.error(`\n节点日志：\n${logs.join('').slice(-3000)}`)
  cleanup()
  process.exit(1)
})

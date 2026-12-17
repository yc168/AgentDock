import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { killTree, spawnCli } from './cli.mjs'
import { normalizePermissionMode } from './permission.mjs'
import { APP_VERSION } from './version.mjs'

/**
 * OpenAI Codex CLI 驱动（app-server JSON-RPC over stdio）。
 *
 * 协议参考 codex-rs/app-server-protocol：
 *   initialize → initialized → thread/start | thread/resume → turn/start
 *   Codex 通过 item/*、turn/completed 通知流式回传，并通过 ServerRequest
 *   询问命令 / 文件修改审批（item/commandExecution/requestApproval、item/fileChange/requestApproval）。
 *
 * 每轮启动一个 `codex app-server` 子进程（与 CodeBuddy ACP 驱动一致，一轮一进程），
 * 把 Codex 事件归一成与 ACP 相同的 onEvent 形状，节点 server.mjs 无需感知底层 Agent。
 */

export const id = 'codex'
export const label = 'Codex'
export const defaultModelLabel = 'Codex 默认'
export const notFoundMessage = '桌面节点找不到 Codex CLI，请确认已安装并登录（codex 在 PATH 中，或设置 CB_CODEX_CLI）。'

const IDLE_TIMEOUT_MS = 240_000
const HARD_TIMEOUT_MS = 25 * 60_000
const RPC_TIMEOUT_MS = 30_000
const MODEL_CACHE_MS = 5 * 60_000
const ENTRY_CACHE_MS = 5_000

let cachedEntry = null
let cachedEntryAt = 0
let cachedModels = { entry: null, at: 0, models: [] }
let modelsInFlight = null

function candidateEntries() {
  const list = []
  if (process.env.CB_CODEX_CLI) list.push(process.env.CB_CODEX_CLI)
  if (process.env.CODEX_BIN) list.push(process.env.CODEX_BIN)
  const appData = process.env.APPDATA
  const localAppData = process.env.LOCALAPPDATA
  if (appData) {
    list.push(path.join(appData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'))
    list.push(path.join(appData, 'npm', 'codex.cmd'))
  }
  if (localAppData) {
    list.push(path.join(localAppData, 'Programs', 'codex', 'bin', 'codex.exe'))
    list.push(path.join(localAppData, 'Programs', 'codex', 'codex.exe'))
  }
  const home = os.homedir()
  list.push(path.join(home, '.local', 'bin', 'codex'))
  list.push(path.join(home, '.local', 'bin', 'codex.exe'))
  list.push(path.join(home, '.codex', 'bin', 'codex'))
  list.push(path.join(home, '.codex', 'bin', 'codex.exe'))
  list.push(path.join(home, '.npm-global', 'bin', 'codex'))
  list.push(path.join(home, '.npm-global', 'lib', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'))
  list.push('/usr/local/bin/codex')
  list.push('/opt/homebrew/bin/codex')
  return list
}

function resolveFromPath() {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which'
    const out = execFileSync(cmd, ['codex'], { encoding: 'utf8', windowsHide: true, timeout: 3000 })
    const first = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean)
    return first || null
  } catch {
    return null
  }
}

export function resolveEntry(force = false) {
  const env = process.env.CB_CODEX_CLI || process.env.CODEX_BIN
  if (env && existsSync(env)) return env
  const now = Date.now()
  if (!force && cachedEntry && now - cachedEntryAt < ENTRY_CACHE_MS) return cachedEntry
  for (const file of candidateEntries()) {
    if (file && existsSync(file)) {
      cachedEntry = file
      cachedEntryAt = now
      return file
    }
  }
  const fromPath = resolveFromPath()
  cachedEntry = fromPath || null
  cachedEntryAt = now
  return cachedEntry
}

/** 权限档位 → Codex 的 approvalPolicy + sandbox 组合。 */
export function codexPolicyFor(mode, allowWrite = false) {
  const normalized = normalizePermissionMode(mode, allowWrite)
  if (normalized === 'full') {
    return {
      mode: 'full',
      approvalPolicy: 'never',
      sandbox: 'danger-full-access',
      sandboxPolicy: { type: 'dangerFullAccess' },
    }
  }
  if (normalized === 'edits') {
    return {
      mode: 'edits',
      approvalPolicy: 'untrusted',
      sandbox: 'workspace-write',
      sandboxPolicy: { type: 'workspaceWrite', networkAccess: false },
    }
  }
  return {
    mode: 'ask',
    approvalPolicy: 'untrusted',
    sandbox: 'read-only',
    sandboxPolicy: { type: 'readOnly' },
  }
}

/** 解析 `model/list` 返回值，兼容 data / models / 纯数组。 */
export function parseModelList(result) {
  const list = Array.isArray(result)
    ? result
    : Array.isArray(result?.data)
      ? result.data
      : Array.isArray(result?.models)
        ? result.models
        : []
  const models = []
  for (const item of list) {
    const value =
      typeof item === 'string' ? item : item?.model || item?.id || item?.modelId || item?.slug || ''
    if (typeof value === 'string' && value.trim() && !models.includes(value.trim())) models.push(value.trim())
  }
  return models
}

/**
 * 同时兼容 Codex app-server 的两种 stdio 帧：换行分隔 JSON（JSONL，默认）与 LSP 风格 Content-Length。
 */
export function createJsonRpcParser(onMessage) {
  let buffer = Buffer.alloc(0)

  const tryParse = () => {
    for (;;) {
      // 跳过空行
      while (buffer.length && (buffer[0] === 0x0a || buffer[0] === 0x0d)) buffer = buffer.subarray(1)
      if (!buffer.length) return
      const head = buffer.subarray(0, Math.min(buffer.length, 64)).toString('latin1')
      if (/^content-length:/i.test(head)) {
        const headerEndCrlf = buffer.indexOf('\r\n\r\n')
        const headerEndLf = buffer.indexOf('\n\n')
        const headerEnd = headerEndCrlf >= 0 ? headerEndCrlf : headerEndLf
        const sepLength = headerEndCrlf >= 0 ? 4 : 2
        if (headerEnd < 0) return
        const headerText = buffer.subarray(0, headerEnd).toString('latin1')
        const match = headerText.match(/content-length:\s*(\d+)/i)
        const bodyStart = headerEnd + sepLength
        if (!match) {
          buffer = buffer.subarray(bodyStart)
          continue
        }
        const length = Number(match[1])
        if (!Number.isFinite(length) || length < 0) {
          buffer = buffer.subarray(bodyStart)
          continue
        }
        if (buffer.length < bodyStart + length) return
        const body = buffer.subarray(bodyStart, bodyStart + length).toString('utf8')
        buffer = buffer.subarray(bodyStart + length)
        try {
          onMessage(JSON.parse(body))
        } catch {
          /* 忽略无法解析的帧 */
        }
        continue
      }
      const newline = buffer.indexOf(0x0a)
      if (newline < 0) return
      const line = buffer.subarray(0, newline).toString('utf8').trim()
      buffer = buffer.subarray(newline + 1)
      if (!line) continue
      try {
        onMessage(JSON.parse(line))
      } catch {
        /* 忽略非 JSON 输出行 */
      }
    }
  }

  return {
    feed(chunk) {
      if (!chunk || !chunk.length) return
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : Buffer.from(chunk)
      if (buffer.length > 32 * 1024 * 1024) buffer = Buffer.alloc(0)
      tryParse()
    },
  }
}

/** 调用 `codex app-server` 的 `model/list` 获取可用模型（带缓存）。 */
export async function listModels() {
  const entry = resolveEntry()
  if (!entry) return []
  const now = Date.now()
  if (cachedModels.entry === entry && now - cachedModels.at < MODEL_CACHE_MS) return cachedModels.models
  if (modelsInFlight) return modelsInFlight

  modelsInFlight = new Promise((resolve) => {
    let child = null
    let settled = false
    let bufferTail = ''
    const finish = (models) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (child) killTree(child)
      if (models.length) cachedModels = { entry, at: Date.now(), models }
      modelsInFlight = null
      resolve(models)
    }
    const timer = setTimeout(() => finish([]), 10_000)
    const request = (id, method, params) => {
      try {
        child?.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      } catch {
        finish([])
      }
    }
    try {
      child = spawnCli(entry, ['app-server'], process.cwd())
    } catch {
      finish([])
      return
    }
    const parser = createJsonRpcParser((message) => {
      if (!message || typeof message !== 'object') return
      if (message.id === 1 && message.method === undefined) {
        if (message.error) {
          finish([])
          return
        }
        try {
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} })}\n`)
        } catch {
          /* ignore */
        }
        request(2, 'model/list', { limit: 100, includeHidden: false })
        return
      }
      if (message.id === 2 && message.method === undefined) {
        if (message.error) {
          console.warn(`[codex] 读取模型列表失败：${message.error.message || '未知错误'}`)
          finish([])
          return
        }
        finish(parseModelList(message.result))
      }
    })
    child.stdout?.on('data', (chunk) => parser.feed(chunk))
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk) => {
      bufferTail = `${bufferTail}${String(chunk)}`.slice(-1000)
    })
    child.on('error', () => finish([]))
    child.on('exit', () => {
      if (!settled && bufferTail.trim()) console.warn(`[codex] app-server 进程提前退出：${bufferTail.trim().slice(-300)}`)
      finish([])
    })
    request(1, 'initialize', {
      clientInfo: { name: 'agentdock', title: 'AgentDock', version: APP_VERSION },
      capabilities: { experimentalApi: false },
    })
  })
  return modelsInFlight
}

function contentText(value) {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) {
    if (value == null) return ''
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return value
    .map((part) => {
      if (typeof part === 'string') return part
      if (!part || typeof part !== 'object') return ''
      if (typeof part.text === 'string') return part.text
      if (typeof part.content === 'string') return part.content
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

function safeJson(value, max = 12_000) {
  if (value == null) return ''
  if (typeof value === 'string') return value.slice(0, max)
  try {
    return JSON.stringify(value).slice(0, max)
  } catch {
    return String(value).slice(0, max)
  }
}

function fileChangeSummary(changes, reason = '') {
  const list = Array.isArray(changes) ? changes : []
  const first = list[0] || {}
  const firstPath = String(first.path || first.file || first.file_path || first.filename || '')
  const firstKind =
    typeof first.kind === 'string' ? first.kind : typeof first.type === 'string' ? first.type : typeof first.kind === 'object' ? first.kind?.type || '' : ''
  const diff = String(first.diff || first.unified_diff || first.content || first.patch || first.added_lines || '')
  const names = list
    .map((item) => String(item.path || item.file || item.file_path || item.filename || ''))
    .filter(Boolean)
  const summary = names.length
    ? names.slice(0, 3).join('、') + (names.length > 3 ? ` 等 ${names.length} 个文件` : '')
    : firstPath || '文件修改'
  const rawInput = {
    file_path: firstPath || summary,
    content: diff.slice(0, 1800) || summary,
  }
  if (reason) rawInput.description = reason
  if (names.length > 1) rawInput.files = names.slice(0, 12)
  if (firstKind) rawInput.change = firstKind
  return rawInput
}

export function runTurn({ project, prompt, sessionId, allowWrite, permissionMode, model, onEvent, onPermissionRequest }) {
  const entry = resolveEntry()
  if (!entry) {
    return {
      done: Promise.resolve({ ok: false, error: notFoundMessage, sessionId: sessionId || null }),
      stop: () => {},
      setPermissionMode: async () => {
        throw new Error('本轮已结束，无法切换权限模式。')
      },
    }
  }

  let child
  try {
    child = spawnCli(entry, ['app-server'], project.path)
  } catch (error) {
    return {
      done: Promise.resolve({ ok: false, error: `启动 Codex CLI 失败：${error.message}`, sessionId: sessionId || null }),
      stop: () => {},
      setPermissionMode: async () => {
        throw new Error('本轮已结束，无法切换权限模式。')
      },
    }
  }

  const startedAt = Date.now()
  const initialPolicy = codexPolicyFor(permissionMode, allowWrite)
  let currentMode = initialPolicy.mode
  let currentSessionId = sessionId || null
  let actualModel = null
  let turnId = null
  let phase = 'init'
  let settled = false
  let stopped = false
  let rejectedByUser = false
  let awaitingPermission = false
  let lastActivity = Date.now()
  let lastError = null
  let stderrTail = ''
  let reqSeq = 0
  let blockSeq = 0

  const pending = new Map()
  const textStates = new Map()
  const toolStates = new Map()
  const pendingUserApprovals = new Map()

  let resolveDone
  const done = new Promise((resolve) => {
    resolveDone = resolve
  })

  const emit = (event) => {
    // 停止/结束后不再向外发事件，避免残留帧把已结束的消息重新标成进行中。
    if (settled) return
    lastActivity = Date.now()
    try {
      onEvent(event)
    } catch (error) {
      console.warn(`[codex] 处理事件 ${event.type} 失败：${error.message}`)
    }
  }

  const cleanup = () => {
    clearInterval(watchdog)
    for (const item of pending.values()) {
      clearTimeout(item.timer)
      try {
        item.reject(new Error('Codex CLI 已结束'))
      } catch {
        /* ignore */
      }
    }
    pending.clear()
  }

  const finish = (payload) => {
    if (settled) return
    settled = true
    cleanup()
    try {
      child.stdin?.end()
    } catch {
      /* ignore */
    }
    killTree(child)
    resolveDone({
      durationMs: Date.now() - startedAt,
      sessionId: currentSessionId,
      ...payload,
    })
  }

  const watchdog = setInterval(() => {
    if (settled) return
    const now = Date.now()
    if (now - startedAt > HARD_TIMEOUT_MS) {
      finish({ ok: false, error: '本轮执行超过 25 分钟，已终止。' })
      return
    }
    if (!awaitingPermission && now - lastActivity > IDLE_TIMEOUT_MS) {
      finish({ ok: false, error: `Codex 超过 ${Math.round(IDLE_TIMEOUT_MS / 1000)}s 无输出，已终止。` })
    }
  }, 5000)
  watchdog.unref?.()

  const send = (message) => {
    if (settled) return
    try {
      child.stdin.write(`${JSON.stringify(message)}\n`)
    } catch (error) {
      console.warn(`[codex] 写入 CLI 失败：${error.message}`)
    }
  }

  const request = (method, params, timeoutMs = RPC_TIMEOUT_MS) =>
    new Promise((resolve, reject) => {
      if (settled) {
        reject(new Error('本轮已结束'))
        return
      }
      const id = ++reqSeq
      const timer = setTimeout(() => {
        if (!pending.has(id)) return
        pending.delete(id)
        reject(new Error(`等待 ${method} 响应超时`))
      }, timeoutMs)
      timer.unref?.()
      pending.set(id, { resolve, reject, timer, method })
      send({ jsonrpc: '2.0', id, method, params })
    })

  const respondResult = (id, result) => send({ jsonrpc: '2.0', id, result })
  const respondError = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } })

  const ensureText = (itemId) => {
    let state = textStates.get(itemId)
    if (!state) {
      state = { blockId: `cx-t${++blockSeq}`, streamed: '' }
      textStates.set(itemId, state)
    }
    return state
  }

  const ensureTool = (itemId, seed = {}) => {
    let state = toolStates.get(itemId)
    if (!state) {
      state = {
        blockId: `cx-b${++blockSeq}`,
        toolId: itemId,
        name: seed.name || '工具',
        kind: seed.kind || '',
        input: seed.input || {},
        output: '',
        announced: false,
        completed: false,
      }
      toolStates.set(itemId, state)
    } else if (seed.name && state.name === '工具') {
      state.name = seed.name
    }
    return state
  }

  const announceTool = (state, force = false) => {
    if (state.announced && !force) return
    state.announced = true
    emit({
      type: 'tool',
      blockId: state.blockId,
      toolId: state.toolId,
      name: state.name || '工具',
      input: state.input || {},
      done: false,
    })
  }

  const finishTool = (state, output, isError) => {
    if (state.completed) return
    state.completed = true
    state.output = String(output ?? '').slice(0, 12_000)
    emit({
      type: 'tool-result',
      blockId: state.blockId,
      toolId: state.toolId,
      output: state.output,
      isError: Boolean(isError),
    })
  }

  const describeChanges = (changes) => {
    const names = (Array.isArray(changes) ? changes : [])
      .map((item) => String(item?.path || item?.file || item?.file_path || item?.filename || ''))
      .filter(Boolean)
    if (!names.length) return '已应用文件修改'
    return `已修改：${names.slice(0, 8).join('、')}${names.length > 8 ? ` 等 ${names.length} 个文件` : ''}`
  }

  const itemStarted = (item) => {
    if (!item || typeof item !== 'object') return
    const itemId = String(item.id || '')
    if (!itemId) return
    switch (item.type) {
      case 'agentMessage':
        ensureText(itemId)
        break
      case 'commandExecution': {
        const state = ensureTool(itemId, {
          name: 'Bash',
          kind: 'execute',
          input: {
            ...(typeof item.command === 'string' ? { command: item.command } : {}),
            ...(typeof item.cwd === 'string' && item.cwd ? { cwd: item.cwd } : {}),
          },
        })
        state.command = item.command
        state.cwd = item.cwd
        announceTool(state)
        break
      }
      case 'fileChange': {
        const state = ensureTool(itemId, { name: 'Edit', kind: 'edit', input: fileChangeSummary(item.changes) })
        state.changes = item.changes
        announceTool(state)
        break
      }
      case 'mcpToolCall': {
        const name = [item.server, item.tool].filter(Boolean).join('.') || 'MCP'
        const state = ensureTool(itemId, { name, kind: 'mcp', input: item.arguments || {} })
        announceTool(state)
        break
      }
      case 'dynamicToolCall': {
        const name = [item.namespace, item.tool].filter(Boolean).join('.') || 'Tool'
        const state = ensureTool(itemId, { name, kind: 'tool', input: item.arguments || {} })
        announceTool(state)
        break
      }
      case 'webSearch': {
        const query = item.query || item.action?.query || ''
        const state = ensureTool(itemId, { name: 'WebSearch', kind: 'search', input: query ? { query } : {} })
        announceTool(state)
        break
      }
      default:
        break
    }
  }

  const itemCompleted = (item) => {
    if (!item || typeof item !== 'object') return
    const itemId = String(item.id || '')
    if (!itemId) return
    switch (item.type) {
      case 'agentMessage': {
        const state = ensureText(itemId)
        const text = String(item.text ?? '')
        if (!state.streamed && text) {
          state.streamed = text
          emit({ type: 'text', blockId: state.blockId, text, done: false })
        } else if (text && text.startsWith(state.streamed) && text.length > state.streamed.length) {
          const rest = text.slice(state.streamed.length)
          state.streamed = text
          emit({ type: 'text', blockId: state.blockId, text: rest, done: false })
        }
        emit({ type: 'text', blockId: state.blockId, text: '', done: true })
        break
      }
      case 'commandExecution': {
        const state = ensureTool(itemId, {
          name: 'Bash',
          kind: 'execute',
          input: { ...(item.command ? { command: item.command } : {}), ...(item.cwd ? { cwd: item.cwd } : {}) },
        })
        announceTool(state)
        const output = item.aggregatedOutput || state.output || ''
        const isError =
          item.status === 'failed' ||
          item.status === 'declined' ||
          (typeof item.exitCode === 'number' && item.exitCode !== 0)
        finishTool(state, output || (typeof item.exitCode === 'number' ? `Exit Code: ${item.exitCode}` : ''), isError)
        break
      }
      case 'fileChange': {
        const state = ensureTool(itemId, { name: 'Edit', kind: 'edit', input: fileChangeSummary(item.changes) })
        announceTool(state)
        const isError = item.status === 'failed' || item.status === 'declined'
        finishTool(state, item.status === 'declined' ? '用户拒绝了文件修改。' : describeChanges(item.changes || state.changes), isError)
        break
      }
      case 'mcpToolCall': {
        const name = [item.server, item.tool].filter(Boolean).join('.') || 'MCP'
        const state = ensureTool(itemId, { name, kind: 'mcp', input: item.arguments || {} })
        announceTool(state)
        const isError = Boolean(item.error) || item.status === 'failed'
        finishTool(state, isError ? safeJson(item.error) : safeJson(item.result), isError)
        break
      }
      case 'dynamicToolCall': {
        const name = [item.namespace, item.tool].filter(Boolean).join('.') || 'Tool'
        const state = ensureTool(itemId, { name, kind: 'tool', input: item.arguments || {} })
        announceTool(state)
        const isError = item.success === false || item.status === 'failed'
        finishTool(state, contentText(item.contentItems) || (isError ? '工具调用失败' : ''), isError)
        break
      }
      case 'webSearch': {
        const state = ensureTool(itemId, { name: 'WebSearch', kind: 'search', input: { query: item.query || item.action?.query || '' } })
        announceTool(state)
        finishTool(state, safeJson(item.results ?? item.action), false)
        break
      }
      default:
        break
    }
  }

  /** 自动审批判定：full 全放行；edits 仅自动接受文件修改；ask 全部弹窗。 */
  const shouldAutoApprove = (kind) => {
    if (currentMode === 'full') return true
    if (currentMode === 'edits' && kind === 'file') return true
    return false
  }

  const resolveApproval = async (message, kind, requestInfo, protocol) => {
    if (settled) return
    const itemId = String(message.params?.itemId || message.params?.callId || requestInfo.toolCallId || '')
    if (shouldAutoApprove(kind)) {
      respondResult(message.id, protocol.allowResult)
      return
    }
    awaitingPermission = true
    let decision = 'reject'
    let cancelWait = null
    const cancelPromise = new Promise((resolve) => {
      cancelWait = resolve
    })
    pendingUserApprovals.set(String(message.id), cancelWait)
    try {
      if (typeof onPermissionRequest === 'function') {
        decision = await Promise.race([Promise.resolve(onPermissionRequest(requestInfo)), cancelPromise])
      }
    } catch (error) {
      console.warn(`[codex] 权限询问处理失败，将拒绝：${error.message}`)
    } finally {
      pendingUserApprovals.delete(String(message.id))
      awaitingPermission = false
      lastActivity = Date.now()
    }
    if (settled) return
    if (decision === 'server-resolved') {
      // Codex 已自行结束这个审批请求（例如超时/中断），通知节点收起手机上的确认窗。
      emit({ type: 'approval-dismiss', toolCallId: requestInfo.toolCallId })
      return
    }
    if (decision === 'allow') {
      respondResult(message.id, protocol.allowResult)
      return
    }
    rejectedByUser = true
    respondResult(message.id, protocol.denyResult)
    const state = itemId ? toolStates.get(itemId) : null
    if (state) {
      announceTool(state)
      finishTool(state, '已在手机上拒绝这次操作。', true)
    }
    finish({ ok: false, stopped: true, error: '你拒绝了这次操作，已停止本轮。' })
  }

  const handleServerRequest = (message) => {
    const params = message.params && typeof message.params === 'object' ? message.params : {}
    const method = message.method
    if (method === 'item/commandExecution/requestApproval') {
      const itemId = String(params.itemId || params.approvalId || '')
      const command = String(params.command || '')
      const state = itemId
        ? ensureTool(itemId, {
            name: 'Bash',
            kind: 'execute',
            input: { ...(command ? { command } : {}), ...(params.cwd ? { cwd: params.cwd } : {}) },
          })
        : null
      if (state) announceTool(state)
      const requestInfo = {
        toolCallId: itemId,
        blockId: state?.blockId || '',
        toolName: 'Bash',
        title: command || '运行命令',
        kind: 'execute',
        rawInput: {
          ...(command ? { command } : {}),
          ...(params.cwd ? { cwd: params.cwd } : {}),
          ...(params.reason ? { description: params.reason } : {}),
        },
      }
      void resolveApproval(message, 'command', requestInfo, {
        allowResult: { decision: 'accept' },
        denyResult: { decision: 'cancel' },
      })
      return
    }
    if (method === 'item/fileChange/requestApproval') {
      const itemId = String(params.itemId || '')
      const state = itemId ? ensureTool(itemId, { name: 'Edit', kind: 'edit', input: {} }) : null
      const changes = params.changes || state?.changes || []
      const rawInput = fileChangeSummary(changes, String(params.reason || ''))
      if (state) {
        state.input = rawInput
        state.kind = 'edit'
        announceTool(state, true)
      }
      const requestInfo = {
        toolCallId: itemId,
        blockId: state?.blockId || '',
        toolName: 'Edit',
        title: String(params.reason || '修改文件'),
        kind: 'edit',
        rawInput,
      }
      void resolveApproval(message, 'file', requestInfo, {
        allowResult: { decision: 'accept' },
        denyResult: { decision: 'cancel' },
      })
      return
    }
    if (method === 'applyPatchApproval') {
      const callId = String(params.callId || params.itemId || '')
      const entries = Object.entries(params.fileChanges && typeof params.fileChanges === 'object' ? params.fileChanges : {})
      const changes = entries.map(([file, change]) => ({
        path: file,
        diff: change?.unified_diff || change?.content || '',
        kind: change?.type || '',
      }))
      const state = callId ? ensureTool(callId, { name: 'Edit', kind: 'edit', input: fileChangeSummary(changes) }) : null
      if (state) announceTool(state)
      void resolveApproval(
        message,
        'file',
        {
          toolCallId: callId,
          blockId: state?.blockId || '',
          toolName: 'Edit',
          title: String(params.reason || '修改文件'),
          kind: 'edit',
          rawInput: fileChangeSummary(changes, String(params.reason || '')),
        },
        { allowResult: { decision: 'approved' }, denyResult: { decision: 'abort' } },
      )
      return
    }
    if (method === 'execCommandApproval') {
      const callId = String(params.callId || params.itemId || '')
      const command = Array.isArray(params.command) ? params.command.join(' ') : String(params.command || '')
      const state = callId ? ensureTool(callId, { name: 'Bash', kind: 'execute', input: { command } }) : null
      if (state) announceTool(state)
      void resolveApproval(
        message,
        'command',
        {
          toolCallId: callId,
          blockId: state?.blockId || '',
          toolName: 'Bash',
          title: command || '运行命令',
          kind: 'execute',
          rawInput: {
            command,
            ...(params.cwd ? { cwd: params.cwd } : {}),
            ...(params.reason ? { description: params.reason } : {}),
          },
        },
        { allowResult: { decision: 'approved' }, denyResult: { decision: 'abort' } },
      )
      return
    }
    // 暂不支持用户问答 / MCP elicitation / 动态工具回调：明确返回 JSON-RPC 错误，避免进程挂起。
    if (message.id !== undefined && message.id !== null) {
      respondError(message.id, -32601, `AgentDock 不支持处理 ${method}`)
    }
  }

  const handleNotification = (method, params) => {
    if (!params || typeof params !== 'object') return
    if (method === 'serverRequest/resolved') {
      const key = String(params.requestId ?? '')
      const cancel = pendingUserApprovals.get(key)
      if (cancel) {
        pendingUserApprovals.delete(key)
        cancel('server-resolved')
      }
      return
    }
    if (method === 'item/started') {
      itemStarted(params.item)
      return
    }
    if (method === 'item/completed') {
      itemCompleted(params.item)
      return
    }
    if (method === 'item/agentMessage/delta') {
      const itemId = String(params.itemId || '')
      const delta = String(params.delta || '')
      if (!itemId || !delta) return
      const state = ensureText(itemId)
      state.streamed += delta
      emit({ type: 'text', blockId: state.blockId, text: delta, done: false })
      return
    }
    if (method === 'item/commandExecution/outputDelta' || method === 'item/fileChange/outputDelta' || method === 'item/mcpToolCall/progress') {
      const itemId = String(params.itemId || '')
      const state = itemId ? toolStates.get(itemId) : null
      if (!state) return
      const delta = String(params.delta ?? params.message ?? '')
      if (delta) state.output = `${state.output}${delta}`.slice(-12_000)
      return
    }
    if (method === 'thread/started') {
      const threadId = params.thread?.id
      // 新建线程时 thread/started 通知可能先于 thread/start 响应到达，也要记住线程 id。
      if (threadId && !currentSessionId && (phase === 'init' || phase === 'thread')) currentSessionId = String(threadId)
      return
    }
    if (method === 'turn/started') {
      if (!turnId && params.turn?.id) turnId = String(params.turn.id)
      return
    }
    if (method === 'error') {
      const text = params.error?.message || params.message || ''
      if (text) lastError = String(text)
      return
    }
    if (method === 'turn/completed') {
      const turn = params.turn && typeof params.turn === 'object' ? params.turn : {}
      if (settled) return
      for (const state of toolStates.values()) {
        if (!state.completed) finishTool(state, state.output || '', false)
      }
      if (rejectedByUser) {
        finish({ ok: false, stopped: true, error: '你拒绝了这次操作，已停止本轮。' })
        return
      }
      if (stopped) {
        finish({ ok: false, stopped: true, error: '已停止这一轮。' })
        return
      }
      const status = String(turn.status || '')
      const durationMs = typeof turn.durationMs === 'number' ? turn.durationMs : Date.now() - startedAt
      if (status === 'completed') {
        finish({ ok: true, durationMs })
        return
      }
      if (status === 'interrupted') {
        finish({ ok: false, durationMs, error: lastError || '本轮已被中断。' })
        return
      }
      if (status === 'failed') {
        const message = turn.error?.message || lastError || 'Codex 执行失败'
        finish({ ok: false, durationMs, error: message })
        return
      }
      // 未知状态：如果带有 error 视为失败，否则仍按结束处理，避免一直没有 turn:done。
      finish({ ok: false, durationMs, error: turn.error?.message || lastError || `Codex 返回了未知的结束状态：${status || '空'}` })
    }
  }

  const handleMessage = (message) => {
    if (settled) return
    if (!message || typeof message !== 'object') return
    lastActivity = Date.now()
    if (message.method) {
      if (message.id !== undefined && message.id !== null) {
        handleServerRequest(message)
      } else {
        handleNotification(message.method, message.params)
      }
      return
    }
    if (message.id === undefined || message.id === null) return
    const entryPending = pending.get(message.id)
    if (!entryPending) return
    pending.delete(message.id)
    clearTimeout(entryPending.timer)
    if (message.error) {
      const error = new Error(message.error.message || `Codex ${entryPending.method} 失败`)
      error.data = message.error.data
      entryPending.reject(error)
    } else {
      entryPending.resolve(message.result ?? null)
    }
  }

  const parser = createJsonRpcParser(handleMessage)
  child.stdout?.on('data', (chunk) => parser.feed(chunk))
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk) => {
    stderrTail = `${stderrTail}${String(chunk)}`.slice(-4000)
  })
  child.on('error', (error) => {
    finish({ ok: false, error: `Codex 进程错误：${error.message}` })
  })
  child.on('exit', (code) => {
    if (settled) return
    if (stopped) {
      finish({ ok: false, stopped: true, error: '已停止这一轮。' })
      return
    }
    if (rejectedByUser) {
      finish({ ok: false, stopped: true, error: '你拒绝了这次操作，已停止本轮。' })
      return
    }
    const detail = stderrTail.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0, 300)
    finish({
      ok: false,
      error: detail ? `Codex 进程已退出（code ${code}）：${detail}` : `Codex 进程已退出（code ${code}）。`,
    })
  })

  const threadIdFrom = (result) =>
    result?.thread?.id || result?.threadId || result?.thread_id || result?.id || null

  const run = async () => {
    try {
      await request('initialize', {
        clientInfo: { name: 'agentdock', title: 'AgentDock', version: APP_VERSION },
        capabilities: { experimentalApi: false },
      })
      if (settled) return
      send({ jsonrpc: '2.0', method: 'initialized', params: {} })
      phase = 'thread'
      const threadPolicy = codexPolicyFor(currentMode)

      let threadResult
      if (sessionId) {
        try {
          threadResult = await request('thread/resume', {
            threadId: sessionId,
            cwd: project.path,
            approvalPolicy: threadPolicy.approvalPolicy,
            sandbox: threadPolicy.sandbox,
            approvalsReviewer: 'user',
            ...(model ? { model } : {}),
          })
        } catch (error) {
          finish({ ok: false, error: `恢复历史会话失败：${error.message}`, sessionId })
          return
        }
      } else {
        try {
          threadResult = await request('thread/start', {
            cwd: project.path,
            approvalPolicy: threadPolicy.approvalPolicy,
            sandbox: threadPolicy.sandbox,
            approvalsReviewer: 'user',
            ...(model ? { model } : {}),
          })
        } catch (error) {
          finish({ ok: false, error: `创建 Codex 会话失败：${error.message}`, sessionId: null })
          return
        }
      }
      if (settled) return
      const threadId = threadIdFrom(threadResult) || currentSessionId
      if (!threadId) {
        finish({ ok: false, error: 'Codex 没有返回会话 id。', sessionId: currentSessionId })
        return
      }
      currentSessionId = String(threadId)
      actualModel = threadResult?.model || threadResult?.thread?.model || model || null
      emit({ type: 'init', sessionId: currentSessionId, model: actualModel || model || null, cwd: project.path })
      phase = 'prompting'
      const turnPolicy = codexPolicyFor(currentMode)

      let turnResult
      try {
        turnResult = await request('turn/start', {
          threadId: currentSessionId,
          input: [{ type: 'text', text: prompt }],
          approvalPolicy: turnPolicy.approvalPolicy,
          sandboxPolicy: turnPolicy.sandboxPolicy,
          approvalsReviewer: 'user',
          ...(model ? { model } : {}),
        })
      } catch (error) {
        if (settled) return
        finish({ ok: false, error: `Codex 执行失败：${error.message}` })
        return
      }
      if (settled) return
      const startedTurnId = turnResult?.turn?.id || turnResult?.turnId || turnResult?.turn_id || turnId
      if (startedTurnId) turnId = String(startedTurnId)
      // turn/completed 之后没有额外收尾；等待通知驱动 finish。
    } catch (error) {
      if (settled) return
      finish({ ok: false, error: error.message || 'Codex 执行失败' })
    }
  }

  run().catch((error) => {
    finish({ ok: false, error: error.message || 'Codex 执行失败' })
  })

  return {
    done,
    stop: () => {
      if (settled) return
      stopped = true
      if (currentSessionId && turnId) {
        // 尽力通知 Codex 中断；随后由 finish 结束进程，避免远端继续跑。
        try {
          send({
            jsonrpc: '2.0',
            id: ++reqSeq,
            method: 'turn/interrupt',
            params: { threadId: currentSessionId, turnId },
          })
        } catch {
          /* ignore */
        }
      }
      finish({ ok: false, stopped: true, error: '已停止这一轮。' })
    },
    /**
     * 本轮进行中切换权限档位。
     * Codex app-server 不能修改运行中线程的 sandbox/approvalPolicy：
     * - 升档（ask→edits→full）：由驱动对后续审批自动放行实现；
     * - 降档（full→edits/ask、edits→ask）：明确报错，由节点回滚手机端档位，停止本轮或下一轮再生效。
     */
    setPermissionMode: async (mode) => {
      if (settled) throw new Error('本轮已结束，无法切换权限模式。')
      const nextMode = normalizePermissionMode(mode, false)
      if (nextMode === currentMode) return currentMode
      const rank = { ask: 0, edits: 1, full: 2 }
      if (phase !== 'init' && rank[nextMode] < rank[currentMode]) {
        throw new Error('Codex 当前轮次已按更高权限运行，无法中途降档；请先停止本轮，下一轮会按新档位执行。')
      }
      currentMode = nextMode
      lastActivity = Date.now()
      return currentMode
    },
  }
}

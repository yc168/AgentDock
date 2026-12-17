import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { killTree, spawnCli } from './cli.mjs'
import { normalizePermissionMode } from './permission.mjs'
import { guessToolName, permissionOptions, toolOutputText } from './acp.mjs'
import { opencodeModeForChat } from './chatMode.mjs'

/**
 * OpenCode CLI 驱动（Agent Client Protocol，`opencode acp`）。
 *
 * 与 CodeBuddy ACP 的差异：
 * - 会话与模型配置通过 session/new|load 返回的 configOptions 表达，
 *   切模型使用 `session/set_config_option { configId: 'model', value }`；
 * - 没有 CodeBuddy 风格的 `session/set_mode` 权限档位，Pocket 的三档权限由驱动在
 *   `session/request_permission` 处裁决：full 自动允许、edits 自动接受文件修改类工具、
 *   ask 全部交给手机弹窗确认；本轮中切换档位即时生效（可升可降）。
 */

export const id = 'opencode'
export const label = 'OpenCode'
export const defaultModelLabel = 'OpenCode 默认'
export const notFoundMessage =
  '桌面节点找不到 OpenCode CLI，请确认已安装并登录（opencode 在 PATH 中，或设置 CB_OPENCODE_CLI）。'

const IDLE_TIMEOUT_MS = 240_000
const HARD_TIMEOUT_MS = 25 * 60_000
const ENTRY_CACHE_MS = 5_000
const MODEL_CACHE_MS = 5 * 60_000

let cachedEntry = null
let cachedEntryAt = 0
let cachedModels = { entry: null, at: 0, models: [] }

function candidateEntries() {
  const list = []
  if (process.env.CB_OPENCODE_CLI) list.push(process.env.CB_OPENCODE_CLI)
  if (process.env.OPENCODE_BIN) list.push(process.env.OPENCODE_BIN)
  const appData = process.env.APPDATA
  const localAppData = process.env.LOCALAPPDATA
  if (appData) {
    list.push(path.join(appData, 'npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'))
    list.push(path.join(appData, 'npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.js'))
    list.push(path.join(appData, 'npm', 'opencode.cmd'))
  }
  if (localAppData) {
    list.push(path.join(localAppData, 'Programs', 'ai.opencode.desktop', 'resources', 'opencode-cli.exe'))
    list.push(path.join(localAppData, 'Programs', 'opencode', 'opencode.exe'))
    list.push(path.join(localAppData, 'Programs', 'OpenCode', 'opencode.exe'))
    list.push(path.join(localAppData, 'opencode', 'bin', 'opencode.exe'))
  }
  const home = os.homedir()
  list.push(path.join(home, '.opencode', 'bin', 'opencode.exe'))
  list.push(path.join(home, '.opencode', 'bin', 'opencode'))
  list.push(path.join(home, '.local', 'bin', 'opencode'))
  list.push(path.join(home, '.local', 'bin', 'opencode.exe'))
  list.push(path.join(home, '.npm-global', 'bin', 'opencode'))
  list.push(path.join(home, '.npm-global', 'lib', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.js'))
  list.push('/Applications/OpenCode.app/Contents/Resources/opencode-cli')
  list.push('/Applications/OpenCode.app/Contents/MacOS/opencode-cli')
  list.push('/opt/homebrew/bin/opencode')
  list.push('/usr/local/bin/opencode')
  list.push('/usr/bin/opencode')
  return list
}

function resolveFromPath() {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which'
    const result = spawnSync(cmd, ['opencode'], { encoding: 'utf8', windowsHide: true, timeout: 3000 })
    if (result.status !== 0) return null
    const first = String(result.stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean)
    return first || null
  } catch {
    return null
  }
}

export function resolveEntry(force = false) {
  const env = process.env.CB_OPENCODE_CLI || process.env.OPENCODE_BIN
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

function runCommandSync(command, args, options) {
  try {
    return spawnSync(command, args, {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
      ...options,
    })
  } catch (error) {
    return { status: -1, stdout: '', stderr: '', error }
  }
}

/** 同步调用 OpenCode CLI（历史列表/导出与模型清单用），兼容 .cmd/.bat/.js 入口。 */
export function execOpenCodeSync(args, { cwd = process.cwd(), timeout = 8000 } = {}) {
  const entry = resolveEntry()
  if (!entry) return { ok: false, stdout: '', stderr: notFoundMessage }
  let result
  if (/\.(cmd|bat)$/i.test(entry)) {
    result = runCommandSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', entry, ...args], { cwd, timeout })
  } else if (/\.(mjs|cjs|js)$/i.test(entry)) {
    result = runCommandSync(process.execPath, [entry, ...args], { cwd, timeout })
  } else {
    result = runCommandSync(entry, args, { cwd, timeout })
  }
  const stdout = String(result.stdout || '')
  const stderr = String(result.stderr || '')
  const ok = !result.error && result.status === 0
  return { ok, stdout, stderr, error: result.error }
}

export function parseModelsOutput(stdout) {
  const plain = String(stdout || '').replace(/\u001b\[[0-9;]*m/g, '')
  const models = []
  for (const raw of plain.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.:/-]+$/.test(line)) continue
    if (!models.includes(line)) models.push(line)
  }
  return models
}

/** 通过 `opencode models` 读取可用模型（带缓存）。 */
export async function listModels() {
  const entry = resolveEntry()
  if (!entry) return []
  const now = Date.now()
  if (cachedModels.entry === entry && now - cachedModels.at < MODEL_CACHE_MS) return cachedModels.models
  const result = execOpenCodeSync(['models'], { cwd: process.cwd(), timeout: 12_000 })
  if (!result.ok) {
    if (result.error || result.stderr.trim()) {
      console.warn(`[opencode] 读取模型列表失败：${String(result.error?.message || result.stderr).trim().slice(0, 300)}`)
    }
    return []
  }
  const models = parseModelsOutput(result.stdout)
  cachedModels = { entry, at: Date.now(), models }
  return models
}

function contentText(content) {
  if (content == null) return ''
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (!part || typeof part !== 'object') return ''
        if (part.type === 'text' && typeof part.text === 'string') return part.text
        if (typeof part.text === 'string' && part.type !== 'reasoning') return part.text
        if (part.content) return contentText(part.content)
        if (typeof part.content === 'string') return part.content
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  if (typeof content === 'object' && typeof content.text === 'string') return content.text
  try {
    return JSON.stringify(content)
  } catch {
    return String(content)
  }
}

function modelFromConfigOptions(configOptions) {
  if (!Array.isArray(configOptions)) return null
  const modelOption = configOptions.find((item) => item && item.id === 'model')
  return typeof modelOption?.currentValue === 'string' && modelOption.currentValue ? modelOption.currentValue : null
}

/** 判断 ACP 权限请求是否属于“文件修改”类工具（自动接受编辑模式免弹窗）。只看明确的文件操作 kind，不猜标题/工具名。 */
export function isFileEditRequest(request) {
  const kind = String(request?.kind || '').trim().toLowerCase()
  return ['edit', 'delete', 'move', 'write', 'patch', 'apply_patch', 'file_change'].includes(kind)
}

export function shouldAutoAllow(mode, request) {
  const normalized = normalizePermissionMode(mode, false)
  if (normalized === 'full') return true
  if (normalized === 'edits' && isFileEditRequest(request)) return true
  return false
}

function stripJsonComments(text) {
  let cleaned = ''
  let inString = false
  let escaped = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    const next = text[index + 1]
    if (inString) {
      cleaned += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      cleaned += char
      continue
    }
    if (char === '/' && next === '/') {
      while (index < text.length && text[index] !== '\n') index += 1
      cleaned += '\n'
      continue
    }
    if (char === '/' && next === '*') {
      index += 2
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) index += 1
      index += 1
      continue
    }
    cleaned += char
  }
  // 去掉对象/数组尾逗号（只在字符串外处理，避免改坏配置里的正则或文本）
  let out = ''
  inString = false
  escaped = false
  for (let index = 0; index < cleaned.length; index += 1) {
    const char = cleaned[index]
    if (inString) {
      out += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      out += char
      continue
    }
    if (char === ',') {
      let look = index + 1
      while (look < cleaned.length && /\s/.test(cleaned[look])) look += 1
      if (cleaned[look] === '}' || cleaned[look] === ']') continue
    }
    out += char
  }
  return out
}

function readJsonc(file) {
  try {
    if (!existsSync(file)) return null
    const parsed = JSON.parse(stripJsonComments(readFileSync(file, 'utf8')))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch (error) {
    console.warn(`[opencode] 读取配置 ${file} 失败：${error.message}`)
    return null
  }
}

function validRules(value) {
  if (!Array.isArray(value)) return []
  return value
    .filter(
      (rule) =>
        rule &&
        typeof rule === 'object' &&
        typeof rule.action === 'string' &&
        typeof rule.resource === 'string' &&
        ['allow', 'deny', 'ask'].includes(rule.effect),
    )
    .map((rule) => ({ action: rule.action, resource: rule.resource, effect: rule.effect }))
}

function legacyPermissionRules(permission) {
  if (!permission || typeof permission !== 'object' || Array.isArray(permission)) return []
  const actionMap = { bash: 'shell', edit: 'edit', read: 'read', webfetch: 'webfetch', external_directory: 'external_directory' }
  const rules = []
  for (const [name, value] of Object.entries(permission)) {
    const action = actionMap[name] || name
    if (typeof value === 'string' && ['allow', 'deny', 'ask'].includes(value)) {
      rules.push({ action, resource: '*', effect: value })
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [resource, effect] of Object.entries(value)) {
        if (typeof effect === 'string' && ['allow', 'deny', 'ask'].includes(effect)) {
          rules.push({ action, resource, effect })
        }
      }
    }
  }
  return rules
}

/**
 * 用户已有的 OpenCode 权限规则（global + 项目逐级 + 已有 OPENCODE_CONFIG_CONTENT），按加载优先级返回。
 * Pocket 的 ask 规则放在它们之前，确保用户显式配置的 allow/deny 仍然最后命中、不会被覆盖。
 */
export function collectUserPermissionRules(cwd) {
  const home = os.homedir()
  const configHome = process.env.XDG_CONFIG_HOME || path.join(home, '.config')
  const files = []
  for (const name of ['opencode.json', 'opencode.jsonc']) files.push(path.join(configHome, 'opencode', name))
  const root = path.resolve(cwd || process.cwd())
  const dirs = []
  let cursor = root
  for (;;) {
    dirs.unshift(cursor)
    const parent = path.dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  // 与 OpenCode 配置发现顺序一致：全局 → 逐级 direct opencode.json(c) → 逐级 .opencode/opencode.json(c)。
  for (const dir of dirs) {
    for (const name of ['opencode.json', 'opencode.jsonc']) files.push(path.join(dir, name))
  }
  for (const dir of dirs) {
    for (const name of ['opencode.json', 'opencode.jsonc']) files.push(path.join(dir, '.opencode', name))
  }
  const rules = []
  const seen = new Set()
  for (const file of files) {
    const key = process.platform === 'win32' ? file.toLowerCase() : file
    if (seen.has(key)) continue
    seen.add(key)
    const config = readJsonc(file)
    if (!config) continue
    rules.push(...validRules(config.permissions), ...legacyPermissionRules(config.permission))
  }
  const existing = process.env.OPENCODE_CONFIG_CONTENT
  if (existing) {
    try {
      const parsed = JSON.parse(existing)
      if (parsed && typeof parsed === 'object') {
        rules.push(...validRules(parsed.permissions), ...legacyPermissionRules(parsed.permission))
      }
    } catch {
      /* 忽略无法解析的外部内容 */
    }
  }
  return rules
}

/** 为 `opencode acp` 子进程构造 OPENCODE_CONFIG_CONTENT：Pocket ask 规则在前，用户规则在后（最后命中）。 */
export function buildChildConfigContent(cwd) {
  const askRules = [
    { action: 'shell', resource: '*', effect: 'ask' },
    { action: 'edit', resource: '*', effect: 'ask' },
    { action: 'external_directory', resource: '*', effect: 'ask' },
  ]
  const userRules = collectUserPermissionRules(cwd)
  let existing = {}
  if (process.env.OPENCODE_CONFIG_CONTENT) {
    try {
      const parsed = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) existing = parsed
    } catch {
      /* 忽略无法解析的外部内容 */
    }
  }
  // 保留用户 OPENCODE_CONFIG_CONTENT 的其它字段（providers/agents 等），权限合并为 ask 在前、用户规则在后。
  const content = { ...existing, permissions: [...askRules, ...userRules] }
  delete content.permission
  return JSON.stringify(content)
}

export function runTurn({ project, prompt, sessionId, allowWrite, permissionMode, chatMode = 'execute', model, onEvent, onPermissionRequest }) {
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
    child = spawnCli(entry, ['acp'], project.path, {
      OPENCODE_CONFIG_CONTENT: buildChildConfigContent(project.path),
    })
  } catch (error) {
    return {
      done: Promise.resolve({ ok: false, error: `启动 OpenCode CLI 失败：${error.message}`, sessionId: sessionId || null }),
      stop: () => {},
      setPermissionMode: async () => {
        throw new Error('本轮已结束，无法切换权限模式。')
      },
    }
  }

  const startedAt = Date.now()
  let currentMode = normalizePermissionMode(permissionMode, allowWrite)
  let phase = 'init'
  let settled = false
  let stopped = false
  let rejectedByUser = false
  let awaitingPermission = false
  let lastActivity = Date.now()
  let currentSessionId = sessionId || null
  let actualModel = model || null
  let reqSeq = 0
  let seq = 0

  const pending = new Map()
  const toolStates = new Map()
  const textBlocks = new Map()

  let resolveDone
  const done = new Promise((resolve) => {
    resolveDone = resolve
  })

  const cleanup = () => {
    clearInterval(watchdog)
    for (const item of pending.values()) {
      if (item.timer) clearTimeout(item.timer)
      try {
        item.reject(new Error('OpenCode CLI 已结束'))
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

  const emit = (event) => {
    if (settled) return
    lastActivity = Date.now()
    try {
      onEvent(event)
    } catch (error) {
      console.warn(`[opencode] 处理事件 ${event.type} 失败：${error.message}`)
    }
  }

  const watchdog = setInterval(() => {
    if (settled) return
    const now = Date.now()
    if (now - startedAt > HARD_TIMEOUT_MS) {
      finish({ ok: false, error: '本轮执行超过 25 分钟，已终止。' })
      return
    }
    if (!awaitingPermission && now - lastActivity > IDLE_TIMEOUT_MS) {
      finish({ ok: false, error: `OpenCode 超过 ${Math.round(IDLE_TIMEOUT_MS / 1000)}s 无输出，已终止。` })
    }
  }, 5000)
  watchdog.unref?.()

  const send = (message) => {
    if (settled) return
    try {
      child.stdin.write(`${JSON.stringify(message)}\n`)
    } catch (error) {
      console.warn(`[opencode] 写入 CLI 失败：${error.message}`)
    }
  }

  /** timeoutMs<=0 表示不设单请求超时，由整轮空闲/硬超时看门狗兜底（用于 session/prompt 长回合）。 */
  const request = (method, params, timeoutMs = 30_000) =>
    new Promise((resolve, reject) => {
      if (settled) {
        reject(new Error('本轮已结束'))
        return
      }
      const id = ++reqSeq
      let timer = null
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          if (!pending.has(id)) return
          pending.delete(id)
          reject(new Error(`等待 ${method} 响应超时`))
        }, timeoutMs)
        timer.unref?.()
      }
      pending.set(id, { resolve, reject, timer, method })
      send({ jsonrpc: '2.0', id, method, params })
    })

  const ensureTool = (update) => {
    const toolCallId = String(update?.toolCallId || '')
    if (!toolCallId) return null
    let state = toolStates.get(toolCallId)
    if (!state) {
      state = { blockId: `b${++seq}`, toolId: toolCallId, name: '', input: {}, kind: '', announced: false }
      toolStates.set(toolCallId, state)
    }
    return state
  }

  const toolChanged = (state, update) => {
    let changed = false
    const nextName = guessToolName(update)
    if (nextName && nextName !== '工具' && nextName !== state.name) {
      state.name = nextName
      changed = true
    }
    if (!state.name) state.name = nextName || '工具'
    const nextKind = String(update?.kind || '')
    if (nextKind && nextKind !== state.kind) {
      state.kind = nextKind
      changed = true
    }
    const raw = update?.rawInput
    if (raw && typeof raw === 'object' && Object.keys(raw).length) {
      const next = JSON.stringify(raw)
      if (next !== JSON.stringify(state.input)) {
        state.input = raw
        changed = true
      }
    }
    return changed
  }

  const announceTool = (state, doneFlag = false) => {
    if (!state?.announced && !doneFlag) state.announced = true
    emit({
      type: 'tool',
      blockId: state.blockId,
      toolId: state.toolId,
      name: state.name || '工具',
      input: state.input || {},
      done: doneFlag,
    })
  }

  const openCodeToolOutput = (update) => {
    // OpenCode ACP 的 tool_call_update 把真实输出放在 content:[{type:'content', content:{type:'text', text}}]，
    // rawOutput 往往只是 {metadata:{status,exit}}；优先取 content，再退回 rawOutput。
    const parts = []
    const content = update?.content
    if (typeof content === 'string') {
      parts.push(content)
    } else if (Array.isArray(content)) {
      for (const part of content) {
        if (typeof part === 'string') parts.push(part)
        else if (part && typeof part === 'object') {
          if (typeof part.text === 'string') parts.push(part.text)
          else if (part.content) parts.push(contentText(part.content))
        }
      }
    } else if (content && typeof content === 'object') {
      parts.push(contentText(content))
    }
    const fromContent = parts.map((item) => String(item || '').trim()).filter(Boolean).join('\n')
    return (fromContent || toolOutputText(update) || '').slice(0, 12_000)
  }

  const handleToolUpdate = (update) => {
    const state = ensureTool(update)
    if (!state) return
    const changed = toolChanged(state, update)
    const status = String(update.status || '')
    if (!state.announced || changed) announceTool(state)
    if (status === 'completed' || status === 'failed' || status === 'error') {
      const output = openCodeToolOutput(update)
      emit({
        type: 'tool-result',
        blockId: state.blockId,
        toolId: state.toolId,
        output,
        isError: status !== 'completed',
      })
    }
  }

  const handlePermission = async (message) => {
    const params = message.params || {}
    const toolCall = params.toolCall || {}
    const state = ensureTool(toolCall)
    if (state) {
      toolChanged(state, toolCall)
      announceTool(state)
    }
    const { allowOptionId, rejectOptionId } = permissionOptions(params.options)
    const requestInfo = {
      toolCallId: String(toolCall.toolCallId || ''),
      blockId: state?.blockId || '',
      toolName: state?.name || guessToolName(toolCall),
      title: String(toolCall.title || ''),
      kind: String(toolCall.kind || state?.kind || ''),
      rawInput: state?.input || toolCall.rawInput || {},
      allowOptionId,
      rejectOptionId,
    }

    const autoAllow = shouldAutoAllow(currentMode, requestInfo)
    let allowed = autoAllow
    if (!autoAllow) {
      awaitingPermission = true
      let decision = 'reject'
      try {
        if (typeof onPermissionRequest === 'function') decision = await onPermissionRequest(requestInfo)
      } catch (error) {
        console.warn(`[opencode] 权限询问处理失败，将拒绝：${error.message}`)
      }
      awaitingPermission = false
      lastActivity = Date.now()
      if (settled) return
      allowed = decision === 'allow'
    }
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        outcome: { outcome: 'selected', optionId: allowed ? allowOptionId : rejectOptionId },
      },
    })
    if (!allowed) {
      rejectedByUser = true
      if (state) {
        emit({
          type: 'tool-result',
          blockId: state.blockId,
          toolId: state.toolId,
          output: '已在手机上拒绝这次操作。',
          isError: true,
        })
      }
      finish({ ok: false, stopped: true, error: '你拒绝了这次操作，已停止本轮。' })
    }
  }

  const handleUpdate = (message) => {
    if (phase !== 'prompting') return
    const update = message.params?.update
    if (!update) return
    const kind = update.sessionUpdate
    if (kind === 'agent_message_chunk') {
      const text = contentText(update.content)
      if (!text) return
      const messageId = String(update.messageId || 'main')
      let blockId = textBlocks.get(messageId)
      if (!blockId) {
        blockId = `t${++seq}`
        textBlocks.set(messageId, blockId)
      }
      emit({ type: 'text', blockId, text, done: false })
      return
    }
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      handleToolUpdate(update)
    }
  }

  const handleMessage = (message) => {
    if (settled) return
    if (!message || typeof message !== 'object') return
    lastActivity = Date.now()
    if (message.method) {
      if (message.method === 'session/request_permission') {
        handlePermission(message).catch((error) => console.warn(`[opencode] 权限请求失败：${error.message}`))
      } else if (message.method === 'session/update') {
        handleUpdate(message)
      } else if (message.id !== undefined && message.id !== null) {
        // 未支持的 Agent 主动请求明确返回 JSON-RPC 错误，避免 OpenCode 一直等待响应。
        send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `AgentDock 不支持处理 ${message.method}` } })
      }
      return
    }
    if (message.id === undefined || message.id === null) return
    const entryPending = pending.get(message.id)
    if (!entryPending) return
    pending.delete(message.id)
    if (entryPending.timer) clearTimeout(entryPending.timer)
    if (message.error) {
      const error = new Error(message.error.message || `OpenCode ${entryPending.method} 失败`)
      error.data = message.error.data
      entryPending.reject(error)
    } else {
      entryPending.resolve(message.result ?? null)
    }
  }

  let buffer = ''
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk) => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (!line) continue
      let message
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      handleMessage(message)
    }
  })
  let stderrTail = ''
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk) => {
    stderrTail = `${stderrTail}${String(chunk)}`.slice(-4000)
  })
  child.on('error', (error) => {
    finish({ ok: false, error: `OpenCode 进程错误：${error.message}` })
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
      error: detail ? `OpenCode 进程已退出（code ${code}）：${detail}` : `OpenCode 进程已退出（code ${code}）。`,
    })
  })

  const run = async () => {
    try {
      await request('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      })
      if (settled) return
      send({ jsonrpc: '2.0', method: 'initialized', params: {} })

      let sessionResult
      if (sessionId) {
        try {
          sessionResult = await request('session/load', { sessionId, cwd: project.path, mcpServers: [] }, 60_000)
        } catch (error) {
          finish({ ok: false, error: `恢复历史会话失败：${error.message}`, sessionId })
          return
        }
      } else {
        try {
          sessionResult = await request('session/new', { cwd: project.path, mcpServers: [] })
        } catch (error) {
          finish({ ok: false, error: `创建 OpenCode 会话失败：${error.message}`, sessionId: null })
          return
        }
      }
      if (settled) return
      currentSessionId = String(sessionResult?.sessionId || currentSessionId || '')
      if (!currentSessionId) {
        finish({ ok: false, error: 'OpenCode 没有返回会话 id。', sessionId: null })
        return
      }
      actualModel = modelFromConfigOptions(sessionResult?.configOptions) || actualModel || model || null

      if (model) {
        try {
          const optionResult = await request('session/set_config_option', {
            sessionId: currentSessionId,
            configId: 'model',
            value: model,
          })
          actualModel = modelFromConfigOptions(optionResult?.configOptions) || model
        } catch (error) {
          finish({ ok: false, error: `切换模型失败：${error.message}`, sessionId: currentSessionId })
          return
        }
      }
      if (settled) return

      // 对话三模式：OpenCode 的 ACP 用 mode 配置项（build / plan）。
      const modeOption = (sessionResult?.configOptions || []).find((item) => item && item.id === 'mode')
      if (modeOption) {
        const available = (modeOption.options || []).map((item) => item && item.value).filter(Boolean)
        const wantedMode = opencodeModeForChat(chatMode, String(modeOption.currentValue || 'build'), available)
        if (wantedMode && wantedMode !== modeOption.currentValue) {
          try {
            await request('session/set_config_option', {
              sessionId: currentSessionId,
              configId: 'mode',
              value: wantedMode,
            })
          } catch (error) {
            finish({ ok: false, error: `切换对话模式失败：${error.message}`, sessionId: currentSessionId })
            return
          }
        }
      } else if (chatMode !== 'execute') {
        console.warn('[opencode] 当前 CLI 没有 mode 配置项，计划/问答模式只靠提示词约束。')
      }
      if (settled) return

      emit({ type: 'init', sessionId: currentSessionId, model: actualModel || model || null, cwd: project.path })
      phase = 'prompting'
      let promptResult
      try {
        promptResult = await request(
          'session/prompt',
          {
            sessionId: currentSessionId,
            prompt: [{ type: 'text', text: prompt }],
          },
          0,
        )
      } catch (error) {
        if (settled) return
        if (rejectedByUser) {
          finish({ ok: false, stopped: true, error: '你拒绝了这次操作，已停止本轮。', sessionId: currentSessionId })
        } else {
          finish({ ok: false, error: error.message || 'OpenCode 执行失败', sessionId: currentSessionId })
        }
        return
      }
      if (settled) return
      phase = 'done'
      if (rejectedByUser) {
        finish({ ok: false, stopped: true, error: '你拒绝了这次操作，已停止本轮。', sessionId: currentSessionId })
        return
      }
      if (promptResult?.stopReason === 'cancelled') {
        finish({ ok: false, error: 'OpenCode 取消了这一轮。', sessionId: currentSessionId })
        return
      }
      finish({ ok: true, sessionId: currentSessionId })
    } catch (error) {
      if (settled) return
      finish({ ok: false, error: error.message || 'OpenCode 执行失败', sessionId: currentSessionId })
    }
  }

  run().catch((error) => {
    finish({ ok: false, error: error.message || 'OpenCode 执行失败' })
  })

  return {
    done,
    stop: () => {
      if (settled) return
      stopped = true
      // 先按 ACP 规范通知 CLI 取消这一轮，再结束进程；后台服务不会继续跑。
      if (currentSessionId) send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: currentSessionId } })
      finish({ ok: false, stopped: true, error: '已停止这一轮。', sessionId: currentSessionId })
    },
    /** 本轮中切换权限档位：OpenCode 的审批由驱动逐次裁决，升降档都会对后续请求即时生效。 */
    setPermissionMode: async (mode) => {
      if (settled) throw new Error('本轮已结束，无法切换权限模式。')
      currentMode = normalizePermissionMode(mode, false)
      lastActivity = Date.now()
      return currentMode
    },
  }
}

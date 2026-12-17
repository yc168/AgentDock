import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

/**
 * CodeBuddy CLI 驱动。
 * 每次对话轮次启动一个 `codebuddy -p` 进程，读取 NDJSON 流并翻译成
 * 与传输层无关的事件（text / tool / result），由 server.mjs 推给手机。
 */

const IDLE_TIMEOUT_MS = 240_000
const HARD_TIMEOUT_MS = 25 * 60_000

let cachedEntry = null
let cachedModels = null

function candidateEntries() {
  const list = []
  if (process.env.CB_CLI) list.push(process.env.CB_CLI)
  const appData = process.env.APPDATA
  if (appData) {
    list.push(path.join(appData, 'npm', 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy'))
    list.push(path.join(appData, 'npm', 'codebuddy.cmd'))
  }
  list.push(path.join(homedir(), '.npm-global', 'lib', 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy'))
  list.push('/usr/local/lib/node_modules/@tencent-ai/codebuddy-code/bin/codebuddy')
  list.push('/opt/homebrew/lib/node_modules/@tencent-ai/codebuddy-code/bin/codebuddy')
  return list
}

function resolveFromPath() {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which'
    const out = execFileSync(cmd, ['codebuddy'], { encoding: 'utf8', windowsHide: true, timeout: 4000 })
    const first = out.split(/\r?\n/).map((line) => line.trim()).find(Boolean)
    return first || null
  } catch {
    return null
  }
}

export function resolveCliEntry() {
  if (cachedEntry) return cachedEntry
  for (const file of candidateEntries()) {
    if (file && existsSync(file)) {
      cachedEntry = file
      return file
    }
  }
  const fromPath = resolveFromPath()
  if (fromPath) {
    cachedEntry = fromPath
    return fromPath
  }
  return null
}

export function parseModelsFromHelp(output) {
  const plain = String(output ?? '').replace(/\u001b\[[0-9;]*m/g, '')
  const match = plain.match(/--model\s+<model>[\s\S]*?Currently supported:\s*\(([^)]*)\)/i)
  return match?.[1].split(',').map((model) => model.trim()).filter(Boolean) ?? []
}

export function getSupportedModels() {
  if (cachedModels) return cachedModels
  const entry = resolveCliEntry()
  if (!entry) {
    cachedModels = []
    return cachedModels
  }

  try {
    let output
    if (/\.(cmd|bat)$/i.test(entry)) {
      output = execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', entry, '--help'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10_000,
        maxBuffer: 2 * 1024 * 1024,
      })
    } else if (/\.(mjs|cjs|js)$/i.test(entry) || isNodeScript(entry)) {
      output = execFileSync(process.execPath, [entry, '--help'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10_000,
        maxBuffer: 2 * 1024 * 1024,
      })
    } else {
      output = execFileSync(entry, ['--help'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10_000,
        maxBuffer: 2 * 1024 * 1024,
      })
    }

    const models = parseModelsFromHelp(output)
    if (models?.length) {
      cachedModels = [...new Set(models)]
      return cachedModels
    }
    console.warn('[cli] 无法从 --help 解析模型列表；不展示未确认的模型选项。')
  } catch (error) {
    console.warn(`[cli] 读取 CLI 模型列表失败；不展示未确认的模型选项：${error.message}`)
  }

  cachedModels = []
  return cachedModels
}

function isNodeScript(file) {
  try {
    return /^#!.*\bnode\b/.test(readFileSync(file, 'utf8').slice(0, 120))
  } catch {
    return false
  }
}

export function spawnCli(entry, args, cwd, extraEnv = null) {
  const env = extraEnv ? { ...process.env, ...extraEnv } : process.env
  if (/\.(cmd|bat)$/i.test(entry)) {
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', entry, ...args], {
      cwd,
      windowsHide: true,
      windowsVerbatimArguments: false,
      env,
    })
  }
  if (/\.(mjs|cjs|js)$/i.test(entry) || isNodeScript(entry)) {
    return spawn(process.execPath, [entry, ...args], { cwd, windowsHide: true, env })
  }
  return spawn(entry, args, { cwd, windowsHide: true, env })
}

export function killTree(child) {
  if (!child || child.killed || child.exitCode !== null) return
  if (process.platform === 'win32' && child.pid) {
    try {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      return
    } catch {
      /* fall through */
    }
  }
  try {
    child.kill('SIGTERM')
  } catch {
    /* ignore */
  }
}

function textOf(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part.text === 'string') return part.text
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  if (content == null) return ''
  try {
    return JSON.stringify(content)
  } catch {
    return String(content)
  }
}

export function buildModelArgs(model) {
  return typeof model === 'string' && model.trim() ? ['--model', model] : []
}

/**
 * 执行一轮对话，返回 { done, stop }。
 * onEvent 会收到：
 *   { type: 'init', sessionId, model, cwd }
 *   { type: 'text', blockId, text, done? }
 *   { type: 'tool', blockId, toolId, name, input?, done?, index? }
 *   { type: 'tool-result', toolId, output, isError }
 *   { type: 'result', ok, text, durationMs, sessionId, error? }
 */
export function runTurn({ project, prompt, sessionId, allowWrite, model, onEvent }) {
  const entry = resolveCliEntry()
  if (!entry) {
    return {
      done: Promise.resolve({ ok: false, error: '找不到 CodeBuddy CLI，请确认已全局安装并登录。' }),
      stop: () => {},
    }
  }

  const args = [
    '-p',
    prompt,
    ...buildModelArgs(model),
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--permission-mode',
    allowWrite ? 'acceptEdits' : 'default',
  ]
  if (sessionId) args.push('--resume', sessionId)

  let child
  try {
    child = spawnCli(entry, args, project.path)
  } catch (error) {
    return {
      done: Promise.resolve({ ok: false, error: `启动 CLI 失败：${error.message}` }),
      stop: () => {},
    }
  }

  let settled = false
  let stopped = false
  let sawResult = false
  let sawStream = false
  let stderr = ''
  let stdoutTail = ''
  let lastActivity = Date.now()
  let resolveDone
  const done = new Promise((resolve) => {
    resolveDone = resolve
  })

  const blocks = new Map()
  const indexMap = new Map()
  const toolIds = new Map()
  const toolJson = new Map()
  let seq = 0
  let streamSessionId = sessionId || null
  let resultPayload = null

  const emit = (event) => {
    lastActivity = Date.now()
    try {
      onEvent(event)
    } catch (error) {
      // 客户端断开或渲染错误不应影响 CLI 进程，但要在终端留下线索。
      console.warn(`[cli] 处理事件 ${event.type} 失败：${error.message}`)
    }
  }

  const finish = (payload) => {
    if (settled) return
    settled = true
    clearInterval(watchdog)
    if (child && child.exitCode === null) killTree(child)
    resolveDone(payload)
  }

  const watchdog = setInterval(() => {
    const idle = Date.now() - lastActivity
    if (idle > IDLE_TIMEOUT_MS) {
      emit({ type: 'tool-result', toolId: 'system', output: `CLI 超过 ${Math.round(IDLE_TIMEOUT_MS / 1000)}s 无输出，已终止。`, isError: true })
      finish({ ok: false, error: 'CLI 长时间无响应，已终止这一轮。', sessionId: streamSessionId })
    } else if (idle > HARD_TIMEOUT_MS) {
      finish({ ok: false, error: '本轮执行超过 25 分钟，已终止。', sessionId: streamSessionId })
    }
  }, 5000)

  const startBlock = (kind, name, index) => {
    seq += 1
    const blockId = `b${seq}`
    blocks.set(blockId, { kind, name })
    if (typeof index === 'number') indexMap.set(index, blockId)
    return blockId
  }

  const handle = (line) => {
    if (settled) return
    if (!line.trim()) return
    lastActivity = Date.now()
    let event
    try {
      event = JSON.parse(line)
    } catch {
      return
    }

    if (event.type === 'system' && event.subtype === 'init') {
      if (event.session_id) streamSessionId = event.session_id
      emit({ type: 'init', sessionId: event.session_id, model: event.model, cwd: event.cwd })
      return
    }

    if (event.type === 'stream_event' && event.event) {
      sawStream = true
      const inner = event.event
      if (inner.type === 'content_block_start') {
        const block = inner.content_block || {}
        if (block.type === 'text') {
          const blockId = startBlock('text', null, inner.index)
          emit({ type: 'text', blockId, text: '', done: false, index: inner.index })
        } else if (block.type === 'tool_use') {
          const blockId = startBlock('tool', block.name, inner.index)
          toolIds.set(block.id, blockId)
          emit({ type: 'tool', blockId, toolId: block.id, name: block.name, input: block.input ?? {}, done: false })
        }
        return
      }
      if (inner.type === 'content_block_delta' && inner.delta) {
        const delta = inner.delta
        if (delta.type === 'text_delta' && typeof delta.text === 'string') {
          const blockId = indexMap.get(inner.index)
          if (blockId) emit({ type: 'text', blockId, text: delta.text, done: false })
        } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          toolJson.set(inner.index, `${toolJson.get(inner.index) ?? ''}${delta.partial_json}`)
        }
        return
      }
      if (inner.type === 'content_block_stop') {
        const blockId = indexMap.get(inner.index)
        if (blockId && blocks.get(blockId)?.kind === 'tool') {
          blocks.get(blockId).stopped = true
          const toolId = [...toolIds.entries()].find(([, value]) => value === blockId)?.[0]
          let input = {}
          const raw = toolJson.get(inner.index)
          if (raw) {
            try {
              input = JSON.parse(raw)
            } catch {
              input = { _raw: raw.slice(0, 4000) }
            }
          }
          emit({ type: 'tool', blockId, toolId, name: blocks.get(blockId).name, input, done: true })
        }
        return
      }
      return
    }

    if (event.type === 'assistant' && event.message?.content && !sawStream) {
      for (const part of event.message.content) {
        if (part.type === 'text' && part.text) {
          const blockId = startBlock('text')
          emit({ type: 'text', blockId, text: part.text, done: true })
        } else if (part.type === 'tool_use') {
          const blockId = startBlock('tool', part.name)
          toolIds.set(part.id, blockId)
          emit({ type: 'tool', blockId, toolId: part.id, name: part.name, input: part.input ?? {}, done: true })
        }
      }
      return
    }

    if (event.type === 'user' && event.message?.content) {
      for (const part of event.message.content) {
        if (part.type !== 'tool_result') continue
        const blockId = toolIds.get(part.tool_use_id)
        emit({
          type: 'tool-result',
          blockId: blockId ?? null,
          toolId: part.tool_use_id,
          output: textOf(part.content),
          isError: Boolean(part.is_error),
        })
      }
      return
    }

    if (event.type === 'result') {
      sawResult = true
      if (event.session_id) streamSessionId = event.session_id
      resultPayload = {
        ok: !event.is_error && event.subtype === 'success',
        text: typeof event.result === 'string' ? event.result : '',
        durationMs: typeof event.duration_ms === 'number' ? event.duration_ms : null,
        sessionId: streamSessionId,
        error: event.is_error ? textOf(event.result) || `CLI 返回 ${event.subtype}` : undefined,
        subtype: event.subtype,
      }
      return
    }
  }

  let buffer = ''
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk) => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      stdoutTail = `${stdoutTail}${line}\n`.slice(-4000)
      handle(line)
    }
  })

  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk) => {
    stderr = `${stderr}${chunk}`.slice(-6000)
    lastActivity = Date.now()
  })

  child.on('error', (error) => {
    finish({ ok: false, error: `CLI 启动失败：${error.message}`, sessionId: streamSessionId })
  })

  child.on('close', (code) => {
    if (buffer.trim()) handle(buffer)
    if (resultPayload) {
      finish({ ...resultPayload, code })
      return
    }
    const detail = stderr.trim() || stdoutTail.trim() || ''
    const message = stopped
      ? '已停止这一轮。'
      : code === 0
        ? sawStream
          ? 'CLI 已结束，但没有返回最终结果。'
          : 'CLI 没有返回任何内容，请确认登录状态与模型。'
        : `CLI 退出码 ${code}${detail ? `：${detail.split(/\r?\n/).slice(-4).join(' ').slice(0, 600)}` : ''}`
    finish({ ok: false, error: message, sessionId: streamSessionId, code })
  })

  return {
    done,
    stop() {
      stopped = true
      finish({ ok: false, stopped: true, error: '已停止这一轮。', sessionId: streamSessionId })
    },
    hasResult() {
      return sawResult
    },
    getStderr() {
      return stderr
    },
  }
}

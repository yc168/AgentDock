import { resolveCliEntry, spawnCli, killTree } from './cli.mjs'
import { acpModeFor, normalizePermissionMode } from './permission.mjs'
import { acpModeForChat } from './chatMode.mjs'

/**
 * ACP（Agent Client Protocol）方式的 CLI 驱动。
 *
 * 每轮启动一个 `codebuddy --acp` 进程：
 *   initialize → session/new（新会话）或 session/load（续聊）→ session/set_model
 *   → session/set_mode（default=每次询问 / acceptEdits=自动接受编辑）→ session/prompt
 *
 * 当 CLI 通过 `session/request_permission` 请求权限时，交给 onPermissionRequest 决定：
 * 手机端「允许一次」返回 'allow'，「拒绝」返回 'reject'，然后把结果回传给 CLI 继续/中止。
 */

const IDLE_TIMEOUT_MS = 240_000
const HARD_TIMEOUT_MS = 25 * 60_000

function contentText(content) {
  if (content == null) return ''
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (!part || typeof part !== 'object') return ''
        if (part.type === 'text' && typeof part.text === 'string') return part.text
        if (part.content) return contentText(part.content)
        if (part.type === 'content' && typeof part.text === 'string') return part.text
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

export function permissionOptions(options) {
  const list = Array.isArray(options) ? options : []
  const allow =
    list.find((item) => item?.kind === 'allow_once') ??
    list.find((item) => item?.kind === 'allow_always') ??
    list.find((item) => /allow/i.test(`${item?.kind || ''} ${item?.optionId || ''}`))
  const reject =
    list.find((item) => item?.kind === 'reject_once') ??
    list.find((item) => /reject/i.test(`${item?.kind || ''} ${item?.optionId || ''}`))
  return {
    allowOptionId: allow?.optionId ?? 'allow',
    rejectOptionId: reject?.optionId ?? 'reject',
  }
}

export function guessToolName(update) {
  const meta = update?._meta?.['codebuddy.ai/toolName']
  if (typeof meta === 'string' && meta) return meta
  const kind = String(update?.kind || '')
  if (kind === 'execute') return 'Bash'
  if (kind === 'edit') return 'Edit'
  if (kind === 'read') return 'Read'
  if (kind === 'search') return 'Grep'
  if (kind === 'fetch') return 'WebFetch'
  const title = String(update?.title || '').trim()
  if (title) return title.split(/\s+/)[0].slice(0, 40)
  return '工具'
}

export function toolOutputText(update) {
  return contentText(update?.rawOutput) || contentText(update?.content) || ''
}

export function runTurn({ project, prompt, sessionId, allowWrite, permissionMode, chatMode = 'execute', model, onEvent, onPermissionRequest }) {
  const entry = resolveCliEntry()
  if (!entry) {
    return {
      done: Promise.resolve({ ok: false, error: '找不到 CodeBuddy CLI，请确认已全局安装并登录。' }),
      stop: () => {},
    }
  }

  let child
  try {
    child = spawnCli(entry, ['--acp'], project.path)
  } catch (error) {
    return {
      done: Promise.resolve({ ok: false, error: `启动 CLI 失败：${error.message}` }),
      stop: () => {},
    }
  }

  const startedAt = Date.now()
  let settled = false
  let stopped = false
  let rejectedByUser = false
  let awaitingPermission = false
  let lastActivity = Date.now()
  let stderrTail = ''
  let nonJsonWarned = false
  let phase = 'init'
  let currentModeId = acpModeForChat(chatMode, normalizePermissionMode(permissionMode, allowWrite))
  let currentSessionId = sessionId || null
  let actualModel = null
  let seq = 0
  let reqSeq = 0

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
      try {
        item.reject(new Error('CLI 已结束'))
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
    resolveDone({ durationMs: Date.now() - startedAt, sessionId: currentSessionId, ...payload })
  }

  const watchdog = setInterval(() => {
    if (settled) return
    const now = Date.now()
    if (now - startedAt > HARD_TIMEOUT_MS) {
      finish({ ok: false, error: '本轮执行超过 25 分钟，已终止。', sessionId: currentSessionId })
      return
    }
    if (!awaitingPermission && now - lastActivity > IDLE_TIMEOUT_MS) {
      finish({
        ok: false,
        error: `CLI 超过 ${Math.round(IDLE_TIMEOUT_MS / 1000)}s 无输出，已终止。`,
        sessionId: currentSessionId,
      })
    }
  }, 5000)
  watchdog.unref?.()

  const emit = (event) => {
    lastActivity = Date.now()
    try {
      onEvent(event)
    } catch (error) {
      console.warn(`[acp] 处理事件 ${event.type} 失败：${error.message}`)
    }
  }

  const send = (message) => {
    if (settled) return
    try {
      child.stdin.write(`${JSON.stringify(message)}\n`)
    } catch (error) {
      console.warn(`[acp] 写入 CLI 失败：${error.message}`)
    }
  }

  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++reqSeq
      pending.set(id, { resolve, reject, method })
      send({ jsonrpc: '2.0', id, method, params })
    })

  // session/set_mode 串行队列：初始模式与中途切换按顺序下发，避免后发先至或切档丢失。
  let modeChain = Promise.resolve()
  const applyMode = (modeId) => {
    const task = modeChain.then(() => {
      if (settled) throw new Error('本轮已结束，无法切换权限模式。')
      return request('session/set_mode', { sessionId: currentSessionId, modeId })
    })
    modeChain = task.then(
      () => undefined,
      () => undefined,
    )
    return task
  }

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

  const announceTool = (state, done = false) => {
    if (!state?.announced && !done) state.announced = true
    emit({
      type: 'tool',
      blockId: state.blockId,
      toolId: state.toolId,
      name: state.name || '工具',
      input: state.input || {},
      done,
    })
  }

  const handleToolUpdate = (update) => {
    const state = ensureTool(update)
    if (!state) return
    const changed = toolChanged(state, update)
    const status = String(update.status || '')
    if (!state.announced || changed) announceTool(state)
    if (status === 'completed' || status === 'failed' || status === 'error') {
      const output = toolOutputText(update)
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

    awaitingPermission = true
    let decision = 'reject'
    try {
      if (typeof onPermissionRequest === 'function') decision = await onPermissionRequest(requestInfo)
    } catch (error) {
      console.warn(`[acp] 权限询问处理失败，将拒绝：${error.message}`)
    }
    awaitingPermission = false
    lastActivity = Date.now()
    if (settled) return
    const allowed = decision === 'allow'
    if (!allowed) rejectedByUser = true
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        outcome: { outcome: 'selected', optionId: allowed ? allowOptionId : rejectOptionId },
      },
    })
    if (!allowed) {
      if (state) {
        emit({
          type: 'tool-result',
          blockId: state.blockId,
          toolId: state.toolId,
          output: '已在手机上拒绝这次操作。',
          isError: true,
        })
      }
      // 无论 CLI 是否按标准返回 cancelled，拒绝后立即停轮并结束子进程，
      // 避免它继续执行后续工具或再次弹出确认请求。
      finish({ ok: false, stopped: true, error: '你拒绝了这次操作，已停止本轮。', sessionId: currentSessionId })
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
    if (!message || typeof message !== 'object') return
    lastActivity = Date.now()
    if (message.method) {
      if (message.method === 'session/request_permission') {
        handlePermission(message).catch((error) => console.warn(`[acp] 权限请求失败：${error.message}`))
      } else if (message.method === 'session/update') {
        handleUpdate(message)
      }
      return
    }
    // 没有 method 的帧是 JSON-RPC 响应；即使 CLI 省略了 result 字段也要 resolve，避免挂起到空闲超时。
    if (message.id === undefined || message.id === null) return
    const entryPending = pending.get(message.id)
    if (!entryPending) return
    pending.delete(message.id)
    if (message.error) {
      const error = new Error(message.error.message || 'CLI 返回错误')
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
        if (!nonJsonWarned) {
          nonJsonWarned = true
          console.warn(`[acp] 忽略非 JSON 输出：${line.slice(0, 120)}`)
        }
        continue
      }
      handleMessage(message)
    }
  })
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk) => {
    stderrTail = `${stderrTail}${String(chunk)}`.slice(-4000)
  })
  child.on('error', (error) => {
    finish({ ok: false, error: `CLI 进程错误：${error.message}`, sessionId: currentSessionId })
  })
  child.on('exit', (code) => {
    if (settled) return
    if (stopped) {
      finish({ ok: false, stopped: true, error: '已停止这一轮。', sessionId: currentSessionId })
      return
    }
    const detail = stderrTail.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0, 300)
    finish({
      ok: false,
      error: detail ? `CLI 进程已退出（code ${code}）：${detail}` : `CLI 进程已退出（code ${code}）。`,
      sessionId: currentSessionId,
    })
  })

  const run = async () => {
    try {
      await request('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      })
      if (settled) return

      let sessionResult
      if (sessionId) {
        try {
          sessionResult = await request('session/load', { sessionId, cwd: project.path, mcpServers: [] })
        } catch (error) {
          finish({ ok: false, error: `恢复历史会话失败：${error.message}`, sessionId })
          return
        }
      } else {
        try {
          sessionResult = await request('session/new', { cwd: project.path, mcpServers: [] })
        } catch (error) {
          finish({ ok: false, error: `创建 CLI 会话失败：${error.message}`, sessionId: null })
          return
        }
      }
      if (settled) return
      currentSessionId = sessionResult?.sessionId || currentSessionId
      actualModel = sessionResult?.models?.currentModelId || null

      if (model) {
        try {
          const result = await request('session/set_model', { sessionId: currentSessionId, modelId: model })
          if (result?.modelId) actualModel = result.modelId
        } catch (error) {
          finish({ ok: false, error: `切换模型失败：${error.message}`, sessionId: currentSessionId })
          return
        }
      }
      if (settled) return

      // 初始设置期间如果手机已经切换了档位，循环补发直到当前档位真正落到 CLI 上再开始对话。
      while (!settled) {
        const wanted = currentModeId
        try {
          await applyMode(wanted)
        } catch (error) {
          finish({ ok: false, error: `设置权限模式失败：${error.message}`, sessionId: currentSessionId })
          return
        }
        if (currentModeId === wanted) break
      }
      if (settled) return

      emit({ type: 'init', sessionId: currentSessionId, model: actualModel || model || null, cwd: project.path })
      phase = 'prompting'
      let promptResult
      try {
        promptResult = await request('session/prompt', {
          sessionId: currentSessionId,
          prompt: [{ type: 'text', text: prompt }],
        })
      } catch (error) {
        if (settled) return
        if (rejectedByUser) {
          finish({ ok: false, stopped: true, error: '你拒绝了这次操作，已停止本轮。', sessionId: currentSessionId })
        } else {
          finish({ ok: false, error: error.message || 'CLI 执行失败', sessionId: currentSessionId })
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
        finish({ ok: false, error: 'CLI 取消了这一轮。', sessionId: currentSessionId })
        return
      }
      finish({ ok: true, sessionId: currentSessionId })
    } catch (error) {
      if (settled) return
      finish({ ok: false, error: error.message || 'CLI 执行失败', sessionId: currentSessionId })
    }
  }

  run()

  return {
    done,
    stop: () => {
      if (settled) return
      stopped = true
      // 先按 ACP 规范通知 CLI 取消这一轮，再结束进程；后台服务不会继续跑。
      if (currentSessionId) send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: currentSessionId } })
      finish({ ok: false, stopped: true, error: '已停止这一轮。', sessionId: currentSessionId })
    },
    /** 本轮进行中切换权限档位（例如确认窗里直接开启完全访问）；在会话就绪后立即下发 session/set_mode。 */
    setPermissionMode: async (mode) => {
      if (settled) throw new Error('本轮已结束，无法切换权限模式。')
      if (chatMode !== 'execute') throw new Error('计划/问答模式下不能切换权限档位，请先切回执行模式。')
      const modeId = acpModeFor(normalizePermissionMode(mode, false))
      currentModeId = modeId
      if (phase === 'prompting' && currentSessionId) {
        await applyMode(modeId)
      }
      return modeId
    },
  }
}

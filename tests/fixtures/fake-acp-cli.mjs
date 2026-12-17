#!/usr/bin/env node
/**
 * 测试用假 ACP CLI：模拟 CodeBuddy `--acp` 的最小协议与权限询问流程。
 * 通过提示词关键字触发不同行为：
 *   NEED_PERMISSION → 先请求权限；允许后执行并回复，拒绝后返回 cancelled
 *   SLOW_TURN        → 返回一段文本后保持挂起，用于测试停止
 *   FAIL_TURN        → 返回 JSON-RPC 错误
 * 其它提示词 → 流式回复「收到」
 */
import readline from 'node:readline'

const argv = process.argv.slice(2)
if (argv.includes('--help')) {
  process.stdout.write('Usage: codebuddy\n  --model <model>  Model. Currently supported: (fake-model, hy4flash-free, deepseek-v4.1-flash)\n')
  process.exit(0)
}

let sessionSeq = 0
const sessions = new Map()
const pendingPermissions = new Map()
const pendingPrompts = new Map()
let permSeq = 900

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function fail(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } })
}

function models(current = 'fake-model') {
  return {
    currentModelId: current,
    availableModels: [
      { modelId: 'fake-model', name: 'Fake Model' },
      { modelId: 'hy4flash-free', name: 'Hy4 Flash Free' },
      { modelId: 'deepseek-v4.1-flash', name: 'DeepSeek' },
    ],
  }
}

function chunk(sessionId, text) {
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } },
  })
}

function update(sessionId, payload) {
  send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: payload } })
}

function startPermissionFlow(sessionId, promptId, mode) {
  const toolCall = {
    toolCallId: 'call-1',
    title: '`echo approved`',
    kind: 'execute',
    rawInput: { command: 'echo approved', description: '执行 echo approved' },
    _meta: { 'codebuddy.ai/toolName': 'Bash' },
  }
  update(sessionId, {
    sessionUpdate: 'tool_call',
    toolCallId: 'call-1',
    title: toolCall.title,
    kind: 'execute',
    status: 'pending',
    rawInput: { command: 'echo approved', description: '执行 echo approved' },
    _meta: { 'codebuddy.ai/toolName': 'Bash' },
  })
  const permId = ++permSeq
  pendingPermissions.set(permId, { sessionId, promptId, mode })
  send({
    jsonrpc: '2.0',
    id: permId,
    method: 'session/request_permission',
    params: {
      sessionId,
      options: [
        { kind: 'allow_always', name: 'Always Allow', optionId: 'allow_always' },
        { kind: 'allow_once', name: 'Allow', optionId: 'allow' },
        { kind: 'reject_once', name: 'Reject', optionId: 'reject' },
      ],
      toolCall,
    },
  })
}

function handlePermissionResponse(id, result) {
  const pending = pendingPermissions.get(id)
  if (!pending) return
  pendingPermissions.delete(id)
  const optionId = String(result?.outcome?.optionId || '')
  const allowed = optionId.startsWith('allow')
  if (pending.mode === 'allow') {
    if (allowed) {
      update(pending.sessionId, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call-1',
        status: 'completed',
        rawOutput: { type: 'text', text: 'Stdout: approved\n\nStderr: (empty)\nExit Code: 0' },
      })
      const currentMode = sessions.get(pending.sessionId)?.mode
      chunk(pending.sessionId, currentMode === 'fullAccess' ? '完全访问已生效' : '已允许并执行')
      reply(pending.promptId, { stopReason: 'end_turn' })
    } else {
      reply(pending.promptId, { stopReason: 'cancelled' })
    }
    pendingPrompts.delete(pending.promptId)
  }
}

function handlePrompt(id, params) {
  const sessionId = String(params.sessionId || '')
  const prompt = (params.prompt || []).map((part) => part.text || '').join('')
  const session = sessions.get(sessionId)
  if (!session) {
    fail(id, -32002, 'session not found')
    return
  }
  if (prompt.includes('FAIL_TURN')) {
    fail(id, -32003, '模拟失败：CLI 返回错误')
    return
  }
  if (prompt.includes('REPORT_MODE')) {
    chunk(sessionId, `MODE:${session.mode}`)
    reply(id, { stopReason: 'end_turn' })
    return
  }
  if (prompt.includes('NEED_PERMISSION')) {
    if (session.mode === 'fullAccess') {
      update(sessionId, {
        sessionUpdate: 'tool_call',
        toolCallId: 'call-1',
        title: '`echo full-access`',
        kind: 'execute',
        status: 'pending',
        rawInput: { command: 'echo full-access' },
        _meta: { 'codebuddy.ai/toolName': 'Bash' },
      })
      update(sessionId, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call-1',
        status: 'completed',
        rawOutput: { type: 'text', text: 'Stdout: full-access-ok' },
      })
      chunk(sessionId, '已完全访问执行')
      reply(id, { stopReason: 'end_turn' })
      return
    }
    pendingPrompts.set(id, { sessionId, failFullSwitch: prompt.includes('FAIL_SET_MODE') })
    startPermissionFlow(sessionId, id, 'allow')
    return
  }
  if (prompt.includes('SLOW_TURN')) {
    chunk(sessionId, '开始执行')
    pendingPrompts.set(id, { sessionId, slow: true })
    return
  }
  chunk(sessionId, '收')
  chunk(sessionId, '到')
  reply(id, { stopReason: 'end_turn' })
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  const text = line.trim()
  if (!text) return
  let message
  try {
    message = JSON.parse(text)
  } catch {
    return
  }
  if (message.method === 'initialize') {
    reply(message.id, { protocolVersion: 1, agentCapabilities: {}, authMethods: [] })
    return
  }
  if (message.method === 'session/new') {
    const sessionId = `fake-session-${++sessionSeq}`
    sessions.set(sessionId, { mode: 'default', model: 'fake-model' })
    reply(message.id, { sessionId, models: models('fake-model') })
    return
  }
  if (message.method === 'session/load') {
    const sessionId = String(message.params?.sessionId || '')
    if (sessionId === 'missing-session') {
      fail(message.id, -32002, 'session not found')
      return
    }
    if (!sessions.has(sessionId)) sessions.set(sessionId, { mode: 'default', model: 'fake-model' })
    reply(message.id, { sessionId, models: models(sessions.get(sessionId).model) })
    return
  }
  if (message.method === 'session/set_model') {
    const session = sessions.get(String(message.params?.sessionId || ''))
    const modelId = String(message.params?.modelId || '')
    if (!session) {
      fail(message.id, -32002, 'session not found')
      return
    }
    if (modelId === 'bad-model') {
      fail(message.id, -32602, 'unknown model')
      return
    }
    session.model = modelId
    reply(message.id, { modelId })
    return
  }
  if (message.method === 'session/set_mode') {
    const session = sessions.get(String(message.params?.sessionId || ''))
    const modeId = String(message.params?.mode || message.params?.modeId || '')
    if (!session) {
      fail(message.id, -32002, 'session not found')
      return
    }
    if (!['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions', 'fullAccess'].includes(modeId)) {
      fail(message.id, -32602, `unsupported mode: ${modeId}`)
      return
    }
    if (modeId === 'fullAccess' && [...pendingPrompts.values()].some((item) => item.failFullSwitch)) {
      fail(message.id, -32602, 'mock set mode failed')
      return
    }
    session.mode = modeId
    reply(message.id, {})
    return
  }
  if (message.method === 'session/prompt') {
    handlePrompt(message.id, message.params || {})
    return
  }
  if (message.id !== undefined && pendingPermissions.has(message.id)) {
    handlePermissionResponse(message.id, message.result || {})
    return
  }
  if (message.method) {
    fail(message.id ?? null, -32601, `method not found: ${message.method}`)
  }
})

rl.on('close', () => {
  process.exit(0)
})

#!/usr/bin/env node
/**
 * 测试用假 OpenCode CLI：
 *   models                        → 打印模型清单
 *   session list --format json    → 打印当前项目历史会话 JSON
 *   session export <id>           → 打印导出会话 JSON
 *   acp                           → 模拟 OpenCode ACP（initialize / session/new|load /
 *                                    session/set_config_option / session/prompt / request_permission）
 *
 * 提示词关键字：NEED_PERMISSION、NEED_PERMISSION FILE_CHANGE、NEED_TWO_PERMISSIONS、
 * SLOW_TURN、FAIL_TURN、REPORT_OK；其它回复「收到」。
 */
import readline from 'node:readline'

const argv = process.argv.slice(2)
const MODELS = ['opencode/fake-free', 'opencode-go/fake-paid', 'opencode/fake-model']

function emitJson(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`)
}

if (argv[0] === 'models') {
  process.stdout.write(`${MODELS.join('\n')}\n`)
  process.exit(0)
}

if (argv[0] === 'session') {
  const directory = process.env.FAKE_OPENCODE_SESSION_DIR || process.cwd()
  const sub = argv[1]
  if (sub === 'list') {
    emitJson([
      { id: 'ses_fake_1', title: 'Fake OpenCode 历史', updated: 1797414000000, created: 1797410000000, projectId: 'proj', directory },
      { id: 'ses_fake_2', updated: 1797413000000, created: 1797412000000, projectId: 'proj', directory },
      { id: 'ses_no_directory', title: '无目录会话', updated: 1797412500000, created: 1797412000000, projectId: 'proj' },
    ])
    process.exit(0)
  }
  if (sub === 'export') {
    const sessionId = String(argv[2] || '')
    if (!sessionId || sessionId === 'ses_missing') {
      process.stderr.write('Session not found\n')
      process.exit(1)
    }
    emitJson({
      info: {
        id: sessionId,
        title: sessionId === 'ses_fake_2' ? '' : 'Fake OpenCode 历史',
        time: { created: 1797410000000, updated: 1797414000000 },
        ...(sessionId === 'ses_nodir'
          ? {}
          : { location: { directory: sessionId === 'ses_other' ? `${directory}-other` : directory } }),
      },
      messages: [
        { id: 'm-user-1', type: 'user', time: { created: 1797410000100 }, text: 'OpenCode 历史提问' },
        {
          id: 'm-assistant-1',
          type: 'assistant',
          time: { created: 1797410000200 },
          content: [
            { type: 'reasoning', text: 'internal reasoning should be skipped' },
            { type: 'tool', tool: 'bash', state: { status: 'completed' } },
            { type: 'text', text: 'OpenCode 历史回复' },
          ],
        },
        {
          id: 'm-assistant-2',
          type: 'assistant',
          time: { created: 1797410000300 },
          content: [{ type: 'tool', tool: 'read', state: { status: 'completed' } }],
        },
        { id: 'm-user-2', type: 'user', time: { created: 1797410000400 }, text: '第二轮追问' },
      ],
    })
    process.exit(0)
  }
  process.stderr.write(`unknown session command: ${sub}\n`)
  process.exit(1)
}

if (!argv.includes('acp')) {
  process.stdout.write('fake opencode-cli\n')
  process.exit(0)
}

let sessionSeq = 0
let permSeq = 700
const sessions = new Map()
const pendingPermissions = new Map()
const pendingPrompts = new Map()

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}
function reply(id, result) {
  send({ jsonrpc: '2.0', id, result })
}
function fail(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } })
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
function configOptions(session) {
  return [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: session.model,
      options: MODELS.map((value) => ({ value, name: value })),
    },
    {
      id: 'mode',
      name: 'Session Mode',
      category: 'mode',
      type: 'select',
      currentValue: 'build',
      options: [
        { value: 'build', name: 'Build' },
        { value: 'plan', name: 'Plan' },
      ],
    },
  ]
}

function requestPermission(sessionId, promptId, toolCall, meta) {
  const id = ++permSeq
  pendingPermissions.set(id, { sessionId, promptId, ...meta })
  send({
    jsonrpc: '2.0',
    id,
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
  if (pending.kind === 'two' && allowed) {
    if (pending.step === 1) {
      update(pending.sessionId, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call-1',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'opencode-ok\n' } }],
        rawOutput: { metadata: { status: 'completed', exit: 0, truncated: false } },
      })
      update(pending.sessionId, {
        sessionUpdate: 'tool_call',
        toolCallId: 'call-2',
        title: '`echo opencode-second`',
        kind: 'execute',
        status: 'pending',
        rawInput: { command: 'echo opencode-second' },
      })
      requestPermission(
        pending.sessionId,
        pending.promptId,
        {
          toolCallId: 'call-2',
          title: '`echo opencode-second`',
          kind: 'execute',
          rawInput: { command: 'echo opencode-second' },
        },
        { kind: 'two', step: 2 },
      )
      return
    }
    update(pending.sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: 'call-2',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'opencode-second\n' } }],
      rawOutput: { metadata: { status: 'completed', exit: 0, truncated: false } },
    })
    chunk(pending.sessionId, '两次都已允许')
    reply(pending.promptId, { stopReason: 'end_turn' })
    pendingPrompts.delete(pending.promptId)
    return
  }
  if (!allowed) {
    reply(pending.promptId, { stopReason: 'cancelled' })
    pendingPrompts.delete(pending.promptId)
    return
  }
  if (pending.kind === 'edit') {
    update(pending.sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: 'edit-1',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'Updated src/app.js' } }],
      rawOutput: { metadata: { status: 'completed', truncated: false } },
    })
    chunk(pending.sessionId, '文件修改已允许')
    reply(pending.promptId, { stopReason: 'end_turn' })
    pendingPrompts.delete(pending.promptId)
    return
  }
  update(pending.sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId: 'call-1',
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: 'opencode-ok\n' } }],
    rawOutput: { metadata: { status: 'completed', exit: 0, truncated: false } },
  })
  chunk(pending.sessionId, '已允许并执行')
  reply(pending.promptId, { stopReason: 'end_turn' })
  pendingPrompts.delete(pending.promptId)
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
    fail(id, -32603, 'Internal error: 模拟 OpenCode 失败')
    return
  }
  if (prompt.includes('REPORT_')) {
    chunk(sessionId, `SESSION:${sessionId}|MODEL:${session.model}|PROMPT:${prompt}`)
    reply(id, { stopReason: 'end_turn' })
    return
  }
  if (prompt.includes('SLOW_TURN')) {
    chunk(sessionId, '开始执行')
    pendingPrompts.set(id, { sessionId, slow: true })
    return
  }
  if (prompt.includes('NEED_TWO_PERMISSIONS')) {
    update(sessionId, {
      sessionUpdate: 'tool_call',
      toolCallId: 'call-1',
      title: '`echo opencode-ok`',
      kind: 'execute',
      status: 'pending',
      rawInput: { command: 'echo opencode-ok' },
    })
    requestPermission(
      sessionId,
      id,
      { toolCallId: 'call-1', title: '`echo opencode-ok`', kind: 'execute', rawInput: { command: 'echo opencode-ok' } },
      { kind: 'two', step: 1 },
    )
    return
  }
  if (prompt.includes('NEED_PERMISSION FILE_CHANGE')) {
    update(sessionId, {
      sessionUpdate: 'tool_call',
      toolCallId: 'edit-1',
      title: 'Edit src/app.js',
      kind: 'edit',
      status: 'pending',
      rawInput: { file_path: 'src/app.js', content: '+const opencode = true', description: '修改 src/app.js' },
    })
    requestPermission(
      sessionId,
      id,
      {
        toolCallId: 'edit-1',
        title: 'Edit src/app.js',
        kind: 'edit',
        rawInput: { file_path: 'src/app.js', content: '+const opencode = true', description: '修改 src/app.js' },
      },
      { kind: 'edit' },
    )
    return
  }
  if (prompt.includes('NEED_PERMISSION')) {
    update(sessionId, {
      sessionUpdate: 'tool_call',
      toolCallId: 'call-1',
      title: '`echo opencode-ok`',
      kind: 'execute',
      status: 'pending',
      rawInput: { command: 'echo opencode-ok', description: '执行测试命令' },
    })
    requestPermission(
      sessionId,
      id,
      {
        toolCallId: 'call-1',
        title: '`echo opencode-ok`',
        kind: 'execute',
        rawInput: { command: 'echo opencode-ok', description: '执行测试命令' },
      },
      { kind: 'command' },
    )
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
    reply(message.id, {
      protocolVersion: 1,
      agentCapabilities: { loadSession: true },
      authMethods: [],
      agentInfo: { name: 'OpenCode', version: 'fake' },
    })
    return
  }
  if (message.method === 'session/new') {
    const sessionId = `ses_fake_${++sessionSeq}`
    sessions.set(sessionId, { model: MODELS[0] })
    reply(message.id, { sessionId, configOptions: configOptions(sessions.get(sessionId)) })
    return
  }
  if (message.method === 'session/load') {
    const sessionId = String(message.params?.sessionId || '')
    if (!sessionId || sessionId.startsWith('bad-')) {
      fail(message.id, -32002, 'session not found')
      return
    }
    if (!sessions.has(sessionId)) sessions.set(sessionId, { model: MODELS[0] })
    reply(message.id, { configOptions: configOptions(sessions.get(sessionId)) })
    return
  }
  if (message.method === 'session/set_config_option') {
    const session = sessions.get(String(message.params?.sessionId || ''))
    if (!session) {
      fail(message.id, -32002, 'session not found')
      return
    }
    if (message.params?.configId !== 'model') {
      fail(message.id, -32602, `unsupported config: ${message.params?.configId}`)
      return
    }
    const value = String(message.params?.value || '')
    if (!MODELS.includes(value)) {
      fail(message.id, -32602, `unknown model: ${value}`)
      return
    }
    session.model = value
    reply(message.id, { configOptions: configOptions(session) })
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
    if (message.id !== undefined && message.id !== null) fail(message.id, -32601, `method not found: ${message.method}`)
  }
})

rl.on('close', () => process.exit(0))

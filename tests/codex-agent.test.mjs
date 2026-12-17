import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = path.join(root, 'tests', 'fixtures', 'fake-codex-cli.mjs')
const acpFixture = path.join(root, 'tests', 'fixtures', 'fake-acp-cli.mjs')
process.env.CB_CODEX_CLI = fixture
process.env.CODEX_HOME = path.join(os.tmpdir(), `cb-pocket-codex-home-missing-${process.pid}`)

const codex = await import('../node/lib/codex.mjs')
const codexSessions = await import('../node/lib/codexSessions.mjs')
const agentRegistry = await import('../node/lib/agent.mjs')

const project = { path: root }

function collect() {
  const events = []
  return { events, onEvent: (event) => events.push(event) }
}

test('Codex policy maps the three permission tiers to approvalPolicy + sandbox', () => {
  assert.deepEqual(codex.codexPolicyFor('ask'), {
    mode: 'ask',
    approvalPolicy: 'untrusted',
    sandbox: 'read-only',
    sandboxPolicy: { type: 'readOnly' },
  })
  assert.deepEqual(codex.codexPolicyFor('edits'), {
    mode: 'edits',
    approvalPolicy: 'untrusted',
    sandbox: 'workspace-write',
    sandboxPolicy: { type: 'workspaceWrite', networkAccess: false },
  })
  assert.equal(codex.codexPolicyFor('full').approvalPolicy, 'never')
  assert.equal(codex.codexPolicyFor('full').sandbox, 'danger-full-access')
  assert.deepEqual(codex.codexPolicyFor('full').sandboxPolicy, { type: 'dangerFullAccess' })
  // 旧版 allowWrite 布尔按自动接受编辑处理
  assert.equal(codex.codexPolicyFor(undefined, true).mode, 'edits')
  assert.equal(codex.codexPolicyFor(undefined, false).mode, 'ask')
})

test('Codex model list parser accepts data / array shapes and dedupes ids', () => {
  assert.deepEqual(codex.parseModelList({ data: [{ id: 'a' }, { model: 'b' }, { id: 'a' }] }), ['a', 'b'])
  assert.deepEqual(codex.parseModelList(['m1', { modelId: 'm2' }]), ['m1', 'm2'])
  assert.deepEqual(codex.parseModelList({ models: [{ slug: 's1' }] }), ['s1'])
  assert.deepEqual(codex.parseModelList(null), [])
})

test('Codex JSON-RPC parser handles JSONL, Content-Length framing and split chunks', () => {
  const received = []
  const parser = codex.createJsonRpcParser((message) => received.push(message))
  const line = Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } })}\n`)
  parser.feed(line.subarray(0, 10))
  parser.feed(line.subarray(10))
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', method: 'item/started', params: { item: { id: 'x', type: 'agentMessage' } } }))
  const framed = Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body, Buffer.from('\n')])
  parser.feed(framed.subarray(0, 12))
  parser.feed(framed.subarray(12))
  assert.equal(received.length, 2)
  assert.equal(received[0].result.ok, true)
  assert.equal(received[1].method, 'item/started')
})

test('Codex driver streams text and reports a new thread id', async () => {
  const { events, onEvent } = collect()
  const turn = codex.runTurn({
    project,
    prompt: '只回复收到',
    sessionId: null,
    permissionMode: 'ask',
    model: 'fake-codex-model',
    onEvent,
  })
  const result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.match(result.sessionId, /^codex-thread-/)
  const init = events.find((event) => event.type === 'init')
  assert.equal(init.sessionId, result.sessionId)
  assert.equal(init.model, 'fake-codex-model')
  const text = events.filter((event) => event.type === 'text').map((event) => event.text).join('')
  assert.equal(text, '收到')
})

test('Codex driver resumes a thread and sends policy, model and text input', async () => {
  const { events, onEvent } = collect()
  const turn = codex.runTurn({
    project,
    prompt: 'REPORT_OK',
    sessionId: 'codex-thread-resume-1',
    permissionMode: 'ask',
    model: 'gpt-5-codex',
    onEvent,
  })
  const result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(result.sessionId, 'codex-thread-resume-1')
  const text = events.filter((event) => event.type === 'text').map((event) => event.text).join('')
  assert.match(text, /THREAD:codex-thread-resume-1/)
  assert.match(text, /POLICY:untrusted/)
  assert.match(text, /SANDBOX:read-only/)
  assert.match(text, /TURN_POLICY:untrusted\|{"type":"readOnly"}/)
  assert.match(text, /MODEL:gpt-5-codex/)
  assert.match(text, /PROMPT:REPORT_OK/)
})

test('Codex command approval allows once and returns tool output', async () => {
  const { events, onEvent } = collect()
  const asks = []
  const turn = codex.runTurn({
    project,
    prompt: 'NEED_PERMISSION',
    sessionId: null,
    permissionMode: 'ask',
    model: 'fake-codex-model',
    onEvent,
    onPermissionRequest: async (request) => {
      asks.push(request)
      return 'allow'
    },
  })
  const result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks.length, 1)
  assert.equal(asks[0].toolName, 'Bash')
  assert.equal(asks[0].kind, 'execute')
  assert.equal(asks[0].rawInput.command, 'echo codex-approved')
  const tool = events.find((event) => event.type === 'tool')
  assert.equal(tool.name, 'Bash')
  const toolResult = events.find((event) => event.type === 'tool-result')
  assert.match(toolResult.output, /codex-approved/)
  assert.equal(toolResult.isError, false)
  const text = events.filter((event) => event.type === 'text').map((event) => event.text).join('')
  assert.equal(text, '已允许并执行')
})

test('Codex command approval rejects and stops the turn with an error tool card', async () => {
  const { events, onEvent } = collect()
  const turn = codex.runTurn({
    project,
    prompt: 'NEED_PERMISSION',
    sessionId: null,
    permissionMode: 'ask',
    model: 'fake-codex-model',
    onEvent,
    onPermissionRequest: async () => 'reject',
  })
  const result = await turn.done
  assert.equal(result.ok, false)
  assert.equal(result.stopped, true)
  assert.match(result.error, /拒绝/)
  const toolResult = events.find((event) => event.type === 'tool-result')
  assert.equal(toolResult.isError, true)
  assert.match(toolResult.output, /拒绝/)
})

test('Codex file change approvals follow ask / edits / full tiers', async () => {
  // ask：文件修改也弹窗
  let asks = []
  let turn = codex.runTurn({
    project,
    prompt: 'NEED_PERMISSION FILE_CHANGE',
    sessionId: null,
    permissionMode: 'ask',
    model: 'fake-codex-model',
    onEvent: () => {},
    onPermissionRequest: async (request) => {
      asks.push(request)
      return 'allow'
    },
  })
  let result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks.length, 1)
  assert.equal(asks[0].kind, 'edit')
  assert.equal(asks[0].rawInput.file_path, 'src/app.js')
  assert.match(asks[0].rawInput.content, /const codex = true/)

  // edits：文件修改自动通过，不弹窗
  asks = []
  turn = codex.runTurn({
    project,
    prompt: 'NEED_PERMISSION FILE_CHANGE',
    sessionId: null,
    permissionMode: 'edits',
    model: 'fake-codex-model',
    onEvent: () => {},
    onPermissionRequest: async (request) => {
      asks.push(request)
      return 'reject'
    },
  })
  result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks.length, 0)

  // edits：命令仍需弹窗
  asks = []
  turn = codex.runTurn({
    project,
    prompt: 'NEED_PERMISSION',
    sessionId: null,
    permissionMode: 'edits',
    model: 'fake-codex-model',
    onEvent: () => {},
    onPermissionRequest: async (request) => {
      asks.push(request)
      return 'allow'
    },
  })
  result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks.length, 1)
})

test('Codex full access skips approvals and sends never + danger-full-access', async () => {
  let asks = 0
  let turn = codex.runTurn({
    project,
    prompt: 'NEED_PERMISSION',
    sessionId: null,
    permissionMode: 'full',
    model: 'fake-codex-model',
    onEvent: () => {},
    onPermissionRequest: async () => {
      asks += 1
      return 'reject'
    },
  })
  let result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks, 0)

  const events = []
  turn = codex.runTurn({
    project,
    prompt: 'REPORT_POLICY',
    sessionId: null,
    permissionMode: 'full',
    model: 'fake-codex-model',
    onEvent: (event) => events.push(event),
  })
  result = await turn.done
  assert.equal(result.ok, true, result.error)
  const text = events.filter((event) => event.type === 'text').map((event) => event.text).join('')
  assert.match(text, /POLICY:never/)
  assert.match(text, /SANDBOX:danger-full-access/)
})

test('Codex mid-turn switch to full auto-approves subsequent requests', async () => {
  const asks = []
  const turn = codex.runTurn({
    project,
    prompt: 'NEED_TWO_PERMISSIONS',
    sessionId: null,
    permissionMode: 'ask',
    model: 'fake-codex-model',
    onEvent: () => {},
    onPermissionRequest: async (request) => {
      asks.push(request)
      await turn.setPermissionMode('full')
      return 'allow'
    },
  })
  const result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks.length, 1)
  assert.equal(asks[0].rawInput.command, 'echo codex-approved')
  assert.equal(result.ok, true)
})

test('Codex mid-turn downgrade is rejected instead of silently keeping full access', async () => {
  let sawStart
  const started = new Promise((resolve) => {
    sawStart = resolve
  })
  const turn = codex.runTurn({
    project,
    prompt: 'SLOW_TURN',
    sessionId: null,
    permissionMode: 'full',
    model: 'fake-codex-model',
    onEvent: (event) => {
      if (event.type === 'text' && event.text.includes('开始执行')) sawStart()
    },
  })
  await started
  await assert.rejects(() => turn.setPermissionMode('ask'), /无法中途降档/)
  await assert.rejects(() => turn.setPermissionMode('edits'), /无法中途降档/)
  turn.stop()
  const result = await turn.done
  assert.equal(result.stopped, true)
})

test('Codex serverRequest/resolved dismisses a pending approval without hanging', { timeout: 8000 }, async () => {
  const events = []
  const asks = []
  const turn = codex.runTurn({
    project,
    prompt: 'CANCEL_APPROVAL',
    sessionId: null,
    permissionMode: 'ask',
    model: 'fake-codex-model',
    onEvent: (event) => events.push(event),
    onPermissionRequest: (request) => {
      asks.push(request)
      // 模拟手机确认窗一直没人点，由 Codex 侧取消审批
      return new Promise(() => {})
    },
  })
  const result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks.length, 1)
  assert.equal(asks[0].rawInput.command, 'echo cancelled')
  const dismiss = events.find((event) => event.type === 'approval-dismiss')
  assert.equal(dismiss?.toolCallId, 'cmd-cancel')
  const text = events.filter((event) => event.type === 'text').map((event) => event.text).join('')
  assert.match(text, /审批已取消/)
})

test('Codex stop sends interrupt and resolves stopped', async () => {
  const events = []
  let sawStart
  const started = new Promise((resolve) => {
    sawStart = resolve
  })
  const turn = codex.runTurn({
    project,
    prompt: 'SLOW_TURN',
    sessionId: null,
    permissionMode: 'ask',
    model: 'fake-codex-model',
    onEvent: (event) => {
      events.push(event)
      if (event.type === 'text' && event.text.includes('开始执行')) sawStart()
    },
  })
  await started
  turn.stop()
  const result = await turn.done
  assert.equal(result.ok, false)
  assert.equal(result.stopped, true)
  assert.match(result.error, /停止/)
})

test('Codex failed turn surfaces the turn error message', async () => {
  const turn = codex.runTurn({
    project,
    prompt: 'FAIL_TURN',
    sessionId: null,
    permissionMode: 'ask',
    model: 'fake-codex-model',
    onEvent: () => {},
  })
  const result = await turn.done
  assert.equal(result.ok, false)
  assert.match(result.error, /模拟 Codex 失败/)
})

test('Codex model/list returns fake models and registry reports availability', async () => {
  const models = await codex.listModels()
  assert.deepEqual(models, ['fake-codex-model', 'gpt-5-codex'])
  const agents = agentRegistry.listAgents()
  assert.equal(agents.find((item) => item.id === 'codex')?.label, 'Codex')
  assert.equal(agents.find((item) => item.id === 'codex')?.available, true)
  assert.equal(agents.find((item) => item.id === 'codebuddy')?.label, 'CodeBuddy')
})

test('Codex rollout parser extracts user/assistant messages and workspace list', () => {
  const codexHome = mkdtempSync(path.join(os.tmpdir(), 'cb-pocket-codex-home-'))
  const workspace = mkdtempSync(path.join(os.homedir(), '.codex-pocket-ws-test-'))
  const sessionDir = path.join(codexHome, 'sessions', '2026', '12', '16')
  mkdirSync(sessionDir, { recursive: true })
  const sessionId = '0199aabb-ccdd-7ee0-8123-456789abcdef'
  const file = path.join(sessionDir, `rollout-2026-12-16T10-00-00-${sessionId}.jsonl`)
  const lines = [
    { timestamp: '2026-12-16T10:00:00.000Z', type: 'session_meta', payload: { id: sessionId, cwd: workspace, originator: 'codex_cli_rs' } },
    { timestamp: '2026-12-16T10:00:01.000Z', type: 'turn_context', payload: { cwd: workspace } },
    { timestamp: '2026-12-16T10:00:02.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '修复登录超时' }] } },
    { timestamp: '2026-12-16T10:00:02.000Z', type: 'event_msg', payload: { type: 'user_message', message: '修复登录超时' } },
    { timestamp: '2026-12-16T10:00:03.000Z', type: 'response_item', payload: { type: 'reasoning', summary: [] } },
    { timestamp: '2026-12-16T10:00:04.000Z', type: 'event_msg', payload: { type: 'agent_message', message: '已定位并修复。' } },
    { timestamp: '2026-12-16T10:00:04.000Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '已定位并修复。' }] } },
    { timestamp: '2026-12-16T10:00:05.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>\n<cwd>/tmp</cwd>\n</environment_context>' }] } },
  ]
  writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
  const previousHome = process.env.CODEX_HOME
  process.env.CODEX_HOME = codexHome
  codexSessions.clearCodexSessionCache()
  try {
    const parsed = codexSessions.parseCodexRollout(lines.map((line) => JSON.stringify(line)).join('\n'), {
      projectId: 'p1',
      sessionId,
      updatedAt: '2026-12-16T10:00:00.000Z',
    })
    assert.deepEqual(parsed.messages.map((item) => [item.role, item.text]), [
      ['user', '修复登录超时'],
      ['assistant', '已定位并修复。'],
    ])
    assert.equal(parsed.title, '修复登录超时')
    assert.equal(parsed.preview, '已定位并修复。')
    assert.equal(parsed.cwd, workspace)

    const fakeProject = { id: 'p1', path: workspace }
    const list = codexSessions.listCodexSessions(fakeProject)
    assert.equal(list.length, 1)
    assert.equal(list[0].sessionId, sessionId)
    assert.equal(list[0].title, '修复登录超时')
    const history = codexSessions.readCodexSession(fakeProject, sessionId)
    assert.equal(history.messages.length, 2)
    assert.equal(history.messages[1].text, '已定位并修复。')
    assert.equal(codexSessions.readCodexSession(fakeProject, 'missing-session'), null)

    const workspaces = codexSessions.scanCodexWorkspaces()
    assert.equal(workspaces.some((item) => item.cwd.toLowerCase() === workspace.toLowerCase() && item.sessionCount === 1), true)

    // 中文被落盘成问号时用占位说明，并回退到助手回复作为标题
    const garbled = codexSessions.parseCodexRollout(
      [
        { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '??????????' }] } },
        { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '429 额度已用尽' }] } },
      ]
        .map((line) => JSON.stringify(line))
        .join('\n'),
      { projectId: 'p1', sessionId: 's1', updatedAt: '2026-12-16T10:00:00.000Z' },
    )
    assert.equal(garbled.messages[0].unreadable, true)
    assert.match(garbled.messages[0].text, /未能保存/)
    assert.equal(garbled.title, '429 额度已用尽')
  } finally {
    if (previousHome === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = previousHome
    codexSessions.clearCodexSessionCache()
    rmSync(codexHome, { recursive: true, force: true })
    rmSync(workspace, { recursive: true, force: true })
  }
})

/* --------------------------- Server integration test --------------------------- */

function waitFor(predicate, timeoutMs, label) {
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
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer)
        reject(new Error(`等待超时：${label}`))
      }
    }, 40)
  })
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.unref()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address ? address.port : 0
      probe.close(() => resolve(port))
    })
  })
}

test('Node server switches between CodeBuddy and Codex drivers with real protocol round-trip', async () => {
  const stateDir = mkdtempSync(path.join(os.tmpdir(), 'cb-pocket-codex-server-'))
  const codexHome = path.join(stateDir, 'codex-home')
  const projectsDir = path.join(stateDir, 'projects')
  const fixtureProject = path.join(os.homedir(), `.codebuddy-pocket-codex-test-${process.pid}-${Date.now()}`)
  mkdirSync(fixtureProject, { recursive: true })
  mkdirSync(codexHome, { recursive: true })
  mkdirSync(path.join(codexHome, 'sessions', '2026', '12', '16'), { recursive: true })
  writeFileSync(
    path.join(codexHome, 'sessions', '2026', '12', '16', 'rollout-2026-12-16T00-00-00-0199aabb-ccdd-7ee0-8123-456789abcdef.jsonl'),
    `${JSON.stringify({
      timestamp: '2026-12-16T00:00:00.000Z',
      type: 'session_meta',
      payload: { id: '0199aabb-ccdd-7ee0-8123-456789abcdef', cwd: fixtureProject },
    })}\n`,
  )
  mkdirSync(path.join(projectsDir, 'fixture'), { recursive: true })
  writeFileSync(
    path.join(projectsDir, 'fixture', 'session-1.jsonl'),
    `${JSON.stringify({ type: 'message', role: 'user', cwd: fixtureProject, content: [{ type: 'input_text', text: 'fixture session' }] })}\n`,
  )
  const token = 'codex-agent-test-token'
  writeFileSync(
    path.join(stateDir, 'node.json'),
    JSON.stringify({
      version: 1,
      tokens: [{ hash: createHash('sha256').update(token).digest('hex'), createdAt: new Date().toISOString(), label: 'test' }],
      model: 'fake-model',
      sessionModels: {},
      createdAt: new Date().toISOString(),
    }),
  )
  const port = await freePort()
  const server = spawn(process.execPath, [path.join(root, 'node', 'server.mjs')], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      CB_POCKET_HOME: stateDir,
      CB_CLI: acpFixture,
      CB_CODEX_CLI: fixture,
      CODEX_HOME: codexHome,
      CB_PROJECTS_DIR: projectsDir,
      CB_CLIENT_DB: path.join(stateDir, 'missing-client.db'),
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let logs = ''
  server.stdout.setEncoding('utf8')
  server.stdout.on('data', (chunk) => (logs += chunk))
  server.stderr.setEncoding('utf8')
  server.stderr.on('data', (chunk) => (logs += chunk))

  let socket = null
  const connect = () =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
      const inbox = []
      const state = { ws, inbox, ready: null }
      ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token })))
      ws.on('message', (raw) => {
        const message = JSON.parse(String(raw))
        inbox.push(message)
        if (message.type === 'ready') {
          state.ready = message
          resolve(state)
        }
      })
      ws.on('error', reject)
      setTimeout(() => reject(new Error('WebSocket 未就绪')), 12_000)
    })

  try {
    await waitFor(() => logs.includes('桌面节点已启动'), 20_000, '服务器启动')
    socket = await connect()
    const projectId = socket.ready.projects[0]?.id
    assert.ok(projectId, '需要至少一个真实项目')
    assert.equal(socket.ready.node.agent, 'codebuddy')
    assert.equal(socket.ready.node.agentLabel, 'CodeBuddy')
    assert.equal(socket.ready.node.agents.find((item) => item.id === 'codex')?.available, true)

    const send = (frame) => {
      const before = socket.inbox.length
      socket.ws.send(JSON.stringify(frame))
      return before
    }
    const waitFrame = (from, type, predicate = () => true, timeoutMs = 15_000) =>
      waitFor(() => socket.inbox.slice(from).find((message) => message.type === type && predicate(message)), timeoutMs, type)

    // 1) 切到 Codex：广播 node、模型刷新并持久化
    let from = send({ type: 'agent:set', agent: 'codex', requestId: 'agent-set-1' })
    const nodeCodex = await waitFrame(from, 'node', (message) => message.node.agent === 'codex')
    assert.equal(nodeCodex.node.agentLabel, 'Codex')
    assert.deepEqual(nodeCodex.node.models, ['fake-codex-model', 'gpt-5-codex'])
    const projectsCodex = socket.inbox
      .slice(from)
      .find((message) => message.type === 'projects' && message.projects.some((item) => item.id === projectId))
    assert.ok(projectsCodex, '切到 Codex 后应按 Codex 工作区刷新项目列表并保留夹具项目')
    assert.equal(JSON.parse(readFileSync(path.join(stateDir, 'node.json'), 'utf8')).agent, 'codex')

    // 2) Codex 对话 + 审批允许
    from = send({ type: 'chat:send', projectId, text: 'NEED_PERMISSION', requestId: 'codex-allow', model: 'fake-codex-model' })
    const ask = await waitFrame(from, 'approval:request')
    assert.equal(ask.approval.toolName, 'Bash')
    assert.equal(ask.approval.rawInput.command, 'echo codex-approved')
    socket.ws.send(JSON.stringify({ type: 'approval:respond', id: ask.approval.id, decision: 'allow' }))
    const doneAllow = await waitFrame(from, 'turn:done', (message) => message.requestId === 'codex-allow')
    assert.equal(doneAllow.ok, true)
    assert.match(doneAllow.sessionId, /^codex-thread-/)
    const textAllow = socket.inbox.slice(from).filter((message) => message.type === 'turn:text').map((message) => message.text).join('')
    assert.match(textAllow, /已允许并执行/)

    // 2b) 普通失败（如模型错误/未登录）不能当作旧会话失效去新建线程
    from = send({ type: 'chat:send', projectId, text: 'FAIL_TURN', requestId: 'codex-fail', model: 'fake-codex-model' })
    const doneFail = await waitFrame(from, 'turn:done', (message) => message.requestId === 'codex-fail')
    assert.equal(doneFail.ok, false)
    assert.match(doneFail.error, /模拟 Codex 失败/)
    assert.equal(doneFail.sessionId, doneAllow.sessionId)
    assert.notEqual(doneFail.autoRetried, true)

    // 3) 运行中拒绝切换驱动；完全访问轮次中途降档明确报错；停止后可以切回 CodeBuddy
    from = send({
      type: 'chat:send',
      projectId,
      text: 'SLOW_TURN',
      requestId: 'codex-slow',
      model: 'fake-codex-model',
      permissionMode: 'full',
    })
    await waitFrame(from, 'turn:text', (message) => /开始执行/.test(message.text || ''))
    const downFrom = send({ type: 'permission:set', projectId, mode: 'ask', requestId: 'perm-down' })
    const downError = await waitFrame(downFrom, 'error', (message) => message.requestId === 'perm-down')
    assert.match(downError.message, /无法中途降档/)
    let busyFrom = send({ type: 'agent:set', agent: 'codebuddy', requestId: 'agent-busy' })
    const busyError = await waitFrame(busyFrom, 'error', (message) => message.requestId === 'agent-busy')
    assert.match(busyError.message, /正在运行/)
    socket.ws.send(JSON.stringify({ type: 'chat:stop', projectId }))
    const doneSlow = await waitFrame(from, 'turn:done', (message) => message.requestId === 'codex-slow')
    assert.equal(doneSlow.stopped, true)

    from = send({ type: 'agent:set', agent: 'codebuddy', requestId: 'agent-set-2' })
    const nodeCodeBuddy = await waitFrame(from, 'node', (message) => message.node.agent === 'codebuddy')
    assert.equal(nodeCodeBuddy.node.agentLabel, 'CodeBuddy')
    assert.deepEqual(nodeCodeBuddy.node.models, ['fake-model', 'hy4flash-free', 'deepseek-v4.1-flash'])
    assert.equal(JSON.parse(readFileSync(path.join(stateDir, 'node.json'), 'utf8')).agent, 'codebuddy')

    // 4) 实时线程按驱动隔离并可在切回时恢复（包括当前线程为空时从归档恢复）
    from = send({ type: 'thread:get', projectId })
    const cbThread = await waitFrame(from, 'thread', (message) => message.projectId === projectId)
    assert.equal(cbThread.thread.agent, 'codebuddy')
    assert.equal(cbThread.thread.messages.length, 0)
    from = send({ type: 'agent:set', agent: 'codex', requestId: 'agent-set-3' })
    await waitFrame(from, 'node', (message) => message.node.agent === 'codex')
    from = send({ type: 'thread:get', projectId })
    const restored = await waitFrame(from, 'thread', (message) => message.projectId === projectId)
    assert.equal(restored.thread.agent, 'codex')
    assert.equal(restored.thread.sessionId, doneAllow.sessionId)
    assert.ok(restored.thread.messages.length >= 2, '切回 Codex 后应恢复之前的实时线程')
  } catch (error) {
    error.message = `${error.message}\n--- server logs ---\n${logs.slice(-2000)}`
    throw error
  } finally {
    socket?.ws.close()
    server.kill()
    await new Promise((resolve) => setTimeout(resolve, 300))
    rmSync(stateDir, { recursive: true, force: true })
    rmSync(fixtureProject, { recursive: true, force: true })
  }
})

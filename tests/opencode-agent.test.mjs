import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = path.join(root, 'tests', 'fixtures', 'fake-opencode-cli.mjs')
const acpFixture = path.join(root, 'tests', 'fixtures', 'fake-acp-cli.mjs')
process.env.CB_OPENCODE_CLI = fixture

const opencode = await import('../node/lib/opencode.mjs')
const opencodeSessions = await import('../node/lib/opencodeSessions.mjs')
const agentRegistry = await import('../node/lib/agent.mjs')

const project = { id: 'p-open', path: root }

function collect() {
  const events = []
  return { events, onEvent: (event) => events.push(event) }
}

test('OpenCode model parser and permission tier helpers', () => {
  assert.deepEqual(
    opencode.parseModelsOutput('\u001b[32mopencode/fake-free\u001b[0m\nopencode-go/fake-paid\n\nlog noise\nopencode/fake-free\n'),
    ['opencode/fake-free', 'opencode-go/fake-paid'],
  )
  assert.equal(opencode.isFileEditRequest({ kind: 'edit', title: 'Edit src/app.js' }), true)
  assert.equal(opencode.isFileEditRequest({ kind: 'execute', title: 'Bash' }), false)
  // 只有明确文件操作 kind 才自动放行；kind 为空（工具名可能来自标题首词）或 MCP/其他 kind 一律不猜
  assert.equal(opencode.isFileEditRequest({ kind: '', title: '写入文件' }), false)
  assert.equal(opencode.isFileEditRequest({ kind: '', toolName: 'delete', title: 'delete file' }), false)
  assert.equal(opencode.isFileEditRequest({ kind: 'other', toolName: 'mcp_write_file', title: 'delete file' }), false)
  assert.equal(opencode.isFileEditRequest({ kind: '', toolName: 'Edit' }), false)
  assert.equal(opencode.isFileEditRequest({ kind: 'edit', title: 'whatever' }), true)
  assert.equal(opencode.shouldAutoAllow('full', { kind: 'execute' }), true)
  assert.equal(opencode.shouldAutoAllow('edits', { kind: 'edit' }), true)
  assert.equal(opencode.shouldAutoAllow('edits', { kind: 'other', toolName: 'mcp_write_file' }), false)
  assert.equal(opencode.shouldAutoAllow('edits', { kind: 'execute' }), false)
  assert.equal(opencode.shouldAutoAllow('ask', { kind: 'edit' }), false)
})

test('OpenCode child config injects ask rules before user rules and preserves env fields', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cb-pocket-opencode-config-'))
  mkdirSync(path.join(dir, '.opencode'), { recursive: true })
  writeFileSync(
    path.join(dir, '.opencode', 'opencode.json'),
    `{
      // JSONC 注释与尾逗号应被容忍，字符串里的 ,} 不能被误改
      "permissions": [
        { "action": "shell", "resource": "rm *", "effect": "deny" },
        { "action": "shell", "resource": "git status *", "effect": "allow" },
        { "action": "shell", "resource": "echo ,}", "effect": "deny" },
      ],
    }`,
  )
  const previous = process.env.OPENCODE_CONFIG_CONTENT
  process.env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
    providers: { demo: { enabled: true } },
    permissions: [{ action: 'shell', resource: 'sudo *', effect: 'deny' }],
  })
  try {
    const content = JSON.parse(opencode.buildChildConfigContent(dir))
    assert.deepEqual(content.providers, { demo: { enabled: true } })
    assert.deepEqual(content.permissions.slice(0, 3), [
      { action: 'shell', resource: '*', effect: 'ask' },
      { action: 'edit', resource: '*', effect: 'ask' },
      { action: 'external_directory', resource: '*', effect: 'ask' },
    ])
    assert.deepEqual(content.permissions.slice(3), [
      { action: 'shell', resource: 'rm *', effect: 'deny' },
      { action: 'shell', resource: 'git status *', effect: 'allow' },
      { action: 'shell', resource: 'echo ,}', effect: 'deny' },
      { action: 'shell', resource: 'sudo *', effect: 'deny' },
    ])
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_CONTENT
    else process.env.OPENCODE_CONFIG_CONTENT = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('OpenCode driver streams text and sets the selected model via config option', async () => {
  const { events, onEvent } = collect()
  const turn = opencode.runTurn({
    project,
    prompt: 'REPORT_OK',
    sessionId: null,
    permissionMode: 'ask',
    model: 'opencode-go/fake-paid',
    onEvent,
    onPermissionRequest: async () => 'reject',
  })
  const result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.match(result.sessionId, /^ses_fake_/)
  const init = events.find((event) => event.type === 'init')
  assert.equal(init.sessionId, result.sessionId)
  assert.equal(init.model, 'opencode-go/fake-paid')
  const text = events.filter((event) => event.type === 'text').map((event) => event.text).join('')
  assert.match(text, new RegExp(`SESSION:${result.sessionId}\\|MODEL:opencode-go/fake-paid`))
})

test('OpenCode driver resumes a session and validates model selection', async () => {
  const { events, onEvent } = collect()
  const turn = opencode.runTurn({
    project,
    prompt: 'REPORT_RESUME',
    sessionId: 'ses_resume_existing',
    permissionMode: 'ask',
    model: 'opencode/fake-free',
    onEvent,
  })
  const result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(result.sessionId, 'ses_resume_existing')
  const text = events.filter((event) => event.type === 'text').map((event) => event.text).join('')
  assert.match(text, /SESSION:ses_resume_existing\|MODEL:opencode\/fake-free/)

  const bad = opencode.runTurn({
    project,
    prompt: 'hello',
    sessionId: null,
    permissionMode: 'ask',
    model: 'opencode/unknown',
    onEvent: () => {},
  })
  const badResult = await bad.done
  assert.equal(badResult.ok, false)
  assert.match(badResult.error, /切换模型失败/)
})

test('OpenCode command approval allows once and reject stops the turn', async () => {
  const { events, onEvent } = collect()
  const asks = []
  let turn = opencode.runTurn({
    project,
    prompt: 'NEED_PERMISSION',
    sessionId: null,
    permissionMode: 'ask',
    model: 'opencode/fake-free',
    onEvent,
    onPermissionRequest: async (request) => {
      asks.push(request)
      return 'allow'
    },
  })
  let result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks.length, 1)
  assert.equal(asks[0].toolName, 'Bash')
  assert.equal(asks[0].kind, 'execute')
  assert.equal(asks[0].rawInput.command, 'echo opencode-ok')
  const toolResult = events.find((event) => event.type === 'tool-result')
  assert.match(toolResult.output, /opencode-ok/)
  assert.equal(toolResult.isError, false)
  const text = events.filter((event) => event.type === 'text').map((event) => event.text).join('')
  assert.equal(text, '已允许并执行')

  const rejectEvents = []
  const rejectAsks = []
  turn = opencode.runTurn({
    project,
    prompt: 'NEED_PERMISSION',
    sessionId: null,
    permissionMode: 'ask',
    model: 'opencode/fake-free',
    onEvent: (event) => rejectEvents.push(event),
    onPermissionRequest: async (request) => {
      rejectAsks.push(request)
      return 'reject'
    },
  })
  result = await turn.done
  assert.equal(result.ok, false)
  assert.equal(result.stopped, true)
  assert.match(result.error, /拒绝/)
  assert.equal(rejectAsks.length, 1)
  const rejectedTool = rejectEvents.find((event) => event.type === 'tool-result')
  assert.equal(rejectedTool.isError, true)
  assert.match(rejectedTool.output, /拒绝/)
})

test('OpenCode file edits and full access follow the three permission tiers', async () => {
  // edits：文件修改自动通过
  let asks = []
  let turn = opencode.runTurn({
    project,
    prompt: 'NEED_PERMISSION FILE_CHANGE',
    sessionId: null,
    permissionMode: 'edits',
    model: 'opencode/fake-free',
    onEvent: () => {},
    onPermissionRequest: async (request) => {
      asks.push(request)
      return 'reject'
    },
  })
  let result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks.length, 0)

  // ask：文件修改同样弹窗
  asks = []
  const events = []
  turn = opencode.runTurn({
    project,
    prompt: 'NEED_PERMISSION FILE_CHANGE',
    sessionId: null,
    permissionMode: 'ask',
    model: 'opencode/fake-free',
    onEvent: (event) => events.push(event),
    onPermissionRequest: async (request) => {
      asks.push(request)
      return 'allow'
    },
  })
  result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks.length, 1)
  assert.equal(asks[0].kind, 'edit')
  assert.equal(asks[0].rawInput.file_path, 'src/app.js')
  const text = events.filter((event) => event.type === 'text').map((event) => event.text).join('')
  assert.equal(text, '文件修改已允许')

  // edits：命令仍需弹窗
  asks = []
  turn = opencode.runTurn({
    project,
    prompt: 'NEED_PERMISSION',
    sessionId: null,
    permissionMode: 'edits',
    model: 'opencode/fake-free',
    onEvent: () => {},
    onPermissionRequest: async (request) => {
      asks.push(request)
      return 'allow'
    },
  })
  result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks.length, 1)

  // full：全部自动放行
  asks = []
  turn = opencode.runTurn({
    project,
    prompt: 'NEED_PERMISSION',
    sessionId: null,
    permissionMode: 'full',
    model: 'opencode/fake-free',
    onEvent: () => {},
    onPermissionRequest: async (request) => {
      asks.push(request)
      return 'reject'
    },
  })
  result = await turn.done
  assert.equal(result.ok, true, result.error)
  assert.equal(asks.length, 0)
})

test('OpenCode mid-turn switch to full auto-approves subsequent requests', async () => {
  const asks = []
  const turn = opencode.runTurn({
    project,
    prompt: 'NEED_TWO_PERMISSIONS',
    sessionId: null,
    permissionMode: 'ask',
    model: 'opencode/fake-free',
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
  assert.equal(asks[0].rawInput.command, 'echo opencode-ok')
})

test('OpenCode stop aborts a slow turn and failed turn surfaces CLI error', async () => {
  let sawStart
  const started = new Promise((resolve) => {
    sawStart = resolve
  })
  const turn = opencode.runTurn({
    project,
    prompt: 'SLOW_TURN',
    sessionId: null,
    permissionMode: 'full',
    model: 'opencode/fake-free',
    onEvent: (event) => {
      if (event.type === 'text' && event.text.includes('开始执行')) sawStart()
    },
  })
  await started
  assert.equal(await turn.setPermissionMode('ask'), 'ask')
  assert.equal(await turn.setPermissionMode('edits'), 'edits')
  turn.stop()
  const result = await turn.done
  assert.equal(result.ok, false)
  assert.equal(result.stopped, true)

  const failed = opencode.runTurn({
    project,
    prompt: 'FAIL_TURN',
    sessionId: null,
    permissionMode: 'ask',
    model: 'opencode/fake-free',
    onEvent: () => {},
  })
  const failResult = await failed.done
  assert.equal(failResult.ok, false)
  assert.match(failResult.error, /模拟 OpenCode 失败/)
})

test('OpenCode models list, session list/export parser and registry availability', async () => {
  assert.deepEqual(await opencode.listModels(), ['opencode/fake-free', 'opencode-go/fake-paid', 'opencode/fake-model'])
  const agents = agentRegistry.listAgents()
  assert.equal(agents.find((item) => item.id === 'opencode')?.label, 'OpenCode')
  assert.equal(agents.find((item) => item.id === 'opencode')?.available, true)

  const workDir = mkdtempSync(path.join(os.tmpdir(), 'cb-pocket-opencode-sessions-'))
  const prevDir = process.env.FAKE_OPENCODE_SESSION_DIR
  process.env.FAKE_OPENCODE_SESSION_DIR = workDir
  try {
    const fakeProject = { id: 'p-history', path: workDir }
    const list = opencodeSessions.listOpenCodeSessions(fakeProject)
    assert.equal(list.length, 2)
    assert.equal(list[0].sessionId, 'ses_fake_1')
    assert.equal(list[0].title, 'Fake OpenCode 历史')
    assert.equal(list[1].title, 'OpenCode 会话')
    assert.equal(list[0].updatedAt, new Date(1797414000000).toISOString())

    const history = opencodeSessions.readOpenCodeSession(fakeProject, 'ses_fake_1')
    assert.equal(history.title, 'Fake OpenCode 历史')
    assert.deepEqual(history.messages.map((item) => [item.role, item.text]), [
      ['user', 'OpenCode 历史提问'],
      ['assistant', 'OpenCode 历史回复'],
      ['user', '第二轮追问'],
    ])
    assert.equal(history.preview, '第二轮追问')

    const fallbackTitle = opencodeSessions.readOpenCodeSession(fakeProject, 'ses_fake_2')
    assert.equal(fallbackTitle.title, 'OpenCode 历史提问')
    assert.equal(opencodeSessions.readOpenCodeSession(fakeProject, 'ses_missing'), null)
    assert.equal(opencodeSessions.readOpenCodeSession(fakeProject, '../bad'), null)
    assert.equal(opencodeSessions.readOpenCodeSession(fakeProject, 'ses_nodir'), null)
    assert.equal(opencodeSessions.readOpenCodeSession(fakeProject, 'ses_other'), null)
  } finally {
    if (prevDir === undefined) delete process.env.FAKE_OPENCODE_SESSION_DIR
    else process.env.FAKE_OPENCODE_SESSION_DIR = prevDir
    rmSync(workDir, { recursive: true, force: true })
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

test('Node server switches to OpenCode driver with real protocol round-trip and history', async () => {
  const stateDir = mkdtempSync(path.join(os.tmpdir(), 'cb-pocket-opencode-server-'))
  const projectsDir = path.join(stateDir, 'projects')
  const fixtureProject = path.join(os.homedir(), `.agentdock-opencode-test-${process.pid}-${Date.now()}`)
  mkdirSync(fixtureProject, { recursive: true })
  mkdirSync(path.join(projectsDir, 'fixture'), { recursive: true })
  const openCodeDb = path.join(stateDir, 'opencode.db')
  {
    const db = new DatabaseSync(openCodeDb)
    db.exec(`
      create table project (id text primary key, worktree text, name text, time_active integer, time_archived integer);
      create table session_v2 (id text primary key, project_id text, parent_id text, time_updated integer, time_archived integer);
    `)
    db.prepare('insert into project (id, worktree, name, time_active, time_archived) values (?,?,?,?,?)').run(
      'proj_open',
      fixtureProject.replace(/\\/g, '/'),
      'OpenCode Fixture',
      Date.now(),
      null,
    )
    db.prepare('insert into session_v2 (id, project_id, parent_id, time_updated, time_archived) values (?,?,?,?,?)').run(
      'ses_fake_1',
      'proj_open',
      null,
      Date.now(),
      null,
    )
    db.close()
  }
  writeFileSync(
    path.join(projectsDir, 'fixture', 'session-1.jsonl'),
    `${JSON.stringify({ type: 'message', role: 'user', cwd: fixtureProject, content: [{ type: 'input_text', text: 'fixture session' }] })}\n`,
  )
  const token = 'opencode-agent-test-token'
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
      CB_CODEX_CLI: path.join(stateDir, 'missing-codex'),
      CODEX_HOME: path.join(stateDir, 'codex-home'),
      CB_OPENCODE_CLI: fixture,
      CB_OPENCODE_DB: openCodeDb,
      FAKE_OPENCODE_SESSION_DIR: fixtureProject,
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
    assert.equal(socket.ready.node.agents.find((item) => item.id === 'opencode')?.available, true)

    const send = (frame) => {
      const before = socket.inbox.length
      socket.ws.send(JSON.stringify(frame))
      return before
    }
    const waitFrame = (from, type, predicate = () => true, timeoutMs = 15_000) =>
      waitFor(() => socket.inbox.slice(from).find((message) => message.type === type && predicate(message)), timeoutMs, type)

    // 1) 切到 OpenCode
    let from = send({ type: 'agent:set', agent: 'opencode', requestId: 'oc-set-1' })
    const nodeOpen = await waitFrame(from, 'node', (message) => message.node.agent === 'opencode')
    assert.equal(nodeOpen.node.agentLabel, 'OpenCode')
    assert.deepEqual(nodeOpen.node.models, ['opencode/fake-free', 'opencode-go/fake-paid', 'opencode/fake-model'])
    const projectsOpen = socket.inbox.slice(from).find((message) => message.type === 'projects')
    assert.ok(projectsOpen, '切到 OpenCode 后应刷新项目列表')
    assert.deepEqual(projectsOpen.projects.map((item) => item.id), [projectId], 'OpenCode 项目列表应来自 OpenCode 数据库工作区')
    assert.equal(projectsOpen.projects[0].name, 'OpenCode Fixture')
    assert.equal(JSON.parse(readFileSync(path.join(stateDir, 'node.json'), 'utf8')).agent, 'opencode')

    // 2) ask 模式命令审批允许
    from = send({
      type: 'chat:send',
      projectId,
      text: 'NEED_PERMISSION',
      requestId: 'oc-allow',
      model: 'opencode/fake-free',
      permissionMode: 'ask',
    })
    const ask = await waitFrame(from, 'approval:request')
    assert.equal(ask.approval.toolName, 'Bash')
    assert.equal(ask.approval.rawInput.command, 'echo opencode-ok')
    socket.ws.send(JSON.stringify({ type: 'approval:respond', id: ask.approval.id, decision: 'allow' }))
    const doneAllow = await waitFrame(from, 'turn:done', (message) => message.requestId === 'oc-allow')
    assert.equal(doneAllow.ok, true)
    assert.match(doneAllow.sessionId, /^ses_fake_/)
    const textAllow = socket.inbox.slice(from).filter((message) => message.type === 'turn:text').map((message) => message.text).join('')
    assert.match(textAllow, /已允许并执行/)

    // 3) edits 模式文件修改自动通过（不弹审批）
    from = send({
      type: 'chat:send',
      projectId,
      text: 'NEED_PERMISSION FILE_CHANGE',
      requestId: 'oc-edits',
      model: 'opencode/fake-free',
      permissionMode: 'edits',
    })
    const doneEdits = await waitFrame(from, 'turn:done', (message) => message.requestId === 'oc-edits')
    assert.equal(doneEdits.ok, true)
    assert.equal(
      socket.inbox.slice(from).some((message) => message.type === 'approval:request'),
      false,
      '自动接受编辑模式下文件修改不应弹审批',
    )
    const textEdits = socket.inbox.slice(from).filter((message) => message.type === 'turn:text').map((message) => message.text).join('')
    assert.match(textEdits, /文件修改已允许/)

    // 4) 历史会话列表与导出
    from = send({ type: 'sessions:list', projectId })
    const sessionsFrame = await waitFrame(from, 'sessions', (message) => message.projectId === projectId)
    assert.equal(sessionsFrame.sessions.length, 2)
    assert.equal(sessionsFrame.sessions[0].sessionId, 'ses_fake_1')
    from = send({ type: 'thread:get', projectId, sessionId: 'ses_fake_1' })
    const historyFrame = await waitFrame(from, 'thread', (message) => message.projectId === projectId && message.thread?.history)
    assert.equal(historyFrame.history.title, 'Fake OpenCode 历史')
    assert.equal(historyFrame.thread.messages.length, 3)
    assert.equal(historyFrame.thread.agent, 'opencode')

    // 5) 运行中拒绝切换 Agent；停止后可切回 CodeBuddy
    from = send({ type: 'chat:send', projectId, text: 'SLOW_TURN', requestId: 'oc-slow', model: 'opencode/fake-free', permissionMode: 'ask' })
    await waitFrame(from, 'turn:text', (message) => /开始执行/.test(message.text || ''))
    const busyFrom = send({ type: 'agent:set', agent: 'codebuddy', requestId: 'oc-busy' })
    const busyError = await waitFrame(busyFrom, 'error', (message) => message.requestId === 'oc-busy')
    assert.match(busyError.message, /正在运行/)
    socket.ws.send(JSON.stringify({ type: 'chat:stop', projectId }))
    const doneSlow = await waitFrame(from, 'turn:done', (message) => message.requestId === 'oc-slow')
    assert.equal(doneSlow.stopped, true)

    from = send({ type: 'agent:set', agent: 'codebuddy', requestId: 'oc-set-back' })
    const nodeBack = await waitFrame(from, 'node', (message) => message.node.agent === 'codebuddy')
    assert.equal(nodeBack.node.agentLabel, 'CodeBuddy')
    assert.equal(JSON.parse(readFileSync(path.join(stateDir, 'node.json'), 'utf8')).agent, 'codebuddy')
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

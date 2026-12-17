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
const fixture = path.join(root, 'tests', 'fixtures', 'fake-acp-cli.mjs')
process.env.CB_CLI = fixture
const { runTurn } = await import('../node/lib/acp.mjs')

const project = { path: root }

function collect() {
  const events = []
  return { events, onEvent: (event) => events.push(event) }
}

test('ACP permission allow runs the tool and continues the turn', async () => {
  const { events, onEvent } = collect()
  const asks = []
  const turn = runTurn({
    project,
    prompt: 'NEED_PERMISSION',
    sessionId: null,
    allowWrite: false,
    model: 'fake-model',
    onEvent,
    onPermissionRequest: async (request) => {
      asks.push(request)
      return 'allow'
    },
  })
  const result = await turn.done
  assert.equal(result.ok, true)
  assert.equal(asks.length, 1)
  assert.equal(asks[0].toolName, 'Bash')
  assert.equal(asks[0].kind, 'execute')
  assert.equal(asks[0].rawInput.command, 'echo approved')
  const init = events.find((event) => event.type === 'init')
  assert.equal(init.model, 'fake-model')
  const toolResult = events.find((event) => event.type === 'tool-result')
  assert.match(toolResult.output, /Stdout: approved/)
  assert.equal(toolResult.isError, false)
  const text = events.filter((event) => event.type === 'text').map((event) => event.text).join('')
  assert.equal(text, '已允许并执行')
})

test('ACP permission reject stops the turn and marks the tool rejected', async () => {
  const { events, onEvent } = collect()
  const turn = runTurn({
    project,
    prompt: 'NEED_PERMISSION',
    sessionId: null,
    allowWrite: false,
    model: 'fake-model',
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
  assert.equal(events.filter((event) => event.type === 'text').length, 0)
})

test('ACP normal turn streams chunks and reports the selected model', async () => {
  const { events, onEvent } = collect()
  const turn = runTurn({
    project,
    prompt: '只回复收到',
    sessionId: null,
    allowWrite: false,
    model: 'hy4flash-free',
    onEvent,
  })
  const result = await turn.done
  assert.equal(result.ok, true)
  assert.equal(result.sessionId, 'fake-session-1')
  const init = events.find((event) => event.type === 'init')
  assert.equal(init.model, 'hy4flash-free')
  const text = events.filter((event) => event.type === 'text').map((event) => event.text).join('')
  assert.equal(text, '收到')
})

test('ACP unknown model fails clearly before prompting', async () => {
  const { events, onEvent } = collect()
  const turn = runTurn({
    project,
    prompt: 'hello',
    sessionId: null,
    allowWrite: false,
    model: 'bad-model',
    onEvent,
  })
  const result = await turn.done
  assert.equal(result.ok, false)
  assert.match(result.error, /切换模型失败/)
  assert.equal(events.some((event) => event.type === 'text'), false)
})

test('ACP stop aborts a slow turn', async () => {
  const { onEvent } = collect()
  let resolveStarted
  const started = new Promise((resolve) => {
    resolveStarted = resolve
  })
  const turn = runTurn({
    project,
    prompt: 'SLOW_TURN',
    sessionId: null,
    allowWrite: false,
    model: 'fake-model',
    onEvent: (event) => {
      onEvent(event)
      if (event.type === 'text' && event.text.includes('开始执行')) resolveStarted()
    },
  })
  await started
  turn.stop()
  const result = await turn.done
  assert.equal(result.ok, false)
  assert.equal(result.stopped, true)
})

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

test('ACP server bridge: allow, reject, reconnect pending ask, and stop', async () => {
  const stateDir = mkdtempSync(path.join(os.tmpdir(), 'cb-pocket-approval-test-'))
  const projectsDir = path.join(stateDir, 'projects')
  // 扫描器会跳过 os.tmpdir() 下的项目，所以夹具空间建在用户目录下的临时目录，结束时清理。
  const fixtureProject = path.join(os.homedir(), `.codebuddy-pocket-test-project-${process.pid}-${Date.now()}`)
  mkdirSync(fixtureProject, { recursive: true })
  mkdirSync(path.join(projectsDir, 'fixture'), { recursive: true })
  writeFileSync(
    path.join(projectsDir, 'fixture', 'session-1.jsonl'),
    `${JSON.stringify({
      type: 'message',
      role: 'user',
      cwd: fixtureProject,
      content: [{ type: 'input_text', text: 'fixture session' }],
    })}\n`,
  )
  const token = 'approval-test-token'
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
  // 预置一条“上次进程没跑完”的线程：节点启动时应收尾，避免重连后永远显示执行中。
  writeFileSync(
    path.join(stateDir, 'threads.json'),
    JSON.stringify({
      version: 1,
      threads: {
        'p-orphan': {
          projectId: 'p-orphan',
          agent: 'codebuddy',
          sessionId: 'orphan-session',
          updatedAt: new Date().toISOString(),
          messages: [
            {
              id: 'a-orphan',
              role: 'assistant',
              time: new Date().toISOString(),
              streaming: true,
              blocks: [
                { id: 'b1', kind: 'text', text: '半截回复' },
                { id: 'b2', kind: 'tool', name: 'Bash', status: 'running', input: {} },
              ],
            },
          ],
        },
      },
    }),
  )
  const port = await freePort()
  const server = spawn(process.execPath, [path.join(root, 'node', 'server.mjs')], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      CB_POCKET_HOME: stateDir,
      CB_CLI: fixture,
      CB_CODEX_CLI: path.join(stateDir, 'missing-codex'),
      CODEX_HOME: path.join(stateDir, 'codex-home'),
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
    await waitFor(() => {
      try {
        return logs.includes('桌面节点已启动')
      } catch {
        return false
      }
    }, 20_000, '服务器启动')
    const orphanThread = JSON.parse(readFileSync(path.join(stateDir, 'threads.json'), 'utf8')).threads['p-orphan']
    assert.equal(orphanThread.messages[0].streaming, false, '启动时应收尾上次未完成的 streaming 消息')
    assert.match(orphanThread.messages[0].error, /节点已重启/)
    assert.equal(orphanThread.messages[0].blocks[1].status, 'error')
    socket = await connect()
    const projectId = socket.ready.projects[0]?.id
    assert.ok(projectId, '需要至少一个真实项目')

    const send = (frame) => {
      const before = socket.inbox.length
      socket.ws.send(JSON.stringify(frame))
      return before
    }
    const waitFrame = (from, type, predicate = () => true, timeoutMs = 15_000) =>
      waitFor(
        () => socket.inbox.slice(from).find((message) => message.type === type && predicate(message)),
        timeoutMs,
        type,
      )

    // 0) rejected chat:send carries projectId so the client can release busy state
    let from = send({ type: 'chat:send', projectId, text: '   ', requestId: 'req-empty', model: 'fake-model' })
    const emptyError = await waitFrame(from, 'error', (message) => message.requestId === 'req-empty')
    assert.equal(emptyError.projectId, projectId)

    // 1) allow once
    from = send({ type: 'chat:send', projectId, text: 'NEED_PERMISSION', requestId: 'req-allow', model: 'fake-model' })
    const askAllow = await waitFrame(from, 'approval:request')
    assert.equal(askAllow.approval.toolName, 'Bash')
    assert.equal(askAllow.approval.rawInput.command, 'echo approved')
    socket.ws.send(JSON.stringify({ type: 'approval:respond', id: askAllow.approval.id, decision: 'allow' }))
    const doneAllow = await waitFrame(from, 'turn:done', (message) => message.requestId === 'req-allow')
    assert.equal(doneAllow.ok, true)
    assert.equal(doneAllow.cliModel, 'fake-model')
    const toolResultAllow = socket.inbox.slice(from).find((message) => message.type === 'turn:tool-result')
    assert.equal(toolResultAllow.isError, false)
    const textAllow = socket.inbox.slice(from).filter((message) => message.type === 'turn:text').map((message) => message.text).join('')
    assert.match(textAllow, /已允许并执行/)

    // 2) reject
    from = send({ type: 'chat:send', projectId, text: 'NEED_PERMISSION', requestId: 'req-reject', model: 'fake-model' })
    const askReject = await waitFrame(from, 'approval:request')
    socket.ws.send(JSON.stringify({ type: 'approval:respond', id: askReject.approval.id, decision: 'reject' }))
    const doneReject = await waitFrame(from, 'turn:done', (message) => message.requestId === 'req-reject')
    assert.equal(doneReject.ok, false)
    assert.equal(doneReject.stopped, true)
    const toolResultReject = socket.inbox.slice(from).find((message) => message.type === 'turn:tool-result')
    assert.equal(toolResultReject.isError, true)

    // 3) reconnect while pending ask
    from = send({ type: 'chat:send', projectId, text: 'NEED_PERMISSION', requestId: 'req-reconnect', model: 'fake-model' })
    const askReconnect = await waitFrame(from, 'approval:request')
    socket.ws.close()
    socket = await connect()
    assert.equal(socket.ready.pendingAsks?.some((ask) => ask.id === askReconnect.approval.id), true, '重连后应补发未决确认')
    socket.ws.send(JSON.stringify({ type: 'approval:respond', id: askReconnect.approval.id, decision: 'allow' }))
    await waitFrame(0, 'turn:done', (message) => message.requestId === 'req-reconnect', 20_000)

    // 4) stop turn while waiting for approval
    from = send({ type: 'chat:send', projectId, text: 'NEED_PERMISSION', requestId: 'req-stop', model: 'fake-model' })
    const askStop = await waitFrame(from, 'approval:request')
    socket.ws.send(JSON.stringify({ type: 'chat:stop', projectId }))
    const doneStop = await waitFrame(from, 'turn:done', (message) => message.requestId === 'req-stop')
    assert.equal(doneStop.stopped, true)
    const resolvedStop = await waitFrame(
      from,
      'approval:resolved',
      (message) => message.id === askStop.approval.id && message.reason === 'stopped',
    )
    assert.equal(resolvedStop.decision, 'reject')
    // 重新握手后不应再出现已经结束的确认请求
    socket.ws.close()
    socket = await connect()
    assert.equal(socket.ready.pendingAsks?.length ?? 0, 0)

    // 5) 完全访问模式开局：不弹确认，工具直接执行
    from = send({
      type: 'chat:send',
      projectId,
      text: 'NEED_PERMISSION',
      requestId: 'req-full',
      model: 'fake-model',
      permissionMode: 'full',
    })
    const doneFull = await waitFrame(from, 'turn:done', (message) => message.requestId === 'req-full')
    assert.equal(doneFull.ok, true)
    assert.equal(socket.inbox.slice(from).some((message) => message.type === 'approval:request'), false)
    const textFull = socket.inbox.slice(from).filter((message) => message.type === 'turn:text').map((message) => message.text).join('')
    assert.match(textFull, /已完全访问执行/)

    // 6) 确认窗快捷入口：中途切 fullAccess 并允许这次操作
    from = send({
      type: 'chat:send',
      projectId,
      text: 'NEED_PERMISSION',
      requestId: 'req-full-shortcut',
      model: 'fake-model',
      permissionMode: 'ask',
    })
    const askShortcut = await waitFrame(from, 'approval:request')
    socket.ws.send(
      JSON.stringify({ type: 'approval:respond', id: askShortcut.approval.id, decision: 'allow', permissionMode: 'full' }),
    )
    const doneShortcut = await waitFrame(from, 'turn:done', (message) => message.requestId === 'req-full-shortcut')
    assert.equal(doneShortcut.ok, true)
    const textShortcut = socket.inbox.slice(from).filter((message) => message.type === 'turn:text').map((message) => message.text).join('')
    assert.match(textShortcut, /完全访问已生效/)

    // 7) permission:set 在当前轮中途切换权限
    from = send({
      type: 'chat:send',
      projectId,
      text: 'NEED_PERMISSION',
      requestId: 'req-mid-set',
      model: 'fake-model',
      permissionMode: 'ask',
    })
    const askMid = await waitFrame(from, 'approval:request')
    socket.ws.send(JSON.stringify({ type: 'permission:set', projectId, mode: 'full', requestId: 'mid-set-1' }))
    await new Promise((resolve) => setTimeout(resolve, 400))
    socket.ws.send(JSON.stringify({ type: 'approval:respond', id: askMid.approval.id, decision: 'allow' }))
    const doneMid = await waitFrame(from, 'turn:done', (message) => message.requestId === 'req-mid-set')
    assert.equal(doneMid.ok, true)
    const textMid = socket.inbox.slice(from).filter((message) => message.type === 'turn:text').map((message) => message.text).join('')
    assert.match(textMid, /完全访问已生效/)

    // 7b) 完全访问切换失败：报错且不放行当前确认
    from = send({
      type: 'chat:send',
      projectId,
      text: 'NEED_PERMISSION FAIL_SET_MODE',
      requestId: 'req-fail-full',
      model: 'fake-model',
      permissionMode: 'ask',
    })
    const askFail = await waitFrame(from, 'approval:request')
    socket.ws.send(
      JSON.stringify({
        type: 'approval:respond',
        id: askFail.approval.id,
        decision: 'allow',
        permissionMode: 'full',
        requestId: 'fail-full-1',
      }),
    )
    const failFrame = await waitFrame(from, 'error', (message) => message.requestId === 'fail-full-1')
    assert.match(failFrame.message, /切换完全访问失败/)
    assert.equal(
      socket.inbox.slice(from).some((message) => message.type === 'approval:resolved' && message.id === askFail.approval.id),
      false,
      '切换失败时不能放行或关闭确认请求',
    )
    assert.equal(socket.inbox.slice(from).some((message) => message.type === 'turn:done'), false)
    socket.ws.send(JSON.stringify({ type: 'approval:respond', id: askFail.approval.id, decision: 'reject' }))
    const doneFail = await waitFrame(from, 'turn:done', (message) => message.requestId === 'req-fail-full')
    assert.equal(doneFail.stopped, true)

    // 8) 旧版 allowWrite 布尔仍按“自动接受编辑”处理
    from = send({
      type: 'chat:send',
      projectId,
      text: 'NEED_PERMISSION',
      requestId: 'req-legacy',
      model: 'fake-model',
      allowWrite: true,
    })
    const askLegacy = await waitFrame(from, 'approval:request')
    socket.ws.send(JSON.stringify({ type: 'approval:respond', id: askLegacy.approval.id, decision: 'reject' }))
    const doneLegacy = await waitFrame(from, 'turn:done', (message) => message.requestId === 'req-legacy')
    assert.equal(doneLegacy.stopped, true)
    from = send({ type: 'chat:send', projectId, text: 'REPORT_MODE', requestId: 'req-mode-report', model: 'fake-model', allowWrite: true })
    const doneReport = await waitFrame(from, 'turn:done', (message) => message.requestId === 'req-mode-report')
    assert.equal(doneReport.ok, true)
    const reportText = socket.inbox.slice(from).filter((message) => message.type === 'turn:text').map((message) => message.text).join('')
    assert.match(reportText, /MODE:acceptEdits/)

    // 计划 / 问答模式：真实下发到 ACP 会话模式
    from = send({ type: 'chat:send', projectId, text: 'REPORT_MODE', requestId: 'req-chat-plan', model: 'fake-model', chatMode: 'plan' })
    const planStart = await waitFrame(from, 'turn:start', (message) => message.requestId === 'req-chat-plan')
    assert.equal(planStart.chatMode, 'plan')
    await waitFrame(from, 'turn:done', (message) => message.requestId === 'req-chat-plan')
    const planText = socket.inbox.slice(from).filter((message) => message.type === 'turn:text').map((message) => message.text).join('')
    assert.match(planText, /MODE:plan/)

    from = send({ type: 'chat:send', projectId, text: 'REPORT_MODE', requestId: 'req-chat-qa', model: 'fake-model', chatMode: 'qa' })
    await waitFrame(from, 'turn:done', (message) => message.requestId === 'req-chat-qa')
    const qaText = socket.inbox.slice(from).filter((message) => message.type === 'turn:text').map((message) => message.text).join('')
    assert.match(qaText, /MODE:dontAsk/)

    // 9) 节点侧空间备注：保存、广播、持久化、清空
    from = send({ type: 'note:set', projectId, note: '  岑科 后端  ' })
    const noteEvent = await waitFrame(from, 'note', (message) => message.projectId === projectId)
    assert.equal(noteEvent.note, '岑科 后端')
    const storedAfterSet = JSON.parse(readFileSync(path.join(stateDir, 'node.json'), 'utf8'))
    assert.equal(storedAfterSet.notes[projectId], '岑科 后端')
    from = send({ type: 'note:set', projectId, note: '   ' })
    const cleared = await waitFrame(from, 'note', (message) => message.projectId === projectId)
    assert.equal(cleared.note, '')
    const storedAfterClear = JSON.parse(readFileSync(path.join(stateDir, 'node.json'), 'utf8'))
    assert.equal(storedAfterClear.notes[projectId], undefined)

    // 10) 重连恢复执行状态：ready.running 带运行中的轮次；历史读不到时 fallback 不丢实时线程
    from = send({ type: 'chat:send', projectId, text: 'SLOW_TURN', requestId: 'req-reconnect-state', model: 'fake-model' })
    const slowStart = await waitFrame(from, 'turn:start', (message) => message.requestId === 'req-reconnect-state')
    await waitFrame(from, 'turn:text', (message) => message.requestId === 'req-reconnect-state' && message.text.includes('开始执行'))
    socket.ws.close()
    socket = await connect()
    const runningEntry = (socket.ready.running || []).find((item) => item.projectId === projectId)
    assert.ok(runningEntry, '重连后 ready.running 应包含运行中的项目')
    assert.equal(runningEntry.requestId, 'req-reconnect-state')
    assert.equal(runningEntry.messageId, slowStart.messageId)

    // 运行中的项目拉实时线程：包含 streaming 的助手消息与已产出的文本
    from = send({ type: 'thread:get', projectId })
    const liveThread = await waitFrame(from, 'thread', (message) => message.projectId === projectId)
    const streamingMessage = liveThread.thread.messages.find((message) => message.streaming)
    assert.ok(streamingMessage, '实时线程应保留 streaming 消息')
    assert.equal(
      (streamingMessage.blocks || []).some((block) => block.kind === 'text' && block.text.includes('开始执行')),
      true,
    )

    // 记住的历史会话读不到时：fallback 返回实时线程，不再回 error
    from = send({ type: 'thread:get', projectId, sessionId: 'gone-session', fallback: true })
    const fallbackThread = await waitFrame(from, 'thread', (message) => message.projectId === projectId)
    assert.equal(fallbackThread.missingSessionId, 'gone-session')
    assert.equal(fallbackThread.thread.messages.some((message) => message.streaming), true)

    // 显式请求（不带 fallback）仍按原语义报错
    from = send({ type: 'thread:get', projectId, sessionId: 'gone-session' })
    const missingError = await waitFrame(from, 'error')
    assert.match(missingError.message, /找不到这个历史会话/)

    // 历史会话分页：limit 只返回最近 N 条并带 page 元数据
    from = send({ type: 'thread:get', projectId, sessionId: 'session-1', limit: 1, offset: 0 })
    const pagedThread = await waitFrame(from, 'thread', (message) => message.projectId === projectId && message.thread?.page)
    assert.equal(pagedThread.thread.page.total, 1)
    assert.equal(pagedThread.thread.page.hasMore, false)
    assert.equal(pagedThread.thread.messages.length, 1)

    socket.ws.send(JSON.stringify({ type: 'chat:stop', projectId }))
    const doneState = await waitFrame(0, 'turn:done', (message) => message.requestId === 'req-reconnect-state')
    assert.equal(doneState.stopped, true)

    // 11) 没有在跑的轮次时再点停止：节点补一帧 turn:done，解除手机的“执行中”
    const beforeHeal = socket.inbox.length
    socket.ws.send(JSON.stringify({ type: 'chat:stop', projectId }))
    const healed = await waitFrame(
      beforeHeal,
      'turn:done',
      (message) => message.projectId === projectId && message.stopped === true && !message.requestId,
    )
    assert.equal(healed.ok, true)
  } catch (error) {
    error.message = `${error.message}\n--- server logs ---\n${logs.slice(-1500)}`
    throw error
  } finally {
    socket?.ws.close()
    server.kill()
    await new Promise((resolve) => setTimeout(resolve, 300))
    rmSync(stateDir, { recursive: true, force: true })
    rmSync(fixtureProject, { recursive: true, force: true })
  }
})

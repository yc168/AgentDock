#!/usr/bin/env node
/**
 * 测试用假 Codex CLI：模拟 `codex app-server` 的 JSON-RPC over stdio。
 * 通过提示词关键字触发行为：
 *   NEED_PERMISSION          → 命令执行审批（允许/拒绝）
 *   NEED_PERMISSION FILE_CHANGE → 文件修改审批
 *   SLOW_TURN                → 输出开头后挂起，等待 turn/interrupt
 *   FAIL_TURN                → turn/completed status=failed
 *   REPORT_* / 其它          → 回显线程、策略、模型与提示词
 */
import readline from 'node:readline'

const argv = process.argv.slice(2)
if (!argv.includes('app-server') && argv.includes('--version')) {
  process.stdout.write('fake-codex 0.178.0\n')
  process.exit(0)
}

let threadSeq = 0
let turnSeq = 0
let serverReqSeq = 0
const sessions = new Map()
const pendingApprovals = new Map()
const pendingTurns = new Map()

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function fail(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } })
}

function notify(method, params) {
  send({ jsonrpc: '2.0', method, params })
}

function emitCompletedTurn(threadId, turnId, status, extra = {}) {
  notify('turn/completed', {
    threadId,
    turn: {
      id: turnId,
      status,
      items: [],
      durationMs: 5,
      ...extra,
    },
  })
}

function requestApproval(turn, request) {
  const id = `srv-approval-${++serverReqSeq}`
  pendingApprovals.set(id, { ...turn, request })
  send({ jsonrpc: '2.0', id, method: request.method, params: request.params })
  return id
}

function handleApprovalResult(id, result) {
  const pending = pendingApprovals.get(id)
  if (!pending) return
  pendingApprovals.delete(id)
  const { threadId, turnId, request } = pending
  const decision = typeof result?.decision === 'string' ? result.decision : ''
  const allowed = ['accept', 'acceptForSession', 'approved', 'approved_for_session'].includes(decision)
  if (request.kind === 'command') {
    if (!allowed) {
      notify('item/completed', {
        threadId,
        turnId,
        item: {
          id: request.itemId,
          type: 'commandExecution',
          command: request.command || 'echo codex-approved',
          status: 'declined',
          exitCode: null,
          aggregatedOutput: '',
        },
      })
      emitCompletedTurn(threadId, turnId, 'interrupted')
      return
    }
    notify('item/commandExecution/outputDelta', {
      threadId,
      turnId,
      itemId: request.itemId,
      delta: request.step === 2 ? 'codex-second\n' : 'codex-approved\n',
    })
    notify('item/completed', {
      threadId,
      turnId,
      item: {
        id: request.itemId,
        type: 'commandExecution',
        command: request.command || 'echo codex-approved',
        cwd: request.cwd,
        status: 'completed',
        exitCode: 0,
        aggregatedOutput: request.step === 2 ? 'codex-second\n' : 'codex-approved\n',
      },
    })
    if (request.step === 1) {
      notify('item/started', {
        threadId,
        turnId,
        item: {
          id: 'cmd-2',
          type: 'commandExecution',
          command: 'echo codex-second',
          cwd: request.cwd || '',
          status: 'inProgress',
        },
      })
      requestApproval(pending, {
        kind: 'command',
        step: 2,
        itemId: 'cmd-2',
        command: 'echo codex-second',
        cwd: request.cwd || '',
        method: 'item/commandExecution/requestApproval',
        params: {
          itemId: 'cmd-2',
          threadId,
          turnId,
          command: 'echo codex-second',
          cwd: request.cwd || '',
          reason: '运行第二条测试命令',
          startedAtMs: Date.now(),
        },
      })
      return
    }
    streamReply(threadId, turnId, 'msg-reply', request.step === 2 ? '两次都已允许' : '已允许并执行')
    emitCompletedTurn(threadId, turnId, 'completed')
    return
  }
  if (request.kind === 'file') {
    if (!allowed) {
      notify('item/completed', {
        threadId,
        turnId,
        item: { id: request.itemId, type: 'fileChange', status: 'declined', changes: request.changes },
      })
      emitCompletedTurn(threadId, turnId, 'interrupted')
      return
    }
    notify('item/completed', {
      threadId,
      turnId,
      item: { id: request.itemId, type: 'fileChange', status: 'completed', changes: request.changes },
    })
    streamReply(threadId, turnId, 'msg-reply', '文件修改已允许')
    emitCompletedTurn(threadId, turnId, 'completed')
  }
}

function streamReply(threadId, turnId, itemId, text) {
  notify('item/started', {
    threadId,
    turnId,
    item: { id: itemId, type: 'agentMessage', text: '', phase: null },
  })
  for (const char of text) {
    notify('item/agentMessage/delta', { threadId, turnId, itemId, delta: char })
  }
  notify('item/completed', {
    threadId,
    turnId,
    item: { id: itemId, type: 'agentMessage', text, phase: null },
  })
}

function startTurnScenario(params, forcedTurnId) {
  const threadId = String(params.threadId || '')
  const session = sessions.get(threadId)
  const turnId = forcedTurnId || `turn-${++turnSeq}`
  const prompt = (params.input || []).map((item) => item.text || '').join('')
  if (!session) return
  const turn = { threadId, turnId, prompt, params, session }
  const policy = `${params.approvalPolicy || session.approvalPolicy}|${JSON.stringify(params.sandboxPolicy || {})}`
  if (prompt.includes('FAIL_TURN')) {
    emitCompletedTurn(threadId, turnId, 'failed', {
      error: { message: '模拟 Codex 失败' },
    })
    return
  }
  if (prompt.includes('SLOW_TURN')) {
    notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress', items: [] } })
    notify('item/started', {
      threadId,
      turnId,
      item: { id: 'msg-slow', type: 'agentMessage', text: '' },
    })
    notify('item/agentMessage/delta', { threadId, turnId, itemId: 'msg-slow', delta: '开始执行' })
    pendingTurns.set(turnId, { threadId, turnId, prompt, params, session })
    return
  }
  if (prompt.includes('CANCEL_APPROVAL')) {
    notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress', items: [] } })
    notify('item/started', {
      threadId,
      turnId,
      item: { id: 'cmd-cancel', type: 'commandExecution', command: 'echo cancelled', status: 'inProgress' },
    })
    const reqId = requestApproval(turn, {
      kind: 'command',
      itemId: 'cmd-cancel',
      command: 'echo cancelled',
      method: 'item/commandExecution/requestApproval',
      params: {
        itemId: 'cmd-cancel',
        threadId,
        turnId,
        command: 'echo cancelled',
        reason: '等待期间被 Codex 取消',
        startedAtMs: Date.now(),
      },
    })
    setImmediate(() => {
      pendingApprovals.delete(reqId)
      notify('serverRequest/resolved', { requestId: reqId, threadId })
      notify('item/completed', {
        threadId,
        turnId,
        item: { id: 'cmd-cancel', type: 'commandExecution', command: 'echo cancelled', status: 'declined', exitCode: null, aggregatedOutput: '' },
      })
      streamReply(threadId, turnId, 'msg-cancel', '审批已取消')
      emitCompletedTurn(threadId, turnId, 'completed')
    })
    return
  }
  if (prompt.includes('NEED_TWO_PERMISSIONS')) {
    notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress', items: [] } })
    notify('item/started', {
      threadId,
      turnId,
      item: { id: 'cmd-1', type: 'commandExecution', command: 'echo codex-approved', status: 'inProgress' },
    })
    requestApproval(turn, {
      kind: 'command',
      step: 1,
      itemId: 'cmd-1',
      command: 'echo codex-approved',
      method: 'item/commandExecution/requestApproval',
      params: {
        itemId: 'cmd-1',
        threadId,
        turnId,
        command: 'echo codex-approved',
        reason: '运行第一条测试命令',
        startedAtMs: Date.now(),
      },
    })
    return
  }
  if (prompt.includes('NEED_PERMISSION FILE_CHANGE')) {
    notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress', items: [] } })
    const changes = [{ path: 'src/app.js', kind: { type: 'update' }, diff: '+const codex = true' }]
    notify('item/started', {
      threadId,
      turnId,
      item: { id: 'fc-1', type: 'fileChange', status: 'inProgress', changes },
    })
    requestApproval(turn, {
      kind: 'file',
      itemId: 'fc-1',
      changes,
      method: 'item/fileChange/requestApproval',
      params: {
        itemId: 'fc-1',
        threadId,
        turnId,
        startedAtMs: Date.now(),
        reason: '更新 src/app.js',
      },
    })
    return
  }
  if (prompt.includes('NEED_PERMISSION')) {
    notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress', items: [] } })
    notify('item/started', {
      threadId,
      turnId,
      item: {
        id: 'cmd-1',
        type: 'commandExecution',
        command: 'echo codex-approved',
        cwd: params.cwd || '',
        status: 'inProgress',
      },
    })
    requestApproval(turn, {
      kind: 'command',
      itemId: 'cmd-1',
      method: 'item/commandExecution/requestApproval',
      params: {
        itemId: 'cmd-1',
        threadId,
        turnId,
        command: 'echo codex-approved',
        cwd: params.cwd || '',
        reason: '运行测试命令',
        startedAtMs: Date.now(),
      },
    })
    return
  }
  if (prompt.includes('REPORT_')) {
    const text = `THREAD:${threadId}|POLICY:${session.approvalPolicy}|SANDBOX:${session.sandbox}|TURN_POLICY:${policy}|MODEL:${session.model}|PROMPT:${prompt}`
    notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress', items: [] } })
    streamReply(threadId, turnId, `msg-report-${turnSeq}`, text)
    emitCompletedTurn(threadId, turnId, 'completed')
    return
  }
  notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress', items: [] } })
  streamReply(threadId, turnId, `msg-${turnSeq}`, '收到')
  emitCompletedTurn(threadId, turnId, 'completed')
}

function handleRequest(message) {
  const { id, method, params = {} } = message
  if (method === 'initialize') {
    reply(id, { userAgent: 'fake-codex/0.178.0' })
    return
  }
  if (method === 'initialized') return
  if (method === 'model/list') {
    reply(id, {
      data: [
        { id: 'fake-codex-model', model: 'fake-codex-model', displayName: 'Fake Codex', hidden: false, isDefault: true },
        { id: 'gpt-5-codex', model: 'gpt-5-codex', displayName: 'GPT-5 Codex', hidden: false, isDefault: false },
        { id: 'fake-codex-model', model: 'fake-codex-model', displayName: 'Dup', hidden: false, isDefault: false },
      ],
      nextCursor: null,
    })
    return
  }
  if (method === 'thread/start') {
    const threadId = `codex-thread-${++threadSeq}`
    const session = {
      approvalPolicy: params.approvalPolicy || 'on-request',
      sandbox: params.sandbox || 'workspace-write',
      model: params.model || 'fake-codex-model',
      cwd: params.cwd || '',
      approvalsReviewer: params.approvalsReviewer || 'user',
    }
    sessions.set(threadId, session)
    reply(id, {
      thread: { id: threadId, model: session.model },
      model: session.model,
      approvalPolicy: session.approvalPolicy,
      sandbox: session.sandbox,
      cwd: session.cwd,
      approvalsReviewer: session.approvalsReviewer,
      instructionSources: [],
    })
    return
  }
  if (method === 'thread/resume') {
    const threadId = String(params.threadId || '')
    if (threadId === 'missing-thread') {
      fail(id, -32004, 'thread not found')
      return
    }
    let session = sessions.get(threadId)
    if (!session) {
      session = {
        approvalPolicy: params.approvalPolicy || 'on-request',
        sandbox: params.sandbox || 'workspace-write',
        model: params.model || 'fake-codex-model',
        cwd: params.cwd || '',
        approvalsReviewer: 'user',
      }
      sessions.set(threadId, session)
    } else {
      if (params.approvalPolicy) session.approvalPolicy = params.approvalPolicy
      if (params.sandbox) session.sandbox = params.sandbox
      if (params.model) session.model = params.model
    }
    reply(id, {
      thread: { id: threadId, model: session.model },
      model: session.model,
      approvalPolicy: session.approvalPolicy,
      sandbox: session.sandbox,
      cwd: session.cwd,
      approvalsReviewer: session.approvalsReviewer,
      instructionSources: [],
    })
    return
  }
  if (method === 'turn/start') {
    const threadId = String(params.threadId || '')
    const session = sessions.get(threadId)
    if (!session) {
      fail(id, -32004, 'thread not found')
      return
    }
    // 策略覆盖写回会话，供 REPORT_ 断言
    if (params.approvalPolicy) session.approvalPolicy = params.approvalPolicy
    const turnId = `turn-${++turnSeq}`
    reply(id, { turn: { id: turnId, status: 'inProgress', items: [] } })
    setImmediate(() => startTurnScenario(params, turnId))
    return
  }
  if (method === 'turn/interrupt') {
    const turnId = String(params.turnId || '')
    const pending = pendingTurns.get(turnId)
    if (pending) {
      pendingTurns.delete(turnId)
      notify('item/completed', {
        threadId: pending.threadId,
        turnId,
        item: { id: 'msg-slow', type: 'agentMessage', text: '开始执行' },
      })
      emitCompletedTurn(pending.threadId, turnId, 'interrupted')
    }
    reply(id, {})
    return
  }
  if (method === 'thread/read') {
    reply(id, { thread: { id: params.threadId, turns: [] } })
    return
  }
  if (message.method) {
    if (id !== undefined && id !== null) fail(id, -32601, `method not found: ${method}`)
  }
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
  if (message.method) {
    handleRequest(message)
    return
  }
  if (message.id !== undefined && pendingApprovals.has(message.id)) {
    handleApprovalResult(message.id, message.result)
  }
})

rl.on('close', () => {
  process.exit(0)
})

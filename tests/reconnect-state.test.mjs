import assert from 'node:assert/strict'
import test from 'node:test'
import { INTERRUPTED_TURN_ERROR, reconcileInterruptedThreads, runningTurns } from '../node/lib/threadState.mjs'
import { reconnectSessionFor, runningProjectIds, threadBusy } from '../src/live/reconnect.mjs'

test('runningTurns exposes turn metadata from the runs map', () => {
  const runs = new Map()
  runs.set('p-1', {
    cbTurn: { requestId: 'r-1', messageId: 'a-1', sessionId: 's-1', startedAt: '2026-12-16T00:00:00.000Z', agent: 'codebuddy' },
  })
  runs.set('p-2', {})
  const list = runningTurns(runs, 'codebuddy')
  assert.deepEqual(list[0], {
    projectId: 'p-1',
    requestId: 'r-1',
    messageId: 'a-1',
    sessionId: 's-1',
    startedAt: '2026-12-16T00:00:00.000Z',
    agent: 'codebuddy',
  })
  assert.equal(list[1].projectId, 'p-2')
  assert.equal(list[1].sessionId, null)
  assert.equal(list[1].agent, 'codebuddy')
  assert.deepEqual(runningTurns(undefined), [])
})

test('reconcileInterruptedThreads closes orphan streaming messages and running tools', () => {
  const threads = {
    'p-1': {
      messages: [
        { id: 'done', role: 'assistant', streaming: false, ok: true },
        {
          id: 'orphan',
          role: 'assistant',
          streaming: true,
          blocks: [
            { id: 'b1', kind: 'text', text: '半截' },
            { id: 'b2', kind: 'tool', status: 'running', output: '' },
            { id: 'b3', kind: 'tool', status: 'running', output: 'ok' },
          ],
        },
      ],
    },
    'p-2::codex': { messages: [{ id: 'orphan-2', role: 'assistant', streaming: true }] },
    'p-3': null,
  }
  const changed = reconcileInterruptedThreads(threads)
  assert.equal(changed, 2)
  const message = threads['p-1'].messages[1]
  assert.equal(message.streaming, false)
  assert.equal(message.ok, false)
  assert.equal(message.error, INTERRUPTED_TURN_ERROR)
  assert.equal(message.blocks[1].status, 'error')
  assert.equal(message.blocks[1].isError, true)
  assert.equal(message.blocks[2].status, 'done')
  assert.equal(threads['p-1'].messages[0].ok, true)
  assert.equal(threads['p-2::codex'].messages[0].error, INTERRUPTED_TURN_ERROR)
  // 再跑一次不应重复计数
  assert.equal(reconcileInterruptedThreads(threads), 0)
})

test('runningProjectIds accepts objects and plain ids', () => {
  assert.deepEqual([...runningProjectIds([{ projectId: 'a' }, 'b', null, {}])], ['a', 'b'])
  assert.equal(runningProjectIds(undefined).size, 0)
})

test('reconnectSessionFor prefers the live thread while running', () => {
  assert.equal(reconnectSessionFor(true, 's-1'), null)
  assert.equal(reconnectSessionFor(false, 's-1'), 's-1')
  assert.equal(reconnectSessionFor(false, null), null)
})

test('threadBusy keeps the server running state over a history snapshot', () => {
  assert.equal(threadBusy({ messages: [] }, true), true)
  assert.equal(threadBusy({ messages: [{ streaming: true }] }, false), true)
  assert.equal(threadBusy({ messages: [{ streaming: false }] }, false), false)
  assert.equal(threadBusy(undefined, false), false)
})

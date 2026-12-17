/**
 * 线程运行状态工具：
 *   - runningTurns：把内存里的 runs 变成可下发给手机的快照（断线重连时恢复执行中状态）；
 *   - reconcileInterruptedThreads：节点重启后收尾上一次进程遗留的 streaming 消息，
 *     否则重连后会一直显示“执行中”。纯函数，方便单测。
 */

export const INTERRUPTED_TURN_ERROR = '节点已重启，本轮执行被中断。'

export function runningTurns(runs, fallbackAgent = null) {
  const list = []
  if (!runs || typeof runs[Symbol.iterator] !== 'function') return list
  for (const [projectId, run] of runs) {
    const meta = run?.cbTurn || {}
    list.push({
      projectId,
      requestId: typeof meta.requestId === 'string' ? meta.requestId : '',
      messageId: typeof meta.messageId === 'string' ? meta.messageId : '',
      sessionId: typeof meta.sessionId === 'string' && meta.sessionId ? meta.sessionId : null,
      startedAt: typeof meta.startedAt === 'string' ? meta.startedAt : null,
      agent: typeof meta.agent === 'string' ? meta.agent : fallbackAgent,
    })
  }
  return list
}

export function reconcileInterruptedThreads(threads, error = INTERRUPTED_TURN_ERROR) {
  let changed = 0
  for (const thread of Object.values(threads || {})) {
    if (!thread || !Array.isArray(thread.messages)) continue
    for (const message of thread.messages) {
      if (!message || message.streaming !== true) continue
      message.streaming = false
      message.ok = false
      if (!message.error) message.error = error
      for (const block of Array.isArray(message.blocks) ? message.blocks : []) {
        if (!block || block.kind !== 'tool' || block.status !== 'running') continue
        const hasOutput = Boolean(String(block.output || '').trim())
        block.status = hasOutput ? (block.isError ? 'error' : 'done') : 'error'
        if (!hasOutput) block.isError = true
      }
      changed += 1
    }
  }
  return changed
}

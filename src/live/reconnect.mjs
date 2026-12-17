/**
 * 断线重连后的恢复策略（纯决策，不依赖 React / WebSocket，方便单测）。
 */

/**
 * ready.running（[{ projectId, ... }] 或 projectId 字符串数组）→ 运行中的项目集合。
 */
export function runningProjectIds(running) {
  const ids = new Set()
  for (const item of Array.isArray(running) ? running : []) {
    const projectId = typeof item === 'string' ? item : item?.projectId
    if (projectId) ids.add(String(projectId))
  }
  return ids
}

/**
 * 重连后补拉线程时用哪个历史会话：
 * 运行中的项目必须拉实时线程（null），否则只读历史线程会把执行状态覆盖掉。
 */
export function reconnectSessionFor(isRunning, requestedSession) {
  if (isRunning) return null
  return typeof requestedSession === 'string' && requestedSession ? requestedSession : null
}

/**
 * 线程快照是否代表“执行中”：服务端运行标记优先，其次看 streaming 消息。
 */
export function threadBusy(thread, isRunning) {
  if (isRunning) return true
  return Boolean(thread?.messages?.some((message) => message?.streaming))
}

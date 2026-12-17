/**
 * 合并历史会话分页（纯函数）：
 *   - offset>0 的页是更早的消息，前插到当前消息前面并按 id 去重；
 *   - 其它情况（首次加载 / 换会话）整体替换。
 */
export function mergeHistoryPage(current, incoming) {
  if (!incoming) return current
  const page = incoming.page
  if (!page || page.offset <= 0 || !current || current.sessionId !== incoming.sessionId) return incoming
  const existing = new Set((current.messages || []).map((message) => message.id))
  const older = (incoming.messages || []).filter((message) => !existing.has(message.id))
  return { ...current, ...incoming, messages: [...older, ...(current.messages || [])] }
}

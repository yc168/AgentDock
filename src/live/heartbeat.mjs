/**
 * 连接存活与停止升级（纯决策，不依赖 React / WebSocket，方便单测）。
 *
 * 背景：手机 Wi-Fi 半断线时 WebSocket 的 readyState 仍是 OPEN，停止帧会石沉大海，
 * 界面一直卡在“执行中”，只有退出 App 重连才恢复。这里把判定抽成纯函数：
 *   - isConnectionStale：长时间（默认 55s，含每 25s 一次的 ping/pong）收不到任何帧 → 判定半死；
 *   - stopEscalation：停止请求发出后到点仍 busy 时，决定重发还是强制重连。
 */

export const CONNECTION_STALE_MS = 55_000

/** 超过 staleMs 没有收到任何帧（消息或 pong），认为 WebSocket 已半死。 */
export function isConnectionStale(lastFrameAt, now, staleMs = CONNECTION_STALE_MS) {
  const seen = Number(lastFrameAt)
  const clock = Number(now)
  if (!Number.isFinite(seen) || !Number.isFinite(clock)) return false
  return clock - seen > staleMs
}

/**
 * 停止请求发出后的升级决策：
 * - busy 已消失 → none（本轮已经结束）
 * - 连接半死 → reconnect（重连后由 ready 快照恢复真实运行状态）
 * - 还没重发过 → resend（再发一次 chat:stop）
 * - 已重发仍 busy → wait（交给节点看门狗，界面提示用户看终端）
 */
export function stopEscalation({ busy, stale, retried }) {
  if (!busy) return 'none'
  if (stale) return 'reconnect'
  if (!retried) return 'resend'
  return 'wait'
}

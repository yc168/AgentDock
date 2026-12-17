/**
 * 历史会话分页切片（纯函数）：从末尾向前分页。
 * offset = 已经从末尾加载过的更早消息数；limit = 本次要取的条数（0 表示全量旧行为）。
 */
export function sliceFromEnd(items, { limit = 0, offset = 0 } = {}) {
  const list = Array.isArray(items) ? items : []
  const total = list.length
  const size = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 240) : 0
  // 没有 limit 时保持旧行为：offset 不生效，一次返回全部。
  const skip = size && Number.isInteger(offset) && offset > 0 ? offset : 0
  const end = Math.max(0, total - skip)
  const start = size ? Math.max(0, end - size) : 0
  return {
    items: list.slice(start, end),
    page: { total, offset: skip, limit: end - start, hasMore: start > 0 },
  }
}

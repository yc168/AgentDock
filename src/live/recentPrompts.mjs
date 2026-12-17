const RECENT_LIMIT = 5

/** 把最新指令放到最前，去重并限制每个空间保留条数。 */
export function pushRecentPrompt(map, projectId, text, limit = RECENT_LIMIT) {
  const value = String(text ?? '').trim()
  const current = map && typeof map === 'object' ? map : {}
  if (!projectId || !value) return current
  const existing = Array.isArray(current[projectId]) ? current[projectId] : []
  const next = [value, ...existing.filter((item) => item !== value)].slice(0, Math.max(1, limit))
  return { ...current, [projectId]: next }
}

export function recentFor(map, projectId) {
  const list = map && Array.isArray(map[projectId]) ? map[projectId] : []
  return list.filter((item) => typeof item === 'string' && item.trim())
}

function dayKey(date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

/**
 * Group sessions by local calendar day, newest day first and
 * newest session first inside each group.
 */
export function groupSessionsByDay(sessions, now = new Date()) {
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const keys = new Map([
    [dayKey(today), '今天'],
    [dayKey(yesterday), '昨天'],
  ])

  const groups = new Map()
  for (const session of sessions ?? []) {
    const date = new Date(session.updatedAt)
    const label = Number.isNaN(date.getTime()) ? '更早' : keys.get(dayKey(date)) ?? '更早'
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label).push(session)
  }

  return ['今天', '昨天', '更早']
    .filter((label) => groups.has(label))
    .map((label) => ({
      label,
      items: groups
        .get(label)
        .slice()
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    }))
}

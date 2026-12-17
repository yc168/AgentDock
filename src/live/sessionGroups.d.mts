import type { LiveSession } from './types'

export function groupSessionsByDay(
  sessions: LiveSession[],
  now?: Date,
): Array<{ label: '今天' | '昨天' | '更早'; items: LiveSession[] }>

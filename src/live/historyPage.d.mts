export function mergeHistoryPage<T extends { sessionId?: string | null; messages: Array<{ id: string }>; page?: { offset: number } }>(
  current: T | undefined,
  incoming: T,
): T

export const RECENT_LIMIT: number
export function pushRecentPrompt(
  map: Record<string, string[]> | null | undefined,
  projectId: string,
  text: string | null | undefined,
  limit?: number,
): Record<string, string[]>
export function recentFor(map: Record<string, string[]> | null | undefined, projectId: string): string[]

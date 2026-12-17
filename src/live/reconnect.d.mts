export interface LiveRunningTurn {
  projectId: string
  requestId?: string
  messageId?: string
  sessionId?: string | null
  startedAt?: string | null
  agent?: string | null
}

export function runningProjectIds(running: unknown): Set<string>

export function reconnectSessionFor(isRunning: boolean, requestedSession?: string | null): string | null

export function threadBusy(
  thread: { messages?: Array<{ streaming?: boolean }> } | null | undefined,
  isRunning: boolean,
): boolean

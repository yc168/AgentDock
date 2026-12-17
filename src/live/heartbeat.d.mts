export const CONNECTION_STALE_MS: number
export function isConnectionStale(lastFrameAt: number, now: number, staleMs?: number): boolean
export type StopEscalation = 'none' | 'reconnect' | 'resend' | 'wait'
export function stopEscalation(input: { busy: boolean; stale: boolean; retried: boolean }): StopEscalation

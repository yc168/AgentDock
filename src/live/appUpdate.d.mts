export type UpdateAction = 'install' | 'notify' | 'permission' | 'none'
export type UpdateOutcome = 'installed' | 'notified' | 'permission' | 'up-to-date' | 'unavailable' | 'skipped'
export type ToastTone = 'default' | 'success' | 'warn'

export interface UpdateDecision {
  action: UpdateAction
  reason: string
}

export interface UpdatePayload {
  version?: string
  apk?: { url: string; sha256: string } | null
}

export interface UpdateDeps {
  loadVersion: () => Promise<UpdatePayload | null>
  localVersion: string
  native: boolean
  nodeVersion?: string
  canInstall?: boolean
  seen?: (version: string) => boolean
  markSeen?: (version: string) => void
  install: (url: string, sha256: string) => void
  requestPermission?: () => void
  toast: (text: string, tone?: ToastTone) => void
  isCancelled?: () => boolean
}

export function parseVersion(value: string | null | undefined): [number, number, number] | null
export function compareVersions(a: string | null | undefined, b: string | null | undefined): -1 | 0 | 1
export function isNewerVersion(remote: string | null | undefined, local: string | null | undefined): boolean
export function updateDecision(input: {
  remoteVersion?: string | null
  localVersion?: string | null
  native: boolean
  canInstall?: boolean
  seen?: boolean
}): UpdateDecision
export function runUpdateCheck(deps: UpdateDeps, options?: { force?: boolean }): Promise<UpdateOutcome>

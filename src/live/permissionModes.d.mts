import type { LivePermissionMode } from './types'

export const PERMISSION_OPTIONS: Array<{ id: LivePermissionMode; label: string; description: string }>

export function permissionCopy(mode: LivePermissionMode | string | null | undefined): {
  label: string
  hint: string
  stepMeta: string
  index: string
  tone: 'safe' | 'warn' | 'danger'
}

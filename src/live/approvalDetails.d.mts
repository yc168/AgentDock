import type { LiveApproval } from './types'

export function kindLabel(kind?: string | null): string
export function approvalDetails(approval: LiveApproval): {
  tone: 'command' | 'file' | 'other'
  heading: string
  primary: string
  secondary: string
  preview: string
}

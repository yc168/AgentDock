import type { LiveBlock } from './types'

export type GroupedLiveBlock =
  | { type: 'single'; block: LiveBlock }
  | { type: 'files'; blocks: LiveBlock[] }

export function groupFileTools(blocks: LiveBlock[]): GroupedLiveBlock[]

export function fileToolHint(block: LiveBlock): string

export interface InlineToken {
  type: 'text' | 'code' | 'br' | 'strong' | 'em' | 'del' | 'link'
  value?: string
  href?: string
  image?: boolean
  children?: InlineToken[]
}

export interface MarkdownListItem {
  checked: boolean | null
  blocks: MarkdownBlock[]
}

export type MarkdownBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'hr' }
  | { type: 'blockquote'; blocks: MarkdownBlock[] }
  | { type: 'list'; ordered: boolean; start: number; items: MarkdownListItem[] }
  | { type: 'table'; headers: string[]; aligns: Array<'left' | 'center' | 'right' | null>; rows: string[][] }

export function safeHref(raw: string | null | undefined): string | null
export function parseInlineMarkdown(source: string | null | undefined, depth?: number): InlineToken[]
export function parseMarkdownBlocks(source: string | null | undefined): MarkdownBlock[]

export interface CodePart {
  type: 'text' | 'code'
  content: string
  lang?: string
}
export function splitCodeBlocks(text: string | null | undefined): CodePart[]

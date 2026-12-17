export interface PairLinkSeed {
  /** 节点地址；浏览器同源场景为空字符串。 */
  base: string
  /** 6 位数字配对码。 */
  code: string
}

export function normalizePairBase(raw: string | null | undefined): string
export function buildPairLink(input: { base: string; code: string; compact?: boolean }): string
export function parsePairLink(raw: string | null | undefined): PairLinkSeed | null
export function parsePairQuery(search: string | null | undefined): PairLinkSeed | null
export function browserPairUrl(base: string, code: string): string

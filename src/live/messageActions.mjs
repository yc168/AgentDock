const QUOTE_LIMIT = 1200

/** 将内容格式化成 Markdown 引用块；超长内容截断，避免把输入框塞满。 */
export function formatQuote(text, limit = QUOTE_LIMIT) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return ''
  const clipped = trimmed.length > limit ? `${trimmed.slice(0, limit)}…` : trimmed
  return clipped
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n')
}

/** 引用块放在现有草稿前面；草稿为空时保留末尾换行方便直接继续写。 */
export function composeQuote(draft, quoted) {
  const quote = formatQuote(quoted)
  if (!quote) return String(draft ?? '')
  const current = String(draft ?? '')
  return current.trim() ? `${quote}\n${current}` : `${quote}\n`
}

/** 行动菜单里的单行预览。 */
export function snippet(text, max = 140) {
  const single = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!single) return ''
  return single.length > max ? `${single.slice(0, max)}…` : single
}

/**
 * 轻量 Markdown 解析（无第三方依赖、无 innerHTML）：把助手回复解析为 React 可渲染的 AST。
 * 支持：标题、段落/软换行、粗体/斜体/粗斜体/删除线、行内代码、链接/自动链接/裸 URL、
 * 图片（降级为可点击文字链接，不加载外链图片）、有序/无序/嵌套列表、任务列表、引用、分割线、GFM 表格。
 * 流式输出中未闭合的标记按普通文本降级，不会吞字。
 */

const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/
const HR_RE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/
const QUOTE_RE = /^\s{0,3}>\s?/
const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
const ESCAPABLE_RE = /[\\`*_{}\[\]()#+\-.!|~<>]/

function leadingSpaces(line) {
  const match = line.match(/^\s*/)
  return match ? match[0].length : 0
}

function isTableSeparator(line) {
  if (!line || !line.includes('-')) return false
  const cells = splitTableRow(line)
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.trim()))
}

function splitTableRow(line) {
  let source = String(line ?? '').trim()
  if (source.startsWith('|')) source = source.slice(1)
  if (source.endsWith('|') && !source.endsWith('\\|')) source = source.slice(0, -1)
  const cells = []
  let current = ''
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (char === '\\' && source[index + 1] === '|') {
      current += '|'
      index += 1
      continue
    }
    if (char === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  cells.push(current.trim())
  return cells
}

function tableAlign(cell) {
  const value = String(cell ?? '').trim()
  if (!/^:?-+:?$/.test(value)) return null
  const left = value.startsWith(':')
  const right = value.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  if (left) return 'left'
  return null
}

function matchListMarker(line) {
  const match = line.match(LIST_RE)
  if (!match) return null
  const marker = match[2]
  const ordered = /^\d/.test(marker)
  let content = match[3]
  let checked = null
  const task = content.match(/^\[([ xX])\]\s+(.*)$/)
  if (task) {
    checked = task[1].toLowerCase() === 'x'
    content = task[2]
  }
  return {
    indent: match[1].length,
    marker,
    ordered,
    number: ordered ? Number.parseInt(marker, 10) || 1 : null,
    content,
    checked,
    prefixWidth: match[1].length + marker.length + 1,
  }
}

function isBlockStart(line) {
  if (!line || !line.trim()) return true
  if (HEADING_RE.test(line) || HR_RE.test(line) || QUOTE_RE.test(line)) return true
  return Boolean(matchListMarker(line))
}

export function safeHref(raw) {
  let value = String(raw ?? '').trim()
  if (!value) return null
  if (value.startsWith('<') && value.endsWith('>')) {
    value = value.slice(1, -1).trim()
  } else {
    // 去掉 Markdown 链接可选 title：[x](https://a.com "title") / [x](https://a.com 'title')
    const match = value.match(/^(\S+)(?:\s+["'].*["'])?$/)
    if (match) value = match[1]
  }
  if (/^https?:\/\//i.test(value)) return value
  if (/^www\./i.test(value)) return `https://${value}`
  return null
}

function findClosingBracket(text, openIndex) {
  let depth = 0
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\\') {
      index += 1
      continue
    }
    if (char === '[') depth += 1
    else if (char === ']') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}

function findClosingParen(text, openIndex) {
  let depth = 0
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\\') {
      index += 1
      continue
    }
    if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}

function findEmphasisClose(text, from, delimiter) {
  let index = text.indexOf(delimiter, from)
  while (index !== -1) {
    let backslashes = 0
    for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) backslashes += 1
    if (backslashes % 2 === 0) {
      const char = delimiter[0]
      if (char === '*' || char === '_') {
        const before = text[index - 1]
        const after = text[index + delimiter.length]
        if (before === char || after === char) {
          index = text.indexOf(delimiter, index + 1)
          continue
        }
      }
      return index
    }
    index = text.indexOf(delimiter, index + delimiter.length)
  }
  return -1
}

function isWordChar(char) {
  return Boolean(char) && /[A-Za-z0-9]/.test(char)
}

const EMPHASIS_RULES = [
  ['***', 'strong-em'],
  ['___', 'strong-em'],
  ['**', 'strong'],
  ['__', 'strong'],
  ['~~', 'del'],
  ['*', 'em'],
  ['_', 'em'],
]

/**
 * 行内 Markdown → token 数组（text / code / br / strong / em / del / link）。
 * 原生 HTML 会被 React 当纯文本转义，不会注入。
 */
export function parseInlineMarkdown(source, depth = 0) {
  const text = String(source ?? '')
  const tokens = []
  let buffer = ''
  const flush = () => {
    if (!buffer) return
    tokens.push({ type: 'text', value: buffer })
    buffer = ''
  }
  if (depth > 8) {
    return text ? [{ type: 'text', value: text }] : []
  }

  let index = 0
  while (index < text.length) {
    const char = text[index]

    // 反斜杠转义
    if (char === '\\' && index + 1 < text.length && ESCAPABLE_RE.test(text[index + 1])) {
      buffer += text[index + 1]
      index += 2
      continue
    }

    // 软换行：聊天场景保留可见换行
    if (char === '\n') {
      flush()
      tokens.push({ type: 'br' })
      index += 1
      continue
    }

    // 行内代码（内部不再解析 Markdown）
    if (char === '`') {
      let run = 1
      while (text[index + run] === '`') run += 1
      const fence = '`'.repeat(run)
      const close = text.indexOf(fence, index + run)
      if (close !== -1) {
        let content = text.slice(index + run, close)
        if (content.startsWith(' ') && content.endsWith(' ') && content.trim()) content = content.slice(1, -1)
        flush()
        tokens.push({ type: 'code', value: content })
        index = close + run
        continue
      }
      buffer += fence
      index += run
      continue
    }

    // 图片 / 链接 [label](url) 与 ![alt](url)
    const image = char === '!' && text[index + 1] === '['
    const open = image ? index + 1 : index
    if (text[open] === '[') {
      const closeBracket = findClosingBracket(text, open)
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = findClosingParen(text, closeBracket + 1)
        if (closeParen !== -1) {
          const label = text.slice(open + 1, closeBracket)
          const target = text.slice(closeBracket + 2, closeParen)
          const href = safeHref(target)
          flush()
          if (href) {
            const childText = image ? label.trim() || href : label
            tokens.push({
              type: 'link',
              href,
              ...(image ? { image: true } : {}),
              children: parseInlineMarkdown(childText, depth + 1),
            })
          } else {
            // 不安全/不支持的地址：只保留可见文字，不显示原码
            tokens.push(...parseInlineMarkdown(label || target, depth + 1))
          }
          index = closeParen + 1
          continue
        }
        // 流式输出中的未闭合链接 [label](url：先隐藏 Markdown 标点，把 label 与后续内容按普通/自动链接文本渲染
        const label = text.slice(open + 1, closeBracket)
        const rest = text.slice(closeBracket + 2)
        flush()
        tokens.push(...parseInlineMarkdown(label || rest, depth + 1))
        if (label && rest.trim()) {
          tokens.push({ type: 'text', value: ' ' })
          tokens.push(...parseInlineMarkdown(rest, depth + 1))
        }
        index = text.length
        continue
      }
    }

    // 自动链接 <https://...>
    if (char === '<') {
      const close = text.indexOf('>', index + 1)
      if (close !== -1) {
        const inner = text.slice(index + 1, close)
        const href = safeHref(inner)
        if (href) {
          flush()
          tokens.push({ type: 'link', href, children: [{ type: 'text', value: inner }] })
          index = close + 1
          continue
        }
      }
    }

    // 裸 URL（中文标点/空白截止，去掉尾部英文标点）
    if ((char === 'h' || char === 'H') && (index === 0 || !isWordChar(text[index - 1]))) {
      const rest = text.slice(index)
      const match = rest.match(/^https?:\/\/[^\s<>"'\u3000-\u303f\uff00-\uffef]+/i)
      if (match) {
        let url = match[0]
        while (/[.,;:!?]$/.test(url) || (url.endsWith(')') && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length)) {
          if (url.endsWith(')') && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length) break
          url = url.slice(0, -1)
        }
        if (url.length > 8) {
          flush()
          tokens.push({ type: 'link', href: url, children: [{ type: 'text', value: url }] })
          index += match[0].length
          continue
        }
      }
    }

    // 强调/删除线
    let matchedEmphasis = false
    for (const [delimiter, kind] of EMPHASIS_RULES) {
      if (!text.startsWith(delimiter, index)) continue
      const under = delimiter[0] === '_'
      if (under && isWordChar(text[index - 1])) continue
      const close = findEmphasisClose(text, index + delimiter.length, delimiter)
      if (close <= index + delimiter.length) continue
      if (under && isWordChar(text[close + delimiter.length])) continue
      const inner = text.slice(index + delimiter.length, close)
      if (!inner.trim()) continue
      flush()
      const children = parseInlineMarkdown(inner, depth + 1)
      if (kind === 'strong-em') tokens.push({ type: 'strong', children: [{ type: 'em', children }] })
      else tokens.push({ type: kind, children })
      index = close + delimiter.length
      matchedEmphasis = true
      break
    }
    if (matchedEmphasis) continue

    buffer += char
    index += 1
  }
  flush()
  return tokens
}

/**
 * 解析段落级 Markdown（不处理 ``` 代码围栏：调用方先用 splitCodeBlocks 拆出代码块）。
 */
export function parseMarkdownBlocks(source) {
  const lines = String(source ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ')
    .split('\n')
  const blocks = []
  let index = 0

  while (index < lines.length) {
    const raw = lines[index].replace(/\s+$/, '')
    if (!raw.trim()) {
      index += 1
      continue
    }

    const heading = raw.match(HEADING_RE)
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() })
      index += 1
      continue
    }

    if (HR_RE.test(raw)) {
      blocks.push({ type: 'hr' })
      index += 1
      continue
    }

    if (QUOTE_RE.test(raw)) {
      const inner = []
      while (index < lines.length && QUOTE_RE.test(lines[index])) {
        inner.push(lines[index].replace(QUOTE_RE, ''))
        index += 1
      }
      blocks.push({ type: 'blockquote', blocks: parseMarkdownBlocks(inner.join('\n')) })
      continue
    }

    if (raw.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const headers = splitTableRow(raw)
      const aligns = splitTableRow(lines[index + 1]).map(tableAlign)
      index += 2
      const rows = []
      while (index < lines.length && lines[index].trim() && lines[index].includes('|')) {
        const cells = splitTableRow(lines[index])
        rows.push(headers.map((_, cellIndex) => cells[cellIndex] ?? ''))
        index += 1
      }
      blocks.push({ type: 'table', headers, aligns, rows })
      continue
    }

    const marker = matchListMarker(raw)
    if (marker) {
      const { block, next } = parseList(lines, index, marker.indent)
      blocks.push(block)
      index = next
      continue
    }

    // 段落：直到空行或下一个块级起始
    const paragraphLines = [raw.trim()]
    index += 1
    while (index < lines.length) {
      const next = lines[index]
      if (!next.trim()) break
      if (isBlockStart(next)) break
      if (next.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) break
      paragraphLines.push(next.trim())
      index += 1
    }
    blocks.push({ type: 'paragraph', text: paragraphLines.join('\n') })
  }

  return blocks
}

function parseList(lines, start, baseIndent) {
  const first = matchListMarker(lines[start])
  const ordered = first.ordered
  const startNumber = first.number || 1
  const items = []
  let index = start

  while (index < lines.length) {
    const marker = matchListMarker(lines[index])
    if (!marker || marker.indent !== baseIndent || marker.ordered !== ordered) break
    const checked = marker.checked
    const contentLines = [marker.content]
    index += 1

    while (index < lines.length) {
      const raw = lines[index]
      if (!raw.trim()) {
        let nextNonBlank = index + 1
        while (nextNonBlank < lines.length && !lines[nextNonBlank].trim()) nextNonBlank += 1
        if (nextNonBlank >= lines.length) {
          index = nextNonBlank
          break
        }
        const nextLine = lines[nextNonBlank]
        const nextMarker = matchListMarker(nextLine)
        const nextIndent = leadingSpaces(nextLine)
        if ((nextMarker && nextMarker.indent === baseIndent) || nextIndent > baseIndent) {
          contentLines.push('')
          index = nextNonBlank
          continue
        }
        break
      }
      const nextMarker = matchListMarker(raw)
      if (nextMarker && nextMarker.indent <= baseIndent) break
      const indent = leadingSpaces(raw)
      if (indent > baseIndent) {
        const strip = Math.min(indent, marker.prefixWidth)
        contentLines.push(raw.slice(strip))
        index += 1
        continue
      }
      // 懒续行：非块级起始的顶格文本算作当前项内容
      if (!isBlockStart(raw)) {
        contentLines.push(raw.trim())
        index += 1
        continue
      }
      break
    }

    items.push({ checked, blocks: parseMarkdownBlocks(contentLines.join('\n')) })
  }

  return { block: { type: 'list', ordered, start: startNumber, items }, next: index }
}

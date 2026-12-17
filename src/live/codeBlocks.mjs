/**
 * 把助手回复里的 Markdown 文本按 ``` 围栏拆成文本段与代码块。
 * 流式输出时尚未闭合的围栏也按代码块渲染，避免先闪成普通文本。
 * @param {string} text
 * @returns {{ type: 'text' | 'code', content: string, lang?: string }[]}
 */
export function splitCodeBlocks(text) {
  const source = String(text ?? '')
  const lines = source.split(/\r?\n/)
  const parts = []
  let buffer = []
  let inCode = false
  let lang = ''

  const flushText = () => {
    const content = buffer.join('\n')
    if (content.trim()) parts.push({ type: 'text', content })
    buffer = []
  }

  for (const line of lines) {
    if (!inCode) {
      const open = line.match(/^\s*```([A-Za-z0-9_+#.-]*)\s*$/)
      if (open) {
        flushText()
        inCode = true
        lang = open[1] || ''
        continue
      }
      buffer.push(line)
    } else if (/^\s*```\s*$/.test(line)) {
      parts.push({ type: 'code', content: buffer.join('\n'), lang })
      buffer = []
      inCode = false
      lang = ''
    } else {
      buffer.push(line)
    }
  }

  if (inCode) {
    parts.push({ type: 'code', content: buffer.join('\n'), lang })
  } else {
    flushText()
  }
  return parts
}

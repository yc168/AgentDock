const KIND_LABELS = {
  execute: '运行命令',
  edit: '修改文件',
  read: '读取文件',
  search: '搜索文件',
  fetch: '访问网络',
}

export function kindLabel(kind) {
  return KIND_LABELS[String(kind || '').toLowerCase()] || '操作'
}

/**
 * Turn an ACP permission toolCall into display fields for the phone window.
 * Keeps real values (command / file path / input preview) instead of hiding them.
 */
export function approvalDetails(approval) {
  const input = approval?.rawInput && typeof approval.rawInput === 'object' ? approval.rawInput : {}
  const command =
    typeof input.command === 'string' ? input.command : typeof input.cmd === 'string' ? input.cmd : ''
  if (command) {
    return {
      tone: 'command',
      heading: '将要运行的命令',
      primary: command,
      secondary: typeof input.description === 'string' ? input.description : '',
      preview: '',
    }
  }
  const filePath = input.file_path || input.filePath || input.path || ''
  if (typeof filePath === 'string' && filePath) {
    const content = [input.content, input.new_string, input.new_str, input.text].find(
      (value) => typeof value === 'string' && value,
    )
    return {
      tone: 'file',
      heading: approval?.toolName ? `${approval.toolName} · 目标文件` : '将要修改的文件',
      primary: filePath,
      secondary: typeof input.description === 'string' ? input.description : '',
      preview: typeof content === 'string' ? content.slice(0, 1200) : '',
    }
  }
  let primary = ''
  try {
    primary = JSON.stringify(input)
  } catch {
    primary = String(input)
  }
  if (!primary || primary === '{}') primary = approval?.title || ''
  return {
    tone: 'other',
    heading: '操作内容',
    primary: primary.slice(0, 1200),
    secondary: typeof input.description === 'string' ? input.description : '',
    preview: '',
  }
}

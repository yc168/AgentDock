const FILE_TOOLS = new Set(['read', 'grep', 'glob', '读取文件', '查找文件', '搜索'])

function isFileTool(block) {
  return block.kind === 'tool' && FILE_TOOLS.has(String(block.name || '').toLowerCase())
}

function inputOf(block) {
  return block && block.input && typeof block.input === 'object' ? block.input : {}
}

function baseName(file) {
  return String(file || '').split(/[\\/]/).filter(Boolean).pop() || ''
}

/** One-line hint for a Read/Grep/Glob call: the file name or search pattern. */
export function fileToolHint(block) {
  const name = String(block?.name || '').toLowerCase()
  const input = inputOf(block)
  if (name === 'read' || name === '读取文件') {
    return baseName(input.file_path ?? input.path ?? input.filePath)
  }
  if (name === 'grep' || name === '搜索') {
    const pattern = String(input.pattern ?? '').trim()
    return pattern ? `“${pattern}”` : ''
  }
  if (name === 'glob' || name === '查找文件') {
    return String(input.pattern ?? '').trim()
  }
  return ''
}

/**
 * Group consecutive file-read/search calls for presentation only.
 * The original blocks and their outputs are preserved.
 */
export function groupFileTools(blocks) {
  const grouped = []
  for (let index = 0; index < blocks.length; ) {
    const block = blocks[index]
    if (!isFileTool(block)) {
      grouped.push({ type: 'single', block })
      index += 1
      continue
    }

    const files = [block]
    index += 1
    while (index < blocks.length && isFileTool(blocks[index])) {
      files.push(blocks[index])
      index += 1
    }
    if (files.length === 1) grouped.push({ type: 'single', block: files[0] })
    else grouped.push({ type: 'files', blocks: files })
  }
  return grouped
}

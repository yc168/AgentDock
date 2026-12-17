import { execFile } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import path from 'node:path'

/**
 * 真实工作区 Diff：git diff HEAD（含暂存）+ 未跟踪文件。
 * 输出结构与前端 DiffFile 对齐，直接复用 DiffSheet：
 *   { files: [{ path, status, additions, deletions, lines:[{type,text}] }], truncated, error? }
 */

const MAX_LINES_PER_FILE = 2000
const MAX_TOTAL_LINES = 6000
const MAX_UNTRACKED = 80

function exec(command, args, cwd, timeout = 8000) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { cwd, timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => resolve({ error: error ?? null, stdout: stdout ?? '', stderr: stderr ?? '' }),
    )
  })
}

/** 从 `diff --git a/x b/y` 里取路径；优先取 a/b 相等的切分点，兼容路径里含 “ b/”。 */
function headerPath(line) {
  const body = line.slice('diff --git '.length)
  if (!body.startsWith('a/')) return ''
  const rest = body.slice(2)
  let index = rest.indexOf(' b/')
  let fallback = ''
  while (index !== -1) {
    const left = rest.slice(0, index)
    const right = rest.slice(index + 3)
    if (!fallback) fallback = left
    if (left === right) return left
    index = rest.indexOf(' b/', index + 1)
  }
  return fallback
}

export function parseUnifiedDiff(text) {
  const files = []
  let current = null
  let inHunk = false

  for (const raw of String(text ?? '').split(/\r?\n/)) {
    if (raw.startsWith('diff --git ')) {
      if (current) files.push(current)
      current = { path: headerPath(raw), status: 'M', additions: 0, deletions: 0, lines: [] }
      inHunk = false
      continue
    }
    if (!current) continue

    if (!inHunk) {
      if (raw.startsWith('new file mode')) {
        current.status = 'A'
        continue
      }
      if (raw.startsWith('deleted file mode')) {
        current.status = 'D'
        continue
      }
      if (raw.startsWith('rename from ')) {
        current.path = raw.slice('rename from '.length).trim()
        continue
      }
      if (raw.startsWith('rename to ')) {
        current.path = raw.slice('rename to '.length).trim()
        continue
      }
      if (raw.startsWith('--- ')) {
        const value = raw.slice(4).trim()
        if (!current.path && value !== '/dev/null') current.path = value.replace(/^a\//, '')
        continue
      }
      if (raw.startsWith('+++ ')) {
        const value = raw.slice(4).trim()
        if (value !== '/dev/null') current.path = value.replace(/^b\//, '')
        continue
      }
      if (raw.startsWith('Binary files ')) {
        current.lines.push({ type: 'ctx', text: '二进制文件，未展示内容' })
        continue
      }
    }

    if (raw.startsWith('@@')) {
      inHunk = true
      current.lines.push({ type: 'hunk', text: raw })
      continue
    }
    if (!inHunk) continue
    if (raw.startsWith('+')) {
      current.lines.push({ type: 'add', text: raw.slice(1) })
      current.additions += 1
      continue
    }
    if (raw.startsWith('-')) {
      current.lines.push({ type: 'del', text: raw.slice(1) })
      current.deletions += 1
      continue
    }
    if (raw.startsWith(' ')) {
      current.lines.push({ type: 'ctx', text: raw.slice(1) })
      continue
    }
    // \ No newline at end of file 等元信息忽略
  }

  if (current) files.push(current)
  return files.filter((file) => file.path && (file.lines.length > 0 || file.status !== 'M'))
}

function readUntracked(cwd, relative, budget, maxFileBytes) {
  const full = path.join(cwd, relative)
  let stat
  try {
    stat = lstatSync(full)
  } catch {
    return { skipped: true }
  }
  // 跳过符号链接，避免顺着仓库里的链接读到项目外的文件。
  if (!stat.isFile()) return { skipped: true }
  if (stat.size > maxFileBytes || stat.size > budget) return { truncated: true }
  let buffer
  try {
    buffer = readFileSync(full)
  } catch {
    return { skipped: true }
  }
  const cleanPath = relative.replace(/\\/g, '/')
  if (buffer.includes(0)) {
    return {
      file: { path: cleanPath, status: 'A', additions: 0, deletions: 0, lines: [{ type: 'ctx', text: '二进制文件，未展示内容' }] },
      bytes: buffer.length,
      truncated: false,
    }
  }
  const text = buffer.toString('utf8')
  const lines = text.split(/\r?\n/)
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  const shown = lines.slice(0, MAX_LINES_PER_FILE)
  return {
    file: {
      path: cleanPath,
      status: 'A',
      additions: shown.length,
      deletions: 0,
      lines: [
        { type: 'hunk', text: `@@ -0,0 +1,${shown.length} @@` },
        ...shown.map((line) => ({ type: 'add', text: line })),
      ],
    },
    bytes: buffer.length,
    truncated: shown.length < lines.length,
  }
}

function limitLines(files) {
  let total = 0
  let truncated = false
  const limited = []
  for (const file of files) {
    const remaining = MAX_TOTAL_LINES - total
    if (remaining <= 0) {
      truncated = true
      break
    }
    const keep = Math.min(file.lines.length, MAX_LINES_PER_FILE, remaining)
    if (keep < file.lines.length) truncated = true
    limited.push({ ...file, lines: file.lines.slice(0, keep) })
    total += keep
  }
  return { files: limited, truncated }
}

export async function readProjectDiff(projectPath, options = {}) {
  const cwd = String(projectPath || '')
  const maxBytes = options.maxBytes ?? 1_500_000
  const maxFileBytes = options.maxFileBytes ?? 200_000
  const maxUntracked = options.maxUntracked ?? MAX_UNTRACKED
  if (!cwd || !existsSync(cwd)) return { files: [], truncated: false, error: '项目目录不存在。' }

  const inside = await exec('git', ['rev-parse', '--is-inside-work-tree'], cwd, 4000)
  if (inside.error || inside.stdout.trim() !== 'true') {
    return { files: [], truncated: false, error: '这个目录不是 git 仓库，无法查看工作区改动。' }
  }

  const head = await exec('git', ['rev-parse', '--verify', 'HEAD'], cwd, 4000)
  const common = ['-c', 'core.quotepath=false', 'diff', '--relative', '--no-color', '--no-ext-diff', '--unified=3', '--', '.']
  const tracked = await exec('git', [...(head.error ? common : ['-c', 'core.quotepath=false', 'diff', 'HEAD', '--relative', '--no-color', '--no-ext-diff', '--unified=3', '--', '.'])], cwd, 15000)
  let diffText = tracked.stdout
  if (head.error) {
    // 没有任何提交时，git diff HEAD 不可用：分别取工作区与暂存区。
    const cached = await exec('git', [...common.slice(0, 3), '--cached', ...common.slice(3)], cwd, 15000)
    diffText += cached.stdout
  }
  if (tracked.error && !diffText) {
    return { files: [], truncated: false, error: `读取 git diff 失败：${tracked.stderr.trim() || tracked.error.message}` }
  }

  let truncated = Boolean(tracked.error) || Buffer.byteLength(diffText) > maxBytes
  if (Buffer.byteLength(diffText) > maxBytes) diffText = diffText.slice(0, maxBytes)
  const files = parseUnifiedDiff(diffText)

  const untrackedList = await exec('git', ['ls-files', '--others', '--exclude-standard', '-z'], cwd, 6000)
  const untracked = []
  let budget = Math.max(0, maxBytes - Buffer.byteLength(diffText))
  let count = 0
  for (const relative of untrackedList.stdout.split('\0').filter(Boolean)) {
    if (count >= maxUntracked || budget <= 0) {
      truncated = true
      break
    }
    const item = readUntracked(cwd, relative, budget, maxFileBytes)
    if (item.truncated) truncated = true
    if (!item.file) continue
    count += 1
    budget -= item.bytes ?? 0
    untracked.push(item.file)
  }

  const limited = limitLines([...files, ...untracked].sort((a, b) => a.path.localeCompare(b.path)))
  return { files: limited.files, truncated: truncated || limited.truncated }
}

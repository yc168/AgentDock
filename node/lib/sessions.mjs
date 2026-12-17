import { closeSync, existsSync, openSync, readFileSync, readdirSync, realpathSync, readSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PROJECTS_DIR = process.env.CB_PROJECTS_DIR || path.join(os.homedir(), '.codebuddy', 'projects')
const MAX_TRANSCRIPT_BYTES = 16 * 1024 * 1024
const MAX_HISTORY_MESSAGES = 240
const MAX_MESSAGE_CHARS = 40_000

function canonical(file) {
  try {
    return realpathSync.native(file)
  } catch {
    return path.resolve(file)
  }
}

export function sameProjectPath(left, right, platform = process.platform) {
  const leftPath = canonical(left)
  const rightPath = canonical(right)
  return platform === 'win32' ? leftPath.toLowerCase() === rightPath.toLowerCase() : leftPath === rightPath
}

function messageText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part && typeof part.text === 'string' && /^(input_text|output_text|text)$/.test(part.type || ''))
    .map((part) => part.text)
    .join('\n')
}

const UNREADABLE_PLACEHOLDER = '（这条旧记录里的用户输入未能保存）'

/**
 * 旧 CLI 记录在部分 Windows 环境下会把中文用户输入写成 `?`。
 * 只在几乎全是问号/替换符时判定，避免误伤正常提问。
 */
function isUnreadable(text) {
  const compact = String(text).replace(/\s/g, '')
  if (compact.length < 6) return false
  const bad = (compact.match(/[?�]/g) || []).length
  return bad / compact.length >= 0.8
}

/**
 * 系统注入的提醒不属于对话内容，标题与历史里都不应展示。
 * 只剥离开头的提醒块（以及整条消息只有提醒块的情况），正文里讨论这个标签时不删。
 */
function stripSystemReminders(text) {
  let value = String(text ?? '')
  let previous = null
  while (previous !== value) {
    previous = value
    value = value.replace(/^\s*<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder>\s*/i, '')
  }
  if (/^(?:\s*<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder>\s*)+$/i.test(value)) return ''
  return value.trim()
}

function isoTime(value, fallback) {
  const date = typeof value === 'number' ? new Date(value) : new Date(value ?? '')
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString()
}

export function parseSessionTranscript(jsonl, { projectId, sessionId, updatedAt = new Date().toISOString() }) {
  const messages = []
  let skippedLines = 0
  for (const [index, line] of String(jsonl ?? '').split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    let record
    try {
      record = JSON.parse(line)
    } catch {
      skippedLines += 1
      continue
    }
    if (record.type !== 'message' || !['user', 'assistant'].includes(record.role)) continue
    const raw = stripSystemReminders(messageText(record.content))
    if (!raw) continue
    const unreadable = isUnreadable(raw)
    messages.push({
      id: typeof record.id === 'string' ? record.id : `history-${index}`,
      role: record.role,
      time: isoTime(record.timestamp, updatedAt),
      text: unreadable ? UNREADABLE_PLACEHOLDER : raw.slice(0, MAX_MESSAGE_CHARS),
      ...(unreadable ? { unreadable: true } : {}),
    })
  }

  const visible = messages.slice(-MAX_HISTORY_MESSAGES)
  const firstUser = visible.find((message) => message.role === 'user' && !message.unreadable)
  const firstAssistant = visible.find((message) => message.role === 'assistant' && !message.unreadable)
  return {
    projectId,
    sessionId,
    updatedAt,
    title:
      firstUser?.text.split(/\r?\n/, 1)[0].slice(0, 100) ||
      firstAssistant?.text.split(/\r?\n/, 1)[0].slice(0, 100) ||
      '早期会话',
    preview: visible.at(-1)?.text.slice(0, 160) || '',
    messageCount: messages.length,
    truncated: messages.length > visible.length,
    skippedLines,
    messages: visible,
  }
}

function firstRecordCwd(file) {
  let fd
  try {
    fd = openSync(file, 'r')
    const buffer = Buffer.alloc(256 * 1024)
    const bytes = readSync(fd, buffer, 0, buffer.length, 0)
    const head = buffer.subarray(0, bytes).toString('utf8')
    for (const line of head.split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        const parsed = JSON.parse(line)
        // 新格式（ACP 写入）开头是 session-meta，没有 cwd；真正的 cwd 在 message 记录里。
        if (typeof parsed.cwd === 'string' && parsed.cwd) return parsed.cwd
      } catch {
        // 截断的最后一行或非 JSON 行忽略
      }
    }
    return null
  } catch {
    return null
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

function readRecentText(file, size, maxBytes) {
  const fd = openSync(file, 'r')
  try {
    const start = Math.max(0, size - maxBytes)
    const buffer = Buffer.alloc(size - start)
    const bytes = readSync(fd, buffer, 0, buffer.length, start)
    let text = buffer.subarray(0, bytes).toString('utf8')
    if (start > 0) {
      const lineBreak = text.indexOf('\n')
      text = lineBreak >= 0 ? text.slice(lineBreak + 1) : ''
    }
    return text
  } finally {
    closeSync(fd)
  }
}

function matchingSessionFiles(projectPath) {
  if (!existsSync(PROJECTS_DIR)) return []
  const files = []
  let dirs
  try {
    dirs = readdirSync(PROJECTS_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory())
  } catch (error) {
    console.warn(`[sessions] 无法读取 CodeBuddy 项目历史目录：${error.message}`)
    return []
  }

  for (const dir of dirs) {
    const folder = path.join(PROJECTS_DIR, dir.name)
    let names
    try {
      names = readdirSync(folder).filter((name) => /^[\w-]+\.jsonl$/i.test(name))
    } catch (error) {
      console.warn(`[sessions] 无法读取会话目录 ${folder}：${error.message}`)
      continue
    }
    for (const name of names) {
      const file = path.join(folder, name)
      const cwd = firstRecordCwd(file)
      if (!cwd || !sameProjectPath(cwd, projectPath)) continue
      const sessionId = path.basename(name, '.jsonl')
      try {
        files.push({ file, sessionId, updatedAt: statSync(file).mtime.toISOString() })
      } catch (error) {
        console.warn(`[sessions] 无法读取会话文件状态 ${file}：${error.message}`)
      }
    }
  }
  return files.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
}

export function listProjectSessions(project) {
  return matchingSessionFiles(project.path).map(({ file, sessionId, updatedAt }) => {
    try {
      const stat = statSync(file)
      const raw = readRecentText(file, stat.size, 512 * 1024)
      const parsed = parseSessionTranscript(raw, { projectId: project.id, sessionId, updatedAt })
      return {
        sessionId,
        projectId: project.id,
        title: parsed.title,
        preview: parsed.preview,
        updatedAt,
        messageCount: null,
        truncated: stat.size > 512 * 1024 || parsed.truncated,
      }
    } catch (error) {
      console.warn(`[sessions] 无法解析会话 ${file}：${error.message}`)
      return null
    }
  }).filter(Boolean)
}

export function readProjectSession(project, sessionId) {
  if (typeof sessionId !== 'string' || !/^[\w-]{1,100}$/.test(sessionId)) return null
  const session = matchingSessionFiles(project.path).find((item) => item.sessionId === sessionId)
  if (!session) return null
  try {
    const stat = statSync(session.file)
    const updatedAt = stat.mtime.toISOString()
    let raw
    if (stat.size > MAX_TRANSCRIPT_BYTES) {
      raw = readRecentText(session.file, stat.size, MAX_TRANSCRIPT_BYTES)
      console.warn(`[sessions] 会话 ${sessionId} 超过 ${MAX_TRANSCRIPT_BYTES} 字节，仅返回最近记录。`)
    } else {
      raw = readFileSync(session.file, 'utf8')
    }
    const parsed = parseSessionTranscript(raw, { projectId: project.id, sessionId, updatedAt })
    if (parsed.skippedLines > 0) {
      console.warn(`[sessions] 会话 ${sessionId} 有 ${parsed.skippedLines} 行 JSONL 无法解析，已跳过。`)
    }
    return { ...parsed, truncated: parsed.truncated || stat.size > MAX_TRANSCRIPT_BYTES }
  } catch (error) {
    console.warn(`[sessions] 无法读取会话 ${session.file}：${error.message}`)
    return null
  }
}

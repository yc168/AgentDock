import { execOpenCodeSync } from './opencode.mjs'
import { sameProjectPath } from './sessions.mjs'

/**
 * OpenCode CLI 历史会话读取（v2 会话存储在其 SQLite 中，通过 CLI 访问更稳）：
 *   opencode session list --format json -n 60
 *   opencode session export <sessionId>
 * 导出 JSON 结构：{ info: { id, title, time }, messages: [{ id, type: 'user'|'assistant', text?, content?, time }] }
 */

const MAX_HISTORY_MESSAGES = 240
const MAX_MESSAGE_CHARS = 40_000

function isoTime(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value < 10_000_000_000 ? value * 1000 : value
    const date = new Date(ms)
    return Number.isNaN(date.getTime()) ? fallback : date.toISOString()
  }
  const date = new Date(value ?? '')
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString()
}

function extractJson(text, openChar, closeChar) {
  const source = String(text || '').replace(/\u001b\[[0-9;]*m/g, '')
  const start = source.indexOf(openChar)
  const end = source.lastIndexOf(closeChar)
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(source.slice(start, end + 1))
  } catch {
    return null
  }
}

function partText(part) {
  if (typeof part === 'string') return part
  if (!part || typeof part !== 'object') return ''
  const type = String(part.type || '').toLowerCase()
  if (type === 'text' || type === 'output_text' || type === 'input_text') {
    return typeof part.text === 'string' ? part.text : ''
  }
  if (
    type === 'reasoning' ||
    type === 'thinking' ||
    type === 'redacted_thinking' ||
    type === 'step-start' ||
    type === 'step-finish' ||
    type === 'patch' ||
    type.includes('tool')
  ) {
    return ''
  }
  return typeof part.text === 'string' ? part.text : ''
}

function contentText(content) {
  if (content == null) return ''
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map(partText)
      .filter((item) => item && item.trim())
      .join('\n')
      .trim()
  }
  if (typeof content === 'object' && typeof content.text === 'string') return content.text.trim()
  return ''
}

function userText(message) {
  if (typeof message?.text === 'string' && message.text.trim()) return message.text
  return contentText(message?.content) || contentText(message?.parts)
}

function assistantText(message) {
  return contentText(message?.content) || contentText(message?.parts) || (typeof message?.text === 'string' ? message.text : '')
}

export function parseOpenCodeSessionList(stdout) {
  const parsed = extractJson(stdout, '[', ']')
  if (!Array.isArray(parsed)) return []
  return parsed
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const sessionId = String(item.id || item.sessionId || '')
      if (!sessionId) return null
      return {
        sessionId,
        title: String(item.title || '').trim().slice(0, 100),
        updatedAt: isoTime(item.updated ?? item.created, new Date().toISOString()),
        directory: typeof item.directory === 'string' ? item.directory : '',
      }
    })
    .filter(Boolean)
}

export function parseOpenCodeExport(stdout, { projectId, sessionId, updatedAt = new Date().toISOString() } = {}) {
  const parsed = extractJson(stdout, '{', '}')
  if (!parsed || typeof parsed !== 'object') return null
  const info = parsed.info && typeof parsed.info === 'object' ? parsed.info : {}
  const rawMessages = Array.isArray(parsed.messages) ? parsed.messages : []
  const finalUpdatedAt = isoTime(info?.time?.updated ?? info?.updated, updatedAt)
  const messages = []

  for (const [index, message] of rawMessages.entries()) {
    if (!message || typeof message !== 'object') continue
    const type = String(message.type || message.role || '').toLowerCase()
    if (type !== 'user' && type !== 'assistant') continue
    const text = (type === 'user' ? userText(message) : assistantText(message)).trim()
    if (!text) continue
    const last = messages[messages.length - 1]
    if (last && last.role === type && last.text === text) continue
    messages.push({
      id: typeof message.id === 'string' && message.id ? message.id : `opencode-${index}`,
      role: type,
      time: isoTime(message.time?.created ?? message.created ?? message.timestamp, finalUpdatedAt),
      text: text.slice(0, MAX_MESSAGE_CHARS),
    })
  }

  const visible = messages.slice(-MAX_HISTORY_MESSAGES)
  const firstUser = visible.find((message) => message.role === 'user')
  const firstAssistant = visible.find((message) => message.role === 'assistant')
  const title =
    String(info.title || '').trim().slice(0, 100) ||
    firstUser?.text.split(/\r?\n/, 1)[0].slice(0, 100) ||
    firstAssistant?.text.split(/\r?\n/, 1)[0].slice(0, 100) ||
    'OpenCode 会话'
  return {
    projectId,
    sessionId: String(info.id || sessionId || ''),
    updatedAt: finalUpdatedAt,
    title,
    preview: visible.at(-1)?.text.slice(0, 160) || '',
    messageCount: messages.length,
    truncated: messages.length > visible.length,
    skippedLines: 0,
    messages: visible,
    directory: typeof info?.location?.directory === 'string' ? info.location.directory : '',
  }
}

export function listOpenCodeSessions(project) {
  const result = execOpenCodeSync(['session', 'list', '--format', 'json', '-n', '60'], {
    cwd: project.path,
    timeout: 8000,
  })
  if (!result.ok) {
    if (result.error || result.stderr.trim()) {
      console.warn(`[opencode-sessions] 列出会话失败：${String(result.error?.message || result.stderr).trim().slice(0, 300)}`)
    }
    return []
  }
  return parseOpenCodeSessionList(result.stdout)
    .filter((item) => Boolean(item.directory) && sameProjectPath(item.directory, project.path))
    .map((item) => ({
      sessionId: item.sessionId,
      projectId: project.id,
      title: item.title || 'OpenCode 会话',
      preview: '点击查看 OpenCode 历史记录',
      updatedAt: item.updatedAt,
      messageCount: null,
      truncated: false,
    }))
}

export function readOpenCodeSession(project, sessionId) {
  if (typeof sessionId !== 'string' || !/^[\w-]{1,100}$/.test(sessionId)) return null
  const result = execOpenCodeSync(['session', 'export', sessionId], {
    cwd: project.path,
    timeout: 12_000,
  })
  if (!result.ok) {
    if (result.error || result.stderr.trim()) {
      console.warn(`[opencode-sessions] 导出会话 ${sessionId} 失败：${String(result.error?.message || result.stderr).trim().slice(0, 300)}`)
    }
    return null
  }
  const parsed = parseOpenCodeExport(result.stdout, {
    projectId: project.id,
    sessionId,
    updatedAt: new Date().toISOString(),
  })
  if (!parsed) {
    console.warn(`[opencode-sessions] 会话 ${sessionId} 导出内容不是有效 JSON。`)
    return null
  }
  // 必须带项目目录且与请求项目一致，缺失目录不当作“同项目”放行，避免跨项目读历史/续聊。
  if (!parsed.directory || !sameProjectPath(parsed.directory, project.path)) return null
  return parsed
}

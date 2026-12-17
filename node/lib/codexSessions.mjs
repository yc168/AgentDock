import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sameProjectPath } from './sessions.mjs'

/**
 * Codex CLI 会话历史读取。
 *
 * Codex 把会话写在 $CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl（或 archived_sessions）。
 * 每行一个事件：session_meta / response_item / event_msg / turn_context 等。
 * 这里不追求还原 Codex 全部事件，只抽取对话文本与工作目录，供手机端「历史会话」续聊与空间发现使用。
 */

const MAX_HISTORY_MESSAGES = 240
const MAX_MESSAGE_CHARS = 40_000
const MAX_TRANSCRIPT_BYTES = 16 * 1024 * 1024
const LIST_TAIL_BYTES = 512 * 1024
const META_HEAD_BYTES = 256 * 1024
const UNREADABLE_PLACEHOLDER = '（这条 Codex 记录里的用户输入未能保存）'

/** Codex 在部分 Windows 环境下也会把中文用户输入落盘成 `?`；只在几乎全是问号时判定。 */
function isUnreadable(text) {
  const compact = String(text).replace(/\s/g, '')
  if (compact.length < 6) return false
  const bad = (compact.match(/[?�]/g) || []).length
  return bad / compact.length >= 0.8
}

export function codexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
}

function codexRoots() {
  const home = codexHome()
  return [path.join(home, 'sessions'), path.join(home, 'archived_sessions')]
}

function isoTime(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value < 10_000_000_000 ? value * 1000 : value
    return new Date(ms).toISOString()
  }
  const date = new Date(value ?? '')
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString()
}

function contentText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      if (typeof part === 'string') return part
      if (!part || typeof part !== 'object') return ''
      if (typeof part.text === 'string') return part.text
      if (typeof part.content === 'string') return part.content
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

function stripInjectedContext(text) {
  let value = String(text ?? '')
  // Codex 可能把环境上下文放进单独的用户消息；整条都是上下文时跳过。
  const trimmed = value.trim()
  if (/^<(environment_context|user_instructions|permissions instructions|collaboration_mode|turn_aborted)\b/i.test(trimmed)) {
    value = trimmed
      .replace(/^<environment_context\b[^>]*>[\s\S]*?<\/environment_context>\s*/i, '')
      .replace(/^<user_instructions\b[^>]*>[\s\S]*?<\/user_instructions>\s*/i, '')
    if (/^<[a-z_]+\b[^>]*>[\s\S]*<\/[a-z_]+>$/i.test(value.trim())) return ''
  }
  return value.trim()
}

/**
 * 解析 Codex rollout JSONL。
 * 兼容 response_item 消息与旧版 event_msg（user_message / agent_message）两种记录，并去重相邻重复。
 */
export function parseCodexRollout(jsonl, { projectId, sessionId, updatedAt = new Date().toISOString() } = {}) {
  const messages = []
  let skippedLines = 0
  let cwd = null
  let threadId = null

  const pushMessage = (role, rawText, time, id) => {
    const text = stripInjectedContext(rawText)
    if (!text) return
    const last = messages[messages.length - 1]
    if (last && last.role === role && last.text === text) return
    const unreadable = role === 'user' && isUnreadable(text)
    messages.push({
      id: id || `codex-${messages.length}`,
      role,
      time: isoTime(time, updatedAt),
      text: unreadable ? UNREADABLE_PLACEHOLDER : text.slice(0, MAX_MESSAGE_CHARS),
      ...(unreadable ? { unreadable: true } : {}),
    })
  }

  for (const [index, line] of String(jsonl ?? '').split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    let record
    try {
      record = JSON.parse(line)
    } catch {
      skippedLines += 1
      continue
    }
    if (!record || typeof record !== 'object') continue
    const payload = record.payload && typeof record.payload === 'object' ? record.payload : {}

    if (record.type === 'session_meta') {
      if (typeof payload.cwd === 'string' && payload.cwd) cwd = payload.cwd
      if (typeof payload.id === 'string' && payload.id) threadId = payload.id
      else if (typeof payload.session_id === 'string' && payload.session_id) threadId = payload.session_id
      continue
    }
    if (typeof record.cwd === 'string' && record.cwd && !cwd) cwd = record.cwd

    if (record.type === 'response_item' || record.type === 'message') {
      const item = record.type === 'response_item' ? payload : record
      if (item.type && item.type !== 'message') continue
      const role = item.role
      if (role !== 'user' && role !== 'assistant') continue
      const text = contentText(item.content)
      if (text) pushMessage(role, text, record.timestamp || item.timestamp, item.id || `codex-${index}`)
      continue
    }

    if (record.type === 'event_msg') {
      if (payload.type === 'user_message' && typeof payload.message === 'string') {
        pushMessage('user', payload.message, record.timestamp, `codex-${index}-u`)
      } else if (payload.type === 'agent_message' && typeof payload.message === 'string') {
        pushMessage('assistant', payload.message, record.timestamp, `codex-${index}-a`)
      }
    }
  }

  const visible = messages.slice(-MAX_HISTORY_MESSAGES)
  const firstUser = visible.find((message) => message.role === 'user' && !message.unreadable)
  const firstAssistant = visible.find((message) => message.role === 'assistant')
  return {
    projectId,
    sessionId: threadId || sessionId || '',
    cwd,
    updatedAt,
    title:
      firstUser?.text.split(/\r?\n/, 1)[0].slice(0, 100) ||
      firstAssistant?.text.split(/\r?\n/, 1)[0].slice(0, 100) ||
      'Codex 会话',
    preview: visible.at(-1)?.text.slice(0, 160) || '',
    messageCount: messages.length,
    truncated: messages.length > visible.length,
    skippedLines,
    messages: visible,
  }
}

function readHead(file) {
  let fd
  try {
    fd = openSync(file, 'r')
    const buffer = Buffer.alloc(META_HEAD_BYTES)
    const bytes = readSync(fd, buffer, 0, buffer.length, 0)
    return buffer.subarray(0, bytes).toString('utf8')
  } catch {
    return ''
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

function readTail(file, size, maxBytes) {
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

function sessionMetaFromText(text) {
  let cwd = null
  let sessionId = null
  for (const [index, line] of String(text ?? '').split(/\r?\n/).entries()) {
    if (index > 120) break
    if (!line.trim()) continue
    try {
      const record = JSON.parse(line)
      if (!record || typeof record !== 'object') continue
      const payload = record.payload && typeof record.payload === 'object' ? record.payload : {}
      if (record.type === 'session_meta') {
        if (typeof payload.cwd === 'string' && payload.cwd) cwd = payload.cwd
        if (typeof payload.id === 'string' && payload.id) sessionId = payload.id
        else if (typeof payload.session_id === 'string' && payload.session_id) sessionId = payload.session_id
      }
      if (!cwd && typeof record.cwd === 'string' && record.cwd) cwd = record.cwd
      if (cwd && sessionId) break
    } catch {
      // 忽略截断行
    }
  }
  return { cwd, sessionId }
}

function walkJsonl(root, depth = 0, out = []) {
  if (depth > 5) return out
  let entries
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) walkJsonl(full, depth + 1, out)
    else if (entry.isFile() && entry.name.endsWith('.jsonl')) out.push(full)
  }
  return out
}

/** 文件元信息缓存：按路径 + mtime 缓存 cwd / sessionId / 更新时间，避免每次历史请求重读全部文件头。 */
const metaCache = new Map()

export function clearCodexSessionCache() {
  metaCache.clear()
}

function scanFiles() {
  const results = []
  const seen = new Set()
  for (const root of codexRoots()) {
    if (!existsSync(root)) continue
    for (const file of walkJsonl(root)) {
      if (seen.has(file)) continue
      seen.add(file)
      let stat
      try {
        stat = statSync(file)
      } catch {
        continue
      }
      const cached = metaCache.get(file)
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        results.push({ ...cached, file })
        continue
      }
      const head = readHead(file)
      const { cwd, sessionId } = sessionMetaFromText(head)
      const nameMatch = path.basename(file).match(/-([0-9a-fA-F-]{20,})\.jsonl$/)
      const meta = {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        cwd,
        sessionId: sessionId || (nameMatch ? nameMatch[1] : path.basename(file, '.jsonl')),
        updatedAt: stat.mtime.toISOString(),
      }
      metaCache.set(file, meta)
      results.push({ ...meta, file })
    }
  }
  if (metaCache.size > 4000) {
    const keep = new Set(results.map((item) => item.file))
    for (const key of metaCache.keys()) {
      if (!keep.has(key)) metaCache.delete(key)
    }
  }
  return results
}

function matchingFiles(projectPath) {
  return scanFiles()
    .filter((item) => item.cwd && sameProjectPath(item.cwd, projectPath))
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
}

export function listCodexSessions(project) {
  return matchingFiles(project.path)
    .map((item) => {
      try {
        const raw = item.size > LIST_TAIL_BYTES ? readTail(item.file, item.size, LIST_TAIL_BYTES) : readFileSync(item.file, 'utf8')
        const parsed = parseCodexRollout(raw, {
          projectId: project.id,
          sessionId: item.sessionId,
          updatedAt: item.updatedAt,
        })
        return {
          sessionId: item.sessionId,
          projectId: project.id,
          title: parsed.title,
          preview: parsed.preview,
          updatedAt: item.updatedAt,
          messageCount: null,
          truncated: item.size > LIST_TAIL_BYTES || parsed.truncated,
        }
      } catch (error) {
        console.warn(`[codex-sessions] 无法解析会话 ${item.file}：${error.message}`)
        return null
      }
    })
    .filter(Boolean)
}

export function readCodexSession(project, sessionId) {
  if (typeof sessionId !== 'string' || !/^[\w-]{1,120}$/.test(sessionId)) return null
  const item = matchingFiles(project.path).find((entry) => entry.sessionId === sessionId)
  if (!item) return null
  try {
    const updatedAt = item.updatedAt
    let raw
    if (item.size > MAX_TRANSCRIPT_BYTES) {
      raw = readTail(item.file, item.size, MAX_TRANSCRIPT_BYTES)
      console.warn(`[codex-sessions] 会话 ${sessionId} 超过 ${MAX_TRANSCRIPT_BYTES} 字节，仅返回最近记录。`)
    } else {
      raw = readFileSync(item.file, 'utf8')
    }
    const parsed = parseCodexRollout(raw, { projectId: project.id, sessionId, updatedAt })
    if (parsed.skippedLines > 0) {
      console.warn(`[codex-sessions] 会话 ${sessionId} 有 ${parsed.skippedLines} 行 JSONL 无法解析，已跳过。`)
    }
    return { ...parsed, sessionId, truncated: parsed.truncated || item.size > MAX_TRANSCRIPT_BYTES }
  } catch (error) {
    console.warn(`[codex-sessions] 无法读取会话 ${item.file}：${error.message}`)
    return null
  }
}

/** 从 Codex 会话里聚合出工作目录，供空间扫描补全 Codex 独有的项目。 */
export function scanCodexWorkspaces() {
  const byCwd = new Map()
  for (const item of scanFiles()) {
    if (!item.cwd) continue
    const key = process.platform === 'win32' ? path.resolve(item.cwd).toLowerCase() : path.resolve(item.cwd)
    const current = byCwd.get(key)
    if (current) {
      current.time = Math.max(current.time, item.mtimeMs)
      current.sessionCount += 1
    } else {
      byCwd.set(key, { cwd: path.resolve(item.cwd), time: item.mtimeMs, sessionCount: 1 })
    }
  }
  return [...byCwd.values()]
}

import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * CodeBuddy 桌面客户端的“空间”（workspace）数据来自 ~/.codebuddy/codebuddy.db 的 conversations 表。
 * 每个 workspace 路径对应一个空间；只保留至少有一条带标题会话的空间，并附带会话数与最近活动时间。
 */
export const CLIENT_DB = process.env.CB_CLIENT_DB || path.join(os.homedir(), '.codebuddy', 'codebuddy.db')

export function normalizeWorkspace(value) {
  return String(value || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
}

/** 把 `.../项目资料/<项目名>/...` 归到对应项目；其它统一放进“其它空间”。 */
export function spaceGroupFor(workspacePath) {
  const normalized = normalizeWorkspace(workspacePath)
  const match = normalized.match(/(?:^|\/)项目资料\/([^/]+)\//)
  return match ? match[1] : '其它空间'
}

export function spaceNameFor(workspacePath, displayName) {
  const normalized = normalizeWorkspace(workspacePath)
  const base = normalized.split('/').filter(Boolean).pop() || normalized
  const display = String(displayName || '').trim()
  return display || base || '未命名空间'
}

/**
 * 按 workspace 聚合 conversations 行：
 * - 忽略没有任何带标题会话的空间（CodeBuddy 自动创建的空临时目录）；
 * - 同一路径不同大小写/斜杠视为同一空间；
 * - 保留会话总数、未删除/未归档会话数与最近活动时间。
 */
export function summarizeConversationSpaces(conversations) {
  const map = new Map()
  for (const row of conversations ?? []) {
    const workspace = normalizeWorkspace(row?.workspace)
    if (!workspace) continue
    const key = workspace.toLowerCase()
    let entry = map.get(key)
    if (!entry) {
      entry = { workspace, displayName: '', total: 0, titled: 0, active: 0, latest: 0 }
      map.set(key, entry)
    }
    entry.total += 1
    const hasTitle = Boolean(String(row.custom_title || '').trim() || String(row.title || '').trim())
    if (hasTitle) entry.titled += 1
    if (row.deleted_at == null && row.archived_at == null) entry.active += 1
    const display = String(row.workspace_display_name || '').trim()
    if (display && !entry.displayName) entry.displayName = display
    const time = Number(row.last_message_at) || 0
    if (time > entry.latest) entry.latest = time
  }

  return [...map.values()]
    .filter((entry) => entry.titled > 0)
    .map((entry) => ({
      path: entry.workspace,
      group: spaceGroupFor(entry.workspace),
      name: spaceNameFor(entry.workspace, entry.displayName),
      sessionCount: entry.total,
      titledCount: entry.titled,
      activeSessions: entry.active,
      lastActiveMs: entry.latest,
    }))
}

export async function readClientConversations(dbPath = CLIENT_DB) {
  if (!existsSync(dbPath)) return []
  let DatabaseSync
  try {
    ;({ DatabaseSync } = await import('node:sqlite'))
  } catch (error) {
    console.warn(`[spaces] 当前 Node 不支持 SQLite，跳过 CodeBuddy 客户端空间：${error.message}`)
    return []
  }
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    return db
      .prepare(
        'select id, workspace, workspace_display_name, title, custom_title, pinned, deleted_at, archived_at, last_message_at from conversations',
      )
      .all()
  } catch (error) {
    console.warn(`[spaces] 读取 CodeBuddy 客户端空间失败：${error.message}`)
    return []
  } finally {
    try {
      db?.close()
    } catch {
      /* ignore */
    }
  }
}

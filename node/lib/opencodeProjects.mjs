import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function candidateDbPaths() {
  if (process.env.CB_OPENCODE_DB) return [process.env.CB_OPENCODE_DB]
  if (process.env.OPENCODE_DB) return [process.env.OPENCODE_DB]
  const home = os.homedir()
  const dataHome = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share')
  const list = [path.join(dataHome, 'opencode', 'opencode.db')]
  if (process.env.LOCALAPPDATA) list.push(path.join(process.env.LOCALAPPDATA, 'opencode', 'opencode.db'))
  return [...new Set(list)]
}

export function openCodeDbPath() {
  return candidateDbPaths().find((file) => existsSync(file)) || null
}

function isNoiseDirectory(value, home) {
  const resolved = path.resolve(value)
  const configDir = path.resolve(home, '.config', 'opencode')
  const dataDir = path.resolve(home, '.local', 'share', 'opencode')
  const lower = process.platform === 'win32' ? resolved.toLowerCase() : resolved
  const prefix = (dir) => (process.platform === 'win32' ? dir.toLowerCase() : dir)
  return (
    lower === prefix(configDir) ||
    lower.startsWith(`${prefix(configDir)}${path.sep}`) ||
    lower === prefix(dataDir) ||
    lower.startsWith(`${prefix(dataDir)}${path.sep}`)
  )
}

/**
 * 从 OpenCode 本地 SQLite（project / session_v2）聚合 OpenCode 驱动使用过的工作区。
 * 返回 [{ cwd, time, sessionCount, name }]，供切换 Agent 驱动时按当前驱动重建空间列表。
 */
export async function scanOpenCodeWorkspaces() {
  const file = openCodeDbPath()
  if (!file) return []
  let DatabaseSync
  try {
    ;({ DatabaseSync } = await import('node:sqlite'))
  } catch (error) {
    console.warn(`[opencode-projects] 当前 Node 不支持 SQLite，跳过 OpenCode 工作区：${error.message}`)
    return []
  }
  let db
  try {
    db = new DatabaseSync(file, { readOnly: true })
  } catch (error) {
    console.warn(`[opencode-projects] 打开 OpenCode 数据库失败：${error.message}`)
    return []
  }
  const home = os.homedir()
  const rows = []
  try {
    try {
      const list = db
        .prepare(
          `select p.id as project_id, p.worktree, p.name, p.time_active,
             (select count(*) from session_v2 s
               where s.project_id = p.id and (s.parent_id is null or s.parent_id = '') and s.time_archived is null) as session_count,
             (select max(s.time_updated) from session_v2 s where s.project_id = p.id) as last_updated
           from project p
           where p.worktree is not null and p.worktree <> '' and p.time_archived is null`,
        )
        .all()
      rows.push(...list)
    } catch {
      // 旧库缺少 session_v2 或列时退回只读项目表
      const list = db
        .prepare(
          "select id as project_id, worktree, name, time_active, 0 as session_count, null as last_updated from project where worktree is not null and worktree <> '' and time_archived is null",
        )
        .all()
      rows.push(...list)
    }
  } catch (error) {
    console.warn(`[opencode-projects] 读取 OpenCode 工作区失败：${error.message}`)
    return []
  } finally {
    try {
      db.close()
    } catch {
      /* ignore */
    }
  }

  const byCwd = new Map()
  for (const row of rows) {
    const raw = String(row.worktree || '').trim()
    if (!raw) continue
    let cwd
    try {
      cwd = path.resolve(raw.replace(/\//g, path.sep))
    } catch {
      continue
    }
    if (!existsSync(cwd)) continue
    if (isNoiseDirectory(cwd, home)) continue
    const key = process.platform === 'win32' ? cwd.toLowerCase() : cwd
    const active = Number(row.time_active) || 0
    const updated = Number(row.last_updated) || 0
    const time = Math.max(active, updated)
    const current = byCwd.get(key)
    const count = Number(row.session_count) || 0
    if (current) {
      current.time = Math.max(current.time, time)
      current.sessionCount = Math.max(current.sessionCount, count)
      if (!current.name && row.name) current.name = String(row.name)
    } else {
      byCwd.set(key, {
        cwd,
        time,
        sessionCount: count,
        name: row.name ? String(row.name) : null,
      })
    }
  }
  return [...byCwd.values()]
}

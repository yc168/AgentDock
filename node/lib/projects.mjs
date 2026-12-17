import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { readClientConversations, spaceGroupFor, summarizeConversationSpaces } from './spaces.mjs'
import { scanCodexWorkspaces } from './codexSessions.mjs'
import { scanOpenCodeWorkspaces } from './opencodeProjects.mjs'

/**
 * 空间/项目来源：
 *   1. CodeBuddy 桌面客户端 ~/.codebuddy/codebuddy.db 的 conversations（按 workspace 聚合，含已删除目录的空间）；
 *   2. CodeBuddy CLI 会话目录 ~/.codebuddy/projects/<slug>/<session>.jsonl（补充客户端没有的本地项目）。
 * 每条 jsonl 里的 message 记录带有 cwd（新格式开头可能是没有 cwd 的 session-meta），文件 mtime 视为最近活动时间。
 */
const PROJECTS_DIR = process.env.CB_PROJECTS_DIR || path.join(homedir(), '.codebuddy', 'projects')

const PALETTE = ['#d6f25b', '#ff6a3d', '#8fb8ff', '#8fe0a5', '#f0d9a0', '#ff8fa3', '#c7b3ff']

function stableId(value) {
  return `p-${createHash('sha1').update(value).digest('hex').slice(0, 10)}`
}

function hashNumber(value) {
  return parseInt(createHash('sha1').update(value).digest('hex').slice(0, 8), 16)
}

function pickColor(id) {
  return PALETTE[hashNumber(id) % PALETTE.length]
}

function glyphFor(name) {
  const cleaned = name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '')
  return (cleaned[0] || 'P').toUpperCase()
}

function exec(cmd, args, cwd, timeout = 4000) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { cwd, timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => resolve({ error, stdout: stdout ?? '', stderr: stderr ?? '' }),
    )
  })
}

function readCwd(file) {
  try {
    const handle = readFileSync(file, { encoding: 'utf8', flag: 'r' }).slice(0, 512 * 1024)
    for (const line of handle.split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        const parsed = JSON.parse(line)
        // 新格式（ACP 写入）开头是 session-meta，没有 cwd；真正的 cwd 在 message 记录里。
        if (typeof parsed.cwd === 'string' && parsed.cwd) return parsed.cwd
      } catch {
        // 截断的最后一行忽略
      }
    }
    return null
  } catch {
    return null
  }
}

function lastTime(dir) {
  let latest = 0
  try {
    for (const entry of readdirSync(dir)) {
      if (!entry.endsWith('.jsonl')) continue
      const stat = statSync(path.join(dir, entry))
      if (stat.mtimeMs > latest) latest = stat.mtimeMs
    }
  } catch {
    /* ignore */
  }
  return latest
}

async function gitInfo(cwd) {
  const status = await exec('git', ['status', '--porcelain=v1', '-b'], cwd)
  if (status.error) return { branch: '', changed: 0, repo: '' }
  const lines = status.stdout.split(/\r?\n/).filter(Boolean)
  const head = lines.find((line) => line.startsWith('## ')) ?? ''
  let branch = head.replace(/^## /, '').split('...')[0].trim()
  if (!branch || branch === 'HEAD (no branch)') {
    const rev = await exec('git', ['rev-parse', '--short', 'HEAD'], cwd)
    branch = rev.error ? 'detached' : rev.stdout.trim()
  }
  const changed = lines.filter((line) => !line.startsWith('## ')).length
  const remote = await exec('git', ['config', '--get', 'remote.origin.url'], cwd)
  let repo = ''
  if (!remote.error) {
    repo = remote.stdout
      .trim()
      .replace(/^git@([^:]+):/, '$1/')
      .replace(/^https?:\/\//, '')
      .replace(/\.git$/, '')
  }
  return { branch, changed, repo }
}

/**
 * @param {'all'|'codebuddy'|'codex'|'opencode'} agentId 只扫描指定 Agent 驱动对应的空间；默认 all 供兼容/测试使用。
 */
export async function scanProjects(agentId = 'all') {
  const canonical = (value) => {
    try {
      return realpathSync.native(value)
    } catch {
      return path.resolve(value)
    }
  }
  const keyOf = (value) => (process.platform === 'win32' ? value.toLowerCase() : value)
  const tempRoot = canonical(tmpdir()).toLowerCase()
  const homeRoot = canonical(homedir()).toLowerCase()
  const ignored = (resolved) => {
    const lower = resolved.toLowerCase()
    if (lower.startsWith(tempRoot)) return true
    if (lower === homeRoot) return true
    if (lower === path.parse(resolved).root.toLowerCase()) return true
    return false
  }
  const include = (id) => agentId === 'all' || agentId === id

  // 客户端空间映射：给 Codex/OpenCode 的同路径工作区补上更友好的显示名与分组。
  const conversations = await readClientConversations()
  const clientSpaces = summarizeConversationSpaces(conversations)
  const clientByPath = new Map()
  for (const space of clientSpaces) {
    const resolved = canonical(space.path)
    clientByPath.set(keyOf(resolved), { name: space.name, group: space.group })
  }

  const merged = new Map()

  if (include('codebuddy')) {
    // 1) CodeBuddy CLI JSONL 会话
    const byCwd = new Map()
    let dirs = []
    try {
      dirs = readdirSync(PROJECTS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(PROJECTS_DIR, entry.name))
    } catch {
      dirs = []
    }
    for (const dir of dirs) {
      let files = []
      try {
        files = readdirSync(dir).filter((name) => name.endsWith('.jsonl'))
      } catch {
        continue
      }
      if (files.length === 0) continue
      let cwd = null
      for (const name of files) {
        cwd = readCwd(path.join(dir, name))
        if (cwd) break
      }
      if (!cwd) continue
      // 临时目录里的试验会话不进入空间列表。
      const resolved = canonical(cwd)
      if (ignored(resolved)) continue
      const key = keyOf(resolved)
      const time = lastTime(dir)
      const current = byCwd.get(key)
      if (!current) {
        byCwd.set(key, { cwd: resolved, time, sessionCount: files.length, name: null, group: null })
      } else {
        current.time = Math.max(current.time, time)
        current.sessionCount = Math.max(current.sessionCount, files.length)
      }
    }

    // 2) CodeBuddy 桌面客户端的空间（按 workspace 聚合；没有标题会话的临时空间被过滤）
    const mergedClient = new Map(byCwd)
    for (const space of clientSpaces) {
      const resolved = canonical(space.path)
      if (ignored(resolved)) continue
      const key = keyOf(resolved)
      const current = mergedClient.get(key)
      if (current) {
        current.time = Math.max(current.time, space.lastActiveMs || 0)
        current.sessionCount = Math.max(current.sessionCount, space.sessionCount)
        current.name = space.name
        current.group = space.group
      } else {
        mergedClient.set(key, {
          cwd: resolved,
          time: space.lastActiveMs || 0,
          sessionCount: space.sessionCount,
          name: space.name,
          group: space.group,
        })
      }
    }
    for (const [key, value] of mergedClient) merged.set(key, value)
  }

  const addWorkspaces = (workspaces, preferWorkspaceName = false) => {
    for (const workspace of workspaces) {
      if (!workspace?.cwd) continue
      const resolved = canonical(workspace.cwd)
      if (ignored(resolved)) continue
      const key = keyOf(resolved)
      const known = clientByPath.get(key)
      const workspaceName = typeof workspace.name === 'string' && workspace.name.trim() ? workspace.name.trim() : null
      const name = preferWorkspaceName ? workspaceName || known?.name || null : known?.name || workspaceName || null
      const current = merged.get(key)
      if (current) {
        current.time = Math.max(current.time || 0, workspace.time || 0)
        current.sessionCount = Math.max(current.sessionCount || 0, workspace.sessionCount || 0)
        if (!current.name && name) current.name = name
        if (!current.group && known?.group) current.group = known.group
      } else {
        merged.set(key, {
          cwd: resolved,
          time: workspace.time || 0,
          sessionCount: workspace.sessionCount || 0,
          name,
          group: known?.group || null,
        })
      }
    }
  }

  // 2.5) Codex CLI 会话工作区（$CODEX_HOME/sessions 里的 cwd）
  if (include('codex')) {
    let codexWorkspaces = []
    try {
      codexWorkspaces = scanCodexWorkspaces()
    } catch (error) {
      console.warn(`[projects] 读取 Codex 工作区失败：${error.message}`)
    }
    addWorkspaces(codexWorkspaces)
  }

  // 2.6) OpenCode 本地数据库里的工作区（~/.local/share/opencode/opencode.db）
  if (include('opencode')) {
    let openCodeWorkspaces = []
    try {
      openCodeWorkspaces = await scanOpenCodeWorkspaces()
    } catch (error) {
      console.warn(`[projects] 读取 OpenCode 工作区失败：${error.message}`)
    }
    addWorkspaces(openCodeWorkspaces, true)
  }

  // 3) 组装并并发读取 git 信息（目录不存在的客户端空间也保留，标记 exists=false）
  const items = await Promise.all(
    [...merged.values()].map(async (entry) => {
      const exists = existsSync(entry.cwd)
      const cwd = exists ? canonical(entry.cwd) : entry.cwd
      const name = entry.name || path.basename(cwd) || cwd
      const id = stableId(cwd)
      const color = pickColor(id)
      const git = exists ? await gitInfo(cwd) : { branch: '', changed: 0, repo: '' }
      return {
        id,
        name,
        path: cwd,
        repo: git.repo || name,
        branch: git.branch || '—',
        changed: git.changed,
        glyph: glyphFor(name),
        color,
        tint: `${color}1f`,
        lastActive: new Date(entry.time || Date.now()).toISOString(),
        group: entry.group || spaceGroupFor(cwd),
        exists,
        sessionCount: entry.sessionCount || 0,
      }
    }),
  )

  items.sort((a, b) => Date.parse(b.lastActive) - Date.parse(a.lastActive))
  return items
}

export function findProject(projects, projectId) {
  return projects.find((item) => item.id === projectId) ?? null
}

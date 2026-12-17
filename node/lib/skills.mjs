import { existsSync, readdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function scalar(value) {
  const trimmed = value.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

export function parseSkillMarkdown(markdown, directoryName) {
  const source = String(markdown ?? '').replace(/^\uFEFF/, '')
  const match = source.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  const lines = match ? match[1].split(/\r?\n/) : []
  let name = ''
  let description = ''

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const nameMatch = line.match(/^name:\s*(.*)$/)
    if (nameMatch) name = scalar(nameMatch[1])

    const descriptionMatch = line.match(/^description:\s*(.*)$/)
    if (descriptionMatch) {
      const first = descriptionMatch[1].trim()
      const block = first.match(/^([>|])([+-])?$/)
      if (block) {
        const parts = []
        while (index + 1 < lines.length && /^\s+/.test(lines[index + 1])) {
          parts.push(lines[index + 1].trim())
          index += 1
        }
        description = block[1] === '>' ? parts.join(' ') : parts.join('\n')
      } else {
        description = scalar(first)
      }
    }
  }

  const id = String(directoryName ?? '').trim()
  if (!id) throw new TypeError('Skill directory name is required')
  return {
    id,
    name: name || id,
    description: description.slice(0, 1000),
  }
}

/**
 * 所有已安装 Agent 的全局技能目录。
 * 不限定 CodeBuddy：CLI 各自的主目录、共享的 .agents，以及常见编码 Agent 的 skills 目录都会合并；
 * 可用 CB_SKILL_ROOTS（path.delimiter 分隔）追加自定义目录。
 */
export function globalSkillRoots({ home = os.homedir(), env = process.env } = {}) {
  const custom = String(env.CB_SKILL_ROOTS || '')
    .split(path.delimiter)
    .map((item) => item.trim())
    .filter(Boolean)
  const xdgConfig = String(env.XDG_CONFIG_HOME || '').trim() || path.join(home, '.config')
  const codexHome = String(env.CODEX_HOME || '').trim() || path.join(home, '.codex')
  const claudeDir = String(env.CLAUDE_CONFIG_DIR || '').trim() || path.join(home, '.claude')
  return [
    ...custom,
    path.join(home, '.agents', 'skills'),
    path.join(home, '.codebuddy', 'skills'),
    path.join(home, '.codebuddy', 'marketplace', 'skills'),
    path.join(codexHome, 'skills'),
    path.join(home, '.codex', 'skills'),
    path.join(xdgConfig, 'opencode', 'skills'),
    path.join(home, '.config', 'opencode', 'skills'),
    path.join(home, '.opencode', 'skills'),
    path.join(claudeDir, 'skills'),
    path.join(home, '.claude', 'skills'),
    path.join(home, '.workbuddy', 'skills'),
    path.join(home, '.workbuddy-ai', 'skills'),
    path.join(home, '.joycode', 'skills'),
    path.join(home, '.qoder', 'skills'),
    path.join(home, '.qoder-cn', 'skills'),
    path.join(home, '.trae', 'skills'),
    path.join(home, '.trae-cn', 'skills'),
    path.join(home, '.zcode', 'skills'),
    path.join(home, '.cursor', 'skills'),
    path.join(home, '.copilot', 'skills'),
    path.join(home, '.gemini', 'skills'),
  ].filter((root, index, list) => root && list.indexOf(root) === index)
}

export function scanSkills({ home = os.homedir(), env = process.env, extraRoots = [], projectRoots = [], roots: explicitRoots } = {}) {
  const roots = Array.isArray(explicitRoots)
    ? explicitRoots
    : [...projectRoots, ...extraRoots, ...globalSkillRoots({ home, env })]
  const seenRoots = new Set()
  const found = new Map()

  for (const root of roots) {
    if (!root) continue
    const resolved = path.resolve(root)
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved
    if (seenRoots.has(key)) continue
    seenRoots.add(key)
    if (!existsSync(resolved)) continue
    let entries
    try {
      entries = readdirSync(resolved, { withFileTypes: true })
    } catch (error) {
      console.warn(`[skills] 无法读取技能目录 ${resolved}：${error.message}`)
      continue
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const file = path.join(resolved, entry.name, 'SKILL.md')
      if (!existsSync(file)) continue
      try {
        const skill = parseSkillMarkdown(readFileSync(file, 'utf8'), entry.name)
        if (!found.has(skill.id)) found.set(skill.id, skill)
      } catch (error) {
        console.warn(`[skills] 跳过无效技能 ${file}：${error.message}`)
      }
    }
  }

  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
}

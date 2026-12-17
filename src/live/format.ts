import { formatClock } from '../data'
import type { LiveBlock } from './types'

export function clockOf(iso?: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return formatClock(date)
}

export function relativeOf(iso?: string): string {
  if (!iso) return '刚刚'
  const time = new Date(iso).getTime()
  if (Number.isNaN(time)) return '刚刚'
  const diff = Date.now() - time
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.max(1, Math.floor(diff / 60_000))} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 172_800_000) return '昨天'
  return new Date(iso).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}

export function durationOf(ms?: number | null): string {
  if (!ms || ms < 0) return ''
  if (ms < 1000) return `${ms}ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m ${String(Math.round(seconds % 60)).padStart(2, '0')}s`
}

const TOOL_LABEL: Record<string, string> = {
  Read: '读取文件',
  Write: '写入文件',
  Edit: '编辑文件',
  MultiEdit: '批量编辑',
  NotebookEdit: '编辑 Notebook',
  Bash: '执行命令',
  Glob: '查找文件',
  Grep: '搜索代码',
  LS: '浏览目录',
  TodoWrite: '更新任务',
  Task: '子任务',
  WebFetch: '抓取网页',
  WebSearch: '联网搜索',
  ExitPlanMode: '提交计划',
}

export function toolLabel(name?: string): string {
  if (!name) return '工具调用'
  return TOOL_LABEL[name] ?? name
}

function asRecord(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
}

function short(value: unknown, max = 160): string {
  if (typeof value !== 'string') return ''
  const oneLine = value.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine
}

function relativePath(file: unknown, cwd?: string): string {
  if (typeof file !== 'string') return ''
  if (cwd && file.startsWith(cwd)) return file.slice(cwd.length).replace(/^[\\/]/, '')
  return file
}

export function toolSummary(block: LiveBlock, cwd?: string): string {
  const input = asRecord(block.input)
  const name = block.name ?? ''
  if (name === 'Bash') return short(input.command) || '执行一条命令'
  if (name === 'Read' || name === 'Write' || name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit') {
    return relativePath(input.file_path ?? input.notebook_path, cwd) || '文件'
  }
  if (name === 'Grep') {
    const path = relativePath(input.path, cwd)
    return `/${short(input.pattern, 60)}/${path ? ` · ${path}` : ''}`
  }
  if (name === 'Glob') return short(input.pattern) || '匹配文件'
  if (name === 'LS') return relativePath(input.path, cwd) || '当前目录'
  if (name === 'TodoWrite') {
    const todos = Array.isArray(input.todos) ? input.todos.length : 0
    return todos > 0 ? `更新 ${todos} 项任务` : '更新任务列表'
  }
  if (name === 'Task') return short(input.description ?? input.prompt, 100) || '派发子任务'
  if (name === 'WebFetch') return short(input.url, 100)
  if (name === 'WebSearch') return short(input.query, 100)
  const first = Object.values(input).find((value) => typeof value === 'string')
  return short(first, 100) || '已执行'
}

export function toolDetail(block: LiveBlock): string {
  const parts: string[] = []
  const input = asRecord(block.input)
  if (block.name === 'Bash' && typeof input.command === 'string') {
    parts.push(`$ ${input.command}`)
  } else if (Object.keys(input).length > 0) {
    parts.push(JSON.stringify(input, null, 2).slice(0, 3000))
  }
  if (block.output) {
    parts.push(`${block.isError ? '错误输出' : '输出'}:\n${block.output.slice(0, 4000)}`)
  }
  return parts.join('\n\n') || '暂无更多信息'
}

export function firstLine(text: string, max = 90): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max)}…` : line
}

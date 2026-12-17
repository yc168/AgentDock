import { normalizePairBase } from '../../shared/pairLink.mjs'
import type { LiveConfig, LiveNode } from './types'

const CONFIG_KEY = 'cb-pocket-live'
const MODE_KEY = 'cb-pocket-mode'
const RECENT_NODES_KEY = 'cb-pocket-recent-nodes'

export type AppMode = 'live' | 'demo'

export interface RecentNode {
  base: string
  label?: string
  at: string
}

export function normalizeBase(raw: string): string {
  return normalizePairBase(raw)
}

export function loadConfig(): LiveConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<LiveConfig>
    if (!parsed || typeof parsed.token !== 'string' || !parsed.token) return null
    return {
      base: typeof parsed.base === 'string' ? parsed.base : '',
      token: parsed.token,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      label: typeof parsed.label === 'string' ? parsed.label : undefined,
    }
  } catch {
    return null
  }
}

export function saveConfig(config: LiveConfig) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config))
    localStorage.setItem(MODE_KEY, 'live')
  } catch {
    /* ignore */
  }
}

export function clearConfig() {
  try {
    localStorage.removeItem(CONFIG_KEY)
    localStorage.setItem(MODE_KEY, 'demo')
  } catch {
    /* ignore */
  }
}

export function loadMode(): AppMode {
  try {
    const mode = localStorage.getItem(MODE_KEY)
    if (mode === 'demo') return 'demo'
  } catch {
    /* ignore */
  }
  return loadConfig() ? 'live' : 'demo'
}

export function saveMode(mode: AppMode) {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    /* ignore */
  }
}

export function isAndroidShell(): boolean {
  return (
    typeof location !== 'undefined' &&
    (location.hostname === 'appassets.androidplatform.net' || location.protocol === 'file:')
  )
}

/** 节点 HTTP 根地址：配对地址优先，否则同源。 */
export function httpBase(config: LiveConfig | null): string {
  if (config?.base) return config.base
  return typeof location !== 'undefined' ? location.origin : 'http://localhost:8787'
}

export function loadRecentNodes(): RecentNode[] {
  try {
    const raw = localStorage.getItem(RECENT_NODES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is RecentNode => Boolean(item && typeof item.base === 'string' && item.base))
      .slice(0, 6)
  } catch {
    return []
  }
}

/** 配对成功后记住节点地址，下次在配对面板里一键选择。 */
export function rememberRecentNode(base: string, label?: string): RecentNode[] {
  const normalized = normalizeBase(base)
  const list = loadRecentNodes().filter((item) => item.base !== normalized)
  if (normalized) list.unshift({ base: normalized, label, at: new Date().toISOString() })
  const next = list.slice(0, 6)
  try {
    localStorage.setItem(RECENT_NODES_KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
  return next
}

/**
 * 配对时建议的节点地址：
 * - 5173 / 4173：Vite 已把 /api /ws 代理到节点，留空即可；
 * - 8787：节点自己托管前端，留空即可；
 * - Android 壳：必须显式填写电脑的局域网地址；
 * - 其它静态托管：默认同源。
 */
export function suggestBase(): string {
  if (typeof location === 'undefined') return ''
  if (isAndroidShell()) return ''
  if (location.port === '5173' || location.port === '4173' || location.port === '8787') return ''
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return 'http://127.0.0.1:8787'
  return location.origin
}

export function nodeLabel(config: LiveConfig | null): string {
  if (!config) return '未连接'
  if (config.base) return config.base.replace(/^https?:\/\//, '')
  if (typeof location !== 'undefined') return location.host.replace(/^https?:\/\//, '')
  return '同源节点'
}

export async function pairNode(input: { base: string; code: string; label?: string }): Promise<{
  config: LiveConfig
  node: LiveNode
  projects: number
  via: 'code' | 'tailscale'
}> {
  const base = normalizeBase(input.base)
  const digits = input.code.replace(/\D/g, '')
  if (digits.length !== 0 && digits.length !== 6) {
    throw new Error('配对码是 6 位数字，例如 123 456；同一 Tailscale 账户可留空直接连接。')
  }

  let response: Response
  try {
    response = await fetch(`${base}/api/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: digits, label: input.label ?? '手机' }),
    })
  } catch {
    throw new Error(`连不上 ${base || location.origin}，确认电脑节点已启动、手机在同一 Wi-Fi。`)
  }

  let payload: {
    ok?: boolean
    token?: string
    node?: LiveNode
    projects?: number
    via?: string
    error?: string
  } = {}
  try {
    payload = await response.json()
  } catch {
    payload = {}
  }
  if (!response.ok || !payload.ok || !payload.token) {
    throw new Error(payload.error || `配对失败（HTTP ${response.status}）`)
  }

  const config: LiveConfig = {
    base,
    token: payload.token,
    savedAt: new Date().toISOString(),
    label: payload.node?.host,
  }
  saveConfig(config)
  return {
    config,
    node: payload.node as LiveNode,
    projects: payload.projects ?? 0,
    via: payload.via === 'tailscale' ? 'tailscale' : 'code',
  }
}

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

/**
 * Tailscale 身份判断：只有「请求来自同一个 Tailscale 账户的在线设备」时才免配对码。
 * 依据是 `tailscale status --json` 里 peer 的 UserID 与本机 Self.UserID 一致；
 * 被共享进来的设备、子网路由/出口节点、带 Tags 的服务节点都不信任。
 */

const CACHE_MS = 30_000
let cache = { at: 0, status: null }
let pending = null

export function normalizeTailscaleIp(value) {
  let ip = String(value ?? '').trim().toLowerCase()
  if (ip.startsWith('::ffff:')) ip = ip.slice(7)
  ip = ip.split('%')[0]
  if (ip.includes(':')) {
    // 用 URL 解析器把 IPv6 规范化（大小写、压缩零、等价写法）。
    try {
      ip = new URL(`http://[${ip}]`).hostname.replace(/^\[|\]$/g, '')
    } catch {
      /* 保留原值，匹配不上就不信任 */
    }
  }
  return ip
}

/** 纯函数：从 status JSON 和请求来源地址得出可信身份；不可信返回 null。 */
export function tailnetIdentity(status, remoteAddress) {
  if (!status || typeof status !== 'object') return null
  const ip = normalizeTailscaleIp(remoteAddress)
  if (!ip) return null
  const selfUser = status.Self?.UserID
  if (!selfUser) return null

  const entries = [
    {
      user: selfUser,
      ips: status.Self?.TailscaleIPs,
      host: status.Self?.HostName,
      blocked: false,
    },
  ]
  for (const peer of Object.values(status.Peer || {})) {
    if (!peer || typeof peer !== 'object') continue
    entries.push({
      user: peer.UserID,
      ips: peer.TailscaleIPs,
      host: peer.HostName,
      // 共享设备、子网路由器（可能 SNAT 转发别的设备）、出口节点、带 Tags 的服务节点都不算个人设备。
      blocked:
        Boolean(peer.ShareeNode) ||
        Boolean(peer.ExitNode) ||
        Boolean(peer.ExitNodeOption) ||
        Boolean(Array.isArray(peer.PrimaryRoutes) && peer.PrimaryRoutes.length) ||
        Boolean(Array.isArray(peer.Tags) && peer.Tags.length),
    })
  }

  const match = entries.find(
    (entry) => Array.isArray(entry.ips) && entry.ips.some((item) => normalizeTailscaleIp(item) === ip),
  )
  if (!match || match.blocked || match.user !== selfUser) return null
  return { ip, host: match.host || '', user: match.user }
}

function resolveTailscale() {
  if (process.env.TAILSCALE_BIN) return process.env.TAILSCALE_BIN
  const candidates =
    process.platform === 'win32'
      ? ['C:\\Program Files\\Tailscale\\tailscale.exe', 'C:\\Program Files (x86)\\Tailscale\\tailscale.exe']
      : ['/usr/bin/tailscale', '/usr/local/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale']
  return candidates.find((candidate) => existsSync(candidate)) || 'tailscale'
}

export function readTailscaleStatus({ force = false, now = Date.now() } = {}) {
  if (!force && cache.status && now >= cache.at && now - cache.at < CACHE_MS) return Promise.resolve(cache.status)
  if (pending) return pending
  const binary = resolveTailscale()
  pending = new Promise((resolve) => {
    execFile(
      binary,
      ['status', '--json'],
      { timeout: 4000, windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout) => {
        let status = null
        if (!error) {
          try {
            status = JSON.parse(stdout)
          } catch {
            status = null
          }
        }
        // 只缓存成功结果；失败下次立即重试（失败时仍 fail closed）。
        cache = { at: now, status }
        resolve(status)
      },
    )
  }).finally(() => {
    pending = null
  })
  return pending
}

/** 请求来源是否属于同一个 Tailscale 账户；CB_TRUST_TAILNET=0 可关闭。 */
export async function sameTailnetUser(remoteAddress) {
  if (String(process.env.CB_TRUST_TAILNET || '1') === '0') return null
  const status = await readTailscaleStatus()
  return tailnetIdentity(status, remoteAddress)
}

import { runUpdateCheck, type ToastTone, type UpdateOutcome } from './appUpdate.mjs'
import { httpBase } from './config'
import type { LiveConfig } from './types'

interface ApkInfo {
  url: string
  name: string
  size: number
  sha256: string
}

interface AppVersionPayload {
  ok?: boolean
  version?: string
  apk?: ApkInfo | null
}

interface AgentDockUpdater {
  getVersionName?: () => string
  canInstallPackages?: () => boolean
  requestInstallPermission?: () => void
  installApk?: (url: string, sha256: string, token: string) => void
}

declare global {
  interface Window {
    __agentdockUpdater?: AgentDockUpdater
    __agentdockUpdateStatus?: (status: string, message: string) => void
  }
}

const SEEN_PREFIX = 'cb-pocket-update-seen:'

export function installedAppVersion(): string {
  try {
    return window.__agentdockUpdater?.getVersionName?.() || __APP_VERSION__
  } catch {
    return __APP_VERSION__
  }
}

function markSeen(version: string) {
  try {
    sessionStorage.setItem(`${SEEN_PREFIX}${version}`, '1')
  } catch {
    /* ignore */
  }
}

function wasSeen(version: string): boolean {
  try {
    return sessionStorage.getItem(`${SEEN_PREFIX}${version}`) === '1'
  } catch {
    return false
  }
}

async function loadVersion(
  config: LiveConfig | null,
  signal?: AbortSignal,
): Promise<{ version: string; apk: ApkInfo | null } | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const response = await fetch(`${httpBase(config)}/api/app-version`, {
      cache: 'no-store',
      signal: controller.signal,
      headers: config?.token ? { authorization: `Bearer ${config.token}` } : {},
    })
    if (!response.ok) return null
    const payload = (await response.json()) as AppVersionPayload
    if (!payload || typeof payload.version !== 'string') return null
    return { version: payload.version, apk: payload.apk ?? null }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

/**
 * 连接成功后检查节点是否有更新：
 * - Android 壳：自动下载并拉起系统安装器（每个会话每个版本只自动一次）；
 * - 浏览器：只提示刷新/安装新 APK；
 * - force=true 时忽略「已提示过」并给出明确结果（「我的 → 检查更新」）。
 */
export function checkForAppUpdate({
  config,
  nodeVersion,
  toast,
  force = false,
  signal,
}: {
  config: LiveConfig | null
  nodeVersion?: string
  toast: (text: string, tone?: ToastTone) => void
  force?: boolean
  signal?: AbortSignal
}): Promise<UpdateOutcome> {
  return runUpdateCheck(
    {
      loadVersion: () => loadVersion(config, signal),
      localVersion: installedAppVersion(),
      native: Boolean(window.__agentdockUpdater?.installApk),
      canInstall: window.__agentdockUpdater?.canInstallPackages?.() !== false,
      nodeVersion,
      seen: wasSeen,
      markSeen,
      install: (url, sha256) => {
        const absolute = new URL(url, httpBase(config)).toString()
        window.__agentdockUpdater?.installApk?.(absolute, sha256, config?.token ?? '')
      },
      requestPermission: () => window.__agentdockUpdater?.requestInstallPermission?.(),
      toast,
      isCancelled: () => Boolean(signal?.aborted),
    },
    { force },
  )
}

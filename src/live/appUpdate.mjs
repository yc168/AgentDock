/**
 * 应用自动更新的纯逻辑：版本比较与「这次该做什么」的决策。
 * 真正的下载/安装由 Android 原生桥（__agentdockUpdater）完成，Web 端只负责提示。
 */

export function parseVersion(value) {
  const text = String(value ?? '').trim().replace(/^v/i, '')
  const match = text.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/)
  if (!match) return null
  return [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)]
}

/** 返回 1（a 更新）、0（相同）、-1（a 更旧）；无法解析按 0.0.0 处理。 */
export function compareVersions(a, b) {
  const left = parseVersion(a) || [0, 0, 0]
  const right = parseVersion(b) || [0, 0, 0]
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1
  }
  return 0
}

export function isNewerVersion(remote, local) {
  if (!parseVersion(remote) || !parseVersion(local)) return false
  return compareVersions(remote, local) > 0
}

/**
 * 决定连接成功后是否提示更新。
 * @returns {{ action: 'install'|'notify'|'permission'|'none', reason: string }}
 */
export function updateDecision({ remoteVersion, localVersion, native, canInstall = true, seen = false }) {
  if (!parseVersion(remoteVersion) || !parseVersion(localVersion)) return { action: 'none', reason: 'unknown-version' }
  if (!isNewerVersion(remoteVersion, localVersion)) return { action: 'none', reason: 'up-to-date' }
  if (seen) return { action: 'none', reason: 'seen' }
  if (!native) return { action: 'notify', reason: 'not-native' }
  if (!canInstall) return { action: 'permission', reason: 'needs-install-permission' }
  return { action: 'install', reason: 'update-available' }
}

/**
 * 执行一次更新检查；所有副作用通过 deps 注入，便于单测。
 * @returns {'installed'|'notified'|'permission'|'up-to-date'|'unavailable'|'skipped'}
 */
export async function runUpdateCheck(deps, { force = false } = {}) {
  let payload = null
  try {
    payload = await deps.loadVersion()
  } catch {
    payload = null
  }
  if (deps.isCancelled?.()) return 'skipped'
  if (!payload) {
    if (force) deps.toast('检查更新失败：连不上节点。', 'warn')
    return 'unavailable'
  }

  const remoteVersion = String(payload.version || deps.nodeVersion || '')
  const decision = updateDecision({
    remoteVersion,
    localVersion: deps.localVersion,
    native: Boolean(deps.native),
    canInstall: deps.canInstall !== false,
    seen: !force && Boolean(deps.seen?.(remoteVersion)),
  })

  if (decision.action === 'install') {
    if (!payload.apk?.url || !payload.apk.sha256) {
      if (force) deps.toast('节点没有可下载的安装包。', 'warn')
      return 'unavailable'
    }
    deps.markSeen?.(remoteVersion)
    try {
      deps.install(payload.apk.url, payload.apk.sha256)
    } catch {
      deps.toast('启动更新失败，请重试。', 'warn')
      return 'unavailable'
    }
    deps.toast(`正在下载 v${remoteVersion} 更新…`)
    return 'installed'
  }

  if (decision.action === 'permission') {
    // 不标记已提示：用户授权后下次连接仍会重试。
    deps.requestPermission?.()
    deps.toast('有新版本，请在系统设置中允许 AgentDock 安装应用后重试。', 'warn')
    return 'permission'
  }

  if (decision.action === 'notify') {
    deps.markSeen?.(remoteVersion)
    deps.toast(`桌面节点已更新到 v${remoteVersion}，刷新页面即可使用最新界面。`, 'warn')
    return 'notified'
  }

  if (force) {
    if (decision.reason === 'up-to-date') deps.toast(`已是最新版本 v${deps.localVersion}`)
    else if (decision.reason === 'seen') deps.toast(`v${remoteVersion} 已经提示过，安装窗口可能还在系统通知里。`)
    else deps.toast('没有可用的更新信息。', 'warn')
  }
  return decision.reason === 'up-to-date' ? 'up-to-date' : 'skipped'
}

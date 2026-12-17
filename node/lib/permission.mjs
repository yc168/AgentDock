export const PERMISSION_MODES = ['ask', 'edits', 'full']

/** 把请求里的权限模式与旧版 allowWrite 布尔归一成三档；默认每次询问。 */
export function normalizePermissionMode(mode, legacyAllowWrite) {
  if (PERMISSION_MODES.includes(mode)) return mode
  return legacyAllowWrite ? 'edits' : 'ask'
}

/** 对应 CodeBuddy CLI ACP 的 session/set_mode 取值。 */
export function acpModeFor(mode) {
  if (mode === 'full') return 'fullAccess'
  if (mode === 'edits') return 'acceptEdits'
  return 'default'
}

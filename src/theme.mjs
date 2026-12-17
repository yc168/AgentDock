/**
 * 多主题：整套配色的 id、持久化与应用。
 * 主题只覆盖设计 token（base.css 里的 :root[data-theme=…]），不改任何业务数据。
 */

export const THEME_KEY = 'cb-pocket-theme'

export const THEMES = [
  { id: 'field', label: '墨野', desc: '默认 · 深墨绿与青柠信号' },
  { id: 'midnight', label: '夜航', desc: '深蓝黑与冰蓝信号' },
  { id: 'ember', label: '余烬', desc: '暖棕黑与琥珀信号' },
  { id: 'paper', label: '纸白', desc: '浅色 · 暖纸白与墨绿信号' },
  { id: 'mist', label: '晨雾', desc: '浅色 · 冷雾白与湖蓝信号' },
]

export const THEME_COLORS = {
  field: '#0b0d0b',
  midnight: '#070a12',
  ember: '#0e0a08',
  paper: '#f5f1e6',
  mist: '#eef2f4',
}

export function normalizeTheme(value) {
  return THEMES.some((theme) => theme.id === value) ? value : 'field'
}

export function themeById(value) {
  const id = normalizeTheme(value)
  return THEMES.find((theme) => theme.id === id)
}

/** 应用到 <html data-theme>，并同步浏览器/原生壳的 theme-color。返回实际生效的主题。 */
export function applyTheme(root, themeId) {
  const id = normalizeTheme(themeId)
  if (!root) return id
  if (root.dataset) root.dataset.theme = id
  else root.setAttribute?.('data-theme', id)
  const meta = root.querySelector?.('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', THEME_COLORS[id])
  return id
}

export function loadTheme(storage) {
  try {
    return normalizeTheme(storage?.getItem?.(THEME_KEY))
  } catch {
    return 'field'
  }
}

export function saveTheme(storage, themeId) {
  try {
    storage?.setItem?.(THEME_KEY, normalizeTheme(themeId))
  } catch {
    /* 隐私模式等写不进去时忽略，本次仍生效 */
  }
}

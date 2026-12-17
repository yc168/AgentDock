import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/noto-sans-sc'
import '@fontsource-variable/noto-serif-sc'
import '@fontsource-variable/jetbrains-mono'
import './styles.css'
import App from './App'
import { applyTheme, loadTheme } from './theme.mjs'

// 首屏渲染前应用已保存的主题，避免先闪一下默认配色。
applyTheme(document.documentElement, loadTheme(typeof localStorage === 'undefined' ? null : localStorage))

// Android 原生壳会在 User-Agent 里追加标记；已安装的 PWA 独立窗口（display-mode: standalone / iOS navigator.standalone）
// 也视为「App 模式」：无条件使用全屏移动端布局，不展示桌面展台。
const isNativeShell = typeof navigator !== 'undefined' && navigator.userAgent.includes('AgentDockApp')
const isStandalonePwa =
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true)
if (isNativeShell || isStandalonePwa) {
  document.documentElement.classList.add('is-app')
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

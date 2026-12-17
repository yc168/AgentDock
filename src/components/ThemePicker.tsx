import { useState } from 'react'
import { Palette } from 'lucide-react'
import { THEMES, applyTheme, loadTheme, saveTheme } from '../theme.mjs'

/**
 * 「我的 → 偏好设置」里的主题选择器：演示模式与真实模式共用。
 * 选择后立即应用到 <html data-theme>，并持久化到本机 localStorage。
 */
export function ThemePicker() {
  const storage = typeof localStorage === 'undefined' ? null : localStorage
  const [theme, setTheme] = useState(() => loadTheme(storage))

  const choose = (id: string) => {
    setTheme(id)
    applyTheme(document.documentElement, id)
    saveTheme(storage, id)
  }

  return (
    <>
      <div className="setting-row">
        <span className="setting-row__icon">
          <Palette size={17} strokeWidth={2} />
        </span>
        <div className="setting-row__text">
          <b>外观主题</b>
          <p>切换整套界面配色，只影响显示，保存在本机。</p>
        </div>
      </div>
      <div className="theme-picker" role="radiogroup" aria-label="外观主题">
        {THEMES.map((item) => (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={theme === item.id}
            className={`theme-chip theme-chip--${item.id} ${theme === item.id ? 'is-active' : ''}`}
            title={item.desc}
            onClick={() => choose(item.id)}
          >
            <i aria-hidden="true" />
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </>
  )
}

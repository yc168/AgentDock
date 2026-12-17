import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import type { Project } from '../types'

export function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <span className="brand-mark" style={{ width: size, height: size }} aria-hidden="true">
      <span className="brand-mark__prompt">&gt;_</span>
    </span>
  )
}

export function ProjectMark({
  project,
  size = 'md',
}: {
  project: Pick<Project, 'glyph' | 'color' | 'tint'>
  size?: 'sm' | 'md' | 'lg'
}) {
  return (
    <span
      className={`pm pm--${size}`}
      style={{ color: project.color, background: project.tint, borderColor: `${project.color}33` }}
      aria-hidden="true"
    >
      {project.glyph}
    </span>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (value: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`toggle ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle__knob" />
    </button>
  )
}

export function Sheet({
  open,
  onClose,
  title,
  children,
  full = false,
  className = '',
  dismissible = true,
  initialFocus = 'first',
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  full?: boolean
  className?: string
  dismissible?: boolean
  /** first: 首个输入框或按钮；container: 弹层容器本身（避免确认类弹窗误聚焦主操作按钮） */
  initialFocus?: 'first' | 'container'
}) {
  const sheetRef = useRef<HTMLElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!open) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const node = sheetRef.current
    const focusable = () =>
      Array.from(
        node?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => element.getClientRects().length > 0)

    const timer = window.setTimeout(() => {
      if (initialFocus === 'container') {
        node?.focus()
        return
      }
      const items = focusable()
      const preferred = items.find((element) => /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName)) ?? items[0] ?? node
      preferred?.focus()
    }, 30)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!dismissible) {
          event.preventDefault()
          return
        }
        event.preventDefault()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusable()
      if (items.length === 0) {
        event.preventDefault()
        node?.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === first || active === node)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', onKeyDown)
      previous?.focus?.()
    }
  }, [dismissible, initialFocus, open])

  if (!open) return null
  const layer = (
    <div className="sheet-layer" role="dialog" aria-modal="true" aria-label={title}>
      {dismissible ? (
        <button type="button" className="sheet-backdrop" aria-label="关闭弹层" onClick={onClose} tabIndex={-1} />
      ) : (
        <div className="sheet-backdrop" aria-hidden="true" />
      )}
      <section ref={sheetRef} tabIndex={-1} className={`sheet ${full ? 'sheet--full' : ''} ${className}`}>
        <div className="sheet__grab" aria-hidden="true" />
        {children}
      </section>
    </div>
  )
  // 挂到 .app 上而不是留在 app-body 里：app-body 有 z-index 形成层叠上下文，
  // 否则弹层会被绝对定位的底部导航盖住，最下面的会话点不到。
  const host = typeof document !== 'undefined' ? document.querySelector('.app') : null
  return host ? createPortal(layer, host) : layer
}

export function SheetClose({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="icon-btn icon-btn--ghost" aria-label="关闭" onClick={onClick}>
      <X size={18} strokeWidth={2} />
    </button>
  )
}

export function TypingDots() {
  return (
    <span className="typing-dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  )
}

export function Stagger({
  children,
  delay = 0,
  className = '',
  style,
}: {
  children: ReactNode
  delay?: number
  className?: string
  style?: CSSProperties
}) {
  return (
    <div className={`reveal ${className}`} style={{ ...style, ['--reveal-delay' as string]: `${delay}ms` }}>
      {children}
    </div>
  )
}

export function SectionTitle({
  kicker,
  title,
  action,
}: {
  kicker?: string
  title: string
  action?: ReactNode
}) {
  return (
    <div className="section-title">
      <div>
        {kicker && <span className="kicker">{kicker}</span>}
        <h2>{title}</h2>
      </div>
      {action}
    </div>
  )
}

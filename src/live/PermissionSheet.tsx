import { useEffect, useState } from 'react'
import { Check, FilePenLine, ShieldCheck, TriangleAlert, Unlock } from 'lucide-react'
import { Sheet, SheetClose } from '../components/ui'
import { PERMISSION_OPTIONS } from './permissionModes.mjs'
import type { LivePermissionMode } from './types'

const ICONS = {
  ask: ShieldCheck,
  edits: FilePenLine,
  full: Unlock,
}

export function PermissionSheet({
  open,
  mode,
  onClose,
  onSelect,
}: {
  open: boolean
  mode: LivePermissionMode
  onClose: () => void
  onSelect: (mode: LivePermissionMode) => void
}) {
  const [confirmFull, setConfirmFull] = useState(false)

  useEffect(() => {
    if (open) setConfirmFull(false)
  }, [open])

  const choose = (next: LivePermissionMode) => {
    if (next === 'full' && mode !== 'full') {
      setConfirmFull(true)
      return
    }
    if (next === mode) {
      onClose()
      return
    }
    onSelect(next)
    onClose()
  }

  return (
    <Sheet open={open} onClose={onClose} title="操作权限" className="permission-sheet">
      <div className="sheet__head">
        <div>
          <span className="kicker">PERMISSION</span>
          <h3>操作权限</h3>
        </div>
        <SheetClose onClick={onClose} />
      </div>

      <div className="permission-options" role="radiogroup" aria-label="操作权限">
        {PERMISSION_OPTIONS.map((option) => {
          const active = mode === option.id
          const Icon = ICONS[option.id]
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`permission-option permission-option--${option.id} ${active ? 'is-active' : ''}`}
              onClick={() => choose(option.id)}
            >
              <span className="permission-option__icon">
                <Icon size={17} strokeWidth={2} />
              </span>
              <span className="permission-option__body">
                <strong>{option.label}</strong>
                <small>{option.description}</small>
              </span>
              {active && (
                <span className="permission-option__check">
                  <Check size={13} strokeWidth={2.8} />
                </span>
              )}
            </button>
          )
        })}
      </div>

      {confirmFull && mode !== 'full' && (
        <div className="permission-confirm" role="alertdialog" aria-label="确认开启完全访问">
          <strong>
            <TriangleAlert size={15} strokeWidth={2.2} />
            确认开启完全访问？
          </strong>
          <p>
            开启后，本次及后续对话不再逐条弹窗确认：助手可以直接运行命令、修改或删除文件、执行部署等操作，只会在对话里留下记录。
          </p>
          <div className="permission-confirm__actions">
            <button
              type="button"
              className="btn btn--alert"
              onClick={() => {
                onSelect('full')
                onClose()
              }}
            >
              <Unlock size={15} strokeWidth={2.3} />
              确认开启完全访问
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setConfirmFull(false)}>
              取消
            </button>
          </div>
        </div>
      )}

      <p className="sheet__foot">设置只保存在这台手机上；切换后当前正在执行的轮次也会立即按新权限执行。</p>
    </Sheet>
  )
}

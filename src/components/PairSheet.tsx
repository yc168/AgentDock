import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Loader2, Lock, Radio, Router, ShieldCheck } from 'lucide-react'
import type { PairLinkSeed } from '../../shared/pairLink.mjs'
import { BrandMark, Sheet, SheetClose } from './ui'
import {
  isAndroidShell,
  loadConfig,
  loadRecentNodes,
  normalizeBase,
  pairNode,
  rememberRecentNode,
  suggestBase,
  type RecentNode,
} from '../live/config'

function formatCode(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 6)
  return digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits
}

export type PairSeed = PairLinkSeed & { at: number }

export function PairSheet({
  open,
  onClose,
  onPaired,
  onCopied,
  seed,
  onSeedConsumed,
}: {
  open: boolean
  onClose: () => void
  onPaired: () => void
  onCopied?: (message: string) => void
  seed?: PairSeed | null
  onSeedConsumed?: () => void
}) {
  const [base, setBase] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [recent, setRecent] = useState<RecentNode[]>([])
  // Android 壳的页面来自 APK 内置资源，必须显式填写电脑地址；
  // 浏览器里页面本身就是节点（或经 Vite 代理），地址可以留空。
  const needsBase = isAndroidShell()
  const codeDigits = code.replace(/\D/g, '')

  useEffect(() => {
    if (!open) return
    const existing = loadConfig()
    // 浏览器打开时页面本身就来自节点（或经代理），强制同源，避免旧地址残留把配对发到旧节点。
    setBase(needsBase ? existing?.base ?? suggestBase() : '')
    setCode('')
    setError(null)
    setBusy(false)
    setRecent(loadRecentNodes())
  }, [needsBase, open])

  // 深链 / 二维码 / 浏览器 ?pair= 带入的地址和配对码：打开面板或运行中收到时都直接填好。
  useEffect(() => {
    if (!open || !seed) return
    if (seed.base) setBase(seed.base)
    setCode(formatCode(seed.code))
    setError(null)
    onSeedConsumed?.()
  }, [onSeedConsumed, open, seed])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const digits = code.replace(/\D/g, '')
    if (digits.length !== 0 && digits.length !== 6) {
      setError('配对码是 6 位数字，看一下电脑终端里的那组号码；同一 Tailscale 账户可以留空。')
      return
    }
    if (isAndroidShell() && !normalizeBase(base)) {
      setError('在手机 App 里需要填写电脑的局域网地址，例如 http://192.168.10.139:8787。')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await pairNode({ base, code: digits, label: 'AgentDock' })
      setRecent(rememberRecentNode(result.config.base, result.node.host))
      onCopied?.(
        result.via === 'tailscale'
          ? `同一 Tailscale 账户，已免配对码连接 ${result.node?.host ?? result.config.base}`
          : `已连接 ${result.node?.host ?? result.config.base}，识别到 ${result.projects} 个项目`,
      )
      onPaired()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '配对失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="连接桌面节点" className="pair-sheet">
      <div className="sheet__head">
        <div>
          <span className="kicker">PAIR REAL NODE</span>
          <h3>连接桌面节点</h3>
        </div>
        <SheetClose onClick={onClose} />
      </div>

      <div className="pair-live">
        <span className="pair-live__mark">
          <BrandMark size={34} />
          <i className="pair-live__wave" aria-hidden="true" />
        </span>
        <div className="pair-live__body">
          <span className="pair-live__title">
            <Radio size={13} strokeWidth={2.4} />
            同一 Wi-Fi · 真实连接
          </span>
          <p>手机只发送指令，代码始终在电脑上执行。默认每次操作先弹窗确认，可切换为自动接受文件编辑。</p>
        </div>
      </div>

      <form className="pair-form" onSubmit={submit}>
        {needsBase && (
          <label className="pair-field">
            <span className="pair-field__label">
              <Router size={13} strokeWidth={2.2} />
              节点地址
            </span>
            <input
              type="url"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              value={base}
              onChange={(event) => setBase(event.target.value)}
              placeholder="http://192.168.10.139:8787"
            />
            <span className="pair-field__hint">填写电脑终端打印的地址，例如 http://192.168.10.139:8787；用 Tailscale 时可填 100.x 地址或 MagicDNS 名称。</span>
          </label>
        )}

        {needsBase && recent.length > 0 && (
          <div className="pair-recent">
            <span className="pair-field__label">
              <Router size={13} strokeWidth={2.2} />
              最近节点
            </span>
            <div className="pair-recent__list">
              {recent.map((item) => (
                <button
                  key={item.base}
                  type="button"
                  className={`pair-recent__item ${normalizeBase(base) === item.base ? 'is-active' : ''}`}
                  onClick={() => setBase(item.base)}
                >
                  <b>{item.label || item.base.replace(/^https?:\/\//, '')}</b>
                  <small>{item.base.replace(/^https?:\/\//, '')}</small>
                </button>
              ))}
            </div>
          </div>
        )}

        <label className="pair-field">
          <span className="pair-field__label">
            <Lock size={13} strokeWidth={2.2} />
            6 位配对码
          </span>
          <input
            className="pair-field__code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(formatCode(event.target.value))}
            placeholder="123 456"
            aria-label="6 位配对码"
          />
          <span className="pair-field__hint">电脑终端运行 <code>npm run node</code> 后会打印配对码，每次启动都会更换；同一 Tailscale 账户的设备可留空直接连接。</span>
        </label>

        {error && (
          <p className="pair-error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="btn btn--signal pair-submit" disabled={busy}>
          {busy ? (
            <>
              <Loader2 size={16} className="spin" />
              正在握手…
            </>
          ) : (
            <>
              {codeDigits.length === 0 ? '留空直连（同账户）' : '连接并配对'}
              <ArrowRight size={16} strokeWidth={2.5} />
            </>
          )}
        </button>
      </form>

      <ol className="pair-steps">
        <li>
          <span>01</span>
          <p>
            在电脑的项目目录运行 <code>npm run node</code>，保持终端窗口开着。
          </p>
        </li>
        <li>
          <span>02</span>
          <p>同一 Wi-Fi 或 Tailscale：点开终端里的配对链接 / 二维码，地址和配对码会自动填好。</p>
        </li>
        <li>
          <span>03</span>
          <p>确认地址和 6 位配对码，token 只保存在这台手机上。</p>
        </li>
      </ol>

      <div className="pair-status">
        <ShieldCheck size={13} strokeWidth={2.2} />
        <span>M1 为局域网直连，尚未启用 TLS；请只在可信 Wi-Fi 下使用。</span>
      </div>
    </Sheet>
  )
}

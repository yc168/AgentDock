import { useEffect, useState } from 'react'
import { Check, FilePenLine, Loader2, ShieldAlert, Terminal, TriangleAlert, Unlock, X } from 'lucide-react'
import { Sheet } from '../components/ui'
import { approvalDetails, kindLabel } from './approvalDetails.mjs'
import type { LiveApproval, LiveProject } from './types'

export function ApprovalPrompt({
  approvals,
  projects,
  host,
  agentLabel = 'CodeBuddy',
  onRespond,
  onAllowFull,
}: {
  approvals: LiveApproval[]
  projects: LiveProject[]
  host?: string
  agentLabel?: string
  onRespond: (id: string, decision: 'allow' | 'reject') => boolean
  onAllowFull: () => boolean
}) {
  const current = approvals[0] ?? null
  const [sending, setSending] = useState<'allow' | 'reject' | 'full' | null>(null)
  const [fullConfirm, setFullConfirm] = useState(false)

  useEffect(() => {
    setSending(null)
    setFullConfirm(false)
  }, [current?.id])

  useEffect(() => {
    if (!sending) return
    // 节点拒绝切换或连接异常时不让按钮永久转圈；超时后恢复可操作，错误提示由节点返回。
    const timer = window.setTimeout(() => setSending(null), 8000)
    return () => window.clearTimeout(timer)
  }, [sending])

  if (!current) return null

  const project = projects.find((item) => item.id === current.projectId)
  const details = approvalDetails(current)
  const kind = kindLabel(current.kind)
  const Icon = details.tone === 'command' ? Terminal : details.tone === 'file' ? FilePenLine : ShieldAlert

  const respond = (decision: 'allow' | 'reject') => {
    if (sending) return
    setSending(decision)
    const ok = onRespond(current.id, decision)
    if (!ok) setSending(null)
  }

  const allowWithFullAccess = () => {
    if (sending) return
    setSending('full')
    const ok = onAllowFull()
    if (!ok) setSending(null)
  }

  return (
    <Sheet
      open={Boolean(current)}
      onClose={() => {}}
      title="操作确认"
      dismissible={false}
      initialFocus="container"
      className="approval-sheet"
    >
      <div className="sheet__head">
        <div>
          <span className="kicker kicker--alert">APPROVAL NEEDED</span>
          <h3>{agentLabel} 请求执行操作</h3>
        </div>
        <span className="approval-sheet__kind">
          <Icon size={13} strokeWidth={2.2} />
          {kind}
        </span>
      </div>

      <div className="approval-sheet__project">
        <span className="approval-sheet__dot" aria-hidden="true" />
        <strong>{project?.name ?? '未知项目'}</strong>
        {project?.path && <code>{project.path}</code>}
      </div>

      <div className={`approval-sheet__detail approval-sheet__detail--${details.tone}`}>
        <span className="approval-sheet__heading">{details.heading}</span>
        {details.primary && (
          <div className="approval-sheet__primary">
            {details.tone === 'command' ? <span className="mono">&gt;</span> : null}
            <pre>{details.primary}</pre>
          </div>
        )}
        {details.secondary && <p className="approval-sheet__secondary">{details.secondary}</p>}
        {details.preview && (
          <div className="approval-sheet__preview">
            <span>内容预览</span>
            <pre>{details.preview}</pre>
          </div>
        )}
      </div>

      <p className="approval-sheet__risk">
        <ShieldAlert size={13} strokeWidth={2.2} />
        <span>
          只允许这一次，操作会在 {host ? <strong>{host}</strong> : '电脑节点'} 上真实执行；拒绝后本轮会停止。确认前请不要关闭电脑端节点。
        </span>
      </p>

      <div className="approval-sheet__actions">
        <button
          type="button"
          className="btn btn--signal approval-sheet__allow"
          disabled={Boolean(sending)}
          onClick={() => respond('allow')}
        >
          {sending === 'allow' ? <Loader2 size={16} className="spin" /> : <Check size={16} strokeWidth={2.6} />}
          允许一次
        </button>
        <button
          type="button"
          className="btn btn--ghost approval-sheet__reject"
          disabled={Boolean(sending)}
          onClick={() => respond('reject')}
        >
          {sending === 'reject' ? <Loader2 size={16} className="spin" /> : <X size={16} strokeWidth={2.6} />}
          拒绝
        </button>
      </div>

      {!fullConfirm ? (
        <button
          type="button"
          className="approval-sheet__full-link"
          disabled={Boolean(sending)}
          onClick={() => setFullConfirm(true)}
        >
          <Unlock size={13} strokeWidth={2.2} />
          本会话改为完全访问并允许这次
        </button>
      ) : (
        <div className="approval-sheet__full-confirm" role="alertdialog" aria-label="确认开启完全访问">
          <strong>
            <TriangleAlert size={14} strokeWidth={2.2} />
            开启完全访问？
          </strong>
          <p>本会话与后续对话都不再逐条确认：命令、修改或删除文件会直接执行。确认后本次操作也会立即允许。</p>
          <div className="approval-sheet__full-actions">
            <button
              type="button"
              className="btn btn--alert"
              disabled={Boolean(sending)}
              onClick={allowWithFullAccess}
            >
              {sending === 'full' ? <Loader2 size={15} className="spin" /> : <Unlock size={15} strokeWidth={2.3} />}
              确认完全访问并允许
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={Boolean(sending)}
              onClick={() => setFullConfirm(false)}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {approvals.length > 1 && <p className="sheet__foot">还有 {approvals.length - 1} 个操作等待确认，处理完这个会接着显示。</p>}
    </Sheet>
  )
}

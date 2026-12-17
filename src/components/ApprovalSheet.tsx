import { useEffect } from 'react'
import {
  Check,
  CheckCheck,
  GitBranch,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import type { Approval, Project } from '../types'
import { ProjectMark, Sheet, SheetClose } from './ui'

const RISK_LABEL: Record<Approval['risk'], string> = {
  low: '低风险',
  medium: '中等风险',
  high: '高风险',
}

export function ApprovalSheet({
  approval,
  project,
  onClose,
  onResolve,
}: {
  approval: Approval | null
  project: Project | null
  onClose: () => void
  onResolve: (approvalId: string, decision: 'approve' | 'reject') => void
}) {
  const resolvedState = approval?.state ?? 'pending'

  useEffect(() => {
    if (!approval || approval.state === 'pending') return
    const timer = window.setTimeout(() => onClose(), 1100)
    return () => window.clearTimeout(timer)
  }, [approval, onClose])

  return (
    <Sheet open={Boolean(approval)} onClose={onClose} title={approval?.title ?? '审批'} className="approval-sheet">
      {approval && project && (
        <>
          <div className="sheet__head">
            <div>
              <span className={`kicker ${resolvedState === 'pending' ? 'kicker--alert' : ''}`}>
                {resolvedState === 'pending'
                  ? 'AUTHORIZATION REQUEST'
                  : resolvedState === 'approved'
                    ? 'AUTHORIZED'
                    : 'DECLINED'}
              </span>
              <h3>{approval.title}</h3>
            </div>
            <SheetClose onClick={onClose} />
          </div>

          <div className="approval-sheet__project">
            <ProjectMark project={project} size="md" />
            <div className="approval-sheet__projectid">
              <b>{project.repo}</b>
              <span>
                <GitBranch size={12} strokeWidth={2.2} />
                {approval.branch ?? project.branch}
              </span>
            </div>
            <span className={`risk-chip risk-chip--${approval.risk}`}>{RISK_LABEL[approval.risk]}</span>
          </div>

          <div className="approval-sheet__terminal">
            <div className="terminal__bar" aria-hidden="true">
              <i />
              <i />
              <i />
              <small>shell · {project.name}</small>
            </div>
            <pre>
              <span className="terminal__prompt">$</span> {approval.command}
            </pre>
          </div>

          <div className="approval-sheet__facts">
            <div>
              <span>为什么执行</span>
              <p>{approval.reason}</p>
            </div>
            {approval.detail && (
              <div>
                <span>变更范围</span>
                <p className="mono">{approval.detail}</p>
              </div>
            )}
            {approval.note && (
              <div>
                <span>安全边界</span>
                <p className="approval-sheet__note">
                  <ShieldCheck size={15} strokeWidth={2} />
                  {approval.note}
                </p>
              </div>
            )}
            <div>
              <span>授权方式</span>
              <p>仅本次生效，不记住此决定</p>
            </div>
          </div>

          {resolvedState === 'pending' ? (
            <div className="approval-sheet__actions">
              <button type="button" className="btn btn--outline" onClick={() => onResolve(approval.id, 'reject')}>
                拒绝
              </button>
              <button type="button" className="btn btn--alert" onClick={() => onResolve(approval.id, 'approve')}>
                <Check size={17} strokeWidth={2.6} />
                允许一次
              </button>
            </div>
          ) : (
            <div className={`approval-sheet__result approval-sheet__result--${resolvedState}`}>
              <span className="approval-sheet__resulticon">
                {resolvedState === 'approved' ? <CheckCheck size={20} strokeWidth={2.2} /> : <XCircle size={20} strokeWidth={2.2} />}
              </span>
              <div>
                <b>{resolvedState === 'approved' ? '已允许，正在执行…' : '已拒绝，不会执行'}</b>
                <span>
                  {resolvedState === 'approved'
                    ? 'CodeBuddy 已收到授权，执行结果会实时同步到会话。'
                    : '工作区改动会原样保留，你可以随时重新发起。'}
                </span>
              </div>
            </div>
          )}

          <p className="sheet__foot">授权请求通过端到端加密通道从 Studio Mac 发送</p>
        </>
      )}
    </Sheet>
  )
}

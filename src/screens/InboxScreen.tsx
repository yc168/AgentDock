import {
  ArrowRight,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  GitBranch,
  Info,
  ShieldAlert,
} from 'lucide-react'
import { ProjectMark, Stagger } from '../components/ui'
import type { BuddyApi } from '../hooks/useBuddy'
import type { Approval, Notice } from '../types'

const RISK_LABEL: Record<Approval['risk'], string> = {
  low: '低风险',
  medium: '中等风险',
  high: '高风险',
}

function noticeIcon(type: Notice['type']) {
  if (type === 'done') return CircleCheck
  if (type === 'error') return CircleAlert
  return Info
}

export function InboxScreen({
  api,
  onOpenApproval,
  onOpenChat,
}: {
  api: BuddyApi
  onOpenApproval: (approvalId: string) => void
  onOpenChat: (projectId: string) => void
}) {
  const { pendingApprovals, notices, unreadNotices } = api

  return (
    <div className="screen inbox-screen">
      <Stagger delay={0}>
        <header className="page-head">
          <div>
            <span className="kicker">INBOX / SIGNALS</span>
            <h1>收件箱</h1>
          </div>
          <button
            type="button"
            className="text-link text-link--button"
            onClick={() => {
              api.markAllRead()
              api.showToast('全部消息已标记为已读')
            }}
            disabled={unreadNotices === 0}
          >
            <CheckCheck size={15} strokeWidth={2.2} />
            全部已读
          </button>
        </header>
      </Stagger>

      <Stagger delay={60}>
        <div className="section-head section-head--tight">
          <div>
            <span className="kicker kicker--alert">WAITING FOR YOU</span>
            <h2>
              等你拍板
              {pendingApprovals.length > 0 && <span className="count-badge count-badge--alert">{pendingApprovals.length}</span>}
            </h2>
          </div>
        </div>
      </Stagger>

      <div className="inbox-approvals">
        {pendingApprovals.map((approval, index) => {
          const project = api.projects.find((item) => item.id === approval.projectId)
          if (!project) return null
          return (
            <Stagger key={approval.id} delay={100 + index * 60}>
              <article className="inbox-approval">
                <div className="inbox-approval__top">
                  <span className="inbox-approval__icon">
                    <ShieldAlert size={19} strokeWidth={2.1} />
                  </span>
                  <div className="inbox-approval__heading">
                    <span className="kicker kicker--alert">ACTION REQUIRED · {approval.requestedAt}</span>
                    <h3>{approval.title}</h3>
                  </div>
                  <span className={`risk-chip risk-chip--${approval.risk}`}>{RISK_LABEL[approval.risk]}</span>
                </div>

                <div className="inbox-approval__project">
                  <ProjectMark project={project} size="sm" />
                  <span className="inbox-approval__repo">{project.repo}</span>
                  <GitBranch size={12} strokeWidth={2.2} />
                  <span className="inbox-approval__branch">{approval.branch ?? project.branch}</span>
                </div>

                <pre className="inbox-approval__cmd">
                  <span>$</span> {approval.command}
                </pre>

                <p className="inbox-approval__reason">{approval.reason}</p>
                {approval.detail && <p className="inbox-approval__detail">{approval.detail}</p>}

                <div className="inbox-approval__foot">
                  <span className="inbox-approval__safety">执行前可再次确认命令与分支</span>
                  <button type="button" className="btn btn--alert btn--sm" onClick={() => onOpenApproval(approval.id)}>
                    查看并处理
                    <ArrowRight size={15} strokeWidth={2.4} />
                  </button>
                </div>
              </article>
            </Stagger>
          )
        })}

        {pendingApprovals.length === 0 && (
          <Stagger delay={100}>
            <div className="approval-clear">
              <span className="approval-clear__icon">
                <CheckCheck size={20} strokeWidth={2.2} />
              </span>
              <div>
                <h3>没有待审批的操作</h3>
                <p>CodeBuddy 只在推送、部署或高风险命令前打扰你。其余时间，让它安心写代码。</p>
              </div>
            </div>
          </Stagger>
        )}
      </div>

      <Stagger delay={180}>
        <div className="section-head section-head--feed">
          <div>
            <span className="kicker">RECEIPTS</span>
            <h2>
              任务回执
              {unreadNotices > 0 && <span className="count-badge">{unreadNotices}</span>}
            </h2>
          </div>
        </div>
      </Stagger>

      <div className="notice-list">
        {notices.map((notice, index) => {
          const Icon = noticeIcon(notice.type)
          return (
            <Stagger key={notice.id} delay={210 + index * 40}>
              <button
                type="button"
                className={`notice-item ${notice.read ? '' : 'is-unread'}`}
                onClick={() => {
                  api.markNoticeRead(notice.id)
                  api.haptic(6)
                  if (notice.projectId) onOpenChat(notice.projectId)
                }}
              >
                <span className={`notice-item__icon notice-item__icon--${notice.type}`}>
                  <Icon size={17} strokeWidth={2.1} />
                </span>
                <span className="notice-item__body">
                  <span className="notice-item__top">
                    <strong>{notice.title}</strong>
                    <span className="notice-item__time">{notice.time}</span>
                  </span>
                  <span className="notice-item__text">{notice.body}</span>
                </span>
                {!notice.read && <i className="notice-item__unread" aria-label="未读" />}
              </button>
            </Stagger>
          )
        })}
      </div>

      <p className="screen-footnote">
        <span>E2EE PUSH</span>
        通知通过端到端加密通道从 Studio Mac 推送
      </p>
    </div>
  )
}

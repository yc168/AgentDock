import { useMemo, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Copy,
  FileDiff,
  GitBranch,
  MessageSquareText,
  ShieldAlert,
  Star,
} from 'lucide-react'
import type { BuddyApi } from '../hooks/useBuddy'
import type { ProjectStatus } from '../types'
import { ProjectMark } from './ui'

type DetailTab = 'overview' | 'files' | 'commits'

const TABS: { id: DetailTab; label: string }[] = [
  { id: 'overview', label: '概览' },
  { id: 'files', label: '文件' },
  { id: 'commits', label: '提交' },
]

const STATUS_TEXT: Record<ProjectStatus, string> = {
  active: '运行中',
  attention: '需关注',
  idle: '空闲',
}

export function ProjectDetail({
  projectId,
  api,
  onClose,
  onStartChat,
  onOpenDiff,
  onOpenApproval,
}: {
  projectId: string
  api: BuddyApi
  onClose: () => void
  onStartChat: (projectId: string) => void
  onOpenDiff: (diffId: string) => void
  onOpenApproval: (approvalId: string) => void
}) {
  const project = api.projects.find((item) => item.id === projectId) ?? api.projects[0]
  const [tab, setTab] = useState<DetailTab>('overview')
  const [copied, setCopied] = useState(false)
  const hasThread = (api.threads[project.id]?.messages.length ?? 0) > 0
  const pendingApproval = api.approvals.find((item) => item.projectId === project.id && item.state === 'pending')
  const clean = project.changed === 0
  const tabIndex = useMemo(() => TABS.findIndex((item) => item.id === tab), [tab])

  const copyPath = () => {
    const done = () => {
      setCopied(true)
      api.showToast('项目路径已复制')
      window.setTimeout(() => setCopied(false), 1600)
    }
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(project.path).then(done).catch(() => done())
    } else {
      done()
    }
  }

  const runMeta = (() => {
    if (project.id === 'checkout-api') {
      if (api.pushPhase === 'waiting') return { text: '等待你批准推送到远程', pct: 82, tone: 'alert' as const }
      if (api.pushPhase === 'pushing') return { text: '正在同步远端…', pct: 92, tone: 'live' as const }
      if (api.pushPhase === 'done') return { text: '已推送并复测通过，任务闭环', pct: 100, tone: 'done' as const }
      return { text: '推送已拒绝，改动保留在本地', pct: 82, tone: 'idle' as const }
    }
    if (project.id === 'ledger-core') return { text: '30 / 31 测试通过 · 正在修复负数舍入', pct: project.runProgress ?? 58, tone: 'alert' as const }
    return { text: '升级方案已准备，等待发布窗口期', pct: 35, tone: 'idle' as const }
  })()

  return (
    <div className="detail-overlay" role="dialog" aria-modal="true" aria-label={`${project.name} 项目详情`}>
      <div className="detail-scroll">
        <header className="detail-top">
          <button type="button" className="icon-btn" aria-label="返回项目列表" onClick={onClose}>
            <ChevronLeft size={20} strokeWidth={2.2} />
          </button>
          <span className="detail-top__title">项目详情</span>
          <button
            type="button"
            className={`star-btn star-btn--boxed ${project.favorite ? 'is-on' : ''}`}
            aria-label={project.favorite ? '取消收藏' : '收藏项目'}
            aria-pressed={project.favorite}
            onClick={() => api.toggleFavorite(project.id)}
          >
            <Star size={17} strokeWidth={1.9} fill={project.favorite ? 'currentColor' : 'none'} />
          </button>
        </header>

        <section className="detail-hero">
          <ProjectMark project={project} size="lg" />
          <div className="detail-hero__id">
            <h1>{project.name}</h1>
            <p>
              {project.repo} · {project.description}
            </p>
          </div>
          <span className={`state-chip state-chip--${project.status}`}>
            {project.status !== 'idle' && <i className={`pulse-dot ${project.status === 'attention' ? 'is-alert' : ''}`} />}
            {STATUS_TEXT[project.status]}
          </span>
        </section>

        <div className="detail-meta">
          <span className="branch-chip branch-chip--lg">
            <GitBranch size={13} strokeWidth={2.2} />
            {project.branch}
          </span>
          <span className="detail-lang">{project.language}</span>
        </div>

        <button type="button" className="detail-path" onClick={copyPath} aria-label="复制项目路径">
          <span className="detail-path__prompt">~/</span>
          <span className="detail-path__text">{project.path.replace(/^~\/code\//, '')}</span>
          {copied ? <Check size={14} strokeWidth={2.4} /> : <Copy size={14} strokeWidth={2} />}
        </button>

        <div className="detail-actions">
          <button type="button" className="btn btn--signal" onClick={() => onStartChat(project.id)}>
            <MessageSquareText size={17} strokeWidth={2.2} />
            {hasThread ? '继续对话' : '开始对话'}
            <ArrowRight size={16} strokeWidth={2.4} />
          </button>
          <button
            type="button"
            className="btn btn--outline"
            disabled={!project.diffId || clean}
            onClick={() => project.diffId && onOpenDiff(project.diffId)}
          >
            <FileDiff size={16} strokeWidth={2.1} />
            Diff
          </button>
        </div>

        {pendingApproval && (
          <div className="detail-callout">
            <span className="detail-callout__icon">
              <ShieldAlert size={18} strokeWidth={2.1} />
            </span>
            <div className="detail-callout__text">
              <b>{pendingApproval.title}</b>
              <span>{pendingApproval.requestedAt} · 等待你的授权</span>
            </div>
            <button type="button" className="btn btn--alert btn--sm" onClick={() => onOpenApproval(pendingApproval.id)}>
              去处理
            </button>
          </div>
        )}

        <div className="seg-tabs" role="tablist" aria-label="项目详情分类" style={{ ['--seg' as string]: tabIndex }}>
          <span className="seg-tabs__thumb" aria-hidden="true" />
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`seg-tabs__btn ${tab === item.id ? 'is-active' : ''}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              {item.id === 'files' && project.files.length > 0 && <small>{project.files.length}</small>}
              {item.id === 'commits' && <small>{project.commits.length}</small>}
            </button>
          ))}
        </div>

        {tab === 'overview' && (
          <div className="detail-panel">
            {project.runSummary && (
              <div className={`detail-run detail-run--${runMeta.tone}`}>
                <div className="detail-run__top">
                  <span className="kicker">CURRENT TASK</span>
                  <span className="detail-run__pct">{runMeta.pct}%</span>
                </div>
                <h3>{project.runSummary}</h3>
                <p>{runMeta.text}</p>
                <div className="meter" aria-hidden="true">
                  <span style={{ width: `${runMeta.pct}%` }} />
                </div>
              </div>
            )}

            <div className="detail-stats">
              <div>
                <span>变更文件</span>
                <b>{project.changed}</b>
              </div>
              <div>
                <span>新增 / 删除</span>
                <b className="detail-stats__delta">
                  {clean ? (
                    <small>干净</small>
                  ) : (
                    <>
                      <em className="delta-add">+{project.additions}</em>
                      <em className="delta-del">−{project.deletions}</em>
                    </>
                  )}
                </b>
              </div>
              <div>
                <span>回归测试</span>
                <b className={project.testsTotal > 0 && project.testsPassed < project.testsTotal ? 'is-bad' : ''}>
                  {project.testsTotal > 0 ? (
                    <>
                      {project.testsPassed}
                      <small>/{project.testsTotal}</small>
                    </>
                  ) : (
                    <small>未配置</small>
                  )}
                </b>
              </div>
            </div>

            <div className="detail-list-head">
              <span className="kicker">RECENT COMMITS</span>
              <button type="button" className="text-link" onClick={() => setTab('commits')}>
                全部提交
                <ChevronRight size={13} strokeWidth={2.3} />
              </button>
            </div>
            <div className="commit-list">
              {project.commits.slice(0, 3).map((commit) => (
                <div className="commit-row" key={commit.hash}>
                  <span className="commit-row__hash">{commit.hash}</span>
                  <div className="commit-row__body">
                    <span className="commit-row__msg">{commit.message}</span>
                    <span className="commit-row__meta">
                      {commit.author} · {commit.time}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'files' && (
          <div className="detail-panel">
            {project.files.length === 0 ? (
              <div className="detail-empty">
                <span className="detail-empty__icon">
                  <CircleCheck size={22} strokeWidth={2} />
                </span>
                <h3>工作区是干净的</h3>
                <p>{project.name} 当前没有未提交的改动。</p>
              </div>
            ) : (
              <>
                <div className="detail-files">
                  {project.files.map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      className="detail-file"
                      disabled={!project.diffId}
                      onClick={() => project.diffId && onOpenDiff(project.diffId)}
                    >
                      <span className={`fstat fstat--${file.status}`}>{file.status}</span>
                      <span className="detail-file__path">{file.path}</span>
                      <span className="detail-file__deltas">
                        <b className="delta-add">+{file.additions}</b>
                        <b className="delta-del">−{file.deletions}</b>
                      </span>
                      <ChevronRight size={15} strokeWidth={2} />
                    </button>
                  ))}
                </div>
                <p className="detail-hint">点击任意文件，查看 CodeBuddy 生成的逐行 Diff。</p>
              </>
            )}
          </div>
        )}

        {tab === 'commits' && (
          <div className="detail-panel">
            <div className="commit-list commit-list--full">
              {project.commits.map((commit) => (
                <div className="commit-row" key={commit.hash}>
                  <span className="commit-row__hash">{commit.hash}</span>
                  <div className="commit-row__body">
                    <span className="commit-row__msg">{commit.message}</span>
                    <span className="commit-row__meta">
                      {commit.author} · {commit.time}
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <p className="detail-hint">提交由 CodeBuddy 在本地生成，推送前会先请求你的授权。</p>
          </div>
        )}
      </div>
    </div>
  )
}

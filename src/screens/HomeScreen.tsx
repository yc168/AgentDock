import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  GitBranch,
  Mic,
} from 'lucide-react'
import { BrandMark, ProjectMark, Stagger } from '../components/ui'
import { headerDate } from '../data'
import type { BuddyApi } from '../hooks/useBuddy'
import type { Project, RunStep } from '../types'

interface HomeScreenProps {
  api: BuddyApi
  onOpenChat: (projectId?: string, prompt?: string) => void
  onOpenInbox: () => void
  onOpenProjects: () => void
  onOpenProject: (projectId: string) => void
  onOpenApproval: (approvalId: string) => void
  onOpenVoice: () => void
  onOpenMe: () => void
}

const HERO_COPY: Record<
  'waiting' | 'pushing' | 'done' | 'rejected',
  { first: string; second: string; tone: string; pill: string }
> = {
  waiting: { first: '两个任务在跑，', second: '一个等你拍板。', tone: 'is-alert', pill: '等待授权' },
  pushing: { first: '审批已放行，', second: '正在同步远端。', tone: 'is-signal', pill: '执行中' },
  done: { first: '两个任务在跑，', second: '一个已经闭环。', tone: 'is-signal', pill: '已完成' },
  rejected: { first: '推送已拒绝，', second: '改动留在本地。', tone: 'is-muted', pill: '已暂停' },
}

function buildRunSteps(phase: 'waiting' | 'pushing' | 'done' | 'rejected'): RunStep[] {
  const last: RunStep =
    phase === 'waiting'
      ? { label: '提交并推送', meta: '等待你的批准', state: 'wait' }
      : phase === 'pushing'
        ? { label: '提交并推送', meta: '正在同步远端…', state: 'active' }
        : phase === 'done'
          ? { label: '提交并推送', meta: 'a1f3c2e → origin/feat/idempotent-callbacks', state: 'done' }
          : { label: '提交并推送', meta: '已拒绝 · 分支保留在本地', state: 'failed' }

  return [
    { label: '分析回调链路', meta: '读取 6 个文件 · 定位重复入账', state: 'done' },
    { label: '实现幂等键与去重表', meta: '修改 4 个文件 · +86 −24', state: 'done' },
    { label: '回归测试', meta: '18 / 18 通过 · 12.4s', state: 'done' },
    last,
  ]
}

function ProjectMiniCard({ project, onOpen }: { project: Project; onOpen: () => void }) {
  const clean = project.changed === 0
  return (
    <button type="button" className={`pcard ${project.status === 'active' ? 'pcard--active' : ''}`} onClick={onOpen}>
      <div className="pcard__top">
        <ProjectMark project={project} size="md" />
        <span className={`pcard__state pcard__state--${project.status}`}>
          {project.status === 'active' ? '运行中' : project.status === 'attention' ? '有失败' : clean ? '干净' : '空闲'}
        </span>
      </div>
      <div className="pcard__name">{project.name}</div>
      <div className="pcard__branch">
        <GitBranch size={11} strokeWidth={2} />
        <span>{project.branch}</span>
      </div>
      <div className="pcard__stats">
        {clean ? (
          <span className="pcard__clean">无未提交改动</span>
        ) : (
          <>
            <span className="delta-add">+{project.additions}</span>
            <span className="delta-del">−{project.deletions}</span>
            <span className="pcard__tests">
              {project.testsTotal > 0 ? `${project.testsPassed}/${project.testsTotal}` : '—'}
            </span>
          </>
        )}
      </div>
    </button>
  )
}

export function HomeScreen({
  api,
  onOpenChat,
  onOpenInbox,
  onOpenProjects,
  onOpenProject,
  onOpenApproval,
  onOpenVoice,
  onOpenMe,
}: HomeScreenProps) {
  const { projects, approvals, pushPhase, notices } = api
  const mainApproval = approvals.find((item) => item.id === 'apr-push')
  const copy = HERO_COPY[pushPhase]
  const steps = buildRunSteps(pushPhase)
  const progress = pushPhase === 'done' ? 100 : pushPhase === 'pushing' ? 92 : 82
  const ledger = projects.find((item) => item.id === 'ledger-core')
  const elapsed = pushPhase === 'done' ? '04:21' : pushPhase === 'rejected' ? '04:05' : '04:12'

  return (
    <div className="screen home-screen">
      <Stagger delay={0}>
        <header className="home-top">
          <div className="brand">
            <BrandMark size={36} />
            <div className="brand__text">
              <span className="brand__name">AgentDock</span>
              <span className="brand__sub">COMMAND DECK</span>
            </div>
          </div>
          <div className="home-top__right">
            <span className="node-pill">
              <i className="pulse-dot" />
              Studio · 在线
            </span>
            <button type="button" className="avatar" aria-label="打开我的页面" onClick={onOpenMe}>
              澈
            </button>
          </div>
        </header>
      </Stagger>

      <Stagger delay={50}>
        <div className="dateline">
          <span>{headerDate()}</span>
          <i />
          <span>SHANGHAI</span>
        </div>
        <h1 className="hero-title">
          {copy.first}
          <br />
          <span className={copy.tone}>{copy.second}</span>
        </h1>
      </Stagger>

      <Stagger delay={100}>
        <div className="command-bar">
          <button type="button" className="command-bar__main" onClick={() => onOpenChat('checkout-api')}>
            <span className="command-bar__prompt">&gt;</span>
            <span className="command-bar__placeholder">让 CodeBuddy 做点什么…</span>
            <span className="command-bar__target">checkout-api</span>
          </button>
          <button type="button" className="command-bar__mic" aria-label="打开语音指令" onClick={onOpenVoice}>
            <Mic size={18} strokeWidth={2.2} />
          </button>
        </div>
      </Stagger>

      <Stagger delay={150}>
        <article className={`run-card run-card--${pushPhase}`}>
          <div className="run-card__glow" aria-hidden="true" />
          <div className="run-card__top">
            <span className={`run-pill run-pill--${pushPhase}`}>
              <i className={pushPhase === 'done' ? 'static-dot' : 'pulse-dot'} />
              {copy.pill}
            </span>
            <span className="run-elapsed">ELAPSED {elapsed}</span>
          </div>

          <div className="run-card__project">
            <ProjectMark project={projects[0]} size="sm" />
            <span className="run-card__repo">acme/checkout-api</span>
            <span className="run-card__sep">/</span>
            <span className="run-card__branch">feat/idempotent-callbacks</span>
          </div>
          <h2 className="run-title">为支付回调补上幂等校验</h2>

          <div className="run-progress" aria-hidden="true">
            <span style={{ width: `${progress}%` }} />
          </div>

          <ol className="run-steps">
            {steps.map((step) => (
              <li key={step.label} className={`run-step run-step--${step.state}`}>
                <span className="run-step__marker" aria-hidden="true">
                  {step.state === 'done' && (
                    <svg viewBox="0 0 12 12" width="10" height="10">
                      <path d="M2.2 6.4 4.9 9l4.9-5.6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                  {step.state === 'failed' && (
                    <svg viewBox="0 0 12 12" width="9" height="9">
                      <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                  )}
                </span>
                <div className="run-step__body">
                  <span className="run-step__label">{step.label}</span>
                  <span className="run-step__meta">{step.meta}</span>
                </div>
                <span className="run-step__index">
                  {step.state === 'done' ? 'DONE' : step.state === 'active' ? 'RUN' : step.state === 'failed' ? 'STOP' : 'HOLD'}
                </span>
              </li>
            ))}
          </ol>

          <div className="run-card__actions">
            {pushPhase === 'waiting' && mainApproval && (
              <>
                <button type="button" className="btn btn--alert" onClick={() => onOpenApproval(mainApproval.id)}>
                  处理审批
                  <ArrowUpRight size={17} strokeWidth={2.4} />
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => onOpenChat('checkout-api')}>
                  查看对话
                </button>
              </>
            )}
            {pushPhase === 'pushing' && (
              <>
                <button type="button" className="btn btn--signal" disabled>
                  <span className="btn-spinner" aria-hidden="true" />
                  正在推送…
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => onOpenChat('checkout-api')}>
                  查看对话
                </button>
              </>
            )}
            {pushPhase === 'done' && (
              <>
                <button type="button" className="btn btn--signal" onClick={() => onOpenChat('checkout-api')}>
                  查看总结
                  <ArrowRight size={17} strokeWidth={2.4} />
                </button>
                <button type="button" className="btn btn--ghost" onClick={onOpenInbox}>
                  活动记录
                </button>
              </>
            )}
            {pushPhase === 'rejected' && (
              <>
                <button type="button" className="btn btn--paper" onClick={() => onOpenChat('checkout-api')}>
                  查看对话
                </button>
                <button type="button" className="btn btn--ghost" onClick={onOpenInbox}>
                  活动记录
                </button>
              </>
            )}
          </div>
        </article>
      </Stagger>

      {ledger && (
        <Stagger delay={200}>
          <button type="button" className="subrun" onClick={() => onOpenChat('ledger-core')}>
            <ProjectMark project={ledger} size="md" />
            <span className="subrun__body">
              <span className="subrun__title">
                ledger-core
                <i className="subrun__live">
                  <span className="pulse-dot" />
                  运行中
                </i>
              </span>
              <span className="subrun__task">修复对账精度偏差 · 迁移负数舍入策略</span>
              <span className="subrun__meter" aria-hidden="true">
                <i style={{ width: `${ledger.runProgress ?? 40}%` }} />
              </span>
            </span>
            <span className="subrun__aside">
              <span className="subrun__pct">{ledger.runProgress ?? 40}%</span>
              <ChevronRight size={16} strokeWidth={2} />
            </span>
          </button>
        </Stagger>
      )}

      <Stagger delay={250}>
        <div className="section-head">
          <div>
            <span className="kicker">WORKSPACES / {String(projects.length).padStart(2, '0')}</span>
            <h2>最近项目</h2>
          </div>
          <button type="button" className="text-link" onClick={onOpenProjects}>
            全部项目
            <ArrowRight size={14} strokeWidth={2.2} />
          </button>
        </div>
      </Stagger>

      <Stagger delay={290}>
        <div className="hscroll home-projects" aria-label="最近项目">
          {projects.map((project) => (
            <ProjectMiniCard key={project.id} project={project} onOpen={() => onOpenProject(project.id)} />
          ))}
        </div>
      </Stagger>

      <Stagger delay={340}>
        <div className="section-head section-head--feed">
          <div>
            <span className="kicker">ACTIVITY</span>
            <h2>刚刚发生</h2>
          </div>
          <button type="button" className="text-link" onClick={onOpenInbox}>
            收件箱
            <ArrowRight size={14} strokeWidth={2.2} />
          </button>
        </div>
        <div className="feed">
          {notices.slice(0, 3).map((notice) => (
            <button
              key={notice.id}
              type="button"
              className="feed-item"
              onClick={() => {
                if (notice.projectId) onOpenChat(notice.projectId)
                else onOpenInbox()
              }}
            >
              <span className={`feed-item__dot feed-item__dot--${notice.type}`} aria-hidden="true" />
              <span className="feed-item__body">
                <span className="feed-item__title">{notice.title}</span>
                <span className="feed-item__text">{notice.body}</span>
              </span>
              <span className="feed-item__time">{notice.time}</span>
            </button>
          ))}
        </div>
      </Stagger>
    </div>
  )
}

import { useMemo, useState } from 'react'
import { ArrowRight, CheckCheck, CircleAlert, CircleCheck, Info, Loader2, Radio } from 'lucide-react'
import { ProjectMark, Stagger } from '../../components/ui'
import { clockOf, firstLine, relativeOf } from '../format'
import type { LiveNotice } from '../types'
import type { LiveApi } from '../useLive'

type Filter = 'all' | 'done' | 'error'

function iconFor(type: LiveNotice['type']) {
  if (type === 'done') return CircleCheck
  if (type === 'error') return CircleAlert
  return Info
}

export function LiveInbox({ api, onOpenChat }: { api: LiveApi; onOpenChat: (projectId: string) => void }) {
  const [filter, setFilter] = useState<Filter>('all')

  const visible = useMemo(
    () =>
      api.notices.filter((notice) => {
        if (filter === 'all') return true
        if (filter === 'done') return notice.type === 'done'
        return notice.type === 'error'
      }),
    [api.notices, filter],
  )

  const runningProjects = api.projects.filter((project) => api.busyByProject[project.id])

  return (
    <div className="screen inbox-screen">
      <Stagger delay={0}>
        <header className="page-head">
          <div>
            <span className="kicker">INBOX / NODE SIGNALS</span>
            <h1>收件箱</h1>
          </div>
          <button
            type="button"
            className="text-link text-link--button"
            onClick={() => {
              api.markAllRead()
              api.showToast('全部标记为已读')
            }}
            disabled={api.unreadNotices === 0}
          >
            <CheckCheck size={15} strokeWidth={2.2} />
            全部已读
          </button>
        </header>
      </Stagger>

      <Stagger delay={60}>
        <div className="section-head section-head--tight">
          <div>
            <span className="kicker kicker--alert">LIVE NOW</span>
            <h2>
              正在执行
              {runningProjects.length > 0 && <span className="count-badge count-badge--alert">{runningProjects.length}</span>}
            </h2>
          </div>
        </div>
      </Stagger>

      {runningProjects.length > 0 ? (
        <div className="inbox-approvals">
          {runningProjects.map((project, index) => {
            const thread = api.threads[project.id]
            const last = thread?.messages[thread.messages.length - 1]
            const text = (last?.blocks ?? []).filter((block) => block.kind === 'text').map((block) => block.text ?? '').join(' ')
            return (
              <Stagger key={project.id} delay={90 + index * 50}>
                <article className="inbox-approval live-running">
                  <div className="inbox-approval__top">
                    <span className="inbox-approval__icon">
                      <Loader2 size={19} className="spin" strokeWidth={2.1} />
                    </span>
                    <div className="inbox-approval__heading">
                      <span className="kicker kicker--alert">REAL CLI · RUNNING</span>
                      <h3>{project.name}</h3>
                    </div>
                    <span className="risk-chip risk-chip--low">
                      <Radio size={11} strokeWidth={2.4} />
                      执行中
                    </span>
                  </div>
                  <div className="inbox-approval__project">
                    <ProjectMark project={project} size="sm" />
                    <span className="inbox-approval__repo">{project.repo}</span>
                    <span className="inbox-approval__branch">{project.branch}</span>
                  </div>
                  <p className="inbox-approval__reason">{firstLine(text || '正在读取项目上下文…', 160)}</p>
                  <div className="inbox-approval__foot">
                    <span className="inbox-approval__safety">结果会实时回到对话里</span>
                    <button type="button" className="btn btn--signal btn--sm" onClick={() => onOpenChat(project.id)}>
                      查看实时输出
                      <ArrowRight size={15} strokeWidth={2.4} />
                    </button>
                  </div>
                </article>
              </Stagger>
            )
          })}
        </div>
      ) : (
        <Stagger delay={90}>
          <div className="approval-clear">
            <span className="approval-clear__icon">
              <CheckCheck size={20} strokeWidth={2.2} />
            </span>
            <div>
              <h3>现在没有任务在跑</h3>
              <p>从项目或对话里发一条指令，真实的执行进度会出现在这里。</p>
            </div>
          </div>
        </Stagger>
      )}

      <Stagger delay={160}>
        <div className="section-head section-head--feed">
          <div>
            <span className="kicker">RECEIPTS</span>
            <h2>
              执行回执
              {api.unreadNotices > 0 && <span className="count-badge">{api.unreadNotices}</span>}
            </h2>
          </div>
        </div>
      </Stagger>

      <Stagger delay={190}>
        <div className="chip-row" role="tablist" aria-label="回执筛选">
          {(
            [
              { id: 'all', label: '全部' },
              { id: 'done', label: '完成' },
              { id: 'error', label: '失败' },
            ] as { id: Filter; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              className={`filter-chip ${filter === item.id ? 'is-active' : ''}`}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </Stagger>

      <div className="notice-list">
        {visible.map((notice, index) => {
          const Icon = iconFor(notice.type)
          return (
            <Stagger key={notice.id} delay={220 + index * 40}>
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
                    <span className="notice-item__time">{relativeOf(notice.at)}</span>
                  </span>
                  <span className="notice-item__text">{notice.body}</span>
                  <span className="live-notice__meta">{clockOf(notice.at)}</span>
                </span>
                {!notice.read && (
                  <>
                    <i className="notice-item__unread" aria-hidden="true" />
                    <span className="sr-only">未读</span>
                  </>
                )}
              </button>
            </Stagger>
          )
        })}
      </div>

      {visible.length === 0 && (
        <div className="empty-state">
          <span className="empty-state__icon">
            <Radio size={22} strokeWidth={1.8} />
          </span>
          <h3>还没有回执</h3>
          <p>每一轮真实执行结束后，这里会留下完成或失败的记录。</p>
        </div>
      )}

      <p className="screen-footnote">
        <span>{api.node?.host ?? 'NODE'}</span>
        回执只保存在节点内存中，重启节点后会清空
      </p>
    </div>
  )
}

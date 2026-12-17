import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileDiff,
  FolderX,
  GitBranch,
  MessageSquareText,
  Star,
} from 'lucide-react'
import { ProjectMark } from '../../components/ui'
import { DiffSheet } from '../../components/DiffSheet'
import { copyToClipboard } from '../../clipboard'
import { relativeOf } from '../format'
import type { LiveProject } from '../types'
import type { LiveApi } from '../useLive'

type DetailTab = 'overview' | 'files' | 'sessions'

const TABS: { id: DetailTab; label: string }[] = [
  { id: 'overview', label: '概览' },
  { id: 'files', label: '文件' },
  { id: 'sessions', label: '会话' },
]

/**
 * 真实模式的项目详情：沿用演示模式的信息结构（Hero / 路径 / 动作 / 分段页），
 * 数据换成节点的真实项目、Diff 与历史会话。
 */
export function LiveProjectDetail({
  project,
  api,
  onClose,
  onOpenChat,
}: {
  project: LiveProject
  api: LiveApi
  onClose: () => void
  onOpenChat: (sessionId?: string) => void
}) {
  const [tab, setTab] = useState<DetailTab>('overview')
  const [diffOpen, setDiffOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [noteDraft, setNoteDraft] = useState(project.note ?? '')
  const [savingNote, setSavingNote] = useState(false)
  const [favoriteBusy, setFavoriteBusy] = useState(false)
  const diff = api.diffsByProject[project.id]
  const sessions = api.sessionsByProject[project.id] ?? []
  const running = Boolean(api.busyByProject[project.id])
  const exists = project.exists !== false
  const files = diff?.files ?? []

  useEffect(() => {
    api.requestProjectDiff(project.id)
    api.requestSessions(project.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id])

  useEffect(() => {
    const onBack = (event: Event) => {
      event.preventDefault()
      if (diffOpen) setDiffOpen(false)
      else onClose()
    }
    window.addEventListener('cb-back', onBack)
    return () => window.removeEventListener('cb-back', onBack)
  }, [diffOpen, onClose])

  const copyPath = () => {
    void copyToClipboard(project.path).then((ok) => {
      setCopied(ok)
      api.showToast(ok ? '项目路径已复制' : '复制失败，请检查剪贴板权限', ok ? 'success' : 'warn')
      if (ok) window.setTimeout(() => setCopied(false), 1600)
    })
  }

  const toggleFavorite = () => {
    if (favoriteBusy) return
    setFavoriteBusy(true)
    api.haptic(6)
    api.setProjectFavorite(project.id, !project.favorite).then((ok) => {
      setFavoriteBusy(false)
      if (ok) api.showToast(project.favorite ? '已取消收藏' : '已收藏并置顶', 'success')
    })
  }

  const saveNote = () => {
    if (savingNote) return
    setSavingNote(true)
    api.setProjectNote(project.id, noteDraft).then((ok) => {
      setSavingNote(false)
      if (ok) api.showToast(noteDraft.trim() ? '备注已保存' : '备注已清空', 'success')
    })
  }

  const status = running
    ? { label: '运行中', tone: 'active' }
    : !exists
      ? { label: '目录不存在', tone: 'attention' }
      : { label: '空闲', tone: 'idle' }

  return (
    <div className="detail-overlay" role="dialog" aria-modal="true" aria-label={`${project.name} 项目详情`}>
      <div className="detail-scroll">
        <header className="detail-top">
          <button type="button" className="icon-btn" aria-label="返回空间列表" onClick={onClose}>
            <ChevronLeft size={20} strokeWidth={2.2} />
          </button>
          <span className="detail-top__title">项目详情</span>
          <button
            type="button"
            className={`star-btn star-btn--boxed ${project.favorite ? 'is-on' : ''}`}
            aria-label={project.favorite ? '取消收藏' : '收藏项目'}
            aria-pressed={Boolean(project.favorite)}
            disabled={favoriteBusy}
            onClick={toggleFavorite}
          >
            <Star size={17} strokeWidth={1.9} fill={project.favorite ? 'currentColor' : 'none'} />
          </button>
        </header>

        <section className="detail-hero">
          <ProjectMark project={project} size="lg" />
          <div className="detail-hero__id">
            <h1>{project.name}</h1>
            <p>
              {project.group ? `${project.group} · ` : ''}
              {project.repo}
            </p>
          </div>
          <span className={`state-chip state-chip--${status.tone}`}>
            {(running || !exists) && <i className={`pulse-dot ${exists ? '' : 'is-alert'}`} />}
            {status.label}
          </span>
        </section>

        <div className="detail-meta">
          {project.branch && project.branch !== '—' && (
            <span className="branch-chip branch-chip--lg">
              <GitBranch size={13} strokeWidth={2.2} />
              {project.branch}
            </span>
          )}
          <span className="detail-lang">{project.sessionCount ?? sessions.length} 个会话</span>
          <span className="detail-lang">{relativeOf(project.lastActive)}</span>
        </div>

        <button type="button" className="detail-path" onClick={copyPath} aria-label="复制项目路径">
          <span className="detail-path__prompt">~/</span>
          <span className="detail-path__text">{project.path}</span>
          {copied ? <Check size={14} strokeWidth={2.4} /> : <Copy size={14} strokeWidth={2} />}
        </button>

        {!exists && (
          <div className="detail-callout">
            <span className="detail-callout__icon">
              <FolderX size={18} strokeWidth={2.1} />
            </span>
            <div className="detail-callout__text">
              <b>目录不存在</b>
              <span>空间记录还在，但本地目录已被删除或移动，不能进入对话。</span>
            </div>
          </div>
        )}

        <div className="detail-actions">
          <button type="button" className="btn btn--signal" disabled={!exists} onClick={() => onOpenChat()}>
            <MessageSquareText size={17} strokeWidth={2.2} />
            继续对话
            <ArrowRight size={16} strokeWidth={2.4} />
          </button>
          <button
            type="button"
            className="btn btn--outline"
            onClick={() => {
              api.requestProjectDiff(project.id)
              setDiffOpen(true)
            }}
          >
            <FileDiff size={16} strokeWidth={2.1} />
            改动
          </button>
        </div>

        <div className="seg-tabs" role="tablist" aria-label="项目详情分类" style={{ ['--seg' as string]: TABS.findIndex((item) => item.id === tab) }}>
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
              {item.id === 'files' && files.length > 0 && <small>{files.length}</small>}
              {item.id === 'sessions' && sessions.length > 0 && <small>{sessions.length}</small>}
            </button>
          ))}
        </div>

        {tab === 'overview' && (
          <div className="detail-panel">
            <div className="detail-stats">
              <div>
                <span>变更文件</span>
                <b>{project.changed}</b>
              </div>
              <div>
                <span>可读会话</span>
                <b>{sessions.length}</b>
              </div>
              <div>
                <span>最近活动</span>
                <b className="detail-stats__delta">
                  <small>{relativeOf(project.lastActive)}</small>
                </b>
              </div>
            </div>

            <label className="space-note-field">
              <span>空间备注（最多 80 字）</span>
              <input
                type="text"
                value={noteDraft}
                maxLength={80}
                placeholder="例如：岑科后端 / 只改测试分支"
                aria-label="空间备注"
                autoComplete="off"
                disabled={savingNote}
                onChange={(event) => setNoteDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    saveNote()
                  }
                }}
              />
            </label>
            <div className="space-note-actions">
              <button type="button" className="btn btn--signal btn--sm" disabled={savingNote} onClick={saveNote}>
                {savingNote ? '保存中…' : '保存备注'}
              </button>
              {(project.note || noteDraft) && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={savingNote}
                  onClick={() => {
                    setNoteDraft('')
                    if (savingNote) return
                    setSavingNote(true)
                    api.setProjectNote(project.id, '').then((ok) => {
                      setSavingNote(false)
                      if (ok) api.showToast('备注已清空', 'success')
                    })
                  }}
                >
                  清空
                </button>
              )}
            </div>

            <div className="detail-list-head">
              <span className="kicker">RECENT SESSIONS</span>
              <button type="button" className="text-link" onClick={() => setTab('sessions')}>
                全部会话
                <ChevronRight size={13} strokeWidth={2.3} />
              </button>
            </div>
            <div className="commit-list">
              {sessions.slice(0, 3).map((session) => (
                <button key={session.sessionId} type="button" className="commit-row" onClick={() => onOpenChat(session.sessionId)}>
                  <span className="commit-row__hash">{session.sessionId.slice(0, 6)}</span>
                  <div className="commit-row__body">
                    <span className="commit-row__msg">{session.title}</span>
                    <span className="commit-row__meta">
                      {relativeOf(session.updatedAt)}
                      {session.truncated ? ' · 记录较长' : ''}
                    </span>
                  </div>
                </button>
              ))}
              {sessions.length === 0 && <p className="detail-hint">这个空间还没有可读取的历史会话。</p>}
            </div>
          </div>
        )}

        {tab === 'files' && (
          <div className="detail-panel">
            {diff?.loading && files.length === 0 ? (
              <p className="detail-hint">正在读取工作区改动…</p>
            ) : diff?.error ? (
              <p className="detail-hint is-bad">{diff.error}</p>
            ) : files.length === 0 ? (
              <div className="detail-empty">
                <span className="detail-empty__icon">
                  <Check size={22} strokeWidth={2} />
                </span>
                <h3>工作区是干净的</h3>
                <p>{project.name} 当前没有未提交的改动。</p>
              </div>
            ) : (
              <>
                <div className="detail-files">
                  {files.map((file) => (
                    <button key={file.path} type="button" className="detail-file" onClick={() => setDiffOpen(true)}>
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
                <p className="detail-hint">
                  点击任意文件查看逐行 Diff{diff?.truncated ? '（改动较大，仅显示部分文件）' : ''}。
                </p>
              </>
            )}
          </div>
        )}

        {tab === 'sessions' && (
          <div className="detail-panel">
            {sessions.length === 0 ? (
              <div className="detail-empty">
                <span className="detail-empty__icon">
                  <MessageSquareText size={22} strokeWidth={2} />
                </span>
                <h3>还没有历史会话</h3>
                <p>在这个空间里开始一轮对话后，节点会保存可继续的会话记录。</p>
              </div>
            ) : (
              <div className="commit-list commit-list--full">
                {sessions.map((session) => (
                  <button key={session.sessionId} type="button" className="commit-row" onClick={() => onOpenChat(session.sessionId)}>
                    <span className="commit-row__hash">{session.sessionId.slice(0, 6)}</span>
                    <div className="commit-row__body">
                      <span className="commit-row__msg">{session.title}</span>
                      <span className="commit-row__meta">
                        {relativeOf(session.updatedAt)}
                        {session.truncated ? ' · 记录较长' : ''} · 点击继续
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <DiffSheet
        open={diffOpen}
        files={diff?.files ?? null}
        loading={diff?.loading}
        error={diff?.error}
        truncated={diff?.truncated}
        hint="只读预览 · git diff HEAD + 未跟踪文件"
        onClose={() => setDiffOpen(false)}
      />
    </div>
  )
}

import { useMemo, useState } from 'react'
import { Check, ChevronDown, FolderOpen, FolderX, GitBranch, Info, PencilLine, RefreshCw, Search, Star, Terminal, X } from 'lucide-react'
import { ProjectMark, Sheet, SheetClose, Stagger } from '../../components/ui'
import type { LiveProject } from '../types'
import { relativeOf } from '../format'
import type { LiveApi } from '../useLive'
import { LiveProjectDetail } from './LiveProjectDetail'

type FilterId = 'all' | 'active' | 'favorite' | 'changed' | 'noted'

const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'active', label: '运行中' },
  { id: 'favorite', label: '收藏' },
  { id: 'changed', label: '有变更' },
  { id: 'noted', label: '有备注' },
]

function groupOf(project: LiveProject): string {
  return project.group || '其它空间'
}

function SpaceCard({
  project,
  running,
  favoriteBusy,
  onOpen,
  onInfo,
  onToggleFavorite,
  onEditNote,
}: {
  project: LiveProject
  running: boolean
  favoriteBusy: boolean
  onOpen: () => void
  onInfo: () => void
  onToggleFavorite: () => void
  onEditNote: () => void
}) {
  const exists = project.exists !== false
  const total = project.sessionCount ?? 0

  return (
    <article className={`space-card ${running ? 'is-running' : ''} ${exists ? '' : 'is-missing'}`}>
      <button
        type="button"
        className="space-card__hit"
        aria-label={exists ? `在对话中打开 ${project.name}` : `${project.name} 目录不存在`}
        disabled={!exists}
        onClick={onOpen}
      />
      <div className="space-card__main">
        <ProjectMark project={project} size="md" />
        <div className="space-card__body">
          <div className="space-card__title">
            <h3>{project.name}</h3>
            {project.note && (
              <span className="space-card__note" title={`备注：${project.note}`}>
                {project.note}
              </span>
            )}
          </div>
          <p className={`space-card__path ${exists ? '' : 'is-missing'}`}>{project.path}</p>
          <div className="space-card__meta">
            {!exists && (
              <span className="space-chip space-chip--missing">
                <FolderX size={11} strokeWidth={2.1} />
                目录不存在
              </span>
            )}
            {exists && running && (
              <span className="space-chip space-chip--run">
                <i className="pulse-dot" />
                运行中
              </span>
            )}
            {exists && project.branch && project.branch !== '—' && (
              <span className="space-chip">
                <GitBranch size={11} strokeWidth={2.1} />
                {project.branch}
              </span>
            )}
            {exists && project.changed > 0 && (
              <span className="space-chip space-chip--warn">{project.changed} 个变更</span>
            )}
            <span className="space-card__stat">{total > 0 ? `${total} 个会话` : '暂无会话'}</span>
            <span className="space-card__time">{relativeOf(project.lastActive)}</span>
          </div>
        </div>
        <div className="space-card__side">
          <button
            type="button"
            className="space-card__fav"
            aria-label={`查看 ${project.name} 的详情`}
            title="项目详情"
            onClick={onInfo}
          >
            <Info size={15} strokeWidth={2} />
          </button>
          <button
            type="button"
            className={`space-card__fav ${project.favorite ? 'is-on' : ''}`}
            aria-label={project.favorite ? `取消收藏 ${project.name}` : `收藏 ${project.name} 并置顶`}
            aria-pressed={Boolean(project.favorite)}
            title={project.favorite ? '取消收藏' : '收藏并置顶'}
            disabled={favoriteBusy}
            onClick={onToggleFavorite}
          >
            <Star size={15} strokeWidth={2} fill={project.favorite ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            className="space-card__edit"
            aria-label={project.note ? `修改 ${project.name} 的备注` : `给 ${project.name} 添加备注`}
            onClick={onEditNote}
          >
            <PencilLine size={15} strokeWidth={2} />
          </button>
        </div>
      </div>
    </article>
  )
}

export function LiveProjects({
  api,
  onOpenProject,
  onOpenPair,
}: {
  api: LiveApi
  onOpenProject: (projectId: string, sessionId?: string) => void
  onOpenPair: () => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<FilterId>('all')
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [editing, setEditing] = useState<LiveProject | null>(null)
  const [detail, setDetail] = useState<LiveProject | null>(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const [favoriteBusyId, setFavoriteBusyId] = useState<string | null>(null)

  const counts = useMemo(
    () => ({
      all: api.projects.length,
      active: api.projects.filter((project) => api.busyByProject[project.id]).length,
      favorite: api.projects.filter((project) => Boolean(project.favorite)).length,
      changed: api.projects.filter((project) => project.changed > 0).length,
      noted: api.projects.filter((project) => Boolean(project.note)).length,
    }),
    [api.busyByProject, api.projects],
  )

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return api.projects.filter((project) => {
      if (filter === 'active' && !api.busyByProject[project.id]) return false
      if (filter === 'favorite' && !project.favorite) return false
      if (filter === 'changed' && project.changed === 0) return false
      if (filter === 'noted' && !project.note) return false
      if (!keyword) return true
      return [project.name, project.repo, project.branch, project.path, project.group ?? '', project.note ?? '']
        .join(' ')
        .toLowerCase()
        .includes(keyword)
    })
  }, [api.busyByProject, api.projects, filter, query])

  const groups = useMemo(() => {
    const map = new Map<string, LiveProject[]>()
    const favorites: LiveProject[] = []
    for (const project of visible) {
      if (project.favorite) {
        favorites.push(project)
        continue
      }
      const group = groupOf(project)
      if (!map.has(group)) map.set(group, [])
      map.get(group)!.push(project)
    }
    const result: Array<{ name: string; items: LiveProject[]; favorite: boolean }> = []
    if (favorites.length) result.push({ name: '收藏', items: favorites, favorite: true })
    for (const [name, items] of map) result.push({ name, items, favorite: false })
    return result
  }, [visible])

  const toggleFavorite = (project: LiveProject) => {
    if (favoriteBusyId) return
    const next = !project.favorite
    api.haptic(6)
    setFavoriteBusyId(project.id)
    api.setProjectFavorite(project.id, next).then((ok) => {
      setFavoriteBusyId(null)
      if (ok) api.showToast(next ? '已收藏并置顶' : '已取消收藏', 'success')
    })
  }

  const toggleGroup = (name: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const openNoteEditor = (project: LiveProject) => {
    api.haptic(6)
    setSavingNote(false)
    setEditing(project)
    setNoteDraft(project.note ?? '')
  }

  const persistNote = (value: string, cleared: boolean) => {
    if (!editing || savingNote) return
    setSavingNote(true)
    api.setProjectNote(editing.id, value).then((ok) => {
      setSavingNote(false)
      if (!ok) return
      setEditing(null)
      api.showToast(cleared ? '备注已清空' : '备注已保存', 'success')
    })
  }

  const saveNote = () => {
    if (!editing) return
    persistNote(noteDraft, !noteDraft.trim())
  }

  const clearNote = () => {
    if (!editing) return
    persistNote('', true)
  }

  return (
    <div className="screen projects-screen spaces-screen">
      <Stagger delay={0}>
        <header className="page-head">
          <div>
            <span className="kicker">SPACES / {String(api.projects.length).padStart(2, '0')}</span>
            <h1>工作空间</h1>
          </div>
          <button type="button" className="page-head__sync live-sync" onClick={api.refreshProjects}>
            <RefreshCw size={13} strokeWidth={2.2} />
            {api.status === 'online' ? '重新扫描' : '节点离线'}
          </button>
        </header>
      </Stagger>

      <Stagger delay={40}>
        <p className="spaces-intro">
          {counts.all} 个空间 · 来自当前 Agent 驱动（CodeBuddy / Codex / OpenCode）的工作区与会话，按项目分组；点铅笔可添加备注。
        </p>
      </Stagger>

      <Stagger delay={50}>
        <div className="search-box">
          <Search size={17} strokeWidth={2} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索空间、项目、路径或备注…"
            aria-label="搜索空间"
            enterKeyHint="search"
          />
          {query && (
            <button type="button" className="search-box__clear" aria-label="清空搜索" onClick={() => setQuery('')}>
              <X size={14} strokeWidth={2.4} />
            </button>
          )}
        </div>
      </Stagger>

      <Stagger delay={90}>
        <div className="chip-row" role="tablist" aria-label="空间筛选">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              className={`filter-chip ${filter === item.id ? 'is-active' : ''}`}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
              <span>{counts[item.id]}</span>
            </button>
          ))}
        </div>
      </Stagger>

      <div className="space-groups">
        {groups.map((group, index) => {
          const isCollapsed = collapsed.has(group.name)
          return (
            <Stagger key={group.name} delay={120 + index * 40}>
              <section className="space-group" aria-label={`${group.name} 项目`}>
                <button
                  type="button"
                  className="space-group__head"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleGroup(group.name)}
                >
                  <span className="space-group__chevron">
                    <ChevronDown size={14} strokeWidth={2.3} className={isCollapsed ? '' : 'is-open'} />
                  </span>
                  {group.favorite ? (
                    <Star size={15} strokeWidth={2} className="space-group__star" fill="currentColor" />
                  ) : (
                    <FolderOpen size={15} strokeWidth={2} />
                  )}
                  <strong>{group.name}</strong>
                  <span className="space-group__count">{String(group.items.length).padStart(2, '0')}</span>
                </button>
                {!isCollapsed && (
                  <div className="space-group__list">
                    {group.items.map((project) => (
                      <SpaceCard
                        key={project.id}
                        project={project}
                        running={Boolean(api.busyByProject[project.id])}
                        favoriteBusy={favoriteBusyId === project.id}
                        onToggleFavorite={() => toggleFavorite(project)}
                        onInfo={() => {
                          api.haptic(6)
                          setDetail(project)
                        }}
                        onOpen={() => {
                          if (project.exists === false) return
                          onOpenProject(project.id)
                        }}
                        onEditNote={() => openNoteEditor(project)}
                      />
                    ))}
                  </div>
                )}
              </section>
            </Stagger>
          )
        })}
      </div>

      {api.projects.length === 0 && (
        <div className="empty-state">
          <span className="empty-state__icon">
            <Terminal size={22} strokeWidth={1.8} />
          </span>
          <h3>还没有识别到空间</h3>
          <p>在电脑上用当前 Agent（CodeBuddy / Codex / OpenCode）打开一个项目，再回来重新扫描。也可以切换驱动或检查节点是否仍在运行。</p>
          <div className="live-empty__actions">
            <button type="button" className="btn btn--signal btn--sm" onClick={api.refreshProjects}>
              重新扫描
            </button>
            <button type="button" className="btn btn--outline btn--sm" onClick={onOpenPair}>
              连接信息
            </button>
          </div>
        </div>
      )}

      {api.projects.length > 0 && visible.length === 0 && (
        <div className="empty-state">
          <span className="empty-state__icon">
            <Search size={22} strokeWidth={1.8} />
          </span>
          <h3>没有找到匹配的空间</h3>
          <p>换个关键词，或者清除筛选条件再试试。</p>
          <button
            type="button"
            className="btn btn--outline btn--sm"
            onClick={() => {
              setQuery('')
              setFilter('all')
            }}
          >
            清除筛选
          </button>
        </div>
      )}

      <p className="screen-footnote">
        <span>{api.node?.host ?? 'DESKTOP NODE'}</span>
        空间按当前 Agent 驱动（CodeBuddy / Codex / OpenCode）扫描
      </p>

      {detail && (
        <LiveProjectDetail
          project={api.projects.find((item) => item.id === detail.id) ?? detail}
          api={api}
          onClose={() => setDetail(null)}
          onOpenChat={(sessionId) => {
            const projectId = detail.id
            setDetail(null)
            onOpenProject(projectId, sessionId)
          }}
        />
      )}

      <Sheet open={Boolean(editing)} onClose={() => setEditing(null)} title="空间备注">
        <div className="sheet__head">
          <div>
            <span className="kicker">SPACE NOTE</span>
            <h3>编辑备注</h3>
          </div>
          <SheetClose onClick={() => setEditing(null)} />
        </div>
        {editing && (
          <>
            <p className="live-confirm">
              备注会追加显示在 <b>{editing.name}</b> 后面，保存在桌面节点；重新配对或换手机也能看到。
            </p>
            <label className="space-note-field">
              <span>备注（最多 80 字）</span>
              <input
                type="text"
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    saveNote()
                  }
                }}
                maxLength={80}
                placeholder="例如：岑科后端 / 只改测试分支"
                aria-label="空间备注"
                autoComplete="off"
                disabled={savingNote}
              />
            </label>
            <div className="space-note-actions">
              <button type="button" className="btn btn--signal" onClick={saveNote} disabled={savingNote}>
                <Check size={15} strokeWidth={2.5} />
                {savingNote ? '保存中…' : '保存备注'}
              </button>
              {editing.note && (
                <button type="button" className="btn btn--ghost" onClick={clearNote} disabled={savingNote}>
                  清空备注
                </button>
              )}
              <button type="button" className="btn btn--ghost" onClick={() => setEditing(null)} disabled={savingNote}>
                取消
              </button>
            </div>
            <p className="sheet__foot">
              <code>{editing.path}</code>
            </p>
          </>
        )}
      </Sheet>
    </div>
  )
}

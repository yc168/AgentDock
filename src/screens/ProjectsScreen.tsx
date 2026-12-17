import { useMemo, useState } from 'react'
import { GitBranch, Search, Star, X } from 'lucide-react'
import { ProjectMark, Stagger } from '../components/ui'
import type { BuddyApi } from '../hooks/useBuddy'
import type { Project } from '../types'

type FilterId = 'all' | 'active' | 'changed' | 'starred'

const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'active', label: '进行中' },
  { id: 'changed', label: '有变更' },
  { id: 'starred', label: '已收藏' },
]

function matchesFilter(project: Project, filter: FilterId): boolean {
  if (filter === 'active') return project.status === 'active' || project.status === 'attention'
  if (filter === 'changed') return project.changed > 0
  if (filter === 'starred') return project.favorite
  return true
}

function ProjectCard({ project, api, onOpen }: { project: Project; api: BuddyApi; onOpen: () => void }) {
  const stateLabel =
    project.status === 'active' ? '运行中' : project.status === 'attention' ? '需关注' : project.changed > 0 ? '待处理' : '干净'
  const clean = project.changed === 0
  return (
    <article className={`project-card project-card--${project.status}`}>
      <button type="button" className="project-card__hit" aria-label={`打开项目 ${project.name}`} onClick={onOpen} />

      <div className="project-card__head">
        <ProjectMark project={project} size="lg" />
        <div className="project-card__id">
          <h3>{project.name}</h3>
          <p>
            {project.repo} · {project.description}
          </p>
        </div>
        <button
          type="button"
          className={`star-btn ${project.favorite ? 'is-on' : ''}`}
          aria-label={project.favorite ? `取消收藏 ${project.name}` : `收藏 ${project.name}`}
          aria-pressed={project.favorite}
          onClick={(event) => {
            event.stopPropagation()
            api.toggleFavorite(project.id)
          }}
        >
          <Star size={17} strokeWidth={1.9} fill={project.favorite ? 'currentColor' : 'none'} />
        </button>
      </div>

      <div className="project-card__branchrow">
        <span className="branch-chip">
          <GitBranch size={12} strokeWidth={2} />
          {project.branch}
        </span>
        <span className={`state-chip state-chip--${project.status}`}>
          {project.status !== 'idle' && <i className={`pulse-dot ${project.status === 'attention' ? 'is-alert' : ''}`} />}
          {stateLabel}
        </span>
      </div>

      <div className="project-card__stats">
        <div className="pstat">
          <span className="pstat__label">变更文件</span>
          <span className="pstat__value">{clean ? '0' : project.changed}</span>
        </div>
        <div className="pstat">
          <span className="pstat__label">增删行</span>
          <span className="pstat__value pstat__value--delta">
            {clean ? (
              <span className="pstat__clean">干净</span>
            ) : (
              <>
                <b className="delta-add">+{project.additions}</b>
                <b className="delta-del">−{project.deletions}</b>
              </>
            )}
          </span>
        </div>
        <div className="pstat">
          <span className="pstat__label">测试</span>
          <span className={`pstat__value ${project.testsTotal > 0 && project.testsPassed < project.testsTotal ? 'is-bad' : ''}`}>
            {project.testsTotal > 0 ? (
              <>
                {project.testsPassed}
                <small>/{project.testsTotal}</small>
              </>
            ) : (
              <span className="pstat__clean">未配置</span>
            )}
          </span>
        </div>
      </div>

      {project.runSummary && (project.status === 'active' || project.status === 'attention') && (
        <div className="project-card__run">
          <div className="project-card__runhead">
            <span className={project.status === 'attention' ? 'is-alert-text' : ''}>{project.runSummary}</span>
            <span className="mono">{project.runProgress ?? 0}%</span>
          </div>
          <div className={`meter ${project.status === 'attention' ? 'meter--alert' : ''}`} aria-hidden="true">
            <span style={{ width: `${project.runProgress ?? 0}%` }} />
          </div>
        </div>
      )}

      {project.id === 'infra-live' && (
        <div className="project-card__note">升级计划已就绪 · 等待窗口期</div>
      )}
    </article>
  )
}

export function ProjectsScreen({
  api,
  onOpenProject,
}: {
  api: BuddyApi
  onOpenProject: (projectId: string) => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<FilterId>('all')

  const counts = useMemo(
    () => ({
      all: api.projects.length,
      active: api.projects.filter((p) => matchesFilter(p, 'active')).length,
      changed: api.projects.filter((p) => matchesFilter(p, 'changed')).length,
      starred: api.projects.filter((p) => matchesFilter(p, 'starred')).length,
    }),
    [api.projects],
  )

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return api.projects.filter((project) => {
      if (!matchesFilter(project, filter)) return false
      if (!keyword) return true
      return [project.name, project.repo, project.branch, project.description, project.language]
        .join(' ')
        .toLowerCase()
        .includes(keyword)
    })
  }, [api.projects, filter, query])

  const hasFilter = filter !== 'all' || query.trim().length > 0

  return (
    <div className="screen projects-screen">
      <Stagger delay={0}>
        <header className="page-head">
          <div>
            <span className="kicker">WORKSPACES / {String(api.projects.length).padStart(2, '0')}</span>
            <h1>项目</h1>
          </div>
          <span className="page-head__sync">
            <i className="pulse-dot" />
            4 秒前同步
          </span>
        </header>
      </Stagger>

      <Stagger delay={50}>
        <div className="search-box">
          <Search size={17} strokeWidth={2} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索项目、仓库或分支…"
            aria-label="搜索项目"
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
        <div className="chip-row" role="tablist" aria-label="项目筛选">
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

      <div className="project-list">
        {visible.map((project, index) => (
          <Stagger key={project.id} delay={130 + index * 50}>
            <ProjectCard project={project} api={api} onOpen={() => onOpenProject(project.id)} />
          </Stagger>
        ))}
      </div>

      {visible.length === 0 && (
        <div className="empty-state">
          <span className="empty-state__icon">
            <Search size={22} strokeWidth={1.8} />
          </span>
          <h3>没有找到匹配的项目</h3>
          <p>换个关键词，或者清除筛选条件再试试。</p>
          {hasFilter && (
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
          )}
        </div>
      )}

      <p className="screen-footnote">
        <span>LOCAL + REMOTE</span>
        所有工作区通过 Studio Mac 实时同步
      </p>
    </div>
  )
}

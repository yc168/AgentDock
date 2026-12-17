import { useEffect, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleAlert,
  GitBranch,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  Terminal,
  WifiOff,
} from 'lucide-react'
import { BrandMark, ProjectMark, Sheet, SheetClose, Stagger } from '../../components/ui'
import { headerDate } from '../../data'
import type { LiveProject } from '../types'
import { clockOf, durationOf, firstLine, relativeOf } from '../format'
import { permissionCopy } from '../permissionModes.mjs'
import type { LiveApi } from '../useLive'

function platformLabel(platform?: string): string {
  if (!platform) return 'LAN DIRECT'
  if (/^win/i.test(platform)) return 'WINDOWS NODE'
  if (/^darwin/i.test(platform)) return 'MACOS NODE'
  if (/^linux/i.test(platform)) return 'LINUX NODE'
  return 'LAN DIRECT'
}

function ProjectMiniCard({
  project,
  running,
  onOpen,
}: {
  project: LiveProject
  running: boolean
  onOpen: () => void
}) {
  return (
    <button type="button" className={`pcard ${running ? 'pcard--active' : ''}`} onClick={onOpen}>
      <div className="pcard__top">
        <ProjectMark project={project} size="md" />
        <span className={`pcard__state pcard__state--${running ? 'active' : project.changed > 0 ? 'attention' : 'idle'}`}>
          {running ? '运行中' : project.changed > 0 ? `${project.changed} 个变更` : '干净'}
        </span>
      </div>
      <div className="pcard__name">{project.name}</div>
      {project.note && (
        <div className="pcard__note" title={`备注：${project.note}`}>
          {project.note}
        </div>
      )}
      <div className="pcard__branch">
        <GitBranch size={11} strokeWidth={2} />
        <span>{project.branch}</span>
      </div>
      <div className="pcard__stats">
        <span className="pcard__clean">{relativeOf(project.lastActive)}</span>
      </div>
    </button>
  )
}

export function LiveHome({
  api,
  activeProjectId,
  onOpenChat,
  onOpenProjects,
  onOpenInbox,
  onOpenMe,
  onOpenPair,
}: {
  api: LiveApi
  activeProjectId?: string
  onOpenChat: (projectId?: string, prompt?: string) => void
  onOpenProjects: () => void
  onOpenInbox: () => void
  onOpenMe: () => void
  onOpenPair: () => void
}) {
  const { projects, node, status } = api
  const [prompt, setPrompt] = useState('')
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [targetOpen, setTargetOpen] = useState(false)
  const [targetQuery, setTargetQuery] = useState('')
  const [pickedId, setPickedId] = useState<string | null>(null)
  const agentLabel = node?.agentLabel || 'CodeBuddy'

  useEffect(() => {
    if (!targetOpen) return
    const onBack = (event: Event) => {
      event.preventDefault()
      setTargetOpen(false)
    }
    window.addEventListener('cb-back', onBack)
    return () => window.removeEventListener('cb-back', onBack)
  }, [targetOpen])

  const runningProject = projects.find((project) => api.busyByProject[project.id] && project.exists !== false) ?? null
  const runningThread = runningProject ? api.threads[runningProject.id] : undefined
  const runningMessage = runningThread?.messages[runningThread.messages.length - 1]
  const runningText = runningMessage
    ? (runningMessage.blocks ?? [])
        .filter((block) => block.kind === 'text')
        .map((block) => block.text ?? '')
        .join(' ')
    : ''
  const recentNotices = api.notices.slice(0, 3)
  const online = status === 'online'
  const permission = permissionCopy(api.permissionMode)
  const pickedProject = pickedId
    ? projects.find((project) => project.id === pickedId && project.exists !== false) ?? null
    : null
  const activeProject = activeProjectId
    ? projects.find((project) => project.id === activeProjectId && project.exists !== false) ?? null
    : null
  const target =
    pickedProject ??
    runningProject ??
    activeProject ??
    projects.find((project) => project.exists !== false) ??
    projects[0] ??
    null
  const targetOpenable = Boolean(target && target.exists !== false)
  const targetChoices = projects
    .filter((item) => {
      const query = targetQuery.trim().toLocaleLowerCase()
      return (
        !query ||
        `${item.name} ${item.repo} ${item.branch} ${item.path} ${item.note ?? ''}`
          .toLocaleLowerCase()
          .includes(query)
      )
    })
    .slice()
    .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)))

  const headline = !online
    ? status === 'connecting'
      ? { first: '正在连接，', second: '你桌面上的节点。', tone: 'is-muted' }
      : { first: '节点离线，', second: '正在自动重连。', tone: 'is-alert' }
    : runningProject
      ? { first: `${projects.length} 个工作区在线，`, second: `${runningProject.name} 正在跑。`, tone: 'is-signal' }
      : { first: '桌面已经连上，', second: '等你说下一步。', tone: 'is-signal' }

  return (
    <div className="screen home-screen">
      <Stagger delay={0}>
        <header className="home-top">
          <div className="brand">
            <BrandMark size={36} />
            <div className="brand__text">
              <span className="brand__name">AgentDock</span>
              <span className="brand__sub">LIVE NODE</span>
            </div>
          </div>
          <div className="home-top__right">
            <span className={`node-pill ${online ? '' : 'node-pill--off'}`}>
              <i className={online ? 'pulse-dot' : 'static-dot'} />
              {node?.host ?? '未连接'}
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
          <span>{platformLabel(node?.platform)}</span>
        </div>
        <h1 className="hero-title">
          {headline.first}
          <br />
          <span className={headline.tone}>{headline.second}</span>
        </h1>
      </Stagger>

      <Stagger delay={100}>
        <form
          className="command-bar"
          onSubmit={(event) => {
            event.preventDefault()
            if (!targetOpenable || !target) return
            onOpenChat(target.id, prompt.trim() || undefined)
            setPrompt('')
          }}
        >
          <span className="command-bar__prompt" aria-hidden="true">
            &gt;
          </span>
          <input
            className="command-bar__input"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder={targetOpenable ? `让 ${agentLabel} 做点什么…` : '没有可进入的空间…'}
            aria-label="输入指令并打开对话"
            disabled={!targetOpenable}
            enterKeyHint="send"
          />
          <button
            type="button"
            className="command-bar__target"
            aria-label={`选择目标空间，当前 ${targetOpenable && target ? target.name : '未选择'}`}
            title="点击切换目标空间"
            disabled={projects.length === 0}
            onClick={() => {
              setTargetQuery('')
              setTargetOpen(true)
            }}
          >
            <span>{targetOpenable ? target?.name : '未选择空间'}</span>
            <ChevronDown size={11} strokeWidth={2.6} />
          </button>
          <button type="submit" className="command-bar__send" aria-label="带着指令打开对话" disabled={!targetOpenable}>
            <ArrowUpRight size={17} strokeWidth={2.4} />
          </button>
          <button type="button" className="command-bar__mic command-bar__mic--ghost" aria-label="刷新项目" onClick={api.refreshProjects}>
            <RefreshCw size={17} strokeWidth={2.2} />
          </button>
        </form>
      </Stagger>

      <Stagger delay={150}>
        {runningProject ? (
          <article className="run-card run-card--pushing">
            <div className="run-card__glow" aria-hidden="true" />
            <div className="run-card__top">
              <span className="run-pill run-pill--pushing">
                <i className="pulse-dot" />
                真实执行中
              </span>
              <span className="run-elapsed">LIVE · {clockOf(runningThread?.updatedAt)}</span>
            </div>
            <div className="run-card__project">
              <ProjectMark project={runningProject} size="sm" />
              <span className="run-card__repo">{runningProject.repo}</span>
              <span className="run-card__sep">/</span>
              <span className="run-card__branch">{runningProject.branch}</span>
            </div>
            <h2 className="run-title">{agentLabel} 正在 {runningProject.name}</h2>
            <p className="live-run-text">{firstLine(runningText || '正在读取项目上下文…', 180)}</p>
            <div className="run-progress" aria-hidden="true">
              <span style={{ width: '72%' }} />
            </div>
            <div className="run-card__actions">
              <button type="button" className="btn btn--signal" onClick={() => onOpenChat(runningProject.id)}>
                进入对话
                <ArrowRight size={17} strokeWidth={2.4} />
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  api.haptic(14)
                  api.stopTurn(runningProject.id)
                }}
              >
                停止这一轮
              </button>
            </div>
          </article>
        ) : (
          <article className={`run-card run-card--done ${online ? '' : 'run-card--offline'}`}>
            <div className="run-card__glow" aria-hidden="true" />
            <div className="run-card__top">
              <span className={`run-pill ${online ? 'run-pill--done' : 'run-pill--rejected'}`}>
                <i className={online ? 'static-dot' : 'static-dot'} />
                {online ? '节点就绪' : '离线'}
              </span>
              <span className="run-elapsed">{online ? 'READY' : 'RECONNECTING'}</span>
            </div>
            <div className="run-card__project">
              <span className="run-card__repo">{node?.name ?? 'AgentDock Node'}</span>
              <span className="run-card__sep">/</span>
              <span className="run-card__branch">{node?.version ?? __APP_VERSION__}</span>
            </div>
            <h2 className="run-title">{online ? '手机与桌面已握上手' : '把电脑上的节点打开'}</h2>

            {online && (
              <button
                type="button"
                className="run-steps-toggle"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen((value) => !value)}
              >
                <span>
                  <ShieldCheck size={13} strokeWidth={2.2} />
                  节点就绪 · CLI {node?.cliReady ? '已登录' : '未就绪'} · {projects.length} 个工作区 ·{' '}
                  {permission.label} · <b>{node?.model ?? 'CLI 默认模型'}</b>
                </span>
                <ChevronDown size={15} className={detailsOpen ? 'is-open' : ''} />
              </button>
            )}

            {(!online || detailsOpen) && (
            <ol className="run-steps">
              <li className={`run-step run-step--${node?.cliReady ? 'done' : 'wait'}`}>
                <span className="run-step__marker" aria-hidden="true">
                  {node?.cliReady ? '✓' : ''}
                </span>
                <div className="run-step__body">
                  <span className="run-step__label">{agentLabel} CLI</span>
                  <span className="run-step__meta">{node?.cliReady ? '已找到并登录' : '等待电脑端安装 / 登录'}</span>
                </div>
                <span className="run-step__index">{node?.cliReady ? 'DONE' : 'HOLD'}</span>
              </li>
              <li className={`run-step run-step--${projects.length > 0 ? 'done' : 'wait'}`}>
                <span className="run-step__marker" aria-hidden="true">
                  {projects.length > 0 ? '✓' : ''}
                </span>
                <div className="run-step__body">
                  <span className="run-step__label">工作区扫描</span>
                  <span className="run-step__meta">
                    {projects.length > 0 ? `${projects.length} 个真实空间 · ${projects.filter((p) => p.changed > 0).length} 个有未提交改动` : '还没有识别到空间'}
                  </span>
                </div>
                <span className="run-step__index">{projects.length > 0 ? 'DONE' : 'HOLD'}</span>
              </li>
              <li className="run-step run-step--done">
                <span className="run-step__marker" aria-hidden="true">
                  ✓
                </span>
                <div className="run-step__body">
                  <span className="run-step__label">操作权限 · {permission.label}</span>
                  <span className="run-step__meta">{permission.stepMeta}</span>
                </div>
                <span className="run-step__index">{permission.index}</span>
              </li>
              <li className="run-step run-step--done">
                <span className="run-step__marker" aria-hidden="true">
                  ✓
                </span>
                <div className="run-step__body">
                  <span className="run-step__label">模型</span>
                  <span className="run-step__meta mono">{node?.model ?? 'CLI 默认模型'}</span>
                </div>
                <span className="run-step__index">LIVE</span>
              </li>
            </ol>
            )}

            {!online && (
              <div className="run-card__actions">
                <button type="button" className="btn btn--alert" onClick={onOpenPair}>
                  重新配对节点
                  <ArrowUpRight size={17} strokeWidth={2.4} />
                </button>
                <button type="button" className="btn btn--ghost" onClick={onOpenMe}>
                  连接信息
                </button>
              </div>
            )}
          </article>
        )}
      </Stagger>

      {!online && (
        <Stagger delay={170}>
          <p className="live-hint">
            <WifiOff size={13} strokeWidth={2.2} />
            手机与电脑需要连同一个 Wi-Fi。节点重启后 token 仍有效，配对码会更换。
          </p>
        </Stagger>
      )}

      <Stagger delay={220}>
        <div className="section-head">
          <div>
            <span className="kicker">SPACES / {String(projects.length).padStart(2, '0')}</span>
            <h2>最近空间</h2>
          </div>
          <button type="button" className="text-link" onClick={onOpenProjects}>
            全部空间
            <ArrowRight size={14} strokeWidth={2.2} />
          </button>
        </div>
        {projects.length === 0 ? (
          <div className="live-empty">
            <Terminal size={18} strokeWidth={1.9} />
            <div>
              <b>还没有识别到空间</b>
              <p>在电脑上用 CodeBuddy 或 Codex 打开一个项目，或点右上角刷新重新扫描。</p>
            </div>
            <button type="button" className="text-link" onClick={api.refreshProjects}>
              刷新
              <RefreshCw size={13} strokeWidth={2.2} />
            </button>
          </div>
        ) : (
          <div className="hscroll home-projects" aria-label="最近空间">
            {projects.slice(0, 6).map((project) => (
              <ProjectMiniCard
                key={project.id}
                project={project}
                running={Boolean(api.busyByProject[project.id])}
                onOpen={() => onOpenChat(project.id)}
              />
            ))}
          </div>
        )}
      </Stagger>

      <Stagger delay={280}>
        <div className="section-head section-head--feed">
          <div>
            <span className="kicker">ACTIVITY</span>
            <h2>节点动态</h2>
          </div>
          <button type="button" className="text-link" onClick={onOpenInbox}>
            收件箱
            <ArrowRight size={14} strokeWidth={2.2} />
          </button>
        </div>
        {recentNotices.length === 0 ? (
          <div className="live-empty live-empty--dim">
            <ShieldCheck size={17} strokeWidth={2} />
            <div>
              <b>还没有执行记录</b>
              <p>发第一句指令，真实结果会出现在这里。</p>
            </div>
          </div>
        ) : (
          <div className="activity-list">
            {recentNotices.map((notice) => (
              <button
                type="button"
                key={notice.id}
                className={`activity-row ${notice.read ? '' : 'is-unread'}`}
                onClick={() => {
                  api.markNoticeRead(notice.id)
                  if (notice.projectId) onOpenChat(notice.projectId)
                  else onOpenInbox()
                }}
              >
                <span className={`activity-row__icon activity-row__icon--${notice.type}`}>
                  {notice.type === 'done' ? (
                    <span className="static-dot" />
                  ) : notice.type === 'error' ? (
                    <CircleAlert size={14} strokeWidth={2.2} />
                  ) : (
                    <Loader2 size={14} strokeWidth={2.2} />
                  )}
                </span>
                <span className="activity-row__body">
                  <span className="activity-row__title">{notice.title}</span>
                  <span className="activity-row__text">{firstLine(notice.body, 80)}</span>
                </span>
                <span className="activity-row__time">{relativeOf(notice.at)}</span>
              </button>
            ))}
          </div>
        )}
      </Stagger>

      {runningProject && runningMessage?.durationMs ? (
        <p className="live-hint">
          <Loader2 size={12} strokeWidth={2.2} className="spin" />
          上一轮耗时 {durationOf(runningMessage.durationMs)}
        </p>
      ) : null}

      <Sheet open={targetOpen} onClose={() => setTargetOpen(false)} title="选择目标空间">
        <div className="sheet__head">
          <div>
            <span className="kicker">TARGET / {String(projects.length).padStart(2, '0')}</span>
            <h3>指令发给哪个空间</h3>
          </div>
          <SheetClose onClick={() => setTargetOpen(false)} />
        </div>
        <label className="live-picker-search">
          <Search size={15} />
          <input
            value={targetQuery}
            onChange={(event) => setTargetQuery(event.target.value)}
            placeholder="搜索项目、仓库、分支或备注"
            aria-label="搜索目标空间"
          />
        </label>
        <div className="thread-list">
          {targetChoices.map((item) => {
            const active = item.id === target?.id
            const itemBusy = Boolean(api.busyByProject[item.id])
            return (
              <button
                key={item.id}
                type="button"
                className={`thread-item ${active ? 'is-active' : ''}`}
                disabled={item.exists === false}
                title={item.exists === false ? '目录不存在' : item.path}
                onClick={() => {
                  if (item.exists === false) return
                  setPickedId(item.id)
                  setTargetOpen(false)
                  api.haptic(6)
                }}
              >
                <ProjectMark project={item} size="md" />
                <span className="thread-item__body">
                  <span className="thread-item__top">
                    {item.favorite && (
                      <Star size={12} strokeWidth={0} fill="currentColor" className="thread-item__star" aria-label="已收藏" />
                    )}
                    <strong>{item.name}</strong>
                    {item.note && <span className="thread-item__note">{item.note}</span>}
                    {itemBusy && <i>运行中</i>}
                    <span className="thread-item__time">{item.branch}</span>
                  </span>
                  <span className="thread-item__preview">{item.path}</span>
                </span>
                {active && (
                  <span className="thread-item__check">
                    <Check size={14} strokeWidth={2.8} />
                  </span>
                )}
              </button>
            )
          })}
        </div>
        {targetChoices.length === 0 && (
          <div className="live-picker-empty">
            <Search size={22} />
            <strong>没有匹配的空间</strong>
            <span>换个关键词试试。</span>
          </div>
        )}
        <p className="sheet__foot">默认使用运行中或最近的空间；选好后首页命令条会一直发到这里。</p>
      </Sheet>
    </div>
  )
}

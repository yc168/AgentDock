import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, Info, Radio, ShieldAlert, WifiOff } from 'lucide-react'
import { BottomNav } from '../components/BottomNav'
import { FakeStatusBar } from '../components/FakeStatusBar'
import { PairSheet } from '../components/PairSheet'
import type { PairSeed } from '../components/PairSheet'
import { BrandMark } from '../components/ui'
import type { TabId } from '../types'
import { nodeLabel } from './config'
import { ApprovalPrompt } from './ApprovalPrompt'
import { LiveChat } from './screens/LiveChat'
import { LiveHome } from './screens/LiveHome'
import { LiveInbox } from './screens/LiveInbox'
import { LiveMe } from './screens/LiveMe'
import { LiveProjects } from './screens/LiveProjects'
import type { LiveConfig } from './types'
import { useLive } from './useLive'
import { checkForAppUpdate } from './updateClient'

const ACTIVE_KEY = 'cb-pocket-active-project'

export function LiveApp({
  config,
  pairSeed,
  onPairSeedConsumed,
  onUnpair,
  onEnterDemo,
  onRepaired,
}: {
  config: LiveConfig
  pairSeed?: PairSeed | null
  onPairSeedConsumed?: () => void
  onUnpair: () => void
  onEnterDemo: () => void
  onRepaired: () => void
}) {
  const api = useLive(config)
  const [tab, setTab] = useState<TabId>('home')
  const [activeProjectId, setActiveProjectId] = useState(() => {
    try {
      return localStorage.getItem(ACTIVE_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [pairOpen, setPairOpen] = useState(false)
  const [focusSignal, setFocusSignal] = useState(0)
  const [seedPrompt, setSeedPrompt] = useState<{ text: string; projectId: string; at: number; sessionId?: string } | null>(null)

  useEffect(() => {
    if (pairSeed) setPairOpen(true)
  }, [pairSeed])

  // 自动更新：连接成功后对比节点版本；Android 壳会下载并拉起系统安装器（每会话每版本一次）。
  useEffect(() => {
    window.__agentdockUpdateStatus = (status, message) => {
      if (status === 'downloading') api.showToast('正在下载更新…')
      else if (status === 'installing') api.showToast('更新已下载，请在系统安装器里确认安装。', 'success')
      else if (status === 'permission') api.showToast(message || '请允许安装未知应用。', 'warn')
      else if (status === 'error') api.showToast(`更新失败：${message || '未知错误'}`, 'warn')
    }
    return () => {
      delete window.__agentdockUpdateStatus
    }
  }, [api.showToast])

  useEffect(() => {
    if (api.status !== 'online' || !api.node) return
    const controller = new AbortController()
    void checkForAppUpdate({
      config,
      nodeVersion: api.node.version,
      toast: api.showToast,
      signal: controller.signal,
    }).catch(() => {})
    return () => controller.abort()
  }, [api.status, api.node?.version, api.showToast, config])

  const activeProject = useMemo(
    () =>
      api.projects.find((item) => item.id === activeProjectId && item.exists !== false) ??
      api.projects.find((item) => item.exists !== false) ??
      api.projects[0] ??
      null,
    [activeProjectId, api.projects],
  )

  useEffect(() => {
    if (!activeProject) return
    if (activeProject.id === activeProjectId) return
    setActiveProjectId(activeProject.id)
    try {
      localStorage.setItem(ACTIVE_KEY, activeProject.id)
    } catch {
      /* ignore */
    }
  }, [activeProject, activeProjectId])

  const selectProject = (projectId: string) => {
    setActiveProjectId(projectId)
    try {
      localStorage.setItem(ACTIVE_KEY, projectId)
    } catch {
      /* ignore */
    }
  }

  const openChat = useCallback(
    (projectId?: string, prompt?: string, sessionId?: string) => {
      const requestedId = projectId ?? activeProject?.id ?? ''
      const chosen = api.projects.find((item) => item.id === requestedId && item.exists !== false)
      if (chosen) selectProject(chosen.id)
      // 只有目标空间真实存在时才注入草稿/会话，避免落进 fallback 选中的别的项目。
      setSeedPrompt(
        chosen && (prompt || sessionId)
          ? { text: prompt ?? '', projectId: chosen.id, at: Date.now(), ...(sessionId ? { sessionId } : {}) }
          : null,
      )
      api.haptic(6)
      setTab('chat')
      setFocusSignal((value) => value + 1)
    },
    [activeProject?.id, api],
  )

  const changeTab = (next: TabId) => {
    if (next === tab) return
    api.haptic(6)
    setTab(next)
  }

  const allowApprovalWithFullAccess = useCallback(() => {
    const current = api.pendingApprovals[0]
    if (!current) return false
    return api.allowApprovalFull(current.id)
  }, [api])

  const closePair = useCallback(() => setPairOpen(false), [])

  useEffect(() => {
    interface BackWindow extends Window {
      __cbBack?: () => boolean
    }
    const backWindow = window as BackWindow
    backWindow.__cbBack = () => {
      if (api.pendingApprovals.length > 0) return true
      if (pairOpen) {
        setPairOpen(false)
        return true
      }
      if (!window.dispatchEvent(new CustomEvent('cb-back', { cancelable: true }))) {
        return true
      }
      if (tab !== 'home') {
        setTab('home')
        return true
      }
      return false
    }
    return () => {
      delete backWindow.__cbBack
    }
  }, [api.pendingApprovals.length, pairOpen, tab])

  const statusCopy =
    api.status === 'online'
      ? { label: '节点在线', tone: 'online' }
      : api.status === 'connecting'
        ? { label: '正在连接节点…', tone: 'connecting' }
        : api.status === 'unauthorized'
          ? { label: '配对已失效', tone: 'error' }
          : { label: '节点离线，正在重连…', tone: 'offline' }

  return (
    <div className="stage live-stage">
      <aside className="stage-left">
        <div className="stage-brand">
          <BrandMark size={38} />
          <span>AGENTDOCK</span>
        </div>
        <span className="stage-eyebrow">LIVE NODE · LAN DIRECT · M1</span>
        <h1 className="stage-title">
          把终端，
          <br />
          握在<span>手里</span>。
        </h1>
        <p className="stage-lead">
          这不是演示数据。手机连上桌面节点后，看到的是真实项目，发出的是真实指令，流式回传的是 CodeBuddy
          CLI 正在做的事。
        </p>
        <ol className="stage-features">
          <li>
            <span>01</span>
            <div>
              <b>{api.projects.length || '—'} 个真实空间</b>
              <p>来自 CodeBuddy 客户端的空间与本地 CLI 会话，按项目分组并支持备注。</p>
            </div>
          </li>
          <li>
            <span>02</span>
            <div>
              <b>逐字回传的回答</b>
              <p>文本、工具调用与输出按真实执行顺序出现，不是预设剧本。</p>
            </div>
          </li>
          <li>
            <span>03</span>
            <div>
              <b>三档操作权限</b>
              <p>默认每次询问（允许一次 / 拒绝）；可切自动接受编辑，或二次确认后开启完全访问跳过全部确认。</p>
            </div>
          </li>
        </ol>
        <div className="stage-left__foot">
          <span>WS / 8787 · TOKEN PAIRED</span>
          <span>{api.node?.model ?? 'DEEPSEEK-V4.1-FLASH'}</span>
        </div>
      </aside>

      <main className="device-wrap">
        <div className="device">
          <div className="app live-app">
            <FakeStatusBar />
            <div className="app-body">
              {tab === 'home' && (
                <LiveHome
                  api={api}
                  activeProjectId={activeProject?.id}
                  onOpenChat={openChat}
                  onOpenProjects={() => changeTab('projects')}
                  onOpenInbox={() => changeTab('inbox')}
                  onOpenMe={() => changeTab('me')}
                  onOpenPair={() => {
                    api.haptic(8)
                    setPairOpen(true)
                  }}
                />
              )}
              {tab === 'projects' && (
                <LiveProjects
                  api={api}
                  onOpenProject={(projectId, sessionId) => openChat(projectId, undefined, sessionId)}
                  onOpenPair={() => {
                    api.haptic(8)
                    setPairOpen(true)
                  }}
                />
              )}
              {tab === 'chat' &&
                (activeProject ? (
                  <LiveChat
                    api={api}
                    project={activeProject}
                    onSelectProject={selectProject}
                    onOpenPair={() => {
                      api.haptic(8)
                      setPairOpen(true)
                    }}
                    focusSignal={focusSignal}
                    seedPrompt={seedPrompt}
                    onSeedConsumed={() => setSeedPrompt(null)}
                  />
                ) : (
                  <div className="screen live-blank">
                    <span className="kicker">NO WORKSPACE</span>
                    <h1>还没有可用的项目</h1>
                    <p>确认电脑上的 CodeBuddy 至少打开过一个项目，然后刷新列表。</p>
                    <button type="button" className="btn btn--signal" onClick={api.refreshProjects}>
                      重新扫描项目
                    </button>
                  </div>
                ))}
              {tab === 'inbox' && <LiveInbox api={api} onOpenChat={openChat} />}
              {tab === 'me' && (
                <LiveMe
                  api={api}
                  config={config}
                  onOpenPair={() => {
                    api.haptic(8)
                    setPairOpen(true)
                  }}
                  onUnpair={onUnpair}
                  onEnterDemo={onEnterDemo}
                />
              )}

              {api.status === 'offline' && (
                <div className="live-conn" role="status">
                  <WifiOff size={13} strokeWidth={2.4} />
                  <span>节点离线，正在重连…</span>
                  <small>{nodeLabel(config)}</small>
                </div>
              )}

              {api.status === 'unauthorized' && (
                <div className="live-lock" role="dialog" aria-modal="true" aria-label="配对已失效">
                  <div className="live-lock__card">
                    <span className="live-lock__icon">
                      <ShieldAlert size={22} strokeWidth={2} />
                    </span>
                    <h2>配对已失效</h2>
                    <p>{api.lastError ?? '节点重启或 token 被撤销了，重新输入一次配对码即可。'}</p>
                    <button
                      type="button"
                      className="btn btn--signal"
                      onClick={() => {
                        api.haptic(10)
                        setPairOpen(true)
                      }}
                    >
                      重新配对
                    </button>
                    <button type="button" className="btn btn--ghost" onClick={onEnterDemo}>
                      先看演示模式
                    </button>
                  </div>
                </div>
              )}
            </div>

            <BottomNav
              tab={tab}
              onChange={changeTab}
              pendingCount={0}
              unreadNotices={api.unreadNotices}
              chatBusy={activeProject ? Boolean(api.busyByProject[activeProject.id]) : false}
            />

            <PairSheet
              open={pairOpen}
              onClose={closePair}
              onPaired={onRepaired}
              seed={pairSeed}
              onSeedConsumed={onPairSeedConsumed}
            />

            <ApprovalPrompt
              approvals={api.pendingApprovals}
              projects={api.projects}
              host={api.node?.host}
              agentLabel={api.node?.agentLabel ?? 'CodeBuddy'}
              onRespond={api.respondApproval}
              onAllowFull={allowApprovalWithFullAccess}
            />

            {api.toast && (
              <div className={`toast toast--${api.toast.tone ?? 'default'}`} key={api.toast.id} role="status" aria-live="polite">
                <span className="toast__icon">
                  {api.toast.tone === 'success' ? (
                    <Check size={14} strokeWidth={2.8} />
                  ) : api.toast.tone === 'warn' ? (
                    <AlertTriangle size={14} strokeWidth={2.4} />
                  ) : (
                    <Info size={14} strokeWidth={2.4} />
                  )}
                </span>
                <span>{api.toast.text}</span>
              </div>
            )}
          </div>
        </div>
      </main>

      <aside className="stage-right">
        <div className="guide-card live-node-card">
          <span className="guide-card__kicker">
            <Radio size={12} strokeWidth={2.6} />
            LIVE NODE
          </span>
          <h2>{api.node?.host ?? '桌面节点'}</h2>
          <div className="live-node-card__status">
            <span className={`live-dot live-dot--${statusCopy.tone}`} />
            {statusCopy.label}
            <i>{nodeLabel(config)}</i>
          </div>
          <div className="live-node-card__grid">
            <div>
              <span>项目</span>
              <b>{api.projects.length}</b>
            </div>
            <div>
              <span>运行中</span>
              <b>{api.running.length}</b>
            </div>
            <div>
              <span>模型</span>
              <b className="mono">{api.node?.model ?? '—'}</b>
            </div>
            <div>
              <span>CLI</span>
              <b>{api.node?.cliReady ? '已就绪' : '未找到'}</b>
            </div>
          </div>
          <p className="live-node-card__foot">
            手机只负责下达指令与查看结果，命令始终在 {api.node?.host ?? '电脑'} 上执行。
          </p>
        </div>

        <div className="stage-note">
          <span>M1 NOTES</span>
          <p>
            同一 Wi-Fi 直连，命令在电脑上执行；默认每次操作先弹窗确认，可在权限面板切换自动接受编辑或完全访问（跳过全部确认）。尚未启用 TLS，请只在可信网络下使用。
          </p>
        </div>
      </aside>
    </div>
  )
}

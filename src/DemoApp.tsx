import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Check, Info } from 'lucide-react'
import { ApprovalSheet } from './components/ApprovalSheet'
import { BottomNav } from './components/BottomNav'
import { DiffSheet } from './components/DiffSheet'
import { FakeStatusBar } from './components/FakeStatusBar'
import { PairSheet, type PairSeed } from './components/PairSheet'
import { ProjectDetail } from './components/ProjectDetail'
import { VoiceOverlay } from './components/VoiceOverlay'
import { BrandMark } from './components/ui'
import { useBuddy } from './hooks/useBuddy'
import { ChatScreen } from './screens/ChatScreen'
import { HomeScreen } from './screens/HomeScreen'
import { InboxScreen } from './screens/InboxScreen'
import { MeScreen } from './screens/MeScreen'
import { ProjectsScreen } from './screens/ProjectsScreen'
import type { TabId } from './types'

export function DemoApp({
  onEnterLive,
  pairSeed,
  onPairSeedConsumed,
}: {
  onEnterLive: () => void
  pairSeed?: PairSeed | null
  onPairSeedConsumed?: () => void
}) {
  const api = useBuddy()
  const [tab, setTab] = useState<TabId>('home')
  const [activeProjectId, setActiveProjectId] = useState('checkout-api')
  const [detailProjectId, setDetailProjectId] = useState<string | null>(null)
  const [diffId, setDiffId] = useState<string | null>(null)
  const [approvalId, setApprovalId] = useState<string | null>(null)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [pairOpen, setPairOpen] = useState(false)
  const [focusSignal, setFocusSignal] = useState(0)

  const activeProject = api.projects.find((item) => item.id === activeProjectId) ?? api.projects[0]
  const detailProject = detailProjectId ? api.projects.find((item) => item.id === detailProjectId) ?? null : null
  const activeApproval = approvalId ? api.approvals.find((item) => item.id === approvalId) ?? null : null
  const activeApprovalProject = activeApproval
    ? api.projects.find((item) => item.id === activeApproval.projectId) ?? null
    : null

  const closeApproval = useCallback(() => setApprovalId(null), [])
  const closeDiff = useCallback(() => setDiffId(null), [])
  const closeDetail = useCallback(() => setDetailProjectId(null), [])
  const closeVoice = useCallback(() => setVoiceOpen(false), [])
  const closePair = useCallback(() => setPairOpen(false), [])

  useEffect(() => {
    if (pairSeed) setPairOpen(true)
  }, [pairSeed])

  useEffect(() => {
    if (!detailProjectId) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !diffId && !approvalId) closeDetail()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [approvalId, closeDetail, detailProjectId, diffId])

  // 原生壳（Android WebView）返回键：从最上层浮层开始逐级关闭，返回 true 表示已消费。
  useEffect(() => {
    interface BackWindow extends Window {
      __cbBack?: () => boolean
    }
    const backWindow = window as BackWindow
    backWindow.__cbBack = () => {
      if (voiceOpen) {
        setVoiceOpen(false)
        return true
      }
      if (pairOpen) {
        setPairOpen(false)
        return true
      }
      if (diffId) {
        setDiffId(null)
        return true
      }
      if (approvalId) {
        setApprovalId(null)
        return true
      }
      if (detailProjectId) {
        setDetailProjectId(null)
        return true
      }
      if (tab === 'chat' && !window.dispatchEvent(new CustomEvent('cb-back', { cancelable: true }))) {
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
  }, [approvalId, detailProjectId, diffId, pairOpen, tab, voiceOpen])

  const changeTab = (next: TabId) => {
    if (next === tab) return
    api.haptic(6)
    setTab(next)
  }

  const openChat = (projectId?: string, prompt?: string) => {
    const target = projectId ?? activeProjectId
    api.haptic(6)
    setActiveProjectId(target)
    setTab('chat')
    if (prompt) {
      setFocusSignal((value) => value + 1)
      api.sendMessage(target, prompt)
    }
  }

  const openProject = (projectId: string) => {
    api.haptic(6)
    setDetailProjectId(projectId)
  }

  const startChatFromDetail = (projectId: string) => {
    api.haptic(6)
    setDetailProjectId(null)
    setActiveProjectId(projectId)
    setTab('chat')
    setFocusSignal((value) => value + 1)
  }

  const openApproval = (id: string) => {
    api.haptic(8)
    setApprovalId(id)
  }

  const openDiff = (id: string) => {
    api.haptic(6)
    setDiffId(id)
  }

  const openHomeVoice = () => {
    api.haptic(10)
    setActiveProjectId('checkout-api')
    setVoiceOpen(true)
  }

  const openChatVoice = () => {
    api.haptic(10)
    setVoiceOpen(true)
  }

  const sendVoice = (text: string) => {
    if (!text.trim()) return
    api.haptic(12)
    setVoiceOpen(false)
    setTab('chat')
    api.sendMessage(activeProjectId, text)
  }

  const openPair = () => {
    api.haptic(8)
    setPairOpen(true)
  }

  return (
    <div className="stage">
      <aside className="stage-left">
        <div className="stage-brand">
          <BrandMark size={38} />
          <span>AGENTDOCK</span>
        </div>
        <span className="stage-eyebrow">PRODUCT CONCEPT · FIELD NOTES 01</span>
        <h1 className="stage-title">
          把代码库，
          <br />
          装进<span>口袋</span>。
        </h1>
        <p className="stage-lead">
          不在电脑前，也能随时查看项目、指挥 CodeBuddy、批准关键操作。它在 Studio 上持续写代码，你在手机上掌握节奏。
        </p>
        <ol className="stage-features">
          <li>
            <span>01</span>
            <div>
              <b>实时任务驾驶舱</b>
              <p>进度、测试、耗时与待审批事项，一眼看清。</p>
            </div>
          </li>
          <li>
            <span>02</span>
            <div>
              <b>对话式指挥</b>
              <p>文字或语音下达指令，工具调用与 Diff 直接回到聊天里。</p>
            </div>
          </li>
          <li>
            <span>03</span>
            <div>
              <b>移动审批与审查</b>
              <p>推送、部署前先由你拍板，逐行 Diff 在口袋里也能读。</p>
            </div>
          </li>
        </ol>
        <div className="stage-left__foot">
          <span>412 × 860 POCKET VIEWPORT</span>
          <span>FIELD DARK · 2026</span>
        </div>
      </aside>

      <main className="device-wrap">
        <div className="device">
          <div className="app">
            <FakeStatusBar />
            <div className="app-body">
              {tab === 'home' && (
                <HomeScreen
                  api={api}
                  onOpenChat={openChat}
                  onOpenInbox={() => changeTab('inbox')}
                  onOpenProjects={() => changeTab('projects')}
                  onOpenProject={openProject}
                  onOpenApproval={openApproval}
                  onOpenVoice={openHomeVoice}
                  onOpenMe={() => changeTab('me')}
                />
              )}
              {tab === 'projects' && <ProjectsScreen api={api} onOpenProject={openProject} />}
              {tab === 'chat' && (
                <ChatScreen
                  api={api}
                  projectId={activeProject.id}
                  onSelectProject={(projectId) => {
                    api.haptic(6)
                    setActiveProjectId(projectId)
                  }}
                  onOpenDiff={openDiff}
                  onOpenVoice={openChatVoice}
                  onOpenProject={openProject}
                  focusSignal={focusSignal}
                />
              )}
              {tab === 'inbox' && <InboxScreen api={api} onOpenApproval={openApproval} onOpenChat={openChat} />}
              {tab === 'me' && <MeScreen api={api} onOpenPair={openPair} />}
            </div>

            <BottomNav
              tab={tab}
              onChange={changeTab}
              pendingCount={api.pendingApprovals.length}
              unreadNotices={api.unreadNotices}
              chatBusy={Boolean(api.busyByProject[activeProject.id])}
            />

            {detailProject && (
              <ProjectDetail
                key={detailProject.id}
                projectId={detailProject.id}
                api={api}
                onClose={closeDetail}
                onStartChat={startChatFromDetail}
                onOpenDiff={openDiff}
                onOpenApproval={openApproval}
              />
            )}

            <DiffSheet diffId={diffId} onClose={closeDiff} />

            <ApprovalSheet
              approval={activeApproval}
              project={activeApprovalProject}
              onClose={closeApproval}
              onResolve={api.resolveApproval}
            />

            <VoiceOverlay
              open={voiceOpen}
              contextLabel={activeProject.name}
              onClose={closeVoice}
              onSend={sendVoice}
            />

            <PairSheet
              open={pairOpen}
              onClose={closePair}
              onPaired={onEnterLive}
              onCopied={(message) => api.showToast(message, 'success')}
              seed={pairSeed}
              onSeedConsumed={onPairSeedConsumed}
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
        <div className="guide-card">
          <span className="guide-card__kicker">INTERACTIVE DEMO</span>
          <h2>上手试一试</h2>
          <ol className="guide-list">
            <li>
              <span>01</span>
              <p>
                在<b>指挥台</b>点「处理审批」，批准推送，看任务如何一步步闭环。
              </p>
            </li>
            <li>
              <span>02</span>
              <p>
                在<b>对话</b>里发一句「部署到预览环境」，会生成一条新的审批请求。
              </p>
            </li>
            <li>
              <span>03</span>
              <p>
                点麦克风试试<b>语音指令</b>，或点「查看 Diff」逐行审查代码。
              </p>
            </li>
            <li>
              <span>04</span>
              <p>
                进入<b>项目</b>搜索、筛选、收藏，查看每个工作区的提交与变更。
              </p>
            </li>
          </ol>
        </div>

        <div className="swatch-card" aria-label="配色板">
          <div className="swatch-card__row">
            <i style={{ background: '#D6F25B' }} />
            <span>Signal Lime</span>
            <code>#D6F25B</code>
          </div>
          <div className="swatch-card__row">
            <i style={{ background: '#FF6A3D' }} />
            <span>Hold Orange</span>
            <code>#FF6A3D</code>
          </div>
          <div className="swatch-card__row">
            <i style={{ background: '#F3F0E3' }} />
            <span>Field Paper</span>
            <code>#F3F0E3</code>
          </div>
          <div className="swatch-card__row">
            <i style={{ background: '#0B0D0B', border: '1px solid rgba(255, 255, 255, 0.25)' }} />
            <span>Field Ink</span>
            <code>#0B0D0B</code>
          </div>
        </div>

        <div className="stage-note">
          <span>NOTES</span>
          <p>
            高保真前端原型：App 内的数据、Agent 回复与工具执行均为本地模拟，不连接真实 CodeBuddy。产品架构与接入方式见{' '}
            <code>docs/ARCHITECTURE.md</code>。
          </p>
        </div>
      </aside>
    </div>
  )
}

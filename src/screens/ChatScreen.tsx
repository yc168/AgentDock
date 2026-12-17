import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  GitBranch,
  History,
  Loader2,
  Mic,
} from 'lucide-react'
import { ApprovalCard, RichText, TestsCard, ToolCard } from '../components/MessageCards'
import { BrandMark, ProjectMark, Sheet, SheetClose, TypingDots } from '../components/ui'
import { emptyThreadPrompts } from '../data'
import type { BuddyApi } from '../hooks/useBuddy'
import type { ChatMessage, Project, Thread } from '../types'

interface ChatScreenProps {
  api: BuddyApi
  projectId: string
  onSelectProject: (projectId: string) => void
  onOpenDiff: (diffId: string) => void
  onOpenVoice: () => void
  onOpenProject: (projectId: string) => void
  focusSignal: number
}

function threadPreview(thread: Thread): string {
  const last = thread.messages[thread.messages.length - 1]
  if (!last) return '还没有对话，发第一条指令开始'
  if (last.kind === 'text') return last.text ?? ''
  if (last.kind === 'approval') return '等待你的授权…'
  if (last.kind === 'tool') return last.tool?.summary ?? ''
  if (last.kind === 'tests' && last.tests) return `回归测试 ${last.tests.passed}/${last.tests.total}`
  return ''
}

export function ChatScreen({
  api,
  projectId,
  onSelectProject,
  onOpenDiff,
  onOpenVoice,
  onOpenProject,
  focusSignal,
}: ChatScreenProps) {
  const project = api.projects.find((item) => item.id === projectId) ?? api.projects[0]
  const thread = api.threads[project.id] ?? { projectId: project.id, messages: [], updatedAt: '' }
  const busy = Boolean(api.busyByProject[project.id])
  const typing = Boolean(api.typingByProject[project.id])
  const messages = thread.messages

  const [draft, setDraft] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    setDraft('')
    setHistoryOpen(false)
  }, [project.id])

  // 原生壳返回键：会话列表打开时优先关闭它，并消费这次返回事件。
  useEffect(() => {
    const onBack = (event: Event) => {
      if (!historyOpen) return
      event.preventDefault()
      setHistoryOpen(false)
    }
    window.addEventListener('cb-back', onBack)
    return () => window.removeEventListener('cb-back', onBack)
  }, [historyOpen])

  useEffect(() => {
    if (focusSignal <= 0) return
    const timer = window.setTimeout(() => taRef.current?.focus(), 280)
    return () => window.clearTimeout(timer)
  }, [focusSignal])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const frame = window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight
    })
    return () => window.cancelAnimationFrame(frame)
  }, [messages, typing, busy, project.id])

  useEffect(() => {
    const el = taRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 104)}px`
  }, [draft])

  const pushApprovalPending = api.approvals.find((item) => item.id === 'apr-push')?.state === 'pending'

  const status = useMemo(() => {
    if (busy) return { label: '处理中', tone: 'live' }
    if (project.id === 'checkout-api') {
      if (api.pushPhase === 'waiting') return { label: '等待授权', tone: 'alert' }
      if (api.pushPhase === 'done') return { label: '已完成', tone: 'done' }
      if (api.pushPhase === 'rejected') return { label: '已暂停', tone: 'idle' }
      return { label: '执行中', tone: 'live' }
    }
    if (project.id === 'ledger-core') return { label: '运行中', tone: 'live' }
    if (messages.length > 0) return { label: '已完成', tone: 'done' }
    return { label: '新会话', tone: 'idle' }
  }, [api.pushPhase, busy, messages.length, project.id])

  const quickChips = useMemo(() => {
    if (busy || messages.length === 0) return []
    if (project.id === 'checkout-api') {
      if (api.pushPhase === 'done') return ['创建一个 PR', '解释一下改动', '部署到预览环境', '检查并发边界']
      if (api.pushPhase === 'rejected') return ['解释一下改动', '部署到预览环境', '检查并发边界']
      if (api.pushPhase === 'pushing') return []
      return ['解释一下改动', '检查并发边界', '部署到预览环境', '给我看 diff']
    }
    if (project.id === 'docs-site') return ['解释一下改动', '跑一遍测试', '看看最近有什么可以优化的']
    return ['给我看 diff', '解释一下改动', '跑一遍测试']
  }, [api.pushPhase, busy, messages.length, project.id])

  const submit = (value?: string) => {
    const text = (value ?? draft).trim()
    if (!text || busy) return
    api.haptic(8)
    api.sendMessage(project.id, text)
    if (value === undefined) {
      setDraft('')
    }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    submit()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  const renderMessage = (message: ChatMessage) => {
    if (message.role === 'user') {
      return (
        <div className="msg msg--user" key={message.id}>
          <div className="msg__content">
            <div className="bubble bubble--user">{message.text}</div>
            <span className="msg__time msg__time--user">{message.time}</span>
          </div>
        </div>
      )
    }

    if (message.kind === 'tool' && message.tool) {
      return (
        <div className="msg msg--assistant msg--card" key={message.id}>
          <span className="msg__avatar">
            <BrandMark size={24} />
          </span>
          <div className="msg__content">
            <ToolCard tool={message.tool} onOpenDiff={onOpenDiff} />
          </div>
        </div>
      )
    }

    if (message.kind === 'tests' && message.tests) {
      return (
        <div className="msg msg--assistant msg--card" key={message.id}>
          <span className="msg__avatar">
            <BrandMark size={24} />
          </span>
          <div className="msg__content">
            <TestsCard tests={message.tests} />
          </div>
        </div>
      )
    }

    if (message.kind === 'approval') {
      const approval = api.approvals.find((item) => item.id === message.approvalId)
      if (!approval) return null
      return (
        <div className="msg msg--assistant msg--card" key={message.id}>
          <span className="msg__avatar">
            <BrandMark size={24} />
          </span>
          <div className="msg__content">
            <ApprovalCard approval={approval} onResolve={api.resolveApproval} />
          </div>
        </div>
      )
    }

    return (
      <div className="msg msg--assistant" key={message.id}>
        <span className="msg__avatar">
          <BrandMark size={24} />
        </span>
        <div className="msg__content">
          <div className="msg__author">
            <b>CodeBuddy</b>
            <span>{message.time}</span>
          </div>
          <div className="bubble bubble--assistant">
            <RichText text={message.text ?? ''} />
            {message.streaming && <span className="stream-caret" aria-hidden="true" />}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="chat-screen">
      <header className="chat-head">
        <button type="button" className="chat-head__project" onClick={() => setHistoryOpen(true)} aria-label="切换会话">
          <ProjectMark project={project} size="sm" />
          <span className="chat-head__titles">
            <strong>{project.name}</strong>
            <small>
              <GitBranch size={11} strokeWidth={2.2} />
              {project.branch}
            </small>
          </span>
          <ChevronDown size={15} strokeWidth={2.2} className="chat-head__chevron" />
        </button>
        <div className="chat-head__right">
          <span className={`chat-status chat-status--${status.tone}`}>
            <i className={status.tone === 'live' ? 'pulse-dot' : status.tone === 'alert' ? 'pulse-dot is-alert' : 'static-dot'} />
            {status.label}
          </span>
          <button
            type="button"
            className="icon-btn icon-btn--ghost"
            aria-label="会话列表"
            onClick={() => setHistoryOpen(true)}
          >
            <History size={18} strokeWidth={2} />
          </button>
        </div>
      </header>

      <div className="chat-context">
        <span className="chat-context__sync">
          <i className="pulse-dot" />
          实时同步自 Studio Mac
        </span>
        <button type="button" className="chat-context__link" onClick={() => onOpenProject(project.id)}>
          项目详情
          <ArrowUpRight size={12} strokeWidth={2.3} />
        </button>
      </div>

      <div className="chat-scroll" ref={scrollRef}>
        {messages.length === 0 && !typing ? (
          <div className="chat-empty">
            <div className="chat-empty__mark">
              <ProjectMark project={project} size="lg" />
            </div>
            <span className="kicker">NEW SESSION · {project.language.toUpperCase()}</span>
            <h2>
              在 {project.name} 里
              <br />
              开始一段对话
            </h2>
            <p>
              CodeBuddy 已连接这个工作区：先读项目结构和 Git 状态，再按你的指令动手。涉及写入、推送或部署时，会先请求你的授权。
            </p>
            <div className="chat-empty__ctx">
              <span>
                <GitBranch size={12} strokeWidth={2.2} />
                {project.branch}
              </span>
              <span>{project.testsTotal > 0 ? `测试 ${project.testsPassed}/${project.testsTotal}` : '未配置测试'}</span>
              <span>{project.changed > 0 ? `${project.changed} 个变更文件` : '工作区干净'}</span>
            </div>
            <div className="chat-empty__prompts">
              {emptyThreadPrompts.map((prompt) => (
                <button key={prompt} type="button" className="prompt-card" onClick={() => submit(prompt)}>
                  <span className="prompt-card__arrow">&gt;</span>
                  <span>{prompt}</span>
                  <ArrowUpRight size={14} strokeWidth={2.2} />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="chat-dayline">
              <span>今天 · {project.name}</span>
            </div>
            {messages.map(renderMessage)}
            {typing && (
              <div className="msg msg--assistant">
                <span className="msg__avatar">
                  <BrandMark size={24} />
                </span>
                <div className="msg__content">
                  <div className="msg__author">
                    <b>CodeBuddy</b>
                    <span>正在思考</span>
                  </div>
                  <div className="typing-bubble">
                    <TypingDots />
                    <span>理解指令并调用工具…</span>
                  </div>
                </div>
              </div>
            )}
            {!busy && pushApprovalPending && project.id === 'checkout-api' && messages.some((m) => m.kind === 'approval') && (
              <div className="chat-footnote">推送审批通过后，CodeBuddy 会把剩余步骤一口气做完。</div>
            )}
          </>
        )}
      </div>

      <div className="composer-dock">
        {quickChips.length > 0 && (
          <div className="quick-chips" aria-label="快捷指令">
            {quickChips.map((chip) => (
              <button key={chip} type="button" className="quick-chip" onClick={() => submit(chip)}>
                {chip}
              </button>
            ))}
          </div>
        )}
        <form className="composer" onSubmit={onSubmit}>
          <button
            type="button"
            className="composer__mic"
            aria-label="打开语音指令"
            onClick={onOpenVoice}
            disabled={busy}
          >
            <Mic size={18} strokeWidth={2.1} />
          </button>
          <textarea
            ref={taRef}
            className="composer__input"
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={busy ? 'CodeBuddy 正在回复，可以先输入下一条…' : '给 CodeBuddy 下达指令…'}
            aria-label="输入指令"
            enterKeyHint="send"
          />
          <button
            type="submit"
            className="composer__send"
            disabled={busy || draft.trim().length === 0}
            aria-label={busy ? 'CodeBuddy 正在回复' : '发送指令'}
          >
            {busy ? <Loader2 size={17} className="spin" /> : <ArrowUp size={18} strokeWidth={2.6} />}
          </button>
        </form>
        <div className="composer__hint">
          <span>写操作执行前会先请求你的授权</span>
          <span className="mono">{project.id}</span>
        </div>
      </div>

      <Sheet open={historyOpen} onClose={() => setHistoryOpen(false)} title="会话列表">
        <div className="sheet__head">
          <div>
            <span className="kicker">THREADS / {String(api.projects.length).padStart(2, '0')}</span>
            <h3>会话</h3>
          </div>
          <SheetClose onClick={() => setHistoryOpen(false)} />
        </div>
        <div className="thread-list">
          {api.projects.map((item: Project) => {
            const itemThread = api.threads[item.id]
            const active = item.id === project.id
            const isBusy = Boolean(api.busyByProject[item.id])
            const waiting = item.id === 'checkout-api' && api.pushPhase === 'waiting'
            const tag = isBusy ? '处理中' : waiting ? '待授权' : item.id === 'ledger-core' ? '运行中' : ''
            return (
              <button
                key={item.id}
                type="button"
                className={`thread-item ${active ? 'is-active' : ''}`}
                onClick={() => {
                  onSelectProject(item.id)
                  setHistoryOpen(false)
                }}
              >
                <ProjectMark project={item} size="md" />
                <span className="thread-item__body">
                  <span className="thread-item__top">
                    <strong>{item.name}</strong>
                    {tag && <i className={waiting ? 'is-alert' : ''}>{tag}</i>}
                    <span className="thread-item__time">{itemThread?.updatedAt || '新会话'}</span>
                  </span>
                  <span className="thread-item__preview">{itemThread ? threadPreview(itemThread) : '还没有对话，发第一条指令开始'}</span>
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
        <p className="sheet__foot">切换会话不会中断正在运行的任务，结果会实时同步到手机。</p>
      </Sheet>
    </div>
  )
}

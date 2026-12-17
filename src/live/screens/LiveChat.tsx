import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  CornerDownRight,
  Cpu,
  FileDiff,
  FileSearch,
  GitBranch,
  History,
  Info,
  PencilLine,
  Quote,
  RotateCcw,
  RotateCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Star,
  Unlock,
  WifiOff,
  X,
} from 'lucide-react'
import { copyToClipboard } from '../../clipboard'
import { RichText, ToolCard } from '../../components/MessageCards'
import { DiffSheet } from '../../components/DiffSheet'
import { BrandMark, ProjectMark, Sheet, SheetClose, TypingDots } from '../../components/ui'
import type { ToolSummary } from '../../types'
import { clockOf, durationOf, firstLine, relativeOf, toolDetail, toolLabel, toolSummary } from '../format'
import { fileToolHint, groupFileTools } from '../groupBlocks.mjs'
import { composeQuote, snippet } from '../messageActions.mjs'
import { recentFor } from '../recentPrompts.mjs'
import { modelFamily, shortModelName } from '../modelLabel.mjs'
import { PermissionSheet } from '../PermissionSheet'
import { permissionCopy } from '../permissionModes.mjs'
import { groupSessionsByDay } from '../sessionGroups.mjs'
import { useLongPress } from '../useLongPress'
import type { LiveBlock, LiveChatMode, LiveProject, LiveSkill, LiveThread } from '../types'
import type { LiveApi } from '../useLive'

const EMPTY_PROMPTS = [
  '先梳理这个项目的目录结构，告诉我关键入口在哪里',
  '当前分支有哪些未提交改动？逐个解释它们的作用',
  '找出这个项目里最值得先补测试的边界条件',
  '读一下最近的提交，总结这段时间在做什么',
]

// 历史会话分页：先只读最近 5 条，滑到顶部再每次加载 10 条更早的。
const HISTORY_INITIAL = 5
const HISTORY_STEP = 10

const CHAT_MODE_OPTIONS: { id: LiveChatMode; label: string; title: string }[] = [
  { id: 'plan', label: '计划', title: '计划模式：只分析并给出计划，不修改文件、不执行命令' },
  { id: 'execute', label: '执行', title: '执行模式（默认）：按当前权限档位正常执行' },
  { id: 'qa', label: '问答', title: '问答模式：只回答问题，不改文件；需要授权的操作会被拒绝' },
]

type MessageRole = 'user' | 'assistant'

interface MessageActionTarget {
  role: MessageRole
  text: string
}

function PressableBubble({
  text,
  user = false,
  className = '',
  onLongPress,
  children,
}: {
  text: string
  user?: boolean
  className?: string
  onLongPress: (role: MessageRole, text: string) => void
  children: ReactNode
}) {
  const handlers = useLongPress(() => onLongPress(user ? 'user' : 'assistant', text))
  return (
    <div className={`bubble ${user ? 'bubble--user' : 'bubble--assistant'} bubble--actionable ${className}`} {...handlers}>
      {children}
    </div>
  )
}

function TurnHeader({
  label,
  text,
  meta,
  onLongPress,
  onCopy,
}: {
  label: string
  text: string
  meta: ReactNode
  onLongPress: (role: MessageRole, text: string) => void
  onCopy: () => void
}) {
  const handlers = useLongPress(() => {
    if (text) onLongPress('assistant', text)
  })
  return (
    <div className="live-turn__author" {...handlers}>
      <b>{label}</b>
      {meta}
      {text && (
        <button
          type="button"
          className="live-turn__copy"
          aria-label="复制整条回复"
          title="复制整条回复"
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onCopy()
          }}
        >
          <Copy size={12} strokeWidth={2.2} />
        </button>
      )}
    </div>
  )
}

function toToolSummary(block: LiveBlock, cwd: string): ToolSummary {
  return {
    name: toolLabel(block.name),
    summary: toolSummary(block, cwd),
    detail: toolDetail(block),
    status: block.status === 'running' ? 'running' : 'done',
    expandable: true,
    isError: block.isError,
  }
}

function FileToolsCard({
  blocks,
  cwd,
  onOpenDiff,
}: {
  blocks: LiveBlock[]
  cwd: string
  onOpenDiff: () => void
}) {
  const [open, setOpen] = useState(false)
  const failed = blocks.some((block) => block.isError || block.status === 'error')
  const running = blocks.some((block) => block.status === 'running')
  const hints = blocks.map(fileToolHint).filter(Boolean)
  const hintText = hints.length
    ? `${hints.slice(0, 3).join(' · ')}${hints.length > 3 ? ` 等 ${hints.length} 项` : ''}`
    : blocks.map((block) => toolLabel(block.name)).join(' · ')

  return (
    <div className={`live-file-group ${failed ? 'is-error' : ''}`}>
      <button
        type="button"
        className="live-file-group__head"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="live-file-group__icon">
          <FileSearch size={16} strokeWidth={2} />
        </span>
        <span className="live-file-group__title">
          <strong>{failed ? '文件读取有异常' : running ? '正在读取文件' : `查找 / 读取 · ${blocks.length} 项`}</strong>
          <small>{hintText}</small>
        </span>
        <span className="live-file-group__count">{blocks.length}</span>
        <ChevronDown size={15} className={`tool-card__chevron ${open ? 'is-open' : ''}`} />
      </button>
      {open && (
        <div className="live-file-group__items">
          {blocks.map((block) => (
            <ToolCard key={block.id} tool={toToolSummary(block, cwd)} onOpenDiff={onOpenDiff} />
          ))}
        </div>
      )}
    </div>
  )
}

function previewOf(thread?: LiveThread): string {
  if (!thread || thread.messages.length === 0) return '还没有对话，发第一条指令开始'
  const last = thread.messages[thread.messages.length - 1]
  if (last.role === 'user') return last.text ?? ''
  const text = (last.blocks ?? []).filter((block) => block.kind === 'text').map((block) => block.text ?? '').join(' ')
  return firstLine(text || (last.error ?? '执行中…'), 80)
}

export function LiveChat({
  api,
  project,
  onSelectProject,
  onOpenPair,
  focusSignal,
  seedPrompt,
  onSeedConsumed,
}: {
  api: LiveApi
  project: LiveProject
  onSelectProject: (projectId: string) => void
  onOpenPair: () => void
  focusSignal: number
  seedPrompt?: { text: string; projectId: string; at: number; sessionId?: string } | null
  onSeedConsumed?: () => void
}) {
  const thread = api.threads[project.id]
  const messages = thread?.messages ?? []
  const busy = Boolean(api.busyByProject[project.id])
  const online = api.status === 'online'

  const [draft, setDraft] = useState('')
  const [projectsOpen, setProjectsOpen] = useState(false)
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const [skillsOpen, setSkillsOpen] = useState(false)
  const [modelsOpen, setModelsOpen] = useState(false)
  const [permOpen, setPermOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [diffOpen, setDiffOpen] = useState(false)
  const [projectInfoOpen, setProjectInfoOpen] = useState(false)
  const [actionTarget, setActionTarget] = useState<MessageActionTarget | null>(null)
  const [skillQuery, setSkillQuery] = useState('')
  const [modelQuery, setModelQuery] = useState('')
  const [sessionQuery, setSessionQuery] = useState('')
  const [sessionRange, setSessionRange] = useState<'all' | 'today' | 'week'>('all')
  const [projectQuery, setProjectQuery] = useState('')
  const [notedOnly, setNotedOnly] = useState(false)
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null)
  const [queued, setQueued] = useState<string | null>(null)
  const [queuedGuide, setQueuedGuide] = useState(false)
  const [busySendMode, setBusySendMode] = useState<'queue' | 'guide'>('queue')
  const [atBottom, setAtBottom] = useState(true)
  const [hasNewBelow, setHasNewBelow] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const olderAnchorRef = useRef<{ height: number; top: number; count: number } | null>(null)
  const olderLoadingRef = useRef(false)
  const suppressFollowRef = useRef(false)
  const pagedLiveRef = useRef<string | null>(null)
  const nearBottomRef = useRef(true)
  const scrollRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const lastAgentRef = useRef(api.node?.agent)
  const permission = permissionCopy(api.permissionMode)
  const agentLabel = api.node?.agentLabel || 'CodeBuddy'
  const recentPrompts = recentFor(api.recentPrompts, project.id)
  const availableModels = api.node?.models ?? []
  const selectedModel = availableModels.length
    ? thread?.model && availableModels.includes(thread.model)
      ? thread.model
      : api.node?.model && availableModels.includes(api.node.model)
        ? api.node.model
        : availableModels[0]
    : api.node?.model || thread?.model || 'CLI 默认模型'

  useEffect(() => {
    setDraft('')
    setProjectsOpen(false)
    setSessionsOpen(false)
    setSkillsOpen(false)
    setModelsOpen(false)
    setPermOpen(false)
    setResetOpen(false)
    setDiffOpen(false)
    setProjectInfoOpen(false)
    setActionTarget(null)
    setLoadingSessionId(null)
    setQueued(null)
    setQueuedGuide(false)
    setBusySendMode('queue')
    nearBottomRef.current = true
    setAtBottom(true)
    setHasNewBelow(false)
    setModelQuery('')
    setSessionQuery('')
    setSessionRange('all')
    setProjectQuery('')
    setNotedOnly(false)
    api.requestThread(project.id)
    api.requestSessions(project.id)
    api.requestSkills(project.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id])

  // 节点切换 Agent 驱动后，旧驱动的实时线程、历史选择与输入草稿都不再适用，重新拉取当前驱动的数据。
  useEffect(() => {
    const nextAgent = api.node?.agent
    if (!nextAgent || !lastAgentRef.current) {
      lastAgentRef.current = nextAgent
      return
    }
    if (nextAgent === lastAgentRef.current) return
    lastAgentRef.current = nextAgent
    setDraft('')
    setProjectsOpen(false)
    setSessionsOpen(false)
    setSkillsOpen(false)
    setModelsOpen(false)
    setPermOpen(false)
    setResetOpen(false)
    setDiffOpen(false)
    setProjectInfoOpen(false)
    setActionTarget(null)
    setLoadingSessionId(null)
    setQueued(null)
    setQueuedGuide(false)
    setBusySendMode('queue')
    nearBottomRef.current = true
    setAtBottom(true)
    setHasNewBelow(false)
    setModelQuery('')
    setSessionQuery('')
    setSessionRange('all')
    setProjectQuery('')
    setNotedOnly(false)
    api.requestThread(project.id)
    api.requestSessions(project.id)
    api.requestSkills(project.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api.node?.agent, project.id])

  useEffect(() => {
    if (focusSignal <= 0) return
    const timer = window.setTimeout(() => taRef.current?.focus(), 280)
    return () => window.clearTimeout(timer)
  }, [focusSignal])

  useEffect(() => {
    if (!seedPrompt || seedPrompt.projectId !== project.id) return
    if (!seedPrompt.text && !seedPrompt.sessionId) return
    if (seedPrompt.sessionId) {
      setLoadingSessionId(seedPrompt.sessionId)
      api.requestThread(project.id, seedPrompt.sessionId, { limit: HISTORY_INITIAL, offset: 0 })
    }
    if (seedPrompt.text) setDraft(seedPrompt.text)
    onSeedConsumed?.()
    const timer = window.setTimeout(() => taRef.current?.focus(), 280)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedPrompt, project.id])

  useEffect(() => {
    const onBack = (event: Event) => {
      if (
        !actionTarget &&
        !projectsOpen &&
        !sessionsOpen &&
        !skillsOpen &&
        !modelsOpen &&
        !permOpen &&
        !resetOpen &&
        !diffOpen &&
        !projectInfoOpen
      )
        return
      event.preventDefault()
      setActionTarget(null)
      setProjectsOpen(false)
      setSessionsOpen(false)
      setSkillsOpen(false)
      setModelsOpen(false)
      setPermOpen(false)
      setResetOpen(false)
      setDiffOpen(false)
      setProjectInfoOpen(false)
    }
    window.addEventListener('cb-back', onBack)
    return () => window.removeEventListener('cb-back', onBack)
  }, [actionTarget, diffOpen, modelsOpen, permOpen, projectInfoOpen, projectsOpen, resetOpen, sessionsOpen, skillsOpen])

  useEffect(() => {
    if (loadingSessionId && thread?.sessionId === loadingSessionId) setLoadingSessionId(null)
  }, [loadingSessionId, thread?.sessionId])

  useEffect(() => {
    if (!loadingSessionId) return
    const timer = window.setTimeout(() => {
      setLoadingSessionId(null)
      api.showToast('读取历史会话超时，请检查节点连接后重试。', 'warn')
    }, 12_000)
    return () => window.clearTimeout(timer)
  }, [api.showToast, loadingSessionId])

  const scrollToBottom = (behavior: ScrollBehavior = 'auto') => {
    const el = scrollRef.current
    if (!el) return
    nearBottomRef.current = true
    setAtBottom(true)
    setHasNewBelow(false)
    if (behavior === 'smooth') {
      const start = el.scrollTop
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      // 后台标签页/省电模式下平滑滚动可能不推进，未开始移动时直接落到底部。
      window.setTimeout(() => {
        if (Math.abs(el.scrollTop - start) < 2 && el.scrollHeight - el.scrollTop - el.clientHeight > 40) {
          el.scrollTop = el.scrollHeight
        }
      }, 140)
    } else {
      el.scrollTop = el.scrollHeight
    }
  }

  const loadOlder = () => {
    const el = scrollRef.current
    const page = thread?.page
    const sessionId = thread?.sessionId
    if (!el || !thread?.history || !sessionId || !page?.hasMore || olderLoadingRef.current) return
    olderLoadingRef.current = true
    olderAnchorRef.current = { height: el.scrollHeight, top: el.scrollTop, count: messages.length }
    setLoadingOlder(true)
    api.requestThread(project.id, sessionId, { limit: HISTORY_STEP, offset: page.offset + page.limit })
  }

  const onChatScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 72
    nearBottomRef.current = near
    setAtBottom(near)
    if (near) setHasNewBelow(false)
    // 上滑到顶部：历史会话按页加载更早的消息，加载期间保持当前阅读位置。
    if (el.scrollTop < 48) loadOlder()
  }

  // 消息太少撑不满屏幕时没有滚动事件：自动补一页；顶部提示本身也可点击。
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !thread?.history || !thread.page?.hasMore || loadingOlder) return
    if (el.scrollHeight <= el.clientHeight + 8) loadOlder()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, loadingOlder, thread?.page?.offset])

  // 新一页到达（或线程被替换）后复位加载态；空页时清掉未消费的锚点，避免影响后续跟随。
  useEffect(() => {
    olderLoadingRef.current = false
    setLoadingOlder(false)
    const anchor = olderAnchorRef.current
    if (anchor && messages.length <= anchor.count) olderAnchorRef.current = null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread?.page?.offset, project.id])

  useEffect(() => {
    if (!loadingOlder) return
    const timer = window.setTimeout(() => {
      olderLoadingRef.current = false
      setLoadingOlder(false)
    }, 12_000)
    return () => window.clearTimeout(timer)
  }, [loadingOlder])

  // 续聊后线程从「历史」变为「实时」：拉一次完整线程，恢复被分页截掉的更早消息。
  useEffect(() => {
    if (!thread?.sessionId || !thread.page || thread.history || busy) return
    if (pagedLiveRef.current === thread.sessionId) return
    pagedLiveRef.current = thread.sessionId
    api.requestThread(project.id, null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, project.id, thread?.history, thread?.page, thread?.sessionId])

  useEffect(() => {
    if (thread?.history) pagedLiveRef.current = null
  }, [thread?.history, thread?.sessionId])

  // 前插更早消息会把视口往下推：按高度差回补 scrollTop，阅读位置不跳。
  useLayoutEffect(() => {
    const anchor = olderAnchorRef.current
    const el = scrollRef.current
    if (!anchor || !el) return
    olderAnchorRef.current = null
    if (messages.length <= anchor.count) return
    el.scrollTop = el.scrollHeight - anchor.height + anchor.top
    // 前插历史不是“新内容”：抑制下一次跟随逻辑的“有新内容”角标。
    suppressFollowRef.current = true
  }, [messages.length])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (suppressFollowRef.current) {
      suppressFollowRef.current = false
      return
    }
    // 只有用户本来就在底部附近时才跟随新输出；上翻阅读历史时不被拽回底部。
    if (!nearBottomRef.current) {
      setHasNewBelow(true)
      return
    }
    const frame = window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight
    })
    return () => window.cancelAnimationFrame(frame)
  }, [messages, busy, project.id])

  useEffect(() => {
    const el = taRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 104)}px`
  }, [draft])

  const status = useMemo(() => {
    if (busy) return { label: '执行中', tone: 'live' }
    if (api.status === 'unauthorized') return { label: '配对失效', tone: 'alert' }
    if (!online) return { label: '节点离线', tone: 'idle' }
    if (messages.length > 0) return { label: '已连接', tone: 'done' }
    return { label: '新会话', tone: 'idle' }
  }, [api.status, busy, messages.length, online])

  const submit = (value?: string) => {
    if (loadingSessionId) return false
    const text = (value ?? draft).trim()
    if (!text) return false
    if (!online) {
      api.showToast('节点不在线，正在重连…', 'warn')
      return false
    }
    if (busy) {
      if (queued) {
        api.showToast('已有一条排队指令，先等它发送或取消。', 'warn')
        return false
      }
      setQueued(text)
      setQueuedGuide(busySendMode === 'guide')
      if (value === undefined) setDraft('')
      api.haptic(6)
      if (busySendMode === 'guide') {
        // 引导：打断当前轮次，turn:done 后由排队逻辑立即在同一会话发送。
        api.showToast('已打断本轮，引导指令将立即发送', 'success')
        api.stopTurn(project.id)
      } else {
        api.showToast('已排队，本轮结束后自动发送', 'success')
      }
      return true
    }
    api.haptic(8)
    api.sendMessage(project.id, text, {
      chatMode: api.chatMode,
      model: availableModels.includes(selectedModel) ? selectedModel : undefined,
      sessionId: thread?.history ? thread.sessionId || undefined : undefined,
    })
    if (value === undefined) setDraft('')
    scrollToBottom()
    return true
  }

  // 本轮结束后自动发送排队中的下一条；停止本轮会取消排队。
  useEffect(() => {
    if (!queued || busy || !online || loadingSessionId) return
    const next = queued
    setQueued(null)
    setQueuedGuide(false)
    const ok = api.sendMessage(project.id, next, {
      chatMode: api.chatMode,
      model: availableModels.includes(selectedModel) ? selectedModel : undefined,
      sessionId: thread?.history ? thread.sessionId || undefined : undefined,
    })
    if (ok) {
      api.showToast('已发送排队的下一条', 'success')
      scrollToBottom()
    } else {
      setQueued(next)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, loadingSessionId, online, project.id, queued, selectedModel, thread?.history, thread?.sessionId])

  const stopCurrent = () => {
    if (queued) {
      setQueued(null)
      setQueuedGuide(false)
      api.showToast('已停止本轮并取消排队指令', 'warn')
    }
    api.haptic(14)
    api.stopTurn(project.id)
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

  const openProjectDiff = () => {
    api.haptic(6)
    api.requestProjectDiff(project.id)
    setDiffOpen(true)
  }

  const selectPermission = (mode: typeof api.permissionMode) => {
    api.setPermissionMode(mode, project.id)
    api.haptic(mode === 'full' ? [12, 40, 12] : 8)
    api.showToast(
      mode === 'full'
        ? '已开启完全访问：操作将直接执行'
        : mode === 'edits'
          ? '已切到自动接受编辑：命令仍会弹窗确认'
          : '已切回每次询问：操作前会先弹窗确认',
      mode === 'full' ? 'warn' : 'success',
    )
  }

  const openMessageActions = (role: MessageRole, text: string) => {
    const value = text.trim()
    if (!value) return
    api.haptic(8)
    setActionTarget({ role, text: value })
  }

  const quoteAction = () => {
    if (!actionTarget) return
    setDraft((current) => composeQuote(current, actionTarget.text))
    setActionTarget(null)
    api.haptic(6)
    window.setTimeout(() => taRef.current?.focus(), 0)
    api.showToast('已引用到输入框')
  }

  const copyAction = () => {
    if (!actionTarget) return
    const text = actionTarget.text
    setActionTarget(null)
    void copyToClipboard(text).then((ok) => {
      api.showToast(ok ? '已复制到剪贴板' : '复制失败，请检查剪贴板权限', ok ? 'success' : 'warn')
    })
  }

  const editAction = () => {
    if (!actionTarget) return
    setDraft(actionTarget.text)
    setActionTarget(null)
    api.haptic(6)
    window.setTimeout(() => taRef.current?.focus(), 0)
    api.showToast('已放入输入框，可二次编辑后发送')
  }

  const rerunAction = () => {
    if (!actionTarget) return
    const text = actionTarget.text
    setActionTarget(null)
    submit(text)
  }

  const renderBlock = (messageId: string, block: LiveBlock, isLast: boolean, streaming: boolean) => {
    if (block.kind === 'tool') {
      return (
        <div className="msg msg--assistant msg--card" key={`${messageId}-${block.id}`}>
          <span className="msg__avatar">
            <BrandMark size={24} />
          </span>
          <div className="msg__content">
            <ToolCard tool={toToolSummary(block, project.path)} onOpenDiff={openProjectDiff} />
          </div>
        </div>
      )
    }
    return (
      <div className="msg msg--assistant" key={`${messageId}-${block.id}`}>
        <span className="msg__avatar">
          <BrandMark size={24} />
        </span>
        <div className="msg__content">
          <PressableBubble text={block.text ?? ''} onLongPress={openMessageActions}>
            <RichText text={block.text ?? ''} />
            {isLast && streaming && <span className="stream-caret" aria-hidden="true" />}
          </PressableBubble>
        </div>
      </div>
    )
  }

  const projectSessions = api.sessionsByProject[project.id] ?? []
  const projectSkills = api.skillsByProject[project.id] ?? []
  const projectDiff = api.diffsByProject[project.id]
  const quickChips =
    messages.length > 0 && !busy && online && !loadingSessionId && recentPrompts.length === 0
      ? ['解释一下改动', '跑一遍测试', '总结未提交改动']
      : []
  const lastMessageTime = messages.length ? messages[messages.length - 1].time : ''
  const dayText = (() => {
    const date = lastMessageTime ? new Date(lastMessageTime) : new Date()
    return Number.isNaN(date.getTime()) ? '今天' : date.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
  })()
  const filteredSkills = projectSkills.filter((skill) => {
    const query = skillQuery.trim().toLocaleLowerCase()
    return !query || `${skill.name} ${skill.id} ${skill.description}`.toLocaleLowerCase().includes(query)
  })
  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)
  const filteredSessions = projectSessions.filter((item) => {
    const query = sessionQuery.trim().toLocaleLowerCase()
    if (query && !`${item.title} ${item.preview}`.toLocaleLowerCase().includes(query)) return false
    const time = Date.parse(item.updatedAt)
    if (sessionRange === 'today' && !(time >= todayStart.getTime())) return false
    if (sessionRange === 'week' && !(Date.now() - time <= 7 * 86_400_000)) return false
    return true
  })
  const notedProjectsCount = api.projects.filter((item) => Boolean(item.note)).length
  const filteredProjects = api.projects
    .filter((item) => {
      if (notedOnly && !item.note) return false
      const query = projectQuery.trim().toLocaleLowerCase()
      return !query || `${item.name} ${item.repo} ${item.branch} ${item.path} ${item.note ?? ''}`.toLocaleLowerCase().includes(query)
    })
    .slice()
    .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)))
  const filteredModels = (api.node?.models ?? []).filter((model) => {
    const query = modelQuery.trim().toLocaleLowerCase()
    return !query || model.toLocaleLowerCase().includes(query)
  })
  const modelGroups = new Map<string, string[]>()
  for (const model of filteredModels) {
    if (model === selectedModel) continue
    const family = modelFamily(model)
    if (!modelGroups.has(family)) modelGroups.set(family, [])
    modelGroups.get(family)!.push(model)
  }
  const modelRow = (model: string) => (
    <button
      key={model}
      type="button"
      className={`thread-item ${selectedModel === model ? 'is-active' : ''}`}
      onClick={() => {
        api.setThreadModel(project.id, thread?.sessionId, model)
        setModelsOpen(false)
        api.haptic(6)
        api.showToast(`后续对话将使用 ${model}`, 'success')
      }}
    >
      <Cpu size={16} className="thread-item__history-icon" />
      <span className="thread-item__body">
        <span className="thread-item__top">
          <strong className="live-model-name">{model}</strong>
        </span>
        <span className="thread-item__preview">{model === selectedModel ? '当前会话使用中' : '只影响当前项目的这个会话'}</span>
      </span>
      {selectedModel === model && (
        <span className="thread-item__check">
          <Check size={14} strokeWidth={2.8} />
        </span>
      )}
    </button>
  )

  return (
    <div className="chat-screen">
      <header className="chat-head">
        <button type="button" className="chat-head__project" onClick={() => setProjectsOpen(true)} aria-label="切换项目">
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
            aria-label="项目历史会话"
            onClick={() => {
              api.requestSessions(project.id)
              setSessionsOpen(true)
            }}
          >
            <History size={18} strokeWidth={2} />
          </button>
        </div>
      </header>

      <div className="chat-context">
        <span className="chat-context__sync">
          <i className={online ? 'pulse-dot' : 'static-dot'} />
          {online ? '真实 CLI' : '节点离线，等待重连'}
        </span>
        <div className="live-chat-tools">
          <button
            type="button"
            className="live-choice-chip"
            onClick={() => setModelsOpen(true)}
            disabled={!availableModels.length}
            aria-label={`选择模型，当前 ${selectedModel}`}
            title={availableModels.length ? `按会话选择模型 · ${selectedModel}` : '未能读取 CLI 模型清单，将使用 CLI 默认模型'}
          >
            <Cpu size={12} strokeWidth={2.2} />
            <span>{shortModelName(selectedModel)}</span>
          </button>
          <button
            type="button"
            className="live-choice-chip live-choice-chip--skill"
            onClick={() => {
              api.requestSkills(project.id)
              setSkillsOpen(true)
            }}
            aria-label="选择已加载技能"
          >
            <Sparkles size={12} strokeWidth={2.2} />
            技能
          </button>
          <button type="button" className="live-choice-chip" onClick={openProjectDiff} aria-label="查看工作区改动">
            <FileDiff size={12} strokeWidth={2.2} />
            <span>改动</span>
          </button>
          <button
            type="button"
            className="live-choice-chip live-choice-chip--skill"
            onClick={() => setProjectInfoOpen(true)}
            aria-label="项目信息"
          >
            <Info size={12} strokeWidth={2.2} />
            <span>项目</span>
          </button>
        </div>
      </div>

      <div className="chat-scroll-wrap">
      <div className="chat-scroll" ref={scrollRef} onScroll={onChatScroll}>
        {messages.length === 0 ? (
          <div className="chat-empty">
            <div className="chat-empty__mark">
              <ProjectMark project={project} size="lg" />
            </div>
            <span className="kicker">REAL SESSION · {api.node?.model?.toUpperCase() ?? 'LIVE'}</span>
            <h2>
              在 {project.name} 里
              <br />
              开始真实对话
            </h2>
            <p>
              {api.permissionMode === 'full'
                ? `当前是完全访问：指令会送到电脑上的 ${agentLabel} CLI，运行命令与改文件都会直接执行，不再弹窗确认。`
                : api.permissionMode === 'edits'
                  ? '当前自动接受编辑：文件修改直接通过，运行命令前仍会弹窗让你确认。'
                  : `指令会通过局域网送到电脑上的 ${agentLabel} CLI，在真实工作区里执行。默认每次询问：读文件直接进行，运行命令或改文件前会弹窗让你确认。`}
            </p>
            <div className="chat-empty__ctx">
              <span>
                <GitBranch size={12} strokeWidth={2.2} />
                {project.branch}
              </span>
              <span>{project.changed > 0 ? `${project.changed} 个变更文件` : '工作区干净'}</span>
              <span>{permission.label}</span>
              {project.note && <span className="chat-empty__note">备注 · {project.note}</span>}
            </div>
            <p className="chat-empty__tip">长按消息气泡（桌面端也可右键）可快捷引用、复制、二次编辑或再次执行整条回复。</p>
            <div className="chat-empty__prompts">
              {EMPTY_PROMPTS.map((prompt) => (
                <button key={prompt} type="button" className="prompt-card" onClick={() => submit(prompt)} disabled={busy || !online || Boolean(loadingSessionId)}>
                  <span className="prompt-card__arrow">&gt;</span>
                  <span>{prompt}</span>
                  <ArrowUp size={14} strokeWidth={2.2} className="prompt-card__send" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {thread?.history && thread.page && (thread.page.hasMore || loadingOlder) && (
              <button
                type="button"
                className="chat-history-more"
                onClick={loadOlder}
                disabled={loadingOlder}
                aria-label="加载更早的历史消息"
              >
                {loadingOlder ? <TypingDots /> : <ArrowUp size={12} strokeWidth={2.4} />}
                <span>
                  {loadingOlder
                    ? '正在加载更早的消息…'
                    : `上滑加载更早消息 · 已显示最近 ${messages.length} / ${thread.page.total} 条`}
                </span>
              </button>
            )}
            <div className="chat-dayline">
              <span>
                {dayText} · {project.name} · {project.branch}
              </span>
            </div>
            {messages.map((message) => {
              if (message.role === 'user') {
                return (
                  <div className="msg msg--user" key={message.id}>
                    <div className="msg__content">
                      <PressableBubble user text={message.text ?? ''} onLongPress={openMessageActions}>
                        {message.text}
                      </PressableBubble>
                      <span className="msg__time msg__time--user">{clockOf(message.time)}</span>
                    </div>
                  </div>
                )
              }

              const blocks = message.blocks ?? []
              const groupedBlocks = groupFileTools(blocks)
              const toolCount = blocks.filter((block) => block.kind === 'tool').length
              const fullText = blocks
                .filter((block) => block.kind === 'text')
                .map((block) => block.text ?? '')
                .join('\n\n')
                .trim()

              return (
                <div className="live-turn" key={message.id}>
                  <TurnHeader
                    label={agentLabel}
                    text={fullText}
                    onLongPress={openMessageActions}
                    onCopy={() => {
                      void copyToClipboard(fullText).then((ok) => {
                        api.showToast(ok ? '已复制整条回复' : '复制失败，请检查剪贴板权限', ok ? 'success' : 'warn')
                      })
                    }}
                    meta={
                      <span>
                        {clockOf(message.time)}
                        {message.durationMs ? ` · ${durationOf(message.durationMs)}` : ''}
                        {toolCount > 0 ? ` · ${toolCount} 次工具调用` : ''}
                      </span>
                    }
                  />

                  {groupedBlocks.map((item, index) => {
                    if (item.type === 'files') {
                      return <FileToolsCard key={`${message.id}-files-${index}`} blocks={item.blocks} cwd={project.path} onOpenDiff={openProjectDiff} />
                    }
                    return renderBlock(
                      message.id,
                      item.block,
                      index === groupedBlocks.length - 1,
                      Boolean(message.streaming),
                    )
                  })}

                  {blocks.length === 0 && message.streaming && (
                    <div className="msg msg--assistant">
                      <span className="msg__avatar">
                        <BrandMark size={24} />
                      </span>
                      <div className="msg__content">
                        <div className="typing-bubble">
                          <TypingDots />
                          <span>正在读取项目上下文…</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {message.error && (
                    <div className={`live-turn__error ${message.stopped ? 'is-muted' : ''}`}>
                      <ShieldAlert size={13} strokeWidth={2.2} />
                      <span>{message.error}</span>
                    </div>
                  )}
                </div>
              )
            })}
            {busy && !messages.some((message) => message.streaming) && (
              <div className="msg msg--assistant">
                <span className="msg__avatar">
                  <BrandMark size={24} />
                </span>
                <div className="msg__content">
                  <div className="typing-bubble">
                    <TypingDots />
                    <span>等待节点确认…</span>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      {!atBottom && (
        <button
          type="button"
          className={`chat-jump ${hasNewBelow ? 'has-new' : ''}`}
          onClick={() => scrollToBottom('smooth')}
          aria-label="回到底部"
        >
          <ArrowDown size={14} strokeWidth={2.4} />
          {hasNewBelow ? '有新内容 · 回到底部' : '回到底部'}
        </button>
      )}
      </div>

      <div className="composer-dock">
        {recentPrompts.length > 0 && (
          <div className="recent-prompts" aria-label="最近指令">
            <span className="recent-prompts__label">
              <History size={12} strokeWidth={2.2} />
              最近
            </span>
            <div className="recent-prompts__scroll">
              {recentPrompts.map((item, index) => (
                <button
                  key={`${index}-${item}`}
                  type="button"
                  className="recent-prompt"
                  title={`填入输入框：${snippet(item, 180)}`}
                  onClick={() => {
                    setDraft(item)
                    api.haptic(6)
                    window.setTimeout(() => taRef.current?.focus(), 0)
                  }}
                >
                  {snippet(item, 46)}
                </button>
              ))}
            </div>
          </div>
        )}
        {quickChips.length > 0 && (
          <div className="quick-chips" aria-label="快捷指令">
            {quickChips.map((chip) => (
              <button key={chip} type="button" className="quick-chip" onClick={() => submit(chip)}>
                {chip}
              </button>
            ))}
          </div>
        )}
        {queued && (
          <div className="composer-queue" role="status">
            <CornerDownRight size={13} strokeWidth={2.4} />
            <span
              className="composer-queue__label"
              title={queuedGuide ? '已打断本轮，将立即发送' : online ? '本轮结束后自动发送' : '节点恢复在线后自动发送'}
            >
              {queuedGuide ? '引导 · 立即发送' : online ? '排队 · 自动发送' : '排队 · 恢复后发送'}
            </span>
            <span className="composer-queue__text" title={queued}>
              {snippet(queued, 60)}
            </span>
            <button
              type="button"
              className="composer-queue__cancel"
              aria-label="取消排队指令"
              onClick={() => {
                setQueued(null)
                setQueuedGuide(false)
                api.showToast('已取消排队指令')
              }}
            >
              <X size={13} strokeWidth={2.5} />
            </button>
          </div>
        )}
        {busy && !queued && (
          <div className="composer-busy-mode" role="radiogroup" aria-label="执行中的发送方式">
            <span className="composer-busy-mode__label">发送方式</span>
            <button
              type="button"
              role="radio"
              aria-checked={busySendMode === 'queue'}
              className={`composer-mode ${busySendMode === 'queue' ? 'is-active' : ''}`}
              onClick={() => {
                setBusySendMode('queue')
                api.haptic(6)
              }}
            >
              排队
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={busySendMode === 'guide'}
              className={`composer-mode ${busySendMode === 'guide' ? 'is-active' : ''}`}
              title="打断当前轮次，立即在同一会话发送"
              onClick={() => {
                setBusySendMode('guide')
                api.haptic(6)
              }}
            >
              引导
            </button>
            <span className="composer-modes__note">
              {busySendMode === 'guide' ? '回车将打断本轮并立即发送' : '回车排队，本轮结束后发送'}
            </span>
          </div>
        )}
        <div className="composer-modes" role="tablist" aria-label="对话模式">
          {CHAT_MODE_OPTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={api.chatMode === item.id}
              className={`composer-mode ${api.chatMode === item.id ? 'is-active' : ''}`}
              title={`${item.title}${busy ? '（本轮运行中，切换将在下一轮生效）' : ''}`}
              onClick={() => {
                api.setChatMode(item.id)
                api.haptic(6)
              }}
            >
              {item.label}
            </button>
          ))}
          <span className="composer-modes__note">
            {api.chatMode === 'plan'
              ? '只分析 · 不改文件不执行'
              : api.chatMode === 'qa'
                ? '只回答 · 需要授权的操作会被拒绝'
                : busy
                  ? '本轮运行中，模式切换下一轮生效'
                  : '默认执行模式'}
          </span>
        </div>
        <form className="composer" onSubmit={onSubmit}>
          <button
            type="button"
            className={`composer__mic ${api.permissionMode === 'full' ? 'is-full' : api.permissionMode === 'edits' ? 'is-write' : ''}`}
            aria-label={`当前${permission.label}，点击切换操作权限`}
            onClick={() => {
              api.haptic(6)
              setPermOpen(true)
            }}
          >
            {api.permissionMode === 'full' ? (
              <Unlock size={17} strokeWidth={2.1} />
            ) : api.permissionMode === 'edits' ? (
              <ShieldAlert size={17} strokeWidth={2.1} />
            ) : (
              <ShieldCheck size={17} strokeWidth={2.1} />
            )}
          </button>
            <textarea
            ref={taRef}
            className="composer__input"
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={
              loadingSessionId
                ? '正在读取历史会话…'
                : online
                  ? busy
                    ? '正在执行，回车可排队下一条…'
                    : '给真实工作区下达指令…'
                  : '节点离线，恢复后可继续'
            }
            aria-label="输入指令"
            enterKeyHint="send"
            disabled={Boolean(loadingSessionId)}
          />
          {busy ? (
            <>
              <button
                type="button"
                className="composer__send composer__send--queue"
                aria-label="本轮结束后发送这条指令"
                title="本轮结束后自动发送"
                disabled={!online || Boolean(loadingSessionId) || draft.trim().length === 0}
                onClick={() => submit()}
              >
                <CornerDownRight size={17} strokeWidth={2.5} />
              </button>
              <button
                type="button"
                className="composer__send is-stop"
                aria-label="停止这一轮"
                onClick={stopCurrent}
              >
                <Square size={15} strokeWidth={2.6} />
              </button>
            </>
          ) : (
            <button
              type="submit"
              className="composer__send"
              disabled={!online || Boolean(loadingSessionId) || draft.trim().length === 0}
              aria-label="发送指令"
            >
              <ArrowUp size={18} strokeWidth={2.6} />
            </button>
          )}
        </form>
        <div className={`composer__hint ${api.permissionMode === 'full' ? 'composer__hint--full' : ''}`}>
          <button
            type="button"
            className="composer__hint-perm"
            aria-label={`切换操作权限，当前${permission.label}`}
            onClick={() => {
              api.haptic(6)
              setPermOpen(true)
            }}
          >
            {permission.hint}
          </button>
          <span className="mono live-composer__meta">
            {online ? api.node?.host : <WifiOff size={11} strokeWidth={2.4} />}
          </span>
        </div>
      </div>

      <Sheet open={projectsOpen} onClose={() => setProjectsOpen(false)} title="切换项目">
        <div className="sheet__head">
          <div>
            <span className="kicker">WORKSPACES / {String(api.projects.length).padStart(2, '0')}</span>
            <h3>选择项目</h3>
          </div>
          <SheetClose onClick={() => setProjectsOpen(false)} />
        </div>
        <label className="live-picker-search">
          <Search size={15} />
          <input
            value={projectQuery}
            onChange={(event) => setProjectQuery(event.target.value)}
            placeholder="搜索项目、仓库、分支或备注"
            aria-label="搜索项目"
          />
        </label>
        <div className="sheet-filter-row">
          <button
            type="button"
            className={`sheet-filter ${notedOnly ? 'is-active' : ''}`}
            aria-pressed={notedOnly}
            onClick={() => setNotedOnly((value) => !value)}
          >
            只看有备注 · {notedProjectsCount}
          </button>
        </div>
        <div className="thread-list">
          {filteredProjects.map((item) => {
            const active = item.id === project.id
            const itemBusy = Boolean(api.busyByProject[item.id])
            return (
              <button
                key={item.id}
                type="button"
                className={`thread-item ${active ? 'is-active' : ''}`}
                disabled={item.exists === false}
                title={item.exists === false ? '目录不存在' : undefined}
                onClick={() => {
                  if (item.exists === false) return
                  onSelectProject(item.id)
                  setProjectsOpen(false)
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
                    <span className="thread-item__time">{api.threadMeta[item.id]?.updatedAt ? clockOf(api.threadMeta[item.id]?.updatedAt) : '新会话'}</span>
                  </span>
                  <span className="thread-item__preview">{previewOf(api.threads[item.id])}</span>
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
        {filteredProjects.length === 0 && (
          <div className="live-picker-empty">
            <Search size={22} />
            <strong>没有匹配的项目</strong>
            <span>换个关键词试试。</span>
          </div>
        )}
        <p className="sheet__foot">切换项目不会中断其它项目正在运行的轮次。</p>
      </Sheet>

      <Sheet open={sessionsOpen} onClose={() => setSessionsOpen(false)} title="项目历史会话">
        <div className="sheet__head">
          <div>
            <span className="kicker">CLI HISTORY / {project.name}</span>
            <h3>读取项目会话</h3>
          </div>
          <SheetClose onClick={() => setSessionsOpen(false)} />
        </div>
        <button
          type="button"
          className="thread-item live-new-session"
          onClick={() => {
            setSessionsOpen(false)
            setResetOpen(true)
          }}
        >
          <span className="live-new-session__icon">
            <RotateCcw size={16} strokeWidth={2.2} />
          </span>
          <span className="thread-item__body">
            <span className="thread-item__top">
              <strong>开启新会话</strong>
            </span>
            <span className="thread-item__preview">清空当前对话引用，不删除桌面上的 CLI 历史</span>
          </span>
        </button>
        {projectSessions.length > 0 && (
          <label className="live-picker-search">
            <Search size={15} />
            <input
              value={sessionQuery}
              onChange={(event) => setSessionQuery(event.target.value)}
              placeholder="搜索会话标题或内容"
              aria-label="搜索历史会话"
            />
          </label>
        )}
        {projectSessions.length > 0 && (
          <div className="chip-row chip-row--compact" role="tablist" aria-label="历史会话时间范围">
            {(
              [
                { id: 'all', label: '全部' },
                { id: 'today', label: '今天' },
                { id: 'week', label: '近 7 天' },
              ] as { id: 'all' | 'today' | 'week'; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={sessionRange === item.id}
                className={`filter-chip filter-chip--sm ${sessionRange === item.id ? 'is-active' : ''}`}
                onClick={() => setSessionRange(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
        {groupSessionsByDay(filteredSessions).map((group) => (
          <div key={group.label} className="live-session-group">
            <span className="live-session-group__label">{group.label}</span>
            <div className="thread-list">
              {group.items.map((item) => {
                const active = thread?.sessionId === item.sessionId
                return (
                  <button
                    key={item.sessionId}
                    type="button"
                    className={`thread-item ${active ? 'is-active' : ''}`}
                    disabled={busy}
                    onClick={() => {
                      if (busy) return
                      setLoadingSessionId(item.sessionId)
                      api.requestThread(project.id, item.sessionId, { limit: HISTORY_INITIAL, offset: 0 })
                      setSessionsOpen(false)
                      api.showToast('已载入历史会话，可继续输入对话。', 'success')
                    }}
                  >
                    <History size={17} className="thread-item__history-icon" />
                    <span className="thread-item__body">
                      <span className="thread-item__top">
                        <strong>{item.title || '未命名会话'}</strong>
                        <span className="thread-item__time">{clockOf(item.updatedAt)}</span>
                      </span>
                      <span className="thread-item__preview">{item.preview || '暂无文本预览'}</span>
                    </span>
                    {active && <span className="thread-item__check"><Check size={14} strokeWidth={2.8} /></span>}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
        {projectSessions.length === 0 ? (
          <div className="live-picker-empty">
            <History size={22} />
            <strong>这个项目还没有可读取的历史会话</strong>
            <span>列表来自桌面 {agentLabel} 保存的本地对话记录。</span>
          </div>
        ) : filteredSessions.length === 0 ? (
          <div className="live-picker-empty">
            <Search size={22} />
            <strong>没有匹配的会话</strong>
            <span>换个关键词或时间范围试试。</span>
          </div>
        ) : null}
        {thread?.sessionId && (
          <p className="sheet__foot">
            继续对话会恢复 <code>{thread.sessionId.slice(0, 8)}</code>…；历史记录较长时会显示最近消息。
          </p>
        )}
      </Sheet>

      <Sheet open={skillsOpen} onClose={() => setSkillsOpen(false)} title="选择已加载技能">
        <div className="sheet__head">
          <div>
            <span className="kicker">DESKTOP SKILLS / {String(projectSkills.length).padStart(2, '0')}</span>
            <h3>快捷使用技能</h3>
          </div>
          <SheetClose onClick={() => setSkillsOpen(false)} />
        </div>
        <label className="live-picker-search">
          <Search size={15} />
          <input
            value={skillQuery}
            onChange={(event) => setSkillQuery(event.target.value)}
            placeholder="搜索技能名称或用途"
            aria-label="搜索技能"
          />
        </label>
        {filteredSkills.length > 0 ? (
          <div className="thread-list live-skill-list">
            {filteredSkills.map((skill: LiveSkill) => (
              <button
                key={`${skill.id}-${skill.name}`}
                type="button"
                className="thread-item live-skill-item"
                onClick={() => {
                  const invocation = `请使用已加载技能「${skill.name}」（skill: ${skill.id}）处理下面的任务：\n`
                  setDraft((current) => (current.trim() ? `${invocation}${current}` : invocation))
                  setSkillsOpen(false)
                  window.setTimeout(() => taRef.current?.focus(), 0)
                  api.haptic(6)
                  api.showToast(`已插入技能：${skill.name}`)
                }}
              >
                <span className="live-skill-item__icon"><Sparkles size={16} /></span>
                <span className="thread-item__body">
                  <span className="thread-item__top"><strong>{skill.name}</strong></span>
                  <span className="thread-item__preview">{skill.description || skill.id}</span>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="live-picker-empty">
            <Sparkles size={22} />
            <strong>{projectSkills.length ? '没有匹配的技能' : '桌面没有发现已加载技能'}</strong>
            <span>技能来自桌面的 CodeBuddy / Agent 技能目录。</span>
          </div>
        )}
        <p className="sheet__foot">选择只会插入可编辑的调用提示，不会自动发送。</p>
      </Sheet>

      <Sheet open={modelsOpen} onClose={() => setModelsOpen(false)} title="选择对话模型">
        <div className="sheet__head">
          <div>
            <span className="kicker">AVAILABLE MODELS / {String(availableModels.length).padStart(2, '0')}</span>
            <h3>当前会话模型</h3>
          </div>
          <SheetClose onClick={() => setModelsOpen(false)} />
        </div>
        {availableModels.length > 0 ? (
          <>
            <label className="live-picker-search">
              <Search size={15} />
              <input
                value={modelQuery}
                onChange={(event) => setModelQuery(event.target.value)}
                placeholder="搜索模型，例如 deepseek、glm、free"
                aria-label="搜索模型"
              />
            </label>
            {filteredModels.includes(selectedModel) && (
              <div className="live-model-current">
                <span className="live-session-group__label">当前会话</span>
                <div className="thread-list live-model-list">{modelRow(selectedModel)}</div>
              </div>
            )}
            {[...modelGroups.entries()].map(([family, items]) => (
              <div key={family} className="live-model-group">
                <span className="live-session-group__label">{family}</span>
                <div className="thread-list live-model-list">{items.map((model) => modelRow(model))}</div>
              </div>
            ))}
            {filteredModels.length === 0 && (
              <div className="live-picker-empty">
                <Search size={22} />
                <strong>没有匹配的模型</strong>
                <span>换个关键词试试。</span>
              </div>
            )}
          </>
        ) : (
          <div className="live-picker-empty">
            <Cpu size={22} />
            <strong>暂时无法读取 CLI 模型清单</strong>
            <span>此轮不传 `--model`，由 {agentLabel} CLI 自行选默认模型；修复模型清单读取后可重新选择。</span>
          </div>
        )}
        <p className="sheet__foot">模型列表从桌面 {agentLabel} CLI 读取；选择后只应用于当前会话。</p>
      </Sheet>

      <Sheet open={resetOpen} onClose={() => setResetOpen(false)} title="开启新会话">
        <div className="sheet__head">
          <div>
            <span className="kicker">NEW SESSION</span>
            <h3>开启新会话</h3>
          </div>
          <SheetClose onClick={() => setResetOpen(false)} />
        </div>
        <p className="live-confirm">
          新会话会清空手机上的对话记录，并让下一轮不再恢复旧会话（<code>session/load</code>）。项目文件不会被删除。
        </p>
        <div className="live-confirm__actions">
          <button
            type="button"
            className="btn btn--paper"
            onClick={() => {
              api.resetThread(project.id)
              setResetOpen(false)
            }}
          >
            清空并开新会话
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => setResetOpen(false)}>
            取消
          </button>
        </div>
        <p className="sheet__foot">
          当前会话：<code>{thread?.sessionId ? thread.sessionId.slice(0, 8) : '尚未建立'}</code>
        </p>
      </Sheet>

      <Sheet open={Boolean(actionTarget)} onClose={() => setActionTarget(null)} title="消息操作">
        <div className="sheet__head">
          <div>
            <span className="kicker">{actionTarget?.role === 'assistant' ? 'ASSISTANT MESSAGE' : 'YOUR MESSAGE'}</span>
            <h3>消息操作</h3>
          </div>
          <SheetClose onClick={() => setActionTarget(null)} />
        </div>
        {actionTarget && (
          <div className="message-action-preview">
            <span>{actionTarget.role === 'assistant' ? `${agentLabel} 回复` : '我发送的内容'}</span>
            <p>{snippet(actionTarget.text, 160)}</p>
          </div>
        )}
        <div className="message-actions">
          <button type="button" className="message-action" onClick={quoteAction}>
            <span className="message-action__icon message-action__icon--quote">
              <Quote size={17} strokeWidth={2.1} />
            </span>
            <span className="message-action__body">
              <b>快捷引用</b>
              <small>以引用块插入输入框，在它基础上继续提问</small>
            </span>
          </button>
          <button type="button" className="message-action" onClick={copyAction}>
            <span className="message-action__icon message-action__icon--copy">
              <Copy size={17} strokeWidth={2.1} />
            </span>
            <span className="message-action__body">
              <b>复制</b>
              <small>复制这条消息的完整文字到剪贴板</small>
            </span>
          </button>
          <button type="button" className="message-action" onClick={editAction}>
            <span className="message-action__icon message-action__icon--edit">
              <PencilLine size={17} strokeWidth={2.1} />
            </span>
            <span className="message-action__body">
              <b>二次编辑</b>
              <small>放回输入框，修改后再发送</small>
            </span>
          </button>
          <button type="button" className="message-action" onClick={rerunAction}>
            <span className="message-action__icon message-action__icon--rerun">
              <RotateCw size={17} strokeWidth={2.1} />
            </span>
            <span className="message-action__body">
              <b>再次执行</b>
              <small>把这条内容作为新指令立即再发一次</small>
            </span>
          </button>
        </div>
        <p className="sheet__foot">长按任意用户消息或 {agentLabel} 文字回复可打开这个菜单。</p>
      </Sheet>

      <Sheet open={projectInfoOpen} onClose={() => setProjectInfoOpen(false)} title="项目信息">
        <div className="sheet__head">
          <div>
            <span className="kicker">PROJECT / {project.name}</span>
            <h3>项目信息</h3>
          </div>
          <SheetClose onClick={() => setProjectInfoOpen(false)} />
        </div>
        <div className="live-project-info">
          <div>
            <span>路径</span>
            <b>{project.path}</b>
          </div>
          <div>
            <span>分支</span>
            <b>{project.branch}</b>
          </div>
          <div>
            <span>仓库</span>
            <b>{project.repo}</b>
          </div>
          {project.group && (
            <div>
              <span>分组</span>
              <b>{project.group}</b>
            </div>
          )}
          <div>
            <span>改动</span>
            <b>{project.changed > 0 ? `${project.changed} 个文件` : '工作区干净'}</b>
          </div>
          <div>
            <span>最近活动</span>
            <b title={project.lastActive}>{relativeOf(project.lastActive)}</b>
          </div>
          <div>
            <span>备注</span>
            <b>{project.note || '暂无备注'}</b>
          </div>
          <div>
            <span>收藏</span>
            <b>{project.favorite ? '已收藏' : '未收藏'}</b>
          </div>
          <div>
            <span>目录</span>
            <b>{project.exists === false ? '不存在' : '可用'}</b>
          </div>
        </div>
        <div className="live-confirm__actions">
          <button
            type="button"
            className="btn btn--paper"
            onClick={() => {
              void copyToClipboard(project.path).then((ok) => {
                api.showToast(ok ? '已复制项目路径' : '复制失败，请检查剪贴板权限', ok ? 'success' : 'warn')
              })
            }}
          >
            复制路径
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              setProjectInfoOpen(false)
              openProjectDiff()
            }}
          >
            查看改动
          </button>
        </div>
        <p className="sheet__foot">只读信息；文件树与提交详情请在电脑端查看。</p>
      </Sheet>

      <DiffSheet
        open={diffOpen}
        files={projectDiff?.files ?? null}
        loading={projectDiff?.loading}
        error={projectDiff?.error}
        truncated={projectDiff?.truncated}
        hint="只读预览 · git diff HEAD + 未跟踪文件"
        onClose={() => setDiffOpen(false)}
      />

      <PermissionSheet open={permOpen} mode={api.permissionMode} onClose={() => setPermOpen(false)} onSelect={selectPermission} />

      {!online && (
        <button type="button" className="live-reconnect" onClick={onOpenPair}>
          <WifiOff size={13} strokeWidth={2.4} />
          节点离线 · 点这里检查连接
        </button>
      )}
    </div>
  )
}

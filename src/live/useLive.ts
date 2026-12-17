import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  LiveApproval,
  LiveChatMode,
  LiveConfig,
  LiveMessage,
  LiveNode,
  LivePermissionMode,
  LiveNotice,
  LiveProject,
  LiveSession,
  LiveSkill,
  LiveStatus,
  LiveThread,
  LiveThreadMeta,
} from './types'
import type { DiffFile, ToastItem } from '../types'
import { pushRecentPrompt } from './recentPrompts.mjs'
import { reconnectSessionFor, runningProjectIds, threadBusy } from './reconnect.mjs'
import { isConnectionStale, stopEscalation } from './heartbeat.mjs'
import { mergeHistoryPage } from './historyPage.mjs'

const NOTICE_KEY = 'cb-pocket-live-notices'
const LEGACY_WRITE_KEY = 'cb-pocket-allow-write'
const PERMISSION_KEY = 'cb-pocket-permission'
const CHAT_MODE_KEY = 'cb-pocket-chat-mode'
const HAPTIC_KEY = 'cb-pocket-haptics'
const RECENT_KEY = 'cb-pocket-recent-prompts'

function loadRecentPrompts(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const clean: Record<string, string[]> = {}
    for (const [projectId, value] of Object.entries(parsed)) {
      if (!Array.isArray(value)) continue
      const list = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 5)
      if (list.length) clean[projectId] = list
    }
    return clean
  } catch {
    return {}
  }
}

function loadPermissionMode(): LivePermissionMode {
  try {
    const stored = localStorage.getItem(PERMISSION_KEY)
    if (stored === 'ask' || stored === 'edits' || stored === 'full') return stored
    return localStorage.getItem(LEGACY_WRITE_KEY) === 'true' ? 'edits' : 'ask'
  } catch {
    return 'ask'
  }
}

function loadChatMode(): LiveChatMode {
  try {
    const stored = localStorage.getItem(CHAT_MODE_KEY)
    if (stored === 'execute' || stored === 'plan' || stored === 'qa') return stored
  } catch {
    /* ignore */
  }
  return 'execute'
}

function loadNotices(): LiveNotice[] {
  try {
    const raw = localStorage.getItem(NOTICE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as LiveNotice[]).slice(0, 60) : []
  } catch {
    return []
  }
}

function loadBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : raw === 'true'
  } catch {
    return fallback
  }
}

function emptyThread(projectId: string): LiveThread {
  return { projectId, sessionId: null, messages: [], updatedAt: new Date().toISOString() }
}

function metaOf(thread: LiveThread): LiveThreadMeta {
  const last = thread.messages[thread.messages.length - 1]
  const preview = last
    ? last.role === 'user'
      ? last.text ?? ''
      : (last.blocks ?? []).filter((block) => block.kind === 'text').map((block) => block.text ?? '').join(' ')
    : ''
  return {
    updatedAt: thread.updatedAt ?? new Date().toISOString(),
    messageCount: thread.messages.length,
    preview: preview.slice(0, 120),
    sessionId: thread.sessionId,
    model: thread.model,
  }
}

function wsEndpoint(config: LiveConfig): string {
  const base = config.base || (typeof location !== 'undefined' ? location.origin : 'http://localhost:8787')
  const url = new URL(base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = '/ws'
  url.search = ''
  url.hash = ''
  return url.toString()
}

export function useLive(config: LiveConfig) {
  const [status, setStatus] = useState<LiveStatus>('connecting')
  const [node, setNode] = useState<LiveNode | null>(null)
  const [projects, setProjects] = useState<LiveProject[]>([])
  const [threads, setThreads] = useState<Record<string, LiveThread>>({})
  const [serverMeta, setServerMeta] = useState<Record<string, LiveThreadMeta>>({})
  const [skillsByProject, setSkillsByProject] = useState<Record<string, LiveSkill[]>>({})
  const [sessionsByProject, setSessionsByProject] = useState<Record<string, LiveSession[]>>({})
  const [diffsByProject, setDiffsByProject] = useState<
    Record<string, { files: DiffFile[]; truncated: boolean; error?: string; loading: boolean }>
  >({})
  const [pendingApprovals, setPendingApprovals] = useState<LiveApproval[]>([])
  const [notices, setNotices] = useState<LiveNotice[]>(loadNotices)
  const [busyByProject, setBusyByProject] = useState<Record<string, boolean>>({})
  const [permissionMode, setPermissionModeState] = useState<LivePermissionMode>(loadPermissionMode)
  const [chatMode, setChatModeState] = useState<LiveChatMode>(loadChatMode)
  const [recentPrompts, setRecentPrompts] = useState<Record<string, string[]>>(loadRecentPrompts)
  const [haptics, setHapticsState] = useState(() => loadBool(HAPTIC_KEY, true))
  const [toast, setToast] = useState<ToastItem | null>(null)
  const [lastError, setLastError] = useState<string | null>(null)

  const wsRef = useRef<WebSocket | null>(null)
  const nodeRef = useRef<LiveNode | null>(null)
  const threadsRef = useRef(threads)
  const loadedRef = useRef<Set<string>>(new Set())
  const requestedSessionRef = useRef<Record<string, string | null>>({})
  const pendingRef = useRef<Map<string, { timer: number; projectId: string }>>(new Map())
  const noteWaitersRef = useRef<Map<string, { resolve: (ok: boolean) => void; timer: number }>>(new Map())
  const favoriteWaitersRef = useRef<Map<string, { resolve: (ok: boolean) => void; timer: number }>>(new Map())
  const agentWaitersRef = useRef<Map<string, { target: string; resolve: (ok: boolean) => void; timer: number }>>(new Map())
  const diffRequestsRef = useRef<Record<string, { id: string; timer: number }>>({})
  const permissionRollbackRef = useRef<Map<string, { timer: number; previous: LivePermissionMode; mode: LivePermissionMode }>>(
    new Map(),
  )
  const busyRef = useRef(busyByProject)
  // 半死连接检测：记录最近一次收到任意帧（含 pong）的时间。
  const lastFrameRef = useRef(Date.now())
  // 停止请求的升级计时器与已重发次数，按项目记录。
  const stopTimersRef = useRef<Map<string, number>>(new Map())
  const stopAttemptsRef = useRef<Map<string, number>>(new Map())
  // 服务端确认的运行中项目：重连后线程快照可能是历史视图，不能用它把执行中状态覆盖成空闲。
  const runningRef = useRef<Record<string, boolean>>({})
  const pingRef = useRef<{
    id: string
    started: number
    resolve: (rtt: number | null) => void
    timer: number
  } | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const toastSeqRef = useRef(0)
  const permissionModeRef = useRef(permissionMode)
  const hapticsRef = useRef(haptics)

  threadsRef.current = threads
  nodeRef.current = node
  permissionModeRef.current = permissionMode
  hapticsRef.current = haptics
  busyRef.current = busyByProject

  useEffect(() => {
    try {
      localStorage.setItem(PERMISSION_KEY, permissionMode)
    } catch {
      /* ignore */
    }
  }, [permissionMode])

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_MODE_KEY, chatMode)
    } catch {
      /* ignore */
    }
  }, [chatMode])

  useEffect(() => {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recentPrompts))
    } catch {
      /* ignore */
    }
  }, [recentPrompts])

  const rememberPrompt = useCallback((projectId: string, text: string) => {
    const value = text.trim()
    if (!projectId || !value) return
    setRecentPrompts((prev) => pushRecentPrompt(prev, projectId, value))
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(HAPTIC_KEY, String(haptics))
    } catch {
      /* ignore */
    }
  }, [haptics])

  useEffect(() => {
    try {
      localStorage.setItem(NOTICE_KEY, JSON.stringify(notices.slice(0, 60)))
    } catch {
      /* ignore */
    }
  }, [notices])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    }
  }, [])

  const showToast = useCallback((text: string, tone: ToastItem['tone'] = 'default') => {
    toastSeqRef.current += 1
    const id = toastSeqRef.current
    setToast({ id, text, tone })
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => {
      setToast((current) => (current?.id === id ? null : current))
    }, 2800)
  }, [])

  const haptic = useCallback((pattern: number | number[] = 10) => {
    if (!hapticsRef.current) return
    try {
      navigator.vibrate?.(pattern)
    } catch {
      /* unsupported */
    }
  }, [])

  const setBusy = useCallback((projectId: string, value: boolean) => {
    setBusyByProject((prev) => (prev[projectId] === value ? prev : { ...prev, [projectId]: value }))
  }, [])

  const updateThread = useCallback((projectId: string, updater: (thread: LiveThread) => LiveThread) => {
    setThreads((prev) => {
      const current = prev[projectId] ?? emptyThread(projectId)
      const next = updater(current)
      threadsRef.current = { ...prev, [projectId]: next }
      return { ...prev, [projectId]: next }
    })
  }, [])

  const threadMeta = useMemo(() => {
    const merged: Record<string, LiveThreadMeta> = { ...serverMeta }
    for (const [projectId, thread] of Object.entries(threads)) {
      merged[projectId] = metaOf(thread)
    }
    return merged
  }, [serverMeta, threads])

  const clearPending = useCallback((requestId?: string) => {
    if (!requestId) return ''
    const entry = pendingRef.current.get(requestId)
    if (entry) window.clearTimeout(entry.timer)
    pendingRef.current.delete(requestId)
    return entry?.projectId ?? ''
  }, [])

  const clearStopWatch = useCallback((projectId: string) => {
    const timer = stopTimersRef.current.get(projectId)
    if (timer) window.clearTimeout(timer)
    stopTimersRef.current.delete(projectId)
    stopAttemptsRef.current.delete(projectId)
  }, [])

  const clearAllStopWatches = useCallback(() => {
    for (const timer of stopTimersRef.current.values()) window.clearTimeout(timer)
    stopTimersRef.current.clear()
    stopAttemptsRef.current.clear()
  }, [])

  const trackPermissionRollback = useCallback(
    (requestId: string | undefined, previous: LivePermissionMode, mode: LivePermissionMode) => {
      if (!requestId || previous === mode) return
      const existing = permissionRollbackRef.current.get(requestId)
      if (existing) window.clearTimeout(existing.timer)
      const timer = window.setTimeout(() => permissionRollbackRef.current.delete(requestId), 10_000)
      permissionRollbackRef.current.set(requestId, { timer, previous, mode })
    },
    [],
  )

  const rollbackPermission = useCallback((requestId?: string) => {
    if (!requestId) return
    const entry = permissionRollbackRef.current.get(requestId)
    if (!entry) return
    window.clearTimeout(entry.timer)
    permissionRollbackRef.current.delete(requestId)
    // 只有当前仍停留在失败的目标档位时才回滚，避免覆盖用户之后的手动选择。
    if (permissionModeRef.current === entry.mode) {
      permissionModeRef.current = entry.previous
      setPermissionModeState(entry.previous)
    }
  }, [])

  const handleMessage = useCallback(
    (payload: Record<string, unknown>) => {
      const type = String(payload.type || '')
      const projectId = typeof payload.projectId === 'string' ? payload.projectId : ''

      if (type === 'ready') {
        setStatus('online')
        setLastError(null)
        const readyNode = (payload.node as LiveNode) ?? null
        const previousAgent = nodeRef.current?.agent
        nodeRef.current = readyNode
        setNode(readyNode)
        if (readyNode?.agent && previousAgent && readyNode.agent !== previousAgent) {
          threadsRef.current = {}
          setThreads({})
          setServerMeta({})
          loadedRef.current.clear()
          requestedSessionRef.current = {}
          setSessionsByProject({})
          setDiffsByProject({})
          setSkillsByProject({})
          setBusyByProject({})
          runningRef.current = {}
        }
        setProjects((payload.projects as LiveProject[]) ?? [])
        const summary = (payload.threads as Record<string, LiveThreadMeta>) ?? {}
        setServerMeta(summary)
        setNotices(((payload.notices as LiveNotice[]) ?? []).slice(0, 60))
        setPendingApprovals((payload.pendingAsks as LiveApproval[]) ?? [])
        // 断线前的发送请求结局未知：丢掉等待计时器，以服务端的运行中快照为准。
        for (const [requestId, entry] of pendingRef.current) {
          window.clearTimeout(entry.timer)
          pendingRef.current.delete(requestId)
        }
        const running = runningProjectIds(payload.running)
        runningRef.current = Object.fromEntries([...running].map((id) => [id, true]))
        setBusyByProject(Object.fromEntries([...running].map((id) => [id, true])))
        // 重连后以节点快照为准，旧的停止升级计时全部作废。
        clearAllStopWatches()
        for (const id of loadedRef.current) {
          const requested = requestedSessionRef.current[id]
          const liveSessionId = summary[id]?.sessionId ?? null
          // 运行中，或离线期间节点上的实时线程已经换了会话时，必须拉实时线程；
          // 否则沿用上次浏览的历史会话，并允许节点在历史读不到时回退到实时线程。
          const preferLive = running.has(id) || Boolean(summary[id] && requested && requested !== liveSessionId)
          const sessionId = reconnectSessionFor(preferLive, requested)
          wsRef.current?.send(
            JSON.stringify({ type: 'thread:get', projectId: id, ...(sessionId ? { sessionId, fallback: true } : {}) }),
          )
        }
        return
      }

      if (type === 'unauthorized') {
        setStatus('unauthorized')
        setPendingApprovals([])
        setLastError(String(payload.message || '配对已失效，请重新配对。'))
        return
      }

      if (type === 'approval:request') {
        const approval = payload.approval as LiveApproval | undefined
        if (!approval?.id) return
        setPendingApprovals((prev) => [...prev.filter((item) => item.id !== approval.id), approval])
        return
      }

      if (type === 'approval:resolved') {
        const id = String(payload.id || '')
        if (!id) return
        setPendingApprovals((prev) => prev.filter((item) => item.id !== id))
        return
      }

      if (type === 'note') {
        if (!projectId) return
        const note = String(payload.note || '')
        setProjects((prev) => prev.map((project) => (project.id === projectId ? { ...project, note } : project)))
        const waiter = noteWaitersRef.current.get(projectId)
        if (waiter) {
          window.clearTimeout(waiter.timer)
          noteWaitersRef.current.delete(projectId)
          waiter.resolve(true)
        }
        return
      }

      if (type === 'favorite') {
        if (!projectId) return
        const favorite = Boolean(payload.favorite)
        setProjects((prev) => prev.map((project) => (project.id === projectId ? { ...project, favorite } : project)))
        const waiter = favoriteWaitersRef.current.get(projectId)
        if (waiter) {
          window.clearTimeout(waiter.timer)
          favoriteWaitersRef.current.delete(projectId)
          waiter.resolve(true)
        }
        return
      }

      if (type === 'pong') {
        const waiter = pingRef.current
        const id = typeof payload.id === 'string' ? payload.id : ''
        if (waiter && (!id || id === waiter.id)) {
          window.clearTimeout(waiter.timer)
          pingRef.current = null
          waiter.resolve(Date.now() - waiter.started)
        }
        return
      }

      if (type === 'projects') {
        setProjects((payload.projects as LiveProject[]) ?? [])
        return
      }

      if (type === 'diff') {
        if (!projectId) return
        const requestId = typeof payload.requestId === 'string' ? payload.requestId : ''
        const record = diffRequestsRef.current[projectId]
        // 迟到/旧请求的响应不能覆盖新一次请求。
        if (requestId && record && record.id !== requestId) return
        if (record) {
          window.clearTimeout(record.timer)
          delete diffRequestsRef.current[projectId]
        }
        const files = Array.isArray(payload.files) ? (payload.files as DiffFile[]) : []
        setDiffsByProject((prev) => ({
          ...prev,
          [projectId]: {
            files,
            truncated: Boolean(payload.truncated),
            error: typeof payload.error === 'string' ? payload.error : undefined,
            loading: false,
          },
        }))
        return
      }

      if (type === 'skills') {
        const key = projectId || 'global'
        setSkillsByProject((prev) => ({ ...prev, [key]: (payload.skills as LiveSkill[]) ?? [] }))
        return
      }

      if (type === 'sessions') {
        if (!projectId) return
        setSessionsByProject((prev) => ({ ...prev, [projectId]: (payload.sessions as LiveSession[]) ?? [] }))
        return
      }

      if (type === 'node') {
        const nextNode = (payload.node as LiveNode) ?? null
        const previousAgent = nodeRef.current?.agent
        setNode(nextNode)
        nodeRef.current = nextNode
        if (nextNode?.agent && previousAgent && nextNode.agent !== previousAgent) {
          // 驱动切换后，旧驱动的实时线程/历史选择/技能都不再适用，清掉让当前页面重新拉取。
          threadsRef.current = {}
          setThreads({})
          setServerMeta({})
          loadedRef.current.clear()
          requestedSessionRef.current = {}
          setSessionsByProject({})
          setDiffsByProject({})
          setSkillsByProject({})
          setBusyByProject({})
          runningRef.current = {}
        }
        if (nextNode?.agent) {
          for (const [requestId, waiter] of agentWaitersRef.current) {
            if (waiter.target !== nextNode.agent) continue
            window.clearTimeout(waiter.timer)
            agentWaitersRef.current.delete(requestId)
            waiter.resolve(true)
          }
        }
        return
      }

      if (type === 'thread') {
        const thread = payload.thread as LiveThread | undefined
        if (!thread || !projectId) return
        // 节点在历史会话读不到时回退到了实时线程：清掉记住的旧会话，避免每次重连都再试。
        const missingSessionId = typeof payload.missingSessionId === 'string' ? payload.missingSessionId : ''
        if (missingSessionId && requestedSessionRef.current[projectId] === missingSessionId) {
          requestedSessionRef.current[projectId] = null
        }
        // 历史分页：offset>0 的页是更早的消息，拼到当前线程前面而不是整体替换。
        const nextThread = mergeHistoryPage(threadsRef.current[projectId], thread)
        loadedRef.current.add(projectId)
        threadsRef.current = { ...threadsRef.current, [projectId]: nextThread }
        setThreads((prev) => ({ ...prev, [projectId]: nextThread }))
        setServerMeta((prev) => ({ ...prev, [projectId]: metaOf(nextThread) }))
        setBusy(projectId, threadBusy(nextThread, Boolean(runningRef.current[projectId])))
        return
      }

      if (type === 'thread:model') {
        const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : ''
        const model = typeof payload.model === 'string' ? payload.model : ''
        updateThread(projectId, (thread) =>
          (!sessionId ? !thread.sessionId : thread.sessionId === sessionId) && model
            ? { ...thread, model }
            : thread,
        )
        return
      }

      if (type === 'turn:start') {
        const requestId = String(payload.requestId || '')
        clearPending(requestId)
        const userMessage = payload.userMessage as LiveMessage | undefined
        const messageId = String(payload.messageId || '')
        // 实时线程已接管这个项目：重连时不要再按旧历史会话补拉。
        requestedSessionRef.current[projectId] = null
        runningRef.current[projectId] = true
        updateThread(projectId, (thread) => {
          const messages = [...thread.messages]
          if (userMessage && !messages.some((message) => message.id === userMessage.id)) {
            messages.push(userMessage)
          }
          if (messageId && !messages.some((message) => message.id === messageId)) {
            messages.push({
              id: messageId,
              role: 'assistant',
              time: String(payload.at || new Date().toISOString()),
              blocks: [],
              streaming: true,
            })
          }
          return { ...thread, history: false, messages, updatedAt: new Date().toISOString() }
        })
        setBusy(projectId, true)
        return
      }

      if (type === 'turn:text') {
        const messageId = String(payload.messageId || '')
        const blockId = String(payload.blockId || '')
        const delta = String(payload.text || '')
        updateThread(projectId, (thread) => ({
          ...thread,
          messages: thread.messages.map((message) => {
            if (message.id !== messageId) return message
            const blocks = [...(message.blocks ?? [])]
            const index = blocks.findIndex((block) => block.id === blockId)
            if (index === -1) {
              blocks.push({ id: blockId, kind: 'text', text: delta })
            } else {
              blocks[index] = { ...blocks[index], text: `${blocks[index].text ?? ''}${delta}` }
            }
            return { ...message, blocks, streaming: true }
          }),
        }))
        return
      }

      if (type === 'turn:tool') {
        const messageId = String(payload.messageId || '')
        const blockId = String(payload.blockId || '')
        updateThread(projectId, (thread) => ({
          ...thread,
          messages: thread.messages.map((message) => {
            if (message.id !== messageId) return message
            const blocks = [...(message.blocks ?? [])]
            const index = blocks.findIndex((block) => block.id === blockId)
            const nextBlock = {
              id: blockId,
              kind: 'tool' as const,
              name: String(payload.name || '工具'),
              toolId: typeof payload.toolId === 'string' ? payload.toolId : undefined,
              input: payload.input,
              status: 'running' as const,
            }
            if (index === -1) blocks.push(nextBlock)
            else blocks[index] = { ...blocks[index], ...nextBlock }
            return { ...message, blocks, streaming: true }
          }),
        }))
        return
      }

      if (type === 'turn:tool-result') {
        const messageId = String(payload.messageId || '')
        const blockId = String(payload.blockId || '')
        updateThread(projectId, (thread) => ({
          ...thread,
          messages: thread.messages.map((message) => {
            if (message.id !== messageId) return message
            const blocks = (message.blocks ?? []).map((block) =>
              block.id === blockId
                ? {
                    ...block,
                    output: String(payload.output || ''),
                    isError: Boolean(payload.isError),
                    status: payload.isError ? ('error' as const) : ('done' as const),
                  }
                : block,
            )
            return { ...message, blocks }
          }),
        }))
        return
      }

      if (type === 'turn:reset') {
        const messageId = String(payload.messageId || '')
        updateThread(projectId, (thread) => ({
          ...thread,
          messages: thread.messages.map((message) =>
            message.id === messageId ? { ...message, blocks: [] } : message,
          ),
        }))
        return
      }

      if (type === 'turn:done') {
        const messageId = String(payload.messageId || '')
        clearPending(String(payload.requestId || ''))
        clearStopWatch(projectId)
        updateThread(projectId, (thread) => ({
          ...thread,
          sessionId: typeof payload.sessionId === 'string' ? payload.sessionId : thread.sessionId,
          updatedAt: new Date().toISOString(),
          messages: thread.messages.map((message) =>
            message.id === messageId
              ? {
                  ...message,
                  streaming: false,
                  ok: Boolean(payload.ok),
                  error: typeof payload.error === 'string' ? payload.error : undefined,
                  durationMs: typeof payload.durationMs === 'number' ? payload.durationMs : null,
                  stopped: Boolean(payload.stopped),
                  blocks: (message.blocks ?? []).map((block) =>
                    block.kind === 'tool' && block.status === 'running'
                      ? { ...block, status: block.isError ? ('error' as const) : ('done' as const) }
                      : block,
                  ),
                }
              : message,
          ),
        }))
        setBusy(projectId, false)
        runningRef.current[projectId] = false
        if (projectId) {
          const askRequestId = String(payload.requestId || '')
          setPendingApprovals((prev) =>
            prev.filter((item) => !(item.projectId === projectId && (!askRequestId || item.turnRequestId === askRequestId))),
          )
        }
        return
      }

      if (type === 'notice') {
        const notice = payload.notice as LiveNotice | undefined
        if (!notice) return
        setNotices((prev) => [notice, ...prev.filter((item) => item.id !== notice.id)].slice(0, 60))
        return
      }

      if (type === 'error') {
        const message = String(payload.message || '节点返回了错误')
        const requestId = String(payload.requestId || '')
        // 只有仍在等待开始的 chat:send 被拒时才解除 busy；运行中切换权限失败不能把发送键放出来。
        const pendingProject = clearPending(requestId)
        if (pendingProject) setBusy(pendingProject, false)
        rollbackPermission(requestId)
        const agentWaiter = agentWaitersRef.current.get(requestId)
        if (agentWaiter) {
          window.clearTimeout(agentWaiter.timer)
          agentWaitersRef.current.delete(requestId)
          agentWaiter.resolve(false)
        }
        if (projectId) {
          for (const map of [noteWaitersRef.current, favoriteWaitersRef.current]) {
            const waiter = map.get(projectId)
            if (waiter) {
              window.clearTimeout(waiter.timer)
              map.delete(projectId)
              waiter.resolve(false)
            }
          }
        }
        setLastError(message)
        showToast(message, 'warn')
        return
      }
    },
    [clearAllStopWatches, clearPending, clearStopWatch, rollbackPermission, setBusy, showToast, updateThread],
  )

  useEffect(() => {
    let disposed = false
    let socket: WebSocket | null = null
    let retryTimer = 0
    let pingTimer = 0
    let attempt = 0
    let fatal = false

    const connect = () => {
      if (disposed) return
      setStatus(attempt === 0 ? 'connecting' : 'offline')
      try {
        socket = new WebSocket(wsEndpoint(config))
      } catch {
        setStatus('offline')
        retryTimer = window.setTimeout(connect, 2000)
        return
      }
      wsRef.current = socket

      socket.onopen = () => {
        attempt = 0
        lastFrameRef.current = Date.now()
        socket?.send(JSON.stringify({ type: 'hello', token: config.token }))
        window.clearInterval(pingTimer)
        pingTimer = window.setInterval(() => {
          if (socket?.readyState !== 1) return
          // 55s 内一帧都没收到（pong 也算帧）：连接半死，主动关闭触发重连与状态重同步。
          if (isConnectionStale(lastFrameRef.current, Date.now())) {
            try {
              socket.close()
            } catch {
              /* ignore */
            }
            return
          }
          socket.send(JSON.stringify({ type: 'ping' }))
        }, 25_000)
      }

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string') return
        lastFrameRef.current = Date.now()
        try {
          const parsed = JSON.parse(event.data) as Record<string, unknown>
          if (parsed.type === 'unauthorized') fatal = true
          handleMessage(parsed)
        } catch {
          /* 忽略无法解析的帧 */
        }
      }

      socket.onclose = (event) => {
        window.clearInterval(pingTimer)
        clearAllStopWatches()
        if (pingRef.current) {
          window.clearTimeout(pingRef.current.timer)
          pingRef.current.resolve(null)
          pingRef.current = null
        }
        for (const map of [noteWaitersRef.current, favoriteWaitersRef.current]) {
          for (const waiter of map.values()) {
            window.clearTimeout(waiter.timer)
            waiter.resolve(false)
          }
          map.clear()
        }
        for (const waiter of agentWaitersRef.current.values()) {
          window.clearTimeout(waiter.timer)
          waiter.resolve(false)
        }
        agentWaitersRef.current.clear()
        for (const entry of permissionRollbackRef.current.values()) window.clearTimeout(entry.timer)
        permissionRollbackRef.current.clear()
        if (disposed) return
        if (fatal || event.code === 4001) {
          setStatus('unauthorized')
          setBusyByProject({})
          setPendingApprovals([])
          return
        }
        setStatus('offline')
        setBusyByProject({})
        setPendingApprovals([])
        const delay = Math.min(10_000, 800 * 2 ** attempt)
        attempt += 1
        retryTimer = window.setTimeout(connect, delay)
      }

      socket.onerror = () => {
        /* onclose 会负责重连 */
      }
    }

    connect()
    return () => {
      disposed = true
      window.clearTimeout(retryTimer)
      window.clearInterval(pingTimer)
      clearAllStopWatches()
      for (const entry of pendingRef.current.values()) window.clearTimeout(entry.timer)
      pendingRef.current.clear()
      for (const map of [noteWaitersRef.current, favoriteWaitersRef.current]) {
        for (const waiter of map.values()) {
          window.clearTimeout(waiter.timer)
          waiter.resolve(false)
        }
        map.clear()
      }
      for (const waiter of agentWaitersRef.current.values()) {
        window.clearTimeout(waiter.timer)
        waiter.resolve(false)
      }
      agentWaitersRef.current.clear()
      for (const entry of permissionRollbackRef.current.values()) window.clearTimeout(entry.timer)
      permissionRollbackRef.current.clear()
      if (pingRef.current) {
        window.clearTimeout(pingRef.current.timer)
        pingRef.current.resolve(null)
        pingRef.current = null
      }
      socket?.close()
      wsRef.current = null
    }
  }, [clearAllStopWatches, config.base, config.token, handleMessage])

  const sendFrame = useCallback((payload: Record<string, unknown>): boolean => {
    const socket = wsRef.current
    if (!socket || socket.readyState !== 1) {
      showToast('节点已断开，正在重连…', 'warn')
      return false
    }
    socket.send(JSON.stringify(payload))
    return true
  }, [showToast])

  const pingNode = useCallback(
    (timeout = 3000): Promise<number | null> =>
      new Promise((resolve) => {
        const socket = wsRef.current
        if (!socket || socket.readyState !== 1) {
          resolve(null)
          return
        }
        if (pingRef.current) {
          window.clearTimeout(pingRef.current.timer)
          pingRef.current.resolve(null)
        }
        const id = `ping-${Date.now().toString(36)}`
        const timer = window.setTimeout(() => {
          if (pingRef.current?.id !== id) return
          pingRef.current = null
          resolve(null)
        }, timeout)
        pingRef.current = { id, started: Date.now(), resolve, timer }
        socket.send(JSON.stringify({ type: 'ping', id }))
      }),
    [],
  )

  const requestThread = useCallback(
    (projectId: string, sessionId?: string | null, page?: { limit: number; offset?: number }) => {
      loadedRef.current.add(projectId)
      // 没显式指定时沿用这个项目上一次选中的历史会话；显式 null 表示强制拉实时线程。
      const selected = sessionId === undefined ? requestedSessionRef.current[projectId] ?? null : sessionId
      requestedSessionRef.current[projectId] = selected || null
      const socket = wsRef.current
      if (socket?.readyState === 1) {
        socket.send(
          JSON.stringify({
            type: 'thread:get',
            projectId,
            ...(selected ? { sessionId: selected } : {}),
            ...(page?.limit ? { limit: page.limit, offset: page.offset ?? 0 } : {}),
          }),
        )
      }
    },
    [],
  )

  const requestSkills = useCallback((projectId?: string) => {
    sendFrame({ type: 'skills:list', ...(projectId ? { projectId } : {}) })
  }, [sendFrame])

  const requestSessions = useCallback((projectId: string) => {
    sendFrame({ type: 'sessions:list', projectId })
  }, [sendFrame])

  const sendMessage = useCallback(
    (
      projectId: string,
      rawText: string,
      options?: { permissionMode?: LivePermissionMode; chatMode?: LiveChatMode; model?: string; sessionId?: string },
    ) => {
      const text = rawText.trim()
      if (!text) return false
      const requestId = `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      const mode = options?.permissionMode ?? permissionModeRef.current
      const ok = sendFrame({
        type: 'chat:send',
        projectId,
        text: text.slice(0, 8000),
        requestId,
        permissionMode: mode,
        chatMode: options?.chatMode ?? chatMode,
        allowWrite: mode !== 'ask',
        ...(options?.model ? { model: options.model } : {}),
        ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
      })
      if (!ok) return false
      rememberPrompt(projectId, text)
      setBusy(projectId, true)
      const timer = window.setTimeout(() => {
        const entry = pendingRef.current.get(requestId)
        if (!entry) return
        pendingRef.current.delete(requestId)
        setBusy(entry.projectId, false)
        showToast('节点没有响应这一轮，检查终端日志。', 'warn')
      }, 10_000)
      pendingRef.current.set(requestId, { timer, projectId })
      return true
    },
    [chatMode, rememberPrompt, sendFrame, setBusy, showToast],
  )

  const stopTurn = useCallback(
    (projectId: string) => {
      if (!sendFrame({ type: 'chat:stop', projectId })) return
      haptic(14)
      clearStopWatch(projectId)
      // 停止请求没有回执：到点仍 busy 时按连接存活情况升级（重发 / 强制重连 / 提示）。
      const schedule = (attempt: number) => {
        const timer = window.setTimeout(() => {
          stopTimersRef.current.delete(projectId)
          const action = stopEscalation({
            busy: Boolean(busyRef.current[projectId]),
            stale: isConnectionStale(lastFrameRef.current, Date.now()),
            retried: attempt > 0,
          })
          if (action === 'none') return
          if (action === 'reconnect') {
            showToast('连接已失联，正在重连以恢复运行状态…', 'warn')
            try {
              wsRef.current?.close()
            } catch {
              /* ignore */
            }
            return
          }
          if (action === 'resend') {
            stopAttemptsRef.current.set(projectId, attempt + 1)
            try {
              wsRef.current?.send(JSON.stringify({ type: 'chat:stop', projectId }))
            } catch {
              /* ignore */
            }
            showToast('节点还没结束本轮，已再次发送停止请求…', 'warn')
            schedule(attempt + 1)
            return
          }
          showToast('节点仍在执行，请在桌面终端查看日志。', 'warn')
        }, 6000)
        stopTimersRef.current.set(projectId, timer)
      }
      schedule(0)
    },
    [clearStopWatch, haptic, sendFrame, showToast],
  )

  const respondApproval = useCallback(
    (id: string, decision: 'allow' | 'reject', options?: { permissionMode?: LivePermissionMode }) => {
      const ok = sendFrame({
        type: 'approval:respond',
        id,
        decision,
        ...(options?.permissionMode ? { permissionMode: options.permissionMode } : {}),
      })
      if (ok) haptic(decision === 'allow' ? 10 : 14)
      return ok
    },
    [haptic, sendFrame],
  )

  const setPermissionMode = useCallback(
    (mode: LivePermissionMode, projectId?: string) => {
      if (mode !== 'ask' && mode !== 'edits' && mode !== 'full') return
      const previous = permissionModeRef.current
      if (mode === previous) return
      setPermissionModeState(mode)
      permissionModeRef.current = mode
      // 显式指定项目时只影响那个项目；未指定时应用到所有正在运行的轮次（例如在「我的」页切档）。
      const targets = projectId
        ? [projectId]
        : Object.entries(busyRef.current)
            .filter(([, busy]) => busy)
            .map(([id]) => id)
      if (!targets.length) return
      const requestId = `perm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      let sent = false
      for (const target of targets) {
        if (sendFrame({ type: 'permission:set', projectId: target, mode, requestId })) sent = true
      }
      if (sent) trackPermissionRollback(requestId, previous, mode)
    },
    [sendFrame, trackPermissionRollback],
  )

  const setChatMode = useCallback((mode: LiveChatMode) => {
    if (mode !== 'execute' && mode !== 'plan' && mode !== 'qa') return
    setChatModeState(mode)
  }, [])

  const allowApprovalFull = useCallback(
    (id: string) => {
      const previous = permissionModeRef.current
      const requestId = `appr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      const ok = sendFrame({
        type: 'approval:respond',
        id,
        decision: 'allow',
        permissionMode: 'full',
        requestId,
      })
      if (!ok) return false
      if (previous !== 'full') {
        setPermissionModeState('full')
        permissionModeRef.current = 'full'
        trackPermissionRollback(requestId, previous, 'full')
      }
      haptic(10)
      return true
    },
    [haptic, sendFrame, trackPermissionRollback],
  )

  const resetThread = useCallback(
    (projectId: string) => {
      if (sendFrame({ type: 'thread:reset', projectId })) {
        requestedSessionRef.current[projectId] = null
        runningRef.current[projectId] = false
        setBusy(projectId, false)
        showToast('已开启新会话')
      }
    },
    [sendFrame, setBusy, showToast],
  )

  const refreshProjects = useCallback(() => {
    if (sendFrame({ type: 'projects:refresh' })) showToast('正在重新扫描空间…')
  }, [sendFrame, showToast])

  const requestProjectDiff = useCallback(
    (projectId: string) => {
      if (!projectId) return
      const id = `diff-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      const previous = diffRequestsRef.current[projectId]
      if (previous) window.clearTimeout(previous.timer)
      setDiffsByProject((prev) => ({
        ...prev,
        [projectId]: { files: prev[projectId]?.files ?? [], truncated: false, loading: true },
      }))
      if (!sendFrame({ type: 'diff:get', projectId, requestId: id })) {
        setDiffsByProject((prev) => ({
          ...prev,
          [projectId]: { files: prev[projectId]?.files ?? [], truncated: false, loading: false, error: '节点已断开，无法读取改动。' },
        }))
        return
      }
      const timer = window.setTimeout(() => {
        if (diffRequestsRef.current[projectId]?.id !== id) return
        delete diffRequestsRef.current[projectId]
        setDiffsByProject((prev) => {
          const current = prev[projectId]
          if (!current?.loading) return prev
          return { ...prev, [projectId]: { ...current, loading: false, error: '读取工作区改动超时，请检查节点连接后重试。' } }
        })
      }, 15_000)
      diffRequestsRef.current[projectId] = { id, timer }
    },
    [sendFrame],
  )

  const setAgent = useCallback(
    (agentId: string): Promise<boolean> =>
      new Promise((resolve) => {
        const socket = wsRef.current
        if (!socket || socket.readyState !== 1) {
          showToast('节点已断开，正在重连…', 'warn')
          resolve(false)
          return
        }
        const requestId = `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
        const timer = window.setTimeout(() => {
          const waiter = agentWaitersRef.current.get(requestId)
          if (!waiter) return
          agentWaitersRef.current.delete(requestId)
          resolve(false)
          showToast('节点没有确认切换 Agent，请重试。', 'warn')
        }, 15_000)
        agentWaitersRef.current.set(requestId, { target: agentId, resolve, timer })
        socket.send(JSON.stringify({ type: 'agent:set', agent: agentId, requestId }))
      }),
    [showToast],
  )

  const setProjectFavorite = useCallback(
    (projectId: string, favorite: boolean): Promise<boolean> =>
      new Promise((resolve) => {
        const socket = wsRef.current
        if (!socket || socket.readyState !== 1) {
          showToast('节点已断开，正在重连…', 'warn')
          resolve(false)
          return
        }
        const previous = favoriteWaitersRef.current.get(projectId)
        if (previous) {
          window.clearTimeout(previous.timer)
          previous.resolve(false)
          favoriteWaitersRef.current.delete(projectId)
        }
        const requestId = `fav-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
        const timer = window.setTimeout(() => {
          const waiter = favoriteWaitersRef.current.get(projectId)
          if (!waiter) return
          favoriteWaitersRef.current.delete(projectId)
          resolve(false)
          showToast('节点没有确认收藏状态，请重试。', 'warn')
        }, 8000)
        favoriteWaitersRef.current.set(projectId, { resolve, timer })
        socket.send(JSON.stringify({ type: 'favorite:set', projectId, favorite, requestId }))
      }),
    [showToast],
  )

  const setProjectNote = useCallback(
    (projectId: string, note: string): Promise<boolean> =>
      new Promise((resolve) => {
        const socket = wsRef.current
        if (!socket || socket.readyState !== 1) {
          showToast('节点已断开，正在重连…', 'warn')
          resolve(false)
          return
        }
        const previous = noteWaitersRef.current.get(projectId)
        if (previous) {
          window.clearTimeout(previous.timer)
          previous.resolve(false)
          noteWaitersRef.current.delete(projectId)
        }
        const requestId = `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
        const timer = window.setTimeout(() => {
          const waiter = noteWaitersRef.current.get(projectId)
          if (!waiter) return
          noteWaitersRef.current.delete(projectId)
          resolve(false)
          showToast('节点没有确认备注保存，请重试。', 'warn')
        }, 8000)
        noteWaitersRef.current.set(projectId, { resolve, timer })
        socket.send(JSON.stringify({ type: 'note:set', projectId, note, requestId }))
      }),
    [showToast],
  )

  const setModel = useCallback(
    (model: string) => {
      if (sendFrame({ type: 'model:set', model })) {
        setNode((prev) => (prev ? { ...prev, model } : prev))
      }
    },
    [sendFrame],
  )

  const setThreadModel = useCallback(
    (projectId: string, sessionId: string | null | undefined, model: string) => {
      if (!(node?.models ?? []).includes(model)) {
        showToast('这个模型不在桌面节点当前可用列表中。', 'warn')
        return
      }
      updateThread(projectId, (thread) => ({ ...thread, model }))
      sendFrame({ type: 'thread:model', projectId, sessionId: sessionId || '', model })
    },
    [node, sendFrame, showToast, updateThread],
  )

  const markNoticeRead = useCallback((noticeId: string) => {
    setNotices((prev) => prev.map((notice) => (notice.id === noticeId ? { ...notice, read: true } : notice)))
  }, [])

  const markAllRead = useCallback(() => {
    setNotices((prev) => prev.map((notice) => ({ ...notice, read: true })))
  }, [])

  const unreadNotices = useMemo(() => notices.filter((notice) => !notice.read).length, [notices])
  const running = useMemo(
    () => Object.entries(busyByProject).filter(([, value]) => value).map(([projectId]) => projectId),
    [busyByProject],
  )

  return {
    status,
    node,
    projects,
    threads,
    threadMeta,
    skillsByProject,
    sessionsByProject,
    diffsByProject,
    pendingApprovals,
    notices,
    unreadNotices,
    busyByProject,
    running,
    permissionMode,
    chatMode,
    recentPrompts,
    haptics,
    toast,
    lastError,
    showToast,
    haptic,
    pingNode,
    requestThread,
    requestSkills,
    requestSessions,
    requestProjectDiff,
    sendMessage,
    stopTurn,
    respondApproval,
    allowApprovalFull,
    resetThread,
    refreshProjects,
    setAgent,
    setProjectNote,
    setProjectFavorite,
    setModel,
    setThreadModel,
    markNoticeRead,
    markAllRead,
    setPermissionMode,
    setChatMode,
    setHaptics: setHapticsState,
  }
}

export type LiveApi = ReturnType<typeof useLive>

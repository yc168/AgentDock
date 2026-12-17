export interface LiveConfig {
  /** 节点地址；空字符串表示与页面同源（Vite 代理或节点自己托管）。 */
  base: string
  token: string
  savedAt: string
  label?: string
}

export interface LiveAgentOption {
  id: string
  label: string
  available: boolean
}

export interface LiveNode {
  name: string
  version: string
  host: string
  platform: string
  model: string
  models: string[]
  cliReady: boolean
  /** 当前 Agent 驱动：codebuddy / codex */
  agent?: string
  agentLabel?: string
  agents?: LiveAgentOption[]
}

export interface LiveSkill {
  id: string
  name: string
  description: string
}

export interface LiveSession {
  sessionId: string
  projectId: string
  title: string
  preview: string
  updatedAt: string
  messageCount: number | null
  truncated: boolean
}

export interface LiveProject {
  id: string
  name: string
  path: string
  repo: string
  branch: string
  changed: number
  glyph: string
  color: string
  tint: string
  lastActive: string
  /** 项目/客户分组（来自路径里的「项目资料/<项目名>/…」） */
  group?: string
  /** 目录是否仍存在；CodeBuddy 客户端里已删除目录的空间会标 false */
  exists?: boolean
  /** 客户端会话数（与本地 JSONL 会话数取较大值） */
  sessionCount?: number
  /** 节点侧的备注（追加显示，不改原名） */
  note?: string
  /** 是否收藏置顶（保存在节点） */
  favorite?: boolean
}

export interface LiveBlock {
  id: string
  kind: 'text' | 'tool'
  text?: string
  name?: string
  toolId?: string
  input?: unknown
  output?: string
  isError?: boolean
  status?: 'running' | 'done' | 'error'
}

export interface LiveMessage {
  id: string
  role: 'user' | 'assistant'
  time: string
  text?: string
  blocks?: LiveBlock[]
  streaming?: boolean
  ok?: boolean
  error?: string
  stopped?: boolean
  durationMs?: number | null
}

export interface LiveThread {
  projectId: string
  sessionId?: string | null
  model?: string | null
  history?: boolean
  updatedAt?: string
  messages: LiveMessage[]
  /** 历史会话分页信息：只在按 limit 读取时出现 */
  page?: LivePageInfo
}

export interface LivePageInfo {
  /** 整个历史会话可读消息总数 */
  total: number
  /** 本页之前已从末尾加载过的条数 */
  offset: number
  /** 本页返回的条数 */
  limit: number
  /** 还有更早的消息可加载 */
  hasMore: boolean
}

export interface LiveNotice {
  id: string
  type: 'done' | 'error' | 'info'
  title: string
  body: string
  at: string
  read?: boolean
  projectId?: string
}

export interface LiveApproval {
  id: string
  projectId: string
  turnRequestId?: string
  messageId?: string
  toolCallId?: string
  toolName: string
  title?: string
  kind?: string
  rawInput?: Record<string, unknown>
  createdAt?: string
}

export interface LiveThreadMeta {
  updatedAt: string
  messageCount: number
  preview: string
  sessionId?: string | null
  model?: string | null
}

export type LiveStatus = 'connecting' | 'online' | 'offline' | 'unauthorized'

/** ask=每次询问（默认）、edits=自动接受编辑、full=完全访问（跳过全部确认） */
export type LivePermissionMode = 'ask' | 'edits' | 'full'

/** 对话三模式：执行（默认）/ 计划（只分析）/ 问答（只回答） */
export type LiveChatMode = 'execute' | 'plan' | 'qa'

export type LiveTab = 'home' | 'projects' | 'chat' | 'inbox' | 'me'

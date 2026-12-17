export type TabId = 'home' | 'projects' | 'chat' | 'inbox' | 'me'

export type ProjectStatus = 'active' | 'attention' | 'idle'

export type Risk = 'low' | 'medium' | 'high'

export type ApprovalKind = 'push' | 'deploy' | 'shell'

export type ApprovalState = 'pending' | 'approved' | 'rejected'

export interface Commit {
  hash: string
  message: string
  time: string
  author: string
}

export interface FileChange {
  path: string
  status: 'M' | 'A' | 'D'
  additions: number
  deletions: number
}

export interface DiffLine {
  type: 'ctx' | 'add' | 'del' | 'hunk'
  text: string
}

export interface DiffFile {
  path: string
  status: 'M' | 'A' | 'D'
  additions: number
  deletions: number
  lines: DiffLine[]
}

export type DiffMap = Record<string, DiffFile[]>

export interface Project {
  id: string
  name: string
  repo: string
  description: string
  path: string
  branch: string
  glyph: string
  color: string
  tint: string
  language: string
  changed: number
  additions: number
  deletions: number
  testsPassed: number
  testsTotal: number
  todo: number
  status: ProjectStatus
  favorite: boolean
  lastActive: string
  runSummary?: string
  runProgress?: number
  commits: Commit[]
  files: FileChange[]
  diffId?: string
  threadId: string
}

export interface Approval {
  id: string
  projectId: string
  kind: ApprovalKind
  title: string
  command: string
  reason: string
  detail?: string
  note?: string
  risk: Risk
  requestedAt: string
  state: ApprovalState
  branch?: string
}

export interface TestSummary {
  passed: number
  total: number
  duration: string
  coverage?: string
  failed?: {
    name: string
    expected: string
    actual: string
  }
}

export interface ToolSummary {
  name: string
  summary: string
  detail: string
  status: 'done' | 'running'
  files?: FileChange[]
  diffId?: string
  expandable?: boolean
  isError?: boolean
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  kind: 'text' | 'tool' | 'approval' | 'tests' | 'notice'
  text?: string
  time: string
  streaming?: boolean
  tool?: ToolSummary
  tests?: TestSummary
  approvalId?: string
}

export interface Thread {
  projectId: string
  messages: ChatMessage[]
  updatedAt: string
}

export interface Notice {
  id: string
  type: 'done' | 'error' | 'info'
  title: string
  body: string
  time: string
  read: boolean
  projectId?: string
  action?: 'chat' | 'inbox'
}

export interface Settings {
  approvalAlerts: boolean
  finishAlerts: boolean
  autoReadOnly: boolean
  haptics: boolean
}

export interface ToastItem {
  id: number
  text: string
  tone?: 'default' | 'success' | 'warn'
}

export interface RunStep {
  label: string
  meta: string
  state: 'done' | 'active' | 'wait' | 'failed'
}

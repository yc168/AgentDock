import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createInitialThreads,
  initialApprovals,
  initialNotices,
  initialProjects,
  initialSettings,
  nextId,
  nowClock,
} from '../data'
import type {
  Approval,
  ChatMessage,
  Notice,
  Project,
  Settings,
  Thread,
  ToastItem,
} from '../types'

type ExtraMessage = Omit<ChatMessage, 'id' | 'time'>

interface ReplyPlan {
  text: string
  extra?: ExtraMessage[]
  newApproval?: Approval
}

interface DeployResult {
  command: string
  url: string
}

function deployInfo(project: Project): DeployResult {
  switch (project.id) {
    case 'checkout-api':
      return { command: 'pnpm deploy --env preview', url: 'https://preview.checkout-api.acme.dev' }
    case 'nebula-console':
      return { command: 'pnpm build && pnpm preview:deploy', url: 'https://preview.nebula-console.acme.dev' }
    case 'ledger-core':
      return { command: './gradlew bootRun --args="--spring.profiles.active=preview"', url: 'https://preview.ledger-core.acme.dev' }
    case 'docs-site':
      return { command: 'pnpm build && pnpm deploy:preview', url: 'https://preview.docs-site.acme.dev' }
    default:
      return { command: 'terraform plan -var-file=preview.tfvars', url: 'https://preview.infra-live.acme.dev' }
  }
}

function sanitizePrompt(prompt: string): string {
  return prompt.replace(/\s+/g, ' ').trim().slice(0, 120)
}

function buildReply(
  projectId: string,
  prompt: string,
  approvals: Approval[],
  projects: Project[],
  hasHistory: boolean,
): ReplyPlan {
  const project = projects.find((p) => p.id === projectId) ?? projects[0]
  const text = prompt.toLowerCase()
  const has = (...words: string[]) => words.some((word) => text.includes(word))
  const pendingPush = approvals.find((a) => a.id === 'apr-push')
  const pendingDeploy = approvals.find((a) => a.projectId === projectId && a.kind === 'deploy' && a.state === 'pending')
  const testLine =
    project.testsTotal > 0
      ? `${project.testsPassed}/${project.testsTotal} 项测试通过`
      : '没有配置自动测试，工作区干净'

  /* ------------------------------- 部署到预览环境 ------------------------------ */
  if (has('部署', '发布到', '上线', 'deploy')) {
    if (pendingDeploy) {
      return { text: '预览部署还在等你的授权，点一下对话里的审批卡片就行。' }
    }
    const info = deployInfo(project)
    const approval: Approval = {
      id: nextId('apr'),
      projectId,
      kind: 'deploy',
      title: '部署到预览环境',
      command: info.command,
      reason: `用当前分支 ${project.branch} 构建并发布到 preview 环境，不影响生产流量。`,
      detail: project.changed > 0 ? `${project.changed} files · +${project.additions} −${project.deletions}` : '当前工作区干净',
      note: '只会更新 preview 环境，不会触碰 production，也不会执行数据库迁移。',
      risk: 'medium',
      requestedAt: '刚刚',
      state: 'pending',
      branch: project.branch,
    }
    return {
      text: '可以。发布到 preview 环境需要你额外授权一次，我已经把请求放在下面：',
      extra: [{ role: 'assistant', kind: 'approval', approvalId: approval.id }],
      newApproval: approval,
    }
  }

  /* ---------------------------------- 创建 PR --------------------------------- */
  if (has('pull request', 'pr', '合并请求')) {
    if (project.id === 'checkout-api') {
      if (pendingPush?.state === 'pending') {
        return { text: 'PR 需要先推送分支，而上一步推送还没获批。点一下上面的批准卡片，我接着就创建。' }
      }
      if (pendingPush?.state === 'rejected') {
        return { text: '分支还没有推送到远端，所以暂时不能创建 PR。需要的话，先重新允许推送。' }
      }
      return {
        text: 'PR 已创建好，标题和变更摘要都按提交记录自动整理：',
        extra: [
          {
            role: 'assistant',
            kind: 'tool',
            tool: {
              name: '创建 Pull Request',
              summary: 'PR #128 · feat/idempotent-callbacks → main',
              status: 'done',
              detail:
                'https://github.com/acme/checkout-api/pull/128\n\n✓ 2 commits   ✓ 4 files changed   ✓ 18/18 checks passed\n标题：fix(payment): make callback handling idempotent',
            },
          },
        ],
      }
    }
    return {
      text: `\`${project.name}\` 当前分支 \`${project.branch}\` 还没有推送到远端，暂时没有可创建 PR 的差异。要我先把改动整理成一个提交吗？`,
    }
  }

  /* --------------------------------- 提交 / 推送 -------------------------------- */
  if (has('提交', '推送', 'push', 'commit', '合并')) {
    if (project.id === 'checkout-api') {
      if (pendingPush?.state === 'pending') {
        return { text: '还差你点一下批准：推送请求就在上面的卡片里。批准后我会立刻推送到 `origin/feat/idempotent-callbacks`。' }
      }
      if (pendingPush?.state === 'rejected') {
        return { text: '推送刚才被拒绝了，分支只保留在本地。要我重新发起一次推送请求吗？' }
      }
      return { text: '已经推送过了，`origin/feat/idempotent-callbacks` 和本地一致。需要我顺手创建一个 PR 吗？' }
    }
    if (project.changed > 0) {
      return {
        text: `\`${project.name}\` 的工作区还有 ${project.changed} 个未提交文件（+${project.additions} −${project.deletions}）。我先确认测试状态，再把提交计划发给你确认。`,
      }
    }
    return { text: `\`${project.branch}\` 工作区是干净的，没有需要提交的改动。` }
  }

  /* ---------------------------------- 跑测试 ---------------------------------- */
  if (has('测试', 'test', '覆盖率')) {
    if (project.id === 'docs-site') {
      return {
        text: '这个仓库没有配置测试脚本。我跑了 `astro check` 和链接检查，0 errors、0 warnings，可以放心继续。',
        extra: [{ role: 'assistant', kind: 'tests', tests: { passed: 24, total: 24, duration: '6.3s' } }],
      }
    }
    if (project.id === 'infra-live') {
      return {
        text: '`terraform validate` 和 `tflint` 都通过了，两个文件的格式也没有问题：',
        extra: [{ role: 'assistant', kind: 'tests', tests: { passed: 12, total: 12, duration: '4.8s' } }],
      }
    }
    if (project.id === 'ledger-core') {
      return {
        text: '回归还在收尾：30/31 通过，只剩负数金额的舍入用例。修好符号处理后我会再跑一轮完整回归。',
        extra: [
          {
            role: 'assistant',
            kind: 'tests',
            tests: {
              passed: 30,
              total: 31,
              duration: '9.8s',
              coverage: '78.6%',
              failed: {
                name: 'RoundingPolicyTest › rounds half up for negative amounts',
                expected: 'BigDecimal("-10.01")',
                actual: 'BigDecimal("-10.00")',
              },
            },
          },
        ],
      }
    }
    return {
      text: `我又跑了一遍完整回归：${project.testsTotal} 项全部通过（${project.id === 'checkout-api' ? '12.4s' : '8.1s'} ），没有新增警告。`,
      extra: [
        {
          role: 'assistant',
          kind: 'tests',
          tests: {
            passed: project.testsTotal,
            total: project.testsTotal,
            duration: project.id === 'checkout-api' ? '12.4s' : '8.1s',
            coverage: project.id === 'checkout-api' ? '84.2%' : '81.7%',
          },
        },
      ],
    }
  }

  /* ------------------------------- 解释改动 / 风险 ------------------------------ */
  if (has('解释', '为什么', '原理', '风险', '怎么改', '幂等', 'review', '审阅')) {
    if (project.id === 'checkout-api') {
      return {
        text:
          '这次改动只做了一件事：让同一个回调事件最多入账一次。\n\n' +
          '1. 入口先取 `x-idempotency-key`，没有就退回事件 ID。\n' +
          '2. 用唯一索引 `INSERT … ON CONFLICT DO NOTHING` 抢占幂等键，并发请求里只有一个能成功。\n' +
          '3. 抢占失败说明是重试，直接返回 `200 { deduped: true }`，不再写账本。\n\n' +
          '主要风险是「占位成功但入账失败」会留下脏键，所以占位记录 15 分钟后由清理任务回收，重试可以重新占位。',
      }
    }
    if (project.id === 'ledger-core') {
      return {
        text:
          '这次修复把舍入口径从银行家舍入统一成了财务要求的 `HALF_UP`，并集中到 `RoundingPolicy`。\n\n' +
          '需要留意的是负数金额：先对绝对值进位、再还原符号，才能得到 `-10.01`。目前就差这一条用例，修完后再看分账 `allocate` 的尾差分配是否会影响旧数据。',
      }
    }
    if (project.changed === 0) {
      return { text: `\`${project.name}\` 当前没有未提交改动，最近一次提交是 \`${project.commits[0]?.hash ?? '—'}\`。需要我带你过一遍项目结构吗？` }
    }
    const files = project.files.slice(0, 2).map((file) => `\`${file.path}\``).join('、')
    return {
      text:
        `我快速审阅了 \`${project.name}\` 当前分支的改动，主要集中在 ${files}，现有接口保持不变，回滚成本低。\n\n` +
        `需要留意的是边界条件和测试覆盖：目前 ${testLine}。整体风险可控，可以在预览环境验收后再合并。`,
    }
  }

  /* --------------------------------- 查看 Diff -------------------------------- */
  if (has('diff', '改动', '改了什么', '变更', '文件')) {
    const files = project.files
    if (!project.diffId || files.length === 0) {
      return { text: `\`${project.name}\` 工作区是干净的，没有未提交的改动可以展示。` }
    }
    return {
      text: `都在这里了：${files.length} 个文件，+${project.additions} −${project.deletions}。点开下面的卡片可以逐行查看改动。`,
      extra: [
        {
          role: 'assistant',
          kind: 'tool',
          tool: {
            name: '编辑文件',
            summary: `修改 ${files.length} 个文件 · +${project.additions} −${project.deletions}`,
            status: 'done',
            diffId: project.diffId,
            detail: files.map((file) => `${file.path}   +${file.additions} −${file.deletions}`).join('\n'),
            files,
          },
        },
      ],
    }
  }

  /* --------------------------------- 并发边界 --------------------------------- */
  if (has('并发', '边界', '重试', '竞态')) {
    if (project.id === 'checkout-api') {
      return {
        text:
          '并发边界我重新核对了一遍：\n\n' +
          '• 同一幂等键 3 个并发请求：唯一索引保证只有 1 个成功占位，其余 2 个返回 `deduped: true`。\n' +
          '• 占位后入账抛错：不会写入已处理标记，幂等键交给清理任务回收，重试可以重新占位。\n' +
          '• 不同幂等键：各自独立入账，互不阻塞。\n\n' +
          '现有用例 `dedupes concurrent retries in parallel` 已经覆盖第一条和第三条，要我把「入账抛错后重试」也补成测试吗？',
      }
    }
    return {
      text: `我检查了 \`${project.name}\` 当前分支的并发路径，没有发现新的共享可变状态；${project.changed > 0 ? '改动集中在纯计算和界面错误映射，不涉及并发写入。' : '工作区干净，没有待审查的并发改动。'}`,
    }
  }

  /* ---------------------------------- 默认回复 --------------------------------- */
  const cleaned = sanitizePrompt(prompt)
  if (hasHistory) {
    return {
      text:
        `收到。我在 \`${project.name}\` 的上下文里记下了你的指令：\n\n` +
        `> ${cleaned}\n\n` +
        `当前分支 \`${project.branch}\`，${testLine}。我先读相关文件，找到最小改动点后把方案发给你确认。`,
    }
  }
  return {
    text:
      `好的，我先在 \`${project.name}\` 里熟悉一下上下文。当前分支 \`${project.branch}\`，${testLine}。\n\n` +
      '你更希望我先做哪一类：读代码梳理结构、修一个具体问题，还是补测试或文档？',
  }
}

export function useBuddy() {
  const [projects, setProjects] = useState<Project[]>(initialProjects)
  const [approvals, setApprovals] = useState<Approval[]>(initialApprovals)
  const [notices, setNotices] = useState<Notice[]>(initialNotices)
  const [threads, setThreads] = useState<Record<string, Thread>>(createInitialThreads)
  const [pushDone, setPushDone] = useState(false)
  const [settings, setSettings] = useState<Settings>(() => {
    try {
      const raw = localStorage.getItem('cb-pocket-settings')
      if (raw) return { ...initialSettings, ...(JSON.parse(raw) as Partial<Settings>) }
    } catch {
      /* ignore malformed storage */
    }
    return initialSettings
  })
  const [busyByProject, setBusyByProject] = useState<Record<string, boolean>>({})
  const [typingByProject, setTypingByProject] = useState<Record<string, boolean>>({})
  const [toast, setToast] = useState<ToastItem | null>(null)

  const busyRef = useRef<Record<string, boolean>>({})
  const approvalsRef = useRef(approvals)
  const projectsRef = useRef(projects)
  const threadsRef = useRef(threads)
  const settingsRef = useRef(settings)
  const timersRef = useRef<number[]>([])
  const toastTimerRef = useRef<number | null>(null)
  const toastSeqRef = useRef(0)

  approvalsRef.current = approvals
  projectsRef.current = projects
  threadsRef.current = threads
  settingsRef.current = settings

  useEffect(() => {
    try {
      localStorage.setItem('cb-pocket-settings', JSON.stringify(settings))
    } catch {
      /* storage can be unavailable in private mode */
    }
  }, [settings])

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => {
        window.clearTimeout(id)
        window.clearInterval(id)
      })
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    }
  }, [])

  const later = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms)
    timersRef.current.push(id)
    return id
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
    if (!settingsRef.current.haptics) return
    try {
      navigator.vibrate?.(pattern)
    } catch {
      /* unsupported */
    }
  }, [])

  const updateSetting = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }))
  }, [])

  const appendMessage = useCallback((projectId: string, message: ChatMessage) => {
    setThreads((prev) => {
      const thread = prev[projectId] ?? { projectId, messages: [], updatedAt: '' }
      return {
        ...prev,
        [projectId]: { projectId, messages: [...thread.messages, message], updatedAt: message.time },
      }
    })
  }, [])

  const updateMessage = useCallback((projectId: string, messageId: string, updater: (message: ChatMessage) => ChatMessage) => {
    setThreads((prev) => {
      const thread = prev[projectId]
      if (!thread) return prev
      return {
        ...prev,
        [projectId]: {
          ...thread,
          messages: thread.messages.map((message) => (message.id === messageId ? updater(message) : message)),
        },
      }
    })
  }, [])

  const setBusy = useCallback((projectId: string, value: boolean) => {
    busyRef.current = { ...busyRef.current, [projectId]: value }
    setBusyByProject((prev) => ({ ...prev, [projectId]: value }))
  }, [])

  const setTyping = useCallback((projectId: string, value: boolean) => {
    setTypingByProject((prev) => ({ ...prev, [projectId]: value }))
  }, [])

  const pushNotice = useCallback((notice: Omit<Notice, 'id'>) => {
    setNotices((prev) => [{ ...notice, id: nextId('n') }, ...prev])
  }, [])

  const finishReply = useCallback(
    (projectId: string, extras: ExtraMessage[]) => {
      if (extras.length === 0) {
        later(() => setBusy(projectId, false), 140)
        return
      }
      extras.forEach((extra, index) => {
        later(
          () => {
            appendMessage(projectId, { ...extra, id: nextId('a'), time: nowClock() })
            if (index === extras.length - 1) {
              later(() => setBusy(projectId, false), 220)
            }
          },
          300 + index * 420,
        )
      })
    },
    [appendMessage, later, setBusy],
  )

  const streamReply = useCallback(
    (projectId: string, plan: ReplyPlan) => {
      const messageId = nextId('a')
      const time = nowClock()
      setTyping(projectId, false)
      appendMessage(projectId, {
        id: messageId,
        role: 'assistant',
        kind: 'text',
        text: '',
        time,
        streaming: true,
      })

      const chars = Array.from(plan.text)
      let cursor = 0
      const step = chars.length > 180 ? 5 : chars.length > 90 ? 3 : 2
      const interval = window.setInterval(() => {
        cursor = Math.min(chars.length, cursor + step)
        const finished = cursor >= chars.length
        updateMessage(projectId, messageId, (message) => ({
          ...message,
          text: chars.slice(0, cursor).join(''),
          streaming: !finished,
        }))
        if (finished) {
          window.clearInterval(interval)
          finishReply(projectId, plan.extra ?? [])
        }
      }, 24)
      timersRef.current.push(interval)
    },
    [appendMessage, finishReply, setTyping, updateMessage],
  )

  const sendMessage = useCallback(
    (projectId: string, rawText: string) => {
      const text = rawText.trim()
      if (!text) return
      if (busyRef.current[projectId]) {
        showToast('CodeBuddy 还在回复上一条指令', 'warn')
        return
      }
      const hasHistory = (threadsRef.current[projectId]?.messages.length ?? 0) > 0
      const plan = buildReply(projectId, text, approvalsRef.current, projectsRef.current, hasHistory)
      setBusy(projectId, true)
      setTyping(projectId, true)
      appendMessage(projectId, { id: nextId('u'), role: 'user', kind: 'text', text, time: nowClock() })
      if (plan.newApproval) {
        const approval = plan.newApproval
        setApprovals((prev) => [...prev, approval])
      }
      later(() => streamReply(projectId, plan), 820)
    },
    [appendMessage, later, setBusy, setTyping, showToast, streamReply],
  )

  const resolveApproval = useCallback(
    (approvalId: string, decision: 'approve' | 'reject') => {
      const approval = approvalsRef.current.find((item) => item.id === approvalId)
      if (!approval || approval.state !== 'pending') return
      const project = projectsRef.current.find((item) => item.id === approval.projectId) ?? projectsRef.current[0]
      const nextState = decision === 'approve' ? 'approved' : 'rejected'

      approvalsRef.current = approvalsRef.current.map((item) =>
        item.id === approvalId ? { ...item, state: nextState } : item,
      )
      setApprovals((prev) => prev.map((item) => (item.id === approvalId ? { ...item, state: nextState } : item)))
      haptic(decision === 'approve' ? [12, 40, 18] : 20)

      if (decision === 'reject') {
        showToast('已拒绝这次操作', 'warn')
        later(() => {
          appendMessage(approval.projectId, {
            id: nextId('a'),
            role: 'assistant',
            kind: 'text',
            text: `好的，已拒绝。不会执行 \`${approval.command}\`，工作区改动原样保留，你可以随时让我继续。`,
            time: nowClock(),
          })
        }, 520)
        return
      }

      if (approval.kind === 'push') {
        showToast('已允许推送，正在同步远端…', 'success')
        later(() => {
          appendMessage(approval.projectId, {
            id: nextId('a'),
            role: 'assistant',
            kind: 'tool',
            time: nowClock(),
            tool: {
              name: '推送到远端',
              summary: `git push -u origin ${approval.branch ?? project.branch}`,
              status: 'done',
              detail:
                `To github.com:${project.repo}.git\n` +
                `   7d02b91..a1f3c2e  ${approval.branch ?? project.branch} -> ${approval.branch ?? project.branch}\n` +
                ` * [new branch]      ${approval.branch ?? project.branch} -> ${approval.branch ?? project.branch}`,
            },
          })
          appendMessage(approval.projectId, {
            id: nextId('a'),
            role: 'assistant',
            kind: 'text',
            text:
              `已推送到 \`origin/${approval.branch ?? project.branch}\`，2 个提交都在远端了。\n\n` +
              '接下来要我创建 Pull Request 吗？',
            time: nowClock(),
          })
          setPushDone(true)
          pushNotice({
            type: 'done',
            title: 'checkout-api · 推送完成',
            body: `2 个提交已推送到 origin/${approval.branch ?? project.branch}，PR 可以创建了。`,
            time: '刚刚',
            read: false,
            projectId: approval.projectId,
            action: 'chat',
          })
          showToast('推送完成，任务已闭环', 'success')
          haptic([10, 30, 10])
        }, 760)
        return
      }

      if (approval.kind === 'deploy') {
        const info = deployInfo(project)
        showToast('已允许部署，正在构建…', 'success')
        later(() => {
          appendMessage(approval.projectId, {
            id: nextId('a'),
            role: 'assistant',
            kind: 'tool',
            time: nowClock(),
            tool: {
              name: '部署预览环境',
              summary: '构建成功 · preview 已就绪',
              status: 'done',
              detail: `$ ${info.command}\n\n✓ build            14.2s\n✓ upload assets     2.1s\n✓ preview ready     ${info.url}`,
            },
          })
          appendMessage(approval.projectId, {
            id: nextId('a'),
            role: 'assistant',
            kind: 'text',
            text: `已部署到 preview 环境：\`${info.url}\`\n\n实例已经热更新，可以在手机上直接打开验收。`,
            time: nowClock(),
          })
          pushNotice({
            type: 'done',
            title: `${project.name} · 预览部署完成`,
            body: `分支 ${approval.branch ?? project.branch} 已发布到 preview 环境。`,
            time: '刚刚',
            read: false,
            projectId: approval.projectId,
            action: 'chat',
          })
          showToast('预览部署完成', 'success')
          haptic([10, 30, 10])
        }, 900)
        return
      }

      showToast('已允许执行', 'success')
      later(() => {
        appendMessage(approval.projectId, {
          id: nextId('a'),
          role: 'assistant',
          kind: 'tool',
          time: nowClock(),
          tool: {
            name: '执行命令',
            summary: approval.command,
            status: 'done',
            detail: `$ ${approval.command}\n\n✓ completed with exit code 0`,
          },
        })
        appendMessage(approval.projectId, {
          id: nextId('a'),
          role: 'assistant',
          kind: 'text',
          text: '命令已执行完成，退出码 0。需要我继续下一步吗？',
          time: nowClock(),
        })
        setBusy(approval.projectId, false)
      }, 700)
    },
    [appendMessage, haptic, later, pushNotice, setBusy, showToast],
  )

  const toggleFavorite = useCallback(
    (projectId: string) => {
      setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, favorite: !p.favorite } : p)))
      haptic(8)
    },
    [haptic],
  )

  const markNoticeRead = useCallback((noticeId: string) => {
    setNotices((prev) => prev.map((n) => (n.id === noticeId ? { ...n, read: true } : n)))
  }, [])

  const markAllRead = useCallback(() => {
    setNotices((prev) => prev.map((n) => ({ ...n, read: true })))
  }, [])

  const pendingApprovals = useMemo(() => approvals.filter((a) => a.state === 'pending'), [approvals])
  const unreadNotices = useMemo(() => notices.filter((n) => !n.read).length, [notices])

  const pushApproval = approvals.find((a) => a.id === 'apr-push')
  const pushPhase: 'waiting' | 'pushing' | 'done' | 'rejected' =
    !pushApproval || pushApproval.state === 'pending'
      ? 'waiting'
      : pushApproval.state === 'rejected'
        ? 'rejected'
        : pushDone
          ? 'done'
          : 'pushing'

  return {
    projects,
    approvals,
    pendingApprovals,
    notices,
    unreadNotices,
    threads,
    pushPhase,
    settings,
    busyByProject,
    typingByProject,
    toast,
    showToast,
    haptic,
    updateSetting,
    sendMessage,
    resolveApproval,
    toggleFavorite,
    markNoticeRead,
    markAllRead,
  }
}

export type BuddyApi = ReturnType<typeof useBuddy>

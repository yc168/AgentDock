import type {
  Approval,
  ChatMessage,
  DiffLine,
  DiffMap,
  FileChange,
  Notice,
  Project,
  Settings,
  Thread,
} from './types'

export function formatClock(date: Date): string {
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

export function minutesAgo(minutes: number): string {
  return formatClock(new Date(Date.now() - minutes * 60_000))
}

export function nowClock(): string {
  return formatClock(new Date())
}

export function headerDate(): string {
  const now = new Date()
  const month = now.toLocaleDateString('en-US', { month: 'short' }).toUpperCase()
  const day = String(now.getDate()).padStart(2, '0')
  return `${month} ${day} · ${formatClock(now)}`
}

let idSeed = 0
export function nextId(prefix = 'm'): string {
  idSeed += 1
  return `${prefix}-${Date.now().toString(36)}-${idSeed}`
}

/* ---------------------------------- Diffs --------------------------------- */

const hunk = (text: string): DiffLine => ({ type: 'hunk', text })
const ctx = (text: string): DiffLine => ({ type: 'ctx', text })
const add = (text: string): DiffLine => ({ type: 'add', text })
const del = (text: string): DiffLine => ({ type: 'del', text })

export const diffMap: DiffMap = {
  'checkout-idem': [
    {
      path: 'src/payment/callback.ts',
      status: 'M',
      additions: 38,
      deletions: 9,
      lines: [
        hunk('@@ -14,15 +14,24 @@ export async function handleCallback(req, res) {'),
        ctx('  const event = verifySignature(req)'),
        ctx('  if (!event) return res.status(400).json({ error: "bad signature" })'),
        ctx(''),
        del('  await createLedgerEntry(event.orderId, event.amount)'),
        del('  await markEventProcessed(event.id)'),
        del('  return res.status(200).json({ ok: true })'),
        add('  const key = req.header("x-idempotency-key") ?? event.id'),
        add(''),
        add('  // 先占位再入账：同一幂等键的并发重试只有一个能成功'),
        add('  const reserved = await reserveIdempotencyKey(key)'),
        add('  if (!reserved) {'),
        add('    return res.status(200).json({ ok: true, deduped: true })'),
        add('  }'),
        add(''),
        add('  await createLedgerEntry(event.orderId, event.amount, key)'),
        add('  await markEventProcessed(event.id)'),
        add('  return res.status(200).json({ ok: true })'),
        ctx('}'),
        hunk('@@ -41,7 +50,13 @@ export async function handleRefund(req, res) {'),
        ctx('  const refund = await loadRefund(req.params.id)'),
        del('  await createLedgerEntry(refund.orderId, -refund.amount)'),
        add('  const key = `refund:${refund.id}`'),
        add('  const reserved = await reserveIdempotencyKey(key)'),
        add('  if (!reserved) {'),
        add('    return res.status(200).json({ ok: true, deduped: true })'),
        add('  }'),
        add(''),
        add('  await createLedgerEntry(refund.orderId, -refund.amount, key)'),
        ctx('  await markRefundProcessed(refund.id)'),
        ctx('  return res.status(200).json({ ok: true })'),
        ctx('}'),
      ],
    },
    {
      path: 'src/payment/idempotency.ts',
      status: 'A',
      additions: 21,
      deletions: 0,
      lines: [
        hunk('@@ -0,0 +1,18 @@'),
        add("import { db } from '../db'"),
        add(''),
        add('export async function reserveIdempotencyKey(key: string): Promise<boolean> {'),
        add('  const result = await db.query('),
        add('    `INSERT INTO payment_idempotency (key)'),
        add('     VALUES ($1)'),
        add('     ON CONFLICT (key) DO NOTHING'),
        add('     RETURNING key`,'),
        add('    [key],'),
        add('  )'),
        add('  return result.rowCount === 1'),
        add('}'),
        add(''),
        add('export async function releaseIdempotencyKey(key: string) {'),
        add('  await db.query('),
        add("    `DELETE FROM payment_idempotency WHERE key = $1 AND created_at < now() - interval '15 minutes'`,"),
        add('    [key],'),
        add('  )'),
        add('}'),
      ],
    },
    {
      path: 'migrations/0042_idempotency_key.sql',
      status: 'A',
      additions: 9,
      deletions: 0,
      lines: [
        hunk('@@ -0,0 +1,8 @@'),
        add('CREATE TABLE IF NOT EXISTS payment_idempotency ('),
        add('  key         TEXT PRIMARY KEY,'),
        add('  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()'),
        add(');'),
        add(''),
        add('CREATE INDEX IF NOT EXISTS payment_idempotency_created_idx'),
        add('  ON payment_idempotency (created_at);'),
        add(''),
        add('-- 清理任务会删除 15 分钟前的占位记录'),
      ],
    },
    {
      path: 'tests/payment/callback.test.ts',
      status: 'M',
      additions: 18,
      deletions: 6,
      lines: [
        hunk('@@ -62,6 +62,20 @@ describe("POST /callbacks/payment", () => {'),
        ctx("  it('records a ledger entry for a valid callback', async () => {"),
        ctx('    const res = await handleCallback(validPayload)'),
        ctx('    expect(res.status).toBe(200)'),
        ctx('    expect(ledgerEntries).toHaveLength(1)'),
        ctx('  })'),
        add(''),
        add("  it('ignores a retried webhook with the same idempotency key', async () => {"),
        add('    await handleCallback(validPayload)'),
        add('    const retry = await handleCallback(validPayload)'),
        add(''),
        add('    expect(retry.body).toEqual({ ok: true, deduped: true })'),
        add('    expect(ledgerEntries).toHaveLength(1)'),
        add('  })'),
        add(''),
        add("  it('dedupes concurrent retries in parallel', async () => {"),
        add('    const results = await Promise.all(['),
        add('      handleCallback(validPayload),'),
        add('      handleCallback(validPayload),'),
        add('      handleCallback(validPayload),'),
        add('    ])'),
        add('    expect(ledgerEntries).toHaveLength(1)'),
        add('    expect(results.filter((r) => r.body.deduped)).toHaveLength(2)'),
        add('  })'),
        ctx('})'),
      ],
    },
  ],
  'nebula-login': [
    {
      path: 'src/views/LoginView.vue',
      status: 'M',
      additions: 22,
      deletions: 8,
      lines: [
        hunk('@@ -38,12 +38,15 @@ async function onSubmit() {'),
        ctx('  loading.value = true'),
        ctx('  try {'),
        ctx('    await auth.login(form)'),
        ctx('    router.push("/dashboard")'),
        del('  } catch {'),
        del('    error.value = "登录失败，请稍后重试"'),
        add('  } catch (e) {'),
        add('    const code = (e as ApiError).code'),
        add('    error.value = LOGIN_ERRORS[code] ?? "登录失败，请稍后重试"'),
        ctx('  } finally {'),
        ctx('    loading.value = false'),
        ctx('  }'),
        ctx('}'),
        hunk('@@ -74,6 +77,11 @@'),
        ctx('  <form class="login-form" @submit.prevent="onSubmit">'),
        ctx('    <BaseInput v-model="form.email" label="工作邮箱" :error="fieldErrors.email" />'),
        ctx('    <BaseInput v-model="form.password" type="password" label="密码" :error="fieldErrors.password" />'),
        add('    <p v-if="error" class="form-error" role="alert">'),
        add('      <AlertCircle :size="14" /> {{ error }}'),
        add('    </p>'),
        ctx('    <BaseButton :loading="loading" type="submit">登录</BaseButton>'),
        ctx('  </form>'),
      ],
    },
    {
      path: 'src/views/login-errors.ts',
      status: 'A',
      additions: 12,
      deletions: 0,
      lines: [
        hunk('@@ -0,0 +1,12 @@'),
        add('export const LOGIN_ERRORS: Record<string, string> = {'),
        add('  INVALID_EMAIL: "邮箱格式不正确，请检查后重试",'),
        add('  PASSWORD_TOO_SHORT: "密码至少需要 8 位字符",'),
        add('  ACCOUNT_LOCKED: "尝试次数过多，账号已锁定 15 分钟",'),
        add('  INVALID_CREDENTIALS: "邮箱或密码不正确",'),
        add('}'),
        add(''),
        add('export function validateEmail(value: string) {'),
        add('  return /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(value)'),
        add('}'),
      ],
    },
  ],
  'ledger-rounding': [
    {
      path: 'src/main/kotlin/ledger/RoundingPolicy.kt',
      status: 'M',
      additions: 28,
      deletions: 14,
      lines: [
        hunk('@@ -8,14 +8,18 @@ object RoundingPolicy {'),
        del('  fun round(amount: BigDecimal, scale: Int): BigDecimal {'),
        del('    return amount.setScale(scale, RoundingMode.HALF_EVEN)'),
        del('  }'),
        add('  fun round(amount: BigDecimal, scale: Int): BigDecimal {'),
        add('    // 财务口径：四舍五入，负数按绝对值进位后再还原符号'),
        add('    val rounded = amount.abs().setScale(scale, RoundingMode.HALF_UP)'),
        add('    return if (amount.signum() < 0) rounded.negate() else rounded'),
        add('  }'),
        add(''),
        add('  fun allocate(total: BigDecimal, weights: List<BigDecimal>): List<BigDecimal> {'),
        add('    val cents = total.movePointRight(2).toBigInteger()'),
        add('    val shares = weights.map { cents.multiply(it.toBigInteger()).divide(weights.sum()) }'),
        add('    val remainder = cents - shares.sum()'),
        add('    return shares.mapIndexed { i, v -> v + if (i == 0) remainder else BigInteger.ZERO }'),
        add('          .map { it.toBigDecimal().movePointLeft(2) }'),
        add('  }'),
      ],
    },
    {
      path: 'src/main/kotlin/ledger/SettlementCalculator.kt',
      status: 'M',
      additions: 22,
      deletions: 9,
      lines: [
        hunk('@@ -24,9 +24,11 @@ class SettlementCalculator(private val policy: RoundingPolicy) {'),
        del('    val fee = amount.multiply(feeRate).setScale(2, RoundingMode.HALF_EVEN)'),
        del('    val net = amount.subtract(fee)'),
        add('    val fee = policy.round(amount.multiply(feeRate), 2)'),
        add('    val net = policy.round(amount.subtract(fee), 2)'),
        ctx('    return SettlementLine(amount = amount, fee = fee, net = net)'),
        ctx('  }'),
        ctx('}'),
      ],
    },
    {
      path: 'src/test/kotlin/ledger/RoundingPolicyTest.kt',
      status: 'M',
      additions: 14,
      deletions: 5,
      lines: [
        hunk('@@ -18,8 +18,16 @@ class RoundingPolicyTest {'),
        ctx('  @Test'),
        ctx('  fun `rounds half up for positive amounts`() {'),
        ctx('    assertEquals(BigDecimal("10.01"), policy.round(BigDecimal("10.005"), 2))'),
        ctx('  }'),
        add(''),
        add('  @Test'),
        add('  fun `rounds half up for negative amounts`() {'),
        add('    assertEquals(BigDecimal("-10.01"), policy.round(BigDecimal("-10.005"), 2))'),
        add('  }'),
        ctx('}'),
      ],
    },
  ],
  'infra-redis': [
    {
      path: 'infra/redis/main.tf',
      status: 'M',
      additions: 32,
      deletions: 12,
      lines: [
        hunk('@@ -12,12 +12,18 @@ resource "aws_elasticache_replication_group" "session" {'),
        del('  engine_version       = "6.2"'),
        del('  node_type            = "cache.t3.micro"'),
        add('  engine_version       = "7.1"'),
        add('  node_type            = "cache.t4g.small"'),
        ctx('  num_cache_clusters   = 2'),
        ctx('  automatic_failover_enabled = true'),
        add('  transit_encryption_enabled = true'),
        add('  at_rest_encryption_enabled = true'),
        ctx('  tags = local.common_tags'),
        ctx('}'),
      ],
    },
    {
      path: 'infra/redis/outputs.tf',
      status: 'A',
      additions: 12,
      deletions: 0,
      lines: [
        hunk('@@ -0,0 +1,8 @@'),
        add('output "session_redis_endpoint" {'),
        add('  value       = aws_elasticache_replication_group.session.primary_endpoint_address'),
        add('  description = "Session Redis primary endpoint"'),
        add('}'),
        add(''),
        add('output "session_redis_port" {'),
        add('  value = 6379'),
        add('}'),
      ],
    },
  ],
}

/* -------------------------------- Projects -------------------------------- */

const checkoutFiles: FileChange[] = [
  { path: 'src/payment/callback.ts', status: 'M', additions: 38, deletions: 9 },
  { path: 'src/payment/idempotency.ts', status: 'A', additions: 21, deletions: 2 },
  { path: 'migrations/0042_idempotency_key.sql', status: 'A', additions: 9, deletions: 7 },
  { path: 'tests/payment/callback.test.ts', status: 'M', additions: 18, deletions: 6 },
]

export const initialProjects: Project[] = [
  {
    id: 'checkout-api',
    name: 'checkout-api',
    repo: 'acme/checkout-api',
    description: '支付网关与回调服务',
    path: '~/code/acme/checkout-api',
    branch: 'feat/idempotent-callbacks',
    glyph: '>_',
    color: '#D6F25B',
    tint: 'rgba(214, 242, 91, 0.14)',
    language: 'TypeScript',
    changed: 4,
    additions: 86,
    deletions: 24,
    testsPassed: 18,
    testsTotal: 18,
    todo: 1,
    status: 'active',
    favorite: true,
    lastActive: '正在运行',
    runSummary: '为支付回调补上幂等校验',
    runProgress: 82,
    diffId: 'checkout-idem',
    threadId: 'checkout-api',
    files: checkoutFiles,
    commits: [
      { hash: 'a1f3c2e', message: 'fix(payment): dedupe callbacks by idempotency key', time: '2 分钟前', author: 'CodeBuddy' },
      { hash: '7d02b91', message: 'test(payment): cover retried webhook', time: '6 分钟前', author: 'CodeBuddy' },
      { hash: 'c91e0a4', message: 'chore(payment): scaffold idempotency table', time: '18 分钟前', author: 'CodeBuddy' },
    ],
  },
  {
    id: 'nebula-console',
    name: 'nebula-console',
    repo: 'acme/nebula-console',
    description: '运营控制台 · Vue 3',
    path: '~/code/acme/nebula-console',
    branch: 'main',
    glyph: '◐',
    color: '#8FB8FF',
    tint: 'rgba(143, 184, 255, 0.14)',
    language: 'Vue',
    changed: 2,
    additions: 34,
    deletions: 11,
    testsPassed: 42,
    testsTotal: 42,
    todo: 0,
    status: 'idle',
    favorite: false,
    lastActive: '3 小时前',
    diffId: 'nebula-login',
    threadId: 'nebula-console',
    files: [
      { path: 'src/views/LoginView.vue', status: 'M', additions: 22, deletions: 11 },
      { path: 'src/views/login-errors.ts', status: 'A', additions: 12, deletions: 0 },
    ],
    commits: [
      { hash: 'e4b1a07', message: 'feat(auth): surface specific login errors', time: '3 小时前', author: 'CodeBuddy' },
      { hash: '0d9c5f2', message: 'test(auth): cover locked account message', time: '3 小时前', author: 'CodeBuddy' },
    ],
  },
  {
    id: 'ledger-core',
    name: 'ledger-core',
    repo: 'acme/ledger-core',
    description: '清结算与账务核心 · Kotlin',
    path: '~/code/acme/ledger-core',
    branch: 'fix/rounding-mode',
    glyph: 'Σ',
    color: '#FF8A5B',
    tint: 'rgba(255, 138, 91, 0.14)',
    language: 'Kotlin',
    changed: 3,
    additions: 64,
    deletions: 28,
    testsPassed: 30,
    testsTotal: 31,
    todo: 2,
    status: 'attention',
    favorite: true,
    lastActive: '正在运行',
    runSummary: '修复对账精度偏差',
    runProgress: 58,
    diffId: 'ledger-rounding',
    threadId: 'ledger-core',
    files: [
      { path: 'src/main/kotlin/ledger/RoundingPolicy.kt', status: 'M', additions: 28, deletions: 14 },
      { path: 'src/main/kotlin/ledger/SettlementCalculator.kt', status: 'M', additions: 22, deletions: 9 },
      { path: 'src/test/kotlin/ledger/RoundingPolicyTest.kt', status: 'M', additions: 14, deletions: 5 },
    ],
    commits: [
      { hash: 'b82d4c1', message: 'fix(ledger): switch to financial HALF_UP rounding', time: '14 分钟前', author: 'CodeBuddy' },
      { hash: '6a0e9d3', message: 'test(ledger): add negative amount rounding case', time: '22 分钟前', author: 'CodeBuddy' },
    ],
  },
  {
    id: 'docs-site',
    name: 'docs-site',
    repo: 'acme/docs-site',
    description: '开发者文档站 · Astro',
    path: '~/code/acme/docs-site',
    branch: 'main',
    glyph: '≡',
    color: '#F0D9A0',
    tint: 'rgba(240, 217, 160, 0.13)',
    language: 'MDX',
    changed: 0,
    additions: 0,
    deletions: 0,
    testsPassed: 0,
    testsTotal: 0,
    todo: 0,
    status: 'idle',
    favorite: false,
    lastActive: '3 天前',
    threadId: 'docs-site',
    files: [],
    commits: [
      { hash: 'f3a7c90', message: 'docs(api): add idempotency header reference', time: '3 天前', author: '林澈' },
      { hash: '1c6d0be', message: 'chore: upgrade astro to 6.2', time: '5 天前', author: '林澈' },
    ],
  },
  {
    id: 'infra-live',
    name: 'infra-live',
    repo: 'acme/infra-live',
    description: '预览环境与部署编排 · Terraform',
    path: '~/code/acme/infra-live',
    branch: 'chore/redis-7',
    glyph: '▲',
    color: '#FF8FA3',
    tint: 'rgba(255, 143, 163, 0.13)',
    language: 'HCL',
    changed: 2,
    additions: 44,
    deletions: 18,
    testsPassed: 12,
    testsTotal: 12,
    todo: 1,
    status: 'idle',
    favorite: false,
    lastActive: '昨天 11:04',
    runSummary: 'Redis 7 灰度升级计划',
    diffId: 'infra-redis',
    threadId: 'infra-live',
    files: [
      { path: 'infra/redis/main.tf', status: 'M', additions: 32, deletions: 12 },
      { path: 'infra/redis/outputs.tf', status: 'A', additions: 12, deletions: 6 },
    ],
    commits: [
      { hash: '9e21f6a', message: 'chore(redis): prepare 7.1 replication group', time: '昨天 11:04', author: 'CodeBuddy' },
    ],
  },
]

/* -------------------------------- Approvals ------------------------------- */

export const initialApprovals: Approval[] = [
  {
    id: 'apr-push',
    projectId: 'checkout-api',
    kind: 'push',
    title: '推送到远程分支',
    command: 'git push -u origin feat/idempotent-callbacks',
    reason: '把 2 个本地提交推送到 origin，用于创建 Pull Request。',
    detail: '2 commits · 4 files · +86 −24',
    note: '只会推送到特性分支，不涉及 force push，也不会改动 main。',
    risk: 'medium',
    requestedAt: '1 分钟前',
    state: 'pending',
    branch: 'feat/idempotent-callbacks',
  },
]

/* ------------------------------- Notifications ---------------------------- */

export const initialNotices: Notice[] = [
  {
    id: 'n-checkout-tests',
    type: 'done',
    title: 'checkout-api · 18 项测试通过',
    body: '幂等校验改动已通过回归测试，等待推送确认。',
    time: '1 分钟前',
    read: true,
    projectId: 'checkout-api',
    action: 'chat',
  },
  {
    id: 'n-ledger-fail',
    type: 'error',
    title: 'ledger-core · 1 项测试未通过',
    body: 'RoundingPolicyTest 期望 10.01，实际 10.00。CodeBuddy 正在调整进位策略。',
    time: '8 分钟前',
    read: false,
    projectId: 'ledger-core',
    action: 'chat',
  },
  {
    id: 'n-nebula-done',
    type: 'done',
    title: 'nebula-console · 预览部署完成',
    body: '登录页错误提示优化已发布到 preview 环境。',
    time: '3 小时前',
    read: true,
    projectId: 'nebula-console',
    action: 'chat',
  },
  {
    id: 'n-connected',
    type: 'info',
    title: 'Studio Mac 已连接',
    body: 'CodeBuddy CLI v0.9.2 · 延迟 42 ms · 端到端加密。',
    time: '今天 09:12',
    read: true,
  },
]

/* --------------------------------- Threads -------------------------------- */

export function createInitialThreads(): Record<string, Thread> {
  const c = (minutes: number) => minutesAgo(minutes)
  const n = (minutes: number) => minutesAgo(minutes + 220)

  const checkoutMessages: ChatMessage[] = [
    {
      id: 'c1',
      role: 'user',
      kind: 'text',
      text: '支付回调偶尔会重复入账，帮我把回调处理改成幂等的，并补上测试。',
      time: c(6),
    },
    {
      id: 'c2',
      role: 'assistant',
      kind: 'text',
      text: '我先沿着 `callback → ledger` 的调用链读一遍代码，确认重复入账发生在哪一层。',
      time: c(6),
    },
    {
      id: 'c3',
      role: 'assistant',
      kind: 'tool',
      time: c(5),
      tool: {
        name: '探索代码库',
        summary: '读取 6 个文件 · 搜索 2 次',
        status: 'done',
        expandable: true,
        detail:
          'read_file   src/payment/callback.ts\nread_file   src/payment/ledger.ts\nread_file   src/payment/refund.ts\ngrep        "createLedgerEntry"  →  4 matches\nread_file   tests/payment/callback.test.ts',
      },
    },
    {
      id: 'c4',
      role: 'assistant',
      kind: 'text',
      text: '原因找到了：回调没有携带幂等键，`createLedgerEntry` 在重试时会再记一笔。\n\n我会在入口处增加 `idempotency_key` 占位：先写入唯一键，成功后再入账；重复请求直接返回 `deduped: true`。',
      time: c(4),
    },
    {
      id: 'c5',
      role: 'assistant',
      kind: 'tool',
      time: c(2),
      tool: {
        name: '编辑文件',
        summary: '修改 4 个文件 · +86 −24',
        status: 'done',
        diffId: 'checkout-idem',
        detail:
          'src/payment/callback.ts                  +38 −9\nsrc/payment/idempotency.ts               +21 −2\nmigrations/0042_idempotency_key.sql      +9  −7\ntests/payment/callback.test.ts           +18 −6',
        files: checkoutFiles,
      },
    },
    {
      id: 'c6',
      role: 'assistant',
      kind: 'tests',
      time: c(1),
      tests: { passed: 18, total: 18, duration: '12.4s', coverage: '84.2%' },
    },
    {
      id: 'c7',
      role: 'assistant',
      kind: 'text',
      text: '实现和回归测试都完成了。推送到远程分支前，需要你确认一下：',
      time: c(1),
    },
    {
      id: 'c8',
      role: 'assistant',
      kind: 'approval',
      approvalId: 'apr-push',
      time: c(1),
    },
  ]

  const ledgerMessages: ChatMessage[] = [
    {
      id: 'l1',
      role: 'user',
      kind: 'text',
      text: '对账报表有 0.01 的舍入偏差，查一下原因并修掉。',
      time: c(32),
    },
    {
      id: 'l2',
      role: 'assistant',
      kind: 'text',
      text: '定位到 `SettlementCalculator` 沿用了银行家舍入，和财务口径 `HALF_UP` 不一致。我会统一到 `RoundingPolicy`，并补一条负数金额用例。',
      time: c(31),
    },
    {
      id: 'l3',
      role: 'assistant',
      kind: 'tool',
      time: c(24),
      tool: {
        name: '编辑文件',
        summary: '修改 3 个文件 · +64 −28',
        status: 'done',
        diffId: 'ledger-rounding',
        detail:
          'RoundingPolicy.kt           +28 −14\nSettlementCalculator.kt     +22 −9\nRoundingPolicyTest.kt       +14 −5',
        files: initialProjects[2].files,
      },
    },
    {
      id: 'l4',
      role: 'assistant',
      kind: 'tests',
      time: c(8),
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
    {
      id: 'l5',
      role: 'assistant',
      kind: 'text',
      text: '有 1 项负数金额用例失败：`abs()` 之后进位方向反了。我正在调整符号处理，再跑一轮回归测试。',
      time: c(8),
    },
  ]

  const nebulaMessages: ChatMessage[] = [
    {
      id: 'nb1',
      role: 'user',
      kind: 'text',
      text: '登录页的错误提示太含糊了，改成能告诉用户具体哪里填错。',
      time: n(24),
    },
    {
      id: 'nb2',
      role: 'assistant',
      kind: 'text',
      text: '已把统一的「登录失败」拆成邮箱格式、密码长度、账号锁定和凭证错误四种提示，并补了对应单元测试。',
      time: n(22),
    },
    {
      id: 'nb3',
      role: 'assistant',
      kind: 'tool',
      time: n(18),
      tool: {
        name: '编辑文件',
        summary: '修改 2 个文件 · +34 −11',
        status: 'done',
        diffId: 'nebula-login',
        detail: 'src/views/LoginView.vue          +22 −11\nsrc/views/login-errors.ts        +12 −0',
        files: initialProjects[1].files,
      },
    },
    {
      id: 'nb4',
      role: 'assistant',
      kind: 'tests',
      time: n(12),
      tests: { passed: 42, total: 42, duration: '8.1s', coverage: '81.7%' },
    },
    {
      id: 'nb5',
      role: 'assistant',
      kind: 'text',
      text: '改动已通过测试并发布到 preview 环境，可以直接在手机上验收。需要我把错误提示的文案同步到文档站吗？',
      time: n(2),
    },
  ]

  return {
    'checkout-api': { projectId: 'checkout-api', messages: checkoutMessages, updatedAt: checkoutMessages[checkoutMessages.length - 1].time },
    'ledger-core': { projectId: 'ledger-core', messages: ledgerMessages, updatedAt: ledgerMessages[ledgerMessages.length - 1].time },
    'nebula-console': { projectId: 'nebula-console', messages: nebulaMessages, updatedAt: nebulaMessages[nebulaMessages.length - 1].time },
    'docs-site': { projectId: 'docs-site', messages: [], updatedAt: '' },
    'infra-live': { projectId: 'infra-live', messages: [], updatedAt: '' },
  }
}

/* -------------------------------- Misc data ------------------------------- */

export const initialSettings: Settings = {
  approvalAlerts: true,
  finishAlerts: true,
  autoReadOnly: false,
  haptics: true,
}

export const voicePhrases: string[] = [
  '部署到预览环境',
  '解释一下这次改动的风险',
  '给我看 diff',
  '检查一下并发重试的边界',
  '创建一个 PR',
]

export const homeQuickPrompts: string[] = ['解释一下改动', '检查并发边界', '部署到预览环境', '创建一个 PR']

export const emptyThreadPrompts: string[] = ['先读一遍项目结构', '看看最近有什么可以优化的', '跑一遍测试']

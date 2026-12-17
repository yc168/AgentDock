import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const skills = await import('../node/lib/skills.mjs').catch(() => ({}))
const sessions = await import('../node/lib/sessions.mjs').catch(() => ({}))
const cli = await import('../node/lib/cli.mjs').catch(() => ({}))
const grouping = await import('../src/live/groupBlocks.mjs').catch(() => ({}))
const labels = await import('../src/live/modelLabel.mjs').catch(() => ({}))
const sessionGroups = await import('../src/live/sessionGroups.mjs').catch(() => ({}))
const approvalDetails = await import('../src/live/approvalDetails.mjs').catch(() => ({}))
const permission = await import('../node/lib/permission.mjs').catch(() => ({}))
const permissionCopy = await import('../src/live/permissionModes.mjs').catch(() => ({}))
const messageActions = await import('../src/live/messageActions.mjs').catch(() => ({}))
const codeBlocks = await import('../src/live/codeBlocks.mjs').catch(() => ({}))
const recentPrompts = await import('../src/live/recentPrompts.mjs').catch(() => ({}))
const heartbeat = await import('../src/live/heartbeat.mjs').catch(() => ({}))
const threadPage = await import('../node/lib/threadPage.mjs').catch(() => ({}))
const historyPage = await import('../src/live/historyPage.mjs').catch(() => ({}))
const chatMode = await import('../node/lib/chatMode.mjs').catch(() => ({}))
const theme = await import('../src/theme.mjs').catch(() => ({}))

test('skill markdown metadata returns a stable id, display name and description', () => {
  assert.equal(typeof skills.parseSkillMarkdown, 'function', 'parseSkillMarkdown export is missing')
  assert.deepEqual(
    skills.parseSkillMarkdown(
      '---\nname: Code Review\ndescription: Reviews changes safely.\n---\n# Instructions',
      'code-review',
    ),
    { id: 'code-review', name: 'Code Review', description: 'Reviews changes safely.' },
  )
})

test('session transcript parser extracts ordered user and assistant text without exposing other records', () => {
  assert.equal(typeof sessions.parseSessionTranscript, 'function', 'parseSessionTranscript export is missing')
  const jsonl = [
    JSON.stringify({
      type: 'message',
      id: 'm-user',
      role: 'user',
      timestamp: 1_800_000_000_000,
      content: [{ type: 'input_text', text: 'Read package metadata' }],
    }),
    JSON.stringify({ type: 'file-history-snapshot', snapshot: { private: true } }),
    JSON.stringify({
      type: 'message',
      id: 'm-assistant',
      role: 'assistant',
      timestamp: 1_800_000_001_000,
      content: [{ type: 'output_text', text: 'The package is ready.' }],
    }),
    '{invalid json',
  ].join('\n')

  const result = sessions.parseSessionTranscript(jsonl, {
    projectId: 'p-demo',
    sessionId: 'session-demo',
    updatedAt: '2026-12-16T00:00:00.000Z',
  })

  assert.deepEqual(result.messages.map(({ role, text }) => [role, text]), [
    ['user', 'Read package metadata'],
    ['assistant', 'The package is ready.'],
  ])
  assert.equal(result.sessionId, 'session-demo')
  assert.equal(result.projectId, 'p-demo')
})

test('project session matching respects filesystem case sensitivity', () => {
  assert.equal(typeof sessions.sameProjectPath, 'function', 'sameProjectPath export is missing')
  const projectPath = path.join(os.tmpdir(), 'PocketCaseProject')
  const caseVariant = path.join(os.tmpdir(), 'pocketcaseproject')
  assert.equal(sessions.sameProjectPath(projectPath, caseVariant, 'linux'), false)
  assert.equal(sessions.sameProjectPath(projectPath, caseVariant, 'win32'), true)
})

test('consecutive file read/search tools collapse into one group while other tools remain separate', () => {
  assert.equal(typeof grouping.groupFileTools, 'function', 'groupFileTools export is missing')
  const blocks = [
    { id: 'text-1', kind: 'text', text: 'I will inspect these files.' },
    { id: 'read-1', kind: 'tool', name: 'Read', input: { file_path: 'a.ts' } },
    { id: 'grep-1', kind: 'tool', name: 'Grep', input: { pattern: 'foo' } },
    { id: 'bash-1', kind: 'tool', name: 'Bash', input: { command: 'git status' } },
    { id: 'glob-1', kind: 'tool', name: 'Glob', input: { pattern: '**/*.tsx' } },
  ]

  const grouped = grouping.groupFileTools(blocks)
  assert.deepEqual(grouped.map((item) => item.type), ['single', 'files', 'single', 'single'])
  assert.deepEqual(grouped[1].blocks.map((block) => block.id), ['read-1', 'grep-1'])
  assert.equal(grouped[2].block.id, 'bash-1')
  assert.equal(grouped[3].block.id, 'glob-1')
})

test('file tool group hints name the real file or search pattern', () => {
  assert.equal(typeof grouping.fileToolHint, 'function', 'fileToolHint export is missing')
  assert.equal(grouping.fileToolHint({ kind: 'tool', name: 'Read', input: { file_path: 'C:\\work\\src\\package.json' } }), 'package.json')
  assert.equal(grouping.fileToolHint({ kind: 'tool', name: 'Grep', input: { pattern: 'TODO' } }), '“TODO”')
  assert.equal(grouping.fileToolHint({ kind: 'tool', name: 'Glob', input: { pattern: '**/*.tsx' } }), '**/*.tsx')
  assert.equal(grouping.fileToolHint({ kind: 'tool', name: 'Bash', input: { command: 'git status' } }), '')
  assert.equal(grouping.fileToolHint({ kind: 'tool', name: 'Read' }), '')
})

test('model labels shorten custom paths but keep the identifying tail', () => {
  assert.equal(typeof labels.shortModelName, 'function', 'shortModelName export is missing')
  assert.equal(labels.shortModelName('deepseek-v4.1-flash'), 'deepseek-v4.1-flash')
  assert.equal(labels.shortModelName('custom-local:kilo/kilo-auto/free'), 'kilo-auto/free')
  assert.equal(labels.shortModelName('custom-local:group/free-pool'), 'group/free-pool')
  assert.equal(labels.shortModelName(''), '未选择')
  assert.equal(labels.modelFamily('glm-5.4'), 'glm')
  assert.equal(labels.modelFamily('custom-local:kilo/nvidia/model:free'), 'kilo')
  assert.equal(labels.modelFamily('custom-local:GLM-4.7-Flash'), 'glm')
  assert.equal(labels.modelFamily('hy4std'), 'hy')
})

test('sessions group by local calendar day with the newest day first', () => {
  assert.equal(typeof sessionGroups.groupSessionsByDay, 'function', 'groupSessionsByDay export is missing')
  const now = new Date(2026, 11, 16, 12, 0, 0)
  const at = (day, hour) => new Date(2026, 11, day, hour, 0, 0).toISOString()
  const groups = sessionGroups.groupSessionsByDay(
    [
      { sessionId: 'old', updatedAt: at(10, 9) },
      { sessionId: 'today', updatedAt: at(16, 9) },
      { sessionId: 'yesterday', updatedAt: at(15, 22) },
      { sessionId: 'today-2', updatedAt: at(16, 11) },
    ],
    now,
  )
  assert.deepEqual(groups.map((group) => group.label), ['今天', '昨天', '更早'])
  assert.deepEqual(groups[0].items.map((item) => item.sessionId), ['today-2', 'today'])
})

test('a session title skips system reminders and uses the first real user request', () => {
  assert.equal(typeof sessions.parseSessionTranscript, 'function')
  const jsonl = [
    JSON.stringify({
      type: 'message',
      role: 'user',
      timestamp: 1,
      content: [{ type: 'input_text', text: '<system-reminder data-role="agents">internal note</system-reminder>' }],
    }),
    JSON.stringify({
      type: 'message',
      role: 'user',
      timestamp: 2,
      content: [
        {
          type: 'input_text',
          text: '<system-reminder data-role="agents">internal note</system-reminder>\n修复登录超时',
        },
      ],
    }),
  ].join('\n')
  const parsed = sessions.parseSessionTranscript(jsonl, { projectId: 'p', sessionId: 's', updatedAt: '2026-12-16T00:00:00.000Z' })
  assert.equal(parsed.title, '修复登录超时')
  assert.equal(parsed.messages.length, 1)
})

test('inline mentions of the reminder tag stay in normal conversation text', () => {
  const jsonl = JSON.stringify({
    type: 'message',
    role: 'user',
    timestamp: 2,
    content: [{ type: 'input_text', text: '解释一下 <system-reminder> 标签在日志里的作用' }],
  })
  const parsed = sessions.parseSessionTranscript(jsonl, { projectId: 'p', sessionId: 's', updatedAt: '2026-12-16T00:00:00.000Z' })
  assert.equal(parsed.messages.length, 1)
  assert.equal(parsed.messages[0].text, '解释一下 <system-reminder> 标签在日志里的作用')
})

test('permission modes normalize the three levels and keep legacy allowWrite compatible', () => {
  assert.deepEqual(permission.PERMISSION_MODES, ['ask', 'edits', 'full'])
  assert.equal(permission.normalizePermissionMode('ask', true), 'ask')
  assert.equal(permission.normalizePermissionMode('edits', false), 'edits')
  assert.equal(permission.normalizePermissionMode('full', false), 'full')
  assert.equal(permission.normalizePermissionMode(undefined, false), 'ask')
  assert.equal(permission.normalizePermissionMode(undefined, true), 'edits')
  assert.equal(permission.normalizePermissionMode('bogus', false), 'ask')
  assert.equal(permission.acpModeFor('ask'), 'default')
  assert.equal(permission.acpModeFor('edits'), 'acceptEdits')
  assert.equal(permission.acpModeFor('full'), 'fullAccess')
})

test('permission copy labels the three levels and marks full access as dangerous', () => {
  assert.equal(permissionCopy.permissionCopy('ask').label, '每次询问')
  assert.equal(permissionCopy.permissionCopy('edits').label, '自动接受编辑')
  const full = permissionCopy.permissionCopy('full')
  assert.equal(full.label, '完全访问')
  assert.equal(full.tone, 'danger')
  assert.match(full.hint, /不再确认/)
})

test('quote formatting wraps every line and prepends to existing drafts', () => {
  assert.equal(messageActions.formatQuote('第一行\n第二行'), '> 第一行\n> 第二行')
  assert.equal(messageActions.formatQuote('   '), '')
  assert.equal(messageActions.formatQuote('abcdef', 3), '> abc…')
  assert.equal(messageActions.composeQuote('', '引用内容'), '> 引用内容\n')
  assert.equal(messageActions.composeQuote('继续追问', '引用内容'), '> 引用内容\n继续追问')
  assert.equal(messageActions.snippet('  第一行\n\n  第二行  ', 80), '第一行 第二行')
  assert.equal(messageActions.snippet('1234567890', 5), '12345…')
})

test('fenced code blocks split into separate parts including while streaming', () => {
  assert.equal(typeof codeBlocks.splitCodeBlocks, 'function', 'splitCodeBlocks export is missing')
  assert.deepEqual(codeBlocks.splitCodeBlocks('普通回复'), [{ type: 'text', content: '普通回复' }])
  assert.deepEqual(
    codeBlocks.splitCodeBlocks('运行前说明\n```bash\necho hi\necho bye\n```\n运行后说明'),
    [
      { type: 'text', content: '运行前说明' },
      { type: 'code', content: 'echo hi\necho bye', lang: 'bash' },
      { type: 'text', content: '运行后说明' },
    ],
  )
  assert.deepEqual(codeBlocks.splitCodeBlocks('看这里\r\n```ts\r\nconst a = 1'), [
    { type: 'text', content: '看这里' },
    { type: 'code', content: 'const a = 1', lang: 'ts' },
  ])
  assert.deepEqual(codeBlocks.splitCodeBlocks('行内 ``` 代码不是围栏'), [
    { type: 'text', content: '行内 ``` 代码不是围栏' },
  ])
  assert.deepEqual(codeBlocks.splitCodeBlocks('   '), [])
})

test('recent prompts prepend, dedupe and cap per project', () => {
  assert.equal(typeof recentPrompts.pushRecentPrompt, 'function', 'pushRecentPrompt export is missing')
  let map = {}
  map = recentPrompts.pushRecentPrompt(map, 'p1', '第一条')
  map = recentPrompts.pushRecentPrompt(map, 'p1', '第二条')
  map = recentPrompts.pushRecentPrompt(map, 'p1', '第一条')
  assert.deepEqual(map.p1, ['第一条', '第二条'])
  map = recentPrompts.pushRecentPrompt(map, 'p1', '第三条', 2)
  assert.deepEqual(map.p1, ['第三条', '第一条'])
  assert.deepEqual(recentPrompts.pushRecentPrompt(map, 'p1', '   '), map)
  assert.deepEqual(recentPrompts.recentFor(map, 'p1'), ['第三条', '第一条'])
  assert.deepEqual(recentPrompts.recentFor(map, 'unknown'), [])
})

test('approval details expose the real command, file path, or generic input', () => {
  const command = approvalDetails.approvalDetails({
    toolName: 'Bash',
    kind: 'execute',
    rawInput: { command: 'echo approved', description: '打印测试' },
  })
  assert.equal(command.tone, 'command')
  assert.equal(command.heading, '将要运行的命令')
  assert.equal(command.primary, 'echo approved')
  assert.equal(command.secondary, '打印测试')

  const file = approvalDetails.approvalDetails({
    toolName: 'Write',
    kind: 'edit',
    rawInput: { file_path: 'D:/repo/notes.md', content: '# 标题\n正文' },
  })
  assert.equal(file.tone, 'file')
  assert.equal(file.primary, 'D:/repo/notes.md')
  assert.match(file.preview, /# 标题/)

  const other = approvalDetails.approvalDetails({ toolName: 'Custom', rawInput: { foo: 'bar' } })
  assert.equal(other.tone, 'other')
  assert.match(other.primary, /"foo":"bar"/)
  assert.equal(approvalDetails.kindLabel('execute'), '运行命令')
  assert.equal(approvalDetails.kindLabel(''), '操作')
})

test('unreadable legacy user text falls back to the assistant reply for the title', () => {
  assert.equal(typeof sessions.parseSessionTranscript, 'function')
  const jsonl = [
    JSON.stringify({ type: 'message', role: 'user', timestamp: 1, content: [{ type: 'input_text', text: '????????????????' }] }),
    JSON.stringify({ type: 'message', role: 'assistant', timestamp: 2, content: [{ type: 'output_text', text: '429 额度已用尽，请购买加量包。' }] }),
  ].join('\n')
  const parsed = sessions.parseSessionTranscript(jsonl, { projectId: 'p', sessionId: 's', updatedAt: '2026-12-16T00:00:00.000Z' })
  assert.equal(parsed.title, '429 额度已用尽，请购买加量包。')
  assert.equal(parsed.messages[0].unreadable, true)
  assert.match(parsed.messages[0].text, /未能保存/)
})

test('a lone file tool stays a normal tool card and empty input stays empty', () => {
  assert.equal(typeof grouping.groupFileTools, 'function', 'groupFileTools export is missing')
  assert.deepEqual(grouping.groupFileTools([]), [])
  assert.deepEqual(
    grouping.groupFileTools([{ id: 'read-1', kind: 'tool', name: 'Read' }]).map((item) => item.type),
    ['single'],
  )
})

test('model list parser exposes every CLI-advertised model id', () => {
  assert.equal(typeof cli.parseModelsFromHelp, 'function', 'parseModelsFromHelp export is missing')
  assert.deepEqual(
    cli.parseModelsFromHelp('Options:\n  --model <model> Model. Currently supported: (hy4std, custom-local:group/free-pool, glm-5.3)'),
    ['hy4std', 'custom-local:group/free-pool', 'glm-5.3'],
  )
})

test('CLI only receives an explicit model when it was verified and selected', () => {
  assert.equal(typeof cli.buildModelArgs, 'function', 'buildModelArgs export is missing')
  assert.deepEqual(cli.buildModelArgs('deepseek-v4.1-flash'), ['--model', 'deepseek-v4.1-flash'])
  assert.deepEqual(cli.buildModelArgs(null), [])
  assert.deepEqual(cli.buildModelArgs(''), [])
})

test('model discovery does not advertise fallback choices when CLI help has no model list', () => {
  const stateDir = mkdtempSync(path.join(os.tmpdir(), 'cb-pocket-cli-help-test-'))
  const cliFile = path.join(stateDir, 'fake-cli.mjs')
  writeFileSync(cliFile, "console.log('CodeBuddy help without a model section')\n")
  const cliUrl = new URL('../node/lib/cli.mjs', import.meta.url).href

  try {
    const script = `import {getSupportedModels} from ${JSON.stringify(cliUrl)}; console.log(JSON.stringify(getSupportedModels()))`
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: { ...process.env, CB_CLI: cliFile },
      windowsHide: true,
    })
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout.trim()), [])
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('legacy node and thread stores load without losing the existing project thread', () => {
  const stateDir = mkdtempSync(path.join(os.tmpdir(), 'cb-pocket-legacy-test-'))
  const storeUrl = new URL('../node/lib/store.mjs', import.meta.url).href
  writeFileSync(
    path.join(stateDir, 'node.json'),
    JSON.stringify({ version: 1, tokens: [], model: 'deepseek-v4.1-flash', createdAt: '2026-01-01T00:00:00.000Z' }),
  )
  writeFileSync(
    path.join(stateDir, 'threads.json'),
    JSON.stringify({
      version: 1,
      threads: {
        'p-legacy': {
          projectId: 'p-legacy',
          sessionId: 'legacy-session',
          updatedAt: '2026-01-01T00:00:00.000Z',
          messages: [{ id: 'm1', role: 'user', text: 'keep me' }],
        },
      },
    }),
  )

  try {
    const script = `import {loadNodeStore, loadThreads} from ${JSON.stringify(storeUrl)}; const n=loadNodeStore(); const t=loadThreads(); console.log(JSON.stringify({model:n.model,sessionModels:n.sessionModels,thread:t.threads['p-legacy']}))`
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: { ...process.env, CB_POCKET_HOME: stateDir },
      windowsHide: true,
    })
    assert.equal(result.status, 0, result.stderr)
    const output = JSON.parse(result.stdout)
    assert.equal(output.model, 'deepseek-v4.1-flash')
    assert.deepEqual(output.sessionModels, {})
    assert.equal(output.thread.sessionId, 'legacy-session')
    assert.equal(output.thread.messages[0].text, 'keep me')
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('favorites persist in the node store alongside legacy fields', () => {
  const stateDir = mkdtempSync(path.join(os.tmpdir(), 'cb-pocket-favorite-store-'))
  const storeUrl = new URL('../node/lib/store.mjs', import.meta.url).href
  try {
    const script = `import {loadNodeStore, saveNodeStore} from ${JSON.stringify(storeUrl)}; const s=loadNodeStore(); s.favorites={'p-1':true}; saveNodeStore(s); const r=loadNodeStore(); console.log(JSON.stringify({favorites:r.favorites,notes:r.notes,tokens:Array.isArray(r.tokens)}))`
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: { ...process.env, CB_POCKET_HOME: stateDir },
      windowsHide: true,
    })
    assert.equal(result.status, 0, result.stderr)
    const output = JSON.parse(result.stdout)
    assert.deepEqual(output.favorites, { 'p-1': true })
    assert.deepEqual(output.notes, {})
    assert.equal(output.tokens, true)
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('failed store replacement preserves the existing target and removes its temp file', () => {
  const stateDir = mkdtempSync(path.join(os.tmpdir(), 'cb-pocket-write-failure-'))
  const target = path.join(stateDir, 'node.json')
  mkdirSync(target)
  const storeUrl = new URL('../node/lib/store.mjs', import.meta.url).href

  try {
    const script = `import {saveNodeStore} from ${JSON.stringify(storeUrl)}; try { saveNodeStore({version:1,tokens:[],model:'test',createdAt:'now'}); console.log('unexpected-success') } catch { console.log('write-failed') }`
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: { ...process.env, CB_POCKET_HOME: stateDir },
      windowsHide: true,
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), 'write-failed')
    assert.equal(existsSync(target), true, 'the previous target must remain')
    assert.deepEqual(readdirSync(stateDir).filter((name) => name.endsWith('.tmp')), [])
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('connection staleness treats a silent socket as dead after the heartbeat window', () => {
  assert.equal(typeof heartbeat.isConnectionStale, 'function', 'isConnectionStale export is missing')
  assert.equal(heartbeat.isConnectionStale(1_000, 1_000 + 55_000), false)
  assert.equal(heartbeat.isConnectionStale(1_000, 1_000 + 55_001), true)
  assert.equal(heartbeat.isConnectionStale(Number.NaN, 10_000), false)
  assert.equal(heartbeat.isConnectionStale(0, 10_000, 5_000), true)
})

test('stop escalation resends once and reconnects only when the socket is stale', () => {
  assert.equal(typeof heartbeat.stopEscalation, 'function', 'stopEscalation export is missing')
  assert.equal(heartbeat.stopEscalation({ busy: false, stale: true, retried: false }), 'none')
  assert.equal(heartbeat.stopEscalation({ busy: true, stale: true, retried: false }), 'reconnect')
  assert.equal(heartbeat.stopEscalation({ busy: true, stale: false, retried: false }), 'resend')
  assert.equal(heartbeat.stopEscalation({ busy: true, stale: false, retried: true }), 'wait')
})

test('history paging slices from the end and reports hasMore', () => {
  assert.equal(typeof threadPage.sliceFromEnd, 'function', 'sliceFromEnd export is missing')
  const items = Array.from({ length: 12 }, (_, index) => `m${index}`)
  assert.deepEqual(threadPage.sliceFromEnd(items, { limit: 5, offset: 0 }), {
    items: ['m7', 'm8', 'm9', 'm10', 'm11'],
    page: { total: 12, offset: 0, limit: 5, hasMore: true },
  })
  assert.deepEqual(threadPage.sliceFromEnd(items, { limit: 10, offset: 5 }), {
    items: ['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6'],
    page: { total: 12, offset: 5, limit: 7, hasMore: false },
  })
  assert.deepEqual(threadPage.sliceFromEnd(items, { limit: 5, offset: 2 }), {
    items: ['m5', 'm6', 'm7', 'm8', 'm9'],
    page: { total: 12, offset: 2, limit: 5, hasMore: true },
  })
  assert.deepEqual(threadPage.sliceFromEnd(items, { limit: 10, offset: 15 }), {
    items: [],
    page: { total: 12, offset: 15, limit: 0, hasMore: false },
  })
  assert.deepEqual(threadPage.sliceFromEnd(items, {}), {
    items,
    page: { total: 12, offset: 0, limit: 12, hasMore: false },
  })
  // 没有 limit 时 offset 不生效，保持旧行为
  assert.deepEqual(threadPage.sliceFromEnd(items, { offset: 5 }).items, items)
})

test('history page merge prepends older messages and replaces on first page or session switch', () => {
  assert.equal(typeof historyPage.mergeHistoryPage, 'function', 'mergeHistoryPage export is missing')
  const current = {
    sessionId: 's1',
    messages: [{ id: 'b' }, { id: 'c' }],
    page: { total: 4, offset: 0, limit: 2, hasMore: true },
  }
  const older = {
    sessionId: 's1',
    messages: [{ id: 'a' }, { id: 'b' }],
    page: { total: 4, offset: 2, limit: 2, hasMore: false },
  }
  assert.deepEqual(
    historyPage.mergeHistoryPage(current, older).messages.map((message) => message.id),
    ['a', 'b', 'c'],
  )
  const first = { sessionId: 's1', messages: [{ id: 'c' }], page: { total: 4, offset: 0, limit: 1, hasMore: true } }
  assert.deepEqual(
    historyPage.mergeHistoryPage(current, first).messages.map((message) => message.id),
    ['c'],
  )
  const other = { sessionId: 's2', messages: [{ id: 'x' }], page: { total: 1, offset: 0, limit: 1, hasMore: false } }
  assert.deepEqual(
    historyPage.mergeHistoryPage(current, other).messages.map((message) => message.id),
    ['x'],
  )
})

test('chat modes map to real driver modes and default to execute', () => {
  assert.equal(typeof chatMode.normalizeChatMode, 'function', 'normalizeChatMode export is missing')
  assert.equal(chatMode.normalizeChatMode(undefined), 'execute')
  assert.equal(chatMode.normalizeChatMode('bogus'), 'execute')
  assert.equal(chatMode.normalizeChatMode('plan'), 'plan')
  assert.equal(chatMode.acpModeForChat('plan', 'full'), 'plan')
  assert.equal(chatMode.acpModeForChat('qa', 'full'), 'dontAsk')
  assert.equal(chatMode.acpModeForChat('execute', 'full'), 'fullAccess')
  assert.equal(chatMode.acpModeForChat('execute', 'edits'), 'acceptEdits')
  assert.equal(chatMode.opencodeModeForChat('execute', 'plan', ['build', 'plan']), 'build')
  assert.equal(chatMode.opencodeModeForChat('plan', 'build', ['build', 'plan']), 'plan')
  assert.equal(chatMode.opencodeModeForChat('qa', 'build', ['build', 'plan']), 'plan')
  assert.equal(chatMode.opencodeModeForChat('execute', 'plan', ['plan']), 'plan')
  assert.equal(chatMode.opencodeModeForChat('plan', 'build', ['build']), 'build')
  assert.match(chatMode.promptForChatMode('plan', 'do it'), /^【模式：计划】[\s\S]*\n\ndo it$/)
  assert.match(chatMode.promptForChatMode('qa', 'why'), /^【模式：问答】/)
  assert.equal(chatMode.promptForChatMode('execute', 'plain'), 'plain')
})

test('theme ids normalize, apply to the root element and persist through the storage port', () => {
  assert.equal(typeof theme.normalizeTheme, 'function', 'normalizeTheme export is missing')
  assert.equal(theme.normalizeTheme('midnight'), 'midnight')
  assert.equal(theme.normalizeTheme('paper'), 'paper')
  assert.equal(theme.normalizeTheme('mist'), 'mist')
  assert.ok(theme.THEME_COLORS.paper && theme.THEME_COLORS.mist)
  assert.equal(theme.normalizeTheme('bogus'), 'field')
  assert.equal(theme.normalizeTheme(undefined), 'field')

  const meta = {
    value: '',
    setAttribute(name, value) {
      if (name === 'content') this.value = value
    },
  }
  const root = {
    dataset: {},
    querySelector: (selector) => (selector.includes('theme-color') ? meta : null),
  }
  assert.equal(theme.applyTheme(root, 'ember'), 'ember')
  assert.equal(root.dataset.theme, 'ember')
  assert.equal(meta.value, '#0e0a08')
  assert.equal(theme.applyTheme(null, 'midnight'), 'midnight')

  const store = new Map()
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  }
  assert.equal(theme.loadTheme(storage), 'field')
  theme.saveTheme(storage, 'midnight')
  assert.equal(theme.loadTheme(storage), 'midnight')

  const broken = {
    getItem() {
      throw new Error('denied')
    },
    setItem() {
      throw new Error('denied')
    },
  }
  assert.equal(theme.loadTheme(broken), 'field')
  theme.saveTheme(broken, 'ember')
})

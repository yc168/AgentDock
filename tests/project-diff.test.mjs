import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const { parseUnifiedDiff, readProjectDiff } = await import('../node/lib/diff.mjs')

test('unified diff parser extracts files, statuses, counts and hunk content', () => {
  const text = [
    'diff --git a/src/app.js b/src/app.js',
    'index 1111111..2222222 100644',
    '--- a/src/app.js',
    '+++ b/src/app.js',
    '@@ -1,3 +1,4 @@',
    ' const a = 1',
    '-const b = 2',
    '+const b = 3',
    '+const c = 4',
    ' // --- not a header',
    ' // +++ not a header',
    'diff --git a/new.txt b/new.txt',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/new.txt',
    '@@ -0,0 +1,2 @@',
    '+hello',
    '+world',
    'diff --git a/old.txt b/old.txt',
    'deleted file mode 100644',
    '--- a/old.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-gone',
    'diff --git a/logo.png b/logo.png',
    'Binary files a/logo.png and b/logo.png differ',
  ].join('\n')

  const files = parseUnifiedDiff(text)
  assert.deepEqual(files.map((file) => [file.path, file.status]), [
    ['src/app.js', 'M'],
    ['new.txt', 'A'],
    ['old.txt', 'D'],
    ['logo.png', 'M'],
  ])
  assert.deepEqual(files[0].lines.map((line) => line.type), ['hunk', 'ctx', 'del', 'add', 'add', 'ctx', 'ctx'])
  assert.equal(files[0].additions, 2)
  assert.equal(files[0].deletions, 1)
  assert.equal(files[1].additions, 2)
  assert.equal(files[2].deletions, 1)
  assert.equal(files[3].lines[0].text, '二进制文件，未展示内容')
})

test('readProjectDiff returns tracked and untracked changes from a real git repo', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentdock-diff-'))
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe', windowsHide: true })
  try {
    git('init', '-q')
    git('config', 'user.name', 'AgentDock Test')
    git('config', 'user.email', 'test@example.com')
    writeFileSync(path.join(dir, 'tracked.txt'), 'one\ntwo\n', 'utf8')
    mkdirSync(path.join(dir, 'src'))
    writeFileSync(path.join(dir, 'src', 'app.js'), 'const a = 1\n', 'utf8')
    git('add', '.')
    git('commit', '-qm', 'init')

    writeFileSync(path.join(dir, 'tracked.txt'), 'one\nTWO\nthree\n', 'utf8')
    writeFileSync(path.join(dir, 'src', 'app.js'), 'const a = 2\n', 'utf8')
    writeFileSync(path.join(dir, 'untracked.txt'), 'hello\nworld\n', 'utf8')

    const result = await readProjectDiff(dir)
    assert.equal(result.error, undefined)
    const paths = result.files.map((file) => file.path)
    assert.ok(paths.includes('tracked.txt'))
    assert.ok(paths.includes('src/app.js'))
    assert.ok(paths.includes('untracked.txt'))
    const untracked = result.files.find((file) => file.path === 'untracked.txt')
    assert.equal(untracked.status, 'A')
    assert.equal(untracked.additions, 2)
    assert.equal(untracked.lines[0].type, 'hunk')
    const tracked = result.files.find((file) => file.path === 'tracked.txt')
    assert.ok(tracked.additions >= 2)
    assert.ok(tracked.deletions >= 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readProjectDiff reports a clear error outside a git repository', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentdock-nogit-'))
  try {
    const result = await readProjectDiff(dir)
    assert.deepEqual(result.files, [])
    assert.match(result.error, /不是 git 仓库/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

function initRepo(dir) {
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe', windowsHide: true })
  git('init', '-q')
  git('config', 'user.name', 'AgentDock Test')
  git('config', 'user.email', 'test@example.com')
  return git
}

test('readProjectDiff keeps Chinese paths readable and only shows the project subdirectory', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentdock-diff-cn-'))
  try {
    const git = initRepo(dir)
    const sub = path.join(dir, '项目资料', '子项目')
    mkdirSync(sub, { recursive: true })
    writeFileSync(path.join(dir, 'outside.txt'), 'a\n', 'utf8')
    writeFileSync(path.join(sub, '中文 文件.txt'), 'a\n', 'utf8')
    git('add', '.')
    git('commit', '-qm', 'init')
    writeFileSync(path.join(dir, 'outside.txt'), 'b\n', 'utf8')
    writeFileSync(path.join(sub, '中文 文件.txt'), 'b\n', 'utf8')

    const result = await readProjectDiff(sub)
    const paths = result.files.map((file) => file.path)
    assert.deepEqual(paths, ['中文 文件.txt'])
    assert.ok(!paths.includes('outside.txt'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readProjectDiff includes staged changes and repos without a first commit', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentdock-diff-staged-'))
  try {
    const git = initRepo(dir)
    writeFileSync(path.join(dir, 'a.txt'), 'one\n', 'utf8')
    git('add', '.')
    const noHead = await readProjectDiff(dir)
    assert.ok(noHead.files.some((file) => file.path === 'a.txt'))

    git('commit', '-qm', 'init')
    writeFileSync(path.join(dir, 'a.txt'), 'two\n', 'utf8')
    git('add', 'a.txt')
    const staged = await readProjectDiff(dir)
    const file = staged.files.find((item) => item.path === 'a.txt')
    assert.ok(file)
    assert.ok(file.additions >= 1 && file.deletions >= 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readProjectDiff marks truncation when untracked count or byte budget is exceeded', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentdock-diff-trunc-'))
  try {
    initRepo(dir)
    for (const name of ['u1.txt', 'u2.txt', 'u3.txt']) writeFileSync(path.join(dir, name), `${name}\n`.repeat(40), 'utf8')
    const limited = await readProjectDiff(dir, { maxUntracked: 2 })
    assert.equal(limited.truncated, true)
    assert.equal(limited.files.length, 2)

    const small = await readProjectDiff(dir, { maxBytes: 60 })
    assert.equal(small.truncated, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

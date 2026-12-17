import assert from 'node:assert/strict'
import test from 'node:test'

const update = await import('../src/live/appUpdate.mjs')

function makeDeps(overrides = {}) {
  const calls = { install: [], seen: [], permission: 0, toasts: [] }
  const deps = {
    loadVersion: async () => ({ version: '0.3.0', apk: { url: '/api/app.apk', sha256: 'abc123' } }),
    localVersion: '0.2.0',
    native: true,
    canInstall: true,
    seen: () => false,
    markSeen: (version) => calls.seen.push(version),
    install: (url, sha) => calls.install.push([url, sha]),
    requestPermission: () => {
      calls.permission += 1
    },
    toast: (text, tone) => calls.toasts.push([text, tone]),
    ...overrides,
  }
  return { deps, calls }
}

test('version parsing and comparison follow numeric semver order', () => {
  assert.deepEqual(update.parseVersion('v0.2.1'), [0, 2, 1])
  assert.deepEqual(update.parseVersion('1.10'), [1, 10, 0])
  assert.equal(update.parseVersion(''), null)
  assert.equal(update.parseVersion('abc'), null)
  assert.equal(update.compareVersions('0.2.10', '0.2.9'), 1)
  assert.equal(update.compareVersions('0.2.0', '0.2'), 0)
  assert.equal(update.compareVersions('1.0.0', '1.0.1'), -1)
  assert.equal(update.isNewerVersion('0.3.0', '0.2.9'), true)
  assert.equal(update.isNewerVersion('0.2.0', '0.2.0'), false)
  assert.equal(update.isNewerVersion('bad', '0.2.0'), false)
})

test('update decision installs on native, notifies on web and respects seen/permission', () => {
  const base = { remoteVersion: '0.3.0', localVersion: '0.2.0' }
  assert.deepEqual(update.updateDecision({ ...base, native: true }), {
    action: 'install',
    reason: 'update-available',
  })
  assert.deepEqual(update.updateDecision({ ...base, native: false }), { action: 'notify', reason: 'not-native' })
  assert.deepEqual(update.updateDecision({ ...base, native: true, seen: true }), { action: 'none', reason: 'seen' })
  assert.deepEqual(update.updateDecision({ ...base, native: true, canInstall: false }), {
    action: 'permission',
    reason: 'needs-install-permission',
  })
  assert.deepEqual(update.updateDecision({ remoteVersion: '0.2.0', localVersion: '0.2.0', native: true }), {
    action: 'none',
    reason: 'up-to-date',
  })
  assert.deepEqual(update.updateDecision({ remoteVersion: '', localVersion: '0.2.0', native: true }), {
    action: 'none',
    reason: 'unknown-version',
  })
})

test('runUpdateCheck installs a newer APK on native and marks it seen', async () => {
  const { deps, calls } = makeDeps()
  assert.equal(await update.runUpdateCheck(deps), 'installed')
  assert.deepEqual(calls.install, [['/api/app.apk', 'abc123']])
  assert.deepEqual(calls.seen, ['0.3.0'])
  assert.match(calls.toasts[0][0], /0\.3\.0/)
})

test('runUpdateCheck respects seen unless forced, and notifies on web', async () => {
  const seenDeps = makeDeps({ seen: () => true })
  assert.equal(await update.runUpdateCheck(seenDeps.deps), 'skipped')
  assert.deepEqual(seenDeps.calls.install, [])

  const forced = makeDeps({ seen: () => true })
  assert.equal(await update.runUpdateCheck(forced.deps, { force: true }), 'installed')
  assert.deepEqual(forced.calls.install, [['/api/app.apk', 'abc123']])

  const web = makeDeps({ native: false })
  assert.equal(await update.runUpdateCheck(web.deps), 'notified')
  assert.deepEqual(web.calls.install, [])
  assert.deepEqual(web.calls.seen, ['0.3.0'])
})

test('runUpdateCheck asks for install permission without marking it seen', async () => {
  const { deps, calls } = makeDeps({ canInstall: false })
  assert.equal(await update.runUpdateCheck(deps), 'permission')
  assert.equal(calls.permission, 1)
  assert.deepEqual(calls.seen, [])
  assert.deepEqual(calls.install, [])
})

test('runUpdateCheck handles missing APK, failed fetch, cancellation and install errors', async () => {
  const noApk = makeDeps({ loadVersion: async () => ({ version: '0.3.0', apk: null }) })
  assert.equal(await update.runUpdateCheck(noApk.deps), 'unavailable')
  assert.deepEqual(noApk.calls.install, [])

  const failed = makeDeps({ loadVersion: async () => null })
  assert.equal(await update.runUpdateCheck(failed.deps), 'unavailable')
  assert.equal(failed.calls.toasts.length, 0)
  assert.equal(await update.runUpdateCheck(failed.deps, { force: true }), 'unavailable')
  assert.match(failed.calls.toasts[0][0], /检查更新失败/)

  const cancelled = makeDeps({ isCancelled: () => true })
  assert.equal(await update.runUpdateCheck(cancelled.deps), 'skipped')
  assert.deepEqual(cancelled.calls.install, [])

  const broken = makeDeps({
    install: () => {
      throw new Error('bridge missing')
    },
  })
  assert.equal(await update.runUpdateCheck(broken.deps), 'unavailable')
})

test('runUpdateCheck reports up-to-date and invalid versions without side effects', async () => {
  const same = makeDeps({ loadVersion: async () => ({ version: '0.2.0', apk: null }) })
  assert.equal(await update.runUpdateCheck(same.deps), 'up-to-date')
  assert.deepEqual(same.calls.install, [])

  const invalid = makeDeps({ loadVersion: async () => ({ version: 'not-a-version', apk: null }) })
  assert.equal(await update.runUpdateCheck(invalid.deps), 'skipped')
  assert.deepEqual(invalid.calls.install, [])
})

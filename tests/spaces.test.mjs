import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'

const spaces = await import('../node/lib/spaces.mjs')

test('workspace paths become project groups and readable space names', () => {
  assert.equal(spaces.spaceGroupFor('D:/WMS/5.0/项目资料/广西岑科/Code'), '广西岑科')
  assert.equal(spaces.spaceGroupFor('D:\\WMS\\5.0\\项目资料\\永丰\\iWMS5'), '永丰')
  assert.equal(spaces.spaceGroupFor('D:/WMS/5.0/SRM.API5'), '其它空间')
  assert.equal(spaces.spaceNameFor('D:/WMS/5.0/项目资料/广西岑科/Code', 'Code'), 'Code')
  assert.equal(spaces.spaceNameFor('D:/WMS/5.0/SRM.API5', ''), 'SRM.API5')
})

test('conversation spaces dedupe paths case-insensitively and skip empty scratch workspaces', () => {
  const rows = [
    {
      workspace: 'd:/WMS/5.0/项目资料/广西岑科/Code',
      workspace_display_name: 'Code',
      title: '排查 IWMS NullReferenceException',
      custom_title: null,
      deleted_at: null,
      archived_at: null,
      last_message_at: 2000,
    },
    {
      workspace: 'D:\\WMS\\5.0\\项目资料\\广西岑科\\Code',
      workspace_display_name: 'Code',
      title: '',
      custom_title: '',
      deleted_at: null,
      archived_at: null,
      last_message_at: 1000,
    },
    {
      workspace: 'c:/Users/Administrator/CodeBuddy/20261215-scratch',
      title: '',
      custom_title: null,
      deleted_at: null,
      archived_at: null,
      last_message_at: 9999,
    },
    {
      workspace: 'D:/WMS/Jmom/jmom.pda.vue3',
      workspace_display_name: 'jmom.pda.vue3',
      title: '',
      custom_title: 'PDA 分支代码挑拣',
      deleted_at: 123,
      archived_at: null,
      last_message_at: 1500,
    },
  ]
  const result = spaces.summarizeConversationSpaces(rows)
  assert.equal(result.length, 2)
  const guangxi = result.find((item) => item.path === 'd:/WMS/5.0/项目资料/广西岑科/Code')
  assert.ok(guangxi)
  assert.equal(guangxi.group, '广西岑科')
  assert.equal(guangxi.name, 'Code')
  assert.equal(guangxi.sessionCount, 2)
  assert.equal(guangxi.titledCount, 1)
  assert.equal(guangxi.lastActiveMs, 2000)
  const jmom = result.find((item) => item.path.includes('jmom.pda.vue3'))
  assert.equal(jmom.name, 'jmom.pda.vue3')
  assert.equal(jmom.lastActiveMs, 1500)
})

test('readClientConversations reads the CodeBuddy client sqlite schema', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cb-pocket-spaces-db-'))
  const dbPath = path.join(dir, 'codebuddy.db')
  try {
    const db = new DatabaseSync(dbPath)
    db.exec(`create table conversations (
      id text primary key,
      workspace text,
      workspace_display_name text,
      title text,
      custom_title text,
      pinned integer,
      deleted_at integer,
      archived_at integer,
      last_message_at integer
    )`)
    db.prepare(
      'insert into conversations (id, workspace, workspace_display_name, title, custom_title, pinned, deleted_at, archived_at, last_message_at) values (?,?,?,?,?,?,?,?,?)',
    ).run('c1', 'd:/repo/a', 'a', '修复登录', null, 0, null, null, 12345)
    db.close()
    const rows = await spaces.readClientConversations(dbPath)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].id, 'c1')
    assert.equal(rows[0].title, '修复登录')
    const summary = spaces.summarizeConversationSpaces(rows)
    assert.equal(summary.length, 1)
    assert.equal(summary[0].name, 'a')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

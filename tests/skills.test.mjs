import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const { globalSkillRoots, parseSkillMarkdown, scanSkills } = await import('../node/lib/skills.mjs')

function skill(root, id, name, description = `${name} 的说明`) {
  mkdirSync(path.join(root, id), { recursive: true })
  writeFileSync(
    path.join(root, id, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`,
    'utf8',
  )
}

test('skill frontmatter parses block scalars, chomping markers and a BOM', () => {
  const folded = parseSkillMarkdown('\uFEFF---\nname: Fold\ndescription: >-\n  第一行\n  第二行\n---\n', 'fold')
  assert.equal(folded.name, 'Fold')
  assert.equal(folded.description, '第一行 第二行')

  const literal = parseSkillMarkdown('---\nname: Lit\ndescription: |\n  第一行\n  第二行\n---\n', 'lit')
  assert.equal(literal.description, '第一行\n第二行')

  const plain = parseSkillMarkdown('---\ndescription: "普通描述"\n---\n', 'plain')
  assert.equal(plain.name, 'plain')
  assert.equal(plain.description, '普通描述')
})

test('global skill roots union every agent home, env overrides and custom roots', () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'agentdock-skills-home-'))
  try {
    const roots = globalSkillRoots({
      home,
      env: {
        CB_SKILL_ROOTS: 'D:/custom/skills',
        CODEX_HOME: 'D:/codex-home',
        CLAUDE_CONFIG_DIR: 'D:/claude-home',
        XDG_CONFIG_HOME: 'D:/xdg-home',
      },
    })
    assert.equal(roots[0], 'D:/custom/skills')
    for (const expected of [
      path.join(home, '.agents', 'skills'),
      path.join(home, '.codebuddy', 'skills'),
      path.join(home, '.codebuddy', 'marketplace', 'skills'),
      path.join('D:/codex-home', 'skills'),
      path.join('D:/xdg-home', 'opencode', 'skills'),
      path.join(home, '.opencode', 'skills'),
      path.join('D:/claude-home', 'skills'),
      path.join(home, '.workbuddy', 'skills'),
      path.join(home, '.workbuddy-ai', 'skills'),
      path.join(home, '.joycode', 'skills'),
      path.join(home, '.qoder-cn', 'skills'),
      path.join(home, '.trae-cn', 'skills'),
      path.join(home, '.zcode', 'skills'),
    ]) {
      assert.ok(roots.includes(expected), `missing ${expected}`)
    }
    const defaults = globalSkillRoots({ home, env: {} })
    assert.ok(defaults.includes(path.join(home, '.codex', 'skills')))
    assert.ok(defaults.includes(path.join(home, '.config', 'opencode', 'skills')))
    assert.ok(defaults.includes(path.join(home, '.claude', 'skills')))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('global skill scan reads multiple agents, keeps project skills first and dedupes roots', () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'agentdock-skills-home-'))
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'agentdock-skills-cwd-'))
  try {
    skill(path.join(home, '.agents', 'skills'), 'shared-a', 'Shared A')
    skill(path.join(home, '.codebuddy', 'skills'), 'cb-b', 'CodeBuddy B')
    skill(path.join(home, '.codex', 'skills'), 'codex-c', 'Codex C')
    skill(path.join(home, '.config', 'opencode', 'skills'), 'oc-d', 'OpenCode D')
    skill(path.join(home, '.claude', 'skills'), 'claude-f', 'Claude F')
    skill(path.join(home, '.workbuddy-ai', 'skills'), 'wb-ai-g', 'WorkBuddy AI G')
    skill(path.join(home, '.joycode', 'skills'), 'joy-h', 'JoyCode H')
    // 同名 id：项目目录优先于全局目录。
    skill(path.join(cwd, '.codex', 'skills'), 'codex-c', 'Project Codex C')

    const skills = scanSkills({
      home,
      env: {},
      projectRoots: [path.join(cwd, '.codex', 'skills'), path.join(home, '.codex', 'skills')],
    })
    const ids = skills.map((item) => item.id)
    assert.deepEqual(
      [...ids].sort(),
      ['cb-b', 'claude-f', 'codex-c', 'joy-h', 'oc-d', 'shared-a', 'wb-ai-g'],
    )
    assert.equal(skills.find((item) => item.id === 'codex-c').name, 'Project Codex C')
  } finally {
    rmSync(home, { recursive: true, force: true })
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('CB_SKILL_ROOTS is honored through scanSkills without dropping defaults', () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'agentdock-skills-home-'))
  const extra = mkdtempSync(path.join(os.tmpdir(), 'agentdock-skills-extra-'))
  try {
    skill(extra, 'custom-x', 'Custom X')
    const withoutEnv = scanSkills({ home, env: {} })
    assert.ok(withoutEnv.every((item) => item.id !== 'custom-x'))
    const withEnv = scanSkills({ home, env: { CB_SKILL_ROOTS: extra } })
    assert.ok(withEnv.some((item) => item.id === 'custom-x'))
  } finally {
    rmSync(home, { recursive: true, force: true })
    rmSync(extra, { recursive: true, force: true })
  }
})

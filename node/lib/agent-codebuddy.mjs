import path from 'node:path'
import { resolveCliEntry, getSupportedModels } from './cli.mjs'
import { runTurn as acpRunTurn } from './acp.mjs'
import { listProjectSessions, readProjectSession } from './sessions.mjs'
import { scanSkills } from './skills.mjs'

export const id = 'codebuddy'
export const label = 'CodeBuddy'
export const defaultModelLabel = 'CLI 默认'
export const notFoundMessage = '桌面节点找不到 CodeBuddy CLI，请确认已全局安装并登录。'

export function resolveEntry() {
  return resolveCliEntry()
}

export async function listModels() {
  return getSupportedModels()
}

export function runTurn(options) {
  return acpRunTurn(options)
}

export function listSessions(project) {
  return listProjectSessions(project)
}

export function readSession(project, sessionId) {
  return readProjectSession(project, sessionId)
}

export function listSkills({ cwd } = {}) {
  const base = cwd || process.cwd()
  return scanSkills({
    projectRoots: [path.join(base, '.codebuddy', 'skills'), path.join(base, '.agents', 'skills')],
  })
}

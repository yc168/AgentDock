import path from 'node:path'
import * as opencode from './opencode.mjs'
import { listOpenCodeSessions, readOpenCodeSession } from './opencodeSessions.mjs'
import { scanSkills } from './skills.mjs'

export const id = 'opencode'
export const label = opencode.label
export const defaultModelLabel = opencode.defaultModelLabel
export const notFoundMessage = opencode.notFoundMessage

export function resolveEntry() {
  return opencode.resolveEntry()
}

export async function listModels() {
  return opencode.listModels()
}

export function runTurn(options) {
  return opencode.runTurn(options)
}

export function listSessions(project) {
  return listOpenCodeSessions(project)
}

export function readSession(project, sessionId) {
  return readOpenCodeSession(project, sessionId)
}

export function listSkills({ cwd } = {}) {
  const base = cwd || process.cwd()
  return scanSkills({
    projectRoots: [
      path.join(base, '.opencode', 'skills'),
      path.join(base, '.opencode', 'skill'),
      path.join(base, '.agents', 'skills'),
    ],
  })
}

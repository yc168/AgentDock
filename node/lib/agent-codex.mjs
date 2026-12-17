import path from 'node:path'
import * as codex from './codex.mjs'
import { listCodexSessions, readCodexSession } from './codexSessions.mjs'
import { scanSkills } from './skills.mjs'

export const id = 'codex'
export const label = codex.label
export const defaultModelLabel = codex.defaultModelLabel
export const notFoundMessage = codex.notFoundMessage

export function resolveEntry() {
  return codex.resolveEntry()
}

export async function listModels() {
  return codex.listModels()
}

export function runTurn(options) {
  return codex.runTurn(options)
}

export function listSessions(project) {
  return listCodexSessions(project)
}

export function readSession(project, sessionId) {
  return readCodexSession(project, sessionId)
}

export function listSkills({ cwd } = {}) {
  const base = cwd || process.cwd()
  return scanSkills({
    projectRoots: [
      path.join(base, '.agents', 'skills'),
      path.join(base, '.codex', 'skills'),
    ],
  })
}

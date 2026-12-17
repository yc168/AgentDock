import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

/**
 * 节点本地状态目录：
 *   ~/.codebuddy-pocket/node.json    配对 token（只存 SHA-256）、模型偏好
 *   ~/.codebuddy-pocket/threads.json 归一化后的会话历史（跨节点重启保留）
 */
export const POCKET_DIR = process.env.CB_POCKET_HOME || path.join(homedir(), '.codebuddy-pocket')
const NODE_FILE = path.join(POCKET_DIR, 'node.json')
const THREADS_FILE = path.join(POCKET_DIR, 'threads.json')

function ensureDir() {
  mkdirSync(POCKET_DIR, { recursive: true })
}

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJson(file, value) {
  ensureDir()
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  try {
    renameSync(tmp, file)
  } catch (error) {
    try {
      rmSync(tmp, { force: true })
    } catch (cleanupError) {
      console.warn(`[store] 写入失败后无法清理临时文件 ${tmp}：${cleanupError.message}`)
    }
    throw new Error(`写入状态文件失败，原文件保留：${file}：${error.message}`, { cause: error })
  }
}

export function loadNodeStore() {
  const raw = readJson(NODE_FILE, null)
  return {
    version: 1,
    tokens: Array.isArray(raw?.tokens) ? raw.tokens : [],
    model: typeof raw?.model === 'string' && raw.model ? raw.model : null,
    sessionModels:
      raw?.sessionModels && typeof raw.sessionModels === 'object' && !Array.isArray(raw.sessionModels)
        ? raw.sessionModels
        : {},
    notes: raw?.notes && typeof raw.notes === 'object' && !Array.isArray(raw.notes) ? raw.notes : {},
    favorites:
      raw?.favorites && typeof raw.favorites === 'object' && !Array.isArray(raw.favorites) ? raw.favorites : {},
    agent: ['codebuddy', 'codex', 'opencode'].includes(raw?.agent) ? raw.agent : 'codebuddy',
    createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  }
}

export function saveNodeStore(store) {
  writeJson(NODE_FILE, store)
}

export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex')
}

export function createToken() {
  return randomBytes(32).toString('base64url')
}

export function loadThreads() {
  const raw = readJson(THREADS_FILE, null)
  const threads = raw && typeof raw === 'object' && raw.threads && typeof raw.threads === 'object' ? raw.threads : {}
  return { version: 1, threads }
}

export function saveThreads(threads) {
  writeJson(THREADS_FILE, { version: 1, threads })
}

export function pocketDirExists() {
  return existsSync(POCKET_DIR)
}

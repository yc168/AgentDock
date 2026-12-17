import * as codebuddy from './agent-codebuddy.mjs'
import * as codex from './agent-codex.mjs'
import * as opencode from './agent-opencode.mjs'

export const AGENT_IDS = ['codebuddy', 'codex', 'opencode']

const DRIVERS = { codebuddy, codex, opencode }

export function normalizeAgentId(value) {
  const id = String(value ?? '').trim().toLowerCase()
  return AGENT_IDS.includes(id) ? id : null
}

export function getDriver(agentId) {
  return DRIVERS[normalizeAgentId(agentId) || 'codebuddy']
}

/** 节点上可选的 Agent 驱动与当前安装状态（供 Me 页选择器展示）。 */
export function listAgents() {
  return AGENT_IDS.map((agentId) => {
    const driver = DRIVERS[agentId]
    let available = false
    try {
      available = Boolean(driver.resolveEntry())
    } catch {
      available = false
    }
    return { id: agentId, label: driver.label, available }
  })
}

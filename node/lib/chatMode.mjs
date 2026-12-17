import { acpModeFor } from './permission.mjs'

/** 对话三模式：执行（默认）/ 计划 / 问答。 */
export const CHAT_MODES = ['execute', 'plan', 'qa']

export function normalizeChatMode(value) {
  return CHAT_MODES.includes(value) ? value : 'execute'
}

/**
 * CodeBuddy ACP 的会话模式：计划 / 问答优先于权限档位；
 * 执行模式沿用原来的权限映射（default / acceptEdits / fullAccess）。
 */
export function acpModeForChat(chatMode, permissionMode) {
  const mode = normalizeChatMode(chatMode)
  if (mode === 'plan') return 'plan'
  if (mode === 'qa') return 'dontAsk'
  return acpModeFor(permissionMode)
}

/**
 * OpenCode ACP 的 `mode` 配置项：
 *   - 执行 → 回到默认的 build（若 CLI 没有 build，则保留原模式）；
 *   - 计划 / 问答 → plan（若 CLI 不支持 plan，则保留原模式，提示词约束仍生效）。
 */
export function opencodeModeForChat(chatMode, initialMode = 'build', available = []) {
  const mode = normalizeChatMode(chatMode)
  const wanted = mode === 'execute' ? 'build' : 'plan'
  const options = Array.isArray(available) ? available.filter(Boolean) : []
  if (options.length && !options.includes(wanted)) {
    return options.includes(initialMode) ? initialMode : options[0]
  }
  return wanted
}

/**
 * 提示词约束：即使驱动没有硬模式，也把本轮意图说清楚。
 * 只加在送去 CLI 的 prompt 上，App 里展示的用户消息仍是原文。
 */
export function promptForChatMode(chatMode, text) {
  const mode = normalizeChatMode(chatMode)
  const body = String(text ?? '')
  if (mode === 'plan') {
    return `【模式：计划】先分析并给出可执行的计划，不要修改文件、不要执行命令；等我确认后再实施。\n\n${body}`
  }
  if (mode === 'qa') {
    return `【模式：问答】只回答问题，不要修改文件、不要执行命令；需要时只做只读检查。\n\n${body}`
  }
  return body
}

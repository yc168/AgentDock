const COPY = {
  ask: {
    label: '每次询问',
    hint: '每次询问 · 运行命令或改文件先弹窗确认',
    stepMeta: '运行命令 / 改文件前会在手机上弹窗确认',
    index: 'ASK',
    tone: 'safe',
  },
  edits: {
    label: '自动接受编辑',
    hint: '自动接受编辑 · 命令仍会弹窗确认',
    stepMeta: '文件修改自动通过，命令仍会弹窗确认',
    index: 'EDIT',
    tone: 'warn',
  },
  full: {
    label: '完全访问',
    hint: '完全访问 · 操作将直接执行，不再确认',
    stepMeta: '完全访问：命令与文件修改直接执行，不再逐条确认',
    index: 'FULL',
    tone: 'danger',
  },
}

export const PERMISSION_OPTIONS = [
  {
    id: 'ask',
    label: COPY.ask.label,
    description: '默认。读文件、搜索直接进行；运行命令或改文件前在手机上弹窗确认。',
  },
  {
    id: 'edits',
    label: COPY.edits.label,
    description: '文件修改自动通过，不再逐条确认；运行命令仍会弹窗确认。',
  },
  {
    id: 'full',
    label: COPY.full.label,
    description: '跳过全部权限确认：命令、改文件、删除等操作直接执行，不再弹窗。',
  },
]

export function permissionCopy(mode) {
  return COPY[mode] || COPY.ask
}

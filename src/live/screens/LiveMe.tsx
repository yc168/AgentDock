import { useMemo, useState } from 'react'
import {
  Cable,
  Check,
  CheckCircle2,
  ChevronRight,
  CircuitBoard,
  Cpu,
  ExternalLink,
  FlaskConical,
  KeyRound,
  Laptop,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Unplug,
  Zap,
} from 'lucide-react'
import { Sheet, SheetClose, Stagger, Toggle } from '../../components/ui'
import type { LiveConfig } from '../types'
import { nodeLabel } from '../config'
import { PermissionSheet } from '../PermissionSheet'
import { permissionCopy } from '../permissionModes.mjs'
import type { LiveApi } from '../useLive'
import { checkForAppUpdate, installedAppVersion } from '../updateClient'

export function LiveMe({
  api,
  config,
  onOpenPair,
  onUnpair,
  onEnterDemo,
}: {
  api: LiveApi
  config: LiveConfig
  onOpenPair: () => void
  onUnpair: () => void
  onEnterDemo: () => void
}) {
  const [unpairOpen, setUnpairOpen] = useState(false)
  const [permOpen, setPermOpen] = useState(false)
  const [testing, setTesting] = useState(false)
  const [agentBusy, setAgentBusy] = useState<string | null>(null)

  const online = api.status === 'online'
  const permission = permissionCopy(api.permissionMode)
  const models = api.node?.models ?? []
  const agentLabel = api.node?.agentLabel || 'CodeBuddy'
  const currentAgent = api.node?.agent || 'codebuddy'
  const agents = api.node?.agents?.length
    ? api.node.agents
    : [
        { id: 'codebuddy', label: 'CodeBuddy', available: true },
        { id: 'codex', label: 'Codex', available: false },
        { id: 'opencode', label: 'OpenCode', available: false },
      ]
  const sessions = useMemo(
    () => Object.values(api.threadMeta).filter((meta) => meta.sessionId).length,
    [api.threadMeta],
  )

  const testConnection = async () => {
    if (testing) return
    setTesting(true)
    api.haptic(8)
    const rtt = await api.pingNode(2500)
    setTesting(false)
    if (rtt === null) {
      api.showToast('节点没有响应，检查电脑端终端是否还在运行。', 'warn')
    } else {
      api.showToast(`连接正常 · 往返 ${rtt} ms`, 'success')
    }
  }

  const chooseAgent = (item: { id: string; label: string; available: boolean }) => {
    if (agentBusy || !online) return
    if (item.id === currentAgent) return
    if (!item.available) {
      api.showToast(`未检测到 ${item.label} CLI，请先安装并登录，再点「刷新项目」重试。`, 'warn')
      return
    }
    api.haptic(6)
    setAgentBusy(item.id)
    void api.setAgent(item.id).then((ok) => {
      setAgentBusy(null)
      if (ok) api.showToast(`已切换到 ${item.label}：后续对话由 ${item.label} 执行`, 'success')
    })
  }

  return (
    <div className="screen me-screen">
      <Stagger delay={0}>
        <header className="page-head">
          <div>
            <span className="kicker">NODE / CONNECTION</span>
            <h1>我的节点</h1>
          </div>
          <span className="page-head__ver">v{api.node?.version ?? __APP_VERSION__} · LIVE</span>
        </header>
      </Stagger>

      <Stagger delay={60}>
        <section className="profile-card live-profile">
          <div className="profile-card__top">
            <span className="profile-avatar" aria-hidden="true">
              <CircuitBoard size={22} strokeWidth={1.9} />
            </span>
            <div className="profile-card__id">
              <h2>{api.node?.host ?? '桌面节点'}</h2>
              <p>{api.node?.platform ?? nodeLabel(config)}</p>
            </div>
            <span className={`online-chip ${online ? '' : 'online-chip--off'}`}>
              <i className={online ? 'pulse-dot' : 'static-dot'} />
              {online ? '在线' : api.status === 'connecting' ? '连接中' : '离线'}
            </span>
          </div>
          <div className="profile-stats">
            <div>
              <b>{String(api.projects.length).padStart(2, '0')}</b>
              <span>真实空间</span>
            </div>
            <div>
              <b>{String(sessions).padStart(2, '0')}</b>
              <span>可恢复会话</span>
            </div>
            <div>
              <b>{api.running.length}</b>
              <span>正在执行</span>
            </div>
          </div>
        </section>
      </Stagger>

      <Stagger delay={110}>
        <section className="device-card">
          <div className="device-card__top">
            <span className="device-card__icon">
              <Laptop size={22} strokeWidth={1.9} />
            </span>
            <div className="device-card__id">
              <span className="kicker kicker--dark">COMMAND NODE</span>
              <h3>{nodeLabel(config)}</h3>
              <p>{api.node?.name ?? 'AgentDock Node'}</p>
            </div>
            <span className={`online-chip ${online ? '' : 'online-chip--off'}`}>
              <i className={online ? 'pulse-dot' : 'static-dot'} />
              {online ? '已配对' : '待重连'}
            </span>
          </div>

          <div className="device-card__grid">
            <div>
              <span>{agentLabel} CLI</span>
              <b>{api.node?.cliReady ? '已就绪' : '未找到'}</b>
            </div>
            <div>
              <span>链路</span>
              <b>{testing ? '测试中…' : online ? 'WebSocket' : '断开'}</b>
            </div>
            <div>
              <span>空间</span>
              <b>{api.projects.length}</b>
            </div>
            <div>
              <span>传输加密</span>
              <b className="live-warn-text">M1 未启用</b>
            </div>
          </div>

          <div className="device-card__actions">
            <button type="button" className="btn btn--ink btn--sm" onClick={testConnection} disabled={testing}>
              {testing ? <Loader2 size={15} className="spin" /> : <Cable size={15} strokeWidth={2.2} />}
              {testing ? '正在握手…' : '测试连接'}
            </button>
            <button type="button" className="btn btn--paper-ghost btn--sm" onClick={onOpenPair}>
              <KeyRound size={15} strokeWidth={2.2} />
              重新配对
            </button>
            <button type="button" className="btn btn--paper-ghost btn--sm" onClick={api.refreshProjects}>
              <RefreshCw size={15} strokeWidth={2.2} />
              刷新项目
            </button>
          </div>
        </section>
      </Stagger>

      <Stagger delay={145}>
        <div className="section-head section-head--prefs">
          <div>
            <span className="kicker">AGENT</span>
            <h2>执行 Agent</h2>
          </div>
        </div>
        <div className="settings-card">
          <div className="setting-row">
            <span className="setting-row__icon">
              <Cpu size={17} strokeWidth={2} />
            </span>
            <div className="setting-row__text">
              <b>当前驱动 · {agentLabel}</b>
              <p>决定对话、审批与会话历史由哪个 CLI 执行；运行中不能切换。</p>
            </div>
          </div>
          <div className="agent-picker" role="radiogroup" aria-label="选择执行 Agent">
            {agents.map((item) => {
              const active = item.id === currentAgent
              const busy = agentBusy === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`agent-option ${active ? 'is-active' : ''} ${item.available ? '' : 'is-missing'}`}
                  disabled={Boolean(agentBusy) || !online}
                  onClick={() => chooseAgent(item)}
                >
                  <span className="agent-option__head">
                    <strong>{item.label}</strong>
                    {busy ? (
                      <Loader2 size={13} className="spin" />
                    ) : active ? (
                      <Check size={14} strokeWidth={2.8} />
                    ) : null}
                  </span>
                  <span className="agent-option__meta">
                    {active
                      ? api.node?.cliReady
                        ? '当前使用 · CLI 已就绪'
                        : '当前使用 · CLI 未找到'
                      : item.available
                        ? '已检测到 CLI，可切换'
                        : '未检测到 CLI'}
                  </span>
                </button>
              )
            })}
          </div>
          <p className="agent-picker__hint">
            切换后按当前驱动刷新工作空间、模型与会话历史；不同 Agent 的实时对话分别保留。新装 CLI 后点上方「刷新项目」可重新检测。
          </p>
        </div>
      </Stagger>

      <Stagger delay={155}>
        <div className="settings-card">
          <div className="setting-row">
            <span className="setting-row__icon">
              <RefreshCw size={17} strokeWidth={2} />
            </span>
            <div className="setting-row__text">
              <b>应用更新</b>
              <p>
                当前 v{installedAppVersion()} · 节点 v{api.node?.version ?? '—'}；连接成功后会自动检查，有新版时下载并打开系统安装器。
              </p>
            </div>
            <button
              type="button"
              className="btn btn--ink btn--sm"
              onClick={() => {
                void checkForAppUpdate({
                  config,
                  nodeVersion: api.node?.version,
                  toast: api.showToast,
                  force: true,
                })
              }}
            >
              检查更新
            </button>
          </div>
        </div>
      </Stagger>

      <Stagger delay={160}>
        <div className="section-head section-head--prefs">
          <div>
            <span className="kicker">MODEL</span>
            <h2>执行模型</h2>
          </div>
        </div>
        <div className="settings-card">
          <div className="setting-row">
            <span className="setting-row__icon">
              <Zap size={17} strokeWidth={2} />
            </span>
            <div className="setting-row__text">
              <b>默认模型</b>
              <p>只影响新会话；对话页可按当前会话单独选择模型。</p>
            </div>
            <select
              className="live-select"
              value={models.includes(api.node?.model ?? '') ? api.node?.model : ''}
              onChange={(event) => {
                if (!event.target.value) return
                api.setModel(event.target.value)
                api.showToast(`已切换默认模型到 ${event.target.value}`)
              }}
              disabled={!models.length}
              aria-label="选择默认模型"
            >
              {models.length ? (
                models.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))
              ) : (
                <option value="">{agentLabel} 默认模型</option>
              )}
            </select>
          </div>
        </div>
      </Stagger>

      <Stagger delay={200}>
        <div className="section-head section-head--prefs">
          <div>
            <span className="kicker">PREFERENCES</span>
            <h2>偏好设置</h2>
          </div>
        </div>
        <div className="settings-card">
          <div className="setting-row">
            <span className={`setting-row__icon ${api.permissionMode === 'full' ? 'is-danger' : ''}`}>
              {api.permissionMode === 'full' ? (
                <Unlock size={17} strokeWidth={2} />
              ) : api.permissionMode === 'edits' ? (
                <ShieldAlert size={17} strokeWidth={2} />
              ) : (
                <ShieldCheck size={17} strokeWidth={2} />
              )}
            </span>
            <div className="setting-row__text">
              <b>操作权限</b>
              <p>{permission.stepMeta}。点击右侧切换档位。</p>
            </div>
            <button
              type="button"
              className={`permission-current permission-current--${api.permissionMode}`}
              onClick={() => {
                api.haptic(6)
                setPermOpen(true)
              }}
              aria-label={`切换操作权限，当前${permission.label}`}
            >
              {permission.label}
              <ChevronRight size={14} strokeWidth={2.4} />
            </button>
          </div>
          <div className="setting-row">
            <span className="setting-row__icon">
              <Zap size={17} strokeWidth={2} />
            </span>
            <div className="setting-row__text">
              <b>触感反馈</b>
              <p>按钮、审批与停止操作时给出轻微震动。</p>
            </div>
            <Toggle
              checked={api.haptics}
              label="触感反馈"
              onChange={(value) => {
                api.setHaptics(value)
                if (value) api.haptic(8)
              }}
            />
          </div>
        </div>
      </Stagger>

      <Stagger delay={240}>
        <section className="security-note">
          <span className="security-note__icon">
            <KeyRound size={17} strokeWidth={2} />
          </span>
          <div>
            <b>只存在这台手机上的 token</b>
            <p>
              配对后节点只保存 token 的 SHA-256，手机用明文 token 建立 WebSocket。M1 走局域网明文传输，请只在可信 Wi-Fi
              下使用；断开配对会立刻删除本地 token。
            </p>
          </div>
        </section>
      </Stagger>

      <Stagger delay={260}>
        <div className="section-head section-head--prefs">
          <div>
            <span className="kicker">LINKS</span>
            <h2>相关链接</h2>
          </div>
        </div>
        <a
          className="settings-card link-card"
          href="https://opencode.ai/"
          rel="noopener noreferrer"
          aria-label="OpenCode 官网（在新窗口或系统浏览器打开）"
          onClick={(event) => {
            // 原生壳（AgentDockApp）让 WebView 走 shouldOverrideUrlLoading，把 https 交给系统浏览器；普通浏览器新标签打开。
            if (typeof navigator !== 'undefined' && navigator.userAgent.includes('AgentDockApp')) return
            event.preventDefault()
            window.open('https://opencode.ai/', '_blank', 'noopener,noreferrer')
          }}
        >
          <div className="setting-row">
            <span className="setting-row__icon">
              <ExternalLink size={17} strokeWidth={2} />
            </span>
            <div className="setting-row__text">
              <b>OpenCode</b>
              <p>opencode.ai · 开源 AI 编码 Agent</p>
            </div>
            <span className="link-card__arrow" aria-hidden="true">
              <ChevronRight size={16} strokeWidth={2.2} />
            </span>
          </div>
        </a>
      </Stagger>

      <Stagger delay={280}>
        <div className="live-danger">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => {
              api.haptic(8)
              onEnterDemo()
            }}
          >
            <FlaskConical size={15} strokeWidth={2.1} />
            体验演示模式
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm live-danger__btn"
            onClick={() => {
              api.haptic(10)
              setUnpairOpen(true)
            }}
          >
            <Unplug size={15} strokeWidth={2.1} />
            断开配对
          </button>
        </div>
        <p className="screen-footnote">
          <span>AGENTDOCK · M1</span>
          真实节点模式 · 同一 Wi-Fi 直连
        </p>
      </Stagger>

      <PermissionSheet
        open={permOpen}
        mode={api.permissionMode}
        onClose={() => setPermOpen(false)}
        onSelect={(mode) => {
          api.setPermissionMode(mode)
          api.haptic(mode === 'full' ? [12, 40, 12] : 8)
          api.showToast(
            mode === 'full'
              ? '已开启完全访问：操作将直接执行'
              : mode === 'edits'
                ? '已切到自动接受编辑：命令仍会弹窗确认'
                : '已切回每次询问：操作前会先弹窗确认',
            mode === 'full' ? 'warn' : 'success',
          )
        }}
      />

      <Sheet open={unpairOpen} onClose={() => setUnpairOpen(false)} title="断开配对">
        <div className="sheet__head">
          <div>
            <span className="kicker">DISCONNECT</span>
            <h3>断开这台手机？</h3>
          </div>
          <SheetClose onClick={() => setUnpairOpen(false)} />
        </div>
        <p className="live-confirm">
          断开后会删除手机上的 token，回到演示模式。电脑端节点不受影响，重新输入配对码即可再连。
        </p>
        <div className="live-confirm__actions">
          <button
            type="button"
            className="btn btn--alert"
            onClick={() => {
              setUnpairOpen(false)
              onUnpair()
            }}
          >
            <Unplug size={15} strokeWidth={2.4} />
            断开并清除 token
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => setUnpairOpen(false)}>
            取消
          </button>
        </div>
        <p className="sheet__foot">
          <CheckCircle2 size={12} strokeWidth={2.2} /> 节点上的会话历史会保留，重新配对后可继续。
        </p>
      </Sheet>
    </div>
  )
}

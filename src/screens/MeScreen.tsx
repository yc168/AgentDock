import { useEffect, useRef, useState } from 'react'
import {
  BellRing,
  CircleCheck,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react'
import { Stagger, Toggle } from '../components/ui'
import { ThemePicker } from '../components/ThemePicker'
import type { BuddyApi } from '../hooks/useBuddy'
import type { Settings } from '../types'

const SETTING_ROWS: {
  key: keyof Settings
  title: string
  desc: string
  icon: typeof ShieldAlert
}[] = [
  {
    key: 'approvalAlerts',
    title: '审批提醒',
    desc: '有操作需要授权时立即推送',
    icon: ShieldAlert,
  },
  {
    key: 'finishAlerts',
    title: '完成通知',
    desc: '任务闭环或部署完成后通知我',
    icon: BellRing,
  },
  {
    key: 'autoReadOnly',
    title: '只读命令自动放行',
    desc: '读取文件、搜索等只读操作不再询问',
    icon: ShieldCheck,
  },
  {
    key: 'haptics',
    title: '触感反馈',
    desc: '按钮与审批操作时给出轻微震动',
    icon: Zap,
  },
]

export function MeScreen({ api, onOpenPair }: { api: BuddyApi; onOpenPair: () => void }) {
  const [testing, setTesting] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  const testConnection = () => {
    if (testing) return
    setTesting(true)
    api.haptic(8)
    timerRef.current = window.setTimeout(() => {
      setTesting(false)
      const latency = 34 + Math.floor(Math.random() * 12)
      api.showToast(`连接正常 · 延迟 ${latency} ms`, 'success')
    }, 850)
  }

  return (
    <div className="screen me-screen">
      <Stagger delay={0}>
        <header className="page-head">
          <div>
            <span className="kicker">PROFILE / NODE</span>
            <h1>我的</h1>
          </div>
          <span className="page-head__ver">v0.1.0 · PROTOTYPE</span>
        </header>
      </Stagger>

      <Stagger delay={60}>
        <section className="profile-card">
          <div className="profile-card__top">
            <span className="profile-avatar" aria-hidden="true">
              澈
            </span>
            <div className="profile-card__id">
              <h2>林澈</h2>
              <p>linche@acme.dev</p>
            </div>
            <span className="profile-role">OWNER</span>
          </div>
          <div className="profile-stats">
            <div>
              <b>05</b>
              <span>已连接工作区</span>
            </div>
            <div>
              <b>46</b>
              <span>本月远程指挥</span>
            </div>
            <div>
              <b>12</b>
              <span>已闭环任务</span>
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
              <h3>Studio Mac</h3>
              <p>macOS 26 · Apple M3 Pro</p>
            </div>
            <span className="online-chip">
              <i className="pulse-dot" />
              在线
            </span>
          </div>

          <div className="device-card__grid">
            <div>
              <span>CodeBuddy CLI</span>
              <b>v0.9.2</b>
            </div>
            <div>
              <span>链路延迟</span>
              <b>{testing ? '测试中…' : '42 ms'}</b>
            </div>
            <div>
              <span>本次在线</span>
              <b>6h 12m</b>
            </div>
            <div>
              <span>传输加密</span>
              <b>E2EE</b>
            </div>
          </div>

          <div className="device-card__actions">
            <button type="button" className="btn btn--ink btn--sm" onClick={testConnection} disabled={testing}>
              {testing ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} strokeWidth={2.2} />}
              {testing ? '正在握手…' : '测试连接'}
            </button>
            <button type="button" className="btn btn--paper-ghost btn--sm" onClick={onOpenPair}>
              <Plus size={15} strokeWidth={2.4} />
              连接真实节点
            </button>
          </div>
        </section>
      </Stagger>

      <Stagger delay={160}>
        <div className="section-head section-head--prefs">
          <div>
            <span className="kicker">PREFERENCES</span>
            <h2>偏好设置</h2>
          </div>
        </div>
        <div className="settings-card">
          {SETTING_ROWS.map((row) => {
            const Icon = row.icon
            return (
              <div className="setting-row" key={row.key}>
                <span className="setting-row__icon">
                  <Icon size={17} strokeWidth={2} />
                </span>
                <div className="setting-row__text">
                  <b>{row.title}</b>
                  <p>{row.desc}</p>
                </div>
                <Toggle
                  checked={api.settings[row.key]}
                  label={row.title}
                  onChange={(value) => {
                    api.updateSetting(row.key, value)
                    api.haptic(8)
                  }}
                />
              </div>
            )
          })}
        </div>
        <div className="settings-card settings-card--theme">
          <ThemePicker />
        </div>
      </Stagger>

      <Stagger delay={210}>
        <section className="security-note">
          <span className="security-note__icon">
            <KeyRound size={17} strokeWidth={2} />
          </span>
          <div>
            <b>命令只在你自己的设备上执行</b>
            <p>当前是演示模式，不会建立真实连接。配对桌面节点后走同一 Wi-Fi 直连，代码与输出不经过第三方服务器；M1 尚未启用 TLS。</p>
          </div>
        </section>
      </Stagger>

      <Stagger delay={250}>
        <div className="me-badges">
          <span>
            <CircleCheck size={14} strokeWidth={2.2} />
            演示数据仅保存在本地
          </span>
        </div>
        <p className="screen-footnote">
          <span>AGENTDOCK</span>
          高保真交互原型 · 让代码在口袋里继续生长
        </p>
      </Stagger>
    </div>
  )
}

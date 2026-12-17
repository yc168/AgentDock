import { useEffect, useState } from 'react'
import { parsePairLink, parsePairQuery } from '../shared/pairLink.mjs'
import { DemoApp } from './DemoApp'
import { LiveApp } from './live/LiveApp'
import { clearConfig, loadConfig, loadMode, saveMode, type AppMode } from './live/config'
import type { LiveConfig } from './live/types'
import type { PairSeed } from './components/PairSheet'

declare global {
  interface Window {
    __agentdockPair?: { consumePairLink?: () => string }
    __agentdockPairLink?: (link: string) => boolean
  }
}

export default function App() {
  const [config, setConfig] = useState<LiveConfig | null>(loadConfig)
  const [mode, setMode] = useState<AppMode>(loadMode)
  const [pairSeed, setPairSeed] = useState<PairSeed | null>(() => {
    const fromQuery = parsePairQuery(typeof location !== 'undefined' ? location.search : '')
    if (fromQuery && typeof history !== 'undefined') {
      try {
        history.replaceState(null, '', location.pathname + location.hash)
      } catch {
        /* ignore */
      }
    }
    return fromQuery ? { ...fromQuery, at: Date.now() } : null
  })

  // 深链（agentdock://pair?host=…&code=…）可来自二维码/终端链接；运行中收到也要能打开配对面板。
  useEffect(() => {
    // 原生可能同时通过「挂载时拉取」和「运行中推送」交付同一条链接，这里做短时去重。
    const last = { link: '', at: 0 }
    const applyPairLink = (link: string) => {
      const parsed = parsePairLink(link)
      if (!parsed) return true
      const now = Date.now()
      if (last.link === link && now - last.at < 10_000) return true
      last.link = link
      last.at = now
      setPairSeed({ ...parsed, at: now })
      return true
    }
    window.__agentdockPairLink = applyPairLink
    const pending = window.__agentdockPair?.consumePairLink?.()
    if (pending) applyPairLink(pending)
    return () => {
      delete window.__agentdockPairLink
    }
  }, [])

  const enterLive = () => {
    const next = loadConfig()
    if (!next) return
    setPairSeed(null)
    setConfig(next)
    setMode('live')
    saveMode('live')
  }

  const enterDemo = () => {
    saveMode('demo')
    setMode('demo')
  }

  const unpair = () => {
    setPairSeed(null)
    clearConfig()
    setConfig(null)
    setMode('demo')
  }

  if (mode === 'live' && config) {
    return (
      <LiveApp
        config={config}
        pairSeed={pairSeed}
        onPairSeedConsumed={() => setPairSeed(null)}
        onUnpair={unpair}
        onEnterDemo={enterDemo}
        onRepaired={enterLive}
      />
    )
  }

  return (
    <DemoApp
      onEnterLive={enterLive}
      pairSeed={pairSeed}
      onPairSeedConsumed={() => setPairSeed(null)}
    />
  )
}

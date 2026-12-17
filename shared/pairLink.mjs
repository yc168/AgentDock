/**
 * 配对深链：`agentdock://pair?host=<节点地址>&code=<6 位配对码>`。
 * 桌面节点终端打印链接/二维码，手机点开即可带地址和配对码进入配对面板。
 * 浏览器场景（页面本身就来自节点）只需要配对码：`http://<节点>/?pair=<6 位>`
 */

export function normalizePairBase(raw) {
  let value = String(raw ?? '').trim()
  if (!value) return ''
  if (value.startsWith('//')) value = `http:${value}`
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`
  let url
  try {
    url = new URL(value)
  } catch {
    return ''
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
  if (!url.hostname || url.username || url.password) return ''
  const pathname = url.pathname.replace(/\/+$/, '')
  return `${url.protocol}//${url.host}${pathname}`
}

function pairCodeDigits(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '')
  return digits.length === 6 ? digits : ''
}

export function buildPairLink({ base, code, compact = false } = {}) {
  const host = normalizePairBase(base)
  const digits = pairCodeDigits(code)
  if (!host) throw new TypeError('Pair link requires a valid http(s) node address')
  if (!digits) throw new TypeError('Pair link requires a 6-digit code')
  if (compact) {
    // 二维码用短参数 + 省略 http://，模块更少、更容易扫。
    const shortHost = host.startsWith('http://') ? host.slice('http://'.length) : host
    return `agentdock://pair?h=${encodeURIComponent(shortHost)}&c=${digits}`
  }
  return `agentdock://pair?host=${encodeURIComponent(host)}&code=${digits}`
}

export function parsePairLink(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return null
  let url
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'agentdock:' || url.host !== 'pair') return null
  const host = normalizePairBase(url.searchParams.get('host') || url.searchParams.get('h') || '')
  const digits = pairCodeDigits(url.searchParams.get('code') || url.searchParams.get('c'))
  if (!host || !digits) return null
  return { base: host, code: digits }
}

/** 浏览器地址里的 `?pair=123456[&host=http://...]`。 */
export function parsePairQuery(search) {
  let params
  try {
    params = new URLSearchParams(String(search ?? ''))
  } catch {
    return null
  }
    const digits = pairCodeDigits(params.get('pair'))
    if (!digits) return null
    return { base: normalizePairBase(params.get('host') || ''), code: digits }
}

/** 浏览器可直接打开的配对链接（同源页面只需配对码）。 */
export function browserPairUrl(base, code) {
  const host = normalizePairBase(base) || (typeof location !== 'undefined' ? location.origin : '')
  const digits = pairCodeDigits(code)
  if (!host || !digits) return ''
  return `${host}/?pair=${digits}`
}

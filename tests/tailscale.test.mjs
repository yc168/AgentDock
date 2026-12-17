import assert from 'node:assert/strict'
import test from 'node:test'

const { normalizeTailscaleIp, tailnetIdentity } = await import('../node/lib/tailscale.mjs')

const status = {
  Self: { UserID: 111, TailscaleIPs: ['100.1.1.1', 'fd7a:115c:a1e0::1'], HostName: 'desk' },
  Peer: {
    phone: { UserID: 111, TailscaleIPs: ['100.2.2.2', 'fd7a:115c:a1e0::2'], HostName: 'phone' },
    other: { UserID: 222, TailscaleIPs: ['100.3.3.3'], HostName: 'other-user' },
    shared: { UserID: 111, TailscaleIPs: ['100.4.4.4'], HostName: 'shared', ShareeNode: true },
    tagged: { UserID: 111, TailscaleIPs: ['100.5.5.5'], HostName: 'ci', Tags: ['tag:ci'] },
    router: { UserID: 111, TailscaleIPs: ['100.6.6.6'], HostName: 'router', PrimaryRoutes: ['10.0.0.0/8'] },
    exit: { UserID: 111, TailscaleIPs: ['100.7.7.7'], HostName: 'exit', ExitNode: true },
    noUser: { TailscaleIPs: ['100.8.8.8'], HostName: 'no-user' },
  },
}

test('tailnet identity accepts only peers of the same Tailscale user', () => {
  assert.deepEqual(tailnetIdentity(status, '100.2.2.2'), { ip: '100.2.2.2', host: 'phone', user: 111 })
  assert.equal(tailnetIdentity(status, '::ffff:100.2.2.2')?.host, 'phone')
  assert.equal(tailnetIdentity(status, 'fd7a:115c:a1e0::2')?.host, 'phone')
  // 非规范 IPv6 写法经 URL 规范化后也能匹配。
  assert.equal(tailnetIdentity(status, 'fd7a:115c:a1e0:0:0:0:0:2')?.host, 'phone')
  assert.equal(tailnetIdentity(status, '100.1.1.1')?.host, 'desk')
  assert.equal(tailnetIdentity(status, '100.3.3.3'), null)
  assert.equal(tailnetIdentity(status, '100.4.4.4'), null)
  assert.equal(tailnetIdentity(status, '100.5.5.5'), null)
  assert.equal(tailnetIdentity(status, '100.6.6.6'), null)
  assert.equal(tailnetIdentity(status, '100.7.7.7'), null)
  assert.equal(tailnetIdentity(status, '100.8.8.8'), null)
  assert.equal(tailnetIdentity(status, '192.168.1.5'), null)
  assert.equal(tailnetIdentity(null, '100.2.2.2'), null)
  assert.equal(tailnetIdentity({ Peer: {} }, '100.2.2.2'), null)
  assert.equal(tailnetIdentity({ Self: { UserID: 0 }, Peer: { a: { UserID: 0, TailscaleIPs: ['100.9.9.9'] } } }, '100.9.9.9'), null)
  assert.equal(tailnetIdentity(status, ''), null)
})

test('tailscale IPs normalize mapped IPv4, zone suffixes and IPv6 shorthand', () => {
  assert.equal(normalizeTailscaleIp('::ffff:100.2.2.2'), '100.2.2.2')
  assert.equal(normalizeTailscaleIp('fd7a:115c:a1e0::2%eth0'), 'fd7a:115c:a1e0::2')
  assert.equal(normalizeTailscaleIp('FD7A:115C:A1E0:0:0:0:0:2'), 'fd7a:115c:a1e0::2')
  assert.equal(normalizeTailscaleIp(' 100.2.2.2 '), '100.2.2.2')
  assert.equal(normalizeTailscaleIp(null), '')
})

test('sameTailnetUser can be disabled with CB_TRUST_TAILNET=0', async () => {
  const { sameTailnetUser } = await import('../node/lib/tailscale.mjs')
  const previous = process.env.CB_TRUST_TAILNET
  process.env.CB_TRUST_TAILNET = '0'
  try {
    assert.equal(await sameTailnetUser('100.2.2.2'), null)
  } finally {
    if (previous === undefined) delete process.env.CB_TRUST_TAILNET
    else process.env.CB_TRUST_TAILNET = previous
  }
})

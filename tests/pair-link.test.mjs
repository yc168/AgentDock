import assert from 'node:assert/strict'
import test from 'node:test'

const pairLink = await import('../shared/pairLink.mjs')

test('pair link normalizes addresses and round-trips a deep link', () => {
  assert.equal(pairLink.normalizePairBase('192.168.10.139:8787/'), 'http://192.168.10.139:8787')
  assert.equal(pairLink.normalizePairBase('https://box.tailnet.ts.net/'), 'https://box.tailnet.ts.net')
  assert.equal(pairLink.normalizePairBase('//100.70.186.13:8787'), 'http://100.70.186.13:8787')
  assert.equal(pairLink.normalizePairBase('http://user:pass@host:8787'), '')
  assert.equal(pairLink.normalizePairBase('ftp://host:21'), '')
  assert.equal(pairLink.normalizePairBase('http://'), '')
  assert.equal(pairLink.normalizePairBase('javascript:alert(1)'), '')
  assert.equal(pairLink.normalizePairBase(''), '')

  const link = pairLink.buildPairLink({ base: '100.70.186.13:8787', code: '123 456' })
  assert.match(link, /^agentdock:\/\/pair\?host=http%3A%2F%2F100\.70\.186\.13%3A8787&code=123456$/)
  assert.deepEqual(pairLink.parsePairLink(link), { base: 'http://100.70.186.13:8787', code: '123456' })

  const compact = pairLink.buildPairLink({ base: '100.70.186.13:8787', code: '123456', compact: true })
  assert.equal(compact, 'agentdock://pair?h=100.70.186.13%3A8787&c=123456')
  assert.deepEqual(pairLink.parsePairLink(compact), { base: 'http://100.70.186.13:8787', code: '123456' })
})

test('pair link rejects invalid links and keeps only six digits', () => {
  assert.equal(pairLink.parsePairLink(''), null)
  assert.equal(pairLink.parsePairLink('not a url'), null)
  assert.equal(pairLink.parsePairLink('https://example.com/?pair=123456'), null)
  assert.equal(pairLink.parsePairLink('agentdock://pair?host=http%3A%2F%2Fa%3A1'), null)
  assert.equal(pairLink.parsePairLink('agentdock://pair?code=123456'), null)
  assert.equal(pairLink.parsePairLink('agentdock://pair?host=http%3A%2F%2Fa%3A1&code=12'), null)
  assert.equal(pairLink.parsePairLink('agentdock://pair?host=http%3A%2F%2Fa%3A1&code=1234567'), null)
  assert.throws(() => pairLink.buildPairLink({ base: '', code: '123456' }))
  assert.throws(() => pairLink.buildPairLink({ base: 'a:1', code: '12' }))
  assert.throws(() => pairLink.buildPairLink({ base: 'ftp://a:1', code: '123456' }))
  assert.throws(() => pairLink.buildPairLink({ base: 'a:1', code: '1234567' }))
})

test('browser pair query and URL only need the code for same-origin pages', () => {
  assert.deepEqual(pairLink.parsePairQuery('?pair=123456'), { base: '', code: '123456' })
  assert.deepEqual(pairLink.parsePairQuery('?pair=123-456&host=100.70.186.13%3A8787'), {
    base: 'http://100.70.186.13:8787',
    code: '123456',
  })
  assert.equal(pairLink.parsePairQuery('?pair=12'), null)
  assert.equal(pairLink.parsePairQuery('?pair=1234567'), null)
  assert.equal(pairLink.browserPairUrl('http://192.168.10.139:8787', '123456'), 'http://192.168.10.139:8787/?pair=123456')
  assert.equal(pairLink.browserPairUrl('', '123456'), '')
})

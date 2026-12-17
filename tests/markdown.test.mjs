import assert from 'node:assert/strict'
import test from 'node:test'

const markdown = await import('../src/components/markdown.mjs').catch(() => ({}))

test('markdown block parser handles headings, paragraphs, lists, quotes, rules and tables', () => {
  assert.equal(typeof markdown.parseMarkdownBlocks, 'function', 'parseMarkdownBlocks export is missing')
  const source = [
    '# 一级标题',
    '',
    '第一段第一行',
    '第一段第二行',
    '',
    '- 项目一',
    '- 项目二',
    '  - 子项目',
    '',
    '1. 步骤一',
    '2. 步骤二',
    '',
    '> 引用里的 **重点**',
    '',
    '---',
    '',
    '| 名称 | 数值 |',
    '| :--- | ---: |',
    '| Alpha | 1 |',
    '| Beta | 2 |',
    '',
    '- [x] 已完成',
    '- [ ] 待办',
  ].join('\n')
  const blocks = markdown.parseMarkdownBlocks(source)
  assert.deepEqual(
    blocks.map((block) => block.type),
    ['heading', 'paragraph', 'list', 'list', 'blockquote', 'hr', 'table', 'list'],
  )
  assert.equal(blocks[0].level, 1)
  assert.equal(blocks[0].text, '一级标题')
  assert.equal(blocks[1].text, '第一段第一行\n第一段第二行')

  const bullet = blocks[2]
  assert.equal(bullet.ordered, false)
  assert.equal(bullet.items.length, 2)
  assert.equal(bullet.items[1].blocks[0].text, '项目二')
  assert.equal(bullet.items[1].blocks[1].type, 'list')
  assert.equal(bullet.items[1].blocks[1].items[0].blocks[0].text, '子项目')

  const ordered = blocks[3]
  assert.equal(ordered.ordered, true)
  assert.equal(ordered.start, 1)
  assert.equal(ordered.items.length, 2)

  assert.equal(blocks[4].blocks[0].type, 'paragraph')
  assert.equal(blocks[4].blocks[0].text, '引用里的 **重点**')
  assert.equal(blocks[5].type, 'hr')

  const table = blocks[6]
  assert.deepEqual(table.headers, ['名称', '数值'])
  assert.deepEqual(table.aligns, ['left', 'right'])
  assert.deepEqual(table.rows, [
    ['Alpha', '1'],
    ['Beta', '2'],
  ])

  const tasks = blocks[7]
  assert.deepEqual(tasks.items.map((item) => item.checked), [true, false])
  assert.equal(tasks.items[0].blocks[0].text, '已完成')
  assert.equal(tasks.items[1].blocks[0].text, '待办')
})

test('markdown inline parser renders emphasis, code, links and line breaks without raw syntax', () => {
  assert.equal(typeof markdown.parseInlineMarkdown, 'function', 'parseInlineMarkdown export is missing')
  const tokens = markdown.parseInlineMarkdown('**加粗** 和 *斜体* 以及 ~~删除~~ 与 `**原样**`\n第二行')
  const types = tokens.map((token) => token.type)
  assert.ok(types.includes('strong'))
  assert.ok(types.includes('em'))
  assert.ok(types.includes('del'))
  assert.ok(types.includes('code'))
  assert.ok(types.includes('br'))
  const strong = tokens.find((token) => token.type === 'strong')
  assert.equal(strong.children[0].value, '加粗')
  const code = tokens.find((token) => token.type === 'code')
  assert.equal(code.value, '**原样**')
  const text = tokens.filter((token) => token.type === 'text').map((token) => token.value).join('')
  assert.ok(!text.includes('**'))
  assert.ok(!text.includes('~~'))

  const link = markdown.parseInlineMarkdown('[OpenCode 官网](https://opencode.ai/ "官网")')[0]
  assert.equal(link.type, 'link')
  assert.equal(link.href, 'https://opencode.ai/')
  assert.equal(link.children[0].value, 'OpenCode 官网')

  const auto = markdown.parseInlineMarkdown('打开 <https://example.com/a> 或访问 https://example.com/b。')
  const links = auto.filter((token) => token.type === 'link')
  assert.deepEqual(links.map((item) => item.href), ['https://example.com/a', 'https://example.com/b'])

  const bad = markdown.parseInlineMarkdown('[点我](javascript:alert(1))')
  assert.equal(bad.some((token) => token.type === 'link'), false)
  assert.equal(bad.map((token) => token.value || '').join(''), '点我')

  const image = markdown.parseInlineMarkdown('![架构图](https://example.com/arch.png)')[0]
  assert.equal(image.type, 'link')
  assert.equal(image.image, true)
  assert.equal(image.href, 'https://example.com/arch.png')

  const escaped = markdown.parseInlineMarkdown('\\*不是斜体\\*')
  assert.equal(escaped.length, 1)
  assert.equal(escaped[0].value, '*不是斜体*')
})

test('markdown safeHref only allows http(s) and www links', () => {
  assert.equal(markdown.safeHref('https://opencode.ai/'), 'https://opencode.ai/')
  assert.equal(markdown.safeHref('http://localhost:8787'), 'http://localhost:8787')
  assert.equal(markdown.safeHref('www.example.com/path'), 'https://www.example.com/path')
  assert.equal(markdown.safeHref('javascript:alert(1)'), null)
  assert.equal(markdown.safeHref('data:text/html,hi'), null)
  assert.equal(markdown.safeHref('/relative/path'), null)
  assert.equal(markdown.safeHref(''), null)
})

test('markdown parser keeps streaming partial markers as readable text', () => {
  const partialBold = markdown.parseInlineMarkdown('正在输出 **未闭合粗体')
  assert.equal(partialBold.some((token) => token.type === 'strong'), false)
  assert.match(partialBold.map((token) => token.value || '').join(''), /未闭合粗体/)

  const partialLink = markdown.parseInlineMarkdown('[未闭合链接](https://example.com')
  assert.ok(partialLink.some((token) => token.type === 'link'), '流式未闭合链接的 URL 部分仍可识别为链接')
  const visible = partialLink
    .map((token) =>
      token.type === 'link' ? (token.children || []).map((child) => child.value || '').join('') : token.value || '',
    )
    .join('')
  assert.equal(visible, '未闭合链接 https://example.com')
  assert.ok(!JSON.stringify(partialLink).includes(']('), '不应显示未闭合链接的原始括号语法')
})

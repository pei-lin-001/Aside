// Step 7 of the second stage: the paths a reader can click. Two halves, both
// testable without a window — the rules that decide what a path is in running
// text, and the pass that turns one into a link in the rendered answer.

import assert from 'node:assert/strict'
import test from 'node:test'

import { fromHtml } from 'hast-util-from-html'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'

import { REMARK_PLUGINS, rehypePlugins } from '../src/renderer/src/markdownPlugins.ts'
import { normalizeMath } from '../src/renderer/src/mathRender.ts'
import { codePath, findPathMentions, toolPaths } from '../src/renderer/src/projectFiles.ts'

const paths = (text) => findPathMentions(text).map((mention) => mention.path)

// --- 2.1: what counts as a path in the text ---------------------------------

test('按空白和标点切开，中文标点紧贴着也算切开', () => {
  const text = '见 src/main/store.ts，它负责存储；再看（docs/a.md）。'
  assert.deepEqual(paths(text), ['src/main/store.ts', 'docs/a.md'])
  const [first] = findPathMentions(text)
  assert.equal(first.start, text.indexOf('src/main/store.ts'))
  assert.equal(first.end, first.start + 'src/main/store.ts'.length)

  // Full-width punctuation on both sides, and a line break ends a run.
  assert.deepEqual(paths('（a/b.ts）'), ['a/b.ts'])
  assert.deepEqual(paths('a/b.ts。\n下一行 c/d.md'), ['a/b.ts', 'c/d.md'])
})

test('中文紧贴路径时只取 ASCII 尾巴，不猜文件名', () => {
  assert.deepEqual(findPathMentions('打开src/a.ts。'), [
    { path: 'src/a.ts', start: 2, end: 10, dir: false }
  ])
  // A name that itself holds Chinese still works, as long as the path starts
  // with an ASCII character.
  assert.deepEqual(paths('`docs/说明.md`'), ['docs/说明.md'])
})

test('中文文件名左边有分隔时整条取，紧贴时保持保守', () => {
  // Brackets, quotes, a space and a line break are how a name is written into
  // a sentence; each of them delimits it.
  assert.deepEqual(paths('打开「想法和思路.md」'), ['想法和思路.md'])
  assert.deepEqual(paths('见 归档/NOBLE说明.md'), ['归档/NOBLE说明.md'])
  assert.deepEqual(paths('在“归档/NOBLE说明.md”里'), ['归档/NOBLE说明.md'])
  assert.deepEqual(paths('上一行\n想法和思路.md'), ['想法和思路.md'])

  // Glued to the prose before it, or at the very start of the text (where the
  // two are the same run), nothing is guessed at.
  assert.deepEqual(paths('见想法和思路.md'), [])
  assert.deepEqual(paths('我们读了想法和思路.md'), [])
  assert.deepEqual(paths('想法和思路.md'), [])
})

test('同一段里中文接 ASCII 时，中文是散文、后面才是路径', () => {
  assert.deepEqual(paths('（见src/a.ts）'), ['src/a.ts'])
  assert.deepEqual(paths('用 entropy.py'), ['entropy.py'])
  assert.deepEqual(paths('（用entropy.py）'), ['entropy.py'])
  // A first segment that is Chinese throughout, or Chinese after the ASCII, is
  // a name and stays whole.
  assert.deepEqual(paths('见 归档/NOBLE说明.md'), ['归档/NOBLE说明.md'])
  assert.deepEqual(paths('「想法和思路.md」'), ['想法和思路.md'])
  assert.deepEqual(paths('「想法/和思路.md」'), ['想法/和思路.md'])
})

test('中文文件名的偏移落在原文上', () => {
  const text = '打开「想法和思路.md」结束'
  const [mention] = findPathMentions(text)
  assert.equal(text.slice(mention.start, mention.end), '想法和思路.md')
  assert.equal(mention.start, text.indexOf('想法'))
})

// --- inline code: the backticks are the boundary ----------------------------

test('行内代码里中文文件名整条就算，其他守卫不变', () => {
  assert.deepEqual(codePath('想法和思路.md'), {
    path: '想法和思路.md',
    start: 0,
    end: 8,
    dir: false
  })
  assert.equal(codePath('归档/NOBLE说明.md')?.path, '归档/NOBLE说明.md')
  assert.equal(codePath('归档/')?.dir, true)
  for (const bad of [
    '/etc/hosts',
    '~/想法.md',
    'a\\想法.md',
    '想法/*.md',
    '想法?.md',
    '../想法.md',
    'https://x/想法.md',
    '想法',
    '.env',
    `${'想'.repeat(200)}.md`
  ]) {
    assert.equal(codePath(bad), undefined, bad)
  }
  // Whitespace makes it a command, not a name: the backticks do not bound that.
  assert.equal(codePath('npm run build -- src/a.ts'), undefined)
})

test('开头的 ./ 去掉，结尾的 / 表示目录', () => {
  const text = '打开./a.md 与 ./docs/ 结束'
  const mentions = findPathMentions(text)
  assert.deepEqual(
    mentions.map((mention) => ({ ...mention, label: text.slice(mention.start, mention.end) })),
    [
      { path: 'a.md', start: 2, end: 8, dir: false, label: './a.md' },
      { path: 'docs', start: 11, end: 18, dir: true, label: './docs/' }
    ]
  )
})

test('句子末尾的句点不属于路径，缩写不算路径', () => {
  assert.deepEqual(paths('see src/a.ts.'), ['src/a.ts'])
  assert.deepEqual(paths('e.g. 与 i.e.'), [])
  assert.deepEqual(paths('见 a.c 这一行'), [])
})

test('最后一段要有扩展名，或以 / 结尾', () => {
  for (const text of ['index.html', 'notes/x.MD', 'docs/', 'a/b/c.tsx']) {
    assert.deepEqual(paths(text), [text.replace(/\/$/, '')], text)
  }
  // Words, versions, ratios and file names without an extension are not places.
  for (const text of ['src/main', 'and/or', '24/7', 'README', 'LICENSE', '3.14', 'v1.2.3']) {
    assert.deepEqual(paths(text), [], text)
  }
})

test('扩展名以数字开头不算，1–8 位以外不算', () => {
  assert.deepEqual(paths('a.1x'), [])
  assert.deepEqual(paths('a.toolongex'), [])
  assert.deepEqual(paths('a.toolonge'), ['a.toolonge'])
})

test('URL、绝对路径、主目录、glob 与上跳都不算', () => {
  for (const text of [
    'https://x/a.ts',
    'http://example.com/docs/',
    '/etc/hosts',
    '~/a.ts',
    'a/**/*.ts',
    'a/*.ts',
    'a/?.md',
    'a\\b.ts',
    '../a.md',
    'src/../a.md'
  ]) {
    assert.deepEqual(paths(text), [], text)
  }
  // The sentence around it is still searched: only the runaway run is refused.
  assert.deepEqual(paths('看 /etc/hosts 和 a/b.ts'), ['a/b.ts'])
})

test('超过 200 字符不算', () => {
  assert.deepEqual(paths(`a/${'x'.repeat(200)}.md`), [])
})

test('一个文本节点最多取 40 条', () => {
  const text = Array.from({ length: 60 }, (_, index) => `f${index}.md`).join(' ')
  assert.equal(findPathMentions(text).length, 40)
  // The cap counts mentions, not runs.
  assert.deepEqual(findPathMentions(`${'word '.repeat(50)}a.md`).map((mention) => mention.path), ['a.md'])
})

test('行内代码里的路径本身就算，反引号是切分点', () => {
  assert.deepEqual(findPathMentions('`src/a.ts`')[0], {
    path: 'src/a.ts',
    start: 1,
    end: 9,
    dir: false
  })
  // Backticks with a whole sentence inside are not one path.
  assert.deepEqual(paths('`npm run build src/a.ts`'), ['src/a.ts'])
})

// --- 2.1: what a tool row was pointed at ------------------------------------

const call = (id, name, args) => ({ id, name, args, status: 'ok' })
const wireCall = (id, name, args) => ({ id, name, args })

test('工具行的路径从 wire 的原始 JSON 取，不拆给人看的那一行', () => {
  const node = {
    wire: [
      {
        role: 'assistant',
        content: '',
        toolCalls: [
          wireCall('a', 'read', '{"path":"src/a.ts"}'),
          wireCall('b', 'ls', '{"path":"src"}'),
          wireCall('c', 'grep', '{"pattern":"x","path":"src/main","glob":"*.ts"}'),
          wireCall('d', 'find', '{"pattern":"*.md","path":"docs"}'),
          wireCall('e', 'write', '{"path":"notes/n.md","content":"x"}'),
          wireCall('f', 'edit', '{"path":"notes/n.md"}')
        ]
      }
    ],
    parts: [
      { kind: 'tool', call: call('a', 'read', 'src/a.ts') },
      { kind: 'tool', call: call('b', 'ls', 'src') },
      { kind: 'tool', call: call('c', 'grep', 'x · src/main · *.ts') },
      { kind: 'tool', call: call('d', 'find', '*.md · docs') },
      { kind: 'tool', call: call('e', 'write', 'notes/n.md') },
      { kind: 'tool', call: call('f', 'edit', 'notes/n.md') }
    ]
  }
  assert.deepEqual(toolPaths(node), {
    a: { path: 'src/a.ts', kind: 'file' },
    b: { path: 'src', kind: 'dir' },
    c: { path: 'src/main', kind: 'dir' },
    d: { path: 'docs', kind: 'dir' },
    e: { path: 'notes/n.md', kind: 'file' },
    f: { path: 'notes/n.md', kind: 'file' }
  })
})

test('旧节点没有 wire 时只认 read / ls 的整串参数', () => {
  const node = {
    tools: [
      call('1', 'read', 'src/a.ts'),
      call('2', 'ls', 'src/main'),
      // `grep` prints three fields joined by ` · `, and a name may contain it.
      call('3', 'grep', 'x · src/main · *.ts'),
      call('4', 'find', '*.md · docs'),
      call('5', 'write', 'notes/n.md')
    ]
  }
  assert.deepEqual(toolPaths(node), {
    '1': { path: 'src/a.ts', kind: 'file' },
    '2': { path: 'src/main', kind: 'dir' }
  })
})

test('wire 里的路径去掉 ./，项目根是空串', () => {
  const node = {
    parts: [
      { kind: 'tool', call: call('a', 'read', './src/a.ts') },
      { kind: 'tool', call: call('b', 'ls', '.') }
    ],
    wire: [
      {
        role: 'assistant',
        content: '',
        toolCalls: [wireCall('a', 'read', '{"path":"./src/a.ts"}'), wireCall('b', 'ls', '{"path":"."}')]
      }
    ]
  }
  assert.deepEqual(toolPaths(node), {
    a: { path: 'src/a.ts', kind: 'file' },
    b: { path: '', kind: 'dir' }
  })
})

test('wire 里没有路径、路径在项目外或不认识这个工具时不给入口', () => {
  const node = {
    parts: [
      { kind: 'tool', call: call('a', 'grep', 'x') },
      { kind: 'tool', call: call('b', 'read', '/etc/passwd') },
      { kind: 'tool', call: call('c', 'bash', 'ls') },
      { kind: 'tool', call: call('d', 'read', 'src/a.ts') }
    ],
    wire: [
      {
        role: 'assistant',
        content: '',
        toolCalls: [
          wireCall('a', 'grep', '{"pattern":"x"}'),
          wireCall('b', 'read', '{"path":"/etc/passwd"}'),
          wireCall('c', 'bash', '{"command":"ls"}'),
          // Unparsable arguments are not a path either.
          wireCall('d', 'read', '{not json')
        ]
      }
    ]
  }
  assert.deepEqual(toolPaths(node), {})
})

// --- the pass in the answer chain -------------------------------------------

const walk = (node, visit) => {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

const rendered = (content, project) =>
  renderToStaticMarkup(
    createElement(
      Markdown,
      { remarkPlugins: REMARK_PLUGINS, rehypePlugins: rehypePlugins({ figures: true, scope: 'zz', project }) },
      normalizeMath(content)
    )
  )

const anchors = (html) => {
  const hits = []
  const textOf = (node) =>
    node.type === 'text' ? node.value ?? '' : (node.children ?? []).map(textOf).join('')
  walk(fromHtml(html, { fragment: true }), (node) => {
    if (node.type === 'element' && node.tagName === 'a') hits.push(node)
  })
  return hits.map((node) => ({
    href: node.properties?.href,
    className: (node.properties?.className ?? []).join(' ') || undefined,
    text: textOf(node)
  }))
}

test('没有项目时回答一个字都不变，也没有可点的路径', () => {
  const source = '见 src/a.ts 和 `src/b.md`，还有 [相对](docs/a.md)。'
  const html = rendered(source, false)
  // The relative link keeps its anchor and loses its address, exactly as the
  // pinned answer output in markdownSource.test.mjs has it.
  assert.deepEqual(anchors(html), [{ href: undefined, className: undefined, text: '相对' }])
  assert.doesNotMatch(html, /doc-path/)
  assert.equal(rendered(source, undefined), html)
})

test('有项目时路径变成链接，相对链接也保留', () => {
  const html = rendered('见 src/a.ts 和 `src/b.md`，还有 [相对](docs/a.md)。', true)
  assert.deepEqual(anchors(html), [
    { href: 'src/a.ts', className: 'doc-path', text: 'src/a.ts' },
    { href: 'src/b.md', className: 'doc-path', text: 'src/b.md' },
    { href: 'docs/a.md', className: undefined, text: '相对' }
  ])
  // The inline code keeps its own markup inside the anchor.
  assert.match(html, /<a class="doc-path" href="src\/b\.md"><code>src\/b\.md<\/code><\/a>/)
})

test('围栏代码、公式、图示和已有链接里的路径不动', () => {
  const source = [
    '```ts',
    'const a = "src/a.ts"',
    '```',
    '',
    '行内公式 $src/b.md$ 结束。',
    '',
    '```html',
    '<svg viewBox="0 0 40 20"><text>src/c.ts</text></svg>',
    '```',
    '',
    '[看 src/d.ts](https://example.com/a)',
    ''
  ].join('\n')
  assert.deepEqual(anchors(rendered(source, true)).map((anchor) => anchor.href), ['https://example.com/a'])
})

test('行内代码里不是整条路径时不上链接', () => {
  const html = rendered('`npm run build -- src/a.ts`', true)
  assert.deepEqual(anchors(html), [])
  assert.match(html, /<code>npm run build -- src\/a\.ts<\/code>/)
})

test('回答里的中文文件名也能点开', () => {
  const html = rendered('打开「想法和思路.md」与 `归档/NOBLE说明.md`。', true)
  assert.deepEqual(anchors(html), [
    { href: '想法和思路.md', className: 'doc-path', text: '想法和思路.md' },
    { href: '归档/NOBLE说明.md', className: 'doc-path', text: '归档/NOBLE说明.md' }
  ])
})

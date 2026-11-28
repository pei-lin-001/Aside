// The document passes: source offsets written into the tree (`sourceSpans`),
// asides drawn back into it (`asideMarks`), and the answer chain pinned so the
// shared plugins can never quietly change what an answer renders as.
//
// The tree is captured with a last plugin rather than read from the DOM: what
// the reader can select is the text node structure, and that is exactly what
// these passes touch.

import assert from 'node:assert/strict'
import test from 'node:test'

import { fromHtml } from 'hast-util-from-html'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'

import { mergeRanges, resolveSelection } from '../src/renderer/src/docSource.ts'
import { REMARK_PLUGINS, documentRehypePlugins, rehypePlugins } from '../src/renderer/src/markdownPlugins.ts'
import { normalizeMath, normalizeMathMapped } from '../src/renderer/src/mathRender.ts'

const walk = (node, visit) => {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

const elementsOf = (tree, tagName) => {
  const hits = []
  walk(tree, (node) => {
    if (node.type === 'element' && node.tagName === tagName) hits.push(node)
  })
  return hits
}

const textOf = (node) => {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

const rangeOf = (node) => {
  const value = node.properties?.dataSrc ?? node.properties?.['data-src']
  assert.equal(typeof value, 'string', 'node has a data-src')
  const [start, end] = value.split(':').map(Number)
  return { start, end }
}

const hasClass = (node, name) => (node.properties?.className ?? []).includes(name)

/** The source text a node's range covers. */
const sliceOf = (source, node) => {
  const { start, end } = rangeOf(node)
  return source.slice(start, end)
}

/** The tree after the whole document chain. */
function documentTree(source, ranges = [], scope = 'doc') {
  const { text, edits } = normalizeMathMapped(source)
  let captured
  const capture = () => (tree) => {
    captured = tree
  }
  renderToStaticMarkup(
    createElement(
      Markdown,
      {
        remarkPlugins: REMARK_PLUGINS,
        rehypePlugins: [
          ...documentRehypePlugins({ figures: true, scope, source: text, edits, ranges }),
          capture
        ]
      },
      text
    )
  )
  return captured
}

function documentHtml(source) {
  const { text, edits } = normalizeMathMapped(source)
  return renderToStaticMarkup(
    createElement(
      Markdown,
      {
        remarkPlugins: REMARK_PLUGINS,
        rehypePlugins: documentRehypePlugins({ figures: true, scope: 'doc', source: text, edits, ranges: [] })
      },
      text
    )
  )
}

function answerHtml(source) {
  return renderToStaticMarkup(
    createElement(
      Markdown,
      { remarkPlugins: REMARK_PLUGINS, rehypePlugins: rehypePlugins({ figures: true, scope: 'zz' }) },
      normalizeMath(source)
    )
  )
}

const hrefs = (html) => {
  const hits = []
  walk(fromHtml(html, { fragment: true }), (node) => {
    if (node.type === 'element' && node.tagName === 'a' && node.properties?.href) hits.push(node.properties.href)
  })
  return hits
}

/** A mark as `docMarkers` produces one: a thread and where it points. */
const mark = (id, createdAt, start, end) => ({
  thread: { id, parentThreadId: 'main', nodeIds: [], createdAt },
  state: 'exact',
  range: { start, end }
})

const DOC = [
  '# 标题',
  '',
  '一段 **粗** 文字 [链接](docs/a.md) 和 `code`。',
  '',
  '行内公式 $a+b$ 与 \\(c\\) 结束。',
  '',
  '\\[x^2\\]',
  '',
  '```ts',
  'const a = 1',
  '  const b = 2',
  '```',
  '',
  '| 甲 | 乙 |',
  '| --- | --- |',
  '| 丙 | 丁 |',
  ''
].join('\n')

test('文本节点带上源区间：span 的切片与它渲染的值逐字相同', () => {
  const tree = documentTree(DOC)
  const spans = elementsOf(tree, 'span').filter((node) => hasClass(node, 'src'))
  assert.ok(spans.length > 10)
  for (const span of spans) {
    const { start, end } = rangeOf(span)
    assert.equal(DOC.slice(start, end), textOf(span))
  }
  // The heading marker is not part of the word, and the word is its own range.
  const heading = elementsOf(tree, 'h1')[0]
  assert.equal(textOf(heading), '标题')
  assert.equal(rangeOf(heading).start, 0)
  assert.equal(sliceOf(DOC, elementsOf(heading, 'span')[0]), '标题')
})

test('每个带位置的可视元素都写了 data-src', () => {
  const tree = documentTree(DOC)
  for (const tag of ['p', 'h1', 'table', 'tr', 'strong', 'a', 'th', 'td', 'pre', 'code']) {
    const nodes = elementsOf(tree, tag)
    assert.ok(nodes.length > 0, tag)
    for (const node of nodes) assert.equal(typeof node.properties?.dataSrc, 'string', `${tag} carries data-src`)
  }
})

test('归一化公式不会让后面的偏移漂移', () => {
  const source = '前\\(a\\)后\n\n第二段 $b$ 结束\n'
  const tree = documentTree(source)
  const p = elementsOf(tree, 'p')[0]
  const { start, end } = rangeOf(p)
  assert.equal(source.slice(start, end), '前\\(a\\)后')
  const second = elementsOf(tree, 'p')[1]
  assert.equal(sliceOf(source, second), '第二段 $b$ 结束')
  // The inline formula's own range keeps its backslashes: it is what is quoted.
  const math = elementsOf(tree, 'math-node')[0]
  assert.equal(sliceOf(source, math), '\\(a\\)')
})

test('围栏代码的 code 子树不包 span，值仍是整段正文', () => {
  const source = '```ts\nconst a = 1\n  const b = 2\n```\n'
  const tree = documentTree(source)
  const pre = elementsOf(tree, 'pre')[0]
  const code = elementsOf(pre, 'code')[0]
  assert.ok(code.children.every((child) => child.type === 'text'))
  assert.equal(textOf(code), 'const a = 1\n  const b = 2\n')
  // The range is the fence body, not the ``` lines: a selection inside it
  // quotes the code, not the fence.
  assert.equal(sliceOf(source, code), 'const a = 1\n  const b = 2\n')
})

test('行内代码与公式是整个位置，不包 span', () => {
  const source = '一个 `code` 和 $a+b$。\n'
  const tree = documentTree(source)
  const code = elementsOf(tree, 'code')[0]
  assert.equal(code.children.length, 1)
  assert.equal(code.children[0].type, 'text')
  assert.equal(sliceOf(source, code), '`code`')
  const math = elementsOf(tree, 'math-node')[0]
  assert.equal(math.children.length, 0)
  assert.equal(sliceOf(source, math), '$a+b$')
})

test('公式与围栏图示带 position，图示整段是一个区间', () => {
  const source = [
    '公式 $a+b$ 与 \\[x^2\\] 结束。',
    '',
    '```html',
    '<svg viewBox="0 0 100 40"><text>图</text></svg>',
    '```',
    ''
  ].join('\n')
  const tree = documentTree(source)
  const math = elementsOf(tree, 'math-node')
  assert.equal(math.length, 2)
  assert.equal(sliceOf(source, math[0]), '$a+b$')
  assert.equal(sliceOf(source, math[1]), '\\[x^2\\]')
  const figure = elementsOf(tree, 'div').find((node) => hasClass(node, 'figure'))
  assert.match(sliceOf(source, figure), /^```html\n<svg[\s\S]*\n```$/)
  // The drawing's own positions count from the fence body and mean nothing in
  // the file, so nothing inside the figure carries a range.
  for (const node of [...elementsOf(figure, 'svg'), ...elementsOf(figure, 'text')]) {
    assert.equal(node.properties?.dataSrc, undefined)
  }
})

test('文件里的相对链接与外部链接都保留，图片仍然不出现', () => {
  const html = documentHtml('[相对](docs/a.md) 与 [外部](https://example.com/a) 与 ![图](pic.png)\n')
  assert.deepEqual(hrefs(html), ['docs/a.md', 'https://example.com/a'])
  const img = []
  walk(fromHtml(html, { fragment: true }), (node) => {
    if (node.type === 'element' && node.tagName === 'img') img.push(node)
  })
  assert.equal(img.length, 0)
})

test('文档里的路径变成链接，链接文字仍是文件里的精确区间', () => {
  const source = '见 src/a.ts 与 `src/b.md` 结束。\n'
  const tree = documentTree(source)
  const anchors = elementsOf(tree, 'a')
  assert.deepEqual(
    anchors.map((node) => [node.properties.href, textOf(node)]),
    [
      ['src/a.ts', 'src/a.ts'],
      ['src/b.md', 'src/b.md']
    ]
  )
  // `docPaths` runs before `sourceSpans`: the label is still an exact span, so
  // selecting it resolves to those characters of the file and not to the
  // paragraph around them.
  const span = elementsOf(anchors[0], 'span').find((node) => hasClass(node, 'src'))
  assert.ok(span, '链接文字有自己的 span')
  assert.equal(sliceOf(source, span), textOf(span))
  // Inline code keeps its own range (the backticks), with the link around it.
  const code = elementsOf(anchors[1], 'code')[0]
  assert.equal(sliceOf(source, code), '`src/b.md`')
})

test('回答在有项目时才保留相对链接', () => {
  const source = '[相对](docs/a.md) 与 [外部](https://example.com/a)\n'
  const html = (project) =>
    renderToStaticMarkup(
      createElement(
        Markdown,
        { remarkPlugins: REMARK_PLUGINS, rehypePlugins: rehypePlugins({ figures: true, scope: 'zz', project }) },
        normalizeMath(source)
      )
    )
  assert.deepEqual(hrefs(html(false)), ['https://example.com/a'])
  assert.deepEqual(hrefs(html(true)), ['docs/a.md', 'https://example.com/a'])
})

test('文档模式仍拒绝能执行或越出项目的地址', () => {
  const html = documentHtml(
    ['[脚本](javascript:alert(1))', '[数据](data:text/html;base64,PHNjcmlwdD4=)', '[根](/etc/passwd)', '[协议](//evil.example/x)'].join(
      '\n\n'
    )
  )
  assert.deepEqual(hrefs(html), [])
})

test('旁问区间把文本切开，data-aside 带全部旁问、最新一条在最后', () => {
  const source = '一段 **粗** 文字。\n'
  const ranges = mergeRanges([mark('t1', 1, 0, 6), mark('t2', 2, 3, 8)])
  const tree = documentTree(source, ranges)
  const marks = elementsOf(tree, 'mark')
  assert.ok(marks.length >= 2)
  for (const node of marks) {
    assert.deepEqual(node.properties.className, ['aside-mark'])
    assert.equal(node.properties.dataAside, 't1 t2')
  }
  // '一段 ' and '粗' are the text covered by the merged 0..8 range; `**` is
  // markup and is not in the DOM at all.
  assert.equal(marks.map(textOf).join(''), '一段 粗')
  // Text outside the range keeps its span and gains no mark.
  const plain = elementsOf(tree, 'span').find((node) => textOf(node) === ' 文字。')
  assert.equal(plain.children.length, 1)
})

test('公式与围栏整块命中时标在元素上，不套 mark', () => {
  const source = '前 $a+b$ 后\n\n```ts\nconst a = 1\n```\n'
  const mathStart = source.indexOf('$a+b$')
  const fenceStart = source.indexOf('```ts')
  const ranges = mergeRanges([
    mark('t1', 1, mathStart, mathStart + 5),
    mark('t2', 2, fenceStart, fenceStart + 20)
  ])
  const tree = documentTree(source, ranges)
  assert.equal(elementsOf(tree, 'mark').length, 0)
  assert.equal(elementsOf(tree, 'math-node')[0].properties.dataAside, 't1')
  assert.equal(elementsOf(tree, 'pre')[0].properties.dataAside, 't2')
  // The formula's and the fence's own ranges are untouched by the mark.
  assert.equal(sliceOf(source, elementsOf(tree, 'math-node')[0]), '$a+b$')
})

test('一条旁问跨粗体与行内代码时，标记停在快照元素外', () => {
  const source = '开 **粗** `code` 收。\n'
  const codeAt = source.indexOf('`code`')
  const ranges = mergeRanges([mark('t1', 1, 2, codeAt + 6)])
  const tree = documentTree(source, ranges)
  const marks = elementsOf(tree, 'mark')
  assert.deepEqual(marks.map(textOf), ['粗', ' '])
  const code = elementsOf(tree, 'code')[0]
  assert.equal(code.properties.dataAside, 't1')
  assert.equal(code.children[0].type, 'text')
})

test('渲染出的 data-src 直接能反解成源文本里的那一段', () => {
  const tree = documentTree(DOC)
  // The reading-order list the DOM side builds: every element carrying a range,
  // with what it renders and the offsets it stands for.
  const elements = []
  walk(tree, (node) => {
    if (node.type === 'element' && typeof node.properties?.dataSrc === 'string') elements.push(node)
  })
  const spans = elements.map((node) => ({ value: textOf(node), ...rangeOf(node) }))
  const at = (node) => elements.indexOf(node)

  // An exact span: an offset inside the link's text is an offset in the file.
  const linkText = elements.find((node) => hasClass(node, 'src') && textOf(node) === '链接')
  assert.deepEqual(
    resolveSelection(spans, { index: at(linkText), offset: 0 }, { index: at(linkText), offset: 2 }),
    { start: DOC.indexOf('链接'), end: DOC.indexOf('链接') + 2 }
  )

  // A snapshot: inline code quotes its backticks, a formula its dollars, so the
  // passage `resolveAnchor` searches for is in the file's own spelling.
  const code = elements.find((node) => node.tagName === 'code')
  const inline = resolveSelection(spans, { index: at(code), offset: 1 }, { index: at(code), offset: 3 })
  assert.equal(DOC.slice(inline.start, inline.end), '`code`')
  const math = elements.find((node) => node.tagName === 'math-node')
  const formula = resolveSelection(spans, { index: at(math), offset: 0 }, { index: at(math), offset: 1 })
  assert.equal(DOC.slice(formula.start, formula.end), '$a+b$')

  // Two ends in different spans: the left keeps its offset, the right snaps.
  const before = elements.find((node) => hasClass(node, 'src') && textOf(node) === '一段 ')
  const mixed = resolveSelection(spans, { index: at(before), offset: 3 }, { index: at(code), offset: 2 })
  assert.equal(DOC.slice(mixed.start, mixed.end), '**粗** 文字 [链接](docs/a.md) 和 `code`')
})

test('normalizeMathMapped 与 normalizeMath 输出一致，偏移能回到源文本', () => {
  for (const source of [
    'a \\(x\\) b',
    'a\n\n\\[x^2\\]\n\nb',
    '`\\(code\\)` 与 $y$ 与 \\(z\\)',
    '```\n\\[fence\\]\n```',
    ''
  ]) {
    const { text, edits } = normalizeMathMapped(source)
    assert.equal(text, normalizeMath(source))
    assert.equal(edits.toSource(text.length, 'end'), source.length)
  }
  const { text, edits } = normalizeMathMapped('前\\(a\\)后')
  assert.equal(text, '前$a$后')
  // The rewritten formula maps to the `\\(a\\)` the reader wrote.
  assert.equal(edits.toSource(1, 'start'), 1)
  assert.equal(edits.toSource(4, 'end'), 6)
  assert.equal(edits.toSource(2, 'start'), 1)
  assert.equal(edits.toSource(3, 'end'), 6)
  assert.equal(edits.toSource(5, 'start'), 7)
})

// The answer chain, pinned: the document passes must not change a single byte
// of what an answer renders as. This is the output before `sourceSpans` and
// `asideMarks` existed, from the same source.
const ANSWER_SOURCE = [
  '## 小标题',
  '',
  '一段 **粗体**、`行内代码`、[链接](https://example.com/a)、[相对](docs/a.md)。',
  '',
  '| 甲 | 乙 |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '行内公式 $a^2+b^2$ 与 \\(c\\)。',
  '',
  '$$E = mc^2$$',
  '',
  '```ts',
  'const x = 1',
  '```',
  '',
  '```html',
  '<svg viewBox="0 0 100 40"><text>图</text><a href="https://example.com/x">链接</a></svg>',
  '```',
  '',
  '![图](pic.png)',
  ''
].join('\n')

const ANSWER_HTML = `<h2>小标题</h2>
<p>一段 <strong>粗体</strong>、<code>行内代码</code>、<a href="https://example.com/a">链接</a>、<a>相对</a>。</p>
<table><thead><tr><th>甲</th><th>乙</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>
<p>行内公式 <math-node data-tex="a^2+b^2"></math-node> 与 <math-node data-tex="c"></math-node>。</p>
<math-node data-tex="E = mc^2" data-display="true"></math-node>
<pre><code class="language-ts">const x = 1
</code></pre>
<div class="figure" data-fig="zz-0"><svg viewBox="0 0 100 40"><text>图</text><a href="https://example.com/x">链接</a></svg>
</div>
<p></p>`

test('回答那条链的输出一字不差，且不写任何文档位置', () => {
  assert.equal(answerHtml(ANSWER_SOURCE), ANSWER_HTML)
  const tree = documentTree(ANSWER_SOURCE)
  // A document is not an answer: it does carry ranges, which is the only
  // difference. The answer chain itself never produces a span.src.
  const answerTree = (() => {
    let captured
    const capture = () => (tree) => {
      captured = tree
    }
    renderToStaticMarkup(
      createElement(
        Markdown,
        { remarkPlugins: REMARK_PLUGINS, rehypePlugins: [...rehypePlugins({ figures: true, scope: 'zz' }), capture] },
        normalizeMath(ANSWER_SOURCE)
      )
    )
    return captured
  })()
  const answerSpans = elementsOf(answerTree, 'span').filter((node) => hasClass(node, 'src'))
  assert.equal(answerSpans.length, 0)
  for (const node of elementsOf(answerTree, 'math-node')) {
    assert.equal(node.properties.dataSrc, undefined)
    assert.equal(node.properties.dataAside, undefined)
  }
  assert.ok(elementsOf(tree, 'span').some((node) => hasClass(node, 'src')))
})

test('渲染成 HTML 后属性仍在：data-src 与 aside-mark 都到得了 DOM', () => {
  const source = '一段文字。\n'
  const { text, edits } = normalizeMathMapped(source)
  const ranges = mergeRanges([mark('t1', 1, 0, 2)])
  const html = renderToStaticMarkup(
    createElement(
      Markdown,
      { remarkPlugins: REMARK_PLUGINS, rehypePlugins: documentRehypePlugins({ figures: true, scope: 'doc', source: text, edits, ranges }) },
      text
    )
  )
  assert.match(html, /<p data-src="0:5">/)
  // The paragraph is one exact text node; the range cuts inside its span and
  // the rest of the sentence stays as text beside the mark.
  assert.match(html, /<span class="src" data-src="0:5"><mark class="aside-mark" data-aside="t1">一段<\/mark>文字。/)
})

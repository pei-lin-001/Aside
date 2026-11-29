import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMath } from '../src/renderer/src/mathRender.ts'
import {
  expandToFormulas,
  expandToTable,
  markdownFromHtml,
  tableAround
} from '../src/renderer/src/selectionMarkdown.ts'

/**
 * Markup shaped like what the renderer produces: KaTeX with both copies and its
 * annotation, Shiki inside a fence's `code-body`, a table inside `table-wrap`.
 */
const katex = (tex, { display = false } = {}) =>
  `<span class="katex${display ? '-display' : ''}">` +
  `<span class="katex-mathml"><math><semantics><mrow><mi>x</mi></mrow>` +
  `<annotation encoding="application/x-tex">${tex}</annotation></semantics></math></span>` +
  `<span class="katex-html" aria-hidden="true"><span class="base">${tex}</span></span>` +
  `</span>`

const mathNode = (tex, display = false) =>
  `<span data-tex="${tex}"${display ? ' data-display="true"' : ''}>${katex(tex, { display })}</span>`

const fence = (lang, code) =>
  `<figure class="code"><figcaption class="code-bar"><span class="code-lang">${lang}</span>` +
  `<button type="button">复制</button></figcaption>` +
  `<div class="code-body"><pre class="shiki"><code>` +
  code
    .split('\n')
    .map((line) => `<span class="line">${line}</span>`)
    .join('\n') +
  `</code></pre></div></figure>`

test('行内公式与独立公式', () => {
  const md = markdownFromHtml(
    `<p>代入 ${mathNode('a^2+b^2')} 得到</p>` +
      mathNode('E = mc^2', true)
  )

  assert.equal(md, '代入 $a^2+b^2$ 得到\n\n$$\nE = mc^2\n$$')
})

test('真实的 KaTeX 输出只留下一次 TeX，不重复 MathML 与 HTML', () => {
  const md = markdownFromHtml(
    `<p>由 ${renderMath('a^2+b^2', false)} 得</p>` +
      `<div class="prose-math">${renderMath('E=mc^2', true)}</div>`
  )

  assert.equal(md, '由 $a^2+b^2$ 得\n\n$$\nE=mc^2\n$$')
  // The rendered copy in the DOM says the formula twice over; the quote says it
  // once.
  assert.equal(md.split('a^2+b^2').length - 1, 1)
})

test('只选中公式的一部分：整个公式都留下', () => {
  // KaTeX only renders the part the reader dragged over; the wrapper still
  // carries the TeX, so the quote keeps the whole formula.
  const partial =
    `<span data-tex="a^2+b^2">` +
    `<span class="katex"><span class="katex-html" aria-hidden="true"><span class="base">b²</span></span></span>` +
    `</span>`

  assert.equal(markdownFromHtml(partial), '$a^2+b^2$')
  // A bare `.katex` whose annotation survived keeps its TeX the same way.
  assert.equal(markdownFromHtml(katex('x+y')), '$x+y$')
})

test('选中范围的两端落在公式里时，向两端扩到整个公式', () => {
  const display = { nodeType: 1 }
  const formula = {
    nodeType: 1,
    closest(selector) {
      if (selector === '.katex') return formula
      if (selector === '.katex-display') return display
      return null
    }
  }
  const text = { nodeType: 3, parentElement: formula }
  const calls = []
  const range = {
    startContainer: text,
    endContainer: text,
    setStartBefore(node) {
      calls.push(['start', node])
    },
    setEndAfter(node) {
      calls.push(['end', node])
    }
  }

  expandToFormulas(range)

  assert.deepEqual(calls, [
    ['start', display],
    ['end', display]
  ])
  // A point outside a formula expands nothing.
  const outside = { nodeType: 3, parentElement: { nodeType: 1, closest: () => null } }
  const plain = { startContainer: outside, endContainer: outside, setStartBefore() {}, setEndAfter() {} }
  expandToFormulas(plain)
})

test('完全落在一张表里的选中，扩成整张表', () => {
  const table = { nodeType: 1 }
  const cell = {
    nodeType: 1,
    closest(selector) {
      return selector === 'table' ? table : null
    }
  }
  const text = { nodeType: 3, parentElement: cell }
  assert.equal(tableAround(text), table)

  const calls = []
  const range = {
    startContainer: text,
    endContainer: text,
    commonAncestorContainer: text,
    setStartBefore(node) {
      calls.push(['start', node])
    },
    setEndAfter(node) {
      calls.push(['end', node])
    }
  }
  expandToTable(range)
  assert.deepEqual(calls, [
    ['start', table],
    ['end', table]
  ])

  // Prose has no such table: nothing widens.
  const plain = { nodeType: 3, parentElement: { nodeType: 1, closest: () => null } }
  assert.equal(tableAround(plain), null)
  const untouched = {
    ...range,
    startContainer: plain,
    endContainer: plain,
    commonAncestorContainer: plain
  }
  expandToTable(untouched)
  assert.equal(calls.length, 2)
})

test('代码块变成带语言的围栏', () => {
  const md = markdownFromHtml(
    `<p>看这段：</p>${fence('ts', 'const a = 1\nconst b = 2')}`
  )

  assert.equal(md, '看这段：\n\n```ts\nconst a = 1\nconst b = 2\n```')
})

test('代码本身含反引号时围栏更长', () => {
  const md = markdownFromHtml(fence('md', 'a ``` b'))

  assert.equal(md, '````md\na ``` b\n````')
})

test('表格变成 GFM 表格，单元格里的公式保留', () => {
  const md = markdownFromHtml(
    `<div class="table-wrap"><table>` +
      `<thead><tr><th align="left">名</th><th>值</th></tr></thead>` +
      `<tbody><tr><td>甲</td><td>${mathNode('x^2')}</td></tr>` +
      `<tr><td>乙</td><td>0</td></tr></tbody></table></div>`
  )

  assert.equal(md, '| 名 | 值 |\n| :--- | --- |\n| 甲 | $x^2$ |\n| 乙 | 0 |')
})

test('嵌套列表按层级缩进', () => {
  const md = markdownFromHtml(
    '<ul><li>一<ul><li>二<ol><li>三</li><li>四</li></ol></li></ul></li><li>五</li></ul>'
  )

  assert.equal(md, '- 一\n  - 二\n    1. 三\n    2. 四\n- 五')
})

test('中文夹公式：字与公式之间不插空格', () => {
  const md = markdownFromHtml(
    `<p>当 ${mathNode('x')} 与 ${mathNode('y')} 同号时，${mathNode('xy>0')}，` +
      `而 ${mathNode('x+y')} 的符号由绝对值大的一方决定。</p>`
  )

  assert.equal(
    md,
    '当 $x$ 与 $y$ 同号时，$xy>0$，而 $x+y$ 的符号由绝对值大的一方决定。'
  )
})

test('强调、链接、行内代码与图片', () => {
  const md = markdownFromHtml(
    '<p><strong>重点</strong>、<em>强调</em>、<code>const a</code>、' +
      '<a href="https://example.com/x">链接</a>、<img alt="示意图" src="a.png"></p>'
  )

  assert.equal(md, '**重点**、*强调*、`const a`、[链接](https://example.com/x)、![示意图](a.png)')
})

test('标题与引用块', () => {
  const md = markdownFromHtml(
    '<h2>第二节</h2><blockquote><p>第一行</p><p>第二行</p></blockquote>'
  )

  assert.equal(md, '## 第二节\n\n> 第一行\n>\n> 第二行')
})

test('图示按替代文字处理，不把图里的标记读成正文', () => {
  const md = markdownFromHtml(
    '<p>前文</p><div class="figure" data-fig="a-1"><svg><text>梯度</text></svg></div><p>后文</p>'
  )

  assert.equal(md, '前文\n\n后文')
})

test('换行与空行归一，不留尾部空白', () => {
  const md = markdownFromHtml('<p>甲<br>乙</p><p>丙</p>')

  assert.equal(md, '甲\\\n乙\n\n丙')
})

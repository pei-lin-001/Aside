// The math stage of the renderer pipeline. The rehype step marks a formula with
// its source; `MathNode` in Markdown.tsx turns that into KaTeX's markup once.
// Importing Markdown.tsx in node would need a JSX transform, so this drives the
// two halves the component sits between: the plugin and `renderMath`.

import assert from 'node:assert/strict'
import test from 'node:test'

import { clearMathCache, katexTrust, rehypeMath, renderMath } from '../src/renderer/src/mathRender.ts'

const text = (value) => ({ type: 'text', value })
const el = (tagName, properties = {}, children = []) => ({
  type: 'element',
  tagName,
  properties,
  children
})
const root = (...children) => ({ type: 'root', children })
/** remark-math marks inline math on `code`, display math on `code` or `pre > code`. */
const inlineMath = (tex) =>
  el('code', { className: ['language-math', 'math-inline'] }, [text(tex)])

function run(tree) {
  rehypeMath()(tree)
  return tree
}

const walk = (node, visit) => {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

const findAll = (node, predicate) => {
  const hits = []
  walk(node, (n) => predicate(n) && hits.push(n))
  return hits
}

const tags = (tree, name) => findAll(tree, (n) => n.tagName === name)

test('rehype 步骤只标记公式，不再解析 HTML', () => {
  const tree = run(root(el('p', {}, [text('前'), inlineMath('E=mc^2'), text('后')])))
  const nodes = tags(tree, 'math-node')
  assert.equal(nodes.length, 1)
  assert.equal(nodes[0].properties.dataTex, 'E=mc^2')
  assert.equal(nodes[0].properties.dataDisplay, undefined)
  // Nothing of KaTeX is in the tree at this stage: no round-trip through HTML.
  assert.equal(tags(tree, 'span').length, 0)
  assert.deepEqual(
    findAll(tree, (n) => n.type === 'text').map((n) => n.value),
    ['前', '后']
  )
})

test('fenced 公式连同 pre 一起换成块级公式', () => {
  const tree = run(
    root(el('pre', {}, [el('code', { className: ['language-math'] }, [text('\\frac{a}{b}')])]))
  )
  assert.equal(tags(tree, 'pre').length, 0)
  const nodes = tags(tree, 'math-node')
  assert.equal(nodes.length, 1)
  assert.equal(nodes[0].properties.dataDisplay, 'true')
  assert.equal(nodes[0].properties.dataTex, '\\frac{a}{b}')
})

test('displayMath 加上的 math-display 也是块级', () => {
  const code = el('code', { className: ['language-math', 'math-display'] }, [text('a^2')])
  const tree = run(root(el('p', {}, [code])))
  assert.equal(tags(tree, 'math-node')[0].properties.dataDisplay, 'true')
})

test('普通代码块不受影响', () => {
  const tree = run(root(el('pre', {}, [el('code', { className: ['language-ts'] }, [text('x')])])))
  assert.equal(tags(tree, 'math-node').length, 0)
  assert.equal(tags(tree, 'code').length, 1)
})

test('行内公式得到与旧 rehype-katex 路径相同的标记，MathML 里保留 TeX 原文', () => {
  const html = renderMath('E=mc^2', false)
  assert.match(html, /class="katex"/)
  assert.match(html, /class="katex-html"/)
  assert.match(html, /class="katex-mathml"/)
  assert.doesNotMatch(html, /katex-display/)
  const annotation = /<annotation encoding="application\/x-tex">([^<]*)<\/annotation>/.exec(html)
  assert.equal(annotation?.[1], 'E=mc^2')
})

test('块级公式得到 katex-display', () => {
  assert.match(renderMath('a^2+b^2', true), /class="katex-display"/)
  assert.doesNotMatch(renderMath('a^2+b^2', false), /katex-display/)
})

test('trust 只放行 htmlData 和 htmlClass', () => {
  assert.equal(katexTrust({ command: '\\htmlData' }), true)
  assert.equal(katexTrust({ command: '\\htmlClass' }), true)
  assert.equal(katexTrust({ command: '\\href' }), false)
  assert.equal(katexTrust({ command: '\\includegraphics' }), false)

  clearMathCache()
  assert.match(renderMath('\\htmlData{link=n1}{x}', false), /data-link="n1"/)
  assert.match(renderMath('\\htmlClass{t1}{y}', false), /\bt1\b/)
  const href = renderMath('\\href{https://example.com}{z}', false)
  assert.doesNotMatch(href, /<a[\s>]/)
  assert.doesNotMatch(renderMath('\\includegraphics{x.png}', false), /<img[\s>]/)
})

test('写坏的公式渲染成 katex-error，不抛出', () => {
  clearMathCache()
  const html = renderMath('\\frac{', false)
  assert.match(html, /class="katex-error"/)
  assert.match(html, /title="ParseError/)
})

test('strict 不再为 html 扩展告警', () => {
  clearMathCache()
  const warned = []
  const original = console.warn
  console.warn = (...args) => warned.push(args.join(' '))
  try {
    renderMath('\\htmlData{link=n1}{x}', false)
  } finally {
    console.warn = original
  }
  assert.deepEqual(warned, [])
})

test('缓存按公式与 display 区分，清空后结果不变', () => {
  clearMathCache()
  const first = renderMath('x^2', false)
  assert.equal(renderMath('x^2', false), first)
  assert.notEqual(renderMath('x^2', true), first)
  clearMathCache()
  assert.equal(renderMath('x^2', false), first)
})

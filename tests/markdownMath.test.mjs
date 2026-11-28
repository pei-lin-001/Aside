// The math stage of the renderer pipeline: react-markdown hands rehype-katex a
// hast tree, rehype-katex calls katex.renderToString with its own options.
// Importing Markdown.tsx in node would need a JSX transform, so this drives the
// real rehype-katex plugin with the same options the app passes ({trust}).

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

import katex from 'katex'
import rehypeKatex from 'rehype-katex'

/** Same rule Markdown.tsx gives rehype-katex. */
const katexTrust = (context) =>
  context.command === '\\htmlData' || context.command === '\\htmlClass'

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
const displayMath = (tex) =>
  el('code', { className: ['language-math', 'math-display'] }, [text(tex)])

function run(tree, options = { trust: katexTrust }) {
  const messages = []
  rehypeKatex(options)(tree, { message: (...args) => messages.push(args), value: '' })
  return { tree, messages }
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

const classesOf = (node) => node.properties?.className ?? []
const hasClass = (tree, name) => findAll(tree, (n) => classesOf(n).includes(name)).length > 0

test('rehype-katex 和直接渲染用的是同一个 katex 版本', () => {
  const requireFromPlugin = createRequire(import.meta.resolve('rehype-katex'))
  const pluginKatex = requireFromPlugin('katex/package.json')
  assert.equal(pluginKatex.version, katex.version)
})

test('行内公式渲染成 KaTeX 标记，MathML 里保留 TeX 原文', () => {
  const { tree, messages } = run(root(el('p', {}, [inlineMath('E=mc^2')])))
  assert.equal(messages.length, 0)
  assert.ok(hasClass(tree, 'katex'))
  assert.ok(hasClass(tree, 'katex-html'))
  assert.ok(hasClass(tree, 'katex-mathml'))
  assert.equal(hasClass(tree, 'katex-display'), false)
  const annotation = findAll(tree, (n) => n.tagName === 'annotation')
  assert.equal(annotation[0].children[0].value, 'E=mc^2')
})

test('独立公式两种写法都得到 katex-display', () => {
  const direct = run(root(el('p', {}, [displayMath('a^2+b^2')]))).tree
  assert.ok(hasClass(direct, 'katex-display'))
  // ```math fences arrive as pre > code.language-math.
  const fenced = run(
    root(el('pre', {}, [el('code', { className: ['language-math'] }, [text('\\frac{a}{b}')])]))
  ).tree
  assert.ok(hasClass(fenced, 'katex-display'))
  assert.equal(findAll(fenced, (n) => n.tagName === 'pre').length, 0)
})

test('trust 只放行 htmlData 和 htmlClass', () => {
  const { tree, messages } = run(
    root(
      el('p', {}, [
        inlineMath('\\htmlData{link=n1}{x}'),
        inlineMath('\\htmlClass{t1}{y}'),
        inlineMath('\\href{https://example.com}{z}'),
        inlineMath('\\includegraphics{x.png}')
      ])
    )
  )
  assert.equal(messages.length, 0)
  const linked = findAll(tree, (n) => n.properties?.dataLink === 'n1')
  assert.equal(linked.length, 1)
  assert.ok(hasClass(tree, 't1'))
  assert.equal(hasClass(tree, 'katex-error'), false)
  // The two untrusted commands keep their source as text, never as a target.
  assert.equal(findAll(tree, (n) => n.tagName === 'a' || n.tagName === 'img').length, 0)
})

test('写坏的公式不会抛出，rehype-katex 记录一条消息并渲染错误标记', () => {
  const { tree, messages } = run(root(el('p', {}, [inlineMath('\\frac{')])))
  assert.equal(messages.length, 1)
  assert.equal(messages[0][1].source, 'rehype-katex')
  assert.ok(hasClass(tree, 'katex-error'))
})

test('rehype-katex 传的选项在 0.19 都还存在', () => {
  // rehype-katex renders with throwOnError:true, then falls back to
  // strict:'ignore', throwOnError:false for a formula it could not parse.
  const render = () =>
    katex.renderToString('\\frac{1}{2}', {
      trust: katexTrust,
      displayMode: false,
      throwOnError: true
    })
  assert.match(render(), /class="katex/)
  assert.match(
    katex.renderToString('\\frac{', { displayMode: false, strict: 'ignore', throwOnError: false }),
    /class="katex-error/
  )
  // rehype-katex reads `error.name` to build the message rule id.
  let thrown
  try {
    katex.renderToString('\\frac{', { throwOnError: true })
  } catch (error) {
    thrown = error
  }
  assert.equal(thrown?.name, 'ParseError')
  // A macros option is forwarded untouched if the app ever sets one.
  assert.match(
    katex.renderToString('\\R', { macros: { '\\R': '\\mathbb{R}' }, throwOnError: true }),
    /mathbb/
  )
  // What MathBlock uses directly: display math, never throwing, strict off.
  assert.match(
    katex.renderToString('\\htmlData{link=n1}{x}', {
      displayMode: true,
      throwOnError: false,
      trust: katexTrust,
      strict: false
    }),
    /data-link="n1"/
  )
})

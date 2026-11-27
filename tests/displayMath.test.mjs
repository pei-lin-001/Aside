import assert from 'node:assert/strict'
import test from 'node:test'

import { displayMath } from '../src/renderer/src/displayMath.ts'

const text = (value) => ({ type: 'text', value })
const math = (tex, offset) => ({
  type: 'element',
  tagName: 'code',
  properties: { className: ['language-math', 'math-inline'] },
  children: [text(tex)],
  ...(offset === undefined ? {} : { position: { start: { offset } } })
})
const p = (...children) => ({ type: 'element', tagName: 'p', properties: {}, children })
const root = (...children) => ({ type: 'root', children })
const run = (tree, source = '') => {
  displayMath()(tree, { value: source })
  return tree
}

test('单独成段的公式变成居中的独立公式', () => {
  const tree = run(root(p(text('\n'), math('E=mc^2'), text(' '))))
  const pre = tree.children[0]
  assert.equal(pre.tagName, 'pre')
  assert.deepEqual(pre.children[0].properties.className, ['language-math', 'math-display'])
  assert.equal(pre.children[0].children[0].value, 'E=mc^2')
})

test('句中用 $$ 写的公式按独立公式渲染，用 $ 写的保持行内', () => {
  const source = '前文 $$a^2$$ 和 $b$ 后文'
  const display = math('a^2', source.indexOf('$$'))
  const inline = math('b', source.indexOf('$b'))
  const tree = run(root(p(text('前文 '), display, text(' 和 '), inline, text(' 后文'))), source)
  assert.equal(tree.children[0].tagName, 'p')
  assert.deepEqual(display.properties.className, ['language-math', 'math-display'])
  assert.deepEqual(inline.properties.className, ['language-math', 'math-inline'])
})

test('一段里有文字或多个公式时不整体提升', () => {
  const tree = run(root(p(text('设 '), math('x')), p(math('a'), text(' '), math('b'))))
  assert.equal(tree.children[0].tagName, 'p')
  assert.equal(tree.children[1].tagName, 'p')
})

test('列表、引用里的单独公式段落同样居中', () => {
  const li = { type: 'element', tagName: 'li', properties: {}, children: [p(math('x^2'))] }
  const tree = run(root({ type: 'element', tagName: 'ul', properties: {}, children: [li] }))
  assert.equal(li.children[0].tagName, 'pre')
})

test('没有位置信息或源码时不会误判为 $$', () => {
  const node = math('y')
  run(root(p(text('句中 '), node, text(' 继续'))))
  assert.deepEqual(node.properties.className, ['language-math', 'math-inline'])
})

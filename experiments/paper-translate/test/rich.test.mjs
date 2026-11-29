import assert from 'node:assert/strict'
import test from 'node:test'

import { renderRich } from '../src/rich.mjs'
import { protectText } from '../src/protect.mjs'

test('renderRich 渲染受保护的数学与模型补写的 $...$', () => {
  const parts = protectText('source $x_1$ and [12]')
  const html = renderRich(`${parts.text} 以及 $\\sigma = 10$ 和 $\\times 4$`, parts.tokens)
  assert.match(html, /katex/)
  assert.doesNotMatch(html, /\$\$?\\sigma/)
  assert.match(html, /cite/)
  assert.match(html, /σ/)
})

test('renderRich 不把普通美元符号吞掉', () => {
  assert.equal(renderRich('cost 5$ only'), 'cost 5$ only')
})

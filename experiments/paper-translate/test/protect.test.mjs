import assert from 'node:assert/strict'
import test from 'node:test'

import { protectText, restoreText, validatePlaceholders } from '../src/protect.mjs'

test('占位符：行内公式里的方括号不会被当成引用', () => {
  const result = protectText('Let $[a,b] \\in \\mathbb{R}$ and see [12], [3, 5], [7]–[9].')
  assert.equal(result.tokens.filter((token) => token.type === 'math').length, 1)
  assert.equal(result.tokens.filter((token) => token.type === 'citation').length, 3)
  assert.match(result.text, /⟦M1⟧/)
  assert.match(result.text, /⟦C1⟧/)
  assert.doesNotMatch(result.text, /\$[a,b]/)
})

test('占位符：恢复后公式和引用原样回来', () => {
  const result = protectText('See $x_[1]$ and [12].')
  assert.equal(restoreText(result.text, result.tokens), 'See $x_[1]$ and [12].')
})

test('占位符：缺一个、重复、出现未知占位符都不通过', () => {
  const result = protectText('$x$ [12]')
  const good = result.text
  assert.equal(validatePlaceholders(result.text, good, result.tokens).ok, true)
  const missing = validatePlaceholders(result.text, good.replace('⟦C1⟧', ''), result.tokens)
  assert.equal(missing.ok, false)
  assert.deepEqual(missing.missing, ['⟦C1⟧'])
  const duplicated = validatePlaceholders(result.text, `${good} ⟦M1⟧`, result.tokens)
  assert.equal(duplicated.ok, false)
  assert.deepEqual(duplicated.duplicated, ['⟦M1⟧'])
  const unexpected = validatePlaceholders(result.text, `${good} ⟦M9⟧`, result.tokens)
  assert.equal(unexpected.ok, false)
  assert.deepEqual(unexpected.unexpected, ['⟦M9⟧'])
})

test('占位符：区间引用保持一个整体', () => {
  const result = protectText('compare [7]–[9] with [12].')
  assert.equal(result.tokens.length, 2)
  assert.equal(result.tokens[0].value, '[7]–[9]')
})

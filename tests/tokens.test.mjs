import assert from 'node:assert/strict'
import test from 'node:test'

import { estimateTokens, messageTokens, toolSchemaTokens } from '../src/shared/tokens.ts'

/**
 * The estimator the app shipped before the char-code rewrite: one regex per
 * code point. Kept here as the reference, so a faster scan can never quietly
 * change what a request is priced at.
 */
function reference(text) {
  let cjk = 0
  for (const char of text) if (/[\u3000-\u9fff\uff00-\uffef]/.test(char)) cjk += 1
  return Math.ceil(cjk + (text.length - cjk) / 4)
}

const CORPUS = {
  cjk: '把整个会话当作一次长请求重放，缓存命中的部分不会重新计费。',
  cjkPunctuation: '（一）「二」、三：四；五？六！七…八—九·十',
  halfwidth: 'ｱｲｳｴｵ ﾊﾝｶｸ 0123456789',
  latin: 'The quick brown fox jumps over the lazy dog. Cache hits are free.',
  code: [
    'export function walk<T>(list: T[], visit: (item: T, index: number) => void): void {',
    '  for (let index = 0; index < list.length; index += 1) visit(list[index], index)',
    '}',
    'const re = /[\\u3000-\\u9fff]/gu'
  ].join('\n'),
  emoji: '🎉🚀👩‍💻🧪 中文和 emoji 🧭 混排',
  surrogatePairs: '𝄞𝕏𠮷𩸽',
  mixed: [
    '先看结论：缓存命中 abc def.',
    '```ts',
    'const n = 1 // 注释',
    '```',
    '$$ \\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2} $$',
    'emoji 🎉 and CJK 中文 together.',
    '| 量 | 记号 | 说明 |',
    '| --- | --- | --- |',
    '| 输入 | `in` | 整段提示 |'
  ].join('\n'),
  empty: '',
  spaces: '   \n\t  \n',
  ideographicSpace: '\u3000\u3000\u3000\u3000',
  boundaries: '\u2fff\u3000\u9fff\ua000\ufeff\uff00\uffef\ufff0'
}

test('estimateTokens matches the reference on every kind of text', () => {
  for (const [name, text] of Object.entries(CORPUS)) {
    assert.equal(estimateTokens(text), reference(text), name)
  }
})

test('estimateTokens is stable at every prefix of the corpus', () => {
  // Streaming prices a growing string; a prefix must never price differently.
  for (const text of Object.values(CORPUS)) {
    for (let end = 0; end <= text.length; end += 1) {
      assert.equal(estimateTokens(text.slice(0, end)), reference(text.slice(0, end)))
    }
  }
})

test('estimateTokens counts a code unit, not a code point', () => {
  // A surrogate pair is two units, so an emoji is worth half a token; a whole
  // code point would round it to one and drift from what providers bill.
  assert.equal(estimateTokens('🎉'), 1)
  assert.equal(estimateTokens('🎉🎉'), 1)
  assert.equal(estimateTokens('🎉🎉🎉🎉'), 2)
  assert.equal(estimateTokens('中'), 1)
  assert.equal(estimateTokens('abcd'), 1)
  assert.equal(estimateTokens('中文'), 2)
  assert.equal(estimateTokens(''), 0)
  assert.equal(estimateTokens('abcde'), 2)
})

test('messageTokens and toolSchemaTokens stay on the same estimator', () => {
  assert.equal(messageTokens([{ role: 'user', content: '中文 abc' }]), 3 + 4)
  assert.equal(toolSchemaTokens([]), reference('[]'))
})

import assert from 'node:assert/strict'
import test from 'node:test'

import { manualNumberParts, startsWithManualNumber } from '../../src/shared/writing/schema/manualNumber.ts'

/**
 * What counts as an author numbering a heading by hand.
 *
 * The answer decides whether the page prints its own number in front of the
 * heading, so a false positive silently adds "1 " to a heading that already has
 * one and a false negative doubles it. The cases below are the shapes Word and
 * people actually write, plus the near misses (a quantity, 3D, 一般).
 */

const hand = (text) => assert.equal(startsWithManualNumber(text), true, text)
const prose = (text) => assert.equal(startsWithManualNumber(text), false, text)

test('chapter words are hand numbering', () => {
  hand('第一章 绪论')
  hand('第 2 节 相关工作')
  hand('第三篇 方法与数据')
  hand('第十章')
})

test('arabic numbers with a separator are hand numbering', () => {
  hand('1 研究背景与意义')
  hand('12 结论')
  hand('1. 方法')
  hand('2、实验')
  hand('1.1 国内外研究现状')
  hand('2.3.4 细节')
})

test('chinese ordinals and brackets are hand numbering', () => {
  hand('一、引言')
  hand('十一、总结')
  hand('（一）研究方法')
  hand('(2) 数据来源')
})

test('a quantity or a word that merely starts with 一 is prose', () => {
  prose('2020 年的进展')
  prose('3D 打印')
  prose('一般情况下的处理')
  prose('3 个数据集上的结果')
  prose('50% 的提升')
})

test('plain headings and empty text are prose', () => {
  prose('摘要')
  prose('研究背景与意义')
  prose('')
  prose('   ')
})

test('leading space and full-width space are looked past', () => {
  hand('  第一章 绪论')
  hand('　1.1 现状')
})

test('手写编号读得出来的数字：阿拉伯、中文、第X章、括号', () => {
  assert.deepEqual(manualNumberParts('第八章 绪论'), [8])
  assert.deepEqual(manualNumberParts('第 2 节 相关工作'), [2])
  assert.deepEqual(manualNumberParts('3 研究方法'), [3])
  assert.deepEqual(manualNumberParts('1. 方法'), [1])
  assert.deepEqual(manualNumberParts('2、实验'), [2])
  assert.deepEqual(manualNumberParts('三、引言'), [3])
  assert.deepEqual(manualNumberParts('十一、总结'), [11])
  assert.deepEqual(manualNumberParts('九十九、附录'), [99])
  assert.deepEqual(manualNumberParts('（一）研究方法'), [1])
  assert.deepEqual(manualNumberParts('(2) 数据来源'), [2])
  // Dotted numbers carry their parents: the level decides which part is its own.
  assert.deepEqual(manualNumberParts('1.1 国内外研究现状'), [1, 1])
  assert.deepEqual(manualNumberParts('2.3.4 细节'), [2, 3, 4])
})

test('读不出数字的手写编号返回 null，不把正文当编号', () => {
  assert.equal(manualNumberParts('摘要'), null)
  assert.deepEqual(manualNumberParts('第一章'), [1])
  assert.equal(manualNumberParts('第末章'), null)
  assert.equal(manualNumberParts('3D 打印'), null)
  assert.equal(manualNumberParts('2020 年的进展'), null)
  assert.equal(manualNumberParts(''), null)
})

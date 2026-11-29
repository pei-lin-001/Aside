import assert from 'node:assert/strict'
import test from 'node:test'

import { quoteSummary } from '../src/renderer/src/quoteSummary.ts'

test('引用摘要：标题、强调、链接与行内代码去掉标记', () => {
  const source =
    '## 第二节\n\n**粗体**、*斜体*、~~删除~~、`code()` 和 [链接](https://example.com)、![图](a.png)。'
  assert.equal(quoteSummary(source), '第二节 粗体、斜体、删除、code() 和 链接、图。')
})

test('引用摘要：行内公式保留为 $…$，公式里的星号不被当成强调', () => {
  assert.equal(
    quoteSummary('设 $a*b = **c**$ 且 $x_1 + y_2$，所以 *结论* 成立。'),
    '设 $a*b = **c**$ 且 $x_1 + y_2$，所以 结论 成立。'
  )
  assert.equal(quoteSummary('价格 $5 与 $6，不是公式。'), '价格 $5 与 $6，不是公式。')
})

test('引用摘要：代码里的星号和反引号保持原样', () => {
  assert.equal(quoteSummary('`a*b*c` 与 `x`'), 'a*b*c 与 x')
  assert.equal(quoteSummary('```ts\nconst s = "**x**"\n```'), 'const s = "**x**"')
})

test('引用摘要：围栏、列表、引用和表格压成一行', () => {
  const source = [
    '> 引用一句',
    '',
    '- 第一项',
    '- 第二项',
    '',
    '| 名称 | 值 |',
    '| --- | --- |',
    '| 甲 | 1 |',
    '',
    '```ts',
    'const x = 1',
    '```'
  ].join('\n')
  assert.equal(quoteSummary(source), '引用一句 第一项 第二项 名称 值 甲 1 const x = 1')
})

test('引用摘要：空白折叠，转义字符还原', () => {
  assert.equal(quoteSummary('  第一行\n\n第二行\t带\\*星号\\*  '), '第一行 第二行 带*星号*')
  assert.equal(quoteSummary(''), '')
})

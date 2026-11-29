import assert from 'node:assert/strict'
import test from 'node:test'

import {
  normalizeMessageQuote,
  quoteBlock,
  quotePath,
  quotePlace,
  quotesOf,
  withQuotes
} from '../src/shared/messageQuotes.ts'

const file = { kind: 'file', projectId: 'p1', path: 'papers/attention.md' }

const textLocator = {
  kind: 'text',
  start: 10,
  end: 40,
  lineStart: 12,
  lineEnd: 18,
  text: '注意力',
  before: '',
  after: '',
  docHash: 'h'
}

test('文件路径与位置：文本给出行范围，PDF 给出页', () => {
  assert.equal(quotePath(file), 'papers/attention.md')
  assert.equal(quotePath({ kind: 'paper', paperId: 'arxiv:1706' }), 'arxiv:1706')
  assert.equal(quotePlace(textLocator), 'L12–18')
  assert.equal(quotePlace({ ...textLocator, lineEnd: 12 }), 'L12')
  assert.equal(quotePlace({ kind: 'whole' }), '')
  assert.equal(quotePlace({ ...textLocator, kind: 'pdfText', page: 3 }), '第 3 页 · L12–18')
  assert.equal(
    quotePlace({
      kind: 'pdfRegion',
      page: 7,
      rect: { x: 0, y: 0, width: 1, height: 1 },
      docHash: 'h'
    }),
    '第 7 页'
  )
  assert.equal(
    quotePlace({
      kind: 'imageRegion',
      rect: { x: 0, y: 0, width: 1, height: 1 },
      docHash: 'h'
    }),
    ''
  )
})

test('引文块写明文件与位置，并把原文变成引用', () => {
  const block = quoteBlock({ doc: file, locator: textLocator, text: '$QK^T$\n第二行' })

  assert.equal(
    block,
    '文件：papers/attention.md\nL12–18：\n> $QK^T$\n> 第二行'
  )
})

test('提问带上引文：引文在前，读者的话在后；没有引文时原样返回', () => {
  const quote = { doc: file, locator: textLocator, text: '注意力' }

  assert.equal(withQuotes('这里的 QK 是什么？', [quote]), [
    '针对这段：',
    '文件：papers/attention.md',
    'L12–18：',
    '> 注意力',
    '',
    '这里的 QK 是什么？'
  ].join('\n'))
  // A question that is only a passage still says what it is about.
  assert.equal(withQuotes('', [quote]).startsWith('针对这段：'), true)
  assert.equal(withQuotes('只有问题', undefined), '只有问题')
  assert.equal(withQuotes('只有问题', []), '只有问题')
})

test('多条引文各自成块，用「这几段」开口', () => {
  const first = { doc: file, locator: textLocator, text: '第一段' }
  const second = {
    doc: { kind: 'file', projectId: 'p1', path: 'papers/softmax.md' },
    locator: { ...textLocator, lineStart: 3, lineEnd: 3 },
    text: '第二段'
  }
  const content = withQuotes('这两个有什么不同？', [first, second])

  assert.equal(content.startsWith('针对这几段：\n'), true)
  assert.equal(content.includes('文件：papers/attention.md\nL12–18：\n> 第一段'), true)
  assert.equal(content.includes('文件：papers/softmax.md\nL3：\n> 第二段'), true)
  assert.equal(content.endsWith('\n\n这两个有什么不同？'), true)
})

test('从会话文件读回的引文逐条校验，坏的一条只丢自己', () => {
  const quote = normalizeMessageQuote({ doc: file, locator: textLocator, text: '注意力' })
  assert.deepEqual(quote, { doc: file, locator: textLocator, text: '注意力' })
  assert.equal(normalizeMessageQuote(null), undefined)
  assert.equal(normalizeMessageQuote({ doc: file, locator: textLocator }), undefined)
  assert.equal(
    normalizeMessageQuote({ doc: file, locator: { start: 0 }, text: 'x' }),
    undefined
  )

  const list = quotesOf({
    quotes: [quote, { doc: 'bad' }, { doc: file, locator: textLocator, text: 3 }]
  })
  assert.equal(list.length, 1)
  assert.deepEqual(list[0], quote)
  // A hand-edited node that is not even a list loses its quotes, not its row.
  assert.deepEqual(quotesOf({ quotes: 'nope' }), [])
  assert.deepEqual(quotesOf({}), [])
})

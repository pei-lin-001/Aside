import assert from 'node:assert/strict'
import test from 'node:test'

import { findCountLabel, matchesInPdfIndex } from '../src/renderer/src/pdfFind.ts'

const page = (text) => ({ text, starts: [0], items: [text], eol: [false] })

test('matchesInPdfIndex：按页顺序返回全部命中，大小写不敏感', () => {
  const index = new Map([
    [3, page('none')],
    [1, page('First needleword and another NeedleWord.')],
    [28, page('Page 28 has a needleword.')]
  ])
  const found = matchesInPdfIndex(index, 'needleword')
  assert.deepEqual(
    found.map((match) => [match.page, match.start, match.text.toLowerCase()]),
    [
      [1, 6, 'needleword'],
      [1, 29, 'needleword'],
      [28, 14, 'needleword']
    ]
  )
  assert.equal(matchesInPdfIndex(index, '  ').length, 0)
  assert.equal(matchesInPdfIndex(index, 'missing').length, 0)
})

test('findCountLabel：索引未完成时计数带省略号', () => {
  assert.equal(findCountLabel(0, 2, false), '1/2')
  assert.equal(findCountLabel(0, 2, true), '1/2…')
  assert.equal(findCountLabel(0, 0, true), '0…')
  assert.equal(findCountLabel(0, 0, false), '0')
})

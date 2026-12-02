import assert from 'node:assert/strict'
import test from 'node:test'

import { cleanAuthorLines, cleanAuthorName } from '../src/shared/paper.ts'

/**
 * Author lines as MinerU extracts them: the PDF's author row, with whatever the
 * page used to point at an affiliation. A name is a person, so every mark that
 * is not part of one has to go — in the library row, the picker, the reading
 * page and the bibliography alike.
 */

test('cleanAuthorName：上标里的机构与脚注记号整段去掉', () => {
  assert.equal(cleanAuthorName('Yunliang Qi<sup>a,1</sup>'), 'Yunliang Qi')
  assert.equal(cleanAuthorName('Meng Lou<sup>b,1</sup>'), 'Meng Lou')
  assert.equal(cleanAuthorName('Yimin Liu<sup>a,*</sup>'), 'Yimin Liu')
  // U+2217 is what some PDFs print where the asterisk would be.
  assert.equal(cleanAuthorName('Lu Li<sup>a,∗</sup>'), 'Lu Li')
  assert.equal(cleanAuthorName('Zhen Yang<sup>a</sup>'), 'Zhen Yang')
  // A subscript is the same kind of mark.
  assert.equal(cleanAuthorName('John Smith<sub>1</sub>'), 'John Smith')
  // Other markup, and an entity the extractor may have escaped.
  assert.equal(cleanAuthorName('<i>Grace</i> Hopper'), 'Grace Hopper')
  assert.equal(cleanAuthorName('Smith &amp; Sons'), 'Smith & Sons')
})

test('cleanAuthorName：一行的每个名字都清掉，逗号分隔保持不变', () => {
  const line =
    'Yunliang Qi<sup>a,1</sup>, Meng Lou<sup>b,1</sup>, Yimin Liu<sup>a,*</sup>, Lu Li<sup>a,∗</sup>, Zhen Yang<sup>a</sup>'
  assert.equal(
    cleanAuthorName(line),
    'Yunliang Qi, Meng Lou, Yimin Liu, Lu Li, Zhen Yang'
  )
  // The exact shape the bug was reported with: MinerU cut the line itself.
  assert.equal(
    cleanAuthorName(
      'Yunliang Qi<sup>a,1</sup>, Meng Lou<sup>b,1</sup>, Yimin Liu<sup>a,*</sup>, Lu Li<sup>a,∗</sup>, Zhen Y…'
    ),
    'Yunliang Qi, Meng Lou, Yimin Liu, Lu Li, Zhen Y'
  )
})

test('cleanAuthorName：残留的脚注记号、数字与空位', () => {
  assert.equal(cleanAuthorName('Jane Doe*'), 'Jane Doe')
  assert.equal(cleanAuthorName('Jane Doe†'), 'Jane Doe')
  assert.equal(cleanAuthorName('Jane Doe‡'), 'Jane Doe')
  assert.equal(cleanAuthorName('Jane Doe§'), 'Jane Doe')
  // An affiliation number glued to the name it belongs to.
  assert.equal(cleanAuthorName('Alan Turing1,2'), 'Alan Turing')
  assert.equal(cleanAuthorName('Li Wei2'), 'Li Wei')
  assert.equal(cleanAuthorName('Zhen Yang<sup>2</sup>'), 'Zhen Yang')
  // The letter-number pair a stripped `<sup>` can leave behind.
  assert.equal(cleanAuthorName('Qi Yunliang a,1'), 'Qi Yunliang')
  assert.equal(cleanAuthorName('Yimin Liu<sup>a,</sup>'), 'Yimin Liu')
  // Nothing left.
  assert.equal(cleanAuthorName('∗'), '')
  assert.equal(cleanAuthorName(''), '')
  assert.equal(cleanAuthorName('   '), '')
  // A garbage value from a hand-edited file is not a name either.
  assert.equal(cleanAuthorName(undefined), '')
  assert.equal(cleanAuthorName(42), '')
})

test('cleanAuthorName：中文名和普通西文名原样保留', () => {
  for (const name of ['张三', '李 明', '王小明', 'Ada Lovelace', 'Alan Turing', 'A. B. Smith', 'Jean-Paul Sartre', 'van Beethoven'])
    assert.equal(cleanAuthorName(name), name)
  // A number after a space is not part of a name, but a name that merely
  // contains a digit-shaped character is not touched.
  assert.equal(cleanAuthorName('李 明 1'), '李 明')
})

test('cleanAuthorName 是幂等的：读时清洗过的行再清一次不变', () => {
  for (const line of [
    'Yunliang Qi<sup>a,1</sup>, Meng Lou<sup>b,1</sup>, Zhen Y…',
    'Jane Doe*',
    'Alan Turing1,2',
    '张三',
    'Ada Lovelace'
  ]) {
    const once = cleanAuthorName(line)
    assert.equal(cleanAuthorName(once), once, `再清一次变了：「${line}」`)
  }
})

test('cleanAuthorLines：逐行清洗，空行与只有记号的行丢掉', () => {
  assert.deepEqual(
    cleanAuthorLines([
      'Yunliang Qi<sup>a,1</sup>, Meng Lou<sup>b,1</sup>',
      '<sup>∗</sup>',
      '',
      '张三<sup>1</sup>'
    ]),
    ['Yunliang Qi, Meng Lou', '张三']
  )
  assert.deepEqual(cleanAuthorLines([]), [])
  assert.deepEqual(cleanAuthorLines(undefined), [])
  // The stored array is not modified: nothing is migrated on disk.
  const stored = ['Yunliang Qi<sup>a,1</sup>']
  cleanAuthorLines(stored)
  assert.deepEqual(stored, ['Yunliang Qi<sup>a,1</sup>'])
})

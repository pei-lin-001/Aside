import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clockTime,
  duplicateTitles,
  rowMeta,
  rowStamp,
  wordsText
} from '../src/renderer/src/manuscriptList.ts'

test('duplicateTitles: 只有出现两次以上的标题会被列出来', () => {
  const rows = [
    { title: '开题报告' },
    { title: '文献综述' },
    { title: '开题报告' },
    { title: ' 开题报告 ' }
  ]
  assert.deepEqual([...duplicateTitles(rows)], ['开题报告'])
  assert.equal(duplicateTitles([]).size, 0)
  assert.equal(duplicateTitles([{ title: '一份' }]).size, 0)
})

test('duplicateTitles: 空标题不算同名', () => {
  assert.equal(duplicateTitles([{ title: '' }, { title: '   ' }, { title: '' }]).size, 0)
})

test('clockTime: 本地时钟的 HH:mm，两位补零', () => {
  assert.equal(clockTime(new Date(2026, 0, 2, 9, 5)), '09:05')
  assert.equal(clockTime(new Date(2026, 0, 2, 23, 59)), '23:59')
  assert.equal(clockTime(new Date(2026, 0, 2, 0, 0)), '00:00')
  assert.equal(clockTime(Number.NaN), '')
})

test('rowStamp: 同名两行用绝对时间，其余行保留相对时间', () => {
  const duplicates = duplicateTitles([{ title: '开题报告' }, { title: '开题报告' }])
  const at = new Date(2026, 11, 3, 14, 7).getTime()
  assert.equal(rowStamp({ title: '开题报告', updatedAt: at }, duplicates, '刚刚'), '14:07')
  assert.equal(rowStamp({ title: '另一篇', updatedAt: at }, duplicates, '刚刚'), '刚刚')
})

test('rowMeta 与 wordsText: 第二行是 项目 · 字数 · 时间', () => {
  assert.equal(wordsText(1234), '1 234 字')
  assert.equal(wordsText(-5), '0 字')
  const row = { projectId: 'p', folder: 'f', title: '稿', words: 224, updatedAt: 0 }
  assert.equal(rowMeta(row, 'NOBLE', '刚刚'), 'NOBLE · 224 字 · 刚刚')
  assert.equal(rowMeta(row, '', ''), '224 字')
})

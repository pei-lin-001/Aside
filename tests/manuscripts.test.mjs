import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ALL_MANUSCRIPTS,
  MANUSCRIPTS_DIR,
  UNTITLED,
  emptyDocument,
  filterManuscripts,
  manuscriptCountText,
  resolveManuscriptFilter,
  sortManuscripts,
  titleOf,
  uniqueFolderName,
  withManuscriptTitle,
  wordCount
} from '../src/shared/writing/manuscripts.ts'

/**
 * The rules a manuscript folder follows, without a disk: which name a new one
 * gets, what a row is called, and which rows a filter keeps.
 */

const row = (folder, projectId, updatedAt, words = 0) => ({
  folder,
  projectId,
  title: folder,
  words,
  updatedAt
})

test('新建文稿的名字：未命名文稿，重名加序号，逐个跳过已占用的', () => {
  assert.equal(uniqueFolderName([]), UNTITLED)
  assert.equal(uniqueFolderName([UNTITLED]), '未命名文稿 2')
  assert.equal(uniqueFolderName([UNTITLED, '未命名文稿 2']), '未命名文稿 3')
  // A gap in the middle is filled rather than skipped: a reader who deleted 3
  // should get it back, not keep climbing.
  assert.equal(uniqueFolderName([UNTITLED, '未命名文稿 3']), '未命名文稿 2')
  // Other titles do not block the number.
  assert.equal(uniqueFolderName(['开题报告', UNTITLED]), '未命名文稿 2')
})

test('显示标题：title 节点的文字；为空时用文件夹名', () => {
  const titled = {
    type: 'doc',
    content: [
      { type: 'title', content: [{ type: 'text', text: '面向长文档的增量排版' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '正文' }] }
    ]
  }
  assert.equal(titleOf(titled, '未命名文稿'), '面向长文档的增量排版')
  // A title node with nothing in it is the same as none.
  const blank = { type: 'doc', content: [{ type: 'title' }, { type: 'paragraph' }] }
  assert.equal(titleOf(blank, '未命名文稿 2'), '未命名文稿 2')
  assert.equal(titleOf(emptyDocument().doc, '未命名文稿 3'), '未命名文稿 3')
  // A document that does not parse at all still has an address.
  assert.equal(titleOf(null, '开题报告'), '开题报告')
})

test('标题里的换行折成一个空格，不把文件折叠成两行', () => {
  const doc = {
    type: 'doc',
    content: [{ type: 'title', content: [{ type: 'text', text: ' 长 标题\n第二行 ' }] }]
  }
  assert.equal(titleOf(doc, 'x'), '长 标题 第二行')
})

test('字数：只数非空白字符，正文、标题、题注一起数', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'title', content: [{ type: 'text', text: '题目' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '一二 三\n四' }] },
      {
        type: 'figure',
        content: [
          { type: 'image', attrs: { src: 'assets/a.png' } },
          { type: 'figure_caption', content: [{ type: 'text', text: '图注' }] }
        ]
      }
    ]
  }
  assert.equal(wordCount(doc), 2 + 4 + 2)
  assert.equal(wordCount(null), 0)
  assert.equal(wordCount(emptyDocument().doc), 0)
})

test('列表排序：最后修改的在最前，同一时刻按文件夹名稳定排序', () => {
  const rows = [row('乙', 'p1', 10), row('甲', 'p2', 30), row('丙', 'p1', 20), row('丁', 'p3', 20)]
  assert.deepEqual(sortManuscripts(rows).map((item) => item.folder), ['甲', '丁', '丙', '乙'])
  // The input is not mutated: the list re-sorts on every render.
  assert.deepEqual(rows.map((item) => item.folder), ['乙', '甲', '丙', '丁'])
})

test('项目筛选：全部、一个项目；一个项目里按最后修改排序', () => {
  const rows = [row('a', 'p1', 1), row('b', 'p2', 5), row('c', 'p1', 3)]
  assert.deepEqual(filterManuscripts(rows, ALL_MANUSCRIPTS).map((r) => r.folder), ['b', 'c', 'a'])
  assert.deepEqual(
    filterManuscripts(rows, { kind: 'project', projectId: 'p1' }).map((r) => r.folder),
    ['c', 'a']
  )
  assert.deepEqual(filterManuscripts(rows, { kind: 'project', projectId: 'gone' }), [])
})

test('筛选指向已移除的项目：退回全部，不显示一张看不见的筛选', () => {
  assert.deepEqual(resolveManuscriptFilter(ALL_MANUSCRIPTS, ['p1']), ALL_MANUSCRIPTS)
  const own = { kind: 'project', projectId: 'p1' }
  assert.equal(resolveManuscriptFilter(own, ['p1', 'p2']), own)
  assert.deepEqual(resolveManuscriptFilter({ kind: 'project', projectId: 'p9' }, ['p1']), ALL_MANUSCRIPTS)
})

test('计数的单位是篇，和论文库的篇一致', () => {
  assert.equal(manuscriptCountText(0), '0 篇')
  assert.equal(manuscriptCountText(12), '12 篇')
})

test('文稿文件夹的名字是固定的一个，新建时的空文档能通过自己的校验', () => {
  assert.equal(MANUSCRIPTS_DIR, '文稿')
  const file = emptyDocument()
  assert.equal(file.schemaVersion, 1)
  // A new manuscript opens on its title line, with one empty paragraph under
  // it to be written into.
  assert.deepEqual(file.doc.content, [{ type: 'title' }, { type: 'paragraph' }])
})


test('改名写的是 title 节点：列表和纸上标题读的同一处', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'title', attrs: { align: 'center' }, content: [{ type: 'text', text: '旧名字' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '正文' }] }
    ]
  }
  const next = withManuscriptTitle(doc, '  新的  名字 ')
  assert.equal(titleOf(next, 'x'), '新的 名字')
  // The title keeps its attributes; the body is untouched.
  assert.deepEqual(next.content[0].attrs, { align: 'center' })
  assert.equal(next.content[1].content[0].text, '正文')
  // The input document is not mutated: a failed save must leave the old one.
  assert.equal(titleOf(doc, 'x'), '旧名字')
  // A document without a title gets one first.
  const plain = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '正文' }] }] }
  assert.equal(titleOf(withManuscriptTitle(plain, '开题'), 'x'), '开题')
})

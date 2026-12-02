import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ALL_PAPERS,
  applyPaperEvent,
  byline,
  countText,
  filterLabel,
  filterPapers,
  inProgress,
  paperCount,
  paperTitle,
  projectNames,
  projectText,
  resolveFilter,
  sortPapers,
  stageLabel,
  statusText,
  yearOf
} from '../src/renderer/src/papersList.ts'

/** One row with every field a list row can carry; the overrides name the case. */
function paper(overrides = {}) {
  return {
    id: '0123456789abcdef',
    title: 'A Paper',
    authors: ['Ada Lovelace'],
    year: 1998,
    status: 'ready',
    projectIds: [],
    addedAt: 1000,
    ...overrides
  }
}

const projects = [
  { id: 'p1', name: 'NOBLE', root: '/n', createdAt: 0 },
  { id: 'p2', name: 'HSISR', root: '/h', createdAt: 0 }
]

test('sortPapers：最新导入在前，同一时刻按 id 定序', () => {
  const a = paper({ id: 'aaaaaaaaaaaaaaaa', addedAt: 1000 })
  const b = paper({ id: 'bbbbbbbbbbbbbbbb', addedAt: 3000 })
  const c = paper({ id: 'cccccccccccccccc', addedAt: 2000 })
  assert.deepEqual(
    sortPapers([a, b, c]).map((row) => row.id),
    [b.id, c.id, a.id]
  )
  const first = paper({ id: 'aaaaaaaaaaaaaaaa', addedAt: 5000 })
  const second = paper({ id: 'bbbbbbbbbbbbbbbb', addedAt: 5000 })
  assert.deepEqual(
    sortPapers([second, first]).map((row) => row.id),
    [first.id, second.id]
  )
  // The input is not reordered: the caller keeps whatever order it had.
  const rows = [a, b]
  sortPapers(rows)
  assert.deepEqual(
    rows.map((row) => row.id),
    [a.id, b.id]
  )
})

test('filterPapers：全部、按项目、不在任何项目', () => {
  const plain = paper({ id: '1111111111111111', addedAt: 1000, projectIds: [] })
  const noble = paper({ id: '2222222222222222', addedAt: 2000, projectIds: ['p1'] })
  const both = paper({ id: '3333333333333333', addedAt: 3000, projectIds: ['p1', 'p2'] })
  const all = [plain, noble, both]

  assert.equal(filterPapers(all, ALL_PAPERS).length, 3)
  assert.deepEqual(
    filterPapers(all, { kind: 'project', projectId: 'p1' }).map((row) => row.id),
    [both.id, noble.id],
    '一篇论文属于两个项目时，两边都出现；新导入的在前'
  )
  assert.deepEqual(
    filterPapers(all, { kind: 'project', projectId: 'p2' }).map((row) => row.id),
    [both.id]
  )
  assert.deepEqual(
    filterPapers(all, { kind: 'project', projectId: 'gone' }),
    [],
    '不存在的项目没有论文'
  )
})

test('filterLabel / resolveFilter：项目被移除后回到全部', () => {
  assert.equal(filterLabel(ALL_PAPERS, projects), '全部')
  assert.equal(filterLabel({ kind: 'project', projectId: 'p1' }, projects), 'NOBLE')
  assert.equal(filterLabel({ kind: 'project', projectId: 'gone' }, projects), '全部')

  assert.deepEqual(resolveFilter({ kind: 'project', projectId: 'p2' }, projects), {
    kind: 'project',
    projectId: 'p2'
  })
  assert.equal(resolveFilter({ kind: 'project', projectId: 'gone' }, projects), ALL_PAPERS)
  assert.equal(resolveFilter(ALL_PAPERS, []), ALL_PAPERS)
})

test('statusText：进行中带进度，就绪沉默，失败给原因', () => {
  assert.equal(stageLabel(undefined), '')
  assert.equal(stageLabel({ stage: 'upload', done: 0 }), '上传中')
  assert.equal(stageLabel({ stage: 'parse', done: 3, total: 10 }), '解析中')
  assert.equal(stageLabel({ stage: 'structure', done: 0 }), '整理中')
  assert.equal(stageLabel({ stage: 'translate', done: 2, total: 9 }), '翻译中')

  // A step with a count says how far it has got; one without only names itself.
  assert.equal(
    statusText(paper({ status: 'parsing', progress: { stage: 'parse', done: 3, total: 10 } })),
    '解析中 3 / 10'
  )
  assert.equal(
    statusText(paper({ status: 'parsing', progress: { stage: 'upload', done: 0 } })),
    '上传中'
  )
  assert.equal(
    statusText(paper({ status: 'translating', progress: { stage: 'translate', done: 4, total: 9 } })),
    '翻译中 4 / 9'
  )

  // A ready paper has nothing to report; unit debt is the one exception.
  assert.equal(statusText(paper()), '')
  assert.equal(statusText(paper({ failedUnits: 2 })), '2 段未译')
  assert.equal(statusText(paper({ pendingUnits: 3 })), '3 段待译')
  assert.equal(statusText(paper({ failedUnits: 1, pendingUnits: 2 })), '1 段未译 · 2 段待译')

  // A failure's reason is the line; without one the state word stands alone.
  assert.equal(statusText(paper({ status: 'failed', error: '没有 MinerU key' })), '没有 MinerU key')
  assert.equal(statusText(paper({ status: 'failed', error: '  ' })), '失败')
})

test('byline / yearOf / projectText：作者、年份和项目是数据', () => {
  assert.equal(yearOf(paper()), '1998')
  assert.equal(yearOf(paper({ year: null })), '')
  assert.equal(yearOf(paper({ year: 0 })), '')
  assert.equal(byline(paper()), 'Ada Lovelace · 1998')
  assert.equal(byline(paper({ authors: ['A', 'B'] })), 'A, B · 1998')
  assert.equal(byline(paper({ authors: [], year: null })), '')
  assert.equal(byline(paper({ authors: ['  '] })), '1998')

  // The stored line is what MinerU extracted, affiliation superscripts and all;
  // the row prints names, never markup. Nothing is rewritten on disk.
  const marked = paper({
    authors: [
      'Yunliang Qi<sup>a,1</sup>, Meng Lou<sup>b,1</sup>, Yimin Liu<sup>a,∗</sup>, Zhen Yang<sup>a</sup>'
    ],
    year: 2024
  })
  assert.equal(byline(marked), 'Yunliang Qi, Meng Lou, Yimin Liu, Zhen Yang · 2024')
  assert.match(marked.authors[0], /<sup>/, '原样存着的作者不被改写')
  // A line that was only a footnote mark leaves the year alone.
  assert.equal(byline(paper({ authors: ['<sup>a,1</sup>'] })), '1998')

  const filed = paper({ projectIds: ['p1', 'p2', 'gone'] })
  assert.deepEqual(projectNames(filed, projects), ['NOBLE', 'HSISR'])
  assert.equal(projectText(filed, projects), 'NOBLE、HSISR')
  assert.equal(projectText(paper(), projects), '')
})

test('paperTitle：解析出来的标题优先，其次导入时的文件名，最后才是 id', () => {
  assert.equal(paperTitle(paper({ title: '$E = mc^2$' })), '$E = mc^2$')
  // Parsing is the slow part: until MinerU answers, the row shows the file the
  // reader imported, not the content hash.
  assert.equal(
    paperTitle(paper({ title: '', status: 'parsing', fileName: '开题报告.pdf' })),
    '开题报告.pdf'
  )
  assert.equal(
    paperTitle(paper({ title: '   ', status: 'parsing', fileName: 'paper.pdf' })),
    'paper.pdf'
  )
  // A row from an older version, or a blank file name, still gets the id
  // rather than an empty line.
  assert.equal(paperTitle(paper({ title: '  ' })), '0123456789abcdef')
  assert.equal(paperTitle(paper({ title: '', fileName: '   ' })), '0123456789abcdef')
  // A parsed title wins over the file name even when the two disagree.
  assert.equal(
    paperTitle(paper({ title: 'Blind Super-Resolution', fileName: 'paper.pdf' })),
    'Blind Super-Resolution'
  )
})

test('countText：计数带单位', () => {
  assert.equal(countText(0), '0 篇')
  assert.equal(countText(3), '3 篇')
  assert.equal(paperCount([paper(), paper()]), 2)
})

test('inProgress：只有解析和翻译算在跑', () => {
  assert.equal(inProgress(paper({ status: 'parsing' })), true)
  assert.equal(inProgress(paper({ status: 'translating' })), true)
  assert.equal(inProgress(paper({ status: 'ready' })), false)
  assert.equal(inProgress(paper({ status: 'failed' })), false)
})

test('applyPaperEvent：替换、补齐与移除，译文事件不动列表', () => {
  const first = paper({ id: '1111111111111111', addedAt: 1000, status: 'parsing' })
  const second = paper({ id: '2222222222222222', addedAt: 2000 })
  const list = [second, first]

  const changed = paper({ id: first.id, addedAt: 1000, status: 'ready' })
  const replaced = applyPaperEvent(list, { type: 'meta', paperId: first.id, meta: changed })
  assert.equal(replaced[1].status, 'ready')
  assert.equal(replaced[0], second, '别的行还是同一个对象')

  // A row the list has not seen yet is added, not dropped: the first import's
  // event can arrive before the list is re-read.
  const third = paper({ id: '3333333333333333', addedAt: 3000 })
  const added = applyPaperEvent(list, { type: 'meta', paperId: third.id, meta: third })
  assert.equal(added.length, 3)
  assert.equal(added[0].id, third.id, '新行按导入时间落到最上面')

  const removed = applyPaperEvent(list, { type: 'removed', paperId: first.id })
  assert.deepEqual(
    removed.map((row) => row.id),
    [second.id]
  )

  const untouched = applyPaperEvent(list, {
    type: 'translation',
    paperId: first.id,
    entries: {}
  })
  assert.equal(untouched, list, '译文事件返回同一个数组，列表不重建')
})

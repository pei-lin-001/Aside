import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MAX_RESULTS,
  RECENT_LIMIT,
  SNIPPET_SIDE,
  collapseSpace,
  firstHit,
  matchesAll,
  rankSources,
  searchTerms,
  snippetAt
} from '../src/shared/conversationSearch.ts'

/** One conversation, with messages in reading order. */
const source = ({ id, title, updatedAt = 1, projectName, messages = [] }) => ({
  id,
  title,
  updatedAt,
  ...(projectName ? { projectName } : {}),
  messages: messages.map((text, index) => ({
    nodeId: `${id}-n${index + 1}`,
    text,
    at: updatedAt + index
  }))
})

test('查询切成小写词，空白忽略，中文整段是一个词', () => {
  assert.deepEqual(searchTerms('  MinerU   队列 '), ['mineru', '队列'])
  assert.deepEqual(searchTerms('   '), [])
  assert.deepEqual(searchTerms('重试逻辑'), ['重试逻辑'])
})

test('多个词必须全部出现，顺序任意，大小写无关', () => {
  const text = 'The MinerU queue retries twice before it gives up.'
  assert.equal(matchesAll(text, searchTerms('mineru retries')), true)
  assert.equal(matchesAll(text, searchTerms('retries mineru')), true)
  assert.equal(matchesAll(text, searchTerms('mineru missing')), false)
  assert.equal(matchesAll(text, []), false, '一个词都没有不算命中')
})

test('中文没有词边界：子串即命中，跨换行折叠后也能命中', () => {
  const text = '队列的重试逻辑：\n失败三次后放弃。'
  assert.equal(matchesAll(text, searchTerms('重试逻辑')), true)
  assert.equal(matchesAll(collapseSpace(text), searchTerms('逻辑 失败')), true)
  assert.equal(matchesAll(text, searchTerms('重试 超时')), false)
})

test('第一个命中取所有词里最靠前的那个，保留原文大小写', () => {
  const text = '先说 MinerU，再说 queue。'
  const hit = firstHit(text, searchTerms('queue mineru'))
  assert.ok(hit)
  assert.equal(hit.index, 3)
  assert.equal(text.slice(hit.index, hit.index + hit.length), 'MinerU')
  assert.equal(firstHit(text, searchTerms('absent')), undefined)
})

test('摘要两侧各留约 40 字，剪掉的地方用省略号', () => {
  const body = '甲'.repeat(60)
  const text = `${body}命中${body}`
  const hit = firstHit(text, searchTerms('命中'))
  const snippet = snippetAt(text, hit)
  assert.equal(snippet.hit, '命中')
  assert.equal(snippet.before, `…${'甲'.repeat(SNIPPET_SIDE)}`)
  assert.equal(snippet.after, `${'甲'.repeat(SNIPPET_SIDE)}…`)
  assert.equal([...snippet.before].length, SNIPPET_SIDE + 1)
  assert.equal([...snippet.after].length, SNIPPET_SIDE + 1)

  // A short text is not trimmed and gets no ellipsis at all.
  const short = snippetAt('前命中后', firstHit('前命中后', ['命中']))
  assert.deepEqual(short, { before: '前', hit: '命中', after: '后' })
})

test('标题命中排在内容命中之前，各自按时间新到旧', () => {
  const rows = rankSources('queue', [
    source({ id: 'old-body', title: '旧的内容', updatedAt: 10, messages: ['the queue again'] }),
    source({ id: 'new-body', title: '新的内容', updatedAt: 30, messages: ['queue'] }),
    source({ id: 'title-old', title: 'Queue 的旧对话', updatedAt: 20, messages: ['无关'] }),
    source({ id: 'title-new', title: 'Queue 的新对话', updatedAt: 40, messages: [] })
  ])
  assert.deepEqual(
    rows.map((row) => row.id),
    ['title-new', 'title-old', 'new-body', 'old-body']
  )
  assert.equal(rows[0].snippet, undefined, '标题命中不带摘要')
  assert.equal(rows[0].nodeId, undefined)
  assert.equal(rows[2].nodeId, 'new-body-n1', '内容命中指明命中的消息')
})

test('一个对话只出一行：标题命中赢过它自己的内容命中，内容命中取第一条命中的消息', () => {
  const rows = rankSources('队列', [
    source({
      id: 'both',
      title: '队列的讨论',
      updatedAt: 5,
      messages: ['队列在第二条消息里', '队列又在第三条']
    }),
    source({
      id: 'content',
      title: '别的名字',
      updatedAt: 6,
      messages: ['开头无关', '第二句提到队列', '第三句也提到队列']
    })
  ])
  assert.equal(rows.length, 2)
  assert.equal(rows[0].id, 'both')
  assert.equal(rows[0].snippet, undefined)
  assert.equal(rows[1].id, 'content')
  assert.equal(rows[1].nodeId, 'content-n2')
  assert.equal(rows[1].snippet.hit, '队列')
})

test('内容命中带项目名，标题命中同样带', () => {
  const rows = rankSources(
    'trace',
    [source({ id: 'a', title: 'Trace', projectName: '论文' }), source({ id: 'b', title: 'b', projectName: '课程', messages: ['trace'] })]
  )
  assert.deepEqual(
    rows.map((row) => row.projectName),
    ['论文', '课程']
  )
})

test('空查询给最近 12 个，不带摘要', () => {
  const many = Array.from({ length: 20 }, (_, index) =>
    source({ id: `s${index}`, title: `对话 ${index}`, updatedAt: 100 - index })
  )
  const rows = rankSources('', many)
  assert.equal(rows.length, RECENT_LIMIT)
  assert.deepEqual(
    rows.map((row) => row.id),
    many.slice(0, RECENT_LIMIT).map((item) => item.id),
    '顺序是调用方给的最近顺序，不再排序'
  )
  assert.equal(rows[0].snippet, undefined)
})

test('最多 50 行，超出的裁掉', () => {
  const many = Array.from({ length: 80 }, (_, index) =>
    source({ id: `s${index}`, title: `Queue ${index}`, updatedAt: index })
  )
  assert.equal(rankSources('queue', many).length, MAX_RESULTS)
})

test('没有命中就是空数组，标题里的空白不挡住多词', () => {
  assert.deepEqual(rankSources('没有这个词', [source({ id: 'a', title: '对话' })]), [])
  const rows = rankSources('retry queue', [source({ id: 'a', title: 'Retry   the  Queue' })])
  assert.equal(rows.length, 1)
})

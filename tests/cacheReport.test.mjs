import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  answerRows,
  group,
  loadSessions,
  renderReport,
  reportFor,
  suspicious,
  withGaps
} from '../scripts/cacheReport.mjs'

/**
 * The report is read-only and prints no message text, so the test builds its
 * own folder of session files and checks both the numbers and the absence of
 * prose: the reader runs it against a real data folder, and a leak there would
 * be the reader's own words in a terminal.
 */

const node = (id, role, content, createdAt, extra = {}) => ({
  id,
  role,
  content,
  createdAt,
  ...extra
})

function session({
  id = 's1',
  nodes,
  threads,
  mainThreadId = 't-main'
} = {}) {
  return { id, title: '一个标题', createdAt: 0, updatedAt: 0, nodes, threads, mainThreadId }
}

/** A conversation: two turns, the second one carrying an image. */
function shaped() {
  const nodes = {
    u1: node('u1', 'user', '这是读者打的一句非常独特的问题文本', 1),
    a1: node('a1', 'assistant', '回答一', 2, {
      usage: { input: 10_000, cached: 9000, output: 200 },
      model: 'm',
      providerId: 'p'
    }),
    u2: node('u2', 'user', '第二问', 10, {
      attachments: [{ id: 'x', kind: 'image', name: '图.png', mime: 'image/png', size: 10 }]
    }),
    a2: node('a2', 'assistant', '回答二', 11, {
      usage: { input: 12_000, cached: 0, output: 300 },
      model: 'm',
      providerId: 'p'
    }),
    u3: node('u3', 'user', '第三问', 12),
    a3: node('a3', 'assistant', '回答三', 13, {
      usage: { input: 14_000, cached: 7000 },
      model: 'm',
      providerId: 'p'
    })
  }
  const threads = {
    't-main': {
      id: 't-main',
      parentThreadId: null,
      nodeIds: ['u1', 'a1', 'u2', 'a2', 'u3', 'a3'],
      createdAt: 0
    },
    't-branch': {
      id: 't-branch',
      parentThreadId: 't-main',
      anchor: { kind: 'node', nodeId: 'a1' },
      nodeIds: [],
      createdAt: 3
    }
  }
  return session({ nodes, threads })
}

test('每条报过用量的回答一行，分支与首条标记正确', () => {
  const rows = answerRows(shaped())
  assert.equal(rows.length, 3)
  assert.deepEqual(
    rows.map((row) => row.nodeId),
    ['a1', 'a2', 'a3']
  )
  assert.equal(rows[0].firstOfTurn, true)
  assert.equal(rows[0].branch, false)
  // The image was in the question this answer replies to, and it stays "yes"
  // for every later turn: the conversation's history carries it.
  assert.equal(rows[1].attached, true)
  assert.equal(rows[2].attached, true)
})

test('间隔按会话算，第一条没有间隔', () => {
  const rows = withGaps(answerRows(shaped()))
  assert.equal(rows[0].gapMs, undefined)
  // Answers at t=2, t=11 and t=13: the gap is from the previous answer.
  assert.equal(rows[1].gapMs, 9)
  assert.equal(rows[2].gapMs, 2)
})

test('命中率是 cached / input，分组按总量而不是平均比率', () => {
  const rows = answerRows(shaped())
  const groups = group(rows, (row) => row.attached, String)
  const attached = groups.find((item) => item.label === 'true')
  const plain = groups.find((item) => item.label === 'false')
  assert.equal(plain.input, 10_000)
  assert.equal(plain.rate, 0.9)
  assert.equal(attached.input, 26_000)
  assert.equal(attached.cached, 7000)
  assert.ok(Math.abs(attached.rate - 7000 / 26_000) < 1e-9)
})

test('异常低的回答：低于 20% 且输入超过 4k', () => {
  const rows = answerRows(shaped())
  const low = suspicious(rows)
  assert.deepEqual(
    low.map((row) => row.nodeId),
    ['a2']
  )
})

test('报告不含任何消息文本，只有会话 id、节点 id、时间、模型和数字', () => {
  const rows = withGaps(answerRows(shaped()))
  const text = renderReport(rows)
  assert.doesNotMatch(text, /这是读者打的一句非常独特的问题文本|回答一|回答二|一个标题/)
  assert.match(text, /s1 · a2 ·/)
  assert.match(text, /缓存率异常低的回答/)
  // Every group the reader asked for is present.
  for (const label of ['按是否带附件', '按主对话 / 分支', '5 分钟', '按供应商', '本轮第一条'])
    assert.match(text, new RegExp(label))
})

test('没有异常时明说没有，而不是留一段空白', () => {
  const rows = answerRows(
    session({
      nodes: {
        u1: node('u1', 'user', '问', 1),
        a1: node('a1', 'assistant', '答', 2, { usage: { input: 9000, cached: 8000 } })
      },
      threads: { 't-main': { id: 't-main', parentThreadId: null, nodeIds: ['u1', 'a1'], createdAt: 0 } }
    })
  )
  assert.match(renderReport(rows), /没有（阈值/)
})

test('读目录：只读会话 JSON，坏文件和索引跳过，目录只读不写', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cache-report-'))
  t.after(() => import('node:fs/promises').then((fs) => fs.rm(dir, { recursive: true, force: true })))
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 's1.json'), JSON.stringify(shaped()))
  await writeFile(join(dir, 'index.json'), JSON.stringify({ version: 2, sessions: {} }))
  await writeFile(join(dir, 'broken.json'), '{not json')
  await writeFile(join(dir, 'notes.txt'), 'ignored')

  const sessions = await loadSessions(dir)
  assert.equal(sessions.length, 1)
  assert.equal(sessions[0].id, 's1')

  const before = await readFile(join(dir, 's1.json'), 'utf8')
  const report = await reportFor(dir)
  assert.match(report, /回答 3 条/)
  assert.equal(await readFile(join(dir, 's1.json'), 'utf8'), before, '脚本只读')
})

test('空的或不存在的数据目录给出一份空报告而不是崩溃', async () => {
  const report = await reportFor('/nonexistent/aside-cache-report')
  assert.match(report, /回答 0 条/)
})

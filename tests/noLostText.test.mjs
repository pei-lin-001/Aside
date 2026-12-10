import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clearDraft,
  clearQuotes,
  loadDrafts,
  readDraft,
  readQuotes,
  snapshotDrafts,
  writeDraft
} from '../src/renderer/src/composerDraft.ts'
import { createPartialSaves } from '../src/renderer/src/partialSave.ts'
import { settleInterrupted } from '../src/renderer/src/streamRuns.ts'
import { draftsFile, parseDraftsFile, pruneDrafts } from '../src/shared/draftFile.ts'

const flush = () => new Promise((resolve) => setImmediate(resolve))

/** The clock and the timers, advanced by hand: a 2 s window costs no time here. */
function fakeClock() {
  let time = 0
  let seq = 0
  const timers = new Map()
  return {
    now: () => time,
    timers: {
      set(callback, ms) {
        seq += 1
        timers.set(seq, { at: time + ms, callback })
        return seq
      },
      clear(handle) {
        timers.delete(handle)
      }
    },
    advance(ms) {
      const target = time + ms
      for (;;) {
        let soonest
        for (const [handle, timer] of timers)
          if (timer.at <= target && (!soonest || timer.at < soonest[1].at))
            soonest = [handle, timer]
        if (!soonest) break
        timers.delete(soonest[0])
        time = soonest[1].at
        soonest[1].callback()
      }
      time = target
    }
  }
}

test('部分保存：每个窗口最多写一次，窗口之间不重叠', async () => {
  const clock = fakeClock()
  const starts = []
  const saves = createPartialSaves({
    windowMs: 2000,
    now: clock.now,
    timers: clock.timers,
    write: (value) => {
      starts.push([clock.now(), value])
      return Promise.resolve()
    }
  })
  saves.request('s1', 'a')
  await flush()
  assert.deepEqual(starts, [[0, 'a']], '第一次请求立刻写')

  saves.request('s1', 'b')
  clock.advance(300)
  saves.request('s1', 'c')
  await flush()
  assert.equal(starts.length, 1, '窗口内的请求只排队，不再写')

  clock.advance(1700)
  await flush()
  assert.deepEqual(
    starts.map(([at, value]) => [at, value]),
    [
      [0, 'a'],
      [2000, 'c']
    ],
    '窗口到了写最新一份，中间那份被替换'
  )
  assert.equal(starts[1][0] - starts[0][0], 2000, '两次写至少隔一个窗口')

  saves.request('s1', 'd')
  clock.advance(2000)
  await saves.settle()
  assert.equal(saves.idle(), true, 'settle 之后没有遗留的计时器')
})

test('部分保存：上一次还没写完，绝不开下一次', async () => {
  const clock = fakeClock()
  const starts = []
  const releases = []
  const saves = createPartialSaves({
    windowMs: 1000,
    now: clock.now,
    timers: clock.timers,
    write: (value) => {
      starts.push([clock.now(), value])
      return new Promise((resolve) => releases.push(resolve))
    }
  })
  saves.request('s1', 'a')
  await flush()
  assert.deepEqual(starts, [[0, 'a']])
  // Plenty of time passes, and more text arrives; the first write is still open.
  clock.advance(5000)
  saves.request('s1', 'b')
  await flush()
  assert.equal(starts.length, 1, '在飞的写没有结束，第二次不开始')

  releases[0]()
  await flush()
  await flush()
  assert.equal(starts.length, 2, '第一次落地后才开始第二次')
  assert.deepEqual(starts[1], [5000, 'b'])
  releases[1]()
  await saves.settle()
  assert.equal(saves.idle(), true)
})

test('部分保存：cancel 丢掉还没写的快照', async () => {
  const clock = fakeClock()
  const starts = []
  const saves = createPartialSaves({
    windowMs: 2000,
    now: clock.now,
    timers: clock.timers,
    write: (value) => {
      starts.push(value)
      return Promise.resolve()
    }
  })
  saves.request('s1', 'a')
  await flush()
  saves.request('s1', 'b')
  saves.cancel('s1')
  clock.advance(5000)
  await flush()
  assert.deepEqual(starts, ['a'], '停止后的最终保存不会被旧快照盖回去')
  assert.equal(saves.idle(), true)
})

/** A thread with one answer, in the smallest shape the tree helpers read. */
function interruptedSession() {
  const now = Date.now()
  return {
    id: 's1',
    schema: 4,
    title: '',
    createdAt: now - 10_000,
    updatedAt: now - 10_000,
    mainThreadId: 't1',
    nodes: {
      q1: { id: 'q1', role: 'user', content: '问题', createdAt: now - 9000 },
      a1: {
        id: 'a1',
        role: 'assistant',
        content: '已经写下的半段',
        reasoning: '',
        parts: [
          { kind: 'text', text: '已经写下的半段' },
          {
            kind: 'tool',
            call: { id: 'c1', name: 'read', args: '{}', status: 'running' }
          }
        ],
        streaming: true,
        createdAt: now - 8000
      },
      a2: { id: 'a2', role: 'assistant', content: '完整的回答', createdAt: now - 7000 }
    },
    threads: {
      t1: { id: 't1', nodeIds: ['q1', 'a1', 'a2'] }
    }
  }
}

test('加载时，还在流式写入的回答变成已停止的回答', () => {
  const session = interruptedSession()
  const settled = settleInterrupted(session)

  const answer = settled.nodes.a1
  assert.equal(answer.streaming, undefined, '不再标记为还在写')
  assert.equal(answer.stopped, true, '带上了停止标记')
  assert.equal(answer.content, '已经写下的半段', '已经写下的文字一字不少')
  assert.equal(answer.parts[1].call.status, 'error', '在飞的工具调用结束了，不是还在运行')
  assert.equal(answer.parts[1].call.output, '已停止，结果没有返回')

  const finished = settled.nodes.a2
  assert.equal(finished.stopped, undefined, '已经完成的回答不受影响')
  assert.equal(finished.streaming, undefined)

  // The answer that never got a word explains itself the way a stop does.
  const empty = settleInterrupted({
    ...session,
    nodes: {
      ...session.nodes,
      a1: { ...session.nodes.a1, content: '', parts: [], error: undefined }
    }
  })
  assert.equal(empty.nodes.a1.error, '已停止生成')
  assert.equal(empty.nodes.a1.stopped, true)
})

test('草稿文件：读得回、删对话时剪掉、发送后清空', () => {
  const quote = {
    id: 'q1',
    doc: { kind: 'file', projectId: 'p1', path: 'notes.md' },
    locator: { kind: 'whole' },
    text: '引文'
  }
  const stored = {
    version: 1,
    drafts: {
      's1:t1': { text: '第一行\n第二行', quotes: [quote] },
      's1:t2': { text: '' },
      'gone:t1': { text: '要被剪掉的' },
      ':t1': { text: '没有对话的' }
    }
  }
  const parsed = parseDraftsFile(JSON.parse(JSON.stringify(stored)))
  assert.equal(parsed['s1:t1'].text, '第一行\n第二行')
  assert.deepEqual(parsed['s1:t1'].quotes, [quote])
  assert.equal(parsed['s1:t2'], undefined, '空草稿不占一行')

  const pruned = pruneDrafts(parsed, ['s1'])
  assert.deepEqual(Object.keys(pruned), ['s1:t1'], '删掉的对话和空会话号的草稿都不留')

  // A file the app itself writes carries its own version.
  assert.equal(draftsFile(pruned).version, 1)

  // What the app writes is what it can read back.
  const round = parseDraftsFile(JSON.parse(JSON.stringify(draftsFile(pruned))))
  assert.deepEqual(round, pruned)

  // Junk costs only the damaged entry.
  const messy = parseDraftsFile({
    drafts: { 's1:t1': 'not a draft', 's1:t2': { text: '留着我', quotes: [{}] } }
  })
  assert.deepEqual(Object.keys(messy), ['s1:t2'])
  assert.equal(messy['s1:t2'].text, '留着我')

  // In memory: loading what was on disk, then sending clears that composer.
  loadDrafts(round)
  assert.equal(readDraft('s1:t1'), '第一行\n第二行')
  assert.equal(readQuotes('s1:t1').length, 1)
  // Sending clears the words and the passages with them.
  clearDraft('s1:t1')
  clearQuotes('s1:t1')
  assert.equal(readDraft('s1:t1'), '', '发送后这个 composer 是空的')
  assert.equal(snapshotDrafts()['s1:t1'], undefined, '快照里也没有了')
  writeDraft('s1:t3', '还在写')
  assert.equal(snapshotDrafts()['s1:t3'].text, '还在写')
})

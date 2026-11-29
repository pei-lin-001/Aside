import assert from 'node:assert/strict'
import test from 'node:test'

import * as tree from '../src/renderer/src/session.ts'
import {
  activeRunForThread,
  addRun,
  adoptSession,
  applyDelta,
  applyToolCall,
  finishSession,
  forgetSession,
  generatingSessionIds,
  hasRuns,
  isGenerating,
  liveNodeForSession,
  parkSession,
  removeRun,
  runsOfSession,
  runSession,
  settleStoppedNode,
  stopRun,
  writeRunSession
} from '../src/renderer/src/streamRuns.ts'

/** A conversation with one empty answer waiting for its stream. */
function answering(session = tree.createSession()) {
  const threadId = session.mainThreadId
  const nodeId = `a${Object.keys(session.nodes).length + 1}`
  return {
    session: tree.appendNode(session, threadId, {
      id: nodeId,
      role: 'assistant',
      content: '',
      reasoning: '',
      createdAt: 1
    }),
    threadId,
    nodeId
  }
}

function withRun(state, sessionId, threadId, nodeId, requestId) {
  const run = { requestId, sessionId, threadId, nodeId }
  return { run, state: { ...state, ...addRun(state, run) } }
}

test('切到 B 之后，A 的增量仍然写进 A，B 不动', () => {
  const a = answering()
  const b = tree.createSession()
  let started = withRun({ session: a.session, liveSessions: {}, runs: {} }, a.session.id, a.threadId, a.nodeId, 'r-a')
  const runA = started.run
  let state = started.state

  // The reader opens B. A is still running, so its copy is parked.
  state = { ...state, session: b, ...parkSession(state) }
  assert.equal(state.session.id, b.id)
  assert.equal(runSession(state, runA).id, a.session.id)

  const applied = applyDelta(runSession(state, runA), runA, {
    answer: '还在 A 里',
    thinking: ''
  })
  state = { ...state, ...writeRunSession(state, applied.session) }

  assert.equal(state.session.id, b.id)
  assert.equal(state.session.nodes[a.nodeId], undefined)
  assert.equal(state.liveSessions[a.session.id].nodes[a.nodeId].content, '还在 A 里')
})

test('切回 A 时采用内存里的副本，不读回落后一拍的文件', () => {
  const a = answering()
  const b = tree.createSession()
  const started = withRun({ session: a.session, liveSessions: {}, runs: {} }, a.session.id, a.threadId, a.nodeId, 'r-a')
  const runA = started.run
  let state = { ...started.state, session: b, ...parkSession(started.state) }
  const applied = applyDelta(runSession(state, runA), runA, { answer: '最后一段', thinking: '' })
  state = { ...state, ...writeRunSession(state, applied.session) }

  state = { ...state, ...adoptSession(state, a.session.id) }
  assert.equal(state.session.id, a.session.id)
  assert.equal(state.session.nodes[a.nodeId].content, '最后一段')
  assert.equal(state.liveSessions[a.session.id], undefined)
  // The run is still A's, and now writes into the open slot again.
  assert.equal(runSession(state, runA), state.session)
})

test('A 和 B 可以同时各跑各的', () => {
  const a = answering()
  const b = answering()
  let state = { session: a.session, liveSessions: {}, runs: {} }
  const first = withRun(state, a.session.id, a.threadId, a.nodeId, 'r-a')
  state = first.state
  state = { ...state, session: b, ...parkSession(state) }
  const second = withRun(state, b.session.id, b.threadId, b.nodeId, 'r-b')
  state = second.state

  assert.deepEqual(
    runsOfSession(state.runs, a.session.id).map((run) => run.requestId),
    ['r-a']
  )
  assert.deepEqual(
    runsOfSession(state.runs, b.session.id).map((run) => run.requestId),
    ['r-b']
  )
  assert.equal(activeRunForThread(state.runs, a.session.id, a.threadId).requestId, 'r-a')
  assert.equal(activeRunForThread(state.runs, b.session.id, b.threadId).requestId, 'r-b')
  assert.deepEqual([...generatingSessionIds(state.runs)].sort(), [a.session.id, b.session.id].sort())
  assert.equal(liveNodeForSession(state.runs, a.session.id), a.nodeId)
  assert.notEqual(runSession(state, first.run), runSession(state, second.run))
})

test('停掉 A 不影响 B，也不影响 A 的旁问', () => {
  const a = answering()
  const b = answering()
  let state = { session: a.session, liveSessions: {}, runs: {} }
  state = withRun(state, a.session.id, a.threadId, a.nodeId, 'r-a').state
  state = withRun(state, b.session.id, b.threadId, b.nodeId, 'r-b').state

  state = { ...state, ...stopRun(state, 'r-a') }

  assert.equal(state.runs['r-a'].stopped, true)
  assert.equal(isGenerating(state.runs, a.session.id), false)
  assert.equal(isGenerating(state.runs, b.session.id), true)
  assert.equal(activeRunForThread(state.runs, a.session.id, a.threadId), undefined)
  assert.equal(activeRunForThread(state.runs, b.session.id, b.threadId).requestId, 'r-b')
  // A stopped run stays addressable until its tail has landed.
  assert.equal(runSession(state, state.runs['r-a']).id, a.session.id)
})

test('删掉 A 只终止 A 的请求和背景副本', () => {
  const a = answering()
  const b = answering()
  let state = { session: b.session, liveSessions: {}, runs: {} }
  const parkedA = { ...state, session: a.session }
  state = withRun(parkedA, a.session.id, a.threadId, a.nodeId, 'r-a').state
  state = { ...state, session: b.session, ...parkSession(state) }
  state = withRun(state, b.session.id, b.threadId, b.nodeId, 'r-b').state

  const next = { ...state, ...forgetSession(state, a.session.id) }

  assert.equal(hasRuns(next.runs, a.session.id), false)
  assert.equal(hasRuns(next.runs, b.session.id), true)
  assert.equal(next.liveSessions[a.session.id], undefined)
  assert.equal(runsOfSession(next.runs, a.session.id).length, 0)
  assert.equal(next.runs['r-b'].sessionId, b.session.id)
  assert.equal(next.session.id, b.session.id)
})

test('结束一个请求只拿掉它自己', () => {
  const a = answering()
  const b = answering()
  let state = { session: a.session, liveSessions: {}, runs: {} }
  state = withRun(state, a.session.id, a.threadId, a.nodeId, 'r-a').state
  state = withRun(state, b.session.id, b.threadId, b.nodeId, 'r-b').state

  state = { ...state, ...removeRun(state, 'r-a') }
  assert.equal(state.runs['r-a'], undefined)
  assert.equal(state.runs['r-b'].requestId, 'r-b')
})

test('同一场对话里主栏和旁问各跑各的，停一个不动另一个', () => {
  const base = tree.createSession()
  const main = answering(base)
  const asideId = 'aside'
  const withAside = {
    ...main.session,
    threads: {
      ...main.session.threads,
      [asideId]: {
        id: asideId,
        parentThreadId: main.session.mainThreadId,
        anchor: { kind: 'node', nodeId: main.nodeId },
        nodeIds: [],
        createdAt: 2
      }
    }
  }
  const asideNode = 'a-aside'
  const withNode = tree.appendNode(withAside, asideId, {
    id: asideNode,
    role: 'assistant',
    content: '',
    reasoning: '',
    createdAt: 2
  })
  let state = { session: withNode, liveSessions: {}, runs: {} }
  state = withRun(state, state.session.id, main.threadId, main.nodeId, 'r-main').state
  state = withRun(state, state.session.id, asideId, asideNode, 'r-aside').state

  const asideRun = state.runs['r-aside']
  const applied = applyDelta(runSession(state, asideRun), asideRun, {
    answer: '旁边的回答',
    thinking: ''
  })
  state = { ...state, ...writeRunSession(state, applied.session) }
  assert.equal(state.session.nodes[asideNode].content, '旁边的回答')
  assert.equal(state.session.nodes[main.nodeId].content, '')

  state = { ...state, ...stopRun(state, 'r-aside') }
  assert.equal(isGenerating(state.runs, state.session.id), true)
  assert.equal(activeRunForThread(state.runs, state.session.id, asideId), undefined)
  assert.equal(
    activeRunForThread(state.runs, state.session.id, main.threadId).requestId,
    'r-main'
  )
})

test('后台回答收尾：文字保留、用时记下、可以命名', () => {
  const a = answering()
  const run = { requestId: 'r-a', sessionId: a.session.id, threadId: a.threadId, nodeId: a.nodeId }
  const withText = tree.patchNode(a.session, a.nodeId, {
    content: '答完了',
    usage: { output: 12 },
    parts: [{ kind: 'text', text: '答完了' }]
  })
  const finished = finishSession(
    withText,
    { ...run, firstTokenAt: 1 },
    { requestId: 'r-a', type: 'done' },
    5000
  )
  assert.equal(finished.session.nodes[a.nodeId].content, '答完了')
  assert.equal(finished.session.nodes[a.nodeId].timing?.firstTokenAt, 1)
  assert.equal(finished.session.nodes[a.nodeId].timing?.doneAt, 5000)
  assert.equal(finished.answered, true)
  assert.equal(finished.onMain, true)
})

test('空回答被停止时写明原因', () => {
  const a = answering()
  const run = { requestId: 'r-a', sessionId: a.session.id, threadId: a.threadId, nodeId: a.nodeId }
  const finished = finishSession(a.session, run, { requestId: 'r-a', type: 'aborted' }, 10)
  assert.equal(finished.session.nodes[a.nodeId].error, '已停止生成')
  assert.equal(finished.answered, false)
})

test('停止只收尾这一条线程的工具行，旁问的运行不动', () => {
  const session = tree.createSession()
  const first = answering(session)
  const second = answering(first.session)
  const base = tree.patchNode(second.session, first.nodeId, {
    parts: [
      {
        kind: 'tool',
        call: { id: 'c1', name: 'write', args: '{}', status: 'running' }
      }
    ]
  })
  const withCalls = tree.patchNode(base, second.nodeId, {
    parts: [
      {
        kind: 'tool',
        call: { id: 'c2', name: 'write', args: '{}', status: 'pending' }
      }
    ]
  })
  const stopped = tree.settleStoppedTools(withCalls, first.nodeId)
  assert.equal(stopped.nodes[first.nodeId].parts[0].call.status, 'error')
  assert.equal(stopped.nodes[second.nodeId].parts[0].call.status, 'pending')
})

test('停止后的迟到工具行不再留下两个按不动的按钮', () => {
  const a = answering()
  const run = { requestId: 'r-a', sessionId: a.session.id, threadId: a.threadId, nodeId: a.nodeId }
  const call = { id: 'c1', name: 'write', args: '{}', status: 'pending' }
  const stopped = applyToolCall(a.session, { ...run, stopped: true }, call, true)
  assert.equal(stopped.nodes[a.nodeId].parts[0].call.status, 'denied')
  const live = applyToolCall(a.session, run, call, false)
  assert.equal(live.nodes[a.nodeId].parts[0].call.status, 'pending')
})

test('停止时把已经收到的字留下，并停住过程计时', () => {
  const a = answering()
  const run = { requestId: 'r-a', sessionId: a.session.id, threadId: a.threadId, nodeId: a.nodeId }
  const withProcess = tree.patchNode(a.session, a.nodeId, {
    parts: [{ kind: 'reasoning', text: '想一想' }]
  })
  const stopped = settleStoppedNode(withProcess, run, 9000)
  assert.equal(stopped.nodes[a.nodeId].processMs, 8999)
  assert.equal(stopped.nodes[a.nodeId].error, '已停止生成')
})

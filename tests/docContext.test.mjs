import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DOC_MIN_TOKENS,
  DOC_SHARE,
  DOC_WHOLE_MAX,
  OUTLINE_MAX_LINES,
  WINDOW_LINES,
  WINDOW_TOKENS,
  planDocumentContext,
  requestPlan
} from '../src/renderer/src/documentContext.ts'
import {
  TOOL_SCHEMA_TOKENS,
  createDocumentSession,
  promptReserve
} from '../src/renderer/src/session.ts'
import { sessionProjectId } from '../src/shared/docRef.ts'
import {
  branchNote,
  docAsideNote,
  documentSectionText,
  systemPromptFor
} from '../src/shared/prompts.ts'
import { estimateTokens } from '../src/shared/tokens.ts'

/** The two numbers a document may spend, pinned so a tuning pass is deliberate. */
test('正文预算的常量与设计一致', () => {
  assert.equal(DOC_SHARE, 0.6)
  assert.equal(DOC_WHOLE_MAX, 48000)
  assert.equal(OUTLINE_MAX_LINES, 200)
  assert.equal(WINDOW_LINES, 120)
  assert.equal(WINDOW_TOKENS, 2000)
  assert.equal(DOC_MIN_TOKENS, 200)
})

/** A text locator only carries line numbers for planning; offsets are not read. */
function at(lineStart, lineEnd = lineStart) {
  return {
    kind: 'text',
    start: 0,
    end: 1,
    lineStart,
    lineEnd,
    text: '引文',
    before: '',
    after: '',
    docHash: 'hash'
  }
}

/** Three sections of long prose, so the whole text cannot fit a small budget. */
function markdownDoc() {
  const lines = ['# 第一章 起点']
  for (let i = 1; i <= 120; i += 1)
    lines.push(`第一章第 ${i} 行：这一段写得很长，目的是让整篇正文放不进系统提示词。`)
  lines.push('## 1.1 梯度下降')
  for (let i = 1; i <= 120; i += 1)
    lines.push(`梯度下降第 ${i} 行：沿着负梯度方向走一步，步长由学习率决定。`)
  lines.push('## 1.2 学习率')
  for (let i = 1; i <= 120; i += 1)
    lines.push(`学习率第 ${i} 行：太大就震荡，太小就走得慢。`)
  return lines.join('\n')
}

test('整篇放得下就给全文，不带大纲，也不带窗口', () => {
  const text = '# 优化笔记\n\n每一步都往低处走。'
  const plan = planDocumentContext({ title: '优化笔记', text, base: 0, limit: 10000 })

  assert.equal(plan.section.mode, 'whole')
  assert.equal(plan.section.text, text)
  assert.equal(plan.section.title, '优化笔记')
  assert.equal(plan.window, undefined)
  // The plan prices the section as it will be sent, so the caller does not
  // have to estimate the same bytes again.
  assert.equal(plan.tokens, estimateTokens(documentSectionText(plan.section)))
})

test('放不下就给标题大纲，并附上锚点附近的一段正文', () => {
  const text = markdownDoc()
  const lines = text.split('\n')
  const plan = planDocumentContext({
    title: '优化笔记',
    text,
    anchor: at(160, 161),
    base: 1000,
    limit: 4000
  })

  assert.equal(plan.section.mode, 'outline')
  // Headings keep their own markers, so a row reads as the line it came from.
  assert.ok(plan.section.text.includes('L122 ## 1.1 梯度下降'), plan.section.text)
  assert.ok(plan.section.text.split('\n').length < lines.length)
  assert.ok(plan.window, '大纲模式下必须有窗口')
  assert.ok(plan.window.fromLine <= 160)
  assert.ok(plan.window.toLine >= 161)
  // The window really is the text of those lines, the anchor included.
  assert.ok(plan.window.text.includes(lines[159]))
  assert.equal(
    plan.window.text,
    lines.slice(plan.window.fromLine - 1, plan.window.toLine).join('\n')
  )
  assert.ok(estimateTokens(plan.window.text) <= WINDOW_TOKENS)
  assert.equal(plan.tokens, estimateTokens(documentSectionText(plan.section)))
})

test('两个不同锚点得到逐字节相同的正文段，窗口不同', () => {
  const text = markdownDoc()
  const first = planDocumentContext({
    title: '优化笔记',
    text,
    anchor: at(160, 161),
    base: 1000,
    limit: 4000
  })
  const second = planDocumentContext({
    title: '优化笔记',
    text,
    anchor: at(260, 261),
    base: 1000,
    limit: 4000
  })

  // The section is the shared prefix of every aside on this document, so the
  // anchor must not reach it: one changed byte would lose the cache for all.
  assert.deepEqual(first.section, second.section)
  assert.equal(documentSectionText(first.section), documentSectionText(second.section))
  assert.notDeepEqual(first.window, second.window)
})

test('没有标题时退回每 100 行的第一行', () => {
  const lines = []
  for (let i = 1; i <= 250; i += 1)
    lines.push(`第 ${i} 行：这是一段没有标题的正文，每一行都写得很长，好让整篇放不进预算。`)
  const plan = planDocumentContext({
    title: '笔记',
    text: lines.join('\n'),
    base: 0,
    limit: 6000
  })

  assert.equal(plan.section.mode, 'outline')
  assert.match(plan.section.text, /^L1 第 1 行/)
  assert.match(plan.section.text, /\nL101 第 101 行/)
  assert.match(plan.section.text, /\nL201 第 201 行/)
  assert.doesNotMatch(plan.section.text, /L2 /)
})

test('提纲最多 200 行，再多也不进前缀', () => {
  const lines = []
  for (let i = 1; i <= 300; i += 1) {
    lines.push(`## 第 ${i} 节`)
    lines.push('这一节的内容也写得很长，长到整篇放不进去。'.repeat(2))
  }
  const plan = planDocumentContext({
    title: '长文',
    text: lines.join('\n'),
    base: 0,
    limit: 5000
  })

  assert.equal(plan.section.mode, 'outline')
  assert.equal(plan.section.text.split('\n').length, OUTLINE_MAX_LINES)
})

test('连最低的正文预算都放不下时只留一行标题，不发明正文', () => {
  const text = '很长'.repeat(3000)
  const plan = planDocumentContext({ title: '笔记', text, base: 900, limit: 1000 })

  assert.equal(plan.section.mode, 'title')
  assert.equal(plan.section.text, '')
  assert.equal(plan.window, undefined)
  assert.equal(
    documentSectionText(plan.section),
    '（读者正在读的正文：笔记。这个模型的窗口放不下全文，只有引文会随问题附上。）'
  )
  assert.equal(plan.tokens, estimateTokens(documentSectionText(plan.section)))

  // Same section, different anchors: even the one-line mode has to be stable.
  const first = planDocumentContext({ title: '笔记', text, anchor: at(1), base: 900, limit: 1000 })
  const second = planDocumentContext({ title: '笔记', text, anchor: at(200), base: 900, limit: 1000 })
  assert.deepEqual(first.section, second.section)
})

test('没有公布窗口时按 DOC_WHOLE_MAX 封顶', () => {
  const small = planDocumentContext({ title: '笔记', text: '一小段正文。', base: 0, limit: 0 })
  assert.equal(small.section.mode, 'whole')

  // 48k 的六成是 28.8k；三万字放不下，只能给提纲。
  const long = '一'.repeat(DOC_WHOLE_MAX)
  const plan = planDocumentContext({ title: '长文', text: long, base: 0, limit: 0 })
  assert.equal(plan.section.mode, 'outline')
})

test('promptReserve 把正文段算进固定成本，没有正文时与今天相等', () => {
  const plain = promptReserve({})
  assert.equal(plain, estimateTokens(systemPromptFor({})))

  const section = planDocumentContext({
    title: '优化笔记',
    text: markdownDoc(),
    base: 1000,
    limit: 4000
  }).section
  const withDoc = promptReserve({ document: section })
  assert.ok(withDoc > plain, `${withDoc} vs ${plain}`)
  assert.equal(withDoc, estimateTokens(systemPromptFor({ document: section })))

  // The project's tool block is still charged exactly as before.
  const root = '/tmp/project'
  assert.equal(
    promptReserve({ root }),
    estimateTokens(systemPromptFor({ root })) + TOOL_SCHEMA_TOKENS
  )
})

// A snapshot with no document must price exactly what the request priced before
// documents existed: the same base, the same note, and nothing else.
test('requestPlan 没有快照时与今天的请求逐字节相同', () => {
  const root = '/tmp/project'
  const prompts = { branch: '我自己的旁问口径' }
  for (const input of [{ limit: 0 }, { root, limit: 0 }, { prompts, limit: 4000 }]) {
    const plan = requestPlan(input)
    const system = {
      ...(input.root ? { root: input.root } : {}),
      ...(input.prompts ? { prompts: input.prompts } : {})
    }
    assert.equal(plan.base, promptReserve(system))
    assert.equal(plan.reserve, plan.base)
    assert.deepEqual(plan.options, {
      note: branchNote(input.prompts),
      documentNote: docAsideNote()
    })
    assert.equal(plan.document, undefined)
  }
})

test('requestPlan 有快照时 reserve 含正文段，窗口与 planDocumentContext 一致', () => {
  const text = markdownDoc()
  const root = '/tmp/project'
  const anchor = at(160, 161)
  const base = promptReserve({ root })
  const planned = planDocumentContext({
    title: 'notes/optimize.md',
    text,
    anchor,
    base,
    limit: 20000
  })
  const request = requestPlan({
    root,
    limit: 20000,
    snapshot: { title: 'notes/optimize.md', text, anchor }
  })

  assert.equal(request.base, base)
  // The section is part of the fixed cost, so trimming makes room for it.
  assert.equal(request.reserve, promptReserve({ root, document: planned.section }))
  assert.ok(request.reserve > request.base, '正文段没有进 reserve')
  assert.deepEqual(request.document, planned.section)
  assert.deepEqual(request.options.documentWindow, planned.window)
  assert.equal(request.options.documentNote, docAsideNote())
})

test('整篇放得下时请求带全文，不附窗口', () => {
  const text = '# 优化笔记\n\n每一步都往低处走。'
  const plan = requestPlan({ limit: 10000, snapshot: { title: 'notes.md', text } })

  assert.equal(plan.document.mode, 'whole')
  assert.equal(plan.document.text, text)
  assert.equal(plan.options.documentWindow, undefined)
  assert.equal(plan.reserve, promptReserve({ document: plan.document }))
})

test('同一份正文上两条旁问得到相同的系统提示词，窗口各自不同', () => {
  const text = markdownDoc()
  const first = requestPlan({
    limit: 4000,
    snapshot: { title: 'notes.md', text, anchor: at(160, 161) }
  })
  const second = requestPlan({
    limit: 4000,
    snapshot: { title: 'notes.md', text, anchor: at(260, 261) }
  })

  // The section is the shared prefix of every aside on the document; only the
  // window around the passage may move from one aside to another.
  assert.deepEqual(first.document, second.document)
  assert.equal(
    systemPromptFor({ document: first.document }),
    systemPromptFor({ document: second.document })
  )
  assert.equal(first.reserve, second.reserve)
  assert.notDeepEqual(first.options.documentWindow, second.options.documentWindow)
})

test('附件闸门与真正请求用同一份快照得到同一份正文字节', () => {
  const text = markdownDoc()
  // One snapshot, handed to both places, exactly as `send` threads it: a
  // second read of the store between the gate and the request is what the plan
  // must not depend on.
  const snapshot = { title: 'notes.md', text, anchor: at(160, 161) }
  const gate = requestPlan({ root: '/tmp/project', limit: 20000, snapshot })
  const request = requestPlan({ root: '/tmp/project', limit: 20000, snapshot })

  assert.equal(gate.reserve, request.reserve)
  assert.deepEqual(gate.options, request.options)
  assert.deepEqual(gate.document, request.document)
  assert.equal(documentSectionText(gate.document), documentSectionText(request.document))

  // The text really is what travels: a different version of the file would
  // give the request another prefix, which is why the snapshot is fixed early.
  const edited = requestPlan({
    root: '/tmp/project',
    limit: 20000,
    snapshot: { title: 'notes.md', text: `改了第一行\n${text}`, anchor: at(161, 162) }
  })
  assert.notEqual(documentSectionText(edited.document), documentSectionText(gate.document))
})

test('文件会话的工具根来自 doc.projectId', () => {
  const session = createDocumentSession({ kind: 'file', projectId: 'p1', path: 'src/a.ts' })
  // A document session names no project of its own; the file's project is the
  // one its tools and sandbox come from.
  assert.equal(session.projectId, undefined)
  const projectId = sessionProjectId(session)
  assert.equal(projectId, 'p1')

  const root = '/tmp/p1'
  const plan = requestPlan({
    root,
    limit: 12000,
    snapshot: { title: 'src/a.ts', text: 'const a = 1\n' }
  })
  assert.equal(plan.base, promptReserve({ root }))
  assert.equal(plan.base, estimateTokens(systemPromptFor({ root })) + TOOL_SCHEMA_TOKENS)
})

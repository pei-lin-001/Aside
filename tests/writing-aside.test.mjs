/**
 * The parts of 文稿旁问 that are decisions rather than drawing: what the
 * conversation is told about the draft, what the context excerpt contains for
 * each of its three scopes, and what a planned rewrite becomes in the document.
 *
 * The chain these feed — 界面 → preload → ipcMain → 模块 → 磁盘 — is proved by
 * `e2e/writing-aside.e2e.mjs`; here the rules are pinned down where they can be
 * read without a window.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { history } from 'prosemirror-history'
import { EditorState } from 'prosemirror-state'
import { Node as PMNode } from 'prosemirror-model'

import { manuscriptSchema as schema } from '../src/shared/writing/schema/schema.ts'
import { parseManuscript } from '../src/shared/writing/schema/json.ts'
import { createAnchor, resolveAnchor } from '../src/shared/writing/anchor/index.ts'
import { CLOSE_MARK, OPEN_MARK, manuscriptContext } from '../src/shared/writing/context/index.ts'
import { parseModelFragment, planRewrite } from '../src/shared/writing/rewrite/index.ts'
import {
  markDeleted,
  pendingSuggestions,
  resolveSuggestions
} from '../src/renderer/src/writing/editor/commands.ts'
import { suggestionHistoryPlugin } from '../src/renderer/src/writing/editor/history.ts'
import { landSteps, planRange } from '../src/renderer/src/writing/rewriteLanding.ts'
import {
  manuscriptForSend,
  signatureOf,
  titleOfDocument
} from '../src/renderer/src/writing/manuscriptAsk.ts'
import { createSession } from '../src/renderer/src/session.ts'

const FIXTURES = join(import.meta.dirname, 'fixtures', 'writing')

function load(name, references = 'references-zh') {
  const file = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'))
  const refs = JSON.parse(readFileSync(join(FIXTURES, `${references}.json`), 'utf8'))
  return { file, references: refs, ...parseManuscript(file, refs) }
}

function rangeOf(doc, needle) {
  let found = null
  doc.descendants((node, pos) => {
    if (found || !node.isText) return !found
    const at = node.text.indexOf(needle)
    if (at < 0) return true
    found = { from: pos + at, to: pos + at + needle.length }
    return false
  })
  assert.ok(found, `nothing matched "${needle}"`)
  return found
}

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const para = (value) => node('paragraph', null, value ? [schema.text(value)] : [])
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

function editorState(children) {
  return EditorState.create({
    doc: docOf(children),
    plugins: [history(), suggestionHistoryPlugin()]
  })
}

// ---------------------------------------------------------------------------
// context: three scopes
// ---------------------------------------------------------------------------

test('the selection scope sends the passage and its headings, not its chapter', () => {
  const { doc, references } = load('zh-proposal')
  const range = rangeOf(doc, '研究背景')
  const section = manuscriptContext(doc, references, range)
  const selection = manuscriptContext(doc, references, range, { scope: 'selection' })

  assert.ok(section.markdown.length > selection.markdown.length)
  assert.ok(selection.markdown.includes(OPEN_MARK))
  assert.ok(selection.markdown.includes(CLOSE_MARK))
  // The heading the passage hangs under stays: a paragraph printed without its
  // chapter reads as a fragment of the wrong one.
  assert.ok(selection.markdown.includes('#'))
})

test('the document scope sends the draft with no marks at all', () => {
  const { doc, references } = load('zh-proposal')
  const range = rangeOf(doc, '研究背景')
  const whole = manuscriptContext(doc, references, range, { scope: 'document' })
  assert.equal(whole.markdown.includes(OPEN_MARK), false)
  assert.equal(whole.markdown.includes(CLOSE_MARK), false)
  // A toc node is a placeholder the editor draws, not text the model should
  // rewrite: it never reaches the excerpt.
  assert.ok(whole.markdown.includes('研究背景'))
})

// ---------------------------------------------------------------------------
// what the conversation is told
// ---------------------------------------------------------------------------

test('a signature changes with the document and not with itself', () => {
  const { file } = load('zh-proposal')
  const live = { document: { schemaVersion: file.schemaVersion, doc: file.doc }, references: [] }
  const first = signatureOf(live.document)
  assert.equal(signatureOf({ ...live.document }), first)
  const changed = JSON.parse(JSON.stringify(file.doc))
  changed.content.push({ type: 'paragraph', content: [{ type: 'text', text: '新的一段' }] })
  assert.notEqual(signatureOf({ schemaVersion: file.schemaVersion, doc: changed }), first)
})

test('the title is the document’s own, and empty when it has none', () => {
  const { file } = load('zh-proposal')
  assert.match(titleOfDocument({ schemaVersion: file.schemaVersion, doc: file.doc }), /\S/)
  const untitled = { schemaVersion: 1, doc: { type: 'doc', attrs: { lang: 'zh' }, content: [] } }
  assert.equal(titleOfDocument(untitled), '')
})

function manuscriptSession(file, references) {
  const session = createSession('p1')
  const live = {
    document: { schemaVersion: file.schemaVersion, doc: file.doc },
    references,
    signature: signatureOf({ schemaVersion: file.schemaVersion, doc: file.doc })
  }
  return {
    session,
    live,
    openDoc: {
      doc: { kind: 'manuscript', projectId: 'p1', folder: '开题报告' },
      manuscript: live
    }
  }
}

test('the first question carries the draft, and it is stored with the question', () => {
  const { file, references } = load('zh-proposal')
  const { session, openDoc } = manuscriptSession(file, references)
  const material = manuscriptForSend({ openDoc, session, threadId: session.mainThreadId })
  assert.ok(material)
  assert.equal(material.mode, 'full')
  assert.equal(material.folder, '开题报告')
  assert.ok(material.text.includes('研究背景'))
  // The system prompt is not where the draft goes: the note layer opens the
  // message, and the material is what follows it.
  assert.equal(material.text.includes('你是这篇文稿的写作顾问'), false)
})

test('the same version again carries no material; a quote carries only its passage', () => {
  const { file, references } = load('zh-proposal')
  const { session, openDoc, live } = manuscriptSession(file, references)
  const first = manuscriptForSend({ openDoc, session, threadId: session.mainThreadId })
  const node = { id: 'u1', role: 'user', content: '看看这段', createdAt: 1, manuscript: first }
  const next = { ...session, nodes: { u1: node } }
  next.threads = {
    ...session.threads,
    [session.mainThreadId]: { ...session.threads[session.mainThreadId], nodeIds: ['u1'] }
  }

  // Nothing quoted and nothing changed: the draft is already above, so the
  // question adds nothing and costs nothing.
  assert.equal(manuscriptForSend({ openDoc, session: next, threadId: next.mainThreadId }), undefined)

  // A quoted passage is new information even on the same version: only that
  // passage travels, and it is marked inside the excerpt.
  const doc = PMNode.fromJSON(schema, file.doc)
  const range = rangeOf(doc, '研究背景')
  const quote = {
    doc: openDoc.doc,
    locator: { kind: 'manuscriptText', anchor: createAnchor(doc, range.from, range.to) },
    text: '研究背景'
  }
  const quoted = manuscriptForSend({
    openDoc: { ...openDoc, manuscript: live },
    session: next,
    threadId: next.mainThreadId,
    quotes: [quote]
  })
  assert.ok(quoted)
  assert.equal(quoted.mode, 'selection')
  assert.ok(quoted.text.includes('前面已经给过'))
  assert.ok(quoted.text.includes(OPEN_MARK))
  assert.ok(quoted.text.includes('研究背景'))
})

test('an edited draft is new material however many questions came before', () => {
  const { file, references } = load('zh-proposal')
  const { session, openDoc } = manuscriptSession(file, references)
  const first = manuscriptForSend({ openDoc, session, threadId: session.mainThreadId })
  const node = { id: 'u1', role: 'user', content: '看看这段', createdAt: 1, manuscript: first }
  const changed = JSON.parse(JSON.stringify(file.doc))
  changed.content.push({ type: 'paragraph', content: [{ type: 'text', text: '新的一段' }] })
  const live = {
    document: { schemaVersion: file.schemaVersion, doc: changed },
    references,
    signature: signatureOf({ schemaVersion: file.schemaVersion, doc: changed })
  }
  const next = { ...session, nodes: { u1: node } }
  next.threads = {
    ...session.threads,
    [session.mainThreadId]: { ...session.threads[session.mainThreadId], nodeIds: ['u1'] }
  }
  const material = manuscriptForSend({
    openDoc: { doc: openDoc.doc, manuscript: live },
    session: next,
    threadId: next.mainThreadId
  })
  assert.ok(material)
  assert.equal(material.mode, 'full')
  assert.notEqual(material.signature, first.signature)
})

test('no manuscript open is no material', () => {
  const { session } = manuscriptSession(load('zh-proposal').file, [])
  assert.equal(manuscriptForSend({ openDoc: null, session, threadId: session.mainThreadId }), undefined)
  assert.equal(
    manuscriptForSend({
      openDoc: { doc: { kind: 'file', projectId: 'p1', path: 'a.md' } },
      session,
      threadId: session.mainThreadId
    }),
    undefined
  )
})

// ---------------------------------------------------------------------------
// landing the plan
// ---------------------------------------------------------------------------

test('an inline step becomes one suggestion: new words marked, old words struck', () => {
  const state = editorState([para('本文提出了一种新的方法用于检测目标。')])
  const doc = state.doc
  const range = rangeOf(doc, '新的方法')
  const replacement = [{ type: 'paragraph', content: [{ type: 'text', text: '一种改进方法' }] }].map(
    (block) => PMNode.fromJSON(schema, block)
  )
  const steps = planRewrite(doc, range, replacement)
  assert.ok(steps.length >= 1)

  const landing = landSteps(state, steps, { author: '模型', time: '2026-12-10T00:00:00Z' })
  assert.ok(landing.count >= 1)
  const next = state.apply(landing.transaction)
  const pending = pendingSuggestions(next.doc)
  assert.equal(pending.length, landing.count)
  // One id per step, two halves: an insertion and a deletion.
  for (const suggestion of pending) {
    assert.ok(suggestion.inserted.length > 0)
    assert.ok(suggestion.deleted.length > 0)
  }
  // Nothing was lost before the reader decides.
  assert.ok(next.doc.textContent.includes('新的方法'))
})

test('accepting a landed suggestion settles both halves in one transaction', () => {
  const state = editorState([para('本文提出了一种新的方法用于检测目标。')])
  const range = rangeOf(state.doc, '新的方法')
  const replacement = [
    PMNode.fromJSON(schema, {
      type: 'paragraph',
      content: [{ type: 'text', text: '一种改进方法' }]
    })
  ]
  const steps = planRewrite(state.doc, range, replacement)
  const suggested = state.apply(landSteps(state, steps, { author: '模型', time: 't' }).transaction)
  const ids = pendingSuggestions(suggested.doc).map((suggestion) => suggestion.id)
  assert.ok(ids.length >= 1)

  const accepted = suggested.apply(resolveSuggestions(suggested, ids, 'accept'))
  assert.ok(accepted.doc.textContent.includes('一种改进方法'))
  assert.equal(accepted.doc.textContent.includes('新的方法'), false)
  assert.equal(pendingSuggestions(accepted.doc).length, 0)

  const rejected = suggested.apply(resolveSuggestions(suggested, ids, 'reject'))
  assert.equal(rejected.doc.textContent, '本文提出了一种新的方法用于检测目标。')
  assert.equal(pendingSuggestions(rejected.doc).length, 0)
})

test('an empty plan is no landing at all', () => {
  const state = editorState([para('一段话。')])
  const landing = landSteps(state, [], { author: '模型', time: 't' })
  assert.equal(landing.count, 0)
  assert.equal(landing.transaction.steps.length, 0)
})

test('a block step strikes the old block and inserts the new one, both marked', () => {
  const state = editorState([para('旧的整段文字。')])
  const step = {
    from: 0,
    to: 8,
    insert: [node('paragraph', null, [schema.text('新的整段文字。')])]
  }
  const landing = landSteps(state, [step], { author: '模型', time: 't' })
  assert.equal(landing.count, 1)
  const next = state.apply(landing.transaction)
  assert.ok(next.doc.textContent.includes('新的整段文字'))
  assert.ok(next.doc.textContent.includes('旧的整段文字'))
  assert.equal(pendingSuggestions(next.doc).length, 1)
})

test('the anchor a rewrite is planned from survives a keystroke elsewhere', () => {
  const state = editorState([para('第一句。第二句。'), para('第三句。')])
  const doc = state.doc
  const range = rangeOf(doc, '第二句')
  const anchor = createAnchor(doc, range.from, range.to)
  assert.deepEqual(resolveAnchor(doc, anchor), { ...range, exact: true })
  // Another paragraph typed: the anchor still finds the same words, so the
  // answer lands on them and not on whatever the old offsets point at.
  const withExtra = state.apply(
    state.tr.insert(doc.content.size - 1, para('后加的一段。'))
  ).doc
  const found = resolveAnchor(withExtra, anchor)
  assert.ok(found)
  assert.equal(found.exact, true)
  assert.equal(withExtra.textBetween(found.from, found.to), '第二句')
})

// ---------------------------------------------------------------------------
// where a reply is planned: the passage, or the paragraph it sits in
// ---------------------------------------------------------------------------

/** The pair from the suggestions screenshot: a first-line selection, a paragraph reply. */
const SCREEN_ORIGINAL =
  '现有的排版算法在每次输入后都重排全文，代价随文档长度线性增长，因此很难在写作过程中保持流畅。'
const SCREEN_REWRITTEN =
  '现有排版算法在每次输入后重排全文，代价随文档长度线性增长，因此写作过程中很难保持流畅。'
/** The first line of that paragraph, which is what the reader selected there. */
const SCREEN_PASSAGE = '现有的排版算法在每次输入后都重排全文，代价随'

function suggestionsOf(state) {
  return pendingSuggestions(state.doc).map((suggestion) => suggestion.id)
}

test('a reply that rewrote the paragraph is planned over the paragraph, not the passage', () => {
  const state = editorState([para(SCREEN_ORIGINAL)])
  const doc = state.doc
  const range = { from: 1, to: 1 + SCREEN_PASSAGE.length }
  const parsed = parseModelFragment(SCREEN_REWRITTEN, { doc, references: [] })

  // The passage is the paragraph's first line; the reply is the whole paragraph.
  const planned = planRange(doc, range, parsed.blocks)
  assert.equal(planned.from, 1)
  assert.equal(planned.to, 1 + SCREEN_ORIGINAL.length)

  const landing = landSteps(state, planRewrite(doc, planned, parsed.blocks), {
    author: '模型',
    time: '2026-12-10T00:00:00Z'
  })
  const next = state.apply(landing.transaction)
  const ids = suggestionsOf(next)

  // Accepting must leave the reply exactly, with no duplicated tail…
  assert.equal(
    next.apply(resolveSuggestions(next, ids, 'accept')).doc.textContent,
    SCREEN_REWRITTEN
  )
  // …and rejecting must give the paragraph back untouched.
  assert.equal(
    next.apply(resolveSuggestions(next, ids, 'reject')).doc.textContent,
    SCREEN_ORIGINAL
  )
})

test('a reply that rewrote only the passage stays on the passage', () => {
  const state = editorState([para(SCREEN_ORIGINAL)])
  const doc = state.doc
  const range = { from: 1, to: 1 + SCREEN_PASSAGE.length }
  const reply = '现有排版算法每次都重排全文，代价随'
  const parsed = parseModelFragment(reply, { doc, references: [] })

  const planned = planRange(doc, range, parsed.blocks)
  assert.deepEqual(planned, range, '选区被扩到了整段，读者没选的字也被划掉了')

  const landing = landSteps(state, planRewrite(doc, planned, parsed.blocks), {
    author: '模型',
    time: 't'
  })
  const next = state.apply(landing.transaction)
  const ids = suggestionsOf(next)
  assert.equal(
    next.apply(resolveSuggestions(next, ids, 'accept')).doc.textContent,
    reply + SCREEN_ORIGINAL.slice(SCREEN_PASSAGE.length)
  )
  assert.equal(
    next.apply(resolveSuggestions(next, ids, 'reject')).doc.textContent,
    SCREEN_ORIGINAL
  )
})

test('a whole-block reply for a selection that is almost the block is still the passage', () => {
  const state = editorState([para(SCREEN_ORIGINAL)])
  const doc = state.doc
  // Everything but the closing period: the reply shares almost everything with
  // the block, but the passage is nearly the block too, so the passage wins.
  const range = { from: 1, to: doc.content.size - 1 }
  const parsed = parseModelFragment('现有排版算法在每次输入后重排全文，代价随文档长度线性增长，因此写作过程中很难保持流畅', {
    doc,
    references: []
  })
  assert.deepEqual(planRange(doc, range, parsed.blocks), range)
})

// ---------------------------------------------------------------------------
// block steps: accepting removes the block, not just its text
// ---------------------------------------------------------------------------

test('a paragraph replaced by a list leaves no empty paragraph on accept', () => {
  const state = editorState([para('旧的整段文字。'), para('后面的一段。')])
  const doc = state.doc
  const list = node('bullet_list', null, [
    node('list_item', null, [para('新的第一条。')]),
    node('list_item', null, [para('新的第二条。')])
  ])
  const landing = landSteps(state, [{ from: 0, to: doc.child(0).nodeSize, insert: [list] }], {
    author: '模型',
    time: 't'
  })
  const next = state.apply(landing.transaction)
  const accepted = next.apply(resolveSuggestions(next, suggestionsOf(next), 'accept'))

  // The list is there, the struck paragraph is gone, and nothing empty is left.
  assert.equal(accepted.doc.child(0).type.name, 'bullet_list')
  assert.equal(accepted.doc.childCount, 2)
  assert.equal(accepted.doc.textContent, '新的第一条。新的第二条。后面的一段。')
  assert.equal(emptyParagraphs(accepted.doc), 0, '接受后留下了空段')
})

test('rejecting that list takes the list away and leaves the paragraph', () => {
  const state = editorState([para('旧的整段文字。'), para('后面的一段。')])
  const doc = state.doc
  const list = node('bullet_list', null, [node('list_item', null, [para('新的一条。')])])
  const landing = landSteps(state, [{ from: 0, to: doc.child(0).nodeSize, insert: [list] }], {
    author: '模型',
    time: 't'
  })
  const next = state.apply(landing.transaction)
  const rejected = next.apply(resolveSuggestions(next, suggestionsOf(next), 'reject'))
  assert.equal(rejected.doc.childCount, 2)
  assert.equal(rejected.doc.textContent, '旧的整段文字。后面的一段。')
  assert.equal(rejected.doc.child(0).type.name, 'paragraph')
  assert.equal(emptyParagraphs(rejected.doc), 0, '拒绝后留下了空段')
})

test('accepting a struck paragraph with bold inside leaves no empty paragraph either', () => {
  const strong = schema.marks.strong.create()
  const rich = node('paragraph', null, [
    schema.text('前面一段加粗的', [strong]),
    schema.text('后面一段普通的。')
  ])
  const state = editorState([rich, para('留着的一段。')])
  const doc = state.doc
  const marked = state.apply(
    markDeleted(state, 1, 1 + doc.child(0).content.size, { author: '模型', time: 't' })
  )
  const accepted = marked.apply(resolveSuggestions(marked, suggestionsOf(marked), 'accept'))
  assert.equal(accepted.doc.childCount, 1)
  assert.equal(accepted.doc.textContent, '留着的一段。')
})

/** Paragraphs left with no content at all: the residue this suite is about. */
function emptyParagraphs(doc) {
  let count = 0
  doc.forEach((child) => {
    if (child.type.name === 'paragraph' && child.content.size === 0) count += 1
  })
  return count
}

/**
 * Model rewrites become fine-grained suggestions: the model's Markdown is parsed
 * back into schema nodes, then diffed against the manuscript so a suggestion
 * reads as the words that changed rather than as a rebuilt paragraph.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { EditorState } from 'prosemirror-state'
import { Fragment, Slice } from 'prosemirror-model'

import { formatCitations } from '../../src/shared/writing/citations/index.ts'
import { CLOSE_MARK, OPEN_MARK } from '../../src/shared/writing/context/index.ts'
import { parseModelFragment, planRewrite, rewritableRange } from '../../src/shared/writing/rewrite/index.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'
import { numberDocument } from '../../src/shared/writing/schema/numbering.ts'
import { manuscriptSchema } from '../../src/shared/writing/schema/schema.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'writing')

function load(name, references = 'references-zh') {
  const file = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'))
  const refs = JSON.parse(readFileSync(join(FIXTURES, `${references}.json`), 'utf8'))
  return { file, references: refs, ...parseManuscript(file, refs) }
}

/** A needle's document range, matched across text nodes (marks split them). */
function rangeIn(doc, needle, occurrence = 0) {
  let found = null
  let seen = 0
  doc.descendants((node, pos) => {
    if (found || !node.isTextblock) return !found
    let text = ''
    const positions = []
    node.forEach((child, offset) => {
      const start = pos + 1 + offset
      if (!child.isText) {
        text += '\uFFFC'
        positions.push(start)
        return
      }
      for (let i = 0; i < child.text.length; i += 1) {
        text += child.text[i]
        positions.push(start + i)
      }
    })
    let at = text.indexOf(needle)
    while (at >= 0) {
      if (seen === occurrence) {
        found = { from: positions[at], to: positions[at + needle.length - 1] + 1 }
        return false
      }
      seen += 1
      at = text.indexOf(needle, at + 1)
    }
    return !found
  })
  assert.ok(found, `nothing matched "${needle}"`)
  return found
}

/** The citation number each source has in this manuscript. */
function numbersOf(doc, references) {
  const numbering = numberDocument(doc, { headingNumbering: doc.attrs.headingNumbering !== false })
  const { order } = formatCitations(references, numbering)
  return new Map(order.map((id, index) => [id, index + 1]))
}

/** A text block written the way the model sees it in the context. */
function markdownOf(block, numbers) {
  let out = ''
  block.forEach((child) => {
    if (child.isText) {
      out += child.text
      return
    }
    if (child.type.name === 'citation') {
      out += `[${child.attrs.ids.map((id) => numbers.get(id)).join(',')}]${child.attrs.locator ?? ''}`
      return
    }
    if (child.type.name === 'math_inline') {
      out += `$${child.attrs.latex}$`
      return
    }
    out += '\uFFFC'
  })
  return out
}

/** The block holding a position, with its outer range. */
function blockAt(doc, position) {
  let found = null
  doc.forEach((node, offset) => {
    if (position > offset && position < offset + node.nodeSize) found = { node, from: offset, to: offset + node.nodeSize }
  })
  return found
}

function blocksOf(doc) {
  const out = []
  doc.forEach((node) => out.push({ type: node.type.name, text: node.textContent }))
  return out
}

/**
 * Apply a plan in array order (the steps are ordered back to front), which is
 * exactly how the editor will do it.
 */
function applySteps(steps, doc, schema = manuscriptSchema) {
  const state = EditorState.create({ schema, doc })
  let tr = state.tr
  for (const step of steps) tr = tr.replaceWith(step.from, step.to, step.insert)
  return tr.doc
}

/** ProseMirror's own paste: a slice opened at both selection ends' depth. */
function paste(doc, from, to, blocks, schema = manuscriptSchema) {
  const state = EditorState.create({ schema, doc })
  const openStart = state.doc.resolve(from).depth
  const openEnd = state.doc.resolve(to).depth
  return state.tr.replace(from, to, new Slice(Fragment.fromArray(blocks), openStart, openEnd)).doc
}

function equals(a, b) {
  return JSON.stringify(a.toJSON()) === JSON.stringify(b.toJSON())
}

function parse(markdown, ctx) {
  return parseModelFragment(markdown, ctx)
}

// ---------------------------------------------------------------------------
// Parsing the model's Markdown
// ---------------------------------------------------------------------------

test('the selection markers and the answer fence are stripped', () => {
  const { doc, references } = load('zh-proposal')
  const fenced = parse('```markdown\n' + `${OPEN_MARK}改写后的句子${CLOSE_MARK}` + '\n```', { references, doc })
  assert.equal(fenced.blocks.length, 1)
  assert.equal(fenced.blocks[0].type.name, 'paragraph')
  assert.equal(fenced.blocks[0].textContent, '改写后的句子')
  assert.deepEqual(fenced.warnings, [])

  const bare = parse(`${OPEN_MARK}改写后的句子${CLOSE_MARK}`, { references, doc })
  assert.equal(bare.blocks[0].textContent, '改写后的句子')
})

test('paragraphs split on blank lines, headings demote, display math stands alone', () => {
  const { doc, references } = load('zh-proposal')
  const result = parse('## 小节标题\n\n第一段。\n\n第二段。\n\n$$E=mc^2$$', { references, doc })
  assert.deepEqual(
    result.blocks.map((block) => block.type.name),
    ['paragraph', 'paragraph', 'paragraph', 'math_display']
  )
  assert.deepEqual(result.warnings, ['标题已降级为段落'])
  assert.equal(result.blocks[0].textContent, '小节标题')
  assert.equal(result.blocks[3].attrs.latex, 'E=mc^2')
  for (const block of result.blocks) assert.equal(block.check(), undefined, block.type.name)
})

test('inline markup becomes marks, not asterisks', () => {
  const { doc, references } = load('zh-proposal')
  const [block] = parse('**粗**、*斜*、`代码`、$x^2$ 与[链接](https://example.com)', { references, doc }).blocks
  const seen = []
  block.forEach((child) => {
    if (child.isText) seen.push([child.text, child.marks.map((mark) => mark.type.name).join('+')])
    else seen.push([child.type.name, ''])
  })
  assert.deepEqual(seen, [
    ['粗', 'strong'],
    ['、', ''],
    ['斜', 'em'],
    ['、', ''],
    ['代码', 'code'],
    ['、', ''],
    ['math_inline', ''],
    [' 与', ''],
    ['链接', 'link']
  ])
  assert.equal(block.child(6).attrs.latex, 'x^2')
})

test('citations resolve through the current numbering, page numbers become locators', () => {
  const { doc, references } = load('zh-proposal')
  const [block] = parse('见[2]，另见[1,3]与[2-4]，页码[1]12。', { references, doc }).blocks
  const citations = []
  block.forEach((child) => {
    if (child.type.name === 'citation') citations.push([child.attrs.ids, child.attrs.locator])
  })
  assert.deepEqual(citations, [
    [['smith2019'], null],
    [['wang2018', 'li2020'], null],
    [['smith2019', 'li2020', 'chen2022'], null],
    [['wang2018'], '12']
  ])
  assert.equal(block.check(), undefined)
})

test('an unresolvable citation stays text and is reported', () => {
  const { doc, references } = load('zh-proposal')
  const result = parse('见[9]。', { references, doc })
  assert.equal(result.blocks[0].textContent, '见[9]。')
  assert.equal(result.blocks[0].childCount, 1, 'kept as one text run, not half-parsed')
  assert.equal(result.blocks[0].child(0).type.name, 'text')
  assert.equal(result.warnings.length, 1)
  assert.match(result.warnings[0], /\[9\]/)
})

test('cross references resolve to the object they name, or stay text', () => {
  const { doc, references } = load('zh-proposal')
  const result = parse('见图 1、表 1 与式（1），另见 图 9。', { references, doc })
  const block = result.blocks[0]
  const refs = []
  block.forEach((child) => {
    if (child.type.name === 'cross_ref') refs.push(child.attrs.target)
  })
  assert.deepEqual(refs, ['zh-fig-pipeline', 'zh-tbl-formats', 'zh-eq-order'])
  // No object 9 exists, so the reference stays as the model wrote it.
  assert.ok(block.textContent.includes('图 9'), 'an unknown number stays as written')
  assert.equal(block.check(), undefined)
})

test('footnotes become footnote nodes with a parsed body', () => {
  const { doc, references } = load('zh-proposal')
  const result = parse('正文[^1]，另有[^2]。\n\n[^1]: 脚注**内容**', { references, doc })
  const footnotes = []
  result.blocks[0].forEach((child) => {
    if (child.type.name === 'footnote') footnotes.push(child)
  })
  assert.equal(footnotes.length, 1)
  const footnote = footnotes[0]
  assert.equal(footnote.type.name, 'footnote')
  assert.equal(footnote.child(0).type.name, 'paragraph')
  assert.equal(footnote.child(0).textContent, '脚注内容')
  assert.deepEqual(footnote.child(0).child(1).marks.map((mark) => mark.type.name), ['strong'])
  assert.equal(result.blocks[0].check(), undefined)
  assert.equal(result.warnings.length, 1)
  assert.match(result.warnings[0], /\[\^2\]/)
})

test('a GFM table in the answer becomes a table block', () => {
  const { doc, references } = load('zh-proposal')
  const [block] = parse('| 名称 | 数量 |\n| --- | --- |\n| 甲 | 2 |\n| 乙 | 4 |', { references, doc }).blocks
  assert.equal(block.type.name, 'table_block')
  assert.equal(block.check(), undefined)
  const table = block.child(1)
  assert.equal(table.type.name, 'table')
  assert.deepEqual(
    table.child(0).children.map((cell) => cell.textContent),
    ['名称', '数量']
  )
  assert.deepEqual(
    table.child(2).children.map((cell) => cell.textContent),
    ['乙', '4']
  )
})

// ---------------------------------------------------------------------------
// Planning the suggestion
// ---------------------------------------------------------------------------

test('a rewritten phrase suggests only the words that changed', () => {
  const { doc, references } = load('zh-proposal')
  const original = '长文档的排版一直是写作工具的核心难题'
  const range = rangeIn(doc, original)
  const { blocks } = parse('长文档的排版始终是写作工具的核心问题', { references, doc })
  const steps = planRewrite(doc, range, blocks)

  assert.ok(steps.length >= 2, 'two separate edits, not one rebuilt sentence')
  const touched = steps.map((step) => doc.textBetween(step.from, step.to, '', () => '\uFFFC'))
  for (const text of touched) assert.ok(!original.includes(text) || text.length <= 4, `${text} should be a small edit`)
  assert.ok(equals(applySteps(steps, doc), paste(doc, range.from, range.to, blocks)))
})

test('an unchanged sentence suggests nothing', () => {
  const { doc, references } = load('zh-proposal')
  const original = '传统的所见即所得编辑器把结构与外观混在一起'
  const range = rangeIn(doc, original)
  const { blocks } = parse(original, { references, doc })
  assert.deepEqual(planRewrite(doc, range, blocks), [])
})

test('English edits replace words, not the paragraph', () => {
  const { doc, references } = load('en-paper', 'references-en')
  const original = 'Structured editors separate what a document is from what it looks like.'
  const range = rangeIn(doc, original)
  const { blocks } = parse('Structured editors separate what a paper is from how it looks.', { references, doc })
  const steps = planRewrite(doc, range, blocks)

  const changed = steps.map((step) => ({
    from: step.from,
    to: step.to,
    text: doc.textBetween(step.from, step.to),
    inserted: step.insert.map((node) => node.textContent).join('')
  }))
  assert.ok(changed.length >= 3, 'each changed word is its own step')
  for (const edit of changed) {
    assert.ok(edit.text.length <= 12, `"${edit.text}" should be a word edit, not the sentence`)
    assert.ok(edit.inserted.length <= 12, `"${edit.inserted}" should be a word insertion`)
  }
  assert.ok(
    changed.some((edit) => edit.text === 'document' && edit.inserted === 'paper'),
    'the replaced word is the whole word'
  )
  assert.ok(equals(applySteps(steps, doc), paste(doc, range.from, range.to, blocks)))
})

test('inserting and deleting a sentence is one step each way', () => {
  const { doc, references } = load('zh-proposal')
  const original = '传统的所见即所得编辑器把结构与外观混在一起'
  const range = rangeIn(doc, original)

  const longer = parse(`${original}，改一处要重排全文。`, { references, doc }).blocks
  const inserts = planRewrite(doc, range, longer)
  assert.equal(inserts.length, 1)
  assert.equal(inserts[0].from, inserts[0].to, 'a pure insertion has no removed range')
  assert.equal(inserts[0].insert.map((node) => node.textContent ?? '').join(''), '，改一处要重排全文。')
  assert.ok(equals(applySteps(inserts, doc), paste(doc, range.from, range.to, longer)))

  const shorter = parse('传统的编辑器把结构与外观混在一起', { references, doc }).blocks
  const deletes = planRewrite(doc, range, shorter)
  assert.ok(deletes.every((step) => step.insert.length === 0), 'a pure deletion inserts nothing')
  assert.ok(equals(applySteps(deletes, doc), paste(doc, range.from, range.to, shorter)))
})

test('a formula the model kept is never touched', () => {
  const { doc, references } = load('zh-proposal')
  const paragraph = blockAt(doc, rangeIn(doc, '编号由先序遍历给出').from)
  let formula = null
  paragraph.node.descendants((node, pos) => {
    if (node.type.name === 'math_inline' && formula === null) formula = { node, pos: paragraph.from + 1 + pos }
  })
  assert.ok(formula, 'the fixture paragraph has an inline formula')

  const range = { from: paragraph.from + 1, to: paragraph.to - 1 }
  const written = doc.textBetween(range.from, range.to, '\n', (node) => `$${node.attrs.latex}$`)
  const { blocks } = parse(written.replace('设文稿为', '令文稿是'), { references, doc })
  const steps = planRewrite(doc, range, blocks)

  const from = formula.pos
  const to = formula.pos + formula.node.nodeSize
  for (const step of steps) assert.ok(step.to <= from || step.from >= to, 'the formula is outside every step')
  assert.ok(equals(applySteps(steps, doc), paste(doc, range.from, range.to, blocks)))
})

test('an unchanged citation is left alone; a renumbered one is replaced as a node', () => {
  const { doc, references } = load('zh-proposal')
  const paragraph = blockAt(doc, rangeIn(doc, '已有的结构化编辑器').from)
  const citations = []
  paragraph.node.descendants((node, pos) => {
    if (node.type.name === 'citation') citations.push({ node, pos: paragraph.from + 1 + pos })
  })
  assert.ok(citations.length >= 2, 'the fixture paragraph cites twice')

  const range = { from: paragraph.from + 1, to: paragraph.to - 1 }
  const numbers = numbersOf(doc, references)
  const written = markdownOf(paragraph.node, numbers)
  const markers = [...written.matchAll(/\[(\d+(?:,\d+)*)\]/g)]
  assert.ok(markers.length >= 2, `two citation markers in ${written}`)

  // Keep the first citation as it is, point the second one at another source.
  const second = markers[1]
  const swap = Math.max(...numbers.values())
  const edited = `${written.slice(0, second.index)}[${swap}]${written.slice(second.index + second[0].length)}`

  const { blocks } = parse(edited, { references, doc })
  const steps = planRewrite(doc, range, blocks)

  const keep = { from: citations[0].pos, to: citations[0].pos + citations[0].node.nodeSize }
  const change = { from: citations[1].pos, to: citations[1].pos + citations[1].node.nodeSize }
  for (const step of steps) assert.ok(step.to <= keep.from || step.from >= keep.to, 'the kept citation is untouched')
  assert.ok(
    steps.some((step) => step.from <= change.from && step.to >= change.to),
    'the renumbered citation is replaced as a whole node'
  )
  assert.ok(equals(applySteps(steps, doc), paste(doc, range.from, range.to, blocks)))
})

test('a new formula in the answer arrives as a formula node', () => {
  const { doc, references } = load('zh-proposal')
  const original = '编号由先序遍历给出'
  const range = rangeIn(doc, original)
  const { blocks } = parse(`${original}，即 $f(v)$ 的顺序。`, { references, doc })
  const steps = planRewrite(doc, range, blocks)
  const applied = applySteps(steps, doc)
  let found = null
  applied.descendants((node) => {
    if (node.type.name === 'math_inline' && node.attrs.latex === 'f(v)') found = node
  })
  assert.ok(found, 'the formula is a real node, not the characters $f(v)$')
  assert.ok(equals(applied, paste(doc, range.from, range.to, blocks)))
})

test('one paragraph becomes two, and two become one', () => {
  const { doc, references } = load('zh-proposal')
  const paragraph = blockAt(doc, rangeIn(doc, '传统的所见即所得编辑器').from)
  const range = { from: paragraph.from + 1, to: paragraph.to - 1 }

  const two = parse('第一句。\n\n第二句。', { references, doc }).blocks
  assert.equal(two.length, 2)
  const split = planRewrite(doc, range, two)
  assert.ok(split.length >= 1)
  const splitDoc = applySteps(split, doc)
  assert.ok(equals(splitDoc, paste(doc, range.from, range.to, two)))
  assert.equal(splitDoc.childCount, doc.childCount + 1)

  const neighbours = []
  doc.forEach((node, offset) => neighbours.push({ node, from: offset, to: offset + node.nodeSize }))
  const adjacent = neighbours.findIndex(
    (item, index) => index > 0 && item.node.type.name === 'paragraph' && neighbours[index - 1].node.type.name === 'paragraph'
  )
  assert.ok(adjacent > 0, 'the fixture has two adjacent paragraphs')
  neighbours[0] = neighbours[adjacent - 1]
  neighbours[1] = neighbours[adjacent]
  const joined = { from: neighbours[0].from + 1, to: neighbours[1].to - 1 }
  const one = parse(`${neighbours[0].node.textContent}${neighbours[1].node.textContent}`, { references, doc }).blocks
  assert.equal(one.length, 1)
  const join = planRewrite(doc, joined, one)
  const joinDoc = applySteps(join, doc)
  assert.ok(equals(joinDoc, paste(doc, joined.from, joined.to, one)))
  assert.equal(joinDoc.childCount, doc.childCount - 1)
})

test('an empty answer deletes the selection', () => {
  const { doc } = load('zh-proposal')
  const range = rangeIn(doc, '传统的所见即所得编辑器')
  const steps = planRewrite(doc, range, [])
  assert.deepEqual(steps.map((step) => [step.from, step.to, step.insert.length]), [[range.from, range.to, 0]])
  assert.equal(applySteps(steps, doc).textContent.length, doc.textContent.length - (range.to - range.from))
})

// ---------------------------------------------------------------------------
// Property: the plan is the paste
// ---------------------------------------------------------------------------

test('applying a plan equals pasting the answer, for 40 random rewrites', () => {
  const { doc: zh, references } = load('zh-proposal')
  const en = load('en-paper', 'references-en')

  let seed = 20260112
  const random = (n) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % n
  }
  const pick = (list) => list[random(list.length)]

  const fixtures = [zh, en.doc]
  const answers = [
    '改写后的这一段文字。',
    '另一段完全不同的内容，带着标点。',
    '第一段。\n\n第二段。',
    '只有一段，但是更长一些的版本。',
    'A short English answer.',
    '两段合在一起的一段话。',
    '**加粗**的一段。',
    '带公式 $a^2$ 的段落。'
  ]

  /**
   * A rewrite selection lies in the text flow: both ends between top-level
   * blocks or in a top-level text block. A range ending inside a container (a
   * list item, a quote, a footnote body) is not what the editor offers, and the
   * plan deliberately degrades to one whole-range replacement there.
   */
  const usable = (source, from, to) => {
    const state = EditorState.create({ schema: manuscriptSchema, doc: source })
    const ok = (position) => {
      const $pos = state.doc.resolve(position)
      return $pos.depth === 0 || ($pos.depth === 1 && $pos.parent.isTextblock)
    }
    return ok(from) && ok(to)
  }

  let compared = 0
  let skipped = 0
  for (let i = 0; i < 200 && compared < 40; i += 1) {
    const source = pick(fixtures)
    const size = source.content.size
    let from = random(size - 1)
    let to = random(size - 1)
    if (from > to) [from, to] = [to, from]
    if (!usable(source, from, to)) {
      skipped += 1
      continue
    }
    // Half the cases start at a real block boundary, where whole blocks change.
    if (random(2)) {
      const boundaries = [0]
      source.forEach((node, offset) => boundaries.push(offset + node.nodeSize))
      const a = pick(boundaries)
      const b = pick(boundaries)
      from = Math.min(a, b)
      to = Math.max(a, b)
    }
    // The range a rewrite actually works on: a start inside the title moves to
    // the first body block, so the title is never rewritten. Both sides below are
    // given that range, exactly as the page gives it to them.
    const range = rewritableRange(source, { from, to })
    if (!usable(source, range.from, range.to)) {
      skipped += 1
      continue
    }

    const count = 1 + random(2)
    const markdown = Array.from({ length: count }, () => pick(answers)).join('\n\n')
    const { blocks } = parse(markdown, { references: references.length ? references : en.references, doc: source })
    if (!blocks.length) continue

    let expected
    try {
      expected = paste(source, range.from, range.to, blocks)
    } catch {
      skipped += 1
      continue
    }

    const steps = planRewrite(source, range, blocks)
    const applied = applySteps(steps, source)
    assert.ok(
      equals(applied, expected),
      `case ${i}: ${range.from}..${range.to} → ${JSON.stringify(markdown)}`
    )
    compared += 1
  }
  assert.ok(compared >= 30, `compared ${compared} rewrites (${skipped} skipped)`)
})

test('a plan for a rewrite of the whole manuscript keeps every block in place', () => {
  const { doc, references } = load('zh-proposal')
  // The whole page, as a rewrite is allowed to see it: from the first body block
  // on, because the title is never rewritten.
  const whole = rewritableRange(doc, { from: 0, to: doc.content.size })
  const written = blocksOf(doc)
    .filter((block) => block.type === 'paragraph')
    .map((block) => block.text)
    .join('\n\n')
  const { blocks } = parse(written, { references, doc })
  const steps = planRewrite(doc, whole, blocks)
  assert.ok(steps.length > 0)
  assert.ok(equals(applySteps(steps, doc), paste(doc, whole.from, whole.to, blocks)))
})

// ---------------------------------------------------------------------------
// The title takes no part in a rewrite
// ---------------------------------------------------------------------------

/** Positions of every `title` in the document, in document order. */
function titlesOf(doc) {
  const found = []
  doc.descendants((child, pos) => {
    if (child.type.name !== 'title') return true
    found.push(pos)
    return false
  })
  return found
}

test('rewrite 从标题里开始、跨进正文：标题不参与改写，落地后只有一个 title 且在开头', () => {
  const { doc, references } = load('zh-proposal')
  const { blocks } = parse('改写后的这一段文字。', { references, doc })
  const titleEnd = doc.child(0).nodeSize
  const title = JSON.stringify(doc.child(0).toJSON())

  // The range a rewrite works on: the start moves to the first body block, the
  // end stays where the reader put it.
  assert.deepEqual(
    rewritableRange(doc, { from: 7, to: 606 }),
    { from: titleEnd + 1, to: 606 },
    '起点没有挪到正文第一块'
  )

  // Planning the reader's own range shrinks it the same way, so every way in
  // agrees about what is rewritten.
  const steps = planRewrite(doc, { from: 7, to: 606 }, blocks)
  assert.ok(steps.length > 0)
  for (const step of steps) {
    assert.deepEqual(
      step.insert.filter((node) => node.type.name === 'title'),
      [],
      `a step carries a title: ${step.from}..${step.to}`
    )
  }

  const applied = applySteps(steps, doc)
  assert.deepEqual(titlesOf(applied), [0], 'the only title is not the document’s first node')
  assert.equal(JSON.stringify(applied.child(0).toJSON()), title, 'the title was rewritten')
  assert.equal(applied.textContent.includes('改写后的这一段文字'), true, 'the rewrite did not land in the body')
})

test('rewrite 完全在标题里：走行内 step，标题还是标题', () => {
  const { doc, references } = load('zh-proposal')
  const { blocks } = parse('一个新的题目', { references, doc })

  const steps = planRewrite(doc, { from: 2, to: 6 }, blocks)
  assert.ok(steps.length > 0, 'nothing was planned')
  for (const step of steps) {
    assert.equal(
      step.insert.every((node) => node.isInline),
      true,
      `a block in an inline rewrite: ${step.insert.map((node) => node.type.name).join(',')}`
    )
  }

  const applied = applySteps(steps, doc)
  assert.deepEqual(titlesOf(applied), [0], 'a second title appeared, or the title moved')
  assert.equal(applied.child(0).type.name, 'title', 'the title was replaced by another block')
  assert.equal(applied.childCount, doc.childCount, 'a block was added or lost')
  // Every body block is byte-identical: only the title's words changed.
  for (let index = 1; index < doc.childCount; index += 1) {
    assert.equal(
      JSON.stringify(applied.child(index).toJSON()),
      JSON.stringify(doc.child(index).toJSON()),
      `block ${index} changed`
    )
  }
  assert.equal(applied.child(0).textContent.includes('一个新的题目'), true, 'the rewritten words did not land in the title')
})

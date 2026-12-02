/**
 * The pages `e2e/perf/measure.mjs` measures.
 *
 * A performance number is only worth comparing with another number taken on the
 * same page, so every fixture here is generated from a fixed seed and a fixed
 * length budget: two runs produce byte-identical documents, and a 60 000 字
 * draft is really 60 000 characters rather than "a long-ish file".
 *
 * The shapes follow what the reader actually has: a proposal with numbered
 * headings, a table of contents, equations, tables, citations and a pile of
 * unreviewed suggestions; a conversation of two hundred rounds whose answers
 * carry markdown, maths, code, tables and a drawing.
 */

/** mulberry32: small, deterministic, good enough to scatter words and marks. */
export function seededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

/** Chinese prose of a fixed length; the words do not matter, the layout does. */
const SENTENCES = [
  '这一章讨论的是长文档在增量修改时的排版一致性问题，重点在于编号、引用与目录三者的同步。',
  '现有的做法通常把编号写进正文，一旦插入或删除对象，后面的数字就必须重排，于是作者开始手工维护。',
  '本文提出的方案把编号从内容里拿出来，改成每次渲染时按文档顺序推导，因此永远不存在两个数字互相矛盾的情况。',
  '实验部分比较了三种实现：每次全量重算、按章节缓存、以及只重算被修改的那一段。',
  '结果表明，章节缓存在中长文档上把每次输入的耗时降到了原来的十分之一左右，但对跨章节的引用无效。',
  '当一篇文章超过三万字以后，滚动本身也成为成本，浏览器的排版与绘制开始占据主要时间。',
  '因此在实现上，编辑区之外的内容被标记为可以推迟排版，只在接近视口时才真正计算。',
  '这个手段与缓存相互独立，两者叠加之后，六万字的文档在输入时仍能保持每一帧的预算。',
  '需要说明的是，测量本身也要小心：合成出来的文本与实际写作的分布不同，结论只能作为下界。',
  '最后，所有编号都保留了稳定的标识，导出到 Word、Typst 与 LaTeX 时使用同一套推导结果。'
]

/** A paragraph's worth of characters, deterministic for a given seed offset. */
function prose(length, rand) {
  let text = ''
  while (text.length < length) {
    text += SENTENCES[Math.floor(rand() * SENTENCES.length)]
  }
  return text.slice(0, length)
}

const ISO = '2026-01-01T00:00:00.000Z'

/** One text run, with optional suggestion marks. */
function text(value, marks) {
  return marks ? { type: 'text', text: value, marks } : { type: 'text', text: value }
}

/** A citation atom inside a sentence. */
function citation(id, locator = null) {
  return { type: 'citation', attrs: { ids: [id], locator, label: null, prefix: null, suffix: null } }
}

function inlineMath(latex) {
  return { type: 'math_inline', attrs: { latex } }
}

/** A 4-column table with a caption, as `table_block` holds it. */
function tableBlock(id, caption, rows) {
  const row = (cells, header) => ({
    type: 'table_row',
    content: cells.map((value) => ({
      type: header ? 'table_header' : 'table_cell',
      attrs: { colspan: 1, rowspan: 1, colwidth: null },
      content: [{ type: 'paragraph', content: [text(value)] }]
    }))
  })
  return {
    type: 'table_block',
    attrs: { id },
    content: [
      { type: 'table_caption', content: [text(caption)] },
      {
        type: 'table',
        attrs: { grid: null },
        content: [row(rows[0], true), ...rows.slice(1).map((cells) => row(cells, false))]
      }
    ]
  }
}

/**
 * The manuscript the writing measurements open.
 *
 * `chars` is the body text the reader would type (titles and captions excluded),
 * `sections` how many headings split it, `suggestions` how many suggestion marks
 * sit in it. Objects are placed on a fixed cadence so their positions do not
 * depend on the random seed.
 */
export function manuscriptDocument({ chars = 20000, sections = 24, suggestions = 40, seed = 7 } = {}) {
  const rand = seededRandom(seed)
  const content = [
    { type: 'title', content: [text('面向长文档的增量排版：测量、缓存与导出的一致性')] },
    { type: 'toc' }
  ]
  const perSection = Math.floor(chars / sections)
  let written = 0
  let paragraphIndex = 0
  let suggestionId = 0
  let equation = 0
  let table = 0

  const suggestionMarks = (kind) => [
    {
      type: kind,
      attrs: { id: `s${++suggestionId}`, author: '模型', time: ISO }
    }
  ]

  const paragraph = (length) => {
    const body = prose(length, rand)
    const marksBudget = Math.max(0, suggestions - suggestionId)
    const pieces = []
    // Every sixth paragraph carries a suggestion: an insertion in place of a
    // run of deleted words, which is the shape a rewrite lands as.
    if (paragraphIndex % 6 === 3 && marksBudget >= 2) {
      const cut = Math.floor(body.length / 2)
      pieces.push(text(body.slice(0, cut), suggestionMarks('suggestion_delete')))
      pieces.push(text('（改写的说法，比原文更短。）', suggestionMarks('suggestion_insert')))
      pieces.push(text(body.slice(cut)))
    } else if (paragraphIndex % 11 === 5 && marksBudget >= 1) {
      const cut = Math.floor(body.length * 0.7)
      pieces.push(text(body.slice(0, cut)))
      pieces.push(text('补充一句限定条件。', suggestionMarks('suggestion_insert')))
      pieces.push(text(body.slice(cut)))
    } else {
      pieces.push(text(body))
    }
    // Inline maths and a citation cluster, the two things a marker has to be
    // placed among without splitting the paragraph into an extra line.
    if (paragraphIndex % 4 === 1) {
      const at = pieces.length > 1 ? 1 : 0
      pieces.splice(at, 0, inlineMath('\\lambda_{i}^{2}+\\sum_{k=1}^{n} x_{k}'))
    }
    if (paragraphIndex % 5 === 2) pieces.push(citation(`ref${1 + (paragraphIndex % 3)}`))
    paragraphIndex += 1
    written += body.length
    return { type: 'paragraph', content: pieces }
  }

  for (let section = 0; section < sections; section += 1) {
    const level = section % 5 === 0 ? 1 : 2
    content.push({
      type: 'heading',
      attrs: { level, id: `h${section}`, numbered: true },
      content: [text(`${section + 1}　${prose(12, rand)}`)]
    })
    const budget = section === sections - 1 ? chars - written : perSection
    let inSection = 0
    while (inSection < budget) {
      const length = Math.min(260 + Math.floor(rand() * 90), budget - inSection)
      if (length < 40) break
      content.push(paragraph(length))
      inSection += length
    }
    if (section % 4 === 1) {
      equation += 1
      content.push({
        type: 'math_display',
        attrs: {
          id: `e${equation}`,
          latex: '\\mathcal{L}(\\theta)=\\sum_{i=1}^{N}\\log p(y_{i}\\mid x_{i};\\theta)+\\lambda\\lVert\\theta\\rVert_{2}^{2}'
        }
      })
    }
    if (section % 8 === 3) {
      table += 1
      content.push(
        tableBlock(`t${table}`, `表内容：三种实现的耗时对比（${table}）`, [
          ['实现', '每键耗时', '内存', '备注'],
          ['全量重算', '38 ms', '412 MB', '最慢'],
          ['章节缓存', '4 ms', '438 MB', '跨章失效'],
          ['增量重排', '2 ms', '451 MB', '本方案']
        ])
      )
    }
    // The bibliography section is a heading the exports fill in; the document
    // itself carries it so the list has a place in the flow.
    if (section === sections - 1) {
      content.push({
        type: 'heading',
        attrs: { level: 1, id: 'h-bib', numbered: false },
        content: [text('参考文献')]
      })
    }
  }

  return {
    schemaVersion: 1,
    doc: { type: 'doc', attrs: { lang: 'zh', headingNumbering: true }, content }
  }
}

/** Three cited items, enough for the markers and the bibliography under the page. */
export function manuscriptReferences() {
  return [
    {
      id: 'ref1',
      type: 'article-journal',
      title: 'Incremental layout for long documents',
      author: [{ family: 'Chen', given: 'Yu' }],
      issued: { 'date-parts': [[2024]] },
      'container-title': 'Journal of Document Engineering',
      volume: '12',
      issue: '3',
      page: '45-67'
    },
    {
      id: 'ref2',
      type: 'paper-conference',
      title: '编号即推导：一种不存储数字的排版模型',
      author: [{ family: '李', given: '文' }],
      issued: { 'date-parts': [[2023]] },
      'container-title': '中国排版技术年会'
    },
    {
      id: 'ref3',
      type: 'book',
      title: '长文档的结构与呈现',
      author: [{ family: '周', given: '衡' }],
      issued: { 'date-parts': [[2021]] },
      publisher: '科学技术出版社'
    }
  ]
}

/**
 * One answer of the conversation: markdown heavy enough that a re-render costs
 * something. Every feature the reader's own answers have is present — a
 * heading, prose, a display equation, a highlighted code block, a table and a
 * drawing — so a measurement of "streaming a long answer" includes them all.
 */
function answer(seed) {
  const rand = seededRandom(seed)
  return [
    '## 结论先说',
    '',
    prose(220, rand),
    '',
    '$$ \\operatorname{tr}(A) = \\sum_{i=1}^{n} \\lambda_i, \\qquad A = P D P^{-1} $$',
    '',
    `其中 $\\lambda_i$ 为特征值，${prose(120, rand)}`,
    '',
    '```ts',
    'export function trace(matrix: number[][]): number {',
    '  return matrix.reduce((sum, row, index) => sum + row[index], 0)',
    '}',
    '```',
    '',
    '| 方法', '复杂度', '稳定性 |',
    '| --- | --- | --- |',
    '| 直接求和', 'O(n)', '好 |',
    '| 特征值分解', 'O(n³)', '一般 |',
    '| 随机估计', 'O(kn²)', '差 |',
    '',
    '```html',
    '<svg viewBox="0 0 160 60" width="160" height="60">',
    '  <rect x="2" y="20" width="40" height="20" fill="#c8b9a6"/>',
    '  <rect x="58" y="8" width="40" height="44" fill="#9a8a76"/>',
    '  <rect x="114" y="26" width="40" height="14" fill="#6f6152"/>',
    '</svg>',
    '```',
    '',
    prose(260, rand)
  ].join('\n')
}

/**
 * The shape the reader's own sessions have: few messages, each enormous.
 *
 * Measured (read-only) over the 25 sessions on the reader's machine: 64 nodes /
 * 1.9 MB is the largest, and a 10-node session is 762 KB — answers of one to
 * fifteen thousand characters of prose, with *reasoning four to six times
 * longer than the answer* and a couple of tool calls, of which 74% carry an
 * inline formula, 71% a code fence, 61% a display formula, 60% a heading, 40% a
 * list and 34% a table. The round-one conversation (200 small answers) never
 * had one message the size of a screenful of text; this one is all of them.
 */
const DAILY = {
  inlineMath: 74,
  displayMath: 61,
  code: 71,
  heading: 60,
  list: 40,
  table: 34
}

/** Prose with the shapes an answer actually has, at a fixed character budget. */
function dailyProse(chars, rand, wants) {
  const out = []
  if (wants.heading) out.push(`## ${prose(14, rand)}`, '')
  if (wants.list) {
    for (let item = 0; item < 4; item += 1) out.push(`- ${prose(30, rand)}`)
    out.push('')
  }
  if (wants.displayMath) {
    out.push(
      '$$\\operatorname{tr}(A) = \\sum_{i=1}^{n} \\lambda_i, \\qquad A = P D P^{-1}$$',
      ''
    )
  }
  if (wants.code) {
    out.push('```ts')
    for (let line = 0; line < 8; line += 1) {
      out.push(`const value${line} = matrix.reduce((sum, row) => sum + row[${line}], 0)`)
    }
    out.push('```', '')
  }
  if (wants.table) {
    out.push('| 方法 | 复杂度 | 稳定性 |', '| --- | --- | --- |')
    for (let row = 0; row < 3; row += 1) out.push(`| ${prose(8, rand)} | O(n^${row + 1}) | ${prose(4, rand)} |`)
    out.push('')
  }
  let written = out.join('\n').length
  while (written < chars) {
    const length = Math.min(240 + Math.floor(rand() * 160), chars - written + 240)
    const sentence = wants.inlineMath && rand() < 0.5
      ? `${prose(Math.max(20, length - 40), rand)}其中 $\\lambda_i$ 是第 $i$ 个特征值。`
      : prose(length, rand)
    out.push(sentence, '')
    written = out.join('\n').length
  }
  return out.join('\n')
}

/** One tool call and its answer, sized like a real file read. */
function dailyCall(seed, index) {
  const rand = seededRandom(seed + index * 17)
  const id = `call_${seed}_${index}`
  const path = `src/renderer/src/module${index}.ts`
  const call = {
    id,
    name: index % 3 === 0 ? 'read' : index % 3 === 1 ? 'grep' : 'write',
    args: `${path} · ${prose(30, rand)}`,
    status: 'ok',
    output: prose(120, rand)
  }
  const wire = [
    {
      role: 'assistant',
      content: '',
      toolCalls: [{ id, name: call.name, args: JSON.stringify({ path, note: prose(60, rand) }) }]
    },
    { role: 'tool', toolCallId: id, name: call.name, content: prose(400, rand) }
  ]
  return { call, wire }
}

/**
 * A conversation of `nodes` messages whose answers are 12–15 KB of prose plus
 * four times that of reasoning — the largest session on the reader's machine.
 */
export function dailyConversation({
  nodes = 64,
  seed = 23,
  /** Characters of answer text per answer, low to high. */
  content = [2000, 9000],
  /** Reasoning as a multiple of the answer: the reader's own is four to six. */
  reasoningFactor = [4, 6]
} = {}) {
  const rand = seededRandom(seed)
  const map = {}
  const ids = []
  let at = 1_700_100_000_000
  for (let index = 0; index < nodes; index += 1) {
    if (index % 2 === 0) {
      const id = `du${index}`
      map[id] = { id, role: 'user', content: `第 ${index / 2 + 1} 问：${prose(40, rand)}`, createdAt: (at += 1000) }
      ids.push(id)
      continue
    }
    // Content 2 000–9 000 characters, reasoning four to six times that: the
    // answer is one screenful, the thinking behind it is ten.
    const chars = content[0] + Math.floor(rand() * (content[1] - content[0]))
    const [lowFactor, highFactor] = reasoningFactor
    const reasoning = Math.min(62000, Math.round(chars * (lowFactor + rand() * (highFactor - lowFactor))))
    const wants = {
      inlineMath: rand() * 100 < DAILY.inlineMath,
      displayMath: rand() * 100 < DAILY.displayMath,
      code: rand() * 100 < DAILY.code,
      heading: rand() * 100 < DAILY.heading,
      list: rand() * 100 < DAILY.list,
      table: rand() * 100 < DAILY.table
    }
    const text = dailyProse(chars, rand, wants)
    const calls = 1 + Math.floor(rand() * 3)
    const tools = []
    const wire = []
    for (let call = 0; call < calls; call += 1) {
      const made = dailyCall(seed + index, call)
      tools.push(made.call)
      wire.push(...made.wire)
    }
    const answer = prose(chars, rand)
    wire.push({ role: 'assistant', content: answer })
    const id = `da${index}`
    map[id] = {
      id,
      role: 'assistant',
      content: answer,
      reasoning: prose(reasoning, rand),
      // The parts the reader saw: thinking, the calls, then the answer.
      parts: [
        { kind: 'reasoning', text: prose(reasoning, rand) },
        ...tools.map((call) => ({ kind: 'tool', call })),
        { kind: 'text', text }
      ],
      wire,
      processMs: 12000,
      createdAt: (at += 1000)
    }
    ids.push(id)
  }
  return {
    id: 'conv-daily',
    title: '日常会话：一个长回答',
    nodes: map,
    threads: {
      'th-main': { id: 'th-main', parentThreadId: null, nodeIds: ids, createdAt: at, forkFromNodeId: null },
      'th-b1': {
        id: 'th-b1',
        parentThreadId: 'th-main',
        anchor: { kind: 'node', nodeId: ids[1] },
        nodeIds: ids.slice(0, 2),
        createdAt: at + 1000,
        forkFromNodeId: ids[1]
      }
    },
    mainThreadId: 'th-main'
  }
}

/**
 * The two-hundred-round conversation: a hundred questions and their answers in
 * the main thread, plus one branch to open the right column with.
 */
export function longConversation({ rounds = 100, seed = 11 } = {}) {
  const nodes = {}
  const nodeIds = []
  let at = 1_700_000_000_000
  for (let index = 0; index < rounds; index += 1) {
    const question = `第 ${index + 1} 问：${prose(40, seededRandom(seed + index))}`
    const ask = { id: `u${index}`, role: 'user', content: question, createdAt: (at += 1000) }
    const reply = {
      id: `a${index}`,
      role: 'assistant',
      content: answer(seed * 31 + index),
      createdAt: (at += 1000)
    }
    nodes[ask.id] = ask
    nodes[reply.id] = reply
    nodeIds.push(ask.id, reply.id)
  }
  // A branch under the tenth answer: the right column's 分支栏 lists it, and
  // the toggle has something to open.
  nodes.bq = { id: 'bq', role: 'user', content: '顺着这里展开：为什么是 O(n³)？', createdAt: at + 1000 }
  nodes.ba = { id: 'ba', role: 'assistant', content: answer(seed * 97), createdAt: at + 2000 }
  return {
    id: 'conv-perf',
    title: '长对话：线性代数与实现',
    nodes,
    threads: {
      'th-main': {
        id: 'th-main',
        parentThreadId: null,
        nodeIds,
        createdAt: at,
        forkFromNodeId: null
      },
      'th-b1': {
        id: 'th-b1',
        parentThreadId: 'th-main',
        anchor: { kind: 'node', nodeId: 'a10' },
        nodeIds: ['bq', 'ba'],
        createdAt: at + 1000,
        forkFromNodeId: 'a10'
      }
    },
    mainThreadId: 'th-main'
  }
}

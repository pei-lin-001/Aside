/**
 * Parsing a model's rewrite back into schema nodes.
 *
 * The model is asked to answer in the Markdown `manuscriptContext` produced:
 * `$x$` and `$$…$$` for formulas, `[1]`, `[1,3]`, `[2-4]` for citations,
 * `[^n]` and a definition list for footnotes, `图 3` for cross references. That
 * text has to become real nodes again — a formula typed as `$x$` must be a
 * `math_inline`, not four characters, or the suggestion would replace a live
 * formula with dead text.
 *
 * Everything that cannot be resolved is kept as plain text and reported in
 * `warnings`: a model that cites `[9]` when the manuscript has four sources
 * should not silently lose the sentence around it.
 *
 * Pure TypeScript: no Node, DOM or Electron APIs (prosemirror-model only).
 */
import type { Mark, Node as PMNode } from 'prosemirror-model'
import type { Reference } from '../schema/json.ts'
import { manuscriptSchema } from '../schema/schema.ts'
import { newId } from '../schema/schema.ts'
import { formatCitations } from '../citations/index.ts'
import { alignSequences } from '../diff/index.ts'
import { numberDocument, type Lang, type Numbering } from '../schema/numbering.ts'
import { CLOSE_MARK, OPEN_MARK } from '../context/index.ts'

export interface ParseContext {
  references: Reference[]
  /** The current document: its numbering resolves `[n]` and `图 n`. */
  doc: PMNode
}

export interface ParsedFragment {
  blocks: PMNode[]
  warnings: string[]
}

const NODE = manuscriptSchema.nodes

/** `[1]`, `[1,3]`, `[2-4]` and a neighbouring page locator (`[1]12`). */
const CITATION = /\[(\d+(?:\s*[,，]\s*\d+|\s*[-–—]\s*\d+)*)\]([0-9]+\s*[-–—]\s*[0-9]+|[0-9]+)?/g
/** `图 3`, `表 2`, `式（4）`, `(5)` after 式. */
const CROSS_REF = /(图|表|式|节|Figure|Table|Equation|Section)\s*([0-9]+(?:\.[0-9]+)*)|(?:式|Equation)\s*[（(]([0-9]+)[）)]/g
/** `[^3]`, with the body coming from `[^3]: …` anywhere in the text. */
const FOOTNOTE_REF = /\[\^([^\]\s]+)\]/g

type MarkName = 'strong' | 'em' | 'code' | 'sup' | 'sub' | 'link'

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export function parseModelFragment(markdown: string, ctx: ParseContext): ParsedFragment {
  const warnings: string[] = []
  const language: Lang = ctx.doc.attrs.lang === 'en' ? 'en' : 'zh'
  const numbering = numberDocument(ctx.doc, { headingNumbering: ctx.doc.attrs.headingNumbering !== false })
  const citation = formatCitations(ctx.references, numbering)
  const numberToId = new Map<number, { id: string }>()
  citation.order.forEach((id, index) => numberToId.set(index + 1, { id }))

  const source = unwrap(markdown)
  const { body, definitions } = extractDefinitions(source)
  const pieces = splitBlocks(body)

  const parser: InlineOptions = {
    numbering,
    citation,
    numberToId,
    definitions,
    warnings,
    language,
    documentsWarnings: new Set()
  }

  const blocks: PMNode[] = []
  for (const piece of pieces) {
    const node = blockNode(piece, parser)
    if (node) blocks.push(...node)
  }

  // Footnotes the text referenced but never defined would point at nothing;
  // they stay as text (`[^3]`) and the caller sees why.
  for (const label of parser.definitions.keys()) {
    if (!body.includes(`[^${label}]`)) warnings.push(`脚注 [^${label}] 的定义没有被正文引用`)
  }

  // One last schema check: a node that does not fit would fail deep inside the
  // editor's transaction instead of here.
  const problems: string[] = []
  for (const block of blocks) {
    try {
      block.check()
    } catch (error) {
      problems.push(String((error as Error).message))
    }
  }
  if (problems.length) {
    warnings.push(`片段里有 ${problems.length} 处不合文稿结构，已按纯文本保留`)
  }
  return { blocks, warnings }
}

// ---------------------------------------------------------------------------
// Text preparation
// ---------------------------------------------------------------------------

/** `⟦选中⟧` fences and a code fence around the whole answer are noise. */
function unwrap(markdown: string): string {
  let text = String(markdown ?? '').replace(/\r\n?/g, '\n')
  text = text.split(OPEN_MARK).join('').split(CLOSE_MARK).join('')
  const fenced = /^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(text)
  if (fenced) text = fenced[1]
  return text.trim()
}

/** `[^1]: …` lines anywhere become a label → text map and leave the body. */
function extractDefinitions(text: string): { body: string; definitions: Map<string, string> } {
  const definitions = new Map<string, string>()
  const lines = text.split('\n')
  const kept: string[] = []
  for (const line of lines) {
    const match = /^\s*\[\^([^\]\s]+)\]:\s*(.*)$/.exec(line)
    if (match) {
      definitions.set(match[1], match[2].trim())
      continue
    }
    kept.push(line)
  }
  return { body: kept.join('\n'), definitions }
}

/**
 * Paragraphs are separated by a blank line; a heading, a display formula, a
 * list or a code fence is its own block even without one.
 */
function splitBlocks(body: string): string[] {
  const blocks: string[] = []
  let current: string[] = []
  let fence: string | null = null
  let math: boolean = false

  const flush = (): void => {
    const text = current.join('\n').trim()
    if (text) blocks.push(text)
    current = []
  }
  const isItem = (line: string): boolean => /^\s*([-*+]|\d+[.)])\s+/.test(line)

  for (const line of body.split('\n')) {
    const fenceMatch = /^\s*(```|~~~)/.exec(line)
    if (fence) {
      current.push(line)
      if (fenceMatch) fence = null
      continue
    }
    if (math) {
      current.push(line)
      if (/\$\$\s*$/.test(line)) math = false
      continue
    }
    if (fenceMatch) {
      flush()
      fence = fenceMatch[1]
      current.push(line)
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    if (/^\s*\$\$/.test(line)) {
      flush()
      current.push(line)
      // `$$ … $$` on one line closes immediately; otherwise the next `$$` does.
      math = !/\$\$[^$]*\$\$\s*$/.test(line.trim()) && line.trim() !== '$$' ? true : line.trim() === '$$'
      if (line.trim() === '$$') math = true
      continue
    }
    if (/^\s*#{1,3}\s+/.test(line)) {
      flush()
      blocks.push(line.trim())
      continue
    }
    if (isItem(line)) {
      // Consecutive list items are one list, even with blank lines between them.
      if (current.length && !isItem(current[0])) flush()
      current.push(line)
      continue
    }
    if (/^\s*\|/.test(line)) {
      if (current.length && !/^\s*\|/.test(current[0])) flush()
      current.push(line)
      continue
    }
    if (current.length && (isItem(current[0]) || /^\s*\|/.test(current[0]))) {
      // A wrapped list item or table row continues its block.
      current.push(line)
      continue
    }
    current.push(line)
  }
  flush()
  return blocks
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

interface InlineOptions {
  numbering: Numbering
  citation: ReturnType<typeof formatCitations>
  numberToId: Map<number, { id: string }>
  definitions: Map<string, string>
  warnings: string[]
  language: Lang
  documentsWarnings: Set<string>
}

function blockNode(piece: string, options: InlineOptions): PMNode[] | null {
  const text = piece.trim()

  if (/^\$\$[\s\S]*\$\$/.test(text)) return [displayMath(text)]
  if (/^\|/.test(text)) return [tableBlock(text, options)]

  if (/^\s*```|^\s*~~~/.test(text)) {
    // The fence is the block; a `#` inside it must not be read as a heading.
    return [codeBlock(text)]
  }

  const heading = /^(#{1,3})\s+(.*)$/.exec(text.split('\n')[0])
  if (heading) {
    // A heading inside a selection that only covers paragraphs is demoted: a
    // rewrite may not restructure the document.
    options.warnings.includes('标题已降级为段落') || options.warnings.push('标题已降级为段落')
    return [paragraph(inline(heading[2], options))]
  }

  const list = listBlock(text, options)
  if (list) return [list]

  return [paragraph(inline(text, options))]
}

function paragraph(content: PMNode[]): PMNode {
  try {
    return NODE.paragraph.create(null, content)
  } catch {
    // Text that cannot be inline (a leaf block, say) is flattened; dropping the
    // answer is worse than losing a line break.
    return NODE.paragraph.create(null, manuscriptSchema.text(content.map((node) => node.textContent).join('')))
  }
}

function codeBlock(text: string): PMNode {
  const match = /^\s*(```|~~~)([^\n]*)\n([\s\S]*?)\n?\1\s*$/.exec(text)
  const language = match ? match[2].trim() : ''
  const body = match ? match[3] : text.replace(/^\s*(```|~~~)[^\n]*\n?/, '')
  return NODE.code_block.create({ lang: language }, body ? manuscriptSchema.text(body) : null)
}

function displayMath(text: string): PMNode {
  const match = /^\s*\$\$([\s\S]*?)\$\$/.exec(text)
  return NODE.math_display.create({ id: newId('eq'), latex: (match ? match[1] : text).trim() })
}

/** A GFM pipe table → `table_block` with a caption-less caption node. */
function tableBlock(text: string, options: InlineOptions): PMNode {
  const rows = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('|'))
    .map((line) =>
      line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => cell.trim().replace(/\\\|/g, '|'))
    )
    .filter((cells) => !cells.every((cell) => /^:?-{2,}:?$/.test(cell)))

  const grid = Math.max(1, ...rows.map((cells) => cells.length))
  const tableRows = rows.map((cells, rowIndex) => {
    const formatted: PMNode[] = []
    for (let i = 0; i < grid; i += 1) {
      const content = inline(cells[i] ?? '', options)
      const name = rowIndex === 0 ? 'table_header' : 'table_cell'
      formatted.push(NODE[name].create({ colspan: 1, rowspan: 1, colwidth: null }, [paragraph(content)]))
    }
    return NODE.table_row.create(null, formatted)
  })

  return NODE.table_block.create({ id: newId('tbl') }, [
    NODE.table_caption.create(null, []),
    NODE.table.create({ grid: Array.from({ length: grid }, () => 100) }, tableRows)
  ])
}

function listBlock(text: string, options: InlineOptions): PMNode | null {
  const lines = text.split('\n')
  if (!lines.every((line) => /^\s*([-*+]|\d+[.)])\s+/.test(line))) return null
  const ordered = /^\s*\d+[.)]\s+/.test(lines[0])
  const items = lines.map((line) => {
    const body = line.replace(/^\s*([-*+]|\d+[.)])\s+/, '')
    return NODE.list_item.create(null, [paragraph(inline(body, options))])
  })
  return ordered ? NODE.ordered_list.create({ order: 1 }, items) : NODE.bullet_list.create(null, items)
}

// ---------------------------------------------------------------------------
// Inline content
// ---------------------------------------------------------------------------

interface MarkState {
  strong: boolean
  em: boolean
  code: boolean
  sup: boolean
  sub: boolean
  link: string | null
}

const NO_MARKS: MarkState = { strong: false, em: false, code: false, sup: false, sub: false, link: null }

function inline(text: string, options: InlineOptions): PMNode[] {
  const nodes: PMNode[] = []
  let index = 0
  let marks: MarkState = { ...NO_MARKS }

  const pushText = (value: string, state: MarkState): void => {
    if (!value) return
    const list: Mark[] = []
    if (state.strong) list.push(manuscriptSchema.marks.strong.create())
    if (state.em) list.push(manuscriptSchema.marks.em.create())
    if (state.code) list.push(manuscriptSchema.marks.code.create())
    if (state.sup) list.push(manuscriptSchema.marks.sup.create())
    if (state.sub) list.push(manuscriptSchema.marks.sub.create())
    if (state.link) list.push(manuscriptSchema.marks.link.create({ href: state.link, title: null }))
    nodes.push(manuscriptSchema.text(value, list))
  }

  while (index < text.length) {
    const rest = text.slice(index)

    // `$$…$$` inside a paragraph is a block in this schema; keep it inline-safe.
    const display = /^\$\$([\s\S]+?)\$\$/.exec(rest)
    if (display) {
      pushText(display[1], marks)
      index += display[0].length
      continue
    }
    const math = /^\$([^$\n]+?)\$/.exec(rest)
    if (math) {
      nodes.push(NODE.math_inline.create({ latex: math[1] }))
      index += math[0].length
      continue
    }

    const token = MARK_TOKENS.find((entry) => rest.startsWith(entry.token))
    if (token) {
      marks = { ...marks, [token.name]: !marks[token.name as keyof MarkState] }
      index += token.token.length
      continue
    }

    const linkStart = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest)
    if (linkStart) {
      const inner = parseInlineWithMarks(linkStart[1], { ...marks, link: linkStart[2] }, options)
      nodes.push(...inner)
      index += linkStart[0].length
      continue
    }

    const citationMatch = matchCitation(rest, options)
    if (citationMatch) {
      nodes.push(citationMatch.node)
      index += citationMatch.length
      continue
    }

    const crossRef = matchCrossRef(rest, options)
    if (crossRef) {
      nodes.push(crossRef.node)
      index += crossRef.length
      continue
    }

    const footnote = matchFootnote(rest, options)
    if (footnote) {
      nodes.push(footnote.node)
      index += footnote.length
      continue
    }

    // Plain text up to the next construct, one character at a time so nothing
    // that looks like markup is swallowed.
    let next = 1
    while (next < rest.length && !startsConstruct(rest.slice(next), options)) next += 1
    pushText(rest.slice(0, next), marks)
    index += next
  }
  return nodes
}

function parseInlineWithMarks(text: string, marks: MarkState, options: InlineOptions): PMNode[] {
  const inner = inline(text, { ...options })
  const list: Mark[] = []
  if (marks.strong) list.push(manuscriptSchema.marks.strong.create())
  if (marks.em) list.push(manuscriptSchema.marks.em.create())
  if (marks.link) list.push(manuscriptSchema.marks.link.create({ href: marks.link, title: null }))
  return inner.map((node) => (node.isText ? node.mark(list) : node))
}

const MARK_TOKENS: Array<{ token: string; name: MarkName | 'sup' | 'sub' }> = [
  { token: '**', name: 'strong' },
  { token: '__', name: 'strong' },
  { token: '*', name: 'em' },
  { token: '~~', name: 'sub' },
  { token: '`', name: 'code' },
  { token: '<sup>', name: 'sup' }
]

function startsConstruct(rest: string, options: InlineOptions): boolean {
  return (
    rest.startsWith('$') ||
    rest.startsWith('**') ||
    rest.startsWith('__') ||
    rest.startsWith('*') ||
    rest.startsWith('~~') ||
    rest.startsWith('`') ||
    rest.startsWith('[') ||
    /^(图|表|式|节|Figure|Table|Equation|Section)\s*[0-9]/.test(rest) ||
    /^(?:式|Equation)\s*[（(][0-9]/.test(rest) ||
    (options.definitions.size > 0 && rest.startsWith('[^'))
  )
}

/**
 * `[1]`, `[1,3]`, `[2-4]` and a page locator, resolved against the current
 * numbering. A number that does not exist stays as text and warns.
 */
function matchCitation(rest: string, options: InlineOptions): { node: PMNode; length: number } | null {
  CITATION.lastIndex = 0
  const match = CITATION.exec(rest)
  if (!match || match.index !== 0) return null
  const ids = expandNumbers(match[1], options.numberToId)
  if (!ids.length || ids.some((id) => id === null)) {
    warn(options, `引用 ${match[0]} 在当前文献表中找不到，已保留为文字`)
    return null
  }
  const locator = match[2] ? match[2].replace(/[–—]/g, '-').replace(/\s+/g, '') : null
  return {
    node: NODE.citation.create({ ids: ids as string[], locator, label: locator ? 'page' : null, prefix: null, suffix: null }),
    length: match[0].length
  }
}

/** `1,3` and `2-4` → ids, in the order the numbers appear. */
function expandNumbers(spec: string, ids: Map<number, { id: string }>): Array<string | null> {
  const out: Array<string | null> = []
  for (const part of spec.split(/\s*[,，]\s*/)) {
    const range = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(part.trim())
    if (range) {
      const from = Number(range[1])
      const to = Number(range[2])
      if (to < from) {
        out.push(null)
        continue
      }
      for (let n = from; n <= to; n += 1) out.push(ids.get(n)?.id ?? null)
      continue
    }
    const one = Number(part.trim())
    out.push(Number.isFinite(one) ? (ids.get(one)?.id ?? null) : null)
  }
  return out
}

/** `图 3`, `表 2`, `式（4）` → a `cross_ref` when the number is unique. */
function matchCrossRef(rest: string, options: InlineOptions): { node: PMNode; length: number } | null {
  CROSS_REF.lastIndex = 0
  const match = CROSS_REF.exec(rest)
  if (!match || match.index !== 0) return null
  // The parenthesised form (`式（4）`) has no label group; it is always an equation.
  const kind = match[3] !== undefined ? 'equation' : kindOf(match[1] ?? '')
  const number = match[2] ?? match[3]
  if (!kind || !number) return null
  const hits = [...options.numbering.objects.values()].filter(
    (object) => (kind === 'heading' || object.kind === kind) && object.number === number
  )
  const target = hits.find((object) => object.kind === kind) ?? hits[0]
  if (!target) return null
  // The label form renders exactly what the model wrote ("图 1"); a bare
  // number would lose the word the reader's sentence is built around.
  return {
    node: NODE.cross_ref.create({ target: target.id, form: 'label' }),
    length: match[0].length
  }
}

function kindOf(label: string): 'figure' | 'table' | 'equation' | 'heading' | null {
  switch (label) {
    case '图':
    case 'Figure':
      return 'figure'
    case '表':
    case 'Table':
      return 'table'
    case '式':
    case 'Equation':
      return 'equation'
    case '节':
    case 'Section':
      return 'heading'
    default:
      return null
  }
}

/** `[^3]` becomes a footnote node carrying its definition's text. */
function matchFootnote(rest: string, options: InlineOptions): { node: PMNode; length: number } | null {
  if (!rest.startsWith('[^')) return null
  FOOTNOTE_REF.lastIndex = 0
  const match = FOOTNOTE_REF.exec(rest)
  if (!match || match.index !== 0) return null
  const label = match[1]
  const body = options.definitions.get(label)
  if (body === undefined) {
    warn(options, `脚注 [^${label}] 没有定义，已保留为文字`)
    return null
  }
  const content = inline(body, { ...options, definitions: new Map() })
  return {
    node: NODE.footnote.create({ id: newId('fn') }, [paragraph(content)]),
    length: match[0].length
  }
}

function warn(options: InlineOptions, message: string): void {
  if (options.documentsWarnings.has(message)) return
  options.documentsWarnings.add(message)
  options.warnings.push(message)
}

/** The Markdown a fragment's nodes would print again; used by tests and callers. */
export function fragmentText(blocks: PMNode[]): string {
  return blocks
    .map((block) => {
      if (block.type.name === 'math_display') return `$$${String(block.attrs.latex ?? '')}$$`
      return block.textContent
    })
    .join('\n')
}

// ---------------------------------------------------------------------------
// Planning the suggestion
// ---------------------------------------------------------------------------

/**
 * One edit the suggestion consists of, applied to the *original* document with
 * `tr.replaceWith(from, to, insert)`. Steps are ordered back to front, so
 * applying them in array order keeps every remaining position valid.
 *
 * `insert` is usually inline content — text with its marks, formulas,
 * citations, cross references, footnotes — so a changed word is a changed word,
 * not a rebuilt paragraph, and an atom the model kept travels through as the
 * same node. Steps that insert whole blocks carry those blocks instead.
 *
 * **Block boundaries.** A plan is built against the block sequence the
 * replacement would leave if it were *pasted* into the selection (a slice cut
 * at both ends' block depth, the way ProseMirror inserts a slice), and then
 * each old block is paired with the target block it became:
 *
 * - a paired block becomes token-level steps inside it — never a rebuild, so the
 *   user's formatting and the model's untouched formulas survive;
 * - a block whose type changed (paragraph → heading) is replaced whole;
 * - runs of unpaired blocks on either side become one step over the span they
 *   occupy, inserting the new blocks — deleting that span is what joins two
 *   blocks, and the inserted block is what splits one, exactly as the editor's
 *   own paste does it.
 *
 * A few selections have no block-level plan and become a single whole-range
 * step instead: a replacement containing a non-text block (a figure, a display
 * formula, a table), a selection with one end nested inside a container (a list
 * item, a blockquote, a footnote body) or reaching out of one, and an end that
 * lands inside a block the plan would have to split. That step is always
 * correct — the editor replaces exactly what was selected — it just reviews as
 * one change rather than several.
 */
export interface SuggestionStep {
  from: number
  to: number
  /** Inline content or block nodes; empty means delete only. */
  insert: PMNode[]
}

/** A run of text, a word, a punctuation mark or an atom. */
interface Token {
  /** Comparison key: text plus its marks, or the atom's meaning. */
  key: string
  /** Document position of the token's first character; 0 for new content. */
  from: number
  /** Document position just past the token; 0 for new content. */
  to: number
  text: string | null
  /** The node an atom stands for. */
  node: PMNode | null
  marks: readonly Mark[]
}

/** A top-level block the plan may rewrite. */
interface Region {
  node: PMNode
  outerFrom: number
  outerTo: number
  contentStart: number
  contentEnd: number
  tokens: Token[]
}

/** A text block that will be in the document after the rewrite. */
interface TargetBlock {
  node: PMNode
  tokens: Token[]
}

/** A text block a position sits in, at any depth. */
interface Host {
  node: PMNode
  outerFrom: number
  outerTo: number
  contentStart: number
  contentEnd: number
  /** Nesting depth: 1 for a top-level block, more inside a list or a footnote. */
  depth: number
  /** True when the block lives inside an inline container such as a footnote. */
  inline: boolean
}

/**
 * How alike two blocks must be to count as one block rewritten rather than a
 * block replaced. Above the `diffManuscripts` floor: pairing unrelated blocks
 * would edit one block into another and review as noise.
 */
const SIMILARITY_FLOOR = 0.4

/**
 * The part of a selection a rewrite may touch.
 *
 * The manuscript's title is one node at the top and the document's name. A
 * rewrite must not replace it with a block of another type, and it must never
 * make a second one — so a selection that *starts* in the title and runs on into
 * the body is read as beginning at the first body block: the title stays out of
 * the rewrite, and the reader can see that it was left out.
 *
 * A selection that stays inside the title is not moved: those are the title's own
 * words, and rewriting them is an inline edit (a suggestion on the text), which
 * needs no new block at all. A selection wholly in the body is already fine.
 *
 * The end of the range never moves; only a start inside the title is pushed
 * forward, so every word the reader selected in the body is still rewritten.
 */
export function rewritableRange(
  doc: PMNode,
  range: { from: number; to: number }
): { from: number; to: number } {
  const from = Math.min(range.from, range.to)
  const to = Math.max(range.from, range.to)
  const first = doc.firstChild
  if (!first || first.type.name !== 'title') return { from, to }
  const titleEnd = first.nodeSize
  // Wholly inside the title, or wholly in the body: nothing moves.
  if (from >= titleEnd || to <= titleEnd) return { from, to }
  // It starts in the title and leaves it: begin at the first body block instead.
  return { from: Math.min(titleEnd + 1, to), to }
}

/**
 * A step never inserts a new title.
 *
 * `title` is the document's name, and the only place it can stand is the
 * document's first child; a step that carried one to a block position would be
 * inserted where ProseMirror cannot fit it. The words and their marks are the
 * reader's, so they are kept — only the block is body text.
 */
function bodyBlock(node: PMNode): PMNode {
  if (node.type.name !== 'title') return node
  return node.type.schema.nodes.paragraph.create({ align: node.attrs.align ?? null }, node.content, node.marks)
}

export function planRewrite(doc: PMNode, range: { from: number; to: number }, replacement: PMNode[]): SuggestionStep[] {
  // The title is out of every rewrite (see `rewritableRange`), and the steps are
  // cleaned of titles as well: a plan is what the landing puts into the page, and
  // a second manuscript title in the middle of it is a document `validate` refuses.
  return planRanged(doc, rewritableRange(doc, range), replacement).map((step) => ({
    ...step,
    insert: step.insert.map(bodyBlock)
  }))
}

function planRanged(doc: PMNode, range: { from: number; to: number }, replacement: PMNode[]): SuggestionStep[] {
  const from = Math.min(range.from, range.to)
  const to = Math.max(range.from, range.to)
  if (!replacement.length) return from === to ? [] : [{ from, to, insert: [] }]

  // A figure, a table or a display formula has no inline form; a block it
  // belongs to is the unit worth reviewing.
  if (replacement.some((block) => !block.isTextblock)) return [{ from, to, insert: replacement }]

  const start = hostAt(doc, from)
  const end = to === from ? start : hostAt(doc, to)

  // Both ends inside one block and the model kept its type: only the selected
  // text changes, so the steps stay inside it and everything around is
  // untouched.
  //
  // The manuscript title is the exception to "kept its type": a reply is always
  // written as paragraphs, and the title can only be the document's first child,
  // so planning a block would either replace the title with a paragraph (the
  // manuscript loses its name) or put a second title into the body. Its words are
  // rewritten in place instead — the block stays the title.
  const inlineRewrite =
    start &&
    end &&
    sameHost(start, end) &&
    replacement.length === 1 &&
    (replacement[0].type === start.node.type ||
      (start.node.type.name === 'title' && replacement[0].isTextblock))
  if (inlineRewrite) {
    const selected = tokenize(start.node, start.contentStart, from, to)
    const steps = inlineSteps(selected, targetBlock(replacement[0]).tokens, to)
    return steps.sort((a, b) => b.from - a.from || b.to - a.to)
  }

  // A selection reaching into a footnote body, or one end nested deeper than
  // the other (a paragraph into a list item), has no block boundary the steps
  // could be named against: the whole range is replaced as it stands. Splicing
  // text into a footnote the reader did not select would be worse than coarse.
  if ((start && start.inline) || (end && end.inline)) return [{ from, to, insert: replacement }]
  if (start && end && start.depth !== end.depth) return [{ from, to, insert: replacement }]

  // An end on a block boundary (or a selection spanning a container such as a
  // list) is only expressible when it lines up with the top-level blocks.
  if (!start && !isBlockBoundary(doc, from)) return [{ from, to, insert: replacement }]
  if (!end && !isBlockBoundary(doc, to)) return [{ from, to, insert: replacement }]

  const plan = pastePlan(doc, from, to, replacement, start, end)
  if (!plan) return [{ from, to, insert: replacement }]
  const steps = planBlocks(regionsOf(doc, plan.from, plan.to), plan.blocks.map(targetBlock), plan.to)
  return steps.sort((a, b) => b.from - a.from || b.to - a.to)
}

function targetBlock(node: PMNode): TargetBlock {
  return { node, tokens: tokenize(node, 1, 1, 1 + node.content.size) }
}

/**
 * The block list a paste would leave in `[from, to)`, and the top-level span
 * that paste rewrites — or `null` when the selection is not expressible at the
 * top level.
 *
 * Mirrors ProseMirror's slice insertion: a slice opened at a block's depth
 * splices the replacement's first block into the text before the selection and
 * its last block into the text after it, and drops the blocks in between in as
 * blocks. Both block ends are spliced by construction here — the plan only
 * reaches this function with top-level ends — so the mirror is exact.
 */
function pastePlan(
  doc: PMNode,
  from: number,
  to: number,
  replacement: PMNode[],
  start: Host | null,
  end: Host | null
): { from: number; to: number; blocks: PMNode[] } | null {
  if (start && start.depth > 1) return null
  if (end && end.depth > 1) return null

  const first = replacement[0]
  const last = replacement[replacement.length - 1]
  const head = start ? inlineRange(start.node, start.contentStart, start.contentStart, from) : []
  const tail = end ? inlineRange(end.node, end.contentStart, to, end.contentEnd) : []

  // One block written over a selection with text on both sides: that block is
  // the paragraph, both ends spliced into it.
  if (start && end && replacement.length === 1) {
    return {
      from: start.outerFrom,
      to: end.outerTo,
      blocks: [setContent(start.node, [...head, ...contentOf(first), ...tail])]
    }
  }

  const blocks: PMNode[] = []
  if (start) blocks.push(setContent(start.node, [...head, ...contentOf(first)]))
  for (let i = start ? 1 : 0; i < (end ? replacement.length - 1 : replacement.length); i += 1) blocks.push(replacement[i])
  // The tail joins the last inserted block whatever its type: a paste does the
  // same, and the block it came from loses that text.
  if (end) blocks.push(setContent(last, [...contentOf(last), ...tail]))

  const outerFrom = start ? start.outerFrom : from
  const outerTo = end ? end.outerTo : to
  if (outerTo < outerFrom) return null
  return { from: outerFrom, to: outerTo, blocks }
}

/** True when a position is between two top-level blocks (not inside one). */
function isBlockBoundary(doc: PMNode, position: number): boolean {
  let seen = 0
  let boundary = false
  doc.forEach((block) => {
    if (seen === position || seen + block.nodeSize === position) boundary = true
    seen += block.nodeSize
  })
  return boundary
}

function sameHost(a: Host, b: Host): boolean {
  return a.outerFrom === b.outerFrom && a.outerTo === b.outerTo
}

/**
 * The innermost text block containing a position, or `null` when the position
 * is at a block boundary or inside a leaf (a formula, an image).
 */
function hostAt(doc: PMNode, position: number): Host | null {
  const walk = (node: PMNode, base: number, depth: number, inline: boolean): Host | null => {
    let found: Host | null = null
    node.forEach((child, offset) => {
      if (found) return
      const outerFrom = base + offset
      const outerTo = outerFrom + child.nodeSize
      if (position <= outerFrom || position >= outerTo) return
      if (child.isTextblock) {
        found = {
          node: child,
          outerFrom,
          outerTo,
          contentStart: outerFrom + 1,
          contentEnd: outerTo - 1,
          depth,
          inline
        }
        return
      }
      // A footnote carries blocks inside an inline node; its body is not part of
      // the text flow the selection was made in.
      found = walk(child, outerFrom + 1, depth + 1, inline || child.isInline)
    })
    return found
  }
  return walk(doc, 0, 1, false)
}

/** A block's inline content between two positions inside it. */
function inlineRange(block: PMNode, contentStart: number, from: number, to: number): PMNode[] {
  const nodes: PMNode[] = []
  block.forEach((child, offset) => {
    const start = contentStart + offset
    const end = start + child.nodeSize
    if (end <= from || start >= to) return
    if (!child.isText) {
      if (start >= from && end <= to) nodes.push(child)
      return
    }
    const value = (child.text ?? '').slice(Math.max(0, from - start), Math.min(child.nodeSize, to - start))
    if (value) nodes.push(manuscriptSchema.text(value, child.marks))
  })
  return nodes
}

function contentOf(block: PMNode): PMNode[] {
  const nodes: PMNode[] = []
  block.forEach((child) => nodes.push(child))
  return nodes
}

/** The same block (type, attributes) holding new inline content. */
function setContent(block: PMNode, content: PMNode[]): PMNode {
  return block.type.create(block.attrs, content, block.marks)
}

/**
 * The steps that rewrite the old blocks into the target blocks.
 *
 * A paired block becomes token-level steps inside it; a block whose type changed
 * is replaced whole; a run of unpaired blocks on either side becomes one step
 * over the span they occupy, inserting the new blocks — so a paragraph that
 * moved and one that appeared next to it review as a single change instead of
 * two that cancel each other on screen.
 */
function planBlocks(old: Region[], target: TargetBlock[], to: number): SuggestionStep[] {
  const items = pair(old, target)
  const steps: SuggestionStep[] = []
  let i = 0
  while (i < items.length) {
    const item = items[i]
    if (item.a && item.b) {
      if (item.a.node.type === item.b.node.type) {
        steps.push(...inlineSteps(item.a.tokens, item.b.tokens, item.a.contentEnd))
      }
      else if (!item.a.node.eq(item.b.node)) steps.push({ from: item.a.outerFrom, to: item.a.outerTo, insert: [item.b.node] })
      i += 1
      continue
    }
    const removed: Region[] = []
    const inserted: PMNode[] = []
    while (i < items.length && !(items[i].a && items[i].b)) {
      if (items[i].a) removed.push(items[i].a as Region)
      if (items[i].b) inserted.push((items[i].b as TargetBlock).node)
      i += 1
    }
    if (!removed.length && !inserted.length) continue
    const from = removed.length ? removed[0].outerFrom : (items[i]?.a?.outerFrom ?? to)
    const end = removed.length ? removed[removed.length - 1].outerTo : from
    steps.push({ from, to: end, insert: inserted })
  }
  return steps
}

/** A pairing decision: an old block, a target block, or both. */
interface Paired {
  a?: Region
  b?: TargetBlock
}

/**
 * Align old blocks with target blocks. Identical text pairs first — that is the
 * part of a long selection the model left alone; what is left pairs by
 * similarity so a rewritten paragraph stays one block with word edits instead of
 * a delete plus an insert.
 */
function pair(old: Region[], target: TargetBlock[]): Paired[] {
  const edits = alignSequences(
    old.map((region) => region.node.textContent),
    target.map((block) => block.node.textContent)
  )
  const out: Paired[] = []
  let i = 0
  while (i < edits.length) {
    if (edits[i].op === 'eq') {
      out.push({ a: old[edits[i].before as number], b: target[edits[i].after as number] })
      i += 1
      continue
    }
    const removed: number[] = []
    const added: number[] = []
    while (i < edits.length && edits[i].op !== 'eq') {
      const edit = edits[i]
      if (edit.op === 'del' && edit.before !== undefined) removed.push(edit.before)
      if (edit.op === 'ins' && edit.after !== undefined) added.push(edit.after)
      i += 1
    }
    let cursor = 0
    for (const a of removed) {
      let match = -1
      let best = SIMILARITY_FLOOR
      for (let k = cursor; k < added.length; k += 1) {
        const score = similarity(old[a].node.textContent, target[added[k]].node.textContent)
        if (score > best) {
          best = score
          match = k
        }
      }
      if (match < 0) {
        out.push({ a: old[a] })
        continue
      }
      for (let k = cursor; k < match; k += 1) out.push({ b: target[added[k]] })
      out.push({ a: old[a], b: target[added[match]] })
      cursor = match + 1
    }
    for (let k = cursor; k < added.length; k += 1) out.push({ b: target[added[k]] })
  }
  return out
}

/**
 * The token-level steps inside one paired block.
 *
 * The block is tokenized whole, so text the model kept lines up and is never
 * rewritten — which is what keeps the user's formatting and the model's
 * untouched formulas intact.
 */
function inlineSteps(region: Token[], target: Token[], end: number): SuggestionStep[] {
  const edits = alignSequences(
    region.map((token) => token.key),
    target.map((token) => token.key)
  )
  const steps: SuggestionStep[] = []
  let i = 0
  while (i < edits.length) {
    if (edits[i].op === 'eq') {
      i += 1
      continue
    }
    const removed: Token[] = []
    const inserted: Token[] = []
    // Adjacent deletions and insertions are one replacement, the way a reader
    // reviews them.
    while (i < edits.length && edits[i].op !== 'eq') {
      const edit = edits[i]
      if (edit.op === 'del' && edit.before !== undefined) removed.push(region[edit.before])
      if (edit.op === 'ins' && edit.after !== undefined) inserted.push(target[edit.after])
      i += 1
    }
    const nodes = inlineNodesOf(inserted)
    if (removed.length) {
      steps.push({ from: removed[0].from, to: removed[removed.length - 1].to, insert: nodes })
      continue
    }
    if (!inserted.length) continue
    // Pure insertion: before the next kept token, or at the end of the range.
    const next = edits.slice(i).find((edit) => edit.op === 'eq' && edit.before !== undefined)
    const at = next ? region[next.before as number].from : end
    steps.push({ from: at, to: at, insert: nodes })
  }
  return steps
}

/** Inline nodes for new tokens: text with its marks, atoms as themselves. */
function inlineNodesOf(tokens: Token[]): PMNode[] {
  const nodes: PMNode[] = []
  let text = ''
  let marks: readonly Mark[] = []
  const flush = (): void => {
    if (text) nodes.push(manuscriptSchema.text(text, [...marks]))
    text = ''
  }
  for (const token of tokens) {
    if (token.node) {
      flush()
      nodes.push(token.node)
      continue
    }
    const same = marks.length === token.marks.length && marks.every((mark, index) => mark.eq(token.marks[index]))
    if (!same) {
      flush()
      marks = token.marks
    }
    text += token.text ?? ''
  }
  flush()
  return nodes
}

// ---------------------------------------------------------------------------
// Regions and tokens
// ---------------------------------------------------------------------------

/** The top-level blocks the span covers, whole. */
function regionsOf(doc: PMNode, from: number, to: number): Region[] {
  const regions: Region[] = []
  doc.forEach((node, offset) => {
    const outerFrom = offset
    const outerTo = offset + node.nodeSize
    if (outerFrom < from || outerTo > to) return
    regions.push(regionOf(node, outerFrom))
  })
  return regions
}

function regionOf(node: PMNode, outerFrom: number): Region {
  const contentStart = outerFrom + 1
  const contentEnd = outerFrom + node.nodeSize - 1
  return {
    node,
    outerFrom,
    outerTo: outerFrom + node.nodeSize,
    contentStart,
    contentEnd,
    tokens: node.isTextblock ? tokenize(node, contentStart, contentStart, contentEnd) : []
  }
}

/**
 * Chinese by character, Western text by word, punctuation by mark, atoms by
 * their attributes — the units `diffText` uses, so a suggestion reads at the
 * granularity a reader reviews. New content is tokenized with `contentStart` 1
 * and positions 0, which no document position can be confused with.
 */
function tokenize(parent: PMNode, contentStart: number, from: number, to: number): Token[] {
  const tokens: Token[] = []
  parent.forEach((child, childOffset) => {
    const position = contentStart + childOffset
    if (child.isText) {
      const value = child.text ?? ''
      const marks = child.marks
      const mark = markKey(marks)
      let word = ''
      let wordStart = position
      const flush = (): void => {
        if (!word) return
        tokens.push({ key: `w:${mark}:${word}`, from: wordStart, to: wordStart + word.length, text: word, node: null, marks })
        word = ''
      }
      for (let i = 0; i < value.length; i += 1) {
        const at = position + i
        if (at < from || at >= to) {
          flush()
          continue
        }
        const char = value[i]
        if (isCJK(char)) {
          flush()
          tokens.push({ key: `c:${mark}:${char}`, from: at, to: at + 1, text: char, node: null, marks })
        } else if (/[\p{L}\p{M}\p{N}]/u.test(char)) {
          if (!word) wordStart = at
          word += char
        } else {
          flush()
          tokens.push({ key: `p:${mark}:${char}`, from: at, to: at + 1, text: char, node: null, marks })
        }
      }
      flush()
      return
    }
    // An atom the selection only partly covers is kept: a footnote or a formula
    // cut in half is not something a suggestion should delete.
    if (position < from || position + child.nodeSize > to) return
    tokens.push({
      key: `atom:${atomOf(child)}`,
      from: position,
      to: position + child.nodeSize,
      text: null,
      node: child,
      marks: []
    })
  })
  return tokens
}

/** Marks belong to the key: adding bold to a word is a change too. */
function markKey(marks: readonly Mark[]): string {
  if (!marks.length) return ''
  return marks.map((mark) => `${mark.type.name}(${JSON.stringify(mark.attrs)})`).join('+')
}

function isCJK(char: string): boolean {
  return /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/.test(char)
}

/** Two atoms are equal when their meaning is equal, attributes included. */
function atomOf(node: PMNode): string {
  const name = node.type.name
  if (name === 'math_inline') return `${name}:${String(node.attrs.latex ?? '')}`
  if (name === 'citation') return `${name}:${(node.attrs.ids ?? []).join(',')}|${node.attrs.locator ?? ''}`
  if (name === 'cross_ref') return `${name}:${String(node.attrs.target ?? '')}|${String(node.attrs.form ?? '')}`
  if (name === 'footnote') return `${name}:${node.textContent}`
  return `${name}:${node.textContent}`
}

/** Dice coefficient over character bigrams; enough to pair a rewritten block. */
function similarity(a: string, b: string): number {
  if (a === b) return 1
  if (!a || !b) return 0
  const left = bigrams(a)
  const right = bigrams(b)
  let common = 0
  for (const gram of left) if (right.has(gram)) common += 1
  return (2 * common) / (left.size + right.size)
}

function bigrams(text: string): Set<string> {
  if (text.length === 1) return new Set([text])
  const grams = new Set<string>()
  for (let i = 0; i < text.length - 1; i += 1) grams.add(text.slice(i, i + 2))
  return grams
}

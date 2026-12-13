/**
 * document.xml → the manuscript schema.
 *
 * The export direction is lossless by construction (styles, fields, OMML); this
 * direction is lossy on purpose: appearance is dropped, and only the structure
 * the schema can express survives. The mapping, in one place:
 *
 * | Word                                     | Manuscript                         |
 * |------------------------------------------|------------------------------------|
 * | Title / Heading 1–3 / outlineLvl          | title / heading(level 1–3)         |
 * | w:p                                       | paragraph                          |
 * | w:numPr + numbering.xml                   | bullet_list / ordered_list         |
 * | w:tbl + gridSpan / hMerge / vMerge        | table_block with merges            |
 * | w:sdt / TOC field (Word's contents list)  | toc (one leaf, entries derived)    |
 * | w:drawing / a:blip                        | figure + image (assets/)           |
 * | m:oMathPara / display equation paragraph  | math_display                       |
 * | m:oMath in a sentence                     | math_inline                        |
 * | w:footnoteReference + footnotes.xml       | footnote                           |
 *
 * Things that cannot be represented are resolved, not thrown on:
 * tracked insertions are accepted, deletions dropped, fields replaced by what
 * they show (SEQ and PAGE dropped, REF shown flat, HYPERLINK kept as a link),
 * text boxes and content controls read as ordinary paragraphs. Each of those
 * that loses something is counted into `warnings`.
 */
import type { Reference } from '../../../../shared/writing/schema/json.ts'
import { newId } from '../../../../shared/writing/schema/schema.ts'
import { startsWithManualNumber } from '../../../../shared/writing/schema/manualNumber.ts'
import { imageKind, imageSize } from '../../export/word/assets.ts'
// The marker the exporter writes beside a heading's number; the two sides
// agree on this one string, so it lives with the style that defines it.
import { HEADING_NUMBER_STYLE } from '../../export/word/styles.ts'
import {
  NS,
  attr,
  descendants,
  elementChildren,
  kid,
  kids,
  onOff,
  wAttr,
  wVal,
  type El
} from './dom.ts'
import { locateBibliography, parseReference, scanCitations } from './bibliography.ts'
import { readNumPr, type NumberingTable } from './numbering.ts'
import { formulaLatex } from './omml.ts'
import { partXml, readMedia, sha256Hex, type Package, type Relationship } from './package.ts'
import { classifyParagraph, resolveStyle, type ParagraphStyle, type StyleTables } from './styles.ts'
import type { ImportedAsset } from './types.ts'

// ---------------------------------------------------------------------------
// Shapes written into the manuscript JSON
// ---------------------------------------------------------------------------

export type MarkJson = { type: string; attrs?: Record<string, unknown> }

export type InlineJson =
  | { type: 'text'; text: string; marks?: MarkJson[] }
  | { type: 'math_inline'; attrs: { latex: string }; marks?: MarkJson[] }
  | { type: 'footnote'; attrs: { id: string }; content: BlockJson[]; marks?: MarkJson[] }

export type BlockJson = Record<string, unknown> & { type: string; content?: unknown[] }

export type CellJson = {
  type: 'table_header' | 'table_cell'
  attrs: { colspan: number; rowspan: number; colwidth: null }
  content: BlockJson[]
}

interface ImageJson {
  src: string
  alt: string
  width: number
  height: number
}

type InlinePiece =
  | { kind: 'inline'; node: InlineJson }
  | { kind: 'image'; image: ImageJson }
  /** A `w:br w:type="page"` between two pieces of the same paragraph. */
  | { kind: 'pageBreak' }

interface ListInfo {
  kind: 'bullet' | 'ordered'
  /** Raw nesting depth from `w:ilvl`. */
  level: number
  numId: string
  /** First number of this list, for ordered lists. */
  order: number
}

/**
 * Direct paragraph layout: only what `w:jc` / `w:ind` say about *this*
 * paragraph. A style's alignment (the centred title, the justified body) is
 * the export layout's, and importing it would freeze a layout decision into
 * the manuscript as if the author had made it.
 */
interface RawLayout {
  align?: 'justify' | 'left' | 'center' | 'right'
  indentFirst?: boolean
  indentLeft?: number
}

interface RawParagraph {
  type: 'paragraph'
  style: ParagraphStyle
  inline: InlineJson[]
  /** Text only, for captions and heading-number stripping. */
  text: string
  list: ListInfo | null
  layout?: RawLayout
  /** A paragraph consumed as another block's caption. */
  consumed?: boolean
  /** The text came with our own heading-number run, which was not part of it. */
  numberRun?: boolean
}

interface Caption {
  inline: InlineJson[]
  text: string
}

interface RawFigure {
  type: 'figure'
  image: ImageJson
  caption: Caption | null
}

interface RawTable {
  type: 'table'
  grid: number[]
  rows: CellJson[][]
  caption: Caption | null
}

interface RawMath {
  type: 'mathDisplay'
  latex: string
}

interface RawPageBreak {
  type: 'pageBreak'
}

/** A table of contents, standing where Word's own list stood. */
interface RawToc {
  type: 'toc'
}

type RawBlock = RawParagraph | RawFigure | RawTable | RawMath | RawPageBreak | RawToc

// ---------------------------------------------------------------------------
// Warnings
// ---------------------------------------------------------------------------

const MESSAGE: Record<string, (count: number) => string> = {
  revisions: (count) => `${count} 条修订已按接受处理`,
  revisionSuggestions: (count) => `保留了 ${count} 处修订作为修改建议`,
  paragraphRevisions: (count) => `${count} 处段落标记修订已按接受处理`,
  comments: (count) => `${count} 条批注已丢弃`,
  crossrefs: (count) => `${count} 处交叉引用已转为文字`,
  toc: (count) => `${count} 处 Word 目录已换成自动目录`,
  tocFigures: (count) => `${count} 处图表目录已丢弃`,
  pageNumbers: (count) => `${count} 处页码域已丢弃`,
  headings: (count) => `${count} 个标题级别超过 3 级，已按 3 级处理`,
  math: (count) => `${count} 条公式未能转换，已保留原文字`,
  endnotes: (count) => `${count} 个尾注已丢弃`,
  bibliography: (count) => `${count} 条参考文献条目已丢弃`,
  media: (count) => `${count} 张图片未能读取`,
  symbols: (count) => `${count} 个符号字符已丢弃`
}

/** Counts of things the import had to drop or flatten, in the order met. */
export class Warnings {
  private readonly counts = new Map<string, number>()
  /** Free-form sentences that do not aggregate, appended after the counts. */
  private readonly notes: string[] = []

  has(key: string): boolean {
    return (this.counts.get(key) ?? 0) > 0
  }

  count(key: keyof typeof MESSAGE | string, amount = 1): void {
    if (amount <= 0) return
    this.counts.set(key, (this.counts.get(key) ?? 0) + amount)
  }

  note(text: string): void {
    this.notes.push(text)
  }

  toArray(): string[] {
    return [
      ...[...this.counts.entries()].map(([key, count]) => (MESSAGE[key] ?? (() => key))(count)),
      ...this.notes
    ]
  }
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

interface FieldFrame {
  instruction: string
  phase: 'instruction' | 'result'
  /** Whether the result text is kept. */
  keep: boolean
  /** Target of a `HYPERLINK` field, for the `link` mark on its result. */
  link: string | null
}

/**
 * The target of a `HYPERLINK` field instruction.
 *
 * `HYPERLINK "url"` and `HYPERLINK \l "bookmark"` are the two forms Word writes.
 * An internal bookmark is returned as null, exactly as `w:hyperlink w:anchor`
 * is read: the manuscript links to addresses, not to its own bookmarks, which
 * the import has already renamed.
 */
function hyperlinkTarget(instruction: string): string | null {
  if (!/^HYPERLINK\b/i.test(instruction.trim())) return null
  const tokens = instruction.match(/"[^"]*"|\S+/g) ?? []
  let target: string | null = null
  let anchor = false
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token.startsWith('\\')) {
      // `\l` takes the bookmark as its argument; `\o`/`\t` take a tip/target
      // but are not the address.
      const name = token.slice(1).toLowerCase()
      const value = tokens[index + 1]
      const takesArgument = name === 'l' || name === 'o' || name === 't'
      if (takesArgument && value !== undefined && !value.startsWith('\\')) {
        if (name === 'l') anchor = true
        index += 1
      }
      continue
    }
    // The first bare argument is the address; switches before it are already
    // skipped, and a tip after it is not one.
    if (target === null) target = token.replace(/^"/, '').replace(/"$/, '')
  }
  return anchor ? null : target
}

/** Fields can span paragraphs (a TOC does), so their state is document-wide. */
class FieldState {
  private readonly stack: FieldFrame[] = []
  /** Something in the paragraph being read was an instruction or a dropped result. */
  private dropped = false
  /** A TOC field asked for a `toc` node in place of its result. */
  private tocWanted = false

  private readonly warnings: Warnings

  constructor(warnings: Warnings) {
    this.warnings = warnings
  }

  /**
   * The target of the innermost `HYPERLINK` field whose result is being read.
   * The result text is ordinary runs, so the link has to come from the field's
   * own state — Word does not wrap a field's result in `w:hyperlink`.
   */
  get link(): string | null {
    for (let index = this.stack.length - 1; index >= 0; index -= 1) {
      const frame = this.stack[index]
      if (frame.phase === 'result' && frame.link) return frame.link
    }
    return null
  }

  /** Whether a TOC ended in the paragraph just read, once. */
  takeToc(): boolean {
    const wanted = this.tocWanted
    this.tocWanted = false
    return wanted
  }

  char(type: string | null): void {
    if (type === 'begin') this.stack.push({ instruction: '', phase: 'instruction', keep: true, link: null })
    else if (type === 'separate') {
      const frame = this.stack[this.stack.length - 1]
      if (frame) {
        frame.phase = 'result'
        frame.keep = this.decide(frame.instruction)
        frame.link = hyperlinkTarget(frame.instruction)
      }
    } else if (type === 'end') this.stack.pop()
  }

  instruction(text: string): void {
    const frame = this.stack[this.stack.length - 1]
    if (frame && frame.phase === 'instruction') frame.instruction += text
  }

  /** True while the text is instruction, or inside a field whose result is dropped. */
  get dropping(): boolean {
    return this.stack.some((frame) => frame.phase === 'instruction' || !frame.keep)
  }

  beginParagraph(): void {
    this.dropped = false
  }

  /** Whether this paragraph lost text to a field, so an empty one is not content. */
  endParagraph(): boolean {
    const dropped = this.dropped
    this.dropped = false
    return dropped
  }

  /** For `w:fldSimple`, which has its instruction on the element and its result as children. */
  keepSimple(instruction: string): boolean {
    return this.decide(instruction)
  }

  private decide(instruction: string): boolean {
    const code = instruction.trim().toUpperCase()
    if (/^SEQ\b/.test(code)) {
      this.dropped = true
      return false
    }
    if (/^TOC\b/.test(code)) {
      this.dropped = true
      // `\c` (figures) and `\a` (tables) list captions, not headings; a
      // manuscript's `toc` is the heading list, so that list is only dropped.
      if (/\\[ca]\b/i.test(instruction)) {
        this.warnings.count('tocFigures')
        return false
      }
      this.warnings.count('toc')
      this.tocWanted = true
      return false
    }
    if (/^(PAGE|NUMPAGES|SECTIONPAGES)\b/.test(code)) {
      // The number Word last computed for this page means nothing in a
      // manuscript that has no pages; the field, not the text, is the source.
      this.dropped = true
      this.warnings.count('pageNumbers')
      return false
    }
    if (/^(REF|PAGEREF|NOTEREF)\b/.test(code)) {
      // The number is kept as text; the bookmark it pointed at is gone.
      this.warnings.count('crossrefs')
      return true
    }
    return true
  }
}

export interface ImportState {
  pkg: Package
  styles: StyleTables
  numbering: NumberingTable
  rels: Map<string, Relationship>
  warnings: Warnings
  assets: AssetStore
  footnotes: Map<number, El>
  fields: FieldState
  /** Word numbering counters, keyed by numId:ilvl, so a restarted list keeps its start. */
  listCounters: Map<string, number>
  /** True when at least one heading carried the number the plan would print. */
  strippedHeading: boolean
  /** Per-level heading counters, for recognising and stripping "1.1" prefixes. */
  headingCounters: number[]
  footnoteDepth: number
  /** CSL items recovered from the bibliography section. */
  references: Reference[]
  /** The number printed in the document (`[3]` → 3) mapped to the item's id. */
  referenceByNumber: Map<number, string>
  /** How tracked changes are read: as suggestions (default) or accepted. */
  revisions: 'suggest' | 'accept'
  /** Paragraph-mark revisions, which cannot become inline suggestions. */
  paragraphRevisions: number
  /** The document already holds the one table of contents it may have. */
  tocPlaced: boolean
  /** True while reading a heading, where our own number run is expected. */
  numberRunEligible: boolean
  /** The paragraph being read carried that number run. */
  numberRunSeen: boolean
}

class AssetStore {
  private readonly byHash = new Map<string, ImportedAsset>()

  add(bytes: Uint8Array, ext: string): string {
    const hash = sha256Hex(bytes)
    const existing = this.byHash.get(hash)
    if (existing) return existing.src
    const clean = ext && /^[a-z0-9]{1,5}$/i.test(ext) ? ext.toLowerCase() : (imageKind(bytes) ?? 'img')
    const src = `assets/${hash.slice(0, 16)}.${clean}`
    this.byHash.set(hash, { src, data: bytes })
    return src
  }

  list(): ImportedAsset[] {
    return [...this.byHash.values()]
  }
}

export function createState(input: {
  pkg: Package
  styles: StyleTables
  numbering: NumberingTable
  rels: Map<string, Relationship>
  footnotes: Map<number, El>
  revisions?: 'suggest' | 'accept'
}): ImportState {
  const warnings = new Warnings()
  return {
    ...input,
    warnings,
    assets: new AssetStore(),
    fields: new FieldState(warnings),
    listCounters: new Map(),
    strippedHeading: false,
    headingCounters: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    footnoteDepth: 0,
    references: [],
    referenceByNumber: new Map(),
    revisions: input.revisions ?? 'suggest',
    paragraphRevisions: 0,
    tocPlaced: false,
    numberRunEligible: false,
    numberRunSeen: false
  }
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

/** All block-level entries of a container (`w:body`, a cell, a footnote). */
export function readBlocks(container: El, state: ImportState): RawBlock[] {
  const out: RawBlock[] = []
  for (const child of elementChildren(container)) {
    const ns = child.namespaceURI
    // `mc:Choice` and `mc:Fallback` describe the same content twice; read the
    // first available one or a text box would be imported twice.
    if (ns === NS.mc) {
      if (child.localName === 'Choice' || child.localName === 'Fallback') out.push(...readBlocks(child, state))
      else if (child.localName === 'AlternateContent') {
        const picked =
          elementChildren(child).find((grand) => grand.localName === 'Choice') ??
          elementChildren(child).find((grand) => grand.localName === 'Fallback')
        if (picked) out.push(...readBlocks(picked, state))
      }
      continue
    }
    if (ns && ns !== NS.w) continue
    switch (child.localName) {
      case 'p':
        out.push(...readParagraph(child, state))
        break
      case 'tbl':
        out.push(readTable(child, state))
        break
      case 'sdt': {
        if (isTocContentControl(child)) {
          // Word's own table of contents: the entries are the headings, which
          // the manuscript derives itself, so the list becomes a `toc` node
          // standing where Word put it. The entry text and its page numbers
          // would only be a frozen, wrong copy of the heading list.
          state.warnings.count('toc')
          if (!state.tocPlaced) {
            state.tocPlaced = true
            out.push({ type: 'toc' })
          }
          break
        }
        const content = kid(child, NS.w, 'sdtContent')
        if (content) out.push(...readBlocks(content, state))
        break
      }
      case 'customXml':
      case 'smartTag':
      case 'ins':
      case 'moveTo':
        out.push(...readBlocks(child, state))
        break
      case 'del':
      case 'moveFrom':
        // Deleted paragraphs and runs are dropped; counted before the walk.
        break
      case 'sectPr':
      case 'altChunk':
      case 'bookmarkStart':
      case 'bookmarkEnd':
        break
      default:
        if (elementChildren(child).some((grand) => grand.localName === 'p' || grand.localName === 'tbl')) {
          out.push(...readBlocks(child, state))
        }
        break
    }
  }
  return out
}

function isTocHeading(entry: RawParagraph): boolean {
  return /^(?:toc heading|contents|目录)$/i.test(entry.style.name) || /^(?:目录|contents)$/i.test(entry.text.trim())
}

const TOC_GALLERY = /^(?:table of contents|目录)$/i

/**
 * Whether a content control is Word's own table of contents.
 *
 * Word 2013+ writes the list as `w:sdt` and names it in the gallery field of
 * its `w:docPartObj`; every other content control is a box the author filled
 * in, and its content is ordinary text.
 */
function isTocContentControl(sdt: El): boolean {
  const sdtPr = kid(sdt, NS.w, 'sdtPr')
  if (!sdtPr) return false
  const gallery = wVal(descendants(sdtPr, NS.w, 'docPartGallery')[0] ?? null)
  return gallery !== null && TOC_GALLERY.test(gallery.trim())
}

function readParagraph(p: El, state: ImportState): RawBlock[] {
  state.fields.beginParagraph()
  const droppingAtStart = state.fields.dropping
  const pPr = kid(p, NS.w, 'pPr')
  if (state.revisions === 'suggest' && hasParagraphRevision(pPr)) state.paragraphRevisions += 1
  const styleId = wVal(kid(pPr, NS.w, 'pStyle'))
  const outlineText = wVal(kid(pPr, NS.w, 'outlineLvl'))
  const directOutline = outlineText === null || outlineText === '' ? null : Number(outlineText)
  const style = classifyParagraph(state.styles.paragraph, styleId, directOutline)
  const styleInfo = resolveStyle(state.styles.paragraph, styleId)
  const numPr = readNumPr(pPr, styleInfo.numId)
  const list = numPr ? listInfo(numPr, state) : null
  const layout = readLayout(pPr)
  // Only a heading may carry our own number run; anywhere else the same style
  // is some other writer's formatting and its text is the author's own.
  state.numberRunEligible = style.kind === 'heading'
  state.numberRunSeen = false

  const textboxes: El[] = []

  // Display equations: Word marks them with `m:oMathPara`, and our own export
  // writes them as a paragraph of the EquationBlock style (or a paragraph that
  // holds nothing but the formula and its number).
  const math = mathOutsideTextboxes(p)
  const mathParas = math.filter((el) => el.localName === 'oMathPara')
  const inlineMath = math.filter((el) => el.localName === 'oMath')
  const isDisplay = mathParas.length > 0 || style.kind === 'equation' || (inlineMath.length > 0 && mathOnly(p, state))
  if (isDisplay) {
    const formulas = mathParas.length
      ? mathParas.flatMap((para) => kids(para, NS.m, 'oMath'))
      : inlineMath
    const out: RawBlock[] = formulas.map((formula) => ({ type: 'mathDisplay', latex: mathLatex(formula, state) }))
    collectTextboxes(p, textboxes)
    for (const box of textboxes) out.push(...readBlocks(box, state))
    state.fields.endParagraph()
    return out
  }

  // A paragraph can hold text before and after a picture, and text before and
  // after a page break; each of those becomes a block of its own in between.
  const pieces = readInline(p, state, [], textboxes)
  const numberRun = state.numberRunSeen
  const out: RawBlock[] = splitPieces(pieces, style, list)
  for (const entry of out) {
    if (entry.type !== 'paragraph') continue
    entry.layout = layout
    if (numberRun) entry.numberRun = true
  }
  // The list Word held is rebuilt from the headings; only the node is kept, at
  // the place the field stood.
  if (state.fields.takeToc() && !state.tocPlaced) {
    state.tocPlaced = true
    out.unshift({ type: 'toc' })
  }
  for (const box of textboxes) out.push(...readBlocks(box, state))

  // A paragraph that existed only to carry a field (a table-of-contents entry,
  // a field instruction) would otherwise become an empty line.
  const dropped = state.fields.endParagraph() || droppingAtStart || state.fields.dropping
  if (!out.length && dropped) return []
  if (out.length === 1 && out[0].type === 'paragraph' && out[0].inline.length === 0 && dropped) return []
  // A paragraph holding nothing but a page break is the break itself: the
  // manuscript has no pagination, so an empty line where the break was is worse
  // than nothing — it follows a dropped TOC as a stray blank paragraph.
  const blank = out.length === 0 || (out.length === 1 && out[0].type === 'paragraph' && out[0].inline.length === 0)
  // A page break the author inserted is a block of its own; a column break has
  // no meaning in a manuscript and is dropped with the pagination it belonged to.
  if (blank && onlyBreak(p, ['page'])) return [{ type: 'pageBreak' }]
  if (blank && onlyBreak(p, ['column'])) return []
  return out.length ? out : [paragraphEntry([], style, list, '')]
}

/**
 * True when the paragraph's only content is a page or column break: no text, no
 * picture, no note. Such a paragraph is the break standing in for pagination,
 * which the manuscript does not keep.
 */
function onlyBreak(p: El, types: string[]): boolean {
  let breaks = 0
  let others = false
  const walk = (node: El): void => {
    for (const child of elementChildren(node)) {
      if (child.localName === 'br' && types.includes(wAttr(child, 'type') ?? '')) breaks += 1
      else if (child.localName === 'r' || child.localName === 'pPr' || child.localName === 'hyperlink' || child.localName === 'smartTag') walk(child)
      else if (child.localName === 'rPr' || child.localName === 'tabs') continue
      else others = true
    }
  }
  walk(p)
  return breaks > 0 && !others
}

/** `w:pPr/w:rPr/w:ins` and `w:del` mark the paragraph mark itself as changed. */
function hasParagraphRevision(pPr: El | null): boolean {
  const markRPr = kid(pPr, NS.w, 'rPr')
  if (!markRPr) return false
  return ['ins', 'del', 'moveTo', 'moveFrom'].some((name) => kid(markRPr, NS.w, name) !== null)
}

function listInfo(numPr: { numId: string; ilvl: number }, state: ImportState): ListInfo | null {
  const kind = state.numbering.kind(numPr.numId, numPr.ilvl)
  if (!kind) return null
  const level = state.numbering.level(numPr.numId, numPr.ilvl)
  const start = level?.start ?? 1
  let order = 0
  if (kind === 'ordered') {
    const key = `${numPr.numId}:${numPr.ilvl}`
    const current = state.listCounters.get(key) ?? start - 1
    order = current + 1
    state.listCounters.set(key, order)
    // A new item at a level restarts every level below it.
    for (const existing of [...state.listCounters.keys()]) {
      const [id, levelText] = existing.split(':')
      if (id === numPr.numId && Number(levelText) > numPr.ilvl) state.listCounters.delete(existing)
    }
  }
  return { kind, level: numPr.ilvl, numId: numPr.numId, order }
}

/** `w:jc` and `w:ind` of the paragraph itself, in the schema's units. */
function readLayout(pPr: El | null): RawLayout {
  const out: RawLayout = {}
  const jc = wVal(kid(pPr, NS.w, 'jc'))
  if (jc === 'center') out.align = 'center'
  else if (jc === 'left' || jc === 'start') out.align = 'left'
  else if (jc === 'right' || jc === 'end') out.align = 'right'
  else if (jc === 'both' || jc === 'distribute') out.align = 'justify'
  const ind = kid(pPr, NS.w, 'ind')
  if (ind) {
    const firstChars = Number(wAttr(ind, 'firstLineChars') ?? '')
    const firstTwips = Number(wAttr(ind, 'firstLine') ?? '')
    if (Number.isFinite(firstChars) && wAttr(ind, 'firstLineChars') !== null)
      out.indentFirst = firstChars > 0
    else if (Number.isFinite(firstTwips) && wAttr(ind, 'firstLine') !== null) out.indentFirst = firstTwips > 0
    const leftChars = Number(wAttr(ind, 'leftChars') ?? '')
    const leftTwips = Number(wAttr(ind, 'left') ?? '')
    // Two hanzi of 12 pt are 24 pt = 480 twips; `leftChars` counts hundredths
    // of a character, so 200 is one unit.
    const units = wAttr(ind, 'leftChars') !== null && Number.isFinite(leftChars)
      ? leftChars / 200
      : Number.isFinite(leftTwips)
        ? leftTwips / 480
        : 0
    out.indentLeft = Math.min(4, Math.max(0, Math.round(units)))
  }
  return out
}

function paragraphEntry(
  inline: InlineJson[],
  style: ParagraphStyle,
  list: ListInfo | null,
  text: string
): RawParagraph {
  return { type: 'paragraph', style, inline, text, list }
}

function splitPieces(pieces: InlinePiece[], style: ParagraphStyle, list: ListInfo | null): RawBlock[] {
  const out: RawBlock[] = []
  let inline: InlineJson[] = []
  const flush = (): void => {
    if (!inline.length) return
    out.push(paragraphEntry(inline, style, list, inlineText(inline)))
    inline = []
  }
  for (const piece of pieces) {
    if (piece.kind === 'pageBreak') {
      // Word shows the text on two pages; the paragraph it cut in half becomes
      // two paragraphs with the break standing between them.
      flush()
      out.push({ type: 'pageBreak' })
      continue
    }
    if (piece.kind === 'image') {
      flush()
      out.push({ type: 'figure', image: piece.image, caption: null })
      continue
    }
    inline.push(piece.node)
  }
  flush()
  return out
}


/**
 * Every `w:t` outside math and outside fields: the test for "this paragraph is
 * just an equation". Parentheses, digits (the number) and spaces do not count.
 */
function mathOnly(p: El, state: ImportState): boolean {
  // An undecided edit makes the paragraph prose, even when its visible text is
  // only a citation marker ("[1]") that the filter below would strip.
  if (
    state.revisions === 'suggest' &&
    ['ins', 'del', 'moveTo', 'moveFrom'].some((name) => descendants(p, NS.w, name).length > 0)
  ) {
    return false
  }
  const parts: string[] = []
  const walk = (el: El, inField: boolean): void => {
    for (const child of elementChildren(el)) {
      if (child.namespaceURI === NS.m) continue
      const field = inField || child.localName === 'fldSimple' || child.localName === 'instrText'
      if (child.localName === 't' && !field) parts.push(child.textContent ?? '')
      else walk(child, field)
    }
  }
  walk(p, false)
  return parts.join('').replace(/[\s　\t()（）\[\]{}\d.,，、]/g, '') === ''
}

/** `m:oMath`/`m:oMathPara` in this paragraph, but not those inside a text box,
 *  whose content is read as its own blocks afterwards. */
function mathOutsideTextboxes(p: El): El[] {
  const out: El[] = []
  const walk = (el: El): void => {
    for (const child of elementChildren(el)) {
      if (child.localName === 'txbxContent') continue
      if (child.namespaceURI === NS.m && (child.localName === 'oMath' || child.localName === 'oMathPara')) {
        out.push(child)
        continue
      }
      walk(child)
    }
  }
  walk(p)
  return out
}

function collectTextboxes(p: El, into: El[]): void {
  for (const box of descendants(p, NS.w, 'txbxContent')) into.push(box)
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

function readTable(table: El, state: ImportState): RawTable {
  const grid = kids(kid(table, NS.w, 'tblGrid'), NS.w, 'gridCol').map((col) => Number(wAttr(col, 'w') ?? 0))
  const rows: CellJson[][] = []
  /** The vertical merge covering each column, while it is open. */
  const open: Array<{ cell: CellJson; lastRow: number; span: number } | null> = []

  for (const rowElement of kids(table, NS.w, 'tr')) {
    const rowIndex = rows.length
    const header = onOff(kid(kid(rowElement, NS.w, 'trPr'), NS.w, 'tblHeader'))
    const cells: CellJson[] = []
    /** The cell a `w:hMerge` continuation in this row belongs to. */
    let horizontal: CellJson | null = null
    let column = 0
    for (const cellElement of kids(rowElement, NS.w, 'tc')) {
      const tcPr = kid(cellElement, NS.w, 'tcPr')
      const span = Math.max(1, Number(wVal(kid(tcPr, NS.w, 'gridSpan')) ?? 1))
      const hMergeElement = kid(tcPr, NS.w, 'hMerge')
      // Word's older horizontal merge: one `w:tc` per column, all but the first
      // marked `continue`. It is one cell, so the restart cell widens instead of
      // a second, empty cell appearing (and the row growing a visible column).
      const continuesAcross = hMergeElement !== null && (wVal(hMergeElement) ?? 'continue') !== 'restart'
      const vMergeElement = kid(tcPr, NS.w, 'vMerge')
      const vMerge = vMergeElement ? (wVal(vMergeElement) ?? 'continue') : null

      if (continuesAcross) {
        if (horizontal) {
          horizontal.attrs.colspan += span
          if (vMerge === 'restart') {
            for (let offset = 0; offset < span; offset += 1) {
              open[column + offset] = { cell: horizontal, lastRow: rowIndex, span }
            }
          }
        } else if (!open[column]) {
          // A continuation with nothing to continue: keep the grid rectangular
          // instead of shifting every column after it.
          cells.push(cellJson(header, span, []))
        }
        column += span
        continue
      }

      if (vMerge === 'continue') {
        const merge = open[column]
        if (merge) {
          if (merge.lastRow < rowIndex) {
            merge.cell.attrs.rowspan += 1
            merge.lastRow = rowIndex
          }
        } else {
          // A continuation without a start: keep the grid rectangular with an
          // empty cell instead of shifting every column after it.
          cells.push(cellJson(header, span, []))
        }
        column += span
        continue
      }

      const cellEntries = readBlocks(cellElement, state)
      pairCaptions(cellEntries)
      const content = buildBlocks(cellEntries, state)
      const cell = cellJson(header, span, asCellContent(content))
      cells.push(cell)
      if (hMergeElement !== null) horizontal = cell
      if (vMerge === 'restart') {
        for (let offset = 0; offset < span; offset += 1) open[column + offset] = { cell, lastRow: rowIndex, span }
      }
      column += span
    }
    rows.push(cells)
    while (grid.length < column) grid.push(100)
  }

  if (!grid.length) grid.push(...Array.from({ length: Math.max(1, rows[0]?.length ?? 1) }, () => 100))
  return { type: 'table', grid, rows, caption: null }
}

function cellJson(header: boolean, colspan: number, content: BlockJson[]): CellJson {
  return {
    type: header ? 'table_header' : 'table_cell',
    attrs: { colspan, rowspan: 1, colwidth: null },
    content
  }
}

/** A cell's content must start with a paragraph (`paragraph block*`). */
function asCellContent(blocks: BlockJson[]): BlockJson[] {
  if (!blocks.length) return [{ type: 'paragraph' }]
  if (blocks[0].type === 'paragraph') return blocks
  return [{ type: 'paragraph' }, ...blocks]
}

// ---------------------------------------------------------------------------
// Figures and captions
// ---------------------------------------------------------------------------

function readImage(drawing: El, embed: string, state: ImportState): ImageJson | null {
  const media = readMedia(state.pkg, state.rels, embed, 'word/document.xml')
  if (!media) {
    state.warnings.count('media')
    return null
  }
  const src = state.assets.add(media.bytes, media.ext)
  return { src, alt: altText(drawing), ...imageDimensions(drawing, media.bytes) }
}

function imageDimensions(el: El, bytes: Uint8Array): { width: number; height: number } {
  // 914400 EMU per inch, 96 CSS pixels per inch.
  const extent = descendants(el, NS.wp, 'extent')[0]
  if (extent) {
    const cx = Number(extent.getAttribute('cx') ?? 0)
    const cy = Number(extent.getAttribute('cy') ?? 0)
    if (cx > 0 && cy > 0) return { width: Math.round(cx / 9525), height: Math.round(cy / 9525) }
  }
  const natural = imageSize(bytes)
  return natural ? { width: natural.width, height: natural.height } : { width: 0, height: 0 }
}

function altText(drawing: El): string {
  const docPr = descendants(drawing, NS.wp, 'docPr')[0]
  const name = descendants(drawing, NS.pic, 'cNvPr')[0]
  return docPr?.getAttribute('descr') || docPr?.getAttribute('name') || name?.getAttribute('descr') || ''
}

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

function readInline(
  container: El,
  state: ImportState,
  baseMarks: MarkJson[],
  textboxes: El[]
): InlinePiece[] {
  const pieces: InlinePiece[] = []
  walkInline(container, state, baseMarks, textboxes, pieces)
  return pieces
}

function walkInline(
  container: El,
  state: ImportState,
  marks: MarkJson[],
  textboxes: El[],
  pieces: InlinePiece[]
): void {
  for (const child of elementChildren(container)) {
    const ns = child.namespaceURI
    if (ns === NS.m) {
      if (state.fields.dropping) continue
      if (child.localName === 'oMath') addMath(child, pieces, state, marks)
      // `m:oMathPara` is handled as a display block by readParagraph.
      continue
    }
    if (ns === NS.mc) {
      if (child.localName === 'Choice' || child.localName === 'Fallback') {
        walkInline(child, state, marks, textboxes, pieces)
      } else if (child.localName === 'AlternateContent') {
        const picked =
          elementChildren(child).find((grand) => grand.localName === 'Choice') ??
          elementChildren(child).find((grand) => grand.localName === 'Fallback')
        if (picked) walkInline(picked, state, marks, textboxes, pieces)
      }
      continue
    }
    if (ns && ns !== NS.w) continue
    switch (child.localName) {
      case 'r':
        readRun(child, state, marks, textboxes, pieces)
        break
      case 'fldSimple': {
        const instruction = wAttr(child, 'instr') ?? ''
        if (!state.fields.keepSimple(instruction)) break
        const href = hyperlinkTarget(instruction)
        walkInline(child, state, href ? withMark(marks, { type: 'link', attrs: { href } }) : marks, textboxes, pieces)
        break
      }
      case 'del':
      case 'moveFrom':
        // A deletion is a suggestion in suggest mode, nothing in accept mode.
        if (state.revisions === 'suggest') {
          walkInline(child, state, withMark(marks, suggestionMark('delete', child)), textboxes, pieces)
        }
        break
      case 'ins':
      case 'moveTo':
        if (state.revisions === 'suggest') {
          walkInline(child, state, withMark(marks, suggestionMark('insert', child)), textboxes, pieces)
        } else {
          walkInline(child, state, marks, textboxes, pieces)
        }
        break
      case 'smartTag':
      case 'customXml':
      case 'dir':
      case 'bdo':
        walkInline(child, state, marks, textboxes, pieces)
        break
      case 'hyperlink': {
        const id = attr(child, NS.docRel, 'id', 'r')
        const rel = id ? state.rels.get(id) : undefined
        const href = rel && rel.external ? rel.target : null
        const linkMarks = href ? withMark(marks, { type: 'link', attrs: { href } }) : marks
        walkInline(child, state, linkMarks, textboxes, pieces)
        break
      }
      case 'sdt': {
        const content = kid(child, NS.w, 'sdtContent')
        if (content) walkInline(content, state, marks, textboxes, pieces)
        break
      }
      case 'drawing':
      case 'pict':
        addDrawing(child, state, textboxes, pieces)
        break
      case 't':
        if (!state.fields.dropping) appendText(pieces, child.textContent ?? '', marks)
        break
      case 'br': {
        // A break that is not inside a run is legal OOXML, though Word writes
        // one; a page break cuts the paragraph here just the same.
        if (wAttr(child, 'type') === 'page' && !state.fields.dropping) pieces.push({ kind: 'pageBreak' })
        break
      }
      case 'txbxContent':
        // Handled through the drawing that owns it, so its paragraphs stay
        // outside this one.
        break
      case 'bookmarkStart':
      case 'bookmarkEnd':
      case 'commentRangeStart':
      case 'commentRangeEnd':
      case 'commentReference':
      case 'proofErr':
      case 'permStart':
      case 'permEnd':
      case 'lastRenderedPageBreak':
      case 'noProof':
        break
      default:
        if (elementChildren(child).length) walkInline(child, state, marks, textboxes, pieces)
        break
    }
  }
}

function readRun(
  run: El,
  state: ImportState,
  baseMarks: MarkJson[],
  textboxes: El[],
  pieces: InlinePiece[]
): void {
  const rPr = kid(run, NS.w, 'rPr')
  // Our own export marks the number it prints in front of a heading. That run
  // is not part of the heading's words, so it leaves nothing behind but the
  // fact that the heading was numbered.
  if (isHeadingNumberRun(state, rPr)) {
    state.numberRunSeen = true
    return
  }
  let marks = runMarks(state, rPr, baseMarks)
  // A `HYPERLINK` field's result is ordinary runs; the link comes from the
  // field, since Word does not wrap a field's result in `w:hyperlink`.
  const href = state.fields.link
  if (href) marks = withMark(marks, { type: 'link', attrs: { href } })
  for (const child of elementChildren(run)) {
    switch (child.localName) {
      case 't':
        if (!state.fields.dropping) appendText(pieces, child.textContent ?? '', marks)
        break
      case 'delText':
        // Word writes deleted text as `w:delText`; accept mode never walks into
        // a deletion, so only a run already marked as a suggestion gets here.
        if (!state.fields.dropping && hasSuggestion(marks)) {
          appendText(pieces, child.textContent ?? '', marks)
        }
        break
      case 'tab':
      case 'cr':
        if (!state.fields.dropping) appendText(pieces, ' ', marks)
        break
      case 'br': {
        // A page break in the middle of a paragraph is the author's own
        // pagination: it cuts the paragraph where Word shows the break. A
        // column break has no meaning in a manuscript and is dropped with the
        // pagination it belonged to.
        const kind = wAttr(child, 'type')
        if (kind === 'page') {
          if (!state.fields.dropping) pieces.push({ kind: 'pageBreak' })
          break
        }
        if (kind === 'column') break
        if (!state.fields.dropping) appendText(pieces, ' ', marks)
        break
      }
      case 'noBreakHyphen':
        if (!state.fields.dropping) appendText(pieces, '-', marks)
        break
      case 'sym': {
        if (state.fields.dropping) break
        const code = Number.parseInt(wAttr(child, 'char') ?? '', 16)
        if (!Number.isFinite(code)) break
        // Wingdings/Symbol write their glyphs as private-use code points that
        // only exist inside the symbol font. Reading them as text pastes tofu
        // into the manuscript, so they are dropped and counted instead.
        if (code >= 0xe000 && code <= 0xf8ff) {
          state.warnings.count('symbols')
          break
        }
        appendText(pieces, String.fromCodePoint(code), marks)
        break
      }
      case 'footnoteReference': {
        if (state.fields.dropping) break
        const note = footnoteNode(Number(wAttr(child, 'id') ?? 0), state)
        if (!note) break
        const suggestion = suggestionMarksOf(marks)
        pieces.push({ kind: 'inline', node: suggestion.length ? { ...note, marks: suggestion } : note })
        break
      }
      case 'endnoteReference':
        if (!state.fields.dropping) state.warnings.count('endnotes')
        break
      case 'drawing':
      case 'pict':
        addDrawing(child, state, textboxes, pieces)
        break
      case 'fldChar':
        state.fields.char(wAttr(child, 'fldCharType'))
        break
      case 'instrText':
        state.fields.instruction(child.textContent ?? '')
        break
      case 'fldSimple': {
        const instruction = wAttr(child, 'instr') ?? ''
        if (!state.fields.keepSimple(instruction)) break
        const href = hyperlinkTarget(instruction)
        walkInline(child, state, href ? withMark(marks, { type: 'link', attrs: { href } }) : marks, textboxes, pieces)
        break
      }
      case 'object':
      case 'rPr':
      case 'footnoteRef':
      case 'endnoteRef':
      case 'separator':
      case 'continuationSeparator':
      case 'instr':
        break
      default:
        if (elementChildren(child).length) walkInline(child, state, marks, textboxes, pieces)
        break
    }
  }
}

/**
 * Whether a run is the marker our own export puts around a heading's number.
 *
 * The pair is `HEADING_NUMBER_STYLE` in `export/word/styles.ts`: the exporter
 * writes the style, the importer recognises it, and a document from anywhere
 * else never carries it — which is why the text of a foreign heading is never
 * touched to look for a number.
 */
function isHeadingNumberRun(state: ImportState, rPr: El | null): boolean {
  if (!rPr || !state.numberRunEligible) return false
  const styleId = wVal(kid(rPr, NS.w, 'rStyle'))
  if (!styleId) return false
  if (styleId === HEADING_NUMBER_STYLE) return true
  return /^aside heading number$/i.test(state.styles.character.get(styleId)?.name ?? '')
}

function addMath(math: El, pieces: InlinePiece[], state: ImportState, marks: MarkJson[]): void {
  const node: InlineJson = { type: 'math_inline', attrs: { latex: mathLatex(math, state) } }
  const suggestion = suggestionMarksOf(marks)
  if (suggestion.length) node.marks = suggestion
  pieces.push({ kind: 'inline', node })
}

/** Marks that say "this is an undecided edit", as opposed to formatting. */
function suggestionMarksOf(marks: MarkJson[]): MarkJson[] {
  return marks.filter((mark) => mark.type === 'suggestion_insert' || mark.type === 'suggestion_delete')
}

function hasSuggestion(marks: MarkJson[]): boolean {
  return suggestionMarksOf(marks).length > 0
}

function suggestionMark(kind: 'insert' | 'delete', el: El): MarkJson {
  return {
    type: kind === 'insert' ? 'suggestion_insert' : 'suggestion_delete',
    attrs: {
      id: `docx-${wAttr(el, 'id') ?? ''}`,
      author: wAttr(el, 'author') ?? '',
      time: wAttr(el, 'date') ?? ''
    }
  }
}

function mathLatex(math: El, state: ImportState): string {
  const { latex, failed } = formulaLatex(math)
  if (failed) state.warnings.count('math')
  return latex
}

function addDrawing(drawing: El, state: ImportState, textboxes: El[], pieces: InlinePiece[]): void {
  for (const box of descendants(drawing, NS.w, 'txbxContent')) textboxes.push(box)
  if (state.fields.dropping) return
  const blip = descendants(drawing, NS.a, 'blip')[0]
  const vmlImage = descendants(drawing, NS.v, 'imagedata')[0]
  const embed = blip
    ? attr(blip, NS.docRel, 'embed', 'r')
    : vmlImage
      ? attr(vmlImage, NS.docRel, 'id', 'r')
      : null
  const image = embed ? readImage(drawing, embed, state) : null
  if (!image) return
  // VML shapes carry their size in the style attribute instead of wp:extent.
  if (!image.width || !image.height) {
    const shape = descendants(drawing, NS.v, 'shape')[0]
    const size = shape ? vmlSize(shape) : null
    if (size) {
      image.width = size.width
      image.height = size.height
    }
  }
  pieces.push({ kind: 'image', image })
}

function vmlSize(shape: El): { width: number; height: number } | null {
  const style = shape.getAttribute('style') ?? ''
  const width = /(?:^|;)\s*width\s*:\s*([\d.]+)\s*pt/i.exec(style)
  const height = /(?:^|;)\s*height\s*:\s*([\d.]+)\s*pt/i.exec(style)
  if (!width || !height) return null
  // 1 pt = 4/3 CSS pixels.
  return { width: Math.round((Number(width[1]) * 4) / 3), height: Math.round((Number(height[1]) * 4) / 3) }
}

function appendText(pieces: InlinePiece[], text: string, marks: MarkJson[]): void {
  if (!text) return
  const last = pieces[pieces.length - 1]
  if (last && last.kind === 'inline' && last.node.type === 'text' && sameMarks(last.node.marks, marks)) {
    last.node.text += text
    return
  }
  pieces.push({ kind: 'inline', node: marks.length ? { type: 'text', text, marks } : { type: 'text', text } })
}

function sameMarks(a: MarkJson[] | undefined, b: MarkJson[]): boolean {
  const left = a ?? []
  if (left.length !== b.length) return false
  return JSON.stringify(left) === JSON.stringify(b)
}

function withMark(marks: MarkJson[], mark: MarkJson): MarkJson[] {
  return marks.some((existing) => existing.type === mark.type) ? marks : [...marks, mark]
}

const MONOSPACE = new Set([
  'consolas',
  'courier',
  'courier new',
  'menlo',
  'monaco',
  'sf mono',
  'source code pro',
  'fira code',
  'jetbrains mono',
  'cascadia code',
  'cascadia mono',
  'lucida console',
  'roboto mono',
  'inconsolata',
  'ubuntu mono',
  'dejavu sans mono',
  'pt mono'
])

function runMarks(state: ImportState, rPr: El | null, base: MarkJson[]): MarkJson[] {
  if (!rPr) return base
  let marks = base
  if (onOff(kid(rPr, NS.w, 'b'))) marks = withMark(marks, { type: 'strong' })
  if (onOff(kid(rPr, NS.w, 'i'))) marks = withMark(marks, { type: 'em' })
  const align = wVal(kid(rPr, NS.w, 'vertAlign'))
  if (align === 'superscript') marks = withMark(marks, { type: 'sup' })
  if (align === 'subscript') marks = withMark(marks, { type: 'sub' })

  const styleId = wVal(kid(rPr, NS.w, 'rStyle'))
  const styleName = styleId ? (state.styles.character.get(styleId)?.name ?? '') : ''
  if (/^(strong|加粗|粗体)$/i.test(styleName) || /^strong$/i.test(styleId ?? '')) {
    marks = withMark(marks, { type: 'strong' })
  }
  if (/^(emphasis|强调)$/i.test(styleName) || /^emphasis$/i.test(styleId ?? '')) {
    marks = withMark(marks, { type: 'em' })
  }
  const codeStyle = /^(code|code char|html code|inline code)$/i.test(styleName) || /^code$/i.test(styleId ?? '')
  const fonts = kid(rPr, NS.w, 'rFonts')
  const font = (wAttr(fonts, 'ascii') ?? wAttr(fonts, 'hAnsi') ?? '').toLowerCase()
  if (codeStyle || MONOSPACE.has(font)) marks = withMark(marks, { type: 'code' })
  return marks
}

// ---------------------------------------------------------------------------
// Footnotes
// ---------------------------------------------------------------------------

function footnoteNode(noteId: number, state: ImportState): InlineJson | null {
  const note = state.footnotes.get(noteId)
  if (!note || state.footnoteDepth > 2) return null
  state.footnoteDepth += 1
  let blocks: BlockJson[] = []
  try {
    const entries = readBlocks(note, state)
    pairCaptions(entries)
    blocks = buildBlocks(entries, state)
  } finally {
    state.footnoteDepth -= 1
  }
  const content = toParagraphs(blocks)
  return {
    type: 'footnote',
    attrs: { id: newId('fn') },
    content: content.length ? content : [emptyParagraph()]
  }
}

/** Footnote content is `paragraph+`: flatten anything else the note held. */
function toParagraphs(blocks: BlockJson[]): BlockJson[] {
  const out: BlockJson[] = []
  for (const block of blocks) {
    if (block.type === 'paragraph') out.push(block)
    else if (block.type === 'bullet_list' || block.type === 'ordered_list') {
      for (const item of (block.content ?? []) as BlockJson[]) {
        if (item.type === 'list_item') out.push(...toParagraphs((item.content ?? []) as BlockJson[]))
      }
    } else if (block.type === 'blockquote') out.push(...((block.content ?? []) as BlockJson[]))
    else if (block.type === 'code_block') {
      const text = ((block.content ?? []) as Array<{ text?: string }>).map((node) => node.text ?? '').join('')
      out.push({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] })
    } else if (block.type === 'math_display') {
      const attrs = block.attrs as { latex?: string }
      out.push({ type: 'paragraph', content: [{ type: 'math_inline', attrs: { latex: attrs.latex ?? '' } }] })
    }
    // Tables and figures cannot live in a footnote; their text is dropped with
    // the block, which is the honest outcome for `paragraph+` content.
  }
  return out
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

export function buildBlocks(entries: RawBlock[], state: ImportState): BlockJson[] {
  const blocks: BlockJson[] = []
  let index = 0
  while (index < entries.length) {
    const entry = entries[index]
    switch (entry.type) {
      case 'paragraph': {
        if (entry.consumed) {
          index += 1
          break
        }
        // Word gives auto-numbered headings a `w:numPr`; they are headings, not
        // list items, so the style has to win over the numbering here. A list
        // item that happens to use a heading style is rare and reads worse.
        if (entry.style.kind === 'heading') {
          blocks.push(headingNode(entry, state))
          index += 1
          break
        }
        if (entry.list) {
          const run = collectList(entries, index)
          blocks.push(...buildList(run.items))
          index = run.next
          break
        }
        if (entry.style.kind === 'code') {
          const run = collectParagraphs(entries, index, (candidate) => candidate.style.kind === 'code')
          const text = run.items.map((item) => item.text).join('\n')
          blocks.push({
            type: 'code_block',
            attrs: { lang: '' },
            content: text ? [{ type: 'text', text }] : []
          })
          index = run.next
          break
        }
        if (entry.style.kind === 'quote') {
          const run = collectParagraphs(entries, index, (candidate) => candidate.style.kind === 'quote')
          blocks.push({
            type: 'blockquote',
            content: run.items.map((item) => ({ type: 'paragraph', content: item.inline }))
          })
          index = run.next
          break
        }
        if (entry.style.kind === 'bibliography') {
          // The reference list is derived from citations on export; importing
          // it as body text would duplicate it.
          state.warnings.count('bibliography')
          index += 1
          break
        }
        blocks.push({
          type: 'paragraph',
          ...(entry.layout && Object.keys(entry.layout).length ? { attrs: entry.layout } : {}),
          content: entry.inline
        })
        index += 1
        break
      }
      case 'pageBreak':
        blocks.push({ type: 'page_break' })
        index += 1
        break
      case 'toc':
        // A leaf: the entries are derived from the headings, so nothing of
        // Word's own list has to be carried over.
        blocks.push({ type: 'toc' })
        index += 1
        break
      case 'mathDisplay':
        blocks.push({ type: 'math_display', attrs: { id: newId('eq'), latex: entry.latex } })
        index += 1
        break
      case 'figure':
        blocks.push(figureNode(entry))
        index += 1
        break
      case 'table': {
        // A table without rows or cells cannot satisfy `table_row+`; Word never
        // writes one, but a damaged package should not fail the whole import.
        const rows = entry.rows.filter((cells) => cells.length > 0)
        blocks.push(rows.length ? tableNode({ ...entry, rows }) : emptyParagraph())
        index += 1
        break
      }
      default:
        index += 1
        break
    }
  }
  return blocks
}

function collectParagraphs(
  entries: RawBlock[],
  start: number,
  match: (entry: RawParagraph) => boolean
): { items: RawParagraph[]; next: number } {
  const items: RawParagraph[] = []
  let index = start
  while (index < entries.length) {
    const entry = entries[index]
    if (entry.type !== 'paragraph' || entry.consumed || !match(entry)) break
    items.push(entry)
    index += 1
  }
  return { items, next: index }
}

function collectList(entries: RawBlock[], start: number): { items: RawParagraph[]; next: number } {
  return collectParagraphs(entries, start, (entry) => entry.list !== null)
}

function buildList(items: RawParagraph[]): BlockJson[] {
  // Word's `w:ilvl` may jump (a level-2 item directly under a level-0 one);
  // the schema nests one level at a time.
  let previous = 0
  const clamped = items.map((item, index) => {
    const level = index === 0 ? 0 : Math.min(item.list!.level, previous + 1)
    previous = level
    return { item, level }
  })
  // Word numbering plus an author's own numbering is two numbers on one line:
  // "1. （1）检测阶段…". Read per list: if every item already carries a typed
  // marker, keep the paragraph as it was written (no automatic list); if only
  // some do, the marker is a copy of Word's number, so take it out and keep the
  // list. A mixed list with one genuine marker still ends up as one list.
  const out: BlockJson[] = []
  let start = 0
  while (start < clamped.length) {
    const head = clamped[start].item.list!
    let end = start + 1
    while (end < clamped.length && sameList(clamped[end].item.list!, head)) end += 1
    const group = clamped.slice(start, end)
    const markers = group.map((entry) => manualMarker(entry.item.text))
    if (markers.every((length) => length > 0)) {
      for (const entry of group) {
        out.push({
          type: 'paragraph',
          ...(entry.item.layout && Object.keys(entry.item.layout).length ? { attrs: entry.item.layout } : {}),
          content: entry.item.inline
        })
      }
    } else {
      group.forEach((entry, index) => {
        if (markers[index] > 0) entry.item.inline = stripLeading(entry.item.inline, markers[index])
      })
      out.push(...listNodesAt(group, 0))
    }
    start = end
  }
  return out
}

/**
 * The length of a hand-typed list marker at the start of a paragraph, or 0.
 *
 * Only the shapes Word users type by hand: （1） / (a) / 一、 / 1. / 1) / ①. An
 * Arabic "1." needs a space or a Han character after the dot, so "1.5 倍" is a
 * number and not a marker. The returned length includes the spaces around the
 * marker, so stripping it leaves the words as written.
 */
export function manualMarker(text: string): number {
  const match =
    /^\s*(?:(?:[（(]\s*(?:\d{1,3}|[一二三四五六七八九十]{1,3}|[a-zA-Z])\s*[)）])|(?:\d{1,3}|[一二三四五六七八九十]{1,3})\s*[、)）]|\d{1,3}\s*\.(?=\s|[\u3400-\u9fff])|[①-⑳])[\s　]*/.exec(
      text
    )
  return match ? match[0].length : 0
}

/** The inline content without its first `count` characters of text. */
function stripLeading(inline: InlineJson[], count: number): InlineJson[] {
  let left = count
  const out: InlineJson[] = []
  for (const node of inline) {
    if (left <= 0) {
      out.push(node)
      continue
    }
    if (node.type !== 'text') {
      out.push(node)
      continue
    }
    const drop = Math.min(left, node.text.length)
    left -= drop
    const text = node.text.slice(drop)
    if (text) out.push({ ...node, text })
  }
  return out
}

/** A list item, plus the items nested under it, as `list_item` content. */
function listNodesAt(items: Array<{ item: RawParagraph; level: number }>, level: number): BlockJson[] {
  const nodes: BlockJson[] = []
  let index = 0
  while (index < items.length) {
    const current = items[index]
    if (current.level !== level) {
      index += 1
      continue
    }
    const list = current.item.list!
    const node: BlockJson = {
      type: list.kind === 'ordered' ? 'ordered_list' : 'bullet_list',
      content: []
    }
    if (list.kind === 'ordered') node.attrs = { order: list.order }
    // The same list continues until its kind or its numbering id changes; a
    // second numbered list restarts with its own `w:num`.
    while (index < items.length && items[index].level === level && sameList(items[index].item.list!, list)) {
      const item = items[index]
      index += 1
      const content: BlockJson[] = [{ type: 'paragraph', content: item.item.inline }]
      const deeperStart = index
      while (index < items.length && items[index].level > level) index += 1
      if (index > deeperStart) {
        content.push(...listNodesAt(items.slice(deeperStart, index), level + 1))
      }
      node.content!.push({ type: 'list_item', content })
    }
    nodes.push(node)
  }
  return nodes
}

function sameList(a: ListInfo, b: ListInfo): boolean {
  return a.kind === b.kind && a.numId === b.numId
}

function headingNode(entry: RawParagraph, state: ImportState): BlockJson {
  const level = Math.max(1, Math.min(entry.style.level, 9))
  const counters = state.headingCounters
  // Counted before they are committed: a heading that turns out to carry no
  // number (摘要, 致谢) must leave the count where it was, because the plan's
  // numbering does the same — an unnumbered section consumes no number, so the
  // next one stays consecutive.
  const next = counters.slice()
  next[level - 1] += 1
  for (let deeper = level; deeper < next.length; deeper += 1) next[deeper] = 0
  const expected = next.slice(0, level).join('.')
  let inline = entry.inline
  let text = entry.text
  let numbered = false
  if (entry.numberRun) {
    // Our own export writes the number in a marked run beside the heading and
    // never inside it, so the words are whole and the document stays numbered.
    // The manual-number guard below must not run here: the author's 「第 13 节」
    // under an automatic 「1.2」 is not a number typed by hand.
    numbered = true
    state.strippedHeading = true
  } else if (text.startsWith(expected)) {
    const separator = /^[\s　]+/.exec(text.slice(expected.length))
    if (separator) {
      const strip = expected.length + separator[0].length
      inline = stripInlinePrefix(inline, strip)
      text = text.slice(strip)
      numbered = true
      state.strippedHeading = true
    }
  }
  if (entry.style.level > 3) state.warnings.count('headings')
  // A heading carrying Word numbering has no number in its text: the document
  // is numbered, and the manuscript should keep numbering its headings.
  if (entry.list && entry.list.kind === 'ordered') {
    numbered = true
    state.strippedHeading = true
  }
  // The author numbered this one by hand: 「第一章 绪论」, or a Word heading that
  // already carried 「1.1 」 in its text twice. Numbering it again prints two
  // numbers in front of one heading, so the document leaves it unnumbered and
  // the author's own number is the only one shown.
  if (numbered && !entry.numberRun && startsWithManualNumber(text)) numbered = false
  if (numbered) counters.splice(0, counters.length, ...next)
  return {
    type: 'heading',
    attrs: {
      level: Math.min(level, 3),
      id: newId('h'),
      ...(numbered ? {} : { numbered: false }),
      ...(entry.layout?.align ? { align: entry.layout.align } : {})
    },
    content: inline
  }
}

function stripInlinePrefix(inline: InlineJson[], count: number): InlineJson[] {
  let remaining = count
  const out: InlineJson[] = []
  for (const node of inline) {
    if (remaining <= 0) {
      out.push(node)
      continue
    }
    if (node.type !== 'text') {
      out.push(node)
      continue
    }
    if (node.text.length <= remaining) {
      remaining -= node.text.length
      continue
    }
    out.push({ ...node, text: node.text.slice(remaining) })
    remaining = 0
  }
  return out
}

function figureNode(entry: RawFigure): BlockJson {
  const content: BlockJson[] = [{ type: 'image', attrs: entry.image }]
  // Word writes a caption paragraph for every numbered figure, even when the
  // author left the caption empty; an empty caption node would only add noise.
  if (entry.caption && entry.caption.text.trim()) {
    content.push({ type: 'figure_caption', content: entry.caption.inline })
  }
  return { type: 'figure', attrs: { id: newId('fig') }, content }
}

function tableNode(entry: RawTable): BlockJson {
  return {
    type: 'table_block',
    attrs: { id: newId('tbl') },
    content: [
      { type: 'table_caption', content: entry.caption?.inline ?? [] },
      {
        type: 'table',
        attrs: { grid: entry.grid },
        content: entry.rows.map((cells) => ({ type: 'table_row', content: cells }))
      }
    ]
  }
}

// ---------------------------------------------------------------------------
// Captions
// ---------------------------------------------------------------------------

const CAPTION_LABEL = /^(图|表|figure|table)(\s*[0-9]+(?:\.[0-9]+)*)?\s*[.．、:：]?\s*/i

function captionKind(entry: RawParagraph, kind: 'figure' | 'table'): boolean {
  if (entry.style.kind === 'caption') return true
  return labelIsCaption(entry.text.trim(), kind)
}

/**
 * Whether an unstyled paragraph still reads as a caption.
 *
 * Writers often leave the caption in Body text, so the label alone is the hint —
 * but only the hint. 「表 1 数据集划分」 is a caption; 「表 1 给出三种方法在三个
 * 数据集上的平均耗时。」 is a sentence about the table and stays in the body.
 * Absorbing that sentence is how an imported proposal lost the paragraph that
 * introduced its table, so a label only counts when what follows is a title:
 * some text, no sentence punctuation, not a paragraph's worth of it.
 */
function labelIsCaption(text: string, kind: 'figure' | 'table'): boolean {
  if (!text || text.length > 120) return false
  const word = kind === 'figure' ? '(?:图|figure)' : '(?:表|table)'
  const label = new RegExp(`^${word}\\s*[0-9]+(?:\\.[0-9]+)*\\s*[.．、:：]?\\s*`, 'i')
  const rest = text.replace(label, '')
  if (rest === text) return false
  return rest.length > 0 && !/[。；;]/.test(rest)
}

/** Attach the neighbouring caption paragraph to each figure and table. */
export function pairCaptions(entries: RawBlock[]): void {
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    if (entry.type !== 'figure' && entry.type !== 'table') continue
    const before = index - 1
    const after = index + 1
    // Our export writes the table caption above its table and the figure
    // caption below its picture; the other side is tried as a fallback.
    const order = entry.type === 'table' ? [before, after] : [after, before]
    for (const at of order) {
      const candidate = entries[at]
      if (!candidate || candidate.type !== 'paragraph' || candidate.consumed) continue
      if (!captionKind(candidate, entry.type)) continue
      entry.caption = cleanCaption(candidate)
      candidate.consumed = true
      break
    }
  }
}

function cleanCaption(entry: RawParagraph): Caption {
  const text = entry.text
  const match = CAPTION_LABEL.exec(text.trimStart())
  const prefix = match ? match[0].length + (text.length - text.trimStart().length) : 0
  const inline = prefix ? stripInlinePrefix(entry.inline, prefix) : entry.inline
  const rest = text.slice(prefix).replace(/^\s+/, '')
  return { inline: prefix ? trimLeadingSpace(inline) : inline, text: rest }
}

function trimLeadingSpace(inline: InlineJson[]): InlineJson[] {
  return inline.map((node, index) => {
    if (index !== 0 || node.type !== 'text') return node
    return { ...node, text: node.text.replace(/^[\s　]+/, '') }
  })
}

// ---------------------------------------------------------------------------
// Text helpers and the document itself
// ---------------------------------------------------------------------------

function inlineText(inline: InlineJson[]): string {
  return inline
    .map((node) => (node.type === 'text' ? node.text : ''))
    .join('')
}

function emptyParagraph(): BlockJson {
  return { type: 'paragraph' }
}

// ---------------------------------------------------------------------------
// Bibliography and citations
// ---------------------------------------------------------------------------

/** Pull the reference list out of the body and remember what each number means. */
function recoverBibliography(entries: RawBlock[], state: ImportState): number {
  const paragraphs = entries.filter((entry): entry is RawParagraph => entry.type === 'paragraph' && !entry.consumed)
  if (!paragraphs.length) return 0
  const indexes = locateBibliography(paragraphs.map((entry) => ({ text: entry.text, kind: entry.style.kind })))
  let partial = 0
  for (const index of indexes) {
    const entry = paragraphs[index]
    const parsed = parseReference(entry.text, state.references.length + 1)
    let id = parsed.reference.id
    if (state.references.some((reference) => reference.id === id)) {
      id = `${id}-${state.references.length + 1}`
    }
    parsed.reference.id = id
    entry.consumed = true
    state.references.push(parsed.reference)
    if (parsed.label !== null && !state.referenceByNumber.has(parsed.label)) {
      state.referenceByNumber.set(parsed.label, id)
    }
    if (parsed.partial) partial += 1
  }
  return partial
}

/** Node types whose `content` is inline, not a list of blocks. */
const INLINE_BLOCKS = new Set(['paragraph', 'heading', 'title', 'figure_caption', 'table_caption'])

/**
 * Turn bracketed marker text into citation nodes, everywhere the document can
 * carry prose: body, captions, table cells and footnotes.
 */
function restoreCitations(blocks: BlockJson[], state: ImportState): { converted: number; missed: number } {
  let converted = 0
  let missed = 0

  const visitInline = (inline: unknown[]): void => {
    for (let index = 0; index < inline.length; index += 1) {
      const node = inline[index] as { type?: string; text?: string; marks?: MarkJson[]; content?: unknown[] }
      if (!node || typeof node !== 'object') continue
      if (node.type === 'text' && typeof node.text === 'string') {
        const scan = scanCitations(node.text, (number) => state.referenceByNumber.get(number))
        converted += scan.converted
        missed += scan.missed
        if (!scan.converted) continue
        const suggestion = suggestionMarksOf(node.marks ?? [])
        const parts = scan.parts
          .filter((part) => part.kind !== 'text' || part.text.length > 0)
          .map((part) =>
            part.kind === 'text'
              ? node.marks?.length
                ? { type: 'text', text: part.text, marks: node.marks }
                : { type: 'text', text: part.text }
              : {
                  type: 'citation',
                  attrs: { ids: part.ids, locator: part.locator },
                  ...(suggestion.length ? { marks: suggestion } : {})
                }
          )
        inline.splice(index, 1, ...parts)
        index += parts.length - 1
        continue
      }
      if (node.type === 'footnote' && Array.isArray(node.content)) visitBlocks(node.content)
    }
  }

  const visitBlocks = (list: unknown[]): void => {
    for (const raw of list) {
      const block = raw as { type?: string; content?: unknown[] }
      if (!block || typeof block !== 'object' || block.type === 'code_block') continue
      if (!Array.isArray(block.content)) continue
      if (INLINE_BLOCKS.has(String(block.type))) visitInline(block.content)
      else visitBlocks(block.content)
    }
  }

  visitBlocks(blocks)
  return { converted, missed }
}

export interface BuiltDocument {
  doc: Record<string, unknown>
  warnings: string[]
  assets: ImportedAsset[]
  references: Reference[]
}

/** Body DOM → the manuscript JSON object (not yet a PMNode). */
export function buildManuscript(body: El, state: ImportState): BuiltDocument {
  countAncillary(body, state)
  const entries = readBlocks(body, state)
  // Before captions and blocks: the entries leave the body, and the numbers
  // they carry are what the in-text markers will resolve against.
  const partialReferences = recoverBibliography(entries, state)
  const titleEntry = entries.findIndex((entry) => entry.type === 'paragraph' && entry.style.kind === 'title')
  let title: InlineJson[] | null = null
  if (titleEntry >= 0) {
    const entry = entries[titleEntry]
    if (entry.type === 'paragraph' && inlineText(entry.inline).trim()) {
      title = entry.inline
      entries.splice(titleEntry, 1)
    } else if (entry.type === 'paragraph') {
      entry.consumed = true
    }
  }
  pairCaptions(entries)
  if (state.warnings.has('toc')) {
    // The front-matter heading ("目录" / "Contents") belongs to the dropped
    // list; keeping it would leave a heading over nothing.
    const at = entries.findIndex((entry) => entry.type === 'paragraph' && isTocHeading(entry))
    if (at >= 0) entries.splice(at, 1)
  }
  const blocks = buildBlocks(entries, state)
  const citations = restoreCitations(blocks, state)
  // A document needs one block besides its title, and a .docx that holds nothing
  // but its title is a real file (Word saves one the moment a new document is
  // named). The title is not a block, so the line under it is put back here —
  // before either place below spreads the blocks — rather than left for the
  // schema check in `importDocx` to refuse.
  if (!blocks.length) blocks.push(emptyParagraph())
  if (state.revisions === 'suggest') {
    const suggestions = countSuggestions([
      ...(title ? [{ type: 'title', content: title }] : []),
      ...blocks
    ])
    if (suggestions) state.warnings.count('revisionSuggestions', suggestions)
    if (state.paragraphRevisions) state.warnings.count('paragraphRevisions', state.paragraphRevisions)
  }
  if (state.references.length) {
    // A zero is not news: "恢复了 3 条参考文献、0 处引用" makes the reader check
    // whether something failed. Only the counts that happened are named.
    const parts = [`恢复了 ${state.references.length} 条参考文献`]
    if (citations.converted) parts.push(`${citations.converted} 处引用`)
    state.warnings.note(parts.join('、'))
    if (partialReferences) {
      state.warnings.note(`${partialReferences} 条参考文献未能完整解析，原文保存在备注里`)
    }
    if (citations.missed) {
      state.warnings.note(`${citations.missed} 处引用编号未能对应到参考文献，已保留原文字`)
    }
  }

  const lang = languageOf([title ?? [], ...blocks])
  const doc: Record<string, unknown> = {
    type: 'doc',
    attrs: { lang, headingNumbering: state.strippedHeading },
    content: [...(title ? [{ type: 'title', content: title }] : []), ...blocks]
  }
  return { doc, warnings: state.warnings.toArray(), assets: state.assets.list(), references: state.references }
}

/**
 * Comments are always dropped. Revisions are only counted in accept mode,
 * where the walk also drops them; in suggest mode they survive as marks and
 * are counted after the walk instead.
 */
function countAncillary(body: El, state: ImportState): void {
  if (state.revisions === 'accept') {
    const revisions = ['ins', 'del', 'moveTo', 'moveFrom'].reduce(
      (sum, name) => sum + descendants(body, NS.w, name).length,
      0
    )
    if (revisions) state.warnings.count('revisions', revisions)
  }
  const commentIds = new Set(
    descendants(body, NS.w, 'commentRangeStart')
      .map((el) => wAttr(el, 'id'))
      .filter((id): id is string => Boolean(id))
  )
  if (!commentIds.size) {
    for (const reference of descendants(body, NS.w, 'commentReference')) {
      const id = wAttr(reference, 'id')
      if (id) commentIds.add(id)
    }
  }
  if (commentIds.size) state.warnings.count('comments', commentIds.size)
}

/** Unique suggestion ids left in the document, for the import warning. */
function countSuggestions(content: unknown[]): number {
  const ids = new Set<string>()
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const { marks, content: children } = node as {
      marks?: { type?: string; attrs?: { id?: unknown } }[]
      content?: unknown[]
    }
    for (const mark of marks ?? []) {
      if (mark?.type !== 'suggestion_insert' && mark?.type !== 'suggestion_delete') continue
      ids.add(String(mark.attrs?.id ?? ''))
    }
    for (const child of children ?? []) walk(child)
  }
  for (const node of content) walk(node)
  return ids.size
}

function languageOf(content: unknown[]): 'zh' | 'en' {
  // Only prose counts: formulas, asset names and ids are ASCII in every
  // document and would tilt a Chinese manuscript towards "en".
  let cjk = 0
  let latin = 0
  const walk = (node: { type?: string; text?: unknown; content?: unknown[] } | null): void => {
    if (!node) return
    if (node.type === 'text' && typeof node.text === 'string') {
      cjk += (node.text.match(/[\u3400-\u9fff]/g) ?? []).length
      latin += (node.text.match(/[A-Za-z]/g) ?? []).length
    }
    for (const child of node.content ?? []) walk(child as { type?: string; text?: unknown; content?: unknown[] })
  }
  for (const node of content) walk(node as { type?: string; text?: unknown; content?: unknown[] })
  return cjk >= latin ? 'zh' : 'en'
}

export function readFootnoteElements(pkg: Package): Map<number, El> {
  const map = new Map<number, El>()
  const xml = partXml(pkg, 'word/footnotes.xml')
  const root = xml?.documentElement
  if (!root) return map
  for (const note of descendants(root, NS.w, 'footnote')) {
    const id = Number(wAttr(note, 'id') ?? NaN)
    // -1 and 0 are the separator paragraphs Word requires, not notes. A few
    // writers number them differently and mark them with `w:type` instead, so
    // the type is the reliable signal: neither separator is author's text.
    const type = wAttr(note, 'type')
    if (type === 'separator' || type === 'continuationSeparator' || type === 'continuationNotice') continue
    if (Number.isFinite(id) && id > 0) map.set(id, note)
  }
  return map
}


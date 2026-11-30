/**
 * Write: tracked revisions as string splices into document.xml.
 *
 * Three operations, all expressing a change as w:ins / w:del by the author
 * 「旁问」 so Word shows them as reviewable changes:
 *
 *   replaceInParagraph   - replace a sentence (may span runs, keeps formats)
 *   insertParagraphAfter - insert a whole new paragraph as w:ins
 *   appendReference      - add an entry at the end of the reference list
 *
 * Everything outside the spliced ranges is copied byte for byte: a DOM
 * round-trip would re-serialise every untouched paragraph, which breaks diffs
 * and makes "nothing else changed" impossible to check.
 *
 * Revision rules that matter for Word to open the file cleanly:
 *  - deleted text lives in w:delText, never w:t
 *  - a w:del wrapper may not contain w:t; a w:ins wrapper may not contain w:delText
 *  - w:id must be unique across the whole document
 *  - a replacement is del-then-ins at the same place, so the reviewer sees
 *    one change, not a deletion somewhere else and an insertion elsewhere
 */
import { applySplices, assertOnlyRangesChanged, writeDocx, type DocxPackage, type Splice } from './docxZip.ts'
import { first, scanXml, textOf, walk, escapeXmlAttr, escapeXmlText, type XmlElement } from './xmlScan.ts'
import { readDocument, type DocumentModel, type RunInfo } from './readDocument.ts'

export const REVISION_AUTHOR = '旁问'
export const REVISION_DATE = '2026-12-09T09:00:00Z'

export interface EditResult {
  documentXml: string
  splices: Splice[]
  /** Human-readable summary of what the edit did, for the tool result. */
  summary: string
}

export class WriteRefused extends Error {
  reason: 'locked' | 'hazard' | 'anchor' | 'unsupported'
  detail?: string
  constructor(message: string, reason: 'locked' | 'hazard' | 'anchor' | 'unsupported', detail?: string) {
    super(message)
    this.name = 'WriteRefused'
    this.reason = reason
    this.detail = detail
  }
}

/** Unique ids for new revisions: max existing w:id + 1. */
class IdAllocator {
  private next: number
  constructor(xml: string) {
    let max = 0
    for (const m of xml.matchAll(/w:id="(-?\d+)"/g)) {
      const id = Number(m[1])
      if (Number.isFinite(id) && id > max) max = id
    }
    this.next = max + 1
  }
  /** Negative ids are reserved on the whole, positive ones go up. */
  take(): number {
    return this.next++
  }
}

function revAttrs(kind: 'ins' | 'del', id: number): string {
  void kind
  return ` w:id="${id}" w:author="${escapeXmlAttr(REVISION_AUTHOR)}" w:date="${REVISION_DATE}"`
}

const W_R = 'w:r'
const W_T = 'w:t'
const W_DEL_TEXT = 'w:delText'
const W_P = 'w:p'

export interface ScannedRun {
  run: XmlElement
  /** Runs that only carry a drawing/object and no text. */
  hasText: boolean
  /** True when the run's text is already deleted (w:delText or inside w:del). */
  deleted: boolean
  /** True when the run already sits inside a w:ins written by anyone. */
  inserted: boolean
  /** rPr XML, verbatim. */
  propsXml: string
}

function isInside(el: XmlElement, tag: string): boolean {
  for (let node = el.parent; node; node = node.parent) if (node.tag === tag) return true
  return false
}

/** Runs of a paragraph in document order, including runs inside w:ins/w:del/hyperlink. */
export function paragraphRuns(p: XmlElement, xml: string): ScannedRun[] {
  const runs: ScannedRun[] = []
  const visit = (el: XmlElement): void => {
    for (const child of el.children) {
      if (child.tag === W_P) continue // nested paragraph (text box) is not ours
      if (child.tag === W_R) {
        const texts = [...walk(child)].filter((n) => n.tag === W_T || n.tag === W_DEL_TEXT)
        const rPr = first(child, 'w:rPr')
        runs.push({
          run: child,
          hasText: texts.some((t) => textOf(xml, t).length > 0),
          deleted: isInside(child, 'w:del'),
          inserted: isInside(child, 'w:ins'),
          propsXml: rPr ? xml.slice(rPr.start, rPr.end) : ''
        })
        continue
      }
      if (child.children.length) visit(child)
    }
  }
  visit(p)
  return runs
}

interface TextPiece {
  run: XmlElement
  node: XmlElement
  /** Offsets in the paragraph's concatenated text. */
  start: number
  end: number
  propsXml: string
  deleted: boolean
}

/** All w:t / w:delText pieces with their offsets, in document order. */
export function textPieces(p: XmlElement, xml: string): { pieces: TextPiece[]; text: string } {
  const pieces: TextPiece[] = []
  let text = ''
  for (const scanned of paragraphRuns(p, xml)) {
    for (const node of walk(scanned.run)) {
      if (node.tag !== W_T && node.tag !== W_DEL_TEXT) continue
      const value = textOf(xml, node)
      if (!value) continue
      pieces.push({
        run: scanned.run,
        node,
        start: text.length,
        end: text.length + value.length,
        propsXml: scanned.propsXml,
        deleted: scanned.deleted || node.tag === W_DEL_TEXT
      })
      text += value
    }
  }
  return { pieces, text }
}

function makeRun(text: string, propsXml: string, kind: 't' | 'delText'): string {
  const tag = kind === 't' ? 'w:t' : 'w:delText'
  return `<w:r>${propsXml}<${tag} xml:space="preserve">${escapeXmlText(text)}</${tag}></w:r>`
}

function elementAt(xml: string, offset: number): XmlElement {
  const { roots } = scanXml(xml)
  const stack: XmlElement[] = [...roots].reverse()
  let found: XmlElement | undefined
  while (stack.length) {
    const el = stack.pop()!
    if (el.start > offset) break
    if (el.start <= offset && offset < el.end) found = el
    for (let i = el.children.length - 1; i >= 0; i--) stack.push(el.children[i])
  }
  if (!found) throw new WriteRefused(`偏移 ${offset} 不在 XML 内`, 'anchor')
  // Climb to the paragraph that this offset belongs to.
  for (let node: XmlElement | null = found; node; node = node.parent) {
    if (node.tag === W_P) return node
  }
  throw new WriteRefused(`偏移 ${offset} 不在段落内`, 'anchor')
}

/**
 * Locate the paragraph by index *and* confirm it is the one the caller read:
 * the text at that index must match, otherwise the file changed under us.
 */
export function locateParagraph(xml: string, index: number, doc: DocumentModel, expectedText?: string): XmlElement {
  const info = doc.paragraphs[index]
  if (!info) throw new WriteRefused(`没有第 ${index} 段`, 'anchor')
  // The stored offset must be the "<" of this very w:p.  Anything else means
  // the file changed since the read (an element was inserted before it), and
  // editing the wrong paragraph is exactly what must never happen.
  if (!xml.startsWith(`<${'w:p'}`, info.xmlStart)) {
    throw new WriteRefused(`第 ${index} 段的位置已变化`, 'anchor')
  }
  const el = elementAt(xml, info.xmlStart)
  if (expectedText !== undefined) {
    const current = textPieces(el, xml).text
    if (current !== expectedText) {
      throw new WriteRefused('文件已变化，段落内容与读取时不一致', 'anchor', `期望「${expectedText.slice(0, 40)}」实际「${current.slice(0, 40)}」`)
    }
  }
  return el
}

/**
 * Replace `[start, end)` of a paragraph's text with a revision pair.
 *
 * Every affected run is rebuilt with its own rPr, so a sentence crossing a
 * bold run stays bold after insertion.  Runs outside the range are not
 * touched at all: their XML is copied through unchanged.
 */
export function replaceInParagraph(
  xml: string,
  doc: DocumentModel,
  index: number,
  range: { start: number; end: number },
  replacement: string
): EditResult {
  const info = doc.paragraphs[index]
  if (!info) throw new WriteRefused(`没有第 ${index} 段`, 'anchor')
  const p = locateParagraph(xml, index, doc)
  const { pieces } = textPieces(p, xml)
  const length = pieces.length ? pieces[pieces.length - 1].end : 0
  if (range.start < 0 || range.end > length || range.start >= range.end) {
    throw new WriteRefused(`范围 ${range.start}-${range.end} 超出段落长度 ${length}`, 'anchor')
  }
  // Refuse to edit inside an existing revision or a field: the range would be
  // nested in w:ins/w:del and Word would not render it as intended.
  for (const piece of pieces) {
    if (piece.end <= range.start || piece.start >= range.end) continue
    if (piece.deleted) throw new WriteRefused('要改的文字已被删除，请先在 Word 里接受或拒绝这条修订', 'hazard')
  }
  if (first(p, 'w:fldSimple') || [...walk(p)].some((n) => n.tag === 'w:instrText')) {
    throw new WriteRefused('段落里有域代码', 'hazard', '域的结果由 Word 生成，改动会被覆盖')
  }
  const ids = new IdAllocator(xml)
  const splices: Splice[] = []
  const insId = ids.take()
  const touched = paragraphRuns(p, xml).filter((scanned) =>
    pieces.some((piece) => piece.run === scanned.run && piece.end > range.start && piece.start < range.end)
  )
  if (!touched.length) throw new WriteRefused('范围里没有任何文字', 'anchor')
  // The new text carries the formatting of the run where the changed sentence
  // starts: the sentence keeps looking like the sentence it came from.
  const ins = replacement
    ? `<w:ins${revAttrs('ins', insId)}>${makeRun(replacement, touched[0].propsXml, 't')}</w:ins>`
    : ''
  // Two passes: build every deletion, then put the insertion after the *last*
  // one.  Word shows a replacement as "old text struck through, new text after
  // it"; interleaving del/ins/del through a multi-run selection would read as
  // three separate changes.
  const bodies: string[] = []
  for (const scanned of touched) {
    const runPieces = pieces.filter((piece) => piece.run === scanned.run)
    const propsXml = scanned.propsXml
    const before: string[] = []
    const removed: string[] = []
    const after: string[] = []
    for (const piece of runPieces) {
      const value = textOf(xml, piece.node)
      const from = Math.max(range.start, piece.start) - piece.start
      const to = Math.min(range.end, piece.end) - piece.start
      const kind = piece.deleted ? 'delText' : 't'
      if (from > 0) before.push(makeRun(value.slice(0, from), propsXml, kind))
      if (to > from) removed.push(value.slice(from, to))
      if (to < value.length) after.push(makeRun(value.slice(to), propsXml, kind))
    }
    // A run may hold several text nodes that all need deleting; concatenate
    // them into one w:del, because a wrapper is not allowed inside a run.
    const del = removed.length ? `<w:del${revAttrs('del', ids.take())}>${makeRun(removed.join(''), propsXml, 'delText')}</w:del>` : ''
    bodies.push(before.join('') + del + after.join(''))
  }
  const lastIndex = bodies.length - 1
  // Splice the insertion into the last body, right after its deletion.
  const lastBody = bodies[lastIndex]
  const lastDelEnd = lastBody.lastIndexOf('</w:del>')
  bodies[lastIndex] =
    lastDelEnd !== -1
      ? lastBody.slice(0, lastDelEnd + '</w:del>'.length) + ins + lastBody.slice(lastDelEnd + '</w:del>'.length)
      : ins + lastBody
  touched.forEach((scanned, i) => {
    splices.push({ start: scanned.run.start, end: scanned.run.end, text: bodies[i] })
  })
  const after = applySplices(xml, splices)
  assertOnlyRangesChanged(xml, after, splices)
  return {
    documentXml: after,
    splices,
    summary: `第 ${index} 段 ${range.start}-${range.end} 改为「${replacement}」`
  }
}

/** The formatting of the run at `offset`, i.e. where the new text goes. */
function runPropsOf(xml: string, run: XmlElement): string {
  const rPr = first(run, 'w:rPr')
  return rPr ? xml.slice(rPr.start, rPr.end) : ''
}

function copyParagraphProps(p: XmlElement, xml: string): string {
  const pPr = first(p, 'w:pPr')
  if (!pPr) return ''
  // sectPr ends a section and must not be duplicated; rsid attributes are
  // review bookkeeping and stay out of synthetic paragraphs.
  return xml
    .slice(pPr.start, pPr.end)
    .replace(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g, '')
    .replace(/<w:sectPr\b[^>]*\/>/g, '')
    .replace(/<w:pPr\b([^>]*)>/, (m, attrs: string) => {
      const clean = attrs.replace(/\s+w:rsid\w*="[^"]*"/g, '')
      return clean.trim() ? `<w:pPr${clean}>` : '<w:pPr>'
    })
}

/** Formatting of the paragraph's last run, so new text looks like its neighbours. */
function lastTextRunProps(p: XmlElement, xml: string): string {
  const runs = paragraphRuns(p, xml).filter((r) => r.hasText && !r.deleted)
  return runs.length ? runs[runs.length - 1].propsXml : ''
}

/**
 * Mark a paragraph's pilcrow as inserted.
 *
 * Word's own "press Enter at the end of a paragraph" produces exactly this:
 * <w:pPr><w:rPr><w:ins w:id=".." w:author=".." w:date=".."/></w:rPr></w:pPr>.
 * The mark, not the paragraph element, carries the revision: accepting keeps
 * the break and the new text, rejecting merges the break away and drops the
 * text, so the document returns to what it was.
 */
function paragraphMarkInsertion(p: XmlElement, xml: string, id: number): Splice {
  const pPr = first(p, 'w:pPr')
  const ins = `<w:ins${revAttrs('ins', id)}/>`
  if (!pPr) {
    return { start: p.openEnd, end: p.openEnd, text: `<w:pPr><w:rPr>${ins}</w:rPr></w:pPr>` }
  }
  const rPr = first(pPr, 'w:rPr')
  if (rPr) {
    // rPr already exists: put the mark first inside it.
    return { start: rPr.openEnd, end: rPr.openEnd, text: ins }
  }
  // No rPr: add one in its schema position, before sectPr if present.
  const sectPr = first(pPr, 'w:sectPr')
  const at = sectPr ? sectPr.start : pPr.closeStart
  void xml
  return { start: at, end: at, text: `<w:rPr>${ins}</w:rPr>` }
}

/**
 * Insert a new paragraph after `index`, as a tracked insertion.
 * The new paragraph copies its neighbour's pPr, so indentation and list level
 * continue, and the neighbour's paragraph mark is marked inserted the way Word
 * does it.
 */
export function insertParagraphAfter(xml: string, doc: DocumentModel, index: number, text: string): EditResult {
  const p = locateParagraph(xml, index, doc)
  const ids = new IdAllocator(xml)
  const pPr = copyParagraphProps(p, xml)
  const props = lastTextRunProps(p, xml)
  const paragraph = `<w:p>${pPr}<w:ins${revAttrs('ins', ids.take())}>${makeRun(text, props, 't')}</w:ins></w:p>`
  const mark = paragraphMarkInsertion(p, xml, ids.take())
  const splices: Splice[] = [mark, { start: p.end, end: p.end, text: paragraph }]
  const after = applySplices(xml, splices)
  assertOnlyRangesChanged(xml, after, splices)
  return { documentXml: after, splices, summary: `在第 ${index} 段后插入一段` }
}

export interface ReferenceTail {
  /** Index of the last paragraph of the reference list. */
  index: number
  /** Next label to prepend, e.g. "[4] ". */
  nextLabel: string
  count: number
}

const REFERENCE_HEADING = /^(参考文献|参考资料|引用文献|references|bibliography)$/i
const REFERENCE_ENTRY = /^\s*(\[\d+\]|\d+[.、])\s*/

/**
 * The reference list is found structurally: the last heading named 参考文献,
 * followed by consecutive paragraphs that start with a label.  "The last
 * paragraph of the file" would be wrong, the last paragraph is often a table
 * or a signature.
 */
export function findReferenceTail(doc: DocumentModel): ReferenceTail | null {
  const ps = doc.paragraphs.filter((p) => p.kind !== 'footnote' && p.kind !== 'textbox')
  let heading = -1
  for (let i = ps.length - 1; i >= 0; i--) {
    if (ps[i].kind === 'heading' && REFERENCE_HEADING.test(ps[i].text.trim())) {
      heading = i
      break
    }
  }
  if (heading === -1) return null
  let last = -1
  let count = 0
  let maxNumber = 0
  for (let i = heading + 1; i < ps.length; i++) {
    const m = REFERENCE_ENTRY.exec(ps[i].text)
    if (!m || ps[i].kind === 'heading') {
      if (last !== -1) break
      continue
    }
    last = i
    count++
    const digits = m[1].replace(/\D/g, '')
    if (digits) maxNumber = Math.max(maxNumber, Number(digits))
  }
  if (last === -1) return null
  const label = ps[last].text.match(REFERENCE_ENTRY)?.[1] ?? `${maxNumber + 1}.`
  const next = maxNumber + 1
  const nextLabel = label.startsWith('[') ? `[${next}] ` : `${next}. `
  return { index: ps[last].index, nextLabel, count }
}

/** Append `entry` after the last reference, as a tracked insertion. */
export function appendReference(xml: string, doc: DocumentModel, entry: string): EditResult {
  const tail = findReferenceTail(doc)
  if (!tail) throw new WriteRefused('没有找到参考文献列表，请确认文末有「参考文献」标题', 'anchor')
  const p = locateParagraph(xml, tail.index, doc)
  const ids = new IdAllocator(xml)
  const pPr = copyParagraphProps(p, xml)
  const props = lastTextRunProps(p, xml)
  const paragraph = `<w:p>${pPr}<w:ins${revAttrs('ins', ids.take())}>${makeRun(entry, props, 't')}</w:ins></w:p>`
  const mark = paragraphMarkInsertion(p, xml, ids.take())
  const splices: Splice[] = [mark, { start: p.end, end: p.end, text: paragraph }]
  const after = applySplices(xml, splices)
  assertOnlyRangesChanged(xml, after, splices)
  return { documentXml: after, splices, summary: `参考文献追加第 ${tail.count + 1} 条` }
}

/** Package a document.xml edit: only that part changes. */
export function packageWithEdit(pkg: DocxPackage, result: EditResult): Uint8Array {
  return writeDocx(pkg, new Map([['word/document.xml', result.documentXml]]))
}

/** Count revisions by author: ins and del wrappers, not runs. */
export function revisionCount(doc: DocumentModel, author?: string): { ins: number; del: number } {
  let ins = 0
  let del = 0
  for (const m of doc.xml.matchAll(/<w:(ins|del)\b([^>]*)>/g)) {
    if (author && !m[2].includes(`w:author="${author}"`)) continue
    if (m[1] === 'ins') ins++
    else del++
  }
  return { ins, del }
}

/** Paragraph text as Word shows it, used to verify a write by re-reading. */
export function paragraphDisplayText(doc: DocumentModel, index: number): string {
  return doc.paragraphs[index]?.displayText ?? ''
}

export type { RunInfo }

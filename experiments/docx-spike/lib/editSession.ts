/**
 * One entry point for "read the file, change a sentence, write it back".
 *
 * The pieces are tested separately; this is the composition the real tool will
 * use, and the place where the safety rules live:
 *
 *   read -> is it locked? -> is the paragraph editable? -> locate by index+text
 *        -> splice revisions -> re-read and check -> repackage
 */
import { readFileSync } from 'node:fs'
import { readDocx, readText, type DocxPackage } from './docxZip.ts'
import { readDocument, type DocumentModel } from './readDocument.ts'
import { anchorOf, resolveAnchor, type Anchor, type AnchorResult } from './anchor.ts'
import { appendReference, insertParagraphAfter, packageWithEdit, replaceInParagraph, WriteRefused, type EditResult } from './revisions.ts'
import { canEdit, documentVerdict, type DocumentVerdict } from './policy.ts'
import { isLocked, type LockInfo } from './lock.ts'
import { findReferenceTail } from './revisions.ts'

export interface LoadedDocument {
  pkg: DocxPackage
  model: DocumentModel
  path: string
  lock: LockInfo
  verdict: DocumentVerdict
}

export function loadDocument(path: string): LoadedDocument {
  const pkg = readDocx(new Uint8Array(readFileSync(path)))
  const model = readModel(pkg)
  return { pkg, model, path, lock: isLocked(path), verdict: documentVerdict(model) }
}

export function readModel(pkg: DocxPackage): DocumentModel {
  return readDocument({
    documentXml: readText(pkg, 'word/document.xml')!,
    stylesXml: readText(pkg, 'word/styles.xml'),
    numberingXml: readText(pkg, 'word/numbering.xml'),
    footnotesXml: readText(pkg, 'word/footnotes.xml'),
    commentsXml: readText(pkg, 'word/comments.xml'),
    settingsXml: readText(pkg, 'word/settings.xml')
  })
}

export interface ReplaceRequest {
  /** Paragraph index from the last read. */
  paragraph: number
  /** The exact sentence the user selected; hashed for the anchor check. */
  quote: string
  /** New text; an empty string means delete only. */
  replacement: string
  /** Selection offsets, when the UI knows them. */
  start?: number
  end?: number
}

function checkWritable(loaded: LoadedDocument): void {
  if (loaded.lock.locked) {
    // The message is the whole UI here: what happened plus what to do.
    throw new WriteRefused(
      `「${basenameOf(loaded.path)}」正在 Word 里打开，请先关掉再写`,
      'locked',
      loaded.lock.ownerFile
    )
  }
  if (!loaded.verdict.writable) {
    throw new WriteRefused('文件有不能写回的设置', 'hazard', loaded.verdict.global.join('；'))
  }
}

function basenameOf(path: string): string {
  return path.split('/').pop() ?? path
}

/** Find the selection: prefer the UI's offsets, fall back to searching the quote. */
function findRange(model: DocumentModel, request: ReplaceRequest): { start: number; end: number } {
  const paragraph = model.paragraphs[request.paragraph]
  if (!paragraph) throw new WriteRefused(`没有第 ${request.paragraph} 段`, 'anchor')
  const text = paragraph.displayText
  if (request.start !== undefined && request.end !== undefined) {
    const slice = text.slice(request.start, request.end)
    if (slice === request.quote) return { start: request.start, end: request.end }
  }
  const exact = text.indexOf(request.quote)
  if (exact !== -1) return { start: exact, end: exact + request.quote.length }
  // Whitespace-collapsed fallback for quotes copied out of a re-flowed line.
  const relaxed = resolveAnchor(anchorOf(paragraph, request.quote), model.paragraphs)
  if (relaxed.status === 'found' || relaxed.status === 'edited' || relaxed.status === 'moved') {
    return { start: relaxed.start, end: relaxed.end }
  }
  throw new WriteRefused('找不到要改的原句', 'anchor', request.quote.slice(0, 30))
}

export interface ApplyResult {
  bytes: Uint8Array
  after: DocumentModel
  edit: EditResult
  /** Anchor of the replaced text after the write, for branch bookkeeping. */
  anchor: AnchorResult
}

/** Replace a sentence with a tracked revision.  Nothing is written to disk. */
export function applyReplace(loaded: LoadedDocument, request: ReplaceRequest): ApplyResult {
  checkWritable(loaded)
  const verdict = canEdit(loaded.model, request.paragraph)
  if (!verdict.ok) throw new WriteRefused(verdict.message, verdict.reason)
  const range = findRange(loaded.model, request)
  const edit = replaceInParagraph(loaded.model.xml, loaded.model, request.paragraph, range, request.replacement)
  const bytes = packageWithEdit(loaded.pkg, edit)
  const after = readModel(readDocx(bytes))
  verify(after, loaded.model, request, range, edit)
  // The branch must follow the *new* text: the old sentence no longer exists
  // once the change is accepted, so anchoring on it would report "lost" for a
  // write that just succeeded.  The stored quote is what Word will show.
  const anchor = anchorOf(after.paragraphs[request.paragraph], request.replacement)
  return { bytes, after, edit, anchor: resolveAnchor(anchor, after.paragraphs) }
}

/** Re-read the output and make sure the change landed exactly once. */
function verify(
  after: DocumentModel,
  before: DocumentModel,
  request: ReplaceRequest,
  range: { start: number; end: number },
  edit: EditResult
): void {
  const beforeText = before.paragraphs[request.paragraph].activeText
  const expected = beforeText.slice(0, range.start) + request.replacement + beforeText.slice(range.end)
  const actual = after.paragraphs[request.paragraph]?.activeText
  if (actual !== expected) {
    throw new WriteRefused('写回后重新解析与原意不符', 'unsupported', `期望「${expected.slice(0, 40)}」实际「${(actual ?? '').slice(0, 40)}」`)
  }
  if (after.paragraphs.length !== before.paragraphs.length) {
    throw new WriteRefused('写回后段落数变了', 'unsupported')
  }
}

/** Count our own revisions in a document, by author. */
export function revisionCount(model: DocumentModel, author?: string): { ins: number; del: number } {
  let ins = 0
  let del = 0
  for (const m of model.xml.matchAll(/<w:(ins|del)\b([^>]*)>/g)) {
    if (author && !m[2].includes(`w:author="${author}"`)) continue
    if (m[1] === 'ins') ins++
    else del++
  }
  return { ins, del }
}

/** Insert a paragraph after `index`, as a tracked insertion. */
export function applyInsert(loaded: LoadedDocument, index: number, text: string): ApplyResult {
  checkWritable(loaded)
  const verdict = canEdit(loaded.model, index)
  if (!verdict.ok) throw new WriteRefused(verdict.message, verdict.reason)
  const edit = insertParagraphAfter(loaded.model.xml, loaded.model, index, text)
  const bytes = packageWithEdit(loaded.pkg, edit)
  const after = readModel(readDocx(bytes))
  if (after.paragraphs.length !== loaded.model.paragraphs.length + 1) {
    throw new WriteRefused('插入后段落数不对', 'unsupported')
  }
  if (after.paragraphs[index + 1]?.displayText !== text) {
    throw new WriteRefused('插入的段落文字不对', 'unsupported', after.paragraphs[index + 1]?.displayText)
  }
  return { bytes, after, edit, anchor: resolveAnchor(anchorOf(after.paragraphs[index + 1], text), after.paragraphs) }
}

/** Append one entry to the reference list, as a tracked insertion. */
export function applyReference(loaded: LoadedDocument, entry: string): ApplyResult {
  checkWritable(loaded)
  const tail = findReferenceTail(loaded.model)
  if (!tail) throw new WriteRefused('没有找到参考文献列表', 'anchor')
  const verdict = canEdit(loaded.model, tail.index)
  if (!verdict.ok) throw new WriteRefused(verdict.message, verdict.reason)
  const label = entry.trim().match(/^(\[\d+\]|\d+[.、])/) ? '' : tail.nextLabel
  const edit = appendReference(loaded.model.xml, loaded.model, label + entry.trim())
  const bytes = packageWithEdit(loaded.pkg, edit)
  const after = readModel(readDocx(bytes))
  const added = after.paragraphs[tail.index + 1]
  if (!added || added.displayText !== label + entry.trim()) {
    throw new WriteRefused('追加的参考文献不对', 'unsupported', added?.displayText)
  }
  return {
    bytes,
    after,
    edit,
    anchor: resolveAnchor(anchorOf(after.paragraphs[tail.index], entry), after.paragraphs)
  }
}

export { isLocked, resolveAnchor, type Anchor, type AnchorResult }

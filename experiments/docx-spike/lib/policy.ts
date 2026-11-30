/**
 * Edit policy: which paragraphs the writer is willing to touch.
 *
 * Reading is permissive (show everything), writing is narrow on purpose.  A
 * tracked change that Word cannot interpret cleanly is worse than no change:
 * the user loses trust in the file.  This module decides, per paragraph and
 * per document, whether a tracked edit is safe, and why not when it is not.
 */
import type { DocumentModel, Hazard, ParagraphInfo } from './readDocument.ts'
import { WriteRefused } from './revisions.ts'

export type Verdict =
  | { ok: true }
  | { ok: false; reason: 'hazard' | 'anchor'; message: string }

/** Hazards that only affect the paragraph they were found in. */
const LOCAL_HAZARDS = new Set<Hazard['kind']>(['field', 'contentControl', 'comment', 'drawing', 'nestedTable', 'textbox', 'bookmark'])

/** Hazards that make the whole document unsafe to write with revisions. */
const GLOBAL_HAZARDS = new Set<Hazard['kind']>(['documentProtection', 'altChunk'])

/**
 * Can this paragraph take a tracked change?
 *
 * Refused when:
 *  - it is inside a content control (Word owns the content, and a w:ins
 *    inside an sdt cannot be accepted without unlocking the control)
 *  - it carries a field (the result is regenerated, our text would vanish
 *    on the next update)
 *  - it already contains revisions (nesting w:ins inside w:ins is legal but
 *    Word's accept/reject gets ambiguous, and our anchor arithmetic assumes
 *    plain text)
 *  - the interesting text is inside a drawing/note reference
 */
export function canEdit(doc: DocumentModel, index: number): Verdict {
  const paragraph = doc.paragraphs[index]
  if (!paragraph) return { ok: false, reason: 'anchor', message: `没有第 ${index} 段` }
  if (paragraph.kind === 'footnote') return { ok: false, reason: 'hazard', message: '脚注不能改，请在正文里改' }
  if (paragraph.kind === 'textbox') return { ok: false, reason: 'hazard', message: '文本框里的文字不能改，请在 Word 里移到正文' }
  if (paragraph.table && paragraph.table.depth > 0) {
    return { ok: false, reason: 'hazard', message: '嵌套表格里的文字不能改，请先在 Word 里拆开' }
  }
  if (paragraph.inContentControl) return { ok: false, reason: 'hazard', message: '这段在内容控件里，请在 Word 里解除控件' }
  if (paragraph.revisions.inserted || paragraph.revisions.deleted) {
    return { ok: false, reason: 'hazard', message: '这段已有修订，请先在 Word 里接受或拒绝' }
  }
  const local = doc.hazards.filter((h) => h.paragraphIndex === index && LOCAL_HAZARDS.has(h.kind))
  if (local.some((h) => h.kind === 'field')) return { ok: false, reason: 'hazard', message: '这段有域代码，请在 Word 里更新域' }
  if (local.some((h) => h.kind === 'contentControl')) return { ok: false, reason: 'hazard', message: '这段有内容控件，请在 Word 里解除控件' }
  if (paragraph.hasImage) return { ok: false, reason: 'hazard', message: '这段含图片，请先把图片挪到单独一段' }
  if (paragraph.hasMath) return { ok: false, reason: 'hazard', message: '这段是公式，不能在旁问里改文字' }
  return { ok: true }
}

/** A write that would touch several paragraphs must clear every one of them. */
export function assertEditable(doc: DocumentModel, indices: number[]): void {
  for (const index of indices) {
    const verdict = canEdit(doc, index)
    if (!verdict.ok) throw new WriteRefused(verdict.message, verdict.reason, `第 ${index} 段`)
  }
}

export interface DocumentVerdict {
  writable: boolean
  global: string[]
  /** Paragraph-level reasons, grouped for the UI. */
  blocked: Array<{ paragraph: number; message: string }>
}

/** Whole-document gate: the risk list shown before the first write. */
export function documentVerdict(doc: DocumentModel): DocumentVerdict {
  const global = doc.hazards
    .filter((h) => GLOBAL_HAZARDS.has(h.kind))
    .map((h) => `${h.kind}: ${h.detail}`)
  const blocked: DocumentVerdict['blocked'] = []
  for (const p of doc.paragraphs) {
    const verdict = canEdit(doc, p.index)
    if (!verdict.ok && verdict.reason === 'hazard' && p.kind !== 'footnote') {
      blocked.push({ paragraph: p.index, message: verdict.message })
    }
  }
  return { writable: global.length === 0, global, blocked }
}

/** Human summary for the risk report, one line per hazard kind. */
export function hazardSummary(doc: DocumentModel): string[] {
  const counts = new Map<Hazard['kind'], number>()
  for (const hazard of doc.hazards) counts.set(hazard.kind, (counts.get(hazard.kind) ?? 0) + 1)
  return [...counts].map(([kind, count]) => `${kind} × ${count}`)
}

export type { ParagraphInfo }

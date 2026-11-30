/**
 * Read: document.xml -> a flat, stable list of paragraphs.
 *
 * The list is what the branch UI selects from, what the model is shown, and
 * what a write anchors to.  Paragraph indices therefore must be reproducible:
 * reading the same file twice gives the same indices, and a file edited by
 * Word keeps the indices of the paragraphs it did not touch (inserting a
 * paragraph shifts everything after it, which is why anchors also carry a text
 * hash).
 */
import { findAll, first, scanXml, textOf, walk, type XmlElement } from './xmlScan.ts'

export interface RunFormat {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  /** Half-points, as Word stores it (w:sz/@w:val). */
  sizeHalfPoints?: number
  color?: string
  /** rStyle id, e.g. "Strong". */
  style?: string
  /** Resolved font names when the run sets them. */
  font?: string
  eastAsiaFont?: string
  superscript?: boolean
  subscript?: boolean
}

export interface RunInfo {
  /** Offsets into Paragraph.text (JS string indices). */
  start: number
  end: number
  text: string
  props: RunFormat
  /** True when the run's text came from w:delText (deleted in Word). */
  deleted?: boolean
  /** True when the run is inside an unaccepted w:ins. */
  inserted?: boolean
  /** The author of the w:ins / w:del wrapper, when any. */
  author?: string
  /** The run holds field instructions (w:instrText). */
  field?: boolean
}

export type ParagraphKind =
  | 'body'
  | 'heading'
  | 'list'
  | 'tableCell'
  | 'textbox'
  | 'footnote'

export interface ParagraphObject {
  type: 'image' | 'math' | 'field' | 'footnoteRef' | 'endnoteRef' | 'checkbox' | 'embeddedObject'
  alt?: string
  text?: string
  instruction?: string
  result?: string
  id?: number
  checked?: boolean
  /** r:embed relationship id of an image. */
  embed?: string
}

export interface ParagraphInfo {
  /** 0-based, document order, stable.  Footnotes come last. */
  index: number
  /** pStyle id, e.g. "Heading1"; "" when the paragraph sets none. */
  style: string
  styleName: string
  /** 1..9 for headings, 0 otherwise. */
  level: number
  list: 'ul' | 'ol' | null
  /** List nesting depth (0 = top level). */
  listLevel: number
  /** 1-based ordinal for ordered lists, else null. */
  listNumber: number | null
  /** All text, including text deleted by a tracked change. */
  text: string
  /** Text with w:del runs removed: what Word shows with changes accepted. */
  activeText: string
  /**
   * The text Word shows in its current review state: accepted insertions and
   * rejected deletions.  This is what a selection in the UI can point at, so
   * revisions are matched against it rather than `text`.
   */
  displayText: string
  runs: RunInfo[]
  kind: ParagraphKind
  /** For table cells: logical position in the table grid. */
  table?: { tableIndex: number; row: number; col: number; depth: number }
  footnoteId?: number
  align?: string
  hasImage: boolean
  hasMath: boolean
  hasNoteRef: boolean
  /** The paragraph ends a section (pPr/w:sectPr). */
  sectionBreak: boolean
  /** Existing revisions inside this paragraph. */
  revisions: { inserted: number; deleted: number; authors: string[] }
  /** Non-text objects in document order. */
  objects: ParagraphObject[]
  /** The paragraph sits inside a block-level content control. */
  inContentControl: boolean
  /**
   * Offset of "<w:p" in the part this paragraph came from.  The writer uses it
   * to find the exact element, so paragraph indices and write targets cannot
   * drift apart.
   */
  xmlStart: number
}

export interface DocumentModel {
  paragraphs: ParagraphInfo[]
  /** Raw XML of the part, kept for writer anchoring. */
  xml: string
  /** Things the writer must refuse to edit, collected during the read. */
  hazards: Hazard[]
  /** Footnote text by id. */
  footnotes: Map<number, string>
}

export type HazardKind =
  | 'trackedChanges'
  | 'contentControl'
  | 'field'
  | 'comment'
  | 'textbox'
  | 'nestedTable'
  | 'sectionBreak'
  | 'drawing'
  | 'bookmark'
  | 'altChunk'
  | 'documentProtection'

export interface Hazard {
  kind: HazardKind
  /** Paragraph the hazard was found in, when it is local to one. */
  paragraphIndex: number | null
  detail: string
}

const W = (name: string): string => `w:${name}`

interface StyleEntry {
  name: string
  level: number
  numId?: string
  basedOn?: string
}

const BUILTIN_HEADING = /^heading\s*([1-9])$/i
const BUILTIN_TITLE = /^title$/i

function parseStyles(xml: string | null): Map<string, StyleEntry> {
  const byId = new Map<string, StyleEntry>()
  if (!xml) return byId
  const { roots } = scanXml(xml)
  for (const root of roots) {
    for (const style of findAll(root, W('style'))) {
      const id = style.attrs[W('styleId')] ?? ''
      if (!id) continue
      const nameEl = first(style, W('name'))
      const name = nameEl ? (nameEl.attrs[W('val')] ?? '') : ''
      const pPr = first(style, W('pPr'))
      const outline = pPr ? Number(first(pPr, W('outlineLvl'))?.attrs[W('val')] ?? NaN) : NaN
      const numId = pPr ? first(first(pPr, W('numPr')) ?? pPr, W('numId'))?.attrs[W('val')] : undefined
      const basedOn = first(style, W('basedOn'))?.attrs[W('val')]
      let level = 0
      const m = BUILTIN_HEADING.exec(name) ?? BUILTIN_HEADING.exec(id)
      if (m) level = Number(m[1])
      else if (Number.isFinite(outline) && outline >= 0 && outline < 9) level = outline + 1
      byId.set(id, { name, level, numId, basedOn })
    }
  }
  return byId
}

interface ListLevel {
  format: string
  text: string
  start: number
}

interface NumberingTable {
  numToAbstract: Map<string, string>
  levels: Map<string, Map<number, ListLevel>>
}

function parseNumbering(xml: string | null): NumberingTable {
  const numToAbstract = new Map<string, string>()
  const levels = new Map<string, Map<number, ListLevel>>()
  if (!xml) return { numToAbstract, levels }
  const { roots } = scanXml(xml)
  for (const root of roots) {
    for (const num of findAll(root, W('num'))) {
      const numId = num.attrs[W('numId')]
      const abstractId = first(num, W('abstractNumId'))?.attrs[W('val')]
      if (numId && abstractId) numToAbstract.set(numId, abstractId)
    }
    for (const abstract of findAll(root, W('abstractNum'))) {
      const id = abstract.attrs[W('abstractNumId')]
      if (!id) continue
      const map = new Map<number, ListLevel>()
      for (const lvl of findAll(abstract, W('lvl'))) {
        const ilvl = Number(lvl.attrs[W('ilvl')] ?? 0)
        map.set(ilvl, {
          format: first(lvl, W('numFmt'))?.attrs[W('val')] ?? 'decimal',
          text: first(lvl, W('lvlText'))?.attrs[W('val')] ?? '',
          start: Number(first(lvl, W('start'))?.attrs[W('val')] ?? 1)
        })
      }
      levels.set(id, map)
    }
  }
  return { numToAbstract, levels }
}

function readRunFormat(rPr: XmlElement | undefined): RunFormat {
  const props: RunFormat = {}
  if (!rPr) return props
  for (const child of rPr.children) {
    const val = child.attrs[W('val')]
    switch (child.tag) {
      case W('b'):
        props.bold = val !== '0' && val !== 'false'
        break
      case W('i'):
        props.italic = val !== '0' && val !== 'false'
        break
      case W('u'):
        props.underline = (val ?? 'single') !== 'none'
        break
      case W('strike'):
        props.strike = val !== '0' && val !== 'false'
        break
      case W('sz'):
        props.sizeHalfPoints = Number(val)
        break
      case W('color'):
        if (val && val !== 'auto') props.color = val
        break
      case W('rStyle'):
        props.style = val
        break
      case W('rFonts'):
        if (child.attrs[W('ascii')]) props.font = child.attrs[W('ascii')]
        if (child.attrs[W('eastAsia')]) props.eastAsiaFont = child.attrs[W('eastAsia')]
        break
      case W('vertAlign'):
        if (val === 'superscript') props.superscript = true
        if (val === 'subscript') props.subscript = true
        break
      default:
        break
    }
  }
  return props
}

interface RunScan {
  text: string
  deleted: boolean
  field: boolean
  hasImage: boolean
  hasMath: boolean
  hasNoteRef: boolean
  objects: ParagraphObject[]
}

/**
 * Element walk that stays inside one run.  A text box lives under w:drawing in
 * a run, and its paragraphs are their own entries in the list, so descending
 * into w:txbxContent here would merge them into the host paragraph.
 */
function* walkRun(run: XmlElement): Generator<XmlElement> {
  yield run
  for (const child of run.children) {
    if (child.tag === W('txbxContent')) continue
    yield* walkRun(child)
  }
}

function scanRunText(src: string, run: XmlElement): RunScan {
  const out: RunScan = { text: '', deleted: false, field: false, hasImage: false, hasMath: false, hasNoteRef: false, objects: [] }
  for (const node of walkRun(run)) {
    switch (node.tag) {
      case W('t'):
        out.text += textOf(src, node)
        break
      case W('delText'):
        out.text += textOf(src, node)
        out.deleted = true
        break
      case W('tab'):
        out.text += '\t'
        break
      case W('br'):
      case W('cr'):
        out.text += '\n'
        break
      case W('noBreakHyphen'):
        out.text += '-'
        break
      case W('sym'): {
        const code = Number.parseInt(node.attrs[W('char')] ?? '', 16)
        if (Number.isFinite(code)) out.text += String.fromCodePoint(code)
        break
      }
      case W('instrText'):
        out.field = true
        break
      case W('drawing'):
      case W('pict'): {
        out.hasImage = true
        const docPr = first(node, 'wp:docPr')
        const blip = first(node, 'a:blip')
        out.objects.push({
          type: 'image',
          alt: docPr?.attrs.descr || docPr?.attrs.name || first(node, 'pic:cNvPr')?.attrs.name || '',
          embed: blip?.attrs['r:embed'] ?? blip?.attrs['r:link']
        })
        break
      }
      case W('object'):
        out.objects.push({ type: 'embeddedObject' })
        break
      case W('footnoteReference'):
        out.hasNoteRef = true
        out.objects.push({ type: 'footnoteRef', id: Number(node.attrs[W('id')] ?? 0) })
        break
      case W('endnoteReference'):
        out.hasNoteRef = true
        out.objects.push({ type: 'endnoteRef', id: Number(node.attrs[W('id')] ?? 0) })
        break
      case W('checkBox'): {
        const checked = first(node, W('checked'))?.attrs[W('val')]
        out.objects.push({ type: 'checkbox', checked: checked === '1' || checked === 'true' })
        break
      }
      case W('fldSimple'): {
        out.field = true
        const t = first(node, W('t'))
        out.objects.push({
          type: 'field',
          instruction: (node.attrs[W('instr')] ?? '').trim(),
          result: t ? textOf(src, t) : ''
        })
        break
      }
      default:
        break
    }
  }
  return out
}

/** Track how a run is wrapped in w:ins / w:del, and who wrote it. */
function revisionWrap(el: XmlElement): { inserted: boolean; deleted: boolean; author?: string } {
  let inserted = false
  let deleted = false
  let author: string | undefined
  for (let node = el.parent; node; node = node.parent) {
    if (node.tag === W('ins')) {
      inserted = true
      author ??= node.attrs[W('author')]
    } else if (node.tag === W('del')) {
      deleted = true
      author ??= node.attrs[W('author')]
    }
  }
  return { inserted, deleted, author }
}

function scanParagraph(src: string, p: XmlElement): {
  text: string
  activeText: string
  displayText: string
  runs: RunInfo[]
  objects: ParagraphObject[]
  hasImage: boolean
  hasMath: boolean
  hasNoteRef: boolean
  revisions: ParagraphInfo['revisions']
  fieldInstr: string | null
  inlineSdt: boolean
} {
  const runs: RunInfo[] = []
  const objects: ParagraphObject[] = []
  const revisions = { inserted: 0, deleted: 0, authors: [] as string[] }
  let text = ''
  let active = ''
  let display = ''
  let hasImage = false
  let hasMath = false
  let hasNoteRef = false
  let fieldInstr: string | null = null
  let inlineSdt = false

  // Complex fields (w:fldChar begin/separate/end) keep their instruction in
  // w:instrText runs and their result in ordinary w:t runs.  A paragraph that
  // contains either form of field is not editable: Word regenerates the
  // result, so text we insert there silently disappears on the next update.
  const fieldInstructions: string[] = []
  for (const node of walk(p)) {
    if (node.tag === W('instrText')) fieldInstructions.push(textOf(src, node))
    if (node.tag === W('fldSimple')) fieldInstructions.push((node.attrs[W('instr')] ?? '').trim())
  }
  if (fieldInstructions.length) {
    fieldInstr = fieldInstructions.filter(Boolean).join(' ').trim()
    objects.push({ type: 'field', instruction: fieldInstr })
  }

  const visit = (el: XmlElement): void => {
    for (const child of el.children) {
      if (child.tag === W('p')) continue // nested paragraph (text box) is its own entry
      // An inline content control: its runs are shown, but the paragraph is
      // flagged so the writer never puts a revision inside Word's control.
      if (child.tag === W('sdt')) {
        inlineSdt = true
        visit(child)
        continue
      }
      if (child.tag === W('r')) {
        const scan = scanRunText(src, child)
        const wrap = revisionWrap(child)
        const deleted = scan.deleted || wrap.deleted
        for (const obj of scan.objects) {
          objects.push(obj)
          if (obj.type === 'image') hasImage = true
          if (obj.type === 'footnoteRef' || obj.type === 'endnoteRef') hasNoteRef = true
        }
        if (deleted && !wrap.inserted) {
          revisions.deleted++
          if (wrap.author && !revisions.authors.includes(wrap.author)) revisions.authors.push(wrap.author)
        } else if (wrap.inserted) {
          revisions.inserted++
          if (wrap.author && !revisions.authors.includes(wrap.author)) revisions.authors.push(wrap.author)
        }
        if (scan.text) {
          const start = text.length
          text += scan.text
          if (!deleted) {
            active += scan.text
            display += scan.text
          } else if (wrap.inserted) {
            // Deleted text that is itself an insertion (ins then del) is not
            // part of the document under either review state.
          }
          runs.push({
            start,
            end: text.length,
            text: scan.text,
            props: readRunFormat(first(child, W('rPr'))),
            deleted: deleted || undefined,
            inserted: (wrap.inserted && !deleted) || undefined,
            author: wrap.author,
            field: scan.field || undefined
          })
        } else if (scan.hasImage || hasMath || scan.hasNoteRef || scan.objects.length) {
          runs.push({
            start: text.length,
            end: text.length,
            text: '',
            props: readRunFormat(first(child, W('rPr'))),
            deleted: deleted || undefined,
            inserted: (wrap.inserted && !deleted) || undefined,
            author: wrap.author
          })
        }
        continue
      }
      if (child.tag === 'm:oMath' || child.tag === 'm:oMathPara') {
        hasMath = true
        const parts: string[] = []
        for (const node of walk(child)) if (node.tag === 'm:t') parts.push(textOf(src, node))
        objects.push({ type: 'math', text: parts.join('') })
        continue
      }
      if (child.tag === W('drawing') || child.tag === W('pict')) {
        // Handled by the run above; block-level drawings do not occur.
      }
      // Recurse into anything that can wrap runs: hyperlink, ins, del, sdt,
      // smartTag, moveTo/From, a block-level drawing's txbxContent is skipped
      // by the `w:p` guard above.
      if (child.children.length && child.tag !== W('drawing') && child.tag !== W('pict')) visit(child)
      if ((child.tag === W('drawing') || child.tag === W('pict')) && child.children.length) {
        // A text box inside a drawing also carries w:p; skip the whole drawing
        // so its paragraphs are not merged into this one.
        continue
      }
    }
  }
  visit(p)
  return { text, activeText: active, displayText: display, runs, objects, hasImage, hasMath, hasNoteRef, revisions, fieldInstr, inlineSdt }
}

interface BlockCtx {
  kind: ParagraphKind
  table?: ParagraphInfo['table']
  footnoteId?: number
  inContentControl?: boolean
}

export function readDocument(parts: {
  documentXml: string
  stylesXml?: string | null
  numberingXml?: string | null
  footnotesXml?: string | null
  commentsXml?: string | null
  settingsXml?: string | null
}): DocumentModel {
  const source = parts.documentXml
  const { roots } = scanXml(source)
  const body = first(roots[0], W('body'))
  if (!body) throw new Error('document.xml has no w:body')
  const styles = parseStyles(parts.stylesXml ?? null)
  const numbering = parseNumbering(parts.numberingXml ?? null)
  const hazards: Hazard[] = []
  const paragraphs: ParagraphInfo[] = []
  const counters = new Map<string, number>()
  let tableCounter = 0

  if (parts.settingsXml && /<w:documentProtection\b/.test(parts.settingsXml) && !/<w:documentProtection[^>]*w:enforcement="(?:0|false)"/.test(parts.settingsXml)) {
    hazards.push({ kind: 'documentProtection', paragraphIndex: null, detail: 'document protection is enforced' })
  }

  const nextNumber = (numId: string, ilvl: number, format: string, start: number): number | null => {
    if (format === 'bullet' || format === 'none') return null
    const key = `${numId}:${ilvl}`
    const current = counters.get(key) ?? start - 1
    const next = current + 1
    counters.set(key, next)
    for (const k of [...counters.keys()]) {
      const [id, lvl] = k.split(':')
      if (id === numId && Number(lvl) > ilvl) counters.delete(k)
    }
    return next
  }

  const styleInfo = (styleId: string | undefined): { style: string; name: string; level: number } => {
    const id = styleId ?? ''
    const entry = id ? styles.get(id) : undefined
    if (entry) {
      let level = entry.level
      let name = entry.name
      if (!level && entry.basedOn) {
        const base = styles.get(entry.basedOn)
        if (base?.level) {
          level = base.level
          name ||= base.name
        }
      }
      return { style: id, name, level }
    }
    const m = BUILTIN_HEADING.exec(id)
    if (m) return { style: id, name: id, level: Number(m[1]) }
    if (BUILTIN_TITLE.test(id)) return { style: id, name: 'Title', level: 0 }
    return { style: id, name: id, level: 0 }
  }

  const addParagraph = (p: XmlElement, ctx: BlockCtx, src = source): void => {
    const pPr = first(p, W('pPr'))
    const styleId = pPr ? first(pPr, W('pStyle'))?.attrs[W('val')] : undefined
    const info = styleInfo(styleId)
    const numPr = pPr ? first(pPr, W('numPr')) : undefined
    let numId = numPr ? first(numPr, W('numId'))?.attrs[W('val')] : undefined
    const ilvl = Number((numPr ? first(numPr, W('ilvl'))?.attrs[W('val')] : undefined) ?? 0)
    if (!numId && info.style) numId = styles.get(info.style)?.numId
    let list: 'ul' | 'ol' | null = null
    let listLevel = 0
    let listNumber: number | null = null
    if (numId) {
      const abstractId = numbering.numToAbstract.get(numId)
      const def = abstractId ? numbering.levels.get(abstractId)?.get(ilvl) : undefined
      const format = def?.format ?? 'decimal'
      list = format === 'bullet' ? 'ul' : format === 'none' ? null : 'ol'
      listLevel = Number.isFinite(ilvl) ? ilvl : 0
      if (list) listNumber = nextNumber(numId, listLevel, format, def?.start ?? 1)
    }
    // A heading never carries a list marker; Word's heading styles can still
    // inherit numbering, and showing "1. 1." would be wrong.
    const headingLevel = info.level
    const kind: ParagraphKind =
      ctx.kind !== 'body' ? ctx.kind : headingLevel > 0 ? 'heading' : list ? 'list' : 'body'
    const scan = scanParagraph(src, p)
    const sectPr = pPr ? first(pPr, W('sectPr')) : undefined
    const bookmark = first(p, W('bookmarkStart'))
    const paragraph: ParagraphInfo = {
      index: paragraphs.length,
      style: info.style,
      styleName: info.name,
      level: kind === 'heading' ? headingLevel : 0,
      list: kind === 'heading' ? null : list,
      listLevel,
      listNumber: kind === 'heading' ? null : listNumber,
      text: scan.text,
      activeText: scan.activeText,
      displayText: scan.displayText,
      runs: scan.runs,
      kind,
      table: ctx.table,
      footnoteId: ctx.footnoteId,
      align: pPr ? first(pPr, W('jc'))?.attrs[W('val')] : undefined,
      hasImage: scan.hasImage,
      hasMath: scan.hasMath,
      hasNoteRef: scan.hasNoteRef,
      sectionBreak: Boolean(sectPr),
      revisions: scan.revisions,
      objects: scan.objects,
      inContentControl: Boolean(ctx.inContentControl),
      xmlStart: p.start
    }
    paragraphs.push(paragraph)

    if (sectPr) {
      hazards.push({
        kind: 'sectionBreak',
        paragraphIndex: paragraph.index,
        detail: first(sectPr, W('type'))?.attrs[W('val')] ?? 'nextPage'
      })
    }
    if (scan.revisions.inserted || scan.revisions.deleted) {
      hazards.push({
        kind: 'trackedChanges',
        paragraphIndex: paragraph.index,
        detail: `${scan.revisions.deleted} 删除 / ${scan.revisions.inserted} 插入，作者 ${scan.revisions.authors.join('、') || '未知'}`
      })
    }
    if (scan.inlineSdt) {
      paragraph.inContentControl = true
      hazards.push({ kind: 'contentControl', paragraphIndex: paragraph.index, detail: 'inline sdt' })
    }
    if (scan.fieldInstr) {
      hazards.push({ kind: 'field', paragraphIndex: paragraph.index, detail: scan.fieldInstr })
    }
    if (first(p, W('commentRangeStart')) || first(p, W('commentReference'))) {
      hazards.push({ kind: 'comment', paragraphIndex: paragraph.index, detail: 'comment range' })
    }
    if (bookmark) {
      hazards.push({ kind: 'bookmark', paragraphIndex: paragraph.index, detail: bookmark.attrs[W('name')] ?? '' })
    }
    if (scan.hasImage) {
      hazards.push({ kind: 'drawing', paragraphIndex: paragraph.index, detail: 'inline/anchored drawing' })
    }
    if (paragraph.inContentControl) {
      hazards.push({ kind: 'contentControl', paragraphIndex: paragraph.index, detail: 'block-level sdt' })
    }

    // Text boxes: render their inner paragraphs right after the host, tagged
    // so the UI can show them as boxes and the writer can refuse them.
    for (const box of findAll(p, W('txbxContent'))) {
      for (const inner of box.children) {
        if (inner.tag === W('p')) addParagraph(inner, { kind: 'textbox' }, src)
      }
      hazards.push({ kind: 'textbox', paragraphIndex: paragraph.index, detail: 'w:txbxContent' })
    }
  }

  const visitBlock = (el: XmlElement, inSdt = false): void => {
    for (const child of el.children) {
      switch (child.tag) {
        case W('p'):
          addParagraph(child, { kind: 'body', inContentControl: inSdt })
          break
        case W('tbl'): {
          const tableIndex = tableCounter++
          const depth = tableDepth.get(child.start) ?? 0
          const rows = child.children.filter((c) => c.tag === W('tr'))
          rows.forEach((row, rowIndex) => {
            let col = 0
            for (const cell of row.children) {
              if (cell.tag !== W('tc')) continue
              const tcPr = first(cell, W('tcPr'))
              const span = Number((tcPr ? first(tcPr, W('gridSpan'))?.attrs[W('val')] : undefined) ?? 1)
              for (const inner of cell.children) {
                if (inner.tag === W('p')) {
                  addParagraph(inner, {
                    kind: 'tableCell',
                    table: { tableIndex, row: rowIndex, col, depth }
                  })
                } else if (inner.tag === W('tbl')) {
                  hazards.push({ kind: 'nestedTable', paragraphIndex: paragraphs.length - 1, detail: '表格嵌套' })
                  tableDepth.set(inner.start, depth + 1)
                  visitBlock(cell)
                  break
                } else if (inner.tag === W('sdt')) {
                  hazards.push({ kind: 'contentControl', paragraphIndex: paragraphs.length, detail: 'sdt in cell' })
                  visitBlock(inner, true)
                }
              }
              col += Number.isFinite(span) && span > 0 ? span : 1
            }
          })
          break
        }
        case W('sdt'): {
          const sdtPr = first(child, W('sdtPr'))
          const alias = (sdtPr ? first(sdtPr, W('alias'))?.attrs[W('val')] : '') ?? ''
          // Everything inside an sdt is written by Word's control machinery;
          // the paragraphs are still shown, but never offered for editing.
          const content = first(child, W('sdtContent'))
          if (content) {
            for (const inner of content.children) {
              if (inner.tag === W('p')) addParagraph(inner, { kind: 'body', inContentControl: true })
              else visitBlock(content, true)
            }
          }
          hazards.push({ kind: 'contentControl', paragraphIndex: paragraphs.length - 1, detail: alias || 'block sdt' })
          break
        }
        case W('altChunk'):
          hazards.push({ kind: 'altChunk', paragraphIndex: paragraphs.length, detail: 'altChunk' })
          break
        case W('customXml'):
          visitBlock(child, inSdt)
          break
        default:
          break
      }
    }
  }

  const tableDepth = new Map<number, number>()
  visitBlock(body)

  // Footnotes: read them so the UI can show the note behind a reference.
  const footnotes = new Map<number, string>()
  if (parts.footnotesXml) {
    const fn = scanXml(parts.footnotesXml)
    for (const note of fn.roots.flatMap((r) => findAll(r, W('footnote')))) {
      const id = Number(note.attrs[W('id')] ?? 0)
      // id -1/0 are the separator paragraphs Word requires, not real notes.
      if (!Number.isFinite(id) || id <= 0) continue
      const texts: string[] = []
      for (const p of findAll(note, W('p'))) texts.push(scanParagraph(parts.footnotesXml!, p).text)
      footnotes.set(id, texts.join('\n').trim())
      for (const p of findAll(note, W('p'))) addParagraph(p, { kind: 'footnote', footnoteId: id }, parts.footnotesXml!)
    }
  }

  if (parts.commentsXml && /<w:comment\b/.test(parts.commentsXml)) {
    const count = (parts.commentsXml.match(/<w:comment\b/g) ?? []).length
    if (count && !hazards.some((h) => h.kind === 'comment')) {
      hazards.push({ kind: 'comment', paragraphIndex: null, detail: `${count} 条批注（未定位到段落）` })
    }
  }

  return { paragraphs, xml: source, hazards, footnotes }
}

/** Plain text of the whole document, for hashing and the model prompt. */
export function documentText(paragraphs: ParagraphInfo[]): string {
  return paragraphs.map((p) => p.text).join('\n')
}

export { parseStyles, parseNumbering, readRunFormat }

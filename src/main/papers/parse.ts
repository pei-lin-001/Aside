import { createHash } from 'node:crypto'
import { headerTranslation, shouldTranslateHeader, tableHeaderTexts } from './tables.ts'
import type {
  PaperBlock,
  PaperDoc,
  PaperFigureLabel,
  PaperFigurePanel,
  PaperFront,
  PaperUnit
} from '../../shared/paper.ts'

/**
 * MinerU's `content_list` becomes a flow document: no page geometry, but a
 * reading order that keeps the paper's structure. The paper is the source of
 * truth — MinerU's noisy blocks (empty text, stray captions) are forgiven, but
 * no text is invented.
 *
 * Two outputs come out of one pass because they must agree on order: `blocks`
 * (what the reading page draws) and `units` (what the translator translates).
 * They differ by design: a caption's `Fig. 3.` label is kept out of the model's
 * input, a formula and a reference list are never translated, and a figure's
 * own labels (a legend row MinerU emitted as text) are attached to the figure
 * instead of running as paragraphs.
 */

const DROP_TYPES = new Set(['header', 'footer', 'page_number'])
const TERMINAL = /[.!?。！？:：;；]\s*$/
const TOP_SECTIONS = new Set([
  'abstract',
  'introduction',
  'related work',
  'method',
  'methods',
  'methodology',
  'experiments',
  'experimental results',
  'results',
  'discussion',
  'conclusion',
  'conclusions',
  'acknowledgment',
  'acknowledgments',
  'acknowledgements',
  'references'
])

export const clean = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim()

export function isTerminalParagraph(text: string): boolean {
  const value = clean(text)
  if (!value) return false
  // A citation after the final stop does not hide the stop. A citation alone
  // is not a sentence terminator.
  const withoutCitation = value
    .replace(/\s*\[\d+(?:\s*[,–—\-]\s*\d+)*\](?:\s*[–—\-]\s*\[\d+\])?\s*$/g, '')
    .trim()
  const tail = withoutCitation.replace(/["'”’»)\]]+$/g, '').trim()
  return TERMINAL.test(tail)
}

export function startsLowercase(text: string): boolean {
  const value = clean(text)
  const match = value.match(/^[\s"'“‘（(]*([A-Za-z])/)
  if (!match) return false
  return match[1] === match[1].toLowerCase() && match[1] !== match[1].toUpperCase()
}

/**
 * MinerU splits a paragraph when a column or page ends without a period and
 * the next fragment starts lowercase. That is deliberately narrow: a new
 * sentence starting uppercase is never swallowed, even when the previous block
 * forgot its period.
 */
export function shouldMergeParagraph(previous: string, next: string): boolean {
  if (!previous || !next) return false
  return !isTerminalParagraph(previous) && startsLowercase(next)
}

export function mergeParagraphTexts(texts: string[]): string[] {
  const out: string[] = []
  for (const text of texts) {
    const value = clean(text)
    if (!value) continue
    const last = out[out.length - 1]
    if (last !== undefined && shouldMergeParagraph(last, value)) out[out.length - 1] = `${last} ${value}`
    else out.push(value)
  }
  return out
}

export function isReferencesHeading(text: string): boolean {
  const value = clean(text)
    .replace(/^[IVXLCDM]+\.\s*/i, '')
    .replace(/^REFERENCES?\s*$/i, 'REFERENCES')
  return /^REFERENCES?$/i.test(value)
}

export function isAbstractHeading(text: string): boolean {
  return /^abstract$/i.test(clean(text))
}

export function isIndexTerms(text: string): boolean {
  return /^(index terms|keywords)\b/i.test(clean(text))
}

export function isFigureCaption(text: string): boolean {
  return /^(fig\.?|figure)\s*\d+/i.test(clean(text))
}

export function isTableCaption(text: string): boolean {
  return /^(table|tab\.)\s*[IVXLCDM\d]+/i.test(clean(text))
}

export function splitAbstract(text: string): { label: string; body: string } {
  const value = clean(text)
  const match = value.match(/^abstract\s*[—:-]\s*(.*)$/is)
  if (!match) return { label: 'Abstract', body: value }
  return { label: 'Abstract', body: match[1].trim() }
}

export function splitIndexTerms(text: string): string {
  const value = clean(text)
  const match = value.match(/^(?:index terms|keywords)\s*[—:-]?\s*(.*)$/is)
  return match ? match[1].trim() : value
}

export function splitNumberPrefix(text: string): { prefix: string; rest: string } {
  const value = clean(text)
  const match = value.match(/^((?:[IVXLCDM]+\.)|(?:[A-Z]\.)|(?:\d+\))|(?:[a-z]\)))\s+(.+)$/)
  if (!match) return { prefix: '', rest: value }
  return { prefix: match[1], rest: match[2] }
}

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }
const ROMAN_VALUES: [number, string][] = [
  [1000, 'M'],
  [900, 'CM'],
  [500, 'D'],
  [400, 'CD'],
  [100, 'C'],
  [90, 'XC'],
  [50, 'L'],
  [40, 'XL'],
  [10, 'X'],
  [9, 'IX'],
  [5, 'V'],
  [4, 'IV'],
  [1, 'I']
]

export function romanToNumber(value: string): number | null {
  const text = String(value).toUpperCase()
  if (!/^[IVXLCDM]+$/.test(text)) return null
  let total = 0
  for (let i = 0; i < text.length; i += 1) {
    const current = ROMAN[text[i]]
    const next = ROMAN[text[i + 1]] ?? 0
    total += current < next ? -current : current
  }
  return total
}

export function numberToRoman(value: number): string {
  let left = Number(value)
  if (!Number.isInteger(left) || left <= 0) return String(value)
  let out = ''
  for (const [amount, numeral] of ROMAN_VALUES) {
    while (left >= amount) {
      out += numeral
      left -= amount
    }
  }
  return out
}

export function captionNumber(text: string, kind: 'figure' | 'table' = 'figure'): number | null {
  const value = clean(text)
  if (kind === 'table') {
    const match = value.match(/^(?:table|tab\.)\s+([IVXLCDM]+|\d+)/i)
    if (!match) return null
    return /^\d+$/.test(match[1]) ? Number(match[1]) : romanToNumber(match[1])
  }
  const match = value.match(/^(?:fig\.?|figure)\s+(\d+)/i)
  return match ? Number(match[1]) : null
}

export function headingLevel(text: string, textLevel = 2): 1 | 2 {
  const value = clean(text)
  // C. and D. are IEEE subsections, not section C/D. A real top-level
  // Roman section is I, V, X or has at least two numerals.
  if (/^(?:[IVXLCDM]{2,}|I|V|X)\.\s+/i.test(value)) return 1
  if (/^[A-Z]\.\s+/.test(value)) return 2
  if (TOP_SECTIONS.has(value.replace(/[.:]$/, '').toLowerCase())) return 1
  return textLevel >= 2 ? 2 : 1
}

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * MinerU's layout spans carry no font size, but body line boxes and the
 * repeated baseline pitch are enough to recover the original rhythm. A 10pt
 * IEEE body has ~9-10pt line boxes and a ~11-12pt pitch.
 */
export function measureTypography(layout: any): { lineBox: number; linePitch: number } {
  const boxes: number[] = []
  const pitches: number[] = []
  for (const page of layout?.pdf_info ?? []) {
    for (const block of page?.para_blocks ?? []) {
      if (block.type !== 'text') continue
      const lines: any[] = block.lines ?? []
      for (const line of lines) {
        const bbox = line?.bbox
        if (!bbox) continue
        const height = bbox[3] - bbox[1]
        if (height >= 6 && height <= 14) boxes.push(height)
      }
      for (let i = 1; i < lines.length; i += 1) {
        const previous = lines[i - 1]?.bbox
        const current = lines[i]?.bbox
        if (!previous || !current) continue
        const pitch = current[1] - previous[1]
        if (pitch >= 8 && pitch <= 18) pitches.push(pitch)
      }
    }
  }
  return {
    lineBox: Math.round((median(boxes) || 10) * 10) / 10,
    linePitch: Math.round((median(pitches) || 12) * 10) / 10
  }
}

export interface Geometry {
  pageWidth: number
  pageHeight: number
  columns: 1 | 2
  wideThreshold: number
}

/**
 * The two column boxes come from layout.json. Only short text blocks vote, so
 * the spanning title and full-width figures do not pull the estimate toward
 * the page centre.
 */
export function columnGeometry(layout: any, pageSize: [number, number]): Geometry {
  const [pageWidth, pageHeight] = pageSize
  const blocks: number[][] = []
  for (const page of layout?.pdf_info ?? []) {
    for (const block of page?.para_blocks ?? []) {
      const bbox = block?.bbox
      if (!bbox || block.type !== 'text') continue
      const width = bbox[2] - bbox[0]
      if (width > pageWidth * 0.62 || width < pageWidth * 0.15) continue
      blocks.push(bbox)
    }
  }
  const left = blocks.filter((bbox) => bbox[0] < pageWidth * 0.45 && bbox[2] < pageWidth * 0.55)
  const right = blocks.filter((bbox) => bbox[0] >= pageWidth * 0.45 && bbox[2] > pageWidth * 0.55)
  const leftStart = median(left.map((bbox) => bbox[0])) || pageWidth * 0.073
  const rightStart = median(right.map((bbox) => bbox[0])) || pageWidth * 0.51
  const leftEnd = median(left.map((bbox) => bbox[2])) || pageWidth * 0.49
  const rightEnd = median(right.map((bbox) => bbox[2])) || pageWidth * 0.925
  const marginLeft = Math.round(Math.min(leftStart, rightStart))
  const marginRight = Math.round(pageWidth - Math.max(leftEnd, rightEnd))
  const columns: 1 | 2 = right.length ? 2 : 1
  const gap = columns === 2 ? Math.max(4, Math.round(rightStart - leftEnd)) : 0
  const bodyWidth = pageWidth - marginLeft - marginRight - gap * (columns - 1)
  const columnWidth = bodyWidth / columns
  return {
    pageWidth,
    pageHeight,
    columns,
    wideThreshold: columnWidth * 1.15
  }
}

function pageSizeOf(layout: any): [number, number] {
  const size = layout?.pdf_info?.[0]?.page_size
  if (Array.isArray(size) && size.length >= 2) return [Number(size[0]), Number(size[1])]
  return [612, 792]
}

function bboxWidthInPoints(bbox: unknown, pageWidth: number): number {
  if (!Array.isArray(bbox)) return 0
  return ((bbox[2] - bbox[0]) / 1000) * pageWidth
}

function unionBBox(boxes: unknown[]): number[] | null {
  const valid = boxes.filter(
    (bbox): bbox is number[] => Array.isArray(bbox) && bbox.length >= 4
  )
  if (!valid.length) return null
  return [
    Math.min(...valid.map((bbox) => bbox[0])),
    Math.min(...valid.map((bbox) => bbox[1])),
    Math.max(...valid.map((bbox) => bbox[2])),
    Math.max(...valid.map((bbox) => bbox[3]))
  ]
}

function textArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(clean).filter(Boolean) : []
}

// --- blocks as the parser builds them (before ids and order exist) ---------

interface HeadingItem {
  type: 'heading'
  source: string
  level: 1 | 2
  label: string
  sectionPath: string[]
  references?: boolean
}

interface TextItem {
  type: 'text'
  source: string
  sectionPath: string[]
  pageIdx: number
  figureLabel?: { src: string; box: unknown }
}

interface FigureItem {
  type: 'figure'
  panels: PaperFigurePanel[]
  panelLabels: string[]
  caption: string
  pageIdx: number
  bbox: unknown
  order: number
  number: number
  wide: boolean
}

interface TableItem {
  type: 'table'
  html: string
  caption: string
  captions: string[]
  pageIdx: number
  bbox: unknown
  order: number
  number: number
  wide: boolean
}

interface EquationItem {
  type: 'equation'
  latex: string
  number: string
  source: string
}

interface CodeItem {
  type: 'code'
  source: string
  caption: string
}

interface ReferencesItem {
  type: 'references'
  entries: string[]
}

interface FootnoteItem {
  type: 'footnote'
  source: string
}

type Item =
  | HeadingItem
  | TextItem
  | FigureItem
  | TableItem
  | EquationItem
  | CodeItem
  | ReferencesItem
  | FootnoteItem

function pickFigureCaption(block: any): { caption: string; panels: string[] } {
  const captions = textArray(block.image_caption ?? block.chart_caption ?? [])
  const full = captions.filter(isFigureCaption)
  if (full.length)
    return { caption: full[full.length - 1], panels: captions.filter((x) => !full.includes(x)) }
  if (captions.length === 1) return { caption: captions[0], panels: [] }
  return { caption: '', panels: captions }
}

function pickTableCaption(block: any): string {
  const captions = textArray(block.table_caption ?? [])
  if (!captions.length) return ''
  const labelled = captions.filter(isTableCaption)
  const descriptions = captions.filter((x) => !isTableCaption(x))
  if (labelled.length > 1 && descriptions.length === 0) return labelled[labelled.length - 1]
  if (labelled.length) return [labelled[0], ...descriptions].join(' ')
  return descriptions.join(' ')
}

function tableCaptionLabel(caption: string): string {
  if (!caption) return ''
  const match = caption.match(/^(table|tab\.)\s+[IVXLCDM\d]+/i)
  return match ? match[0] : ''
}

/**
 * A figure's `src` is relative to the paper's folder, which is what
 * `aside://paper/<id>/<src>` resolves against. MinerU names its figures
 * `images/<file>` inside the zip's own prefix, and the zip is installed under
 * `mineru/`, so the folder is folded in here — the one place that knows both.
 */
function panelSource(raw: unknown): string {
  const name = String(raw ?? '').trim()
  if (!name) return ''
  const at = name.lastIndexOf('images/')
  if (at >= 0) return `mineru/${name.slice(at)}`
  return name.startsWith('mineru/') ? name : `mineru/${name}`
}

function figureItem(block: any): FigureItem {
  const picked = pickFigureCaption(block)
  return {
    type: 'figure',
    panels: [{ src: panelSource(block.img_path), label: '' }],
    panelLabels: picked.panels,
    caption: picked.caption,
    pageIdx: Number(block.page_idx ?? 0),
    bbox: block.bbox ?? null,
    order: 0,
    number: 0,
    wide: false
  }
}

function tableItem(block: any): TableItem {
  const caption = pickTableCaption(block)
  return {
    type: 'table',
    html: String(block.table_body ?? ''),
    caption,
    captions: textArray(block.table_caption ?? []),
    pageIdx: Number(block.page_idx ?? 0),
    bbox: block.bbox ?? null,
    order: 0,
    number: 0,
    wide: false
  }
}

function equationItem(block: any): EquationItem {
  const raw = clean(block.text ?? '')
  const match = raw.match(/\$\$([\s\S]*?)\$\$/)
  const latex = (match ? match[1] : raw).trim()
  const tag = latex.match(/\\tag\{([^}]+)\}/)
  const number = tag ? tag[1] : ''
  const body = latex.replace(/\\tag\{[^}]+\}/g, '').trim()
  return { type: 'equation', latex: body, number, source: raw }
}

function codeItem(block: any): CodeItem {
  return {
    type: 'code',
    source: String(block.code_body ?? '').trim(),
    caption: textArray(block.code_caption ?? []).join(' ')
  }
}

function attachDetachedCaptions(items: Item[]): void {
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (item.type !== 'text' || !isFigureCaption(item.source)) continue
    let target = -1
    for (let j = i - 1; j >= 0; j -= 1) {
      const candidate = items[j]
      if (candidate.type === 'figure') {
        if (
          !candidate.caption &&
          (candidate.pageIdx === item.pageIdx || Math.abs(candidate.pageIdx - item.pageIdx) <= 1)
        )
          target = j
        break
      }
    }
    if (target < 0) continue
    ;(items[target] as FigureItem).caption = item.source
    items.splice(i, 1)
    i -= 1
  }
}

function groupFigures(items: Item[]): Item[] {
  const out: Item[] = []
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (item.type !== 'figure') {
      out.push(item)
      continue
    }
    const run = [item]
    let j = i + 1
    while (j < items.length) {
      const next = items[j]
      if (next.type !== 'figure' || next.pageIdx !== item.pageIdx) break
      run.push(next)
      j += 1
    }
    // A run with one caption is one figure with panels. A run with two or more
    // captions is two figures that happened to be adjacent: close the first
    // group when the next caption arrives, so panels after a caption stay with
    // that caption.
    const groups: FigureItem[][] = []
    let current: FigureItem[] = []
    let hasCaption = false
    for (const figure of run) {
      const full = isFigureCaption(figure.caption)
      if (full && hasCaption) {
        groups.push(current)
        current = []
        hasCaption = false
      }
      current.push(figure)
      if (full) hasCaption = true
    }
    if (current.length) groups.push(current)
    for (const group of groups) {
      if (group.length === 1) {
        out.push(group[0])
        continue
      }
      const full = group.filter((figure) => isFigureCaption(figure.caption))
      const caption = full[0]?.caption ?? group.find((figure) => figure.caption)?.caption ?? ''
      const panels: PaperFigurePanel[] = []
      for (const figure of group) {
        const labels = figure.panelLabels.length ? figure.panelLabels : ['']
        figure.panels.forEach((panel, index) => {
          panels.push({ src: panel.src, label: labels[index] ?? '' })
        })
      }
      out.push({
        ...group[0],
        panels,
        panelLabels: [],
        caption,
        bbox: unionBBox(group.map((figure) => figure.bbox)),
        pageIdx: Math.min(...group.map((figure) => figure.pageIdx))
      })
    }
    i = j - 1
  }
  return out
}

function distributeTableCaptions(items: Item[]): void {
  const tables = items.filter((item): item is TableItem => item.type === 'table')
  for (let i = 0; i < tables.length; i += 1) {
    const table = tables[i]
    const labelled = table.captions.filter(isTableCaption)
    if (labelled.length < 2) continue
    const previous = tables[i - 1]
    const next = tables[i + 1]
    if (previous && !previous.caption) {
      // TABLE IV in this block's caption can belong to the uncaptioned table
      // before it (MinerU sometimes attaches two captions to one table).
      previous.caption = labelled[0]
      table.caption = labelled[labelled.length - 1]
    } else if (next && !next.caption) {
      next.caption = [labelled[1], next.caption].filter(Boolean).join(' ')
      table.caption = labelled[0]
    }
  }
}

function assignNumbers(items: Item[], geometry: Geometry): void {
  let figure = 0
  let table = 0
  let nextTable = 1
  for (const item of items) {
    if (item.type === 'figure') {
      figure += 1
      const number = captionNumber(item.caption, 'figure')
      item.order = figure
      item.number = number ?? figure
      item.wide = bboxWidthInPoints(item.bbox, geometry.pageWidth) > geometry.wideThreshold
    }
    if (item.type === 'table') {
      table += 1
      const number = captionNumber(item.caption, 'table')
      item.order = table
      item.number = number ?? Math.max(table, nextTable)
      nextTable = item.number + 1
      if (item.caption && !tableCaptionLabel(item.caption))
        item.caption = `TABLE ${numberToRoman(item.number)} ${item.caption}`
      item.wide = bboxWidthInPoints(item.bbox, geometry.pageWidth) > geometry.wideThreshold
    }
  }
}

function referencedNumber(text: string, kind: 'figure' | 'table'): number[] {
  const pattern =
    kind === 'table' ? /(?:table|tab\.)\s+([IVXLCDM]+|\d+)/gi : /(?:fig\.?|figure)\s+(\d+)/gi
  const found: number[] = []
  for (const match of text.matchAll(pattern)) {
    const number =
      kind === 'table' && !/^\d+$/.test(match[1]) ? romanToNumber(match[1]) : Number(match[1])
    if (number) found.push(number)
  }
  return found
}

function firstReference(texts: TextItem[], kind: 'figure' | 'table', number: number): number {
  for (let i = 0; i < texts.length; i += 1)
    if (referencedNumber(texts[i].source, kind).includes(number)) return i
  return -1
}

/**
 * Move figures and tables to just after the paragraph that first names them.
 * The original reading-order slot remains the fallback for unreferenced items.
 */
export function placeReferences(items: Item[]): Item[] {
  const textItems = items.filter((item): item is TextItem => item.type === 'text')
  const attachments = new Map<TextItem, Item[]>()
  const moved = new Set<Item>()
  for (const item of items) {
    if (item.type !== 'figure' && item.type !== 'table') continue
    const first = firstReference(textItems, item.type, item.number)
    if (first < 0) continue
    const target = textItems[first]
    if (!attachments.has(target)) attachments.set(target, [])
    attachments.get(target)!.push(item)
    moved.add(item)
  }
  const result: Item[] = []
  for (const item of items) {
    if (moved.has(item)) continue
    result.push(item)
    const attached = attachments.get(item as TextItem)
    if (attached) result.push(...attached)
  }
  return result
}

const SENTENCE_PUNCTUATION = /[.!?。！？;；]/
const FIGURE_LABEL_CHARS = 60
const FIGURE_LABEL_REACH = 8

/**
 * The figure a text block belongs to, if any. MinerU sometimes emits text from
 * inside a figure as a block of its own: a legend row under a plot, an axis
 * label, the `(a) input (b) output` line. Such a label is one short line at the
 * figure's edge or inside it and is not a sentence; running text is multi-line,
 * punctuated or away from any figure.
 */
function labelFigure(
  text: string,
  box: number[] | null,
  figures: { src: string; box: number[] }[] | undefined,
  lineBox: number
): { src: string; box: number[] } | null {
  const value = clean(text)
  if (!value || value.length > FIGURE_LABEL_CHARS || SENTENCE_PUNCTUATION.test(value)) return null
  if (!box || box.length < 4 || !figures?.length) return null
  if (box[3] - box[1] > lineBox * 1.5) return null
  return (
    figures.find((figure) => {
      const inside = box[0] >= figure.box[0] - FIGURE_LABEL_REACH && box[2] <= figure.box[2] + FIGURE_LABEL_REACH
      const gap = Math.max(0, figure.box[1] - box[3], box[1] - figure.box[3])
      return inside && gap <= lineBox * 1.2
    }) ?? null
  )
}

export function isFigureLabel(
  text: string,
  box: number[] | null,
  figures: { src: string; box: number[] }[] | undefined,
  lineBox: number
): boolean {
  return Boolean(labelFigure(text, box, figures, lineBox))
}

/** content_list boxes are page fractions in thousandths, layout boxes are points. */
function boxInPoints(bbox: unknown, pageSize: [number, number]): number[] | null {
  if (!Array.isArray(bbox) || bbox.length < 4) return null
  const [width, height] = pageSize
  return [
    (bbox[0] / 1000) * width,
    (bbox[1] / 1000) * height,
    (bbox[2] / 1000) * width,
    (bbox[3] / 1000) * height
  ]
}

function figureRegions(
  contentList: any[],
  pageSize: [number, number]
): Map<number, { src: string; box: number[] }[]> {
  const pages = new Map<number, { src: string; box: number[] }[]>()
  for (const block of contentList) {
    if (block.type !== 'image' && block.type !== 'chart') continue
    const box = boxInPoints(block.bbox, pageSize)
    if (!box) continue
    const page = Number(block.page_idx ?? 0)
    if (!pages.has(page)) pages.set(page, [])
    pages.get(page)!.push({ src: panelSource(block.img_path), box })
  }
  return pages
}

interface ParsedContent {
  front: PaperFront
  items: Item[]
  footnotes: string[]
  references: string[]
  referencesHeading: HeadingItem | null
}

function parseContentBlocks(
  contentList: any[],
  { pageSize, lineBox }: { pageSize: [number, number]; lineBox: number }
): ParsedContent {
  const regions = figureRegions(contentList, pageSize)
  const items: Item[] = []
  let top = ''
  let sub = ''
  let pending: TextItem | null = null
  let inReferences = false
  let referencesHeading: HeadingItem | null = null
  const footnotes: string[] = []
  const references: string[] = []
  const front: PaperFront = {
    title: '',
    authors: [],
    abstract: '',
    abstractLabel: 'Abstract',
    indexTerms: '',
    meta: []
  }

  const titleIndex = contentList.findIndex(
    (block) => block.type === 'text' && Number(block.text_level) === 1
  )
  const titleBlock =
    titleIndex >= 0 ? contentList[titleIndex] : contentList.find((block) => clean(block.text))
  if (titleBlock) front.title = clean(titleBlock.text)
  const start = titleIndex >= 0 ? titleIndex + 1 : 1

  let abstractStart = -1
  let abstractIsInline = false
  for (let i = start; i < contentList.length; i += 1) {
    const block = contentList[i]
    if (DROP_TYPES.has(block.type)) continue
    const text = clean(block.text)
    if (!text) continue
    if (isAbstractHeading(text) && Number(block.text_level) >= 2) {
      abstractStart = i
      break
    }
    if (/^abstract\s*[—:-]/i.test(text)) {
      abstractStart = i
      abstractIsInline = true
      break
    }
  }

  if (abstractStart >= 0) {
    for (let i = start; i < abstractStart; i += 1) {
      const block = contentList[i]
      if (DROP_TYPES.has(block.type)) continue
      const text = clean(block.text)
      if (text && !Number(block.text_level)) front.authors.push(text)
    }
    const block = contentList[abstractStart]
    if (abstractIsInline) {
      const split = splitAbstract(block.text)
      front.abstract = split.body
      front.abstractLabel = split.label
    } else {
      let end = abstractStart + 1
      const abstractParts: string[] = []
      while (end < contentList.length) {
        const next = contentList[end]
        if (DROP_TYPES.has(next.type)) {
          end += 1
          continue
        }
        if (Number(next.text_level) >= 2) break
        const text = clean(next.text)
        if (text) abstractParts.push(text)
        end += 1
      }
      front.abstract = abstractParts.join(' ')
      front.abstractLabel = clean(block.text)
      abstractStart = end - 1
    }
  }

  const bodyStart = abstractStart >= 0 ? abstractStart + 1 : start
  for (let i = bodyStart; i < contentList.length; i += 1) {
    const block = contentList[i]
    if (DROP_TYPES.has(block.type)) continue
    if (block.type === 'page_footnote') {
      const text = clean(block.text)
      if (text && !footnotes.includes(text)) footnotes.push(text)
      pending = null
      continue
    }
    if (inReferences) {
      if (block.type === 'list' && block.sub_type === 'ref_text')
        references.push(...textArray(block.list_items))
      continue
    }
    const text = clean(block.text)
    if (block.type === 'text' || block.type === 'list') {
      if (!text && block.type === 'text') continue
      if (block.type === 'text' && isIndexTerms(text)) {
        front.indexTerms = splitIndexTerms(text)
        pending = null
        continue
      }
      if (
        block.type === 'text' &&
        /^(code|data|project)\s*[—-]\s*https?:/i.test(text) &&
        Number(block.text_level) >= 2
      ) {
        front.meta.push(text)
        pending = null
        continue
      }
      if (block.type === 'text' && Number(block.text_level) >= 2) {
        if (isReferencesHeading(text)) {
          referencesHeading = {
            type: 'heading',
            source: clean(text),
            level: 1,
            label: '',
            sectionPath: [clean(text)],
            references: true
          }
          items.push(referencesHeading)
          inReferences = true
          pending = null
          top = 'REFERENCES'
          sub = ''
          continue
        }
        const level = headingLevel(text, Number(block.text_level))
        if (level === 1) {
          top = text
          sub = ''
        } else {
          sub = text
        }
        const parts = splitNumberPrefix(text)
        items.push({
          type: 'heading',
          source: parts.rest,
          level,
          label: parts.prefix,
          sectionPath: [top, sub].filter(Boolean)
        })
        pending = null
        continue
      }
      if (block.type === 'text') {
        const page = Number(block.page_idx ?? 0)
        const region = labelFigure(text, boxInPoints(block.bbox, pageSize), regions.get(page), lineBox)
        if (region) {
          // The label carries no meaning of its own and is not translated; it is
          // still the previous paragraph the next one is translated against, so
          // it stays in the flow until the units are built.
          const item: TextItem = {
            type: 'text',
            source: text,
            sectionPath: [top, sub].filter(Boolean),
            pageIdx: page,
            figureLabel: { src: region.src, box: block.bbox }
          }
          items.push(item)
          pending = item
          continue
        }
      }
      if (block.type === 'list') {
        if (block.sub_type === 'ref_text') {
          references.push(...textArray(block.list_items))
          inReferences = true
          pending = null
          continue
        }
        const entries = textArray(block.list_items)
        if (entries.length) {
          items.push({
            type: 'text',
            source: entries.join(' '),
            sectionPath: [top, sub].filter(Boolean),
            pageIdx: Number(block.page_idx ?? 0)
          })
        }
        pending = null
        continue
      }
      if (
        pending &&
        shouldMergeParagraph(pending.source, text) &&
        pending.sectionPath.join('\u0000') === [top, sub].filter(Boolean).join('\u0000')
      ) {
        pending.source = `${pending.source} ${text}`
      } else {
        pending = {
          type: 'text',
          source: text,
          sectionPath: [top, sub].filter(Boolean),
          pageIdx: Number(block.page_idx ?? 0)
        }
        items.push(pending)
      }
      continue
    }

    if (block.type === 'equation') {
      items.push(equationItem(block))
      pending = null
      continue
    }
    if (block.type === 'image' || block.type === 'chart') {
      items.push(figureItem(block))
      pending = null
      continue
    }
    if (block.type === 'table') {
      items.push(tableItem(block))
      pending = null
      continue
    }
    if (block.type === 'code') {
      const source = String(block.code_body ?? '').trim()
      if (/algorithm/i.test(source)) items.push(codeItem(block))
      pending = null
    }
  }

  attachDetachedCaptions(items)
  const grouped = groupFigures(items)
  distributeTableCaptions(grouped)
  return { front, items: grouped, footnotes, references, referencesHeading }
}

// --- ids ------------------------------------------------------------------

const SOURCE_HASH_CHARS = 8

/**
 * A block's id: its place in the reading order plus a hash of its source, so a
 * re-parse of the same PDF produces the same id for unchanged text, and a
 * changed block is a different id rather than a silently different block.
 */
export function makeBlockId(order: number, source: string): string {
  return `b${String(order).padStart(3, '0')}-${createHash('sha256').update(source).digest('hex').slice(0, SOURCE_HASH_CHARS)}`
}

/** The source text an id's hash was taken from, for a block: used by tests. */
export function blockSourceOf(block: PaperBlock): string {
  switch (block.kind) {
    case 'heading':
    case 'paragraph':
    case 'footnote':
      return block.source
    case 'formula':
      return block.source
    case 'figure':
      return block.caption || block.panels.map((panel) => panel.src).join(' ')
    case 'table':
      return block.caption || block.html
    case 'code':
      return block.source
    case 'references':
      return block.entries.join('\n')
  }
}

// --- figure labels --------------------------------------------------------

/** Where a label sits in the figure's own width, as a percentage. */
function labelPosition(figure: FigureItem, block: TextItem): number {
  const box = figure.bbox as number[] | null
  const label = block.figureLabel?.box as number[] | null
  if (!Array.isArray(box) || box[2] <= box[0] || !Array.isArray(label)) return 50
  const centre = (label[0] + label[2]) / 2
  const percent = ((centre - box[0]) / (box[2] - box[0])) * 100
  return Math.round(Math.min(100, Math.max(0, percent)) * 10) / 10
}

/** The line box a label row is set in, as a share of the figure width (cqw). */
function labelLine(figure: FigureItem, blocks: TextItem[], pageSize: [number, number]): number | null {
  const box = figure.bbox as number[] | null
  if (!Array.isArray(box) || box[2] <= box[0]) return null
  const width = ((box[2] - box[0]) / 1000) * pageSize[0]
  const heights = blocks.map((block) => {
    const label = block.figureLabel?.box as number[]
    return ((label[3] - label[1]) / 1000) * pageSize[1]
  })
  const height = Math.max(...heights)
  if (!(width > 0) || !(height > 0)) return null
  return (height / width) * 100
}

/**
 * The label block's bbox is the row's line box, not its type size: the font is
 * that box over the leading the strip sets the row in, which gives the size
 * printed in the image.
 */
const LABEL_LEADING = 1.2
/** Rough advance of a serif label, enough to tell that two labels collide. */
const LABEL_ADVANCE = 0.62

function fitLabelSize(labels: { text: string; x: number }[], size: number): number {
  let fitted = size
  for (let i = 1; i < labels.length; i += 1) {
    const gap = labels[i].x - labels[i - 1].x
    if (!(gap > 0)) continue
    const need = ((labels[i - 1].text.length + labels[i].text.length) / 2) * LABEL_ADVANCE * fitted
    if (need > gap) fitted *= gap / need
  }
  return Math.round(fitted * 100) / 100
}

// --- the finished document ------------------------------------------------

export interface ParsedStructure {
  doc: PaperDoc
  units: PaperUnit[]
}

export interface ParseInput {
  paperId: string
  contentList: any[]
  layout: any
}

/**
 * The whole structure step: MinerU's two JSON files in, the doc and its
 * translation units out. Throws when MinerU's output is not usable, with a
 * reason the reader can act on.
 */
export function parseStructure({ paperId, contentList, layout }: ParseInput): ParsedStructure {
  if (!Array.isArray(contentList) || !contentList.length)
    throw new Error('MinerU 没有返回正文内容')
  const pageSize = pageSizeOf(layout)
  const geometry = columnGeometry(layout, pageSize)
  const typography = measureTypography(layout)
  const parsed = parseContentBlocks(contentList, { pageSize, lineBox: typography.lineBox })

  assignNumbers(parsed.items, geometry)
  parsed.items = placeReferences(parsed.items)
  if (parsed.referencesHeading && parsed.references.length) {
    const at = parsed.items.indexOf(parsed.referencesHeading)
    if (at >= 0) parsed.items.splice(at + 1, 0, { type: 'references', entries: parsed.references })
  } else if (parsed.references.length) {
    parsed.items.push({ type: 'references', entries: parsed.references })
  }
  const items: (Item | FootnoteItem)[] = [...parsed.items]
  for (const footnote of parsed.footnotes) items.push({ type: 'footnote', source: footnote })

  // Figure labels leave the flow here, once the units have seen them as the
  // previous paragraph: a label's own translation would be thrown away, so it
  // never becomes a unit.
  const figures = items.filter((item): item is FigureItem => item.type === 'figure')
  const attached = new Map<FigureItem, TextItem[]>()
  const flow: Item[] = []
  for (const item of items) {
    if (item.type !== 'text' || !item.figureLabel) {
      flow.push(item)
      continue
    }
    const figure = figures.find(
      (candidate) =>
        candidate.pageIdx === item.pageIdx &&
        candidate.panels.some((panel) => panel.src === item.figureLabel?.src)
    )
    if (!figure) {
      // Losing a label would lose information: an orphan stays in the flow.
      flow.push(item)
      continue
    }
    if (!attached.has(figure)) attached.set(figure, [])
    attached.get(figure)!.push(item)
  }

  const labelBlocks = new Map<FigureItem, PaperFigureLabel[]>()
  const labelSizes = new Map<FigureItem, number>()
  for (const [figure, blocks] of attached) {
    const labels = blocks
      .map((block) => ({ text: block.source, x: labelPosition(figure, block) }))
      .sort((a, b) => a.x - b.x)
    labelBlocks.set(figure, labels)
    const line = labelLine(figure, blocks, pageSize)
    if (line) labelSizes.set(figure, fitLabelSize(labels, Math.round((line / LABEL_LEADING) * 100) / 100))
  }

  // Blocks, in reading order, with their ids.
  const blocks: PaperBlock[] = []
  for (let index = 0; index < flow.length; index += 1) {
    const item: Item = flow[index]
    const base = { id: '', order: index }
    if (item.type === 'heading') {
      blocks.push({
        ...base,
        id: makeBlockId(index, item.source),
        kind: 'heading',
        level: item.level,
        label: item.label,
        source: item.source,
        ...(item.references ? { references: true } : {})
      })
    } else if (item.type === 'text') {
      blocks.push({
        ...base,
        id: makeBlockId(index, item.source),
        kind: 'paragraph',
        source: item.source,
        sectionPath: item.sectionPath
      })
    } else if (item.type === 'figure') {
      blocks.push({
        ...base,
        id: makeBlockId(index, blockSourceOf({ ...base, kind: 'figure', panels: item.panels, caption: item.caption, number: item.number, wide: item.wide } as PaperBlock)),
        kind: 'figure',
        panels: item.panels,
        caption: item.caption,
        number: item.number,
        wide: item.wide,
        ...(labelBlocks.has(item) ? { labels: labelBlocks.get(item) } : {}),
        ...(labelSizes.has(item) ? { labelSize: labelSizes.get(item) } : {})
      })
    } else if (item.type === 'table') {
      blocks.push({
        ...base,
        id: makeBlockId(index, blockSourceOf({ ...base, kind: 'table', html: item.html, caption: item.caption, number: item.number, wide: item.wide, captions: [] } as PaperBlock)),
        kind: 'table',
        html: item.html,
        caption: item.caption,
        number: item.number,
        wide: item.wide,
        captions: item.captions
      })
    } else if (item.type === 'equation') {
      blocks.push({
        ...base,
        id: makeBlockId(index, item.source),
        kind: 'formula',
        latex: item.latex,
        number: item.number,
        source: item.source
      })
    } else if (item.type === 'code') {
      blocks.push({
        ...base,
        id: makeBlockId(index, item.source),
        kind: 'code',
        source: item.source,
        caption: item.caption
      })
    } else if (item.type === 'references') {
      blocks.push({
        ...base,
        id: makeBlockId(index, item.entries.join('\n')),
        kind: 'references',
        entries: item.entries
      })
    } else {
      blocks.push({
        ...base,
        id: makeBlockId(index, item.source),
        kind: 'footnote',
        source: item.source
      })
    }
  }

  const doc: PaperDoc = {
    paperId,
    front: parsed.front,
    blocks,
    pageSize,
    columns: geometry.columns
  }

  return { doc, units: buildUnits(doc) }
}

// --- units ----------------------------------------------------------------

/** The label part of a caption: `Fig. 3.` / `TABLE II`. */
export function captionParts(caption: string, kind: 'figure' | 'table'): { label: string; body: string } {
  const value = String(caption ?? '').trim()
  const pattern =
    kind === 'table'
      ? /^((?:TABLE|Table)\s+[IVXLCDM]+(?:\s*:)?|Table\s+\d+[.:]?)\s*(.*)$/i
      : /^(Fig(?:ure)?\.?\s*\d+[.:]?)\s*(.*)$/i
  const match = value.match(pattern)
  if (!match) return { label: '', body: value }
  return { label: match[1], body: match[2].trim() }
}

/** `I.` / `A.` / `1)` — the numbering a heading's translation must not repeat. */
export function headingParts(source: string): { label: string; body: string } {
  const value = String(source ?? '').trim()
  const match = value.match(/^((?:[IVXLCDM]+\.)|(?:[A-Z]\.)|(?:\d+\))|(?:[a-z]\)))\s+(.+)$/)
  if (!match) return { label: '', body: value }
  return { label: match[1], body: match[2].trim() }
}

/** `Fig. 4.` → `图 4.`, `TABLE II` → `表 II`: the one part that stays in ink. */
export function localizedCaptionLabel(label: string): string {
  return String(label ?? '')
    .replace(/^Fig(?:ure)?\.?\s*/i, '图 ')
    .replace(/^TABLE\s+/i, '表 ')
}

/**
 * The units the translator sees, in reading order. Front matter first, then one
 * unit per translatable block, then a unit per distinct table header.
 */
export function buildUnits(doc: PaperDoc): PaperUnit[] {
  const units: PaperUnit[] = []
  let previous = ''
  const add = (unit: Omit<PaperUnit, 'context'>) => {
    units.push({ ...unit, context: previous })
    return unit
  }

  if (doc.front.title)
    add({
      id: 'front:title',
      kind: 'title',
      source: doc.front.title,
      label: '',
      sectionPath: []
    })
  if (doc.front.abstract) {
    add({
      id: 'front:abstract',
      kind: 'abstract',
      source: doc.front.abstract,
      label: '',
      sectionPath: ['Abstract']
    })
    previous = ''
  }
  if (doc.front.indexTerms)
    add({
      id: 'front:index',
      kind: 'index terms',
      source: doc.front.indexTerms,
      label: '',
      sectionPath: ['Index Terms']
    })
  previous = ''

  const headerSeen = new Set<string>()
  for (const block of doc.blocks) {
    if (block.kind === 'heading') {
      if (block.references) continue
      if (!block.source.trim()) continue
      add({
        id: block.id,
        blockId: block.id,
        kind: 'heading',
        source: block.source,
        label: block.label,
        sectionPath: [block.source]
      })
      continue
    }
    if (block.kind === 'paragraph') {
      add({
        id: block.id,
        blockId: block.id,
        kind: 'paragraph',
        source: block.source,
        label: '',
        sectionPath: block.sectionPath
      })
      previous = block.source
      continue
    }
    if (block.kind === 'figure' && block.caption) {
      const parts = captionParts(block.caption, 'figure')
      if (parts.body)
        add({
          id: block.id,
          blockId: block.id,
          kind: 'figure caption',
          source: parts.body,
          label: parts.label,
          sectionPath: []
        })
      continue
    }
    if (block.kind === 'table') {
      if (block.caption) {
        const parts = captionParts(block.caption, 'table')
        if (parts.body)
          add({
            id: block.id,
            blockId: block.id,
            kind: 'table caption',
            source: parts.body,
            label: parts.label,
            sectionPath: []
          })
      }
      for (const text of tableHeaderTexts(block.html)) {
        if (!shouldTranslateHeader(text) || headerTranslation(text)) continue
        const key = `header:${text}`
        if (headerSeen.has(key)) continue
        headerSeen.add(key)
        add({
          id: key,
          kind: 'table header',
          source: text,
          label: '',
          sectionPath: [],
          tableHeader: text
        })
      }
      continue
    }
    if (block.kind === 'code' && block.caption) {
      const parts = captionParts(block.caption, 'figure')
      if (parts.body)
        add({
          id: block.id,
          blockId: block.id,
          kind: 'code caption',
          source: parts.body,
          label: parts.label,
          sectionPath: []
        })
    }
  }
  return units
}

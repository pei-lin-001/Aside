import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

/**
 * Turns MinerU's content_list into a flow document: no page geometry, but a
 * reading order that keeps the paper's structure.
 *
 * The paper is the source of truth. A parser is expected to be forgiving of
 * MinerU's noisy blocks (empty text, stray captions), but never invent text.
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

export const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()

export function isTerminalParagraph(text) {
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

export function startsLowercase(text) {
  const value = clean(text)
  const match = value.match(/^[\s"'“‘（(]*([A-Za-z])/)
  if (!match) return false
  return match[1] === match[1].toLowerCase() && match[1] !== match[1].toUpperCase()
}

/**
 * MinerU splits a paragraph when a column or page ends without a period and
 * the next fragment starts lowercase. That is deliberately narrow: a new
 * sentence starting uppercase is never swallowed, even when the previous
 * block forgot its period.
 */
export function shouldMergeParagraph(previous, next) {
  if (!previous || !next) return false
  return !isTerminalParagraph(previous) && startsLowercase(next)
}

export function mergeParagraphTexts(texts) {
  const out = []
  for (const text of texts) {
    const value = clean(text)
    if (!value) continue
    if (out.length && shouldMergeParagraph(out[out.length - 1], value)) {
      out[out.length - 1] = `${out[out.length - 1]} ${value}`
    } else {
      out.push(value)
    }
  }
  return out
}

export function isReferencesHeading(text) {
  const value = clean(text)
    .replace(/^[IVXLCDM]+\.\s*/i, '')
    .replace(/^REFERENCES?\s*$/i, 'REFERENCES')
  return /^REFERENCES?$/i.test(value)
}

export function isAbstractHeading(text) {
  return /^abstract$/i.test(clean(text))
}

export function isIndexTerms(text) {
  return /^(index terms|keywords)\b/i.test(clean(text))
}

export function isFigureCaption(text) {
  return /^(fig\.?|figure)\s*\d+/i.test(clean(text))
}

export function isTableCaption(text) {
  return /^(table|tab\.)\s*[IVXLCDM\d]+/i.test(clean(text))
}

export function splitAbstract(text) {
  const value = clean(text)
  const match = value.match(/^abstract\s*[—:-]\s*(.*)$/is)
  if (!match) return { label: 'Abstract', body: value }
  return { label: 'Abstract', body: match[1].trim() }
}

export function splitIndexTerms(text) {
  const value = clean(text)
  const match = value.match(/^(?:index terms|keywords)\s*[—:-]?\s*(.*)$/is)
  return match ? match[1].trim() : value
}

export function splitNumberPrefix(text) {
  const value = clean(text)
  const match = value.match(/^((?:[IVXLCDM]+\.)|(?:[A-Z]\.)|(?:\d+\))|(?:[a-z]\)))\s+(.+)$/)
  if (!match) return { prefix: '', rest: value }
  return { prefix: match[1], rest: match[2] }
}

const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }
const ROMAN_VALUES = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]

export function romanToNumber(value) {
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

export function numberToRoman(value) {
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

export function captionNumber(text, kind = 'figure') {
  const value = clean(text)
  if (kind === 'table') {
    const match = value.match(/^(?:table|tab\.)\s+([IVXLCDM]+|\d+)/i)
    if (!match) return null
    return /^\d+$/.test(match[1]) ? Number(match[1]) : romanToNumber(match[1])
  }
  const match = value.match(/^(?:fig\.?|figure)\s+(\d+)/i)
  return match ? Number(match[1]) : null
}

export function headingLevel(text, textLevel = 2) {
  const value = clean(text)
  // C. and D. are IEEE subsections, not section C/D. A real top-level
  // Roman section is I, V, X or has at least two numerals.
  if (/^(?:[IVXLCDM]{2,}|I|V|X)\.\s+/i.test(value)) return 1
  if (/^[A-Z]\.\s+/.test(value)) return 2
  if (TOP_SECTIONS.has(value.replace(/[.:]$/, '').toLowerCase())) return 1
  return textLevel >= 2 ? 2 : 1
}

function median(values) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * MinerU's layout spans do not carry a font-size field, but body line boxes and
 * the repeated baseline pitch are reliable enough to recover the original
 * rhythm. A 10pt IEEE body has ~9-10pt line boxes and ~11-12pt pitch.
 */
export function measureTypography(layout) {
  const boxes = []
  const pitches = []
  for (const page of layout?.pdf_info ?? []) {
    for (const block of page?.para_blocks ?? []) {
      if (block.type !== 'text') continue
      const lines = block.lines ?? []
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
  const lineBox = median(boxes) || 10
  const linePitch = median(pitches) || 12
  const bodySize = Math.round((((lineBox + linePitch) / 2.05) * 2)) / 2
  return {
    lineBox: Math.round(lineBox * 10) / 10,
    linePitch: Math.round(linePitch * 10) / 10,
    bodySize: Math.max(9.5, Math.min(10.5, bodySize)),
    leading: 1.55
  }
}

/**
 * Body margins and the two column boxes come from layout.json. Only short
 * text blocks vote, so the spanning title and full-width figures do not pull
 * the column estimate toward the page centre.
 */
export function columnGeometry(layout, pageSize) {
  const [pageWidth, pageHeight] = pageSize
  const blocks = []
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
  const columns = right.length ? 2 : 1
  const rawGap = columns === 2 ? rightStart - leftEnd : 0
  const gap = columns === 2 ? Math.max(4, Math.round(rawGap)) : 0
  const bodyWidth = pageWidth - marginLeft - marginRight - gap * (columns - 1)
  const columnWidth = bodyWidth / columns
  return {
    pageWidth,
    pageHeight,
    columns,
    marginLeft,
    marginRight,
    marginTop: 56,
    marginBottom: 56,
    gap,
    bodyWidth,
    columnWidth,
    wideThreshold: columnWidth * 1.15
  }
}

function pageSizeOf(layout) {
  const first = layout?.pdf_info?.[0]
  const size = first?.page_size
  if (Array.isArray(size) && size.length >= 2) return [Number(size[0]), Number(size[1])]
  return [612, 792]
}

function bboxWidthInPoints(bbox, pageWidth) {
  if (!Array.isArray(bbox)) return 0
  return ((bbox[2] - bbox[0]) / 1000) * pageWidth
}

function unionBBox(boxes) {
  const valid = boxes.filter((bbox) => Array.isArray(bbox) && bbox.length >= 4)
  if (!valid.length) return null
  return [
    Math.min(...valid.map((bbox) => bbox[0])),
    Math.min(...valid.map((bbox) => bbox[1])),
    Math.max(...valid.map((bbox) => bbox[2])),
    Math.max(...valid.map((bbox) => bbox[3]))
  ]
}

function textArray(value) {
  return Array.isArray(value) ? value.map(clean).filter(Boolean) : []
}

function pickFigureCaption(block) {
  const captions = textArray(block.image_caption ?? block.chart_caption ?? [])
  const full = captions.filter(isFigureCaption)
  if (full.length) return { caption: full[full.length - 1], panels: captions.filter((x) => !full.includes(x)) }
  if (captions.length === 1) return { caption: captions[0], panels: [] }
  return { caption: '', panels: captions }
}

function pickTableCaption(block) {
  const captions = textArray(block.table_caption ?? [])
  if (!captions.length) return ''
  const labelled = captions.filter(isTableCaption)
  const descriptions = captions.filter((x) => !isTableCaption(x))
  if (labelled.length > 1 && descriptions.length === 0) return labelled[labelled.length - 1]
  if (labelled.length) return [labelled[0], ...descriptions].join(' ')
  return descriptions.join(' ')
}

function tableCaptionLabel(caption) {
  if (!caption) return ''
  const match = caption.match(/^(table|tab\.)\s+[IVXLCDM\d]+/i)
  return match ? match[0] : ''
}

function figureItem(block) {
  const picked = pickFigureCaption(block)
  return {
    type: 'figure',
    kind: block.type,
    panels: [{ src: block.img_path ?? '', label: '' }],
    panelLabels: picked.panels,
    caption: picked.caption,
    pageIdx: Number(block.page_idx ?? 0),
    bbox: block.bbox ?? null,
    order: 0,
    number: null,
    referenced: false,
    orphaned: false
  }
}

function tableItem(block) {
  const caption = pickTableCaption(block)
  return {
    type: 'table',
    html: String(block.table_body ?? ''),
    caption,
    captions: textArray(block.table_caption ?? []),
    captionLabel: tableCaptionLabel(caption),
    pageIdx: Number(block.page_idx ?? 0),
    bbox: block.bbox ?? null,
    number: null,
    referenced: false,
    orphaned: false
  }
}

function equationItem(block) {
  const raw = clean(block.text ?? '')
  const match = raw.match(/\$\$([\s\S]*?)\$\$/)
  const latex = (match ? match[1] : raw).trim()
  const tag = latex.match(/\\tag\{([^}]+)\}/)
  const number = tag ? tag[1] : ''
  const body = latex.replace(/\\tag\{[^}]+\}/g, '').trim()
  return { type: 'equation', latex: body, number, raw }
}

function codeItem(block) {
  return {
    type: 'code',
    source: String(block.code_body ?? '').trim(),
    caption: textArray(block.code_caption ?? []).join(' ')
  }
}

function attachDetachedCaptions(items) {
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (item.type !== 'text' || !isFigureCaption(item.source)) continue
    let target = -1
    for (let j = i - 1; j >= 0; j -= 1) {
      const candidate = items[j]
      if (candidate.type === 'figure') {
        if (!candidate.caption && (candidate.pageIdx === item.pageIdx || Math.abs(candidate.pageIdx - item.pageIdx) <= 1)) {
          target = j
        }
        break
      }
    }
    if (target < 0) continue
    items[target].caption = item.source
    items[target].detachedCaption = true
    items.splice(i, 1)
    i -= 1
  }
}

function groupFigures(items) {
  const out = []
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (item.type !== 'figure') {
      out.push(item)
      continue
    }
    const run = [item]
    let j = i + 1
    while (j < items.length && items[j].type === 'figure' && items[j].pageIdx === item.pageIdx) {
      run.push(items[j])
      j += 1
    }
    // A run with one caption is one figure with panels. A run with two or
    // more captions is two figures that happened to be adjacent: close the
    // first group when the next caption arrives, so panels after a caption
    // stay with that caption.
    const groups = []
    let current = []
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
      const panels = []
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

function distributeTableCaptions(items) {
  const tables = items.filter((item) => item.type === 'table')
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
      previous.captionLabel = tableCaptionLabel(labelled[0])
      table.caption = labelled[labelled.length - 1]
      table.captionLabel = tableCaptionLabel(table.caption)
    } else if (next && !next.caption) {
      const extra = labelled[1]
      next.caption = [extra, next.caption].filter(Boolean).join(' ')
      next.captionLabel = tableCaptionLabel(next.caption)
      table.caption = labelled[0]
      table.captionLabel = tableCaptionLabel(table.caption)
    }
  }
}

function assignNumbers(items, geometry) {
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
      if (item.caption && !item.captionLabel) {
        item.caption = `TABLE ${numberToRoman(item.number)} ${item.caption}`
        item.captionLabel = `TABLE ${numberToRoman(item.number)}`
      }
      item.wide = bboxWidthInPoints(item.bbox, geometry.pageWidth) > geometry.wideThreshold
    }
  }
}

function referencedNumber(text, kind) {
  const pattern = kind === 'table'
    ? /(?:table|tab\.)\s+([IVXLCDM]+|\d+)/gi
    : /(?:fig\.?|figure)\s+(\d+)/gi
  const found = []
  for (const match of text.matchAll(pattern)) {
    const number = kind === 'table' && !/^\d+$/.test(match[1])
      ? romanToNumber(match[1])
      : Number(match[1])
    if (number) found.push(number)
  }
  return found
}

function firstReference(texts, kind, number) {
  for (let i = 0; i < texts.length; i += 1) {
    if (referencedNumber(texts[i].item.source, kind).includes(number)) return i
  }
  return -1
}

/**
 * Move figures and tables to just after the paragraph that first names them.
 * The original reading-order slot remains the fallback for unreferenced items.
 */
export function placeReferences(items) {
  const textItems = items.map((item, index) => ({ item, index })).filter(({ item }) => item.type === 'text')
  const attachments = new Map()
  const moved = new Set()
  for (const item of items.filter((entry) => entry.type === 'figure' || entry.type === 'table')) {
    const first = firstReference(textItems, item.type, item.number)
    if (first < 0) {
      item.orphaned = true
      continue
    }
    item.referenced = true
    const target = textItems[first].item
    if (!attachments.has(target)) attachments.set(target, [])
    attachments.get(target).push(item)
    moved.add(item)
  }
  const result = []
  for (const item of items) {
    if (moved.has(item)) continue
    result.push(item)
    const attached = attachments.get(item)
    if (attached) result.push(...attached)
  }
  return result
}

const SENTENCE_PUNCTUATION = /[.!?。！？;；]/
const FIGURE_LABEL_CHARS = 60
const FIGURE_LABEL_REACH = 8

/**
 * The figure a text block belongs to, if any. MinerU sometimes emits text from
 * inside a figure as a text block of its own: a legend row under a plot, an
 * axis label, the "(a) input (b) output" line. Such a label is one short line
 * at the figure's edge or inside it and is not a sentence; running text is
 * multi-line, punctuated or away from any figure.
 * `box` and `figures` are in points, `lineBox` is the paper's median line box.
 * A region is either a box or `{ src, box }`.
 */
function labelFigure(text, box, figures, lineBox) {
  const value = clean(text)
  if (!value || value.length > FIGURE_LABEL_CHARS || SENTENCE_PUNCTUATION.test(value)) return null
  if (!Array.isArray(box) || box.length < 4 || !figures?.length) return null
  if (box[3] - box[1] > lineBox * 1.5) return null
  return figures.find((figure) => {
    const region = Array.isArray(figure) ? figure : figure.box
    const inside = box[0] >= region[0] - FIGURE_LABEL_REACH && box[2] <= region[2] + FIGURE_LABEL_REACH
    const gap = Math.max(0, region[1] - box[3], box[1] - region[3])
    return inside && gap <= lineBox * 1.2
  }) ?? null
}

export function isFigureLabel(text, box, figures, lineBox) {
  return Boolean(labelFigure(text, box, figures, lineBox))
}

/** content_list boxes are page fractions in thousandths, layout boxes are points. */
function boxInPoints(bbox, pageSize) {
  if (!Array.isArray(bbox) || bbox.length < 4) return null
  const [width, height] = pageSize
  return [
    (bbox[0] / 1000) * width,
    (bbox[1] / 1000) * height,
    (bbox[2] / 1000) * width,
    (bbox[3] / 1000) * height
  ]
}

function figureRegions(contentList, pageSize) {
  const pages = new Map()
  for (const block of contentList) {
    if (block.type !== 'image' && block.type !== 'chart') continue
    const box = boxInPoints(block.bbox, pageSize)
    if (!box) continue
    const page = Number(block.page_idx ?? 0)
    if (!pages.has(page)) pages.set(page, [])
    pages.get(page).push({ src: block.img_path ?? '', box })
  }
  return pages
}

function figureForLabel(figures, block) {
  const { src } = block.figureLabel
  return figures.find((figure) => (
    figure.pageIdx === block.pageIdx && figure.panels.some((panel) => panel.src === src)
  )) ?? null
}

/** Where a label sits in the figure's own width, as a percentage. */
function labelPosition(figure, block) {
  const box = figure.bbox
  const label = block.figureLabel.box
  if (!Array.isArray(box) || box[2] <= box[0] || !Array.isArray(label)) return 50
  const centre = (label[0] + label[2]) / 2
  const percent = ((centre - box[0]) / (box[2] - box[0])) * 100
  return Math.round(Math.min(100, Math.max(0, percent)) * 10) / 10
}

/** The line box a label row is set in, as a share of the figure width (cqw). */
function labelLine(figure, blocks, pageSize) {
  const box = figure.bbox
  if (!Array.isArray(box) || box[2] <= box[0]) return null
  const width = ((box[2] - box[0]) / 1000) * pageSize[0]
  const heights = blocks.map((block) => ((block.figureLabel.box[3] - block.figureLabel.box[1]) / 1000) * pageSize[1])
  const height = Math.max(...heights)
  if (!(width > 0) || !(height > 0)) return null
  return (height / width) * 100
}

/**
 * The label block's bbox is the row's line box, not its type size: the font is
 * that box over the leading the strip sets the row in (kept in step with
 * `.figure-labels` line-height), which gives the size printed in the image.
 */
const LABEL_LEADING = 1.2

/** Rough advance of a serif label, enough to tell that two labels collide. */
const LABEL_ADVANCE = 0.62

/**
 * A row can be crowded. Widths and gaps are both shares of the figure width, so
 * shrinking for one viewport shrinks for all of them; shrink just enough.
 */
function fitLabelSize(labels, size) {
  let fitted = size
  for (let i = 1; i < labels.length; i += 1) {
    const gap = labels[i].x - labels[i - 1].x
    if (!(gap > 0)) continue
    const need = ((labels[i - 1].text.length + labels[i].text.length) / 2) * LABEL_ADVANCE * fitted
    if (need > gap) fitted *= gap / need
  }
  return Math.round(fitted * 100) / 100
}

/**
 * Move the labels marked by parseContentBlocks onto the figure they belong to
 * and out of the running text. The pipeline calls this after the translation
 * units are built: a label is the "previous paragraph" of the text that
 * follows it, and that context is part of that text's cache key. A label whose
 * figure cannot be found stays in the flow: losing it would lose information.
 */
export function attachFigureLabels(paper) {
  const pageSize = paper.pageSize ?? [612, 792]
  const figures = paper.body.filter((block) => block.type === 'figure')
  const attached = new Map()
  const body = []
  for (const block of paper.body) {
    if (!block.figureLabel) {
      body.push(block)
      continue
    }
    const figure = figureForLabel(figures, block)
    if (!figure) {
      body.push(block)
      continue
    }
    if (!attached.has(figure)) attached.set(figure, [])
    attached.get(figure).push(block)
  }
  paper.body = body
  for (const [figure, blocks] of attached) {
    const labels = blocks
      .map((block) => ({ text: block.source, x: labelPosition(figure, block) }))
      .sort((a, b) => a.x - b.x)
    figure.labels = labels
    const line = labelLine(figure, blocks, pageSize)
    if (line) figure.labelSize = fitLabelSize(labels, Math.round((line / LABEL_LEADING) * 100) / 100)
  }
  return paper
}

function parseContentBlocks(contentList, { pageSize, lineBox }) {
  const regions = figureRegions(contentList, pageSize)
  const items = []
  let top = ''
  let sub = ''
  let pending = null
  let inReferences = false
  let referencesHeading = null
  const footnotes = []
  const references = []
  const front = {
    title: '',
    authors: [],
    abstract: '',
    abstractLabel: 'Abstract',
    indexTerms: '',
    meta: []
  }

  const titleIndex = contentList.findIndex((block) => block.type === 'text' && Number(block.text_level) === 1)
  const titleBlock = titleIndex >= 0 ? contentList[titleIndex] : contentList.find((block) => clean(block.text))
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
      const abstractParts = []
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
      if (block.type === 'list' && block.sub_type === 'ref_text') {
        const entries = textArray(block.list_items)
        references.push(...entries)
      }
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
      if (block.type === 'text' && /^(code|data|project)\s*[—-]\s*https?:/i.test(text) && Number(block.text_level) >= 2) {
        front.meta.push(text)
        pending = null
        continue
      }
      if (block.type === 'text' && Number(block.text_level) >= 2) {
        if (isReferencesHeading(text)) {
          referencesHeading = { type: 'heading', source: clean(text), level: 1, sectionPath: [clean(text)], references: true, translate: false }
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
        const sectionPath = [top, sub].filter(Boolean)
        items.push({ type: 'heading', source: text, level, sectionPath })
        pending = null
        continue
      }
      if (block.type === 'text') {
        const page = Number(block.page_idx ?? 0)
        const region = labelFigure(text, boxInPoints(block.bbox, pageSize), regions.get(page), lineBox)
        if (region) {
          // Stays in the flow until the translation units are built, so the
          // paragraph after it keeps the context its cache entry was keyed on;
          // attachFigureLabels then hangs it under the figure.
          items.push({
            type: 'text',
            source: text,
            sectionPath: [top, sub].filter(Boolean),
            pageIdx: page,
            figureLabel: { src: region.src, box: block.bbox }
          })
          pending = null
          continue
        }
      }
      if (block.type === 'list') {
        if (block.sub_type === 'ref_text') {
          const entries = textArray(block.list_items)
          references.push(...entries)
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
      if (pending && shouldMergeParagraph(pending.source, text) && pending.sectionPath.join('\u0000') === [top, sub].filter(Boolean).join('\u0000')) {
        pending.source = `${pending.source} ${text}`
      } else {
        pending = { type: 'text', source: text, sectionPath: [top, sub].filter(Boolean), pageIdx: Number(block.page_idx ?? 0) }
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
      continue
    }
  }

  attachDetachedCaptions(items)
  const grouped = groupFigures(items)
  distributeTableCaptions(grouped)
  return { front, items: grouped, footnotes, references, referencesHeading }
}

export async function parsePaper(dataDir, paperId = basename(dataDir)) {
  const files = await readFile(join(dataDir, 'layout.json'), 'utf8')
  const layout = JSON.parse(files)
  const pageSize = pageSizeOf(layout)
  const geometry = columnGeometry(layout, pageSize)
  const typography = measureTypography(layout)
  const { readdir } = await import('node:fs/promises')
  const names = await readdir(dataDir)
  const name = names.find((entry) => entry.endsWith('_content_list.json'))
  if (!name) throw new Error(`no content list in ${dataDir}`)
  const contentList = JSON.parse(await readFile(join(dataDir, name), 'utf8'))
  const counts = {}
  for (const block of contentList) counts[block.type] = (counts[block.type] ?? 0) + 1
  const parsed = parseContentBlocks(contentList, { pageSize, lineBox: typography.lineBox })
  const titleWidth = contentList.find((block) => block.type === 'text' && Number(block.text_level) === 1)?.bbox
  const authorWidths = contentList
    .filter((block) => block.type === 'text' && block.text_level == null)
    .slice(0, 2)
    .map((block) => block.bbox)
  const abstractWidth = contentList.find((block) => /^abstract\b/i.test(clean(block.text)))?.bbox
  const wide = (bbox) => bboxWidthInPoints(bbox, pageSize[0]) > geometry.wideThreshold
  const front = {
    ...parsed.front,
    titleWide: wide(titleWidth),
    authorsWide: authorWidths.some(wide),
    abstractWide: abstractWidth ? wide(abstractWidth) : false
  }
  assignNumbers(parsed.items, geometry)
  parsed.items = placeReferences(parsed.items)
  if (parsed.referencesHeading) {
    const at = parsed.items.indexOf(parsed.referencesHeading)
    if (at >= 0 && parsed.references.length) parsed.items.splice(at + 1, 0, { type: 'references', entries: parsed.references })
  } else if (parsed.references.length) {
    parsed.items.push({ type: 'references', entries: parsed.references })
  }
  return {
    paperId,
    dataDir,
    pageSize,
    geometry,
    typography,
    ...front,
    body: parsed.items,
    footnotes: parsed.footnotes,
    references: parsed.references,
    referencesHeading: parsed.referencesHeading,
    stats: { input: counts, body: parsed.items.length }
  }
}

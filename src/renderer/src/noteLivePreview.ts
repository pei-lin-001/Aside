/**
 * What a note's markdown looks like around the caret.
 *
 * The editor keeps the source as the only truth. This module only says which
 * source ranges should read as type, which marks are hidden while the reader is
 * elsewhere, and which runs of source are a formula or a table. It parses with
 * the same GFM language the editor uses, and it never rewrites the note.
 */

import { markdownLanguage } from '@codemirror/lang-markdown'
import { findMarks, markClass } from './noteMarks.ts'

export interface TextRange {
  from: number
  to: number
}

export type PreviewSelection = TextRange

export interface PreviewMark extends TextRange {
  className: string
}

export interface PreviewLine extends TextRange {
  className: string
}

export interface PreviewWidget extends TextRange {
  kind: 'bullet' | 'ordered' | 'task'
  text: string
  checked?: boolean
  /** For a task: the three characters `[ ]` or `[x]` a click changes. */
  markerFrom?: number
  markerTo?: number
}

export interface PreviewLink extends TextRange {
  href: string
}

export interface PreviewMath extends TextRange {
  kind: 'inline' | 'display'
  /** The TeX between the delimiters. */
  tex: string
  /** The formula as the note wrote it, which is what an error shows instead. */
  source: string
  /** True while a caret is inside it: the source shows instead of a widget. */
  active: boolean
}

export interface PreviewCellMath extends TextRange {
  tex: string
}

export interface PreviewCell extends TextRange {
  /** The cell's source text; `math` offsets are relative to it. */
  text: string
  math: PreviewCellMath[]
}

export type PreviewAlign = 'left' | 'center' | 'right'

/**
 * A block the editor hands to the answer's own renderer: a fence, a table or a
 * display formula, whole lines, while no caret is on it. `source` is the
 * markdown exactly as the note holds it, so the block reads in the note the
 * way the same text reads in an answer — figures, highlighting, formulas,
 * widgets and tables all come from that one path.
 */
export interface PreviewBlock extends TextRange {
  source: string
  kind: 'fence' | 'table' | 'display' | 'inline'
}

export interface PreviewTable extends TextRange {
  /** The whole table as written, for the widget that replaces it. */
  source: string
  align: PreviewAlign[]
  header: PreviewCell[]
  rows: PreviewCell[][]
  /** True while a caret is on one of its lines: the source shows instead. */
  active: boolean
}

export interface LivePreview {
  /** Syntax marks that disappear while the caret is on another line. */
  hidden: TextRange[]
  /** Syntax marks shown on the line being edited, in the quiet ink. */
  dimmed: TextRange[]
  /** Content that gets a typographic face (bold, code, a link, …). */
  marks: PreviewMark[]
  lines: PreviewLine[]
  widgets: PreviewWidget[]
  links: PreviewLink[]
  /** Formulas, inline and display, with their source. */
  math: PreviewMath[]
  /** GFM tables, with their cells already split. */
  tables: PreviewTable[]
  /** Whole blocks drawn by the answer's renderer while the caret is elsewhere. */
  blocks: PreviewBlock[]
  /**
   * A paragraph with hand-written inline markup (`<span class="t1">`, a chip,
   * an inline `<svg>` icon): drawn whole by the answer's renderer, so a tone, a
   * chip or a small drawing reads in the note as it does in a reply.
   */
  inline: PreviewBlock[]
}

interface MarkdownNode {
  readonly name: string
  readonly from: number
  readonly to: number
  readonly parent: MarkdownNode | null
  readonly firstChild: MarkdownNode | null
  readonly nextSibling: MarkdownNode | null
}

const lineStarts = (text: string): number[] => {
  const starts = [0]
  for (let at = 0; at < text.length; at++) if (text[at] === '\n') starts.push(at + 1)
  return starts
}

/** The zero-based line holding an offset, including the empty line after a newline. */
function lineAt(starts: number[], pos: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (starts[mid] <= pos) low = mid
    else high = mid - 1
  }
  return low
}

function lineEnd(text: string, starts: number[], line: number): number {
  return line + 1 < starts.length ? starts[line + 1] - 1 : text.length
}

function childNamed(node: MarkdownNode, name: string): MarkdownNode | null {
  for (let child = node.firstChild; child; child = child.nextSibling)
    if (child.name === name) return child
  return null
}

function childrenNamed(node: MarkdownNode, name: string): MarkdownNode[] {
  const found: MarkdownNode[] = []
  for (let child = node.firstChild; child; child = child.nextSibling)
    if (child.name === name) found.push(child)
  return found
}

/** Spaces after a mark, so `# heading` loses its `# ` rather than only its `#`. */
function afterSpaces(text: string, from: number, limit: number): number {
  let at = from
  while (at < limit && (text[at] === ' ' || text[at] === '\t')) at++
  return at
}

/** The active lines for every caret and selection range. */
function activeLines(
  text: string,
  starts: number[],
  selections: readonly PreviewSelection[]
): Set<number> {
  const active = new Set<number>()
  for (const selection of selections) {
    const from = Math.min(Math.max(Math.trunc(selection.from), 0), text.length)
    const to = Math.min(Math.max(Math.trunc(selection.to), 0), text.length)
    const first = lineAt(starts, from)
    const last = lineAt(starts, Math.max(from, to))
    for (let line = first; line <= last; line++) active.add(line)
  }
  return active
}

/** A dollar escaped by an odd run of backslashes is literal text. */
function escaped(text: string, at: number): boolean {
  let count = 0
  for (let index = at - 1; index >= 0 && text[index] === '\\'; index--) count++
  return count % 2 === 1
}

/**
 * The reader's own marks are HTML tags too, and they are handled as text marks
 * (`noteMarks`), not as a paragraph handed to the renderer: a highlight must
 * not turn its whole paragraph into one widget.
 */
/** An opening or closing tag in a paragraph, as opposed to `a < b` prose. */
const TAG_IN_TEXT = /<\/?[a-zA-Z][\w-]*(\s[^>]*)?\/?>/g

/**
 * A reader's mark around a whole paragraph still leaves it a paragraph: the
 * mark is written as a text mark (`noteMarks`), not as markup for the answer
 * renderer. Only a tag that survives the mark is a reason to draw the block.
 */
function outsideMarks(source: string): string {
  // Both halves of the pair: the closing tag carries no colour to test for.
  return source
    .replace(/<(mark|span)\b[^>]*\bdata-c="[a-z]+"[^>]*>([\s\S]*?)<\/\1>/gi, '$2')
    .replace(/<\/?(?:mark|span)\b[^>]*\bdata-c="[a-z]+"[^>]*>/gi, '')
}

const inside = (ranges: readonly TextRange[], at: number): boolean =>
  ranges.some((range) => at >= range.from && at < range.to)

const overlaps = (ranges: readonly TextRange[], from: number, to: number): boolean =>
  ranges.some((range) => range.from < to && from < range.to)

/** Where the next excluded run starts, so a delimiter is never looked for past it. */
function nextStart(text: string, ranges: readonly TextRange[], from: number): number {
  let limit = text.length
  for (const range of ranges) if (range.from > from && range.from < limit) limit = range.from
  return limit
}

/**
 * `$$…$$`, on one line or across several. remark-math only calls a block a
 * formula when the fences stand on their own lines, but `$$E=mc^2$$` mid-line
 * is the same formula to the reader, so both are found here.
 */
const DISPLAY_MATH = /(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$/g

function displayRanges(text: string, excluded: readonly TextRange[]): TextRange[] {
  const found: TextRange[] = []
  for (const match of text.matchAll(DISPLAY_MATH)) {
    const from = match.index ?? 0
    const to = from + match[0].length
    if (inside(excluded, from) || overlaps(excluded, from, to)) continue
    found.push({ from, to })
  }
  return found
}

/**
 * `$…$` within one line. The guards are the app's own (a figure's text goes
 * through the same rule): no space just inside the delimiters, no digit right
 * after the closing dollar — what keeps `$5 到 $10` prose — and an escaped
 * dollar is never a delimiter.
 */
function inlineRanges(text: string, excluded: readonly TextRange[]): TextRange[] {
  const found: TextRange[] = []
  let at = 0
  while (at < text.length) {
    const open = text.indexOf('$', at)
    if (open < 0) break
    at = open + 1
    if (inside(excluded, open) || escaped(text, open)) continue
    const first = text[open + 1]
    if (first === undefined || first === '$' || /\s/.test(first)) continue
    const newline = text.indexOf('\n', open + 1)
    const limit = Math.min(
      newline < 0 ? text.length : newline,
      nextStart(text, excluded, open)
    )
    let search = open + 2
    let close = -1
    while (search < limit) {
      const dollar = text.indexOf('$', search)
      if (dollar < 0 || dollar >= limit) break
      search = dollar + 1
      if (escaped(text, dollar)) continue
      const after = text[dollar + 1]
      if (after === '$') continue
      if (after !== undefined && /\d/.test(after)) continue
      const last = text[dollar - 1]
      if (last === '\\' || /\s/.test(last)) continue
      close = dollar
      break
    }
    if (close < 0) continue
    found.push({ from: open, to: close + 1 })
    at = close + 1
  }
  return found
}

const ALIGN = /^:?-+:?$/

/** The delimiter row's `:--` cells, in header order. */
function alignments(source: string, columns: number): PreviewAlign[] {
  const cells = source
    .split('|')
    .map((cell) => cell.trim())
    .filter((cell) => cell.length > 0)
    .map((cell) => {
      if (!ALIGN.test(cell)) return 'left' as PreviewAlign
      const left = cell.startsWith(':')
      const right = cell.endsWith(':')
      return left && right ? 'center' : right ? 'right' : 'left'
    })
  while (cells.length < columns) cells.push('left')
  return cells.slice(0, columns)
}

/** Inline formulas inside one cell; offsets are relative to the cell's text. */
function cellMath(source: string, cell: MarkdownNode): PreviewCellMath[] {
  const code: TextRange[] = []
  const collect = (node: MarkdownNode) => {
    switch (node.name) {
      case 'InlineCode':
      case 'FencedCode':
      case 'CodeBlock':
        code.push({ from: node.from - cell.from, to: node.to - cell.from })
        return
    }
    for (let child = node.firstChild; child; child = child.nextSibling) collect(child)
  }
  collect(cell)
  return inlineRanges(source, code).map((range) => ({
    from: range.from,
    to: range.to,
    tex: source.slice(range.from + 1, range.to - 1)
  }))
}

function cellModel(cell: MarkdownNode, text: string): PreviewCell {
  const source = text.slice(cell.from, cell.to)
  return { from: cell.from, to: cell.to, text: source, math: cellMath(source, cell) }
}

function tableModel(node: MarkdownNode, text: string, active: boolean): PreviewTable {
  const headerNode = childNamed(node, 'TableHeader')
  const header = headerNode
    ? childrenNamed(headerNode, 'TableCell').map((cell) => cellModel(cell, text))
    : []
  const rows = childrenNamed(node, 'TableRow').map((row) =>
    childrenNamed(row, 'TableCell').map((cell) => cellModel(cell, text))
  )
  const delimiter = childrenNamed(node, 'TableDelimiter')[0]
  return {
    from: node.from,
    to: node.to,
    source: text.slice(node.from, node.to),
    align: alignments(delimiter ? text.slice(delimiter.from, delimiter.to) : '', header.length),
    header,
    rows,
    active
  }
}

/**
 * The code runs and table nodes of a document. A table is one block, so its
 * cells are not part of the outer scan: they get their own pass, and the four
 * spaces of an indented code block are code like any fence.
 */
function collectBlocks(
  text: string,
  node: MarkdownNode,
  code: TextRange[],
  tables: MarkdownNode[],
  fences: MarkdownNode[],
  inline: MarkdownNode[]
): void {
  switch (node.name) {
    case 'InlineCode':
    case 'FencedCode':
    case 'CodeBlock':
      code.push({ from: node.from, to: node.to })
      if (node.name === 'FencedCode') fences.push(node)
      return
    case 'Table':
      tables.push(node)
      return
    case 'Paragraph': {
      // Hand-written markup is the one thing a markdown paragraph cannot show
      // by its marks alone; the whole paragraph then goes to the answer's
      // renderer, which owns the tone classes, the chips and inline drawings.
      // The reader's own marks are stripped first: their words read as text
      // around the mark, and only the tags outside them are markup.
      const source = outsideMarks(text.slice(node.from, node.to))
      if (TAG_IN_TEXT.test(source)) {
        inline.push(node)
        return
      }
      // No hand-written markup: the paragraph is text, but a code span inside
      // it still has to reach `code`, so the walk goes on.
      break
    }
  }
  for (let child = node.firstChild; child; child = child.nextSibling)
    collectBlocks(text, child, code, tables, fences, inline)
}

/**
 * The live-preview decorations for a text and its selections. With no
 * selection there is no active line, so every mark is hidden: callers should
 * always pass the editor's real ranges.
 */
export function computeLivePreview(
  text: string,
  selections: readonly PreviewSelection[]
): LivePreview {
  const starts = lineStarts(text)
  const active = activeLines(text, starts, selections)
  const hidden: TextRange[] = []
  const dimmed: TextRange[] = []
  const marks: PreviewMark[] = []
  const widgets: PreviewWidget[] = []
  const links: PreviewLink[] = []
  const lineClasses = new Map<number, Set<string>>()

  const clamp = (pos: number) => Math.min(Math.max(Math.trunc(pos), 0), text.length)
  const lineOf = (pos: number) => lineAt(starts, clamp(pos))
  const addLine = (line: number, className: string) => {
    const classes = lineClasses.get(line) ?? new Set<string>()
    classes.add(className)
    lineClasses.set(line, classes)
  }
  const addMark = (node: MarkdownNode, className: string) => {
    if (node.to > node.from) marks.push({ from: node.from, to: node.to, className })
  }
  const hide = (from: number, to: number, isActive: boolean, dimTo = to) => {
    if (to <= from) return
    if (isActive) {
      if (dimTo > from) dimmed.push({ from, to: dimTo })
    } else hidden.push({ from, to })
  }
  /** Hide a whole-line mark and the spaces after it; keep the raw mark while editing. */
  const hideMark = (mark: MarkdownNode, isActive: boolean, spaces = false) => {
    const to = spaces
      ? afterSpaces(text, mark.to, lineEnd(text, starts, lineOf(mark.to)))
      : mark.to
    hide(mark.from, to, isActive, mark.to)
  }
  const indentation = (line: number, mark: MarkdownNode): string => {
    const from = starts[line]
    const prefix = text.slice(from, mark.from)
    return /^[ \t]*$/.test(prefix) ? prefix : ''
  }

  const tree = markdownLanguage.parser.parse(text)
  const root = tree.topNode as unknown as MarkdownNode

  /**
   * True when the caret is inside a run or right at the start of its words —
   * the two places a reader actually is while editing one mark. A selection is
   * a different act and never opens a label; nor does a caret merely somewhere
   * on the same line, which would open every mark in a paragraph at once.
   *
   * `from` is the first character after the opening tag, `to` the start of the
   * closing tag, so `from` is "just inside the mark" and `to` is "just past its
   * last word" — both boundaries of the words, not of the markup.
   */
  const touches = (from: number, to: number): boolean =>
    selections.some((selection) => {
      const start = clamp(selection.from)
      const end = clamp(selection.to)
      if (end > start) return false
      return start >= from && start <= to
    })

  /** True when a caret or selection sits on one of these lines. */
  const linesTouched = (from: number, to: number): boolean => {
    const first = lineOf(from)
    const last = lineOf(Math.max(from, to - 1))
    for (let line = first; line <= last; line++) if (active.has(line)) return true
    return false
  }
  /** True when a caret is strictly between the delimiters, or a selection covers them. */
  const cursorInside = (from: number, to: number): boolean =>
    selections.some((selection) => {
      const start = clamp(selection.from)
      const end = clamp(selection.to)
      return start === end ? start > from && start < to : end > from && start < to
    })

  const code: TextRange[] = []
  const tableNodes: MarkdownNode[] = []
  const fenceNodes: MarkdownNode[] = []
  const inlineNodes: MarkdownNode[] = []
  collectBlocks(text, root, code, tableNodes, fenceNodes, inlineNodes)
  const tables = tableNodes.map((node) =>
    tableModel(node, text, linesTouched(node.from, node.to))
  )
  // A rendered table is one widget, so nothing inside it may carry a decoration.
  const renderedTables = new Set(tables.filter((table) => !table.active).map((table) => table.from))

  const mathAt = (range: TextRange, kind: PreviewMath['kind']): PreviewMath => ({
    from: range.from,
    to: range.to,
    kind,
    tex:
      kind === 'inline'
        ? text.slice(range.from + 1, range.to - 1)
        : text.slice(range.from + 2, range.to - 2).trim(),
    source: text.slice(range.from, range.to),
    active:
      kind === 'inline'
        ? cursorInside(range.from, range.to)
        : linesTouched(range.from, range.to)
  })
  const excluded: TextRange[] = [...code, ...tables.map(({ from, to }) => ({ from, to }))]
  const display = displayRanges(text, excluded)
  const math = [
    ...display.map((range) => mathAt(range, 'display')),
    ...inlineRanges(text, [...excluded, ...display]).map((range) => mathAt(range, 'inline'))
  ].sort((a, b) => a.from - b.from)

  const inline = (node: MarkdownNode, className: string) => {
    addMark(node, className)
  }

  const visit = (node: MarkdownNode) => {
    switch (node.name) {
      case 'ATXHeading1':
      case 'ATXHeading2':
      case 'ATXHeading3': {
        const level = node.name.slice(-1)
        const line = lineOf(node.from)
        addLine(line, `cm-note-h${level}`)
        for (const mark of childrenNamed(node, 'HeaderMark'))
          hideMark(mark, active.has(lineOf(mark.from)), true)
        break
      }
      case 'Blockquote': {
        const first = lineOf(node.from)
        const last = lineOf(Math.max(node.from, node.to - 1))
        for (let line = first; line <= last; line++) addLine(line, 'cm-note-quote')
        for (const mark of childrenNamed(node, 'QuoteMark'))
          hideMark(mark, active.has(lineOf(mark.from)), true)
        break
      }
      case 'ListItem': {
        const mark = childNamed(node, 'ListMark')
        if (!mark) break
        const line = lineOf(mark.from)
        const on = active.has(line)
        const task = childNamed(node, 'Task')
        const taskMark = task ? childNamed(task, 'TaskMarker') : null
        const prefix = indentation(line, mark)
        const depth = Math.min(4, Math.floor(prefix.replace(/\t/g, '  ').length / 2) + 1)
        addLine(line, `cm-note-list cm-note-list-d${depth}`)
        if (taskMark) addLine(line, 'cm-note-task')

        if (on) {
          // The line being edited shows its own source; only the marks soften.
          hide(mark.from, mark.to, true)
          if (taskMark) hide(taskMark.from, taskMark.to, true)
          break
        }

        if (prefix) hidden.push({ from: starts[line], to: mark.from })
        if (taskMark) {
          const marker = text.slice(taskMark.from, taskMark.to)
          widgets.push({
            from: mark.from,
            to: afterSpaces(text, taskMark.to, lineEnd(text, starts, line)),
            kind: 'task',
            text: '',
            checked: marker === '[x]' || marker === '[X]',
            markerFrom: taskMark.from,
            markerTo: taskMark.to
          })
        } else {
          const ordered = node.parent?.name === 'OrderedList'
          widgets.push({
            from: mark.from,
            to: afterSpaces(text, mark.to, lineEnd(text, starts, line)),
            kind: ordered ? 'ordered' : 'bullet',
            text: ordered ? text.slice(mark.from, mark.to) : '•'
          })
        }
        break
      }
      case 'FencedCode': {
        const codeMarks = childrenNamed(node, 'CodeMark')
        if (!codeMarks.length) return
        const open = codeMarks[0]
        const close = codeMarks.length > 1 ? codeMarks[codeMarks.length - 1] : null
        const openLine = lineOf(open.from)
        const closeLine = close ? lineOf(close.from) : lineOf(node.to)
        for (const mark of codeMarks) {
          const on = active.has(lineOf(mark.from))
          if (on) dimmed.push({ from: mark.from, to: mark.to })
          else hidden.push({ from: mark.from, to: mark.to })
        }
        for (const info of childrenNamed(node, 'CodeInfo')) {
          const on = active.has(lineOf(info.from))
          if (on) dimmed.push({ from: info.from, to: info.to })
          else hidden.push({ from: info.from, to: info.to })
        }
        if (!active.has(openLine)) addLine(openLine, 'cm-note-fence-hidden')
        if (close && !active.has(closeLine)) addLine(closeLine, 'cm-note-fence-hidden')

        const firstBody = openLine + 1
        const lastBody = close ? closeLine - 1 : lineOf(node.to)
        for (let line = firstBody; line <= lastBody; line++) {
          addLine(line, 'cm-note-code')
          if (line === firstBody) addLine(line, 'cm-note-code-start')
          if (line === lastBody) addLine(line, 'cm-note-code-end')
        }
        return
      }
      case 'HorizontalRule': {
        const line = lineOf(node.from)
        const on = active.has(line)
        if (on) dimmed.push({ from: node.from, to: node.to })
        else {
          hidden.push({ from: node.from, to: node.to })
          addLine(line, 'cm-note-rule')
        }
        return
      }
      case 'Table':
        // Under the caret the table is source, so its cells keep the usual
        // marks; away from it the block widget replaces all of them.
        if (renderedTables.has(node.from)) return
        break
      case 'StrongEmphasis':
        inline(node, 'cm-note-strong')
        break
      case 'Emphasis':
        inline(node, 'cm-note-em')
        break
      case 'Strikethrough':
        inline(node, 'cm-note-strike')
        break
      case 'InlineCode':
        inline(node, 'cm-note-inline-code')
        break
      case 'Link': {
        const url = childNamed(node, 'URL')
        const linkMarks = childrenNamed(node, 'LinkMark')
        if (!url || linkMarks.length < 2) return
        const first = linkMarks[0]
        const second = linkMarks[1]
        const last = linkMarks[linkMarks.length - 1]
        const on = active.has(lineOf(first.from))
        hide(first.from, first.to, on)
        // The second mark starts the `](url)` tail; keeping it one range also
        // hides an optional title and the URL itself.
        hide(second.from, last.to, on)
        if (second.from > first.to) {
          links.push({ from: first.to, to: second.from, href: text.slice(url.from, url.to) })
        }
        return
      }
      case 'Image':
        return
      case 'EmphasisMark':
      case 'StrikethroughMark':
        hideMark(node, active.has(lineOf(node.from)))
        break
      case 'CodeMark':
        // Fenced code is handled above; only the inline backticks arrive here.
        if (node.parent?.name === 'InlineCode')
          hideMark(node, active.has(lineOf(node.from)))
        break
    }
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child)
  }

  visit(root)

  // A formula swallowed by a hidden mark (a link's address, a heading's `# `)
  // is prose, not math. A mark inside a formula is TeX, so it stays: only the
  // reverse case is dropped.
  const swallowed = (range: TextRange) =>
    hidden.some(
      (mark) =>
        mark.from < range.to &&
        range.from < mark.to &&
        !(mark.from >= range.from && mark.to <= range.to)
    )
  const keptMath = math.filter((formula) => !swallowed(formula))
  const keptTables = tables.filter((table) => !swallowed(table))

  // Whole blocks the caret is away from are given to the answer's renderer.
  // A block must own complete lines: CodeMirror's block widgets cannot start
  // or end mid-line, so a construct that shares a line with prose stays as
  // markup (an inline formula is handled by a math widget instead).
  const wholeLines = (from: number, to: number): boolean => {
    const first = lineOf(from)
    const last = lineOf(Math.max(from, to))
    return starts[first] === from && lineEnd(text, starts, last) === to
  }
  const blocks: PreviewBlock[] = []
  for (const node of fenceNodes) {
    if (linesTouched(node.from, node.to)) continue
    if (!wholeLines(node.from, node.to)) continue
    blocks.push({ from: node.from, to: node.to, source: text.slice(node.from, node.to), kind: 'fence' })
  }
  for (const table of keptTables) {
    if (table.active || !wholeLines(table.from, table.to)) continue
    blocks.push({ from: table.from, to: table.to, source: table.source, kind: 'table' })
  }
  for (const formula of keptMath) {
    if (formula.kind !== 'display' || formula.active) continue
    if (!wholeLines(formula.from, formula.to)) continue
    blocks.push({ from: formula.from, to: formula.to, source: formula.source, kind: 'display' })
  }
  const inlineBlocks: PreviewBlock[] = []
  for (const node of inlineNodes) {
    if (linesTouched(node.from, node.to)) continue
    if (!wholeLines(node.from, node.to)) continue
    inlineBlocks.push({
      from: node.from,
      to: node.to,
      source: text.slice(node.from, node.to),
      kind: 'inline'
    })
  }
  blocks.sort((a, b) => a.from - b.from || a.to - b.to)

  // The reader's own marks are text-level: their tags hide while the caret is
  // elsewhere, exactly like every other markdown marker.
  const noteMarks = findMarks(text, [...code, ...tables.map(({ from, to }) => ({ from, to }))])
  for (const mark of noteMarks) {
    // The words are the run: standing at their first character or just past
    // their last one opens this mark; anywhere else, the markup stays folded.
    const touched = touches(mark.from, mark.to)
    hide(mark.open.from, mark.open.to, touched)
    hide(mark.close.from, mark.close.to, touched)
    marks.push({ from: mark.from, to: mark.to, className: markClass(mark.kind, mark.color) })
  }

  // Inside a rendered widget only the widget shows, so the syntax marks and
  // small replacements inside it go: they would be invisible anyway, and a
  // replacement nested in a replacement is not worth the risk.
  const covered: TextRange[] = [
    ...keptMath,
    ...keptTables.filter((table) => !table.active),
    ...blocks,
    ...inlineBlocks
  ]
  const outside = (range: TextRange) =>
    !covered.some((block) => range.from < block.to && block.from < range.to)
  const hiddenKept = hidden.filter(outside)
  const dimmedKept = dimmed.filter(outside)
  const widgetsKept = widgets.filter(outside)

  hiddenKept.sort((a, b) => a.from - b.from || a.to - b.to)
  dimmedKept.sort((a, b) => a.from - b.from || a.to - b.to)
  marks.sort((a, b) => a.from - b.from || a.to - b.to)
  links.sort((a, b) => a.from - b.from || a.to - b.to)

  const lines: PreviewLine[] = [...lineClasses.entries()]
    // A line inside a block widget is not drawn at all: its own padding and
    // background would push the widget around.
    .filter(([line]) => {
      const from = starts[line]
      return ![...blocks, ...inlineBlocks].some((block) => block.from <= from && from < block.to)
    })
    .sort(([a], [b]) => a - b)
    .map(([line, classes]) => ({
      from: starts[line],
      to: lineEnd(text, starts, line),
      className: [...classes].join(' ')
    }))

  return {
    hidden: hiddenKept,
    dimmed: dimmedKept,
    marks,
    lines,
    widgets: widgetsKept,
    links,
    math: keptMath,
    tables: keptTables,
    blocks,
    inline: inlineBlocks
  }
}

/**
 * The source edit a checkbox makes. The marker is three characters; only the
 * middle one changes, so the rest of the note is untouched.
 */
export function toggleTask(
  text: string,
  markerFrom: number,
  markerTo: number
): { from: number; to: number; insert: string } | null {
  if (markerTo - markerFrom !== 3) return null
  const marker = text.slice(markerFrom, markerTo)
  if (marker === '[ ]') return { from: markerFrom + 1, to: markerFrom + 2, insert: 'x' }
  if (marker === '[x]' || marker === '[X]')
    return { from: markerFrom + 1, to: markerFrom + 2, insert: ' ' }
  return null
}

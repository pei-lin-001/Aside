/**
 * What a note's markdown looks like around the caret.
 *
 * The editor keeps the source as the only truth. This module only says which
 * source ranges should read as type and which marks are hidden while the
 * reader is elsewhere. It parses with the same GFM language the editor uses,
 * and it never rewrites the note.
 */

import { markdownLanguage } from '@codemirror/lang-markdown'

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

  const lineOf = (pos: number) => lineAt(starts, Math.min(Math.max(pos, 0), text.length))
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

  hidden.sort((a, b) => a.from - b.from || a.to - b.to)
  dimmed.sort((a, b) => a.from - b.from || a.to - b.to)
  marks.sort((a, b) => a.from - b.from || a.to - b.to)
  links.sort((a, b) => a.from - b.from || a.to - b.to)

  const lines: PreviewLine[] = [...lineClasses.entries()]
    .sort(([a], [b]) => a - b)
    .map(([line, classes]) => ({
      from: starts[line],
      to: lineEnd(text, starts, line),
      className: [...classes].join(' ')
    }))

  return { hidden, dimmed, marks, lines, widgets, links }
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

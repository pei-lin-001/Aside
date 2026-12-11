/**
 * What "the picture the reader means" is, read from the document.
 *
 * The figure is the object, not the `image` atom: a picture never travels
 * without its caption, an alignment applies to the block, and Delete on a bare
 * `image` would leave a figure with no picture in it — a document the schema
 * cannot express. So every gesture (a press, a keyboard delete, a menu row)
 * resolves the image's position to the figure around it here, once, and the
 * rest of the group works on ranges.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { NodeSelection, type EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

export interface FigureRange {
  /** Position before the figure block. */
  from: number
  /** Position after it. */
  to: number
  /** Position before the `image` child, which is where a picture's own node view sits. */
  imagePos: number
}

/** The figure containing `pos`, or null when `pos` is not in one. */
export function figureAt(doc: PMNode, pos: number): FigureRange | null {
  const at = Math.max(0, Math.min(pos, doc.content.size))
  const $pos = doc.resolve(at)
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    if (node.type.name !== 'figure') continue
    const from = $pos.before(depth)
    return { from, to: from + node.nodeSize, imagePos: from + 1 }
  }
  // A position exactly on the figure's own boundary resolves *outside* it: a
  // press on the sheet's edge, or the position a `NodeSelection` reports.
  for (const candidate of [at, at - 1]) {
    if (candidate < 0) continue
    const node = doc.nodeAt(candidate)
    if (node?.type.name === 'figure') {
      return { from: candidate, to: candidate + node.nodeSize, imagePos: candidate + 1 }
    }
  }
  return null
}

/**
 * The figure a node selection has picked out.
 *
 * Both selections are accepted — the figure (what a press makes) and the image
 * inside it (what ProseMirror itself may make, and what an arrow key through the
 * caption can reach) — because the reader's intent is the same either way and a
 * second way of selecting a picture must not show a different picture's strip.
 */
export function selectedFigure(state: EditorState): FigureRange | null {
  const selection = state.selection
  if (!(selection instanceof NodeSelection)) return null
  if (selection.node.type.name === 'figure') {
    return { from: selection.from, to: selection.to, imagePos: selection.from + 1 }
  }
  if (selection.node.type.name === 'image') return figureAt(state.doc, selection.from)
  return null
}

/** The `image` child of the figure at `from`, or null. */
export function imageIn(doc: PMNode, figureFrom: number): PMNode | null {
  const node = doc.nodeAt(figureFrom)
  if (!node || node.type.name !== 'figure') return null
  return node.firstChild?.type.name === 'image' ? node.firstChild : null
}

/** The figure a press landed in: the element under the pointer first, the position second. */
export function figureFromTarget(view: EditorView, target: Element | null): FigureRange | null {
  const element = target?.closest('[data-landmark="we-image"]')
  if (element) {
    try {
      const range = figureAt(view.state.doc, view.posAtDOM(element, 0))
      if (range) return range
    } catch {
      // An element the view no longer owns (a figure dragged away mid-press).
    }
  }
  return null
}

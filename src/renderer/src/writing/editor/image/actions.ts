/**
 * What the strip's buttons and the menu's rows *do*, once.
 *
 * The strip, the right-click menu and a double press all reach the same three
 * actions — align, replace, delete — so they are written here and called from
 * there, rather than three presses each having its own copy that can drift.
 */
import type { EditorView } from 'prosemirror-view'

import { measureImage } from '../measureImage.ts'
import type { ExtensionContext } from '../extensions.ts'
import { imageIn, type FigureRange } from './figure.ts'

/** The width of the page's text column: the largest a picture may be drawn. */
export function columnWidth(view: EditorView): number {
  const width = view.dom.clientWidth
  return width > 0 ? width : 0
}

/**
 * Replaces the picture and keeps the figure: same width, same caption.
 *
 * The stored width is what every exporter scales against, so a replaced picture
 * lands in the space the old one took instead of dropping a 4000-pixel photo
 * across the column. A picture that had no width yet (the natural size of the
 * old file) takes its own measured width, capped to the column, which is how it
 * was drawn.
 */
export async function replacePicture(ctx: ExtensionContext, view: EditorView, figureFrom: number, file: File): Promise<void> {
  const size = await measureImage(file)
  const src = await ctx.options.saveAsset(file)
  // The reader may have typed, moved or deleted while the file was being
  // stored: the position is re-read from the document that is there now.
  const image = imageIn(view.state.doc, figureFrom)
  if (!image) return
  const column = columnWidth(view)
  const stored = Number(image.attrs.width ?? 0)
  const width = Math.round(Math.min(stored > 0 ? stored : size.width, column > 0 ? column : stored || size.width))
  const height = Math.max(1, Math.round(width * (size.height / (size.width || width))))
  const alt = String(image.attrs.alt ?? '') || file.name.replace(/\.[^.]+$/, '')
  view.dispatch(
    view.state.tr.setNodeMarkup(figureFrom + 1, undefined, { ...image.attrs, src, alt, width, height })
  )
  view.focus()
}

/** Opens the system's file picker, then replaces the picture with what was picked. */
export function pickReplacement(ctx: ExtensionContext, view: EditorView, figureFrom: number): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/*'
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    if (file) void replacePicture(ctx, view, figureFrom, file)
  })
  input.click()
}

/**
 * Takes the figure out, caption and all, as one undoable step.
 *
 * `deleteSelection` on a node selection does the same thing, but a menu row or
 * a strip button is not a selection change: the range comes from the document
 * as it is when the row runs.
 */
export function deleteFigure(view: EditorView, range: FigureRange): void {
  const size = view.state.doc.content.size
  if (range.from < 0 || range.to > size) return
  view.dispatch(view.state.tr.delete(range.from, range.to).scrollIntoView())
  view.focus()
}

/** True when `pos` is still the figure the menu was opened on. */
export function sameFigure(view: EditorView, range: FigureRange): boolean {
  return view.state.doc.nodeAt(range.from)?.type.name === 'figure'
}

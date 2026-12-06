/**
 * The rows a press on a picture adds to the right-click menu.
 *
 * The editor answers what applies *there*; the menu surface itself belongs to
 * the navigation and menus group, which is why this file returns rows and never
 * draws them (`extensions.ts`, `contextMenu`). A press that is not on a picture
 * returns nothing, so the menu the reader sees is the one the object under the
 * pointer offers.
 */
import type { EditorView } from 'prosemirror-view'

import type { ContextMenuGroup, EditorExtension, ExtensionContext } from '../extensions.ts'
import { addCaption, deleteFigure, pickReplacement, sameFigure } from './actions.ts'
import type { ImageAlign } from './bar.ts'
import { figureAt, figureFromTarget, imageIn, type FigureRange } from './figure.ts'
import type { OriginalView } from './original.ts'
import type { AlignBridge } from './view.ts'

const ALIGN_ROWS: Array<{ align: ImageAlign; id: string; label: string }> = [
  { align: 'left', id: 'image-align-left', label: '靠左' },
  { align: 'center', id: 'image-align-center', label: '居中' },
  { align: 'right', id: 'image-align-right', label: '靠右' }
]

export function imageContextMenu(
  ctx: ExtensionContext,
  original: OriginalView,
  align?: AlignBridge
): NonNullable<EditorExtension['contextMenu']> {
  return (view: EditorView, pos: number, target: HTMLElement): ContextMenuGroup[] => {
    // The element under the pointer is the first answer: a press on the caption
    // is a press on the figure, and a press on the sheet beside it is not.
    const range = figureFromTarget(view, target) ?? figureAt(view.state.doc, pos)
    if (!range) return []
    if (!imageIn(view.state.doc, range.from)) return []
    // `figure` makes the caption optional and there is no other way to write one
    // back, so a figure without it offers the row that adds it.
    const figure = view.state.doc.nodeAt(range.from)
    const hasCaption = figure?.lastChild?.type.name === 'figure_caption'
    return [{ id: 'image', items: rows(ctx, original, align, range, !hasCaption) }]
  }
}

function rows(
  ctx: ExtensionContext,
  original: OriginalView,
  align: AlignBridge | undefined,
  pressed: FigureRange,
  captionMissing: boolean
) {
  /** The figure as it is when the row runs: the menu may have been open a while. */
  const live = (view: EditorView): FigureRange | null =>
    sameFigure(view, pressed) ? pressed : figureAt(view.state.doc, pressed.from)

  const items = [
    {
      id: 'image-replace',
      label: '替换图片',
      run(view: EditorView) {
        const range = live(view)
        if (range) pickReplacement(ctx, view, range.from)
      }
    },
    {
      id: 'image-original',
      label: '看原图',
      run(view: EditorView) {
        const range = live(view)
        const image = range ? imageIn(view.state.doc, range.from) : null
        if (image) original.show(String(image.attrs.src ?? ''), String(image.attrs.alt ?? ''))
      }
    }
  ]

  if (captionMissing) {
    items.push({
      id: 'image-caption',
      label: '添加题注',
      run(view: EditorView) {
        const range = live(view)
        if (range) addCaption(view, range.from)
      }
    })
  }

  // Without a way to write the alignment there is no row for it: a menu row that
  // does nothing is worse than a row that is not there.
  if (align) {
    for (const entry of ALIGN_ROWS) {
      items.push({
        id: entry.id,
        label: entry.label,
        run(view: EditorView) {
          const range = live(view)
          if (range) align.set(view, range.from, entry.align)
        }
      })
    }
  }

  items.push({
    id: 'image-delete',
    label: '删除',
    run(view: EditorView) {
      const range = live(view)
      if (range) deleteFigure(view, range)
    }
  })

  return items
}

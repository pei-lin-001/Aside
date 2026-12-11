/**
 * The image group (`docs/plan/writing-native.md`, 四): resize handles, dragging
 * a figure to another place, alignment, replacing a picture, the press that
 * opens the original.
 *
 * This file only assembles. The gestures live in `view.ts` (the picture's box,
 * its handles, the move), the arithmetic in `geometry.ts`, the floating strip
 * in `bar.ts`, the original in `original.ts` and the menu rows in `menu.ts` —
 * each small enough to be read on its own, and the group never has to edit the
 * editor's own assembly (`../index.ts`).
 *
 * The picture is drawn by a node view of its own rather than by the editor's
 * default one (`decorations.ts`), because the handles, the size chip and the
 * drag have to live inside the same box as the `<img>`; the default picture is
 * still what the document means, and the figure around it is untouched.
 *
 * Alignment is the layout group's: `setParagraphAlign` writes the figure's own
 * `align` attribute, and this group only offers the three buttons that call it.
 * A picture's place on the line is one rule, and it is written once.
 */
import { NodeSelection, Plugin, PluginKey } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

import type { EditorExtension, ExtensionContext } from '../extensions.ts'
import { setParagraphAlign } from '../layout/commands.ts'
import { figureAt } from './figure.ts'
import { imageContextMenu } from './menu.ts'
import { imageFitPlugin } from './repair.ts'
import { createOriginalView } from './original.ts'
import { imageNodeView, syncImageViews, type AlignBridge } from './view.ts'
import './image.css'

/**
 * The figure's alignment, through the layout group's command.
 *
 * The command works on the selection, so a row that opens from the menu first
 * puts a node selection on the figure it was opened on: the reader right-clicked
 * *that* picture, and a menu row is not a place to ask them to select it again.
 * The selection move is not a document change and leaves no history entry, so
 * the alignment itself is still the one step ⌘Z takes back.
 */
const alignBridge: AlignBridge = {
  current(view: EditorView, figureFrom: number): 'left' | 'center' | 'right' {
    const align = view.state.doc.nodeAt(figureFrom)?.attrs.align
    return align === 'left' || align === 'right' ? align : 'center'
  },
  set(view: EditorView, figureFrom: number, align: 'left' | 'center' | 'right'): void {
    const selection = view.state.selection
    const onFigure = selection instanceof NodeSelection && selection.from === figureFrom
    if (!onFigure) {
      const range = figureAt(view.state.doc, figureFrom)
      if (!range) return
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, range.from)))
    }
    setParagraphAlign(align)(view.state, (transaction) => view.dispatch(transaction))
  }
}

export function imageExtension(ctx: ExtensionContext): EditorExtension {
  // One frame for the whole editor, not one per picture: 看原图 is a place the
  // reader visits, and two pictures' worth of hidden dialogs is waste.
  const original = createOriginalView(ctx.root, (src) => ctx.options.assetUrl(src))

  return {
    nodeViews: { image: imageNodeView({ ctx, original, align: alignBridge }) },
    plugins: [imageKeysPlugin(), imageFitPlugin(), imageSelectionPlugin()],
    contextMenu: imageContextMenu(ctx, original, alignBridge),
    destroy: () => original.destroy()
  }
}

/**
 * Delete on a picture that ProseMirror itself selected takes the figure.
 *
 * A press selects the figure (the base keymap then deletes it and one ⌘Z brings
 * it back), but an arrow key or a gap cursor can land a node selection on the
 * bare `image` atom. Deleting that would leave a figure with no picture, which
 * the schema cannot express; the caption goes with its picture, as in Word.
 */
function imageKeysPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('imageKeys'),
    props: {
      handleKeyDown(view, event) {
        if (event.metaKey || event.ctrlKey || event.altKey) return false
        if (event.key !== 'Delete' && event.key !== 'Backspace') return false
        const selection = view.state.selection
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'image') return false
        const range = figureAt(view.state.doc, selection.from)
        if (!range) return false
        event.preventDefault()
        view.dispatch(view.state.tr.delete(range.from, range.to).scrollIntoView())
        return true
      }
    }
  })
}

/**
 * Tells the pictures when the selection moved.
 *
 * The selection can leave one figure for another without touching either node,
 * so `NodeView.update` never runs for the picture that lost it: this is the one
 * place that hears about it.
 */
function imageSelectionPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('imageSelection'),
    view: () => ({
      update() {
        syncImageViews()
      }
    })
  })
}

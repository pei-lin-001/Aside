/**
 * A figure whose picture was deleted goes whole, caption and all.
 *
 * Kept in its own file so a test can import the plugin: `index.ts` pulls in
 * `image.css`, which node refuses to load. The rule has nothing to do with the
 * picture's node view.
 */
import { Plugin, PluginKey, TextSelection } from 'prosemirror-state'
import { ReplaceAroundStep, ReplaceStep } from 'prosemirror-transform'

/**
 * A figure whose picture was deleted goes whole, caption and all.
 *
 * A caret at the start of a caption, Backspace, or a selection that covers the
 * picture: ProseMirror deletes the `image` range and then *fits* the figure —
 * the schema says a figure holds a picture first — by putting an empty `image`
 * back. The reader ends up with a broken picture, a caption and a figure number,
 * and nothing on screen says anything happened. The menu's 删除图片 already
 * means "the figure goes"; this makes the keyboard mean the same thing.
 *
 * The step is inspected rather than the result, so a figure that was already
 * broken before this edit is never taken away from under the reader.
 */
export function imageFitPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('imageFit'),
    appendTransaction(transactions, _oldState, state) {
      if (!transactions.some((tr) => tr.docChanged)) return null
      const removedPicture = transactions.some((tr) =>
        tr.steps.some((step, index) => {
          // Only a step that removes a range can take the picture with it. Mark
          // steps carry `from`/`to` too, and reading those as a deletion made
          // 「选中一段加粗」 look like "the picture went" — which then took every
          // figure whose picture was already missing with it.
          if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep)) return false
          if (step.to <= step.from) return false
          // A step's positions are resolved against the document *before* it
          // ran: the second step of a transaction is not positioned in
          // `tr.before`, which is the document before the first step.
          const before = tr.docs[index] ?? tr.before
          if (before.nodeAt(step.from)?.type.name === 'image') return true
          let inside = false
          before.nodesBetween(step.from, step.to, (node) => {
            if (node.type.name === 'image') {
              inside = true
              return false
            }
            return true
          })
          return inside
        })
      )
      if (!removedPicture) return null
      const broken: Array<{ from: number; to: number }> = []
      state.doc.descendants((node, pos) => {
        if (node.type.name !== 'figure') return true
        const picture = node.firstChild
        if (!picture || picture.type.name !== 'image' || !String(picture.attrs.src ?? '')) {
          broken.push({ from: pos, to: pos + node.nodeSize })
        }
        return false
      })
      if (!broken.length) return null
      const landing = broken[0].from
      const tr = state.tr
      for (const range of broken.reverse()) tr.delete(range.from, range.to)
      if (!tr.doc.childCount) tr.insert(0, state.schema.nodes.paragraph.create())
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.max(1, Math.min(landing, tr.doc.content.size - 1))), -1))
      return tr.scrollIntoView()
    }
  })
}

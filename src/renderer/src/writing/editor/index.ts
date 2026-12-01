/**
 * Placeholder editor: a bare ProseMirror view over the manuscript schema, so
 * the shell can mount something while the editor module is being built. The
 * editor worker replaces this file; the exported name and type stay.
 */
import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import type { CreateWritingEditor } from './api.ts'

export const createWritingEditor: CreateWritingEditor = (options) => {
  let references = options.manuscript.references
  const view = new EditorView(options.mount, {
    state: EditorState.create({ doc: options.manuscript.doc }),
    dispatchTransaction(tr) {
      view.updateState(view.state.apply(tr))
      if (tr.docChanged) options.onChange({ doc: view.state.doc, references })
    }
  })
  return {
    destroy: () => view.destroy(),
    focus: () => view.focus(),
    getManuscript: () => ({ doc: view.state.doc, references }),
    selection: () => {
      const { from, to, empty } = view.state.selection
      return empty ? null : { from, to, text: view.state.doc.textBetween(from, to, '\n') }
    },
    suggest: () => {
      references = [...references]
    }
  }
}

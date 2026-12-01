/**
 * Ids for headings, assigned after the node exists.
 *
 * An input rule (`# ` → heading) runs before the node is in the document, so it
 * cannot know an id; ProseMirror's `appendTransaction` can. Keeping the walk in
 * a pure function matters because the editor's tests drive it without a view.
 */
import type { Node as PMNode } from 'prosemirror-model'

/**
 * Every heading that has no id, in document order.
 *
 * A heading typed with `# ` is a real section and has to be referenceable
 * immediately — waiting for a save would leave a cross reference pointing at
 * nothing while the author is still writing the sentence.
 */
export function headingsWithoutIds(doc: PMNode, makeId: () => string): Array<{ pos: number; id: string }> {
  const missing: Array<{ pos: number; id: string }> = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading' && !node.attrs.id) missing.push({ pos, id: makeId() })
    return true
  })
  return missing
}

/**
 * Ids for the objects that are addressed by one, assigned after the node exists.
 *
 * An input rule (`# ` → heading) runs before the node is in the document, so it
 * cannot know an id; ProseMirror's `appendTransaction` can. The same goes for a
 * figure, a table or an equation that arrives from the clipboard, from a drop
 * or from a file written before the editor checked it. Keeping the walks in pure
 * functions matters because the editor's tests drive them without a view.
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

/** The objects a `cross_ref` can point at, and the prefix of the id they get. */
const OBJECT_ID_PREFIX: Record<string, string> = {
  figure: 'f',
  table_block: 't',
  math_display: 'e'
}

/**
 * Every figure, table and display equation whose id is missing or shared, in
 * document order, with the id it should get instead.
 *
 * Two rules, both of them about what the id is for. A figure with no id prints
 * no number while the counter still moves (the next one becomes 图 2) and
 * `validate` refuses to save the manuscript, so it needs one as soon as it
 * exists. An id an object already has and no other object uses must not be
 * rewritten: a `cross_ref` elsewhere points at it, and a repair that renamed it
 * would leave that reference pointing at nothing.
 *
 * `makeId` takes the node's prefix (`f`, `t`, `e`), so a repaired object reads
 * like one the editor inserted itself.
 */
export function objectsWithoutIds(
  doc: PMNode,
  makeId: (prefix: string) => string
): Array<{ pos: number; id: string }> {
  // Every id the document holds, headings and notes included: a repaired object
  // must not take a name that is already spoken for.
  const taken = new Set<string>()
  doc.descendants((node) => {
    const id = node.attrs.id
    if (typeof id === 'string' && id) taken.add(id)
    return true
  })
  /** The ids the objects before this one keep, so a repair never makes a new duplicate. */
  const claimed = new Set<string>()
  const found: Array<{ pos: number; id: string }> = []
  doc.descendants((node, pos) => {
    const prefix = OBJECT_ID_PREFIX[node.type.name]
    if (!prefix) return true
    const id = typeof node.attrs.id === 'string' ? node.attrs.id : ''
    if (id && !claimed.has(id)) {
      claimed.add(id)
      return true
    }
    let fresh = makeId(prefix)
    while (taken.has(fresh)) fresh = makeId(prefix)
    taken.add(fresh)
    found.push({ pos, id: fresh })
    return true
  })
  return found
}

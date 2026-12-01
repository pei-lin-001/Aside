/**
 * Small helpers for keyboard handling that need to see a *finished* node.
 *
 * ProseMirror's commands cannot know an id at input-rule time (the rule runs
 * before the node exists), so ids are assigned in `appendTransaction` once the
 * node is in the document. These helpers are the pure predicates that pass uses.
 */
import type { Node as PMNode, Schema } from 'prosemirror-model'

/** A heading, list or figure that a keystroke just created and that needs an id. */
export function headingKey(node: PMNode): string {
  return `${node.type.name}:${node.attrs.level ?? ''}`
}

export function listKey(node: PMNode): string {
  return node.type.name
}

export function mathKey(node: PMNode): string {
  return String(node.attrs.id ?? '')
}

/**
 * Gives every heading without an id one, in document order.
 *
 * Returns the positions and ids so the caller can apply them in one
 * transaction; a heading typed with `# ` is a real section and must be
 * referenceable immediately.
 */
export function assignHeadingIds(schema: Schema, doc: PMNode, makeId: () => string): Array<{ pos: number; id: string }> {
  void schema
  const missing: Array<{ pos: number; id: string }> = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading' && !node.attrs.id) missing.push({ pos, id: makeId() })
    return true
  })
  return missing
}

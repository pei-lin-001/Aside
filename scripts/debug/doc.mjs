/**
 * `pnpm dbg doc --compact`: the writing editor's document, one line per block.
 *
 * Why: 43 of the first round's 157 `eval` calls read
 * `window.__asideWritingEditor.getManuscript()` and then walked ProseMirror JSON
 * in the caller's head to find one figure's `width` or one paragraph's words.
 * The document is a contract (`src/shared/writing/schema/json.ts`) and printing
 * it whole is right when a shape is in doubt; the compact form is for the other
 * 40 calls, where the question is "which blocks are there, what do they say, and
 * where is the selection".
 *
 * Pure: the page hands the same JSON the editor's `getManuscript().doc` writes,
 * and `compactManuscript` is a function of that and the schema's own defaults.
 * The defaults are read from `manuscriptSchema`, not copied here: a copied table
 * would go stale the first time a node's default changed.
 */
import { manuscriptSchema } from '../../src/shared/writing/schema/schema.ts'

/** How much of a block's text one line carries. */
export const TEXT_MAX = 40

/** The schema's default attrs for a node type, or `{}` for one it does not know. */
function defaultsOf(type) {
  const attrs = manuscriptSchema.nodes?.[type]?.spec?.attrs ?? {}
  const out = {}
  for (const [key, spec] of Object.entries(attrs)) if (spec && 'default' in spec) out[key] = spec.default
  return out
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** All the text under a node, in document order. */
function textOf(node) {
  if (!node) return ''
  if (typeof node.text === 'string') return node.text
  return (node.content ?? []).map(textOf).join('')
}

/** `attrs` less the ones the schema already says; a required attr always shows. */
export function nonDefaultAttrs(type, attrs) {
  const defaults = defaultsOf(type)
  const kept = {}
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (key in defaults && same(defaults[key], value)) continue
    // A required attr the document did not set reads as null in JSON; printing
    // `id: null` on every block would bury the ones that do carry an id.
    if (!(key in defaults) && (value === null || value === undefined)) continue
    kept[key] = value
  }
  return kept
}

/**
 * The document as one line per block, plus the selection.
 *
 * `selection` is whatever the editor answered (`selection()` is null while the
 * caret is collapsed), narrowed to from/to; the text of a selection is what
 * `snapshot` and the export show, and a person reading a debug line wants the
 * positions.
 */
export function compactManuscript(document, { selection = null } = {}) {
  const doc = document?.doc ?? document ?? {}
  const blocks = (doc.content ?? []).map((node) => {
    const attrs = nonDefaultAttrs(node.type, node.attrs)
    return {
      type: node.type,
      ...(Object.keys(attrs).length ? { attrs } : {}),
      text: Array.from(textOf(node)).slice(0, TEXT_MAX).join('')
    }
  })
  return {
    selection: selection ? { from: selection.from, to: selection.to } : null,
    blocks
  }
}

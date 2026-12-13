/**
 * Ids for a document that arrived without them.
 *
 * A file is checked against the schema before it opens, and an object without
 * an id — a figure, a table, a display equation, a heading, a note — is an
 * error the editor cannot save past. The editor repairs what the reader brings
 * in (headingIds.ts), but a file written by an older build or by an importer is
 * already on disk before any editor sees it: it would open read-only with a
 * wall of internal paths and no way to fix itself. This is the same rule run
 * once at load, on the JSON, so every source is covered.
 *
 * Pure: no DOM, no ProseMirror. The ids are readable and deterministic (`h1`,
 * `t2`), assigned in document order and skipping every name the document
 * already uses, so a second open changes nothing.
 */
import type { DocumentJson } from '../manuscripts.ts'

/** The prefix each node type's id gets, as in the editor's repair pass. */
const PREFIX: Record<string, string> = {
  heading: 'h',
  footnote: 'fn',
  figure: 'f',
  table_block: 't',
  math_display: 'e'
}

interface JsonNode {
  type?: string
  attrs?: Record<string, unknown>
  content?: unknown[]
}

export interface IdRepairResult {
  doc: DocumentJson
  /** Whether anything was written; false means the document is unchanged. */
  changed: boolean
}

/**
 * The document with an id on every heading, note, figure, table and display
 * equation, and duplicate ids renamed.
 *
 * The first node to use a name keeps it: a `cross_ref` made against the earlier
 * object still points at the object it named. Every later one gets the next
 * free `<prefix><n>`.
 */
export function repairDocumentIds(doc: DocumentJson): IdRepairResult {
  // Structured copy: the caller's object (the record the renderer is about to
  // open) must not be mutated under it.
  const next = JSON.parse(JSON.stringify(doc)) as DocumentJson
  const used = new Set<string>()
  const assigned = new Set<string>()
  /** The names the walk has kept so far; a later repeat is renamed. */
  const kept = new Set<string>()
  let changed = false

  // Every existing name is spoken for, including one the walk has not reached
  // yet: a duplicate earlier in the document must not take the name of an
  // object further down, or the object that originally owned it would be
  // renamed for no reason.
  const reserve = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const item = node as JsonNode
    const id = item.attrs && typeof item.attrs === 'object' ? item.attrs.id : undefined
    if (typeof id === 'string' && id) used.add(id)
    if (Array.isArray(item.content)) for (const child of item.content) reserve(child)
  }
  reserve(next)

  const fresh = (prefix: string): string => {
    for (let n = 1; ; n += 1) {
      const candidate = `${prefix}${n}`
      if (!used.has(candidate) && !assigned.has(candidate)) {
        assigned.add(candidate)
        return candidate
      }
    }
  }

  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const item = node as JsonNode
    const prefix = item.type ? PREFIX[item.type] : undefined
    if (prefix) {
      const attrs = item.attrs && typeof item.attrs === 'object' ? item.attrs : {}
      const id = typeof attrs.id === 'string' && attrs.id ? attrs.id : ''
      if (id && !assigned.has(id) && !kept.has(id)) {
        kept.add(id)
      } else {
        attrs.id = fresh(prefix)
        item.attrs = attrs
        changed = true
      }
    }
    if (Array.isArray(item.content)) for (const child of item.content) visit(child)
  }

  visit(next)
  return { doc: next, changed }
}

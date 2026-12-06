/**
 * The JSON contract for a manuscript, and the validator every consumer runs.
 *
 * File layout of one manuscript folder (as decided in docs/plan/writing.md):
 *
 *   <folder>/document.json    { schemaVersion, doc }   — ProseMirror JSON
 *   <folder>/references.json  [ CSL-JSON item, … ]     — only cited + uncited items
 *   <folder>/assets/…         images; `image.src` is `assets/<file>`
 *
 * The validator is deliberately stricter than the schema itself: ProseMirror
 * only checks structure, so a repeated id, an image with no file behind it or a
 * table that is not caption-then-table would all pass the schema and fail
 * somewhere deep inside an exporter. Those are errors here, once, with a
 * location the editor can show.
 *
 * A *dangling* reference is not one of them: a citation of an item that has
 * been deleted from the library and a cross reference to a deleted figure are
 * what a manuscript looks like in the minute before its author fixes them, and
 * the renderers print `[?]` / `??` for both. They are warnings, because `store`
 * refuses to save on any error — an error here would mean every edit after that
 * deletion is lost rather than the paper keeping one visible placeholder.
 */
import { Fragment, Node as PMNode, type Schema } from 'prosemirror-model'
import { manuscriptSchema } from './schema.ts'
import type { Numbering } from './numbering.ts'

export const SCHEMA_VERSION = 1

export interface ManuscriptFile {
  schemaVersion: number
  doc: unknown
}

/** One CSL-JSON item, as stored in references.json. */
export interface Reference {
  id: string
  type: string
  [key: string]: unknown
}

export interface Manuscript {
  doc: PMNode
  references: Reference[]
}

export interface Problem {
  /** JSON path such as `doc.content[3].content[1]`. */
  path: string
  message: string
}

export interface ValidationResult {
  ok: boolean
  errors: Problem[]
  warnings: Problem[]
}

// ---------------------------------------------------------------------------
// Reading a document written by an older build
// ---------------------------------------------------------------------------

/**
 * A title that is not the document's first child becomes the body paragraph it
 * was standing in for.
 *
 * Nothing is dropped: the words and their marks are kept, and so is the
 * alignment. An empty title stays an empty paragraph, because the blank line the
 * author saw is where they meant to type.
 */
function titleAsBody(title: PMNode, schema: Schema): PMNode {
  // Only the alignment is carried over: the indents belong to body copy and the
  // title never had them. `create` fills every other attribute with its default.
  return schema.nodes.paragraph.create(
    { align: title.attrs.align ?? null },
    title.content,
    title.marks
  )
}

/**
 * One block, with every title below the document's own first child turned into a
 * paragraph.
 *
 * `keepTitle` is true for exactly one node: the document's first child, when it
 * is a title. Everything else — a title among the body blocks, a second title
 * beside the first, a title inside a table cell — is a title the schema no longer
 * allows there. Blocks are walked through, so a note or a cell carried by an
 * older file is repaired too.
 */
function migrateTitleNodes(block: PMNode, schema: Schema, keepTitle: boolean): PMNode {
  if (block.type.name === 'title' && !keepTitle) return titleAsBody(block, schema)
  // An inline node (a note) holds blocks; a textblock holds words. Only the
  // former can contain a title.
  if (block.isTextblock || block.isLeaf) return block
  const children: PMNode[] = []
  let changed = false
  block.forEach((child) => {
    const next = migrateTitleNodes(child, schema, false)
    if (next !== child) changed = true
    children.push(next)
  })
  return changed ? block.copy(Fragment.fromArray(children)) : block
}

/**
 * `doc` with the titles this schema cannot hold written as paragraphs, and a body
 * block when it has none.
 *
 * Kept separate from the JSON below because an undo step, a restore or a draft
 * held in memory may hand the editor a document node rather than a file.
 *
 * A document needs one block besides the title — `doc: 'title? block+'` — and
 * while `title` counted as a block, "only the title" was a legal document: a
 * reader could delete the last paragraph of a manuscript that had nothing else,
 * and those files are on disk. They are repaired here for the same reason the
 * misplaced titles are: the schema cannot hold them, and an unreadable manuscript
 * is worse than one blank line the author can type in.
 */
export function migrateDocument(doc: PMNode, schema: Schema = doc.type.schema): PMNode {
  const children: PMNode[] = []
  let changed = false
  doc.forEach((child, offset) => {
    const next = migrateTitleNodes(child, schema, offset === 0)
    if (next !== child) changed = true
    children.push(next)
  })
  // No body block left: the title is not one, and neither is nothing at all.
  if (!children.some((child) => child.type.name !== 'title')) {
    children.push(schema.nodes.paragraph.create())
    changed = true
  }
  return changed ? doc.copy(Fragment.fromArray(children)) : doc
}

/**
 * The same repair, on the JSON a manuscript file holds.
 *
 * For a while `title` was a member of the `block` group, so ProseMirror picked
 * it as the default block: Enter at the start of a line and "delete the last
 * block" both wrote a manuscript title into the middle of the page. Those files
 * are on readers' disks, and the schema no longer accepts them — `title` is now
 * named directly by `doc`, and can only be its first child. Reading one has to
 * keep working, so every title that is not the document's first child is read as
 * a paragraph: nothing is lost, and the next save writes the repaired document
 * back.
 *
 * The input is not modified; the returned value is new JSON.
 */
export function migrateDocJson(doc: unknown, schema: Schema = manuscriptSchema): unknown {
  return migrateDocument(PMNode.fromJSON(schema, doc), schema).toJSON()
}

export function parseManuscript(
  file: ManuscriptFile,
  // CSL-JSON on disk is open-ended, so a plain parsed array is accepted and
  // narrowed here rather than at every call site.
  references: Reference[] | unknown[],
  schema: Schema = manuscriptSchema
): Manuscript {
  if (file.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`unsupported schemaVersion ${String(file.schemaVersion)}; expected ${SCHEMA_VERSION}`)
  }
  return {
    // Migrated here, before anything that reads the document: `validate`, the
    // exporters and the editor all expect a document this schema can hold.
    doc: migrateDocument(PMNode.fromJSON(schema, file.doc), schema),
    references: references as Reference[]
  }
}

export function serializeManuscript(manuscript: Manuscript): { document: ManuscriptFile; references: Reference[] } {
  return {
    document: { schemaVersion: SCHEMA_VERSION, doc: manuscript.doc.toJSON() },
    references: manuscript.references
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

interface CollectOptions {
  /** Keys present in references.json; citations of anything else are errors. */
  referenceIds: Set<string>
  /** Asset file names that exist; `image.src` must be one of them. */
  assetNames: Set<string> | null
}

const REQUIRED_ID_NODES = new Set(['figure', 'table_block', 'math_display'])
const INLINE_ATOMS = new Set(['math_inline', 'citation', 'cross_ref'])

/**
 * Structural + semantic checks. Returns errors and warnings rather than
 * throwing so the editor can highlight every problem at once.
 */
export function validate(doc: PMNode, options: CollectOptions): ValidationResult {
  const errors: Problem[] = []
  const warnings: Problem[] = []
  const ids = new Map<string, string>()
  const referenced = new Set<string>()
  /** A document has at most one table of contents; a second would print twice. */
  let tocCount = 0

  const walkInline = (node: PMNode, path: string, insideCode: boolean): void => {
    for (let i = 0; i < node.childCount; i += 1) {
      const child = node.child(i)
      const childPath = `${path}.content[${i}]`
      if (child.isText) continue
      const name = child.type.name
      if (INLINE_ATOMS.has(name) || name === 'footnote') {
        if (insideCode) errors.push({ path: childPath, message: `${name} is not allowed inside a code block` })
        if (name === 'citation') {
          const list: unknown = child.attrs.ids
          if (!Array.isArray(list) || list.length === 0) {
            errors.push({ path: childPath, message: 'citation has no ids' })
          } else {
            for (const id of list) {
              if (typeof id !== 'string') {
                errors.push({ path: childPath, message: 'citation id is not a string' })
              } else if (!options.referenceIds.has(id)) {
                // A warning, not an error: the citation still prints (as `[?]`),
                // and refusing the save would throw away every later edit.
                warnings.push({ path: childPath, message: `citation references missing item "${id}"` })
              }
            }
          }
        }
        if (name === 'cross_ref') {
          const target: unknown = child.attrs.target
          if (typeof target !== 'string' || !target) {
            errors.push({ path: childPath, message: 'cross_ref has no target' })
          } else {
            referenced.add(target)
          }
        }
        if (name === 'footnote' && child.textContent.trim() === '') {
          warnings.push({ path: childPath, message: 'footnote is empty' })
        }
      }
      if (name === 'footnote') {
        for (let j = 0; j < child.childCount; j += 1) walkBlock(child.child(j), `${childPath}.content[${j}]`)
      }
    }
  }

  // Table cells contain blocks; a cross-ref inside a cell is legal, so the
  // walk has to descend into tables too.
  const walkBlock = (node: PMNode, path: string): void => {
    const name = node.type.name
    if (name === 'toc') {
      tocCount += 1
      if (tocCount > 1) errors.push({ path, message: 'a document has at most one table of contents' })
      return
    }
    if (REQUIRED_ID_NODES.has(name) && !node.attrs.id) {
      errors.push({ path, message: `${name} has no id, so it cannot be cross-referenced` })
    }
    if (name === 'heading' && !node.attrs.id) {
      // Headings are auto-numbered and cross-referencable; a missing id only
      // matters if someone points at it, so this is a warning.
      warnings.push({ path, message: 'heading has no id' })
    }
    if (typeof node.attrs.id === 'string' && node.attrs.id) {
      const previous = ids.get(node.attrs.id)
      if (previous) errors.push({ path, message: `duplicate id "${node.attrs.id}" (also at ${previous})` })
      else ids.set(node.attrs.id, path)
    }

    if (name === 'code_block') {
      // Code blocks hold plain text only; the schema already forbids marks.
      return
    }
    if (name === 'image') {
      const src = String(node.attrs.src ?? '')
      if (!src) errors.push({ path, message: 'image has no src' })
      else if (options.assetNames && !options.assetNames.has(src.replace(/^assets\//, ''))) {
        errors.push({ path, message: `image src "${src}" is not in assets/` })
      }
      return
    }
    if (name === 'figure') {
      const kinds: string[] = []
      node.forEach((child) => kinds.push(child.type.name))
      if (!kinds.includes('image')) errors.push({ path, message: 'figure has no image' })
      if (kinds.filter((k) => k === 'figure_caption').length > 1) errors.push({ path, message: 'figure has two captions' })
      if (!kinds.includes('figure_caption')) warnings.push({ path, message: 'figure has no caption' })
    }
    if (name === 'table_block') {
      const kinds: string[] = []
      node.forEach((child) => kinds.push(child.type.name))
      const expected = kinds.join(',')
      if (expected !== 'table_caption,table') {
        errors.push({ path, message: `table_block must be caption then table, got "${expected}"` })
      }
    }
    if (name === 'table') {
      checkTable(node, path, errors)
    }

    if (node.isTextblock) {
      walkInline(node, path, false)
      return
    }
    for (let i = 0; i < node.childCount; i += 1) walkBlock(node.child(i), `${path}.content[${i}]`)
  }

  walkBlock(doc, 'doc')

  for (const target of referenced) {
    // Same reason as a missing citation item: the reference prints `??`, which
    // is the reader's cue to fix it, and the manuscript stays saveable.
    if (!ids.has(target)) warnings.push({ path: 'doc', message: `cross_ref points at missing id "${target}"` })
  }

  return { ok: errors.length === 0, errors, warnings }
}

/**
 * Tables may have ragged rows of cells because of merges, but the *grid* they
 * occupy must be rectangular — otherwise Word, Typst and LaTeX all have to
 * guess, and they guess differently. This walks the occupancy grid, so a
 * rowspan reaching into a row that has no matching hole is caught too.
 */
function checkTable(table: PMNode, path: string, errors: Problem[]): void {
  const occupied: boolean[][] = []
  for (let r = 0; r < table.childCount; r += 1) {
    const row = table.child(r)
    const cells = row.childCount
    let column = 0
    for (let c = 0; c < cells; c += 1) {
      const cell = row.child(c)
      const colspan = Math.max(1, Number(cell.attrs.colspan) || 1)
      const rowspan = Math.max(1, Number(cell.attrs.rowspan) || 1)
      while (occupied[r]?.[column]) column += 1
      for (let dr = 0; dr < rowspan; dr += 1) {
        const targetRow = r + dr
        if (targetRow >= table.childCount) {
          errors.push({ path: `${path}.content[${r}].content[${c}]`, message: 'rowspan reaches past the last row' })
          continue
        }
        occupied[targetRow] ??= []
        for (let dc = 0; dc < colspan; dc += 1) {
          if (occupied[targetRow][column + dc]) {
            errors.push({
              path: `${path}.content[${r}].content[${c}]`,
              message: `merged cell overlaps another cell at row ${targetRow + 1}, column ${column + dc + 1}`
            })
          }
          occupied[targetRow][column + dc] = true
        }
      }
      column += colspan
    }
  }
  const widths = occupied.map((row) => row.filter(Boolean).length)
  const first = widths[0] ?? 0
  for (let r = 0; r < widths.length; r += 1) {
    if (widths[r] !== first) {
      errors.push({ path: `${path}.content[${r}]`, message: `row covers ${widths[r]} columns but the table has ${first}` })
    }
  }
}

/** Convenience: validate a plain JSON manuscript file plus its references. */
export function validateFile(
  file: ManuscriptFile,
  references: Reference[],
  assetNames: Set<string> | null = null,
  schema: Schema = manuscriptSchema
): ValidationResult {
  let manuscript: Manuscript
  try {
    manuscript = parseManuscript(file, references, schema)
  } catch (error) {
    return { ok: false, errors: [{ path: 'doc', message: (error as Error).message }], warnings: [] }
  }
  return validate(manuscript.doc, { referenceIds: new Set(references.map((r) => r.id)), assetNames })
}

/** Ids that a cross_ref may point at, in document order — used by the UI picker. */
export function referenceableObjects(numbering: Numbering): Array<{ id: string; kind: string; number: string; text: string }> {
  return [...numbering.objects.values()].map(({ id, kind, number, text }) => ({ id, kind, number, text }))
}

/**
 * Ids for the objects that are addressed by one, assigned after the node exists.
 *
 * An input rule (`# ` → heading) runs before the node is in the document, so it
 * cannot know an id; ProseMirror's `appendTransaction` can. The same goes for a
 * figure, a table or an equation that arrives from the clipboard, from a drop
 * or from a file written before the editor checked it. Keeping the walks in pure
 * functions matters because the editor's tests drive them without a view.
 *
 * Two costs are managed here, because a repair pass runs on every transaction:
 *
 * - **Whether to look at all.** Typing, deleting and bolding can neither bring in
 *   an object nor rename one, so `mayBringObjectIds` / `mayBringHeadingIds` read
 *   the steps instead of the document, and the plugin walks nothing when they
 *   say no.
 * - **How far to look.** Collecting the ids a name must avoid and finding the
 *   objects that need one happen in a single walk, and the words of a paragraph
 *   are stepped over: text carries no id.
 */
import type { Node as PMNode, Slice } from 'prosemirror-model'
import type { Transaction } from 'prosemirror-state'
import { AttrStep, ReplaceAroundStep, ReplaceStep, type Step } from 'prosemirror-transform'

/**
 * The node types a repair pass names: the prefix their id gets, and the set
 * whose names they are claimed against.
 */
interface IdType {
  prefix: string
  /** Notes and objects are two sets: see `unclaimed`. */
  group: 'note' | 'object'
}

const ID_TYPES: Record<string, IdType> = {
  footnote: { prefix: 'fn', group: 'note' },
  figure: { prefix: 'f', group: 'object' },
  table_block: { prefix: 't', group: 'object' },
  math_display: { prefix: 'e', group: 'object' }
}

/** The objects a `cross_ref` can point at: what `objectsWithoutIds` repairs. */
const OBJECT_TYPES = new Set(['figure', 'table_block', 'math_display'])

/** The node type the heading rule repairs, and the prefix of its id. */
const HEADING_TYPE = 'heading'
const HEADING_PREFIX = 'h'
const HEADING_TYPES: Record<string, IdType> = { [HEADING_TYPE]: { prefix: HEADING_PREFIX, group: 'object' } }

/**
 * Every node a walk collects a candidate for.
 *
 * The two passes stay apart in what they *repair* — a note's name is not an
 * object's — but they read the same walk, so headings are named here too and the
 * callers filter. That is also what makes the ids of one set spoken for in the
 * other: `validate` compares every block id in one namespace, so a figure taking
 * an id a heading already uses would be a document it refuses to save.
 */
const SCANNED_TYPES: Record<string, IdType> = { ...ID_TYPES, ...HEADING_TYPES }

/** One node that has to carry an id of its own, and the id it uses now. */
interface IdCandidate {
  pos: number
  name: string
  prefix: string
  group: IdType['group']
  id: string
}

/** The id a node should get instead of the one it has (or has not). */
export interface IdRepair {
  pos: number
  id: string
}

// ---------------------------------------------------------------------------
// Is it worth walking the document?
// ---------------------------------------------------------------------------

/**
 * True when one of the transaction's steps could have carried in an object
 * without an id, or renamed one.
 *
 * A paste, a drop, an undo of either, a block type change (`# ` becomes a
 * heading through a `ReplaceAroundStep` around the new node) and `setNodeMarkup`
 * all leave the content they insert in a step's slice; an attribute change that
 * names its attribute is the other way an id can move. Everything else — typing,
 * deleting, adding a mark — leaves the ids of the document exactly as they were,
 * so a walk over every block of a fifty-page manuscript would find nothing.
 */
export function mayBringObjectIds(tr: Transaction): boolean {
  return tr.steps.some((step) => stepCarries(step, ID_TYPES))
}

/** The same question for the headings `headingIdsPlugin` names. */
export function mayBringHeadingIds(tr: Transaction): boolean {
  return tr.steps.some((step) => stepCarries(step, HEADING_TYPES))
}

function stepCarries(step: Step, types: Record<string, IdType>): boolean {
  // `setNodeAttribute` is the one step that changes an id without inserting the
  // node again; `setNodeMarkup` shows up as a replace step, below.
  if (step instanceof AttrStep) return step.attr === 'id'
  if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep)) return false
  return sliceHolds(step.slice, types)
}

function sliceHolds(slice: Slice, types: Record<string, IdType>): boolean {
  let found = false
  slice.content.descendants((node) => {
    if (found) return false
    found = Object.hasOwn(types, node.type.name)
    return !found
  })
  return found
}

// ---------------------------------------------------------------------------
// One walk for both questions
// ---------------------------------------------------------------------------

/**
 * Every node that carries an id, and every node that should, from one walk.
 *
 * The repair needs both facts at once — "is this name already spoken for" and
 * "who has no name" — and walking a long manuscript twice for them is the cost
 * the pass is trying to avoid. Text is stepped over: the words of a paragraph
 * cannot hold an id, so only its inline atoms are looked at, and a note among
 * them opens up into blocks again.
 */
function scanIds(doc: PMNode): { counts: Map<string, number>; candidates: IdCandidate[] } {
  const counts = new Map<string, number>()
  const candidates: IdCandidate[] = []
  const visit = (node: PMNode, pos: number): void => {
    const id = typeof node.attrs.id === 'string' ? node.attrs.id : ''
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
    const type = SCANNED_TYPES[node.type.name]
    if (type) candidates.push({ pos, name: node.type.name, prefix: type.prefix, group: type.group, id })
    node.forEach((child, offset) => {
      if (!child.isText) visit(child, pos + 1 + offset)
    })
  }
  // The document's own children start at 0, not one past its opening token.
  doc.forEach((child, offset) => {
    if (!child.isText) visit(child, offset)
  })
  return { counts, candidates }
}

/**
 * The candidates that need a fresh id, in document order.
 *
 * A named node keeps its id when no earlier one of its set claimed it: the first
 * of two sharing one keeps the name, so a `cross_ref` that was made for it still
 * lands on it. Notes and objects are claimed apart — `validate` does not compare
 * their ids, so a name a note and a figure happen to share is not an error, and
 * renaming the figure would break the reference that was made for it. A pass that
 * repairs headings asks its own question: what an earlier *heading* claimed.
 */
function* unclaimed(candidates: readonly IdCandidate[]): Generator<IdCandidate> {
  const claimed = new Map<IdType['group'], Set<string>>()
  for (const candidate of candidates) {
    let names = claimed.get(candidate.group)
    if (!names) {
      names = new Set<string>()
      claimed.set(candidate.group, names)
    }
    if (candidate.id && !names.has(candidate.id)) {
      names.add(candidate.id)
      continue
    }
    yield candidate
  }
}

/**
 * Ids for the given candidates, in document order.
 *
 * Every id the document already uses is spoken for, so a repair never takes a
 * name a `cross_ref` (or a note) already answers to. `makeId` takes the node's
 * prefix (`f`, `t`, `e`, `fn`, `h`), so a repaired node reads like one the editor
 * inserted itself.
 */
function planIds(
  candidates: readonly IdCandidate[],
  counts: Map<string, number>,
  makeId: (prefix: string) => string
): IdRepair[] {
  const taken = new Set(counts.keys())
  const repairs: IdRepair[] = []
  for (const candidate of unclaimed(candidates)) {
    let fresh = makeId(candidate.prefix)
    while (taken.has(fresh)) fresh = makeId(candidate.prefix)
    taken.add(fresh)
    repairs.push({ pos: candidate.pos, id: fresh })
  }
  return repairs
}

// ---------------------------------------------------------------------------
// The two rules
// ---------------------------------------------------------------------------

/**
 * Every heading whose id is missing or already used by an earlier heading, in
 * document order, with the id it should get instead.
 *
 * A heading typed with `# ` is a real section and has to be referenceable
 * immediately — waiting for a save would leave a cross reference pointing at
 * nothing while the author is still writing the sentence.
 *
 * A *shared* id matters as much as a missing one: `validate` counts two blocks
 * with one id as an error, so the manuscript would stop saving — and the author
 * did nothing but press a key. The first heading to use the name keeps it (the
 * order the reader sees, and what a `cross_ref` made for that section points at);
 * the ones after it are named again.
 */
export function headingIdsToRepair(doc: PMNode, makeId: (prefix: string) => string): IdRepair[] {
  const { counts, candidates } = scanIds(doc)
  return planIds(
    candidates.filter((candidate) => candidate.name === HEADING_TYPE),
    counts,
    makeId
  )
}

/**
 * Every note, figure, table and display equation that needs an id, in document
 * order, with the id it should get.
 *
 * Two rules, both of them about what the id is for. A figure with no id prints
 * no number while the counter still moves (the next one becomes 图 2) and
 * `validate` refuses to save the manuscript, so it needs one as soon as it
 * exists. An id an object already has and no other object uses must not be
 * rewritten: a `cross_ref` elsewhere points at it, and a repair that renamed it
 * would leave that reference pointing at nothing.
 *
 * Headings are scanned by the same walk and dropped here: a section's name is
 * the heading rule's business (`headingIdsToRepair`), never this pass's.
 */
export function idsToRepair(doc: PMNode, makeId: (prefix: string) => string): IdRepair[] {
  const { counts, candidates } = scanIds(doc)
  return planIds(
    candidates.filter((candidate) => candidate.name !== HEADING_TYPE),
    counts,
    makeId
  )
}

/**
 * Every figure, table and display equation whose id is missing or shared, in
 * document order, with the id it should get instead.
 *
 * The same rule as `idsToRepair`, for the objects alone: what a `cross_ref`
 * needs, without the notes `footnoteIdsPlugin` also names.
 */
export function objectsWithoutIds(doc: PMNode, makeId: (prefix: string) => string): IdRepair[] {
  const { counts, candidates } = scanIds(doc)
  return planIds(
    candidates.filter((candidate) => OBJECT_TYPES.has(candidate.name)),
    counts,
    makeId
  )
}

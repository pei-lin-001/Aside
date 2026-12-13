/**
 * The writing editor's public face (frozen; changes need the lead's approval).
 *
 * The app shell (draft view, storage, export) only ever talks to the editor
 * through `createWritingEditor` in `./index.ts`, which returns this handle.
 * Everything inside the paper sheet — the ProseMirror view, the format bar,
 * math, tables, footnotes, suggestions — belongs to the editor module.
 */
import { Plugin } from 'prosemirror-state'

import type { Manuscript, Reference } from '../../../../shared/writing/schema/json.ts'
import type { SuggestionStep } from '../../../../shared/writing/rewrite/index.ts'
import type { ContextMenuGroup } from './extensions.ts'

export interface WritingEditorOptions {
  /** The element the editor renders into; the editor owns its children. */
  mount: HTMLElement
  manuscript: Manuscript
  /** Called after each change the reader makes. The shell debounces saving. */
  onChange(manuscript: Manuscript): void
  /** Store a pasted or dropped image in the draft's assets; resolves to the `src` to put in the doc (e.g. "assets/3f2a.png"). */
  saveAsset(file: File): Promise<string>
  /** Turn a doc `src` into a URL the renderer can load. */
  assetUrl(src: string): string
  /** Let the reader pick a reference to cite; null when they cancel. Optional until the library picker exists. */
  pickReference?(): Promise<Reference | null>
  /**
   * The reader pressed one entry of the bibliography under the page. The
   * anchor is that entry's box on screen, for a surface that opens beside it.
   */
  onOpenReference?(id: string, anchor: DOMRect): void
  /**
   * The reader pressed a citation marker in the text. A single press: the
   * caret and any selection stay where the browser put them. The anchor is the
   * marker's own box, not the line's, so a card can sit beside the number.
   */
  onOpenCitation?(info: CitationInfo, anchor: DOMRect): void
  /**
   * Whether the page takes edits. Default true; a manuscript this build cannot
   * save (a schema error, a newer version) is opened to be read, so the reader
   * is never able to type words that cannot be written.
   */
  editable?: boolean
}

/**
 * Whether a manuscript with this read status may be edited.
 *
 * Only `invalid` is read-only: the file is there and readable, the editor can
 * show what is wrong with it, but `saveManuscript` refuses every write, so a
 * page that took keystrokes would lose them. Every other status either has a
 * page that can be saved (`ready`) or is not a page at all.
 */
export function editableFor(status: string): boolean {
  return status !== 'invalid'
}

/**
 * Keeps a read-only page read-only: every transaction that would change the
 * document is dropped, so it is not only the keyboard — a toolbar command, a
 * menu action or a model endpoint dispatching into the editor is refused too.
 */
export function readOnlyPlugin(): Plugin {
  return new Plugin({
    filterTransaction: (transaction) => !transaction.docChanged
  })
}

/** The citation a press in the text landed on, read from the document. */
export interface CitationInfo {
  /** Document position of the citation node itself. */
  pos: number
  ids: string[]
  locator: string | null
}

/** Where a selection sits on screen, in viewport coordinates. */
export interface SelectionBox {
  /** The selection's first line: a status chip hangs above it, over read text. */
  top: number
  /** The selection's last line: the action chip hangs under the words it acts on. */
  bottom: number
  right: number
  left: number
}

export interface WritingEditor {
  destroy(): void
  focus(): void
  getManuscript(): Manuscript
  /** The current text selection, or null when it is collapsed. */
  selection(): { from: number; to: number; text: string } | null
  /** Propose replacing [from, to) with `text` as a suggestion the reader accepts or rejects. */
  suggest(from: number, to: number, text: string): void
  /**
   * The place on screen of a document range, for a chip that hangs off it, or
   * null when it has no box (an edit has moved past it, the range is empty at a
   * node boundary, the sheet is not laid out yet). Read live: the caller asks
   * again whenever it needs the box rather than keeping one.
   */
  boxOf(from: number, to: number): SelectionBox | null
  /** `boxOf` for the reader's current selection. */
  selectionBox(): SelectionBox | null
  /**
   * Lands a planned rewrite as suggestions: the steps are applied back to front,
   * so their positions stay valid, and the whole batch is one undo step. The
   * document is unchanged when `steps` is empty. Returns how many suggestions
   * were created (a step that inserts empty content is a plain deletion and
   * still counts).
   */
  land(steps: SuggestionStep[]): number
  /**
   * Replaces the library entry with the same id. The document does not change,
   * but the citations and the bibliography under the page are derived from the
   * reference list, so both are refreshed and the shell is told — its autosave
   * has to write the new references.json even when the page's words did not
   * move. An id that is not in the list is ignored.
   */
  updateReference(reference: Reference): void
  /**
   * Adds a bibliography entry written by hand. The page and the bibliography
   * are derived from this list, and the shell's autosave has to write the new
   * `references.json`, so the change is announced like an edit — the document's
   * own words do not move.
   */
  addReference(reference: Reference): void
  /**
   * Sets the locator (the page or chapter a citation points at) on the citation
   * node at `pos`; null and the empty string both mean "no locator". One
   * ordinary transaction, so it undoes in one step like any other edit.
   */
  setCitationLocator(pos: number, locator: string | null): void
  /**
   * How many suggestions the document is holding.
   *
   * One number for every surface that shows one: the chip over the passage after
   * a rewrite, the 审阅 badge on the toolbar and the export menu's 「N 处建议」.
   * It is read from the document, so it is already right when `land()` returns —
   * the batch is applied before the return — and drops to zero the moment the
   * last suggestion is decided.
   */
  pendingSuggestionCount(): number
  /**
   * Settles every pending suggestion as one decision, in one undo step.
   *
   * The review list's 全部接受 / 全部拒绝 and the rewrite status row's pair both
   * call this; there is no second implementation to drift from. A no-op when
   * nothing is pending.
   */
  resolveAllSuggestions(decision: 'accept' | 'reject'): void
  /**
   * Opens the 审阅 list under the toolbar's button — the same list the button
   * opens, for a menu elsewhere (the export menu's 先审阅) that has to reach it.
   */
  openReview(): void
  /**
   * The rows a right-click at `pos` should offer, one group per owner.
   *
   * The editor answers what applies *there* — a picture, a table, a formula —
   * and the caller owns the surface: whether it opens, where it opens and how
   * the rows are drawn is the menu's business, not the document's. `target` is
   * the element under the pointer, so a group can recognise its own object
   * without the document being resolved twice. Empty means no menu.
   */
  contextMenuAt(pos: number, target: HTMLElement): ContextMenuGroup[]
  /**
   * Hears a selection action asked from outside the page — a row of the
   * right-click menu — the way the chip's own button asks for it (`'rewrite'`
   * opens the request row on the reader's passage). Returns the unsubscribe.
   *
   * The chip cannot be the door here: the press that opens the menu dismisses
   * it. The listener is told only when the editor has something selected.
   */
  onSelectionAction(listener: (kind: 'rewrite') => void): () => void
  /**
   * Puts the caret on [from, to) and scrolls the passage into view. Used when a
   * quote is clicked and its anchor has been found in the document as it is now.
   * The scroll and the selection are done in that order: an off-screen block has
   * no real box until it is laid out, so the page is scrolled to where the words
   * will be before the selection is placed on them.
   */
  seek(from: number, to: number): void
}

export type CreateWritingEditor = (options: WritingEditorOptions) => WritingEditor

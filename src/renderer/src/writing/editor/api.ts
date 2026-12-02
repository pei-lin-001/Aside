/**
 * The writing editor's public face (frozen; changes need the lead's approval).
 *
 * The app shell (draft view, storage, export) only ever talks to the editor
 * through `createWritingEditor` in `./index.ts`, which returns this handle.
 * Everything inside the paper sheet — the ProseMirror view, the format bar,
 * math, tables, footnotes, suggestions — belongs to the editor module.
 */
import type { Manuscript, Reference } from '../../../../shared/writing/schema/json.ts'
import type { SuggestionStep } from '../../../../shared/writing/rewrite/index.ts'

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
   * Puts the caret on [from, to) and scrolls the passage into view. Used when a
   * quote is clicked and its anchor has been found in the document as it is now.
   */
  seek(from: number, to: number): void
}

export type CreateWritingEditor = (options: WritingEditorOptions) => WritingEditor

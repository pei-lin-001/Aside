/**
 * The writing editor's public face (frozen; changes need the lead's approval).
 *
 * The app shell (draft view, storage, export) only ever talks to the editor
 * through `createWritingEditor` in `./index.ts`, which returns this handle.
 * Everything inside the paper sheet — the ProseMirror view, the format bar,
 * math, tables, footnotes, suggestions — belongs to the editor module.
 */
import type { Manuscript, Reference } from '../../../../shared/writing/schema/json.ts'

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

export interface WritingEditor {
  destroy(): void
  focus(): void
  getManuscript(): Manuscript
  /** The current text selection, or null when it is collapsed. */
  selection(): { from: number; to: number; text: string } | null
  /** Propose replacing [from, to) with `text` as a suggestion the reader accepts or rejects. */
  suggest(from: number, to: number, text: string): void
}

export type CreateWritingEditor = (options: WritingEditorOptions) => WritingEditor

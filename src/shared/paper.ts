/**
 * A paper in the library: the state the list shows, the structured text the
 * reading page renders, and the translation beside it.
 *
 * The shapes here are the contract between the main process (which owns the
 * files and the background work) and the window (the library list, the reading
 * page) — and, in tests, between this module and anything that fakes them. The
 * reading page has to be able to draw the experiment's `index.html` from
 * `PaperDoc` alone, so every block carries what that page needed: its place in
 * the reading order, its stable id, its English, and its Chinese once there is
 * one.
 *
 * Pure: no Electron, no file system, no model.
 */

import type { DocBinaryFile, KeyStatus } from './types'

/** `library/<paperId>/`; the first 16 hex digits of the PDF's SHA-256. */
export type PaperId = string

/**
 * Where a paper is in the background pipeline.
 *
 * - `parsing` — uploaded to MinerU, waiting for the extract result.
 * - `translating` — the structure is here, units are being translated.
 * - `ready` — readable. Single units may still be `pending` or `failed`; the
 *   paper as a whole is readable either way.
 * - `failed` — stopped; `error` says why and `retry()` resumes from that step.
 */
export type PaperStatus = 'parsing' | 'translating' | 'ready' | 'failed'

/**
 * How far the current step has got. Stages are what the step actually knows:
 * MinerU reports pages it has extracted, translation counts units it has
 * finished. A step with no count to report omits `total`.
 */
export interface PaperProgress {
  stage: 'upload' | 'parse' | 'structure' | 'translate'
  done: number
  total?: number
}

/** One row of the library, and the whole of what the list needs. */
export interface PaperMeta {
  id: PaperId
  /** The parsed title; empty until MinerU has answered. */
  title: string
  /**
   * The PDF's own file name at import, extension included. The row shows it
   * while `title` is still empty: an id says nothing to a reader, and this is
   * the one thing about the paper the import already knew.
   */
  fileName?: string
  /** Author lines as MinerU extracted them, one string per line. */
  authors: string[]
  year: number | null
  status: PaperStatus
  /** Absent before the first step reports anything. */
  progress?: PaperProgress
  /** Reader-facing reason for `failed`; never contains a credential. */
  error?: string
  /** Projects this paper is filed under; empty means "no project". */
  projectIds: string[]
  /** Epoch ms. */
  addedAt: number
  /** Units the last translation pass left failed, for the row's "N 段未译". */
  failedUnits?: number
  /** Units still pending, for the same line. */
  pendingUnits?: number
}

/**
 * A name as MinerU left it, with the affiliation and footnote marks taken out.
 *
 * Authors arrive from the PDF's own layout, so every name may carry what the
 * page used to point at a footnote: `Yunliang Qi<sup>a,1</sup>`, `Jane Doe*`,
 * `李 明†`. A name is a person, not markup: the reading page, the library row,
 * the picker and the bibliography all print it, and none of them has anywhere
 * to put a superscript. The marks are dropped here, once, so every surface
 * agrees — and so a citation exported to Word or LaTeX never carries an HTML
 * tag into a `.docx` or a `.tex`.
 *
 * `∗` is the asterisk U+2217 some PDFs print instead of `*`; `†`, `‡`, `§`,
 * `¶` and `#` are the other marks a footnote line uses. Digits are only taken
 * where they are glued to a name or trail the whole line: `Zhen Yang2` and
 * `…, Zhen Yang` + `2` are the two shapes MinerU produces, and a year or a
 * title never reaches this function.
 *
 * Idempotent: cleaning a cleaned name changes nothing, so a row written before
 * this function existed can be cleaned on every read without a migration.
 */
export function cleanAuthorName(raw: string): string {
  let text = typeof raw === 'string' ? raw : ''
  if (!text) return ''
  // The superscript/subscript element and its content: `a,1`, `b,1`, `∗`. What
  // the mark said is an affiliation number, which the library never shows.
  text = text.replace(/<\s*(sup|sub)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ')
  // Any other tag: `<i>`, `<strong>`, a stray closing tag. Nothing inside one is
  // ever a name.
  text = text.replace(/<\/?[a-z][^>]*>/gi, '')
  text = text.replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/gi, (entity) => {
    const name = entity.slice(1, -1).toLowerCase()
    if (name === 'amp') return '&'
    if (name === 'lt') return '<'
    if (name === 'gt') return '>'
    if (name === 'nbsp') return ' '
    return name === 'apos' ? "'" : '"'
  })
  // The footnote marks themselves, wherever they sit: a name never contains one.
  text = text.replace(/[*\u2020\u2021\u00a7\u00b6\u2217\u204e#]/g, '')
  // `Zhen Yang2`: an affiliation number glued to the name it belongs to.
  text = text.replace(/([\p{L}])\d+(?=[\s,;·、]|$)/gu, '$1')
  // `Qia,1` / `Qi a, 1`: the letter-number pair a superscript left behind, glued
  // to a lower-case letter (so a name that ends in `Li` or `Yang` is not a
  // marker) or standing as its own short word.
  text = text.replace(/(?:^|[\s,;·、])(?:[a-z]{1,2}\s*,\s*\d+(?:\s*,\s*\d+)*)\s*$/i, '')
  // A trailing count or superscript digit the line carried on its own.
  text = text.replace(/[\s,;·、]*[\d\u00b9\u00b2\u00b3\u2070-\u2079]+\s*$/, '')
  // A `<sup>` that sat before a comma leaves the space it was written with:
  // `Qi ,` is the same name as `Qi,`, and the row must not print the gap.
  text = text.replace(/\s+([,;·、])/g, '$1')
  text = text.replace(/([,;·、])(?:\s*[,;·、])+/g, '$1')
  // Punctuation and space at either end, a cut-off trailing `…` included: a name
  // begins and ends with a letter. MinerU truncates the last author in its own
  // line, and `Zhen Y…` is not a name.
  text = text
    .replace(/^[\s,;·、…]+/, '')
    .replace(/[\s,;·、…]+$/, '')
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * One author line's names, cleaned. A line may hold several names separated by
 * commas — MinerU writes a whole author row as one string — so the cleaning is
 * per line and the separators are left where they are; `byline` and the
 * reference parser read the result the same way they read the raw lines.
 */
export function cleanAuthorLines(lines: readonly string[] | undefined): string[] {
  if (!Array.isArray(lines)) return []
  return lines.map(cleanAuthorName).filter((line) => line.length > 0)
}

/**
 * Where a block sits in the reading order. MinerU's own page geometry is not
 * kept: the page has no pages, so its order is the array's order.
 */
export interface PaperBlockBase {
  /** Stable across re-parses of the same paper: block index + source hash. */
  id: string
  /** 0-based index in `PaperDoc.blocks`, which is also the page's order. */
  order: number
  /** Which text the block came from: `en` for all but a translated block. */
  lang?: 'zh' | 'en'
}

/** A section title. `label` is the number/case marker, kept outside the text. */
export interface PaperHeadingBlock extends PaperBlockBase {
  kind: 'heading'
  /** 1 is a top-level section (I.), 2 a subsection (A.). */
  level: 1 | 2
  /** `I.`, `A.`, `1)` — mixed into the text for the reader, kept apart here. */
  label: string
  /** `introduction` as MinerU extracted it (the number is not part of it). */
  source: string
  /**
   * `true` for the heading of the reference list: rendered as 参考文献 and
   * never translated.
   */
  references?: boolean
}

/** A paragraph of running text. */
export interface PaperParagraphBlock extends PaperBlockBase {
  kind: 'paragraph'
  source: string
  /** Section path at this point, for the aside's breadcrumb. */
  sectionPath: string[]
  /** Set when MinerU put the text right after a figure, as its labels. */
  figureLabels?: PaperFigureLabel[]
}

/**
 * Text MinerU cut out of a figure: a legend row, an axis label. It is not a
 * paragraph and is not translated; it is drawn under the figure, at the
 * horizontal position it had on the page (`x` is a percentage of figure width).
 */
export interface PaperFigureLabel {
  text: string
  /** 0–100, from the label's centre in the figure box. */
  x: number
}

/** A display formula, LaTeX without the surrounding dollars. */
export interface PaperFormulaBlock extends PaperBlockBase {
  kind: 'formula'
  latex: string
  /** `(3)` without the parentheses; empty when the formula is not numbered. */
  number: string
  /** The block as MinerU gave it, `$$…$$` included. */
  source: string
}

/** One panel of a figure; a single-panel figure has one. */
export interface PaperFigurePanel {
  /** Path relative to the paper's folder, e.g. `mineru/images/abc.jpg`. */
  src: string
  /** `(a) input` for a subfigure; empty when the panels are not labelled. */
  label: string
}

export interface PaperFigureBlock extends PaperBlockBase {
  kind: 'figure'
  panels: PaperFigurePanel[]
  /** English caption, `Fig. 3.` label included. */
  caption: string
  /** Number taken from the caption. */
  number: number
  /** Wider than one column on the original page; drawn wider here too. */
  wide: boolean
  /** Figure-internal labels MinerU emitted as text (see `PaperFigureLabel`). */
  labels?: PaperFigureLabel[]
  /** Row height for `labels`, as a percentage of the figure's width. */
  labelSize?: number
}

/** A table, as MinerU's HTML: keeping it lets the reader get the layout back. */
export interface PaperTableBlock extends PaperBlockBase {
  kind: 'table'
  html: string
  caption: string
  number: number
  wide: boolean
  /** The English captions as MinerU emitted them, before one was picked. */
  captions: string[]
}

export interface PaperCodeBlock extends PaperBlockBase {
  kind: 'code'
  source: string
  caption: string
}

/** The reference list: one entry per line, never translated. */
export interface PaperReferencesBlock extends PaperBlockBase {
  kind: 'references'
  entries: string[]
}

/** A footnote MinerU cut out of the page. */
export interface PaperFootnoteBlock extends PaperBlockBase {
  kind: 'footnote'
  source: string
}

export type PaperBlock =
  | PaperHeadingBlock
  | PaperParagraphBlock
  | PaperFormulaBlock
  | PaperFigureBlock
  | PaperTableBlock
  | PaperCodeBlock
  | PaperReferencesBlock
  | PaperFootnoteBlock

/** The front matter: everything above the first section. */
export interface PaperFront {
  title: string
  authors: string[]
  abstract: string
  /** `Abstract` as the paper spells it; empty when there is no abstract. */
  abstractLabel: string
  indexTerms: string
  /** Lines MinerU marked as metadata (code/data availability). */
  meta: string[]
}

/**
 * The structured text. `units` is the set of things the translator sees, in
 * reading order; `blocks` is what the reader sees. They differ by design: a
 * caption's label stays out of the unit and a formula is never translated.
 */
export interface PaperDoc {
  paperId: PaperId
  front: PaperFront
  blocks: PaperBlock[]
  /**
   * The original page size in points, for preserving figure aspect and for a
   * reader that wants proportions. No page geometry beyond this.
   */
  pageSize: [number, number]
  /** The original page had two columns; a hint for figure width. */
  columns: 1 | 2
}

/**
 * One thing the translator translates. Built from the doc, in the doc's order;
 * `blockId` is what its translation is filed under.
 *
 * A unit's id is stable for the same source: it is derived from the block it
 * belongs to, so a re-parse of the same paper produces the same ids for
 * unchanged text.
 */
export type PaperUnitKind =
  | 'title'
  | 'abstract'
  | 'index terms'
  | 'heading'
  | 'paragraph'
  | 'figure caption'
  | 'table caption'
  | 'table header'
  | 'code caption'

export interface PaperUnit {
  id: string
  /** The block this unit's translation is shown in; absent for front matter. */
  blockId?: string
  kind: PaperUnitKind
  /** English, without the caption/heading label. */
  source: string
  /** `Fig. 3.` / `I.` — kept out of the model's input and out of the cache key. */
  label: string
  /** Where the unit sits, for the prompt and for `retryBlock`. */
  sectionPath: string[]
  /** The paragraph before it, for the prompt. */
  context: string
  /** For `table header`: the exact header text inside the table's HTML. */
  tableHeader?: string
}

/** One block's translation. `text` is empty while `pending`. */
export interface PaperTranslationEntry {
  text: string
  status: 'done' | 'pending' | 'failed'
  /** Set for `failed`: the reader-facing reason. */
  error?: string
  /** The unit this entry belongs to, so a retry can find its source. */
  unitId: string
  /** Epoch ms of the last write; absent for a unit never attempted. */
  at?: number
}

/**
 * Block id → translation, plus the table headers (which have no block of their
 * own: their text lives inside the table's HTML).
 */
export interface PaperTranslation {
  paperId: PaperId
  /** Block id → its translation. A block with no entry is untranslated. */
  blocks: Record<string, PaperTranslationEntry>
  /** Exact English header text → Chinese, applied to the table's first row. */
  tableHeaders: Record<string, string>
  /** The model id the entries were made with, for the record. */
  model: string
}

/** Everything the reading page needs for one paper. */
export interface PaperRecord {
  meta: PaperMeta
  /** Null while `status` is `parsing`: there is no text yet. */
  doc: PaperDoc | null
  translation: PaperTranslation
}

/** What one page of MinerU reported, folded into a stage count. */
export interface PaperParseProgress {
  done: number
  total: number
}

/**
 * One event from the pipeline. `meta` for a row that changed (status, progress,
 * title); `translation` for a batch of finished units. A unit event carries
 * only the entries that changed, never the whole file.
 */
export type PaperEvent =
  | { type: 'meta'; paperId: PaperId; meta: PaperMeta }
  | {
      type: 'translation'
      paperId: PaperId
      entries: Record<string, PaperTranslationEntry>
      tableHeaders?: Record<string, string>
    }
  | { type: 'removed'; paperId: PaperId }

/** How an import ended: the new paper, or one that was already there. */
export interface PaperImportResult {
  paperId: PaperId
  /** False when the same PDF was already in the library. */
  created: boolean
}

/**
 * What `import` rejects before anything is written. The reasons are
 * reader-facing; the main process never puts a path or a byte count in them.
 */
export type PaperRejectReason =
  | 'not-pdf'
  | 'too-large'
  | 'too-many-pages'
  | 'encrypted'
  | 'unreadable'

/** A model chosen for translation; `null` in settings means "the main preset". */
export interface PaperTranslateModel {
  providerId: string
  model: string
}

/** The paper half of `window.api`. */
export interface PaperApi {
  /**
   * Saved/usable for the MinerU key — never the key itself. Same shape as a
   * provider's `keyStatus`, because the store treats the two the same way.
   */
  mineruKeyStatus(): Promise<KeyStatus>
  /** Saves the MinerU key encrypted, or forgets it when `key` is empty. */
  setMineruKey(key: string): Promise<void>
  /** Every paper in the library, newest import first. */
  list(): Promise<PaperMeta[]>
  /** One paper with its doc and translation; null when it is gone. */
  get(id: PaperId): Promise<PaperRecord | null>
  /**
   * Imports the chosen PDFs. Resolves with one result per path that was
   * accepted; a PDF the library refuses (not a PDF, too large, too many pages,
   * encrypted) rejects with the reason, so the caller has one error to show.
   */
  import(paths: string[]): Promise<PaperImportResult[]>
  /** Opens the native picker and imports what it returns. */
  pickAndImport(): Promise<PaperImportResult[]>
  /** Resumes a failed paper from the step that failed. */
  retry(id: PaperId): Promise<void>
  /** Re-runs one failed unit; no-op for a unit that is not failed. */
  retryBlock(id: PaperId, blockId: string): Promise<void>
  /** Deletes the folder; conversations and branches about it are kept. */
  delete(id: PaperId): Promise<void>
  /** Replaces the paper's project list. */
  setProjects(id: PaperId, projectIds: string[]): Promise<void>
  /**
   * A read of the paper's own `source.pdf`, for the existing PDF view. The
   * bytes travel over `aside://paper/<id>/source.pdf`, not IPC, exactly as a
   * project file's do; a paper whose PDF is gone rejects with a reason.
   */
  source(id: PaperId): Promise<DocBinaryFile>
  /** `aside://paper/<paperId>/<relative path>` for a figure. */
  assetUrl(id: PaperId, src: string): string
  /** One subscriber, ever: a re-created store must not apply events twice. */
  onChanged(listener: (event: PaperEvent) => void): () => void
}

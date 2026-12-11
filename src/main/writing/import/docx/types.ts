import type { Manuscript } from '../../../../shared/writing/schema/json.ts'

/** One picture recovered from the .docx, ready to be written into `assets/`. */
export interface ImportedAsset {
  /** Manuscript-relative path, `assets/<sha256 first 16 hex>.<ext>`. */
  src: string
  data: Uint8Array
}

/** How Word's tracked changes are read. */
export interface DocxImportOptions {
  /**
   * `suggest` (default) keeps insertions and deletions as suggestion marks;
   * `accept` bakes them in and drops deletions, the behaviour before revisions
   * were supported.
   */
  revisions?: 'suggest' | 'accept'
}

/** What `importDocx` answers: a manuscript plus the files it needs beside it. */
export interface DocxImport {
  manuscript: Manuscript
  assets: ImportedAsset[]
  /** Chinese, already fit for the UI: "3 条修订已按接受处理". */
  warnings: string[]
}

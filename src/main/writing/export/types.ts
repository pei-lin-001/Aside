/**
 * The exporter contract (frozen; changes need the lead's approval).
 *
 * Every format is one `Exporter`. The app's export command picks one by
 * format, hands it the manuscript and writes the returned files next to each
 * other in the folder the user chose. The first file is the main one (the
 * .docx, the .pdf, the .tex, the .md); the rest are companions (.bib, images).
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { Reference } from '../../../shared/writing/schema/json.ts'

export type ExportFormat = 'docx' | 'pdf' | 'tex' | 'md'

export interface ExportInput {
  doc: PMNode
  references: Reference[]
  /** Absolute path of the draft's `assets/` folder; image `src` is relative to the draft folder. */
  assetsDir: string
  /** Base file name without extension, e.g. the draft's title. */
  baseName: string
}

export interface ExportFile {
  /** Relative path inside the output folder, e.g. "开题报告.docx" or "figures/a.png". */
  path: string
  data: Uint8Array
}

export interface ExportOutput {
  files: ExportFile[]
  /** Human-readable, already in Chinese: e.g. "2 条公式未能转换". */
  warnings: string[]
}

export type Exporter = (input: ExportInput) => Promise<ExportOutput>

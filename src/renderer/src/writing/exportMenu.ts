/** The four formats 导出 offers. Same list as the main process's `ExportFormat`. */
export type ExportFormat = 'docx' | 'pdf' | 'tex' | 'md'

/**
 * The 导出 menu's rows: one per format, in the order a proposal is usually
 * needed. Kept apart from the view so the labels, the extensions and the order
 * are one list a test can read.
 */
export const EXPORT_FORMATS: Array<{
  format: ExportFormat
  label: string
  /** What the reader gets, shown quietly at the row's end. */
  extension: string
}> = [
  { format: 'docx', label: 'Word', extension: '.docx' },
  { format: 'pdf', label: 'PDF', extension: '.pdf' },
  { format: 'tex', label: 'LaTeX', extension: '.tex' },
  { format: 'md', label: 'Markdown', extension: '.md' }
]

export function exportMenuItems() {
  return EXPORT_FORMATS
}

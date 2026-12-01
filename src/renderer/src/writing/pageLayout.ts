/**
 * The page the editor draws, in the same numbers the exporters print.
 *
 * The renderer must not import a main-process module, so this is a mirror of
 * `src/main/writing/export/layout.ts`; `tests/writingPageLayout.test.mjs` reads
 * both and fails if a number drifts. The values are handed to CSS as custom
 * properties, so the paper, its margin and the manuscript head share one
 * geometry instead of each spelling 21cm / 2.5cm of its own.
 */

export const SHEET = {
  /** A4, as ISO 216 defines it. */
  widthMm: 210,
  heightMm: 297,
  /** 2.5 cm on every side, the exported page's margin. */
  marginCm: 2.5,
  /** Body text and line spacing, so the screen's measure matches the paper's. */
  bodySizePt: 12,
  lineSpacing: 1.5
} as const

/** The custom properties both the editor root and the manuscript head set. */
export function sheetStyle(): Record<string, string> {
  return {
    '--sheet-w': `${SHEET.widthMm}mm`,
    '--sheet-margin': `${SHEET.marginCm}cm`,
    '--sheet-ratio': String(SHEET.heightMm / SHEET.widthMm),
    '--sheet-body': `${SHEET.bodySizePt}pt`,
    '--sheet-leading': String(SHEET.lineSpacing)
  }
}

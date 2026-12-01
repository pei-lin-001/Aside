/**
 * The standard A4 layout both exporters share, written once and in
 * format-neutral units.
 *
 * The numbers come from the Word export (`export/word/styles.ts`, which is the
 * reference implementation of docs/plan/writing.md's default page). They live
 * here in points and centimetres rather than twips so that Typst, LaTeX and
 * Word all read the same values without unit conversions scattered through the
 * writers: 2.5 cm is 2.5 cm, and 1.5 line spacing is a multiplier.
 *
 * Fonts are stored as *roles* (serif / sans), not names. Word needs "SimSun"
 * and "SimHei"; the PDF must not use system fonts at all and maps the same
 * roles to the bundled Noto faces; LaTeX asks for the Chinese font by role
 * through ctex. Mapping role → name belongs to each writer, because it is the
 * one thing they genuinely cannot share: a name that is correct in a .docx is
 * a font that may not exist on the machine compiling a PDF.
 */
import type { Lang } from '../../../shared/writing/schema/numbering.ts'

/** A4 in millimetres, as ISO 216 defines it and as `paper: "a4"` means. */
export const PAGE = { widthMm: 210, heightMm: 297 } as const

/** 2.5 cm on every side: the default in docs/plan/writing.md. */
export const MARGIN_CM = 2.5

/** The text column, in centimetres: 21 − 5 = 16 cm wide. */
export const TEXT_WIDTH_CM = PAGE.widthMm / 10 - MARGIN_CM * 2

/** Body text size; headings are 16 / 14 / 12 pt and the document title 18 pt. */
export const BODY_SIZE_PT = 12
export const HEADING_SIZES_PT = [16, 14, 12] as const
export const TITLE_SIZE_PT = 18

/** Figures, tables and body text agree on the spacing multiplier. */
export const LINE_SPACING = 1.5

export type FontRole = 'serif' | 'sans'

export interface LayoutFonts {
  /** Body text: 宋体 in the Chinese default, Times in the English one. */
  body: FontRole
  /** Headings: 黑体 in the Chinese default; the English default keeps Times. */
  heading: FontRole
}

export interface Layout {
  lang: Lang
  fonts: LayoutFonts
  /** 黑体 is already heavy, so the Chinese headings are not bolded again. */
  headingBold: boolean
  /** First-line indent in *characters of body text*; 0 for English. */
  firstLineIndentChars: number
  bodySizePt: number
  headingSizesPt: readonly [number, number, number]
  titleSizePt: number
  lineSpacing: number
  marginCm: number
  /** Page numbers: centred at the bottom of every page. */
  pageNumber: 'center'
}

/**
 * The two presets are exactly Word's (`STYLE_PRESETS`): moving a number here
 * changes the PDF and the LaTeX PDF instead of only the .docx.
 */
export const LAYOUTS: Record<Lang, Layout> = {
  zh: {
    lang: 'zh',
    fonts: { body: 'serif', heading: 'sans' },
    headingBold: false,
    firstLineIndentChars: 2,
    bodySizePt: BODY_SIZE_PT,
    headingSizesPt: HEADING_SIZES_PT,
    titleSizePt: TITLE_SIZE_PT,
    lineSpacing: LINE_SPACING,
    marginCm: MARGIN_CM,
    pageNumber: 'center'
  },
  en: {
    lang: 'en',
    fonts: { body: 'serif', heading: 'serif' },
    headingBold: true,
    firstLineIndentChars: 0,
    bodySizePt: BODY_SIZE_PT,
    headingSizesPt: HEADING_SIZES_PT,
    titleSizePt: TITLE_SIZE_PT,
    lineSpacing: LINE_SPACING,
    marginCm: MARGIN_CM,
    pageNumber: 'center'
  }
}

export function resolveLayout(lang: Lang, overrides: Partial<Layout> = {}): Layout {
  // `lang` follows the document for the same reason Word's styles do: the
  // caption labels ("图" / "Figure") and the fonts have to agree.
  return { ...LAYOUTS[lang], ...overrides, lang }
}

// ---------------------------------------------------------------------------
// Font names per format
// ---------------------------------------------------------------------------

/**
 * The names Typst resolves against the fonts bundled in `resources/fonts/`.
 *
 * The Latin face is first so it wins for Latin letters, digits and punctuation
 * — Typst falls through per glyph, which is what makes mixed Chinese/English
 * text look right with one `#set text`. Mono is for `code` runs and blocks:
 * DejaVu Sans Mono ships inside the compiler, so it needs no file of ours.
 */
export const TYPST_FONTS: Record<FontRole, string[]> = {
  serif: ['Libertinus Serif', 'Noto Serif SC'],
  sans: ['Libertinus Serif', 'Noto Sans SC']
}

export const TYPST_MONO = ['DejaVu Sans Mono', 'Noto Serif SC']

/**
 * The same stack for LaTeX, as `fontspec` family names. `ctexart` already
 * picks system Chinese fonts when compiling with xelatex; naming them here is
 * what makes the exported .tex reproduce *this* layout on the author's machine
 * instead of whatever the TeX default is.
 */
export const LATEX_FONTS: Record<FontRole, { latin: string; cjk: string }> = {
  serif: { latin: 'Libertinus Serif', cjk: 'Noto Serif SC' },
  sans: { latin: 'Libertinus Serif', cjk: 'Noto Sans SC' }
}

/** LaTeX's `\setstretch{…}` wants the multiplier; Word's twips are 240 × it. */
export function lineSpacingTwips(spacing: number): number {
  return Math.round(240 * spacing)
}

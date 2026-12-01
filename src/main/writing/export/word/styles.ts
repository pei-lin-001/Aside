/**
 * The Word style sheet: one preset per language, expressed only through named
 * paragraph styles.
 *
 * Everything goes through style ids Word already knows (Normal, Heading 1–3,
 * Caption, List Paragraph, Quote, Footnote Text…), so the navigation pane, the
 * TOC field and "change the style, the whole document follows" keep working.
 * The two presets are the standard A4 defaults from docs/plan/writing.md;
 * a user-facing settings page will later edit these numbers, which is why they
 * are one plain object rather than baked into the writer.
 */
import { AlignmentType, LineRuleType, type IParagraphStyleOptions } from 'docx'
import type { Lang } from '../../../../shared/writing/schema/numbering.ts'

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

/** A4 in twips: 210 × 297 mm. */
export const A4 = { width: 11906, height: 16838 }
/** 2.5 cm in twips. */
export const MARGIN = 1417
/** Twips per centimetre. */
export const TWIP_PER_CM = 567
/** The text column: page width minus both margins, in twips. */
export const TEXT_WIDTH = A4.width - 2 * MARGIN
/** The text block's height, in twips. */
export const TEXT_HEIGHT = A4.height - 2 * MARGIN
/**
 * `docx` sizes drawings in CSS pixels (96 per inch) and the page in twips
 * (1440 per inch), so image sizes cross the two units here, once.
 */
export const PX_PER_TWIP = 96 / 1440

export function textWidthPx(): number {
  return Math.floor(TEXT_WIDTH * PX_PER_TWIP)
}

export function textHeightPx(): number {
  return Math.floor(TEXT_HEIGHT * PX_PER_TWIP)
}

// ---------------------------------------------------------------------------
// Style options
// ---------------------------------------------------------------------------

export interface WordStyleOptions {
  lang: Lang
  /** Latin font of body text. */
  bodyFontLatin: string
  /** Chinese font of body text, written as `w:eastAsia`. */
  bodyFontEastAsia: string
  headingFontLatin: string
  headingFontEastAsia: string
  bodySizePt: number
  headingSizesPt: readonly [number, number, number]
  titleSizePt: number
  /** 黑体 is already heavy; the English default needs bold for hierarchy. */
  headingBold: boolean
  /** Line spacing as a multiple of single spacing (1.5 = Word's "1.5 倍"). */
  lineSpacing: number
  /** First-line indent of body paragraphs, in characters; 0 for English. */
  firstLineIndentChars: number
}

/**
 * The standard A4 presets. Chinese: 宋体 12pt body, 黑体 headings, 2-character
 * first-line indent. English: Times New Roman 12pt throughout, bold headings,
 * no indent.
 */
export const STYLE_PRESETS: Record<Lang, WordStyleOptions> = {
  zh: {
    lang: 'zh',
    bodyFontLatin: 'Times New Roman',
    bodyFontEastAsia: 'SimSun',
    headingFontLatin: 'SimHei',
    headingFontEastAsia: 'SimHei',
    bodySizePt: 12,
    headingSizesPt: [16, 14, 12],
    titleSizePt: 18,
    headingBold: false,
    lineSpacing: 1.5,
    firstLineIndentChars: 2
  },
  en: {
    lang: 'en',
    bodyFontLatin: 'Times New Roman',
    bodyFontEastAsia: 'Times New Roman',
    headingFontLatin: 'Times New Roman',
    headingFontEastAsia: 'Times New Roman',
    bodySizePt: 12,
    headingSizesPt: [16, 14, 12],
    titleSizePt: 18,
    headingBold: true,
    lineSpacing: 1.5,
    firstLineIndentChars: 0
  }
}

export function resolveStyles(lang: Lang, overrides: Partial<WordStyleOptions> = {}): WordStyleOptions {
  // `lang` follows the document, never the override: font presets and caption
  // labels have to agree about which language the manuscript is in.
  return { ...STYLE_PRESETS[lang], ...overrides, lang }
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

/** Word's "N lines" spacing unit is 240 × N. */
function lineRule(spacing: number): { line: number; lineRule: (typeof LineRuleType)[keyof typeof LineRuleType] } {
  return { line: Math.round(240 * spacing), lineRule: LineRuleType.AUTO }
}

function font(opt: WordStyleOptions, kind: 'body' | 'heading'): { eastAsia: string; ascii: string; hAnsi: string; hint: string } {
  // `eastAsia` is the one that matters for Chinese: without it Word falls back
  // to the reader's default CJK font, which is the usual reason an exported
  // Chinese document "looks wrong" on someone else's machine.
  return kind === 'body'
    ? { eastAsia: opt.bodyFontEastAsia, ascii: opt.bodyFontLatin, hAnsi: opt.bodyFontLatin, hint: 'eastAsia' }
    : { eastAsia: opt.headingFontEastAsia, ascii: opt.headingFontLatin, hAnsi: opt.headingFontLatin, hint: 'eastAsia' }
}

function language(opt: WordStyleOptions): { value: string; eastAsia: string } {
  const tag = opt.lang === 'en' ? 'en-US' : 'zh-CN'
  return { value: tag, eastAsia: tag }
}

/**
 * Two characters of first-line indent, written the two ways Word reads it:
 * `firstLineChars` is what the paragraph dialog shows ("2 字符"), and
 * `firstLine` in twips is what consumers that ignore the char-based value
 * (LibreOffice among them) fall back to.
 */
function firstLineIndent(opt: WordStyleOptions): { firstLine: number; firstLineChars: number } | undefined {
  if (opt.firstLineIndentChars <= 0) return undefined
  return {
    firstLine: Math.round(opt.firstLineIndentChars * opt.bodySizePt * 20),
    firstLineChars: Math.round(opt.firstLineIndentChars * 100)
  }
}

const NO_INDENT = { firstLine: 0, firstLineChars: 0 }

export function paragraphStyles(opt: WordStyleOptions): IParagraphStyleOptions[] {
  const body = font(opt, 'body')
  const heading = font(opt, 'heading')
  const lang = language(opt)
  const bodySize = opt.bodySizePt * 2
  return [
    {
      id: 'Normal',
      name: 'Normal',
      quickFormat: true,
      run: { font: body, size: bodySize, language: lang },
      paragraph: {
        spacing: { ...lineRule(opt.lineSpacing), before: 0, after: 0 },
        indent: firstLineIndent(opt),
        alignment: AlignmentType.JUSTIFIED
      }
    },
    {
      id: 'Title',
      name: 'Title',
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { font: heading, size: opt.titleSizePt * 2, bold: true, color: '000000' },
      paragraph: {
        alignment: AlignmentType.CENTER,
        indent: NO_INDENT,
        spacing: { before: 0, after: 360, ...lineRule(opt.lineSpacing) }
      }
    },
    ...[1, 2, 3].map(
      (level): IParagraphStyleOptions => ({
        id: `Heading${level}`,
        name: `Heading ${level}`,
        basedOn: 'Normal',
        next: 'Normal',
        quickFormat: true,
        run: { font: heading, size: opt.headingSizesPt[level - 1] * 2, bold: opt.headingBold, color: '000000' },
        paragraph: {
          keepNext: true,
          // Word's `w:outlineLvl` counts from 0, one below the heading number.
          outlineLevel: level - 1,
          indent: NO_INDENT,
          spacing: { before: level === 1 ? 360 : 240, after: 120, ...lineRule(opt.lineSpacing) }
        }
      })
    ),
    {
      id: 'Caption',
      name: 'Caption',
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { font: body, size: 21, bold: false, italics: false, color: '000000' },
      paragraph: { alignment: AlignmentType.CENTER, indent: NO_INDENT, spacing: { before: 60, after: 180, line: 240 } }
    },
    {
      id: 'TableCaption',
      name: 'Table Caption',
      basedOn: 'Caption',
      next: 'Normal',
      paragraph: { alignment: AlignmentType.CENTER, keepNext: true, indent: NO_INDENT, spacing: { before: 180, after: 60, line: 240 } }
    },
    {
      id: 'Quote',
      name: 'Quote',
      basedOn: 'Normal',
      next: 'Normal',
      run: { font: body, size: bodySize },
      paragraph: {
        indent: { left: 2 * TWIP_PER_CM, right: 2 * TWIP_PER_CM, ...NO_INDENT },
        spacing: { before: 120, after: 120, ...lineRule(opt.lineSpacing) },
        alignment: AlignmentType.LEFT
      }
    },
    {
      id: 'ListParagraph',
      name: 'List Paragraph',
      basedOn: 'Normal',
      quickFormat: true,
      paragraph: { indent: { left: 0.74 * TWIP_PER_CM, hanging: 0.37 * TWIP_PER_CM, ...NO_INDENT } }
    },
    {
      id: 'CodeBlock',
      name: 'Code Block',
      basedOn: 'Normal',
      run: {
        font: { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: opt.bodyFontEastAsia, hint: 'eastAsia' },
        size: Math.round(bodySize * 0.85)
      },
      paragraph: {
        spacing: { before: 120, after: 120, line: 240 },
        indent: { left: 0.5 * TWIP_PER_CM, ...NO_INDENT },
        alignment: AlignmentType.LEFT
      }
    },
    {
      id: 'Bibliography',
      name: 'Bibliography',
      basedOn: 'Normal',
      next: 'Bibliography',
      quickFormat: true,
      run: { font: body, size: 21 },
      // GB/T 7714 hangs "[1]" into the margin; the writer adds the matching
      // left tab stop so the entry text starts on the hanging line.
      paragraph: {
        indent: { left: 0.74 * TWIP_PER_CM, hanging: 0.74 * TWIP_PER_CM, ...NO_INDENT },
        spacing: { after: 60, line: 240 }
      }
    },
    {
      id: 'EquationBlock',
      name: 'Equation Block',
      basedOn: 'Normal',
      run: { font: body, size: bodySize },
      paragraph: { indent: NO_INDENT, spacing: { before: 120, after: 120, line: 240 }, alignment: AlignmentType.LEFT }
    },
    {
      id: 'FootnoteText',
      name: 'footnote text',
      basedOn: 'Normal',
      next: 'FootnoteText',
      link: 'FootnoteTextChar',
      uiPriority: 99,
      semiHidden: true,
      unhideWhenUsed: true,
      run: { font: body, size: 18, language: lang },
      paragraph: { indent: NO_INDENT, spacing: { before: 0, after: 0, line: 240 } }
    },
    {
      id: 'TableText',
      name: 'Table Text',
      basedOn: 'Normal',
      next: 'TableText',
      run: { font: body, size: bodySize },
      // Cell text carries neither the body's first-line indent nor its 1.5
      // spacing; both would push short cells out of alignment.
      paragraph: { indent: NO_INDENT, spacing: { before: 40, after: 40, line: 240 } }
    },
    {
      id: 'TOCHeading',
      name: 'TOC Heading',
      basedOn: 'Normal',
      next: 'Normal',
      run: { font: heading, size: opt.headingSizesPt[0] * 2, bold: true, color: '000000' },
      // Not a Heading style on purpose: the TOC must not list its own title.
      paragraph: {
        alignment: AlignmentType.CENTER,
        indent: NO_INDENT,
        spacing: { before: 240, after: 240, line: 240 }
      }
    }
  ]
}

/**
 * styles.xml, reduced to what a structural import needs: is this paragraph a
 * title, a heading of which level, a caption, a quote, code — and does its
 * style carry a list?
 *
 * Word's built-in styles are recognised by id *and* by name: a document
 * written by another tool may use `Heading1` with the name "heading 1", a
 * localized Word may write "标题 1", and a template may base a custom style on
 * one of them. The outline level is inherited through `basedOn`, which is how
 * a custom "节标题" style still reads as a heading.
 */
import { NS, attr, kid, kids, parseXml, wVal, type El } from './dom.ts'
import type { Package } from './package.ts'
import { partText } from './package.ts'

export interface StyleInfo {
  id: string
  name: string
  /** `w:outlineLvl` inherited from `basedOn`, 0-based; null when the style has none. */
  outlineLevel: number | null
  /** List inherited from a style, for paragraphs that carry no `w:numPr`. */
  numId: string | null
  basedOn: string | null
}

export type ParagraphKind = 'title' | 'heading' | 'body' | 'caption' | 'quote' | 'code' | 'equation' | 'bibliography'

/**
 * `styles.xml` split by `w:type`: the table `w:pStyle` is looked up in, and the
 * one `w:rStyle` is looked up in. Word keeps them apart, and a document may use
 * the same id in both.
 */
export interface StyleTables {
  paragraph: Map<string, StyleInfo>
  character: Map<string, StyleInfo>
}

export interface ParagraphStyle {
  id: string
  name: string
  kind: ParagraphKind
  /** 1–9 for headings, 0 otherwise. */
  level: number
}

const TITLE_NAME = /^title$/i
const TITLE_NAME_ZH = /^标题$/
const HEADING_NAME = /^(?:heading|标题)\s*([1-9])$/i
const CAPTION_NAME = /^(?:caption|table caption|题注|表题)$/i
const QUOTE_NAME = /^(?:quote|intense quote|引用|引文|块引用)$/i
const CODE_NAME = /^(?:code block|code|代码块|代码)$/i
const EQUATION_NAME = /^(?:equation block|equation|公式)$/i

function styleIdOf(style: El): string | null {
  return attr(style, NS.w, 'styleId') ?? attr(style, NS.w, 'styleId', '')
}

export function readStyles(pkg: Package): StyleTables {
  const tables: StyleTables = { paragraph: new Map(), character: new Map() }
  const xml = partText(pkg, 'word/styles.xml')
  if (!xml) return tables
  const document = parseXml(xml, 'word/styles.xml')
  for (const style of kids(document.documentElement, NS.w, 'style')) {
    const id = styleIdOf(style)
    if (!id) continue
    // Paragraph and character styles are two namespaces: Word lets
    // `Heading1` and `Heading1Char` coexist, and a `w:rStyle` must never be
    // read as a paragraph style or the other way round. Table and numbering
    // styles describe neither a paragraph nor a run, so neither table holds
    // them. A style without `w:type` is a paragraph style, as in Word.
    const type = attr(style, NS.w, 'type')
    const table = type === 'character' ? tables.character : type && type !== 'paragraph' ? null : tables.paragraph
    if (!table) continue
    // Word keeps the first definition when a document repeats a style id; a
    // later duplicate is what a repair pass left behind, not a redefinition.
    if (table.has(id)) continue
    const pPr = kid(style, NS.w, 'pPr')
    const outline = pPr ? wVal(kid(pPr, NS.w, 'outlineLvl')) : null
    const numId = pPr ? wVal(kid(kid(pPr, NS.w, 'numPr'), NS.w, 'numId')) : null
    table.set(id, {
      id,
      name: wVal(kid(style, NS.w, 'name')) ?? '',
      outlineLevel: outline === null || outline === '' ? null : Number(outline),
      numId: numId || null,
      basedOn: wVal(kid(style, NS.w, 'basedOn'))
    })
  }
  return tables
}

function styleChain(styles: Map<string, StyleInfo>, id: string | null): StyleInfo[] {
  const chain: StyleInfo[] = []
  let current = id
  // A basedOn loop would otherwise hang the import on a malformed file.
  for (let depth = 0; current && depth < 20; depth += 1) {
    const style = styles.get(current)
    if (!style) break
    chain.push(style)
    current = style.basedOn
  }
  return chain
}

/** The style's own id/name, plus the outline level and list inherited from `basedOn`. */
export function resolveStyle(
  styles: Map<string, StyleInfo>,
  id: string | null
): { name: string; outlineLevel: number | null; numId: string | null; id: string } {
  if (!id) return { id: '', name: '', outlineLevel: null, numId: null }
  const chain = styleChain(styles, id)
  const own = chain[0]
  const inherited = chain.slice(1)
  return {
    id,
    name: own?.name ?? '',
    outlineLevel: own?.outlineLevel ?? inherited.find((style) => style.outlineLevel !== null)?.outlineLevel ?? null,
    numId: own?.numId ?? inherited.find((style) => style.numId !== null)?.numId ?? null
  }
}

/**
 * Classify a paragraph from its style and its own `w:outlineLvl` (direct
 * formatting wins over the style, as in Word).
 */
export function classifyParagraph(
  styles: Map<string, StyleInfo>,
  styleId: string | null,
  directOutline: number | null
): ParagraphStyle {
  const style = resolveStyle(styles, styleId)
  const id = style.id
  const name = style.name
  const headingMatch = HEADING_NAME.exec(name) ?? HEADING_NAME.exec(id)
  const outline = directOutline ?? style.outlineLevel

  if (TITLE_NAME.test(name) || TITLE_NAME.test(id) || TITLE_NAME_ZH.test(name)) {
    return { id, name, kind: 'title', level: 0 }
  }
  if (headingMatch) {
    return { id, name, kind: 'heading', level: Number(headingMatch[1]) }
  }
  if (outline !== null && Number.isFinite(outline) && outline >= 0) {
    return { id, name, kind: 'heading', level: Math.min(outline + 1, 9) }
  }
  if (CAPTION_NAME.test(name) || CAPTION_NAME.test(id)) return { id, name, kind: 'caption', level: 0 }
  if (QUOTE_NAME.test(name) || QUOTE_NAME.test(id)) return { id, name, kind: 'quote', level: 0 }
  if (CODE_NAME.test(name) || CODE_NAME.test(id)) return { id, name, kind: 'code', level: 0 }
  if (EQUATION_NAME.test(name) || EQUATION_NAME.test(id)) return { id, name, kind: 'equation', level: 0 }
  if (/^bibliography$/i.test(name) || /^bibliography$/i.test(id)) return { id, name, kind: 'bibliography', level: 0 }
  return { id, name, kind: 'body', level: 0 }
}

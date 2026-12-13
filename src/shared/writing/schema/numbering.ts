/**
 * Derived numbering — the single source of truth for every number that
 * appears in a manuscript.
 *
 * Nothing in the JSON stores "图 3" or "(2)"; those strings are computed here
 * from document order. Editor decorations, Word SEQ fields, Typst `figure`
 * counters, LaTeX `\label`/`\ref` and the Markdown exporter all run this same
 * walk, so a number can never disagree between the screen and an export.
 */
import type { Node as PMNode } from 'prosemirror-model'
import {
  manualNumberParts,
  startsWithManualCaptionNumber,
  startsWithManualNumber
} from './manualNumber.ts'

export type ObjectKind = 'figure' | 'table' | 'equation' | 'heading'

export interface NumberedObject {
  id: string
  kind: ObjectKind
  /** "3", "2.1", "1.1.2" — already formatted for display. Empty when unnumbered. */
  number: string
  /** Caption text (figures/tables) or heading text; used by cross-refs and lists. */
  text: string
}

export interface Numbering {
  /** Everything a `cross_ref` may point at, by id. */
  objects: Map<string, NumberedObject>
  /** Footnote text by footnote node id, 1-based footnote *number* by order. */
  footnotes: Array<{ id: string; number: number }>
  /** Citation keys in order of first appearance; index + 1 is the bracket number. */
  citationOrder: string[]
  /** Every citation node in document order, with its attributes intact. */
  citations: CitationOccurrence[]
}

export interface CitationOccurrence {
  ids: string[]
  locator: string | null
  label: string | null
  prefix: string | null
  suffix: string | null
}

export interface NumberingOptions {
  /** Prefix headings with 1 / 1.1 / 1.1.1. */
  headingNumbering?: boolean
}

/**
 * Walk the document once and derive every number.
 *
 * Figures, tables and equations inside a footnote are outside the walk: a
 * figure in a note would otherwise take a number from the main text and shift
 * everything after it, which no citation style expects (and the schema's own
 * content model does not offer a place for one). A *citation* inside a note is
 * the opposite case: it is cited where the note's marker sits, so it joins the
 * numbering and the bibliography there, in document order.
 */
export function numberDocument(doc: PMNode, options: NumberingOptions = {}): Numbering {
  const headingNumbering = options.headingNumbering ?? true
  const objects = new Map<string, NumberedObject>()
  const footnotes: Array<{ id: string; number: number }> = []
  const citationOrder: string[] = []
  const seenCitation = new Set<string>()
  const citations: CitationOccurrence[] = []
  const counters = { figure: 0, table: 0, equation: 0 }
  const headingCounters = [0, 0, 0]

  doc.descendants((node) => {
    // Footnote bodies are numbered as footnotes, not as parts of the text, and
    // nothing inside them takes a figure/table/equation number (see above).
    if (node.type.name === 'footnote') {
      footnotes.push({ id: node.attrs.id, number: footnotes.length + 1 })
      collectNoteCitations(node)
      return false
    }

    switch (node.type.name) {
      case 'heading': {
        const level = Math.min(Math.max(Number(node.attrs.level) || 1, 1), 3)
        const text = plainText(node)
        // The editor stores a heading the author numbered by hand ("第八章",
        // "3 研究方法") as `numbered: false` (commands.ts, manualNumberingPlugin),
        // so the flag — not the text — decides whether the page prints a derived
        // number. Such a heading still has to advance the counter: the next
        // automatic `##` under 第八章 is 8.1, not 0.1. Only the number it names is
        // used; one that cannot be read advances by one. A heading that is
        // unnumbered for another reason (摘要, 参考文献) leaves the counters alone,
        // so the numbered sections after it stay consecutive.
        const unnumbered = node.attrs.numbered === false
        const manual = unnumbered && startsWithManualNumber(text)
        if (manual) {
          const parts = manualNumberParts(text)
          if (parts) {
            const depth = Math.min(level, parts.length)
            for (let index = 0; index < depth; index += 1) headingCounters[index] = parts[index]
            if (parts.length < level) headingCounters[level - 1] = parts[parts.length - 1]
          } else {
            headingCounters[level - 1] += 1
          }
          for (let deeper = level; deeper < headingCounters.length; deeper += 1) headingCounters[deeper] = 0
        } else if (!unnumbered) {
          headingCounters[level - 1] += 1
          for (let deeper = level; deeper < headingCounters.length; deeper += 1) headingCounters[deeper] = 0
        }
        const counts = !unnumbered
        const number = counts && headingNumbering ? headingCounters.slice(0, level).join('.') : ''
        if (node.attrs.id) {
          objects.set(node.attrs.id, { id: node.attrs.id, kind: 'heading', number, text: plainText(node) })
        }
        return true
      }
      case 'figure': {
        counters.figure += 1
        if (node.attrs.id) {
          objects.set(node.attrs.id, {
            id: node.attrs.id,
            kind: 'figure',
            number: String(counters.figure),
            text: captionText(node)
          })
        }
        return true
      }
      case 'table_block': {
        counters.table += 1
        if (node.attrs.id) {
          objects.set(node.attrs.id, {
            id: node.attrs.id,
            kind: 'table',
            number: String(counters.table),
            text: captionText(node)
          })
        }
        return true
      }
      case 'math_display': {
        counters.equation += 1
        if (node.attrs.id) {
          objects.set(node.attrs.id, { id: node.attrs.id, kind: 'equation', number: String(counters.equation), text: '' })
        }
        return true
      }
      case 'citation': {
        recordCitation(node)
        return true
      }
      default:
        return true
    }
  })

  return { objects, footnotes, citationOrder, citations }

  /**
   * The citations of one note, in the note's own order.
   *
   * They are appended where the note's marker sits in the text — the walk meets
   * the note node at exactly that point — so the bracket numbers and the
   * bibliography keep the order the reader reads them in.
   */
  function collectNoteCitations(note: PMNode): void {
    note.descendants((child) => {
      if (child.type.name === 'citation') {
        recordCitation(child)
        return false
      }
      // A note inside a note is old data the editor no longer writes, but its
      // text is the author's: it takes the next number and its citations count.
      if (child.type.name === 'footnote') {
        footnotes.push({ id: child.attrs.id, number: footnotes.length + 1 })
        collectNoteCitations(child)
        return false
      }
      return true
    })
  }

  function recordCitation(child: PMNode): void {
    const ids = (child.attrs.ids ?? []).filter((id: unknown): id is string => typeof id === 'string' && id.length > 0)
    citations.push({
      ids,
      locator: child.attrs.locator ?? null,
      label: child.attrs.label ?? null,
      prefix: child.attrs.prefix ?? null,
      suffix: child.attrs.suffix ?? null
    })
    for (const id of ids) {
      if (!seenCitation.has(id)) {
        seenCitation.add(id)
        citationOrder.push(id)
      }
    }
  }
}

function captionText(node: PMNode): string {
  let text = ''
  node.forEach((child) => {
    if ((child.type.name === 'figure_caption' || child.type.name === 'table_caption') && !text) text = plainText(child)
  })
  return text
}

export function plainText(node: PMNode): string {
  let out = ''
  node.descendants((child) => {
    if (child.isText) {
      out += child.text
      return false
    }
    return true
  })
  return out
}

// ---------------------------------------------------------------------------
// Display labels
// ---------------------------------------------------------------------------

export type Lang = 'zh' | 'en'

const LABELS: Record<Lang, Record<ObjectKind, string>> = {
  zh: { figure: '图', table: '表', equation: '式', heading: '节' },
  en: { figure: 'Figure', table: 'Table', equation: 'Equation', heading: 'Section' }
}

export function kindLabel(kind: ObjectKind, lang: Lang): string {
  return LABELS[lang]?.[kind] ?? LABELS.zh[kind]
}

/**
 * What a `cross_ref` shows. `label` → "图 3"; `number` → "3".
 *
 * A heading with no number is pointed at by its text instead: "见 摘要" is what
 * an author writing "见摘要" means, and an unnumbered section has no number to
 * print. The two forms agree there — both answer the heading's own words.
 *
 * A missing target renders as "??" — the same thing Word and LaTeX print —
 * rather than throwing, because a deleted figure must not break the whole
 * document render.
 */
export function crossRefText(
  numbering: Numbering,
  target: string | null,
  form: 'label' | 'number',
  lang: Lang
): string {
  const object = target ? numbering.objects.get(target) : undefined
  if (!object) return '??'
  if (!object.number) {
    if (object.kind === 'heading') return object.text || '??'
    // Only a heading can lack a number; an object that somehow has none keeps
    // printing its label rather than an empty string.
    return form === 'number' ? object.text : kindLabel(object.kind, lang)
  }
  if (form === 'number') return object.number
  return object.number ? `${kindLabel(object.kind, lang)} ${object.number}` : kindLabel(object.kind, lang)
}

/**
 * "图 3　说明文字" — the full caption line an exporter prints.
 *
 * A caption that carries its own number ("表 1 研究进度安排") is printed as
 * written, and an empty caption prints nothing: the number belongs to the
 * words, and an empty caption has no words to number.
 */
export function captionLine(numbering: Numbering, object: NumberedObject, lang: Lang): string {
  const text = object.text.trim()
  if (!text) return ''
  if (startsWithManualCaptionNumber(text)) return text
  const head = `${kindLabel(object.kind, lang)} ${object.number}`
  return `${head}　${text}`
}

/**
 * Equation numbers print in parentheses: "(2)".
 *
 * A single placeholder for the number is deliberate — Word, Typst and LaTeX
 * all put the number at the right margin, so the exporters only need the
 * digits.
 */
export function equationNumber(number: string): string {
  return `(${number})`
}

// ---------------------------------------------------------------------------
// Citation cluster text
// ---------------------------------------------------------------------------

/**
 * Fallback rendering of a citation cluster when citeproc is not available
 * (the editor's decorations, Markdown export of a document without CSL).
 *
 * citeproc's own output remains authoritative for Word/PDF/LaTeX; this mirrors
 * the numeric style so the editor does not need to run citeproc on every
 * keystroke.
 */
export function citationNumbers(numbering: Numbering, ids: string[]): number[] {
  return ids
    .map((id) => numbering.citationOrder.indexOf(id) + 1)
    .filter((n) => n > 0)
    .sort((a, b) => a - b)
}

/**
 * `[1,2]` / `[1-3]` with an optional page marker.
 *
 * GB/T 7714's numbered style puts the locator after the bracket — `[4]42` is
 * what citeproc emits and what the Word/Typst/LaTeX exporters print, so the
 * editor previews the same. The label is dropped on purpose: the style has no
 * "p." in Chinese output, and a space would be wrong there too.
 */
export function citationClusterText(numbering: Numbering, ids: string[], locator: string | null): string {
  const numbers = citationNumbers(numbering, ids)
  if (!numbers.length) return '[?]'
  // Collapse runs of three or more: GB/T 7714 prints [1-3] for 1,2,3.
  const parts: string[] = []
  for (let i = 0; i < numbers.length; i += 1) {
    let end = i
    while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1) end += 1
    const runLength = end - i + 1
    parts.push(runLength >= 3 ? `${numbers[i]}-${numbers[end]}` : numbers.slice(i, end + 1).join(','))
    i = end
  }
  const base = `[${parts.join(',')}]`
  return locator ? `${base}${locator}` : base
}

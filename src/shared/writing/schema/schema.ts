/**
 * The manuscript schema — the shared contract between the editor and every
 * exporter.
 *
 * Rules that the rest of the spike depends on:
 *
 * 1. The document stores *what a thing is*, never *what it looks like*. There
 *    is no font, size, colour or line-height attribute. The one exception is
 *    paragraph layout — alignment, first-line and left indent — and the
 *    alignment of a picture, table or display equation. Those are the reader's
 *    decisions a style cannot infer; they carry no font or colour, and each
 *    one defaults to the export layout, so an untouched document still reads
 *    as "Chinese body copy, justified, 2-character first-line indent".
 * 2. Numbers are never stored. Figure, table, equation, heading and footnote
 *    numbers are derived from document order by `numbering.ts`. That is what
 *    makes "the number follows insertions and deletions" true everywhere:
 *    editor, Word, PDF, LaTeX and Markdown all run the same function.
 * 3. A caption node holds only the descriptive text. The "图 3" prefix is
 *    derived, so it can never disagree with the number.
 * 4. Every object that can be referenced carries a stable `id`. Ids are
 *    opaque strings chosen by the editor (`newId()`); exporters never invent
 *    or rewrite them.
 * 5. Suggestions are *marks*, not nodes, so dragging a sentence that contains
 *    a suggestion keeps working like any other text.
 *
 * This module must stay free of Electron, DOM and Node APIs: the renderer,
 * the main process and the tests all import it.
 */
import {
  Schema,
  type DOMOutputSpec,
  type Node as PMNode,
  type NodeSpec,
  type MarkSpec
} from 'prosemirror-model'

/** Opaque id for anything a `cross_ref` can point at. */
export type ObjectId = string

/** Text alignment of a paragraph, heading or title. null follows the layout. */
export type ParaAlign = 'justify' | 'left' | 'center' | 'right'

/** Alignment of a block object (figure, table, display equation). */
export type BlockAlign = 'center' | 'left' | 'right'

const PARA_ALIGNS = new Set<string>(['justify', 'left', 'center', 'right'])
const BLOCK_ALIGNS = new Set<string>(['center', 'left', 'right'])

const paraAlignOf = (value: unknown): ParaAlign | null =>
  typeof value === 'string' && PARA_ALIGNS.has(value) ? (value as ParaAlign) : null

const blockAlignOf = (value: unknown): BlockAlign =>
  typeof value === 'string' && BLOCK_ALIGNS.has(value) ? (value as BlockAlign) : 'center'

/**
 * The inline style a paragraph-like block carries. Nothing is written when the
 * attribute is null, so a document that never used these commands parses back
 * to exactly the same JSON it was loaded from.
 *
 * `padding-left: N*2em` rather than a pixel value: "one indent step is two
 * hanzi" is the only unit the interface offers, and em keeps it true at any
 * reader font size.
 */
function textBlockStyle(attrs: Record<string, unknown>): Record<string, string> {
  const style: Record<string, string> = {}
  const align = paraAlignOf(attrs.align)
  if (align) style['text-align'] = align
  if (attrs.indentFirst === true) style['text-indent'] = '2em'
  else if (attrs.indentFirst === false) style['text-indent'] = '0'
  const left = Math.min(4, Math.max(0, Math.round(Number(attrs.indentLeft) || 0)))
  if (left > 0) style['padding-left'] = `${left * 2}em`
  return style
}

/** The inline style a block object carries: only its alignment. */
function blockStyle(attrs: Record<string, unknown>): Record<string, string> {
  return { 'text-align': blockAlignOf(attrs.align) }
}

/** The style attribute a toDOM spec should carry, or nothing when it is empty. */
function styleAttr(style: Record<string, string>): Record<string, string> {
  const text = Object.entries(style)
    .map(([property, value]) => `${property}: ${value}`)
    .join('; ')
  return text ? { style: text } : {}
}

/** The raw `style` text of a pasted element, for reading back what it says. */
function styleText(dom: HTMLElement): string {
  return (dom.getAttribute('style') ?? '').toLowerCase()
}

/** Alignment and indents read back from an element's inline style. */
function readTextBlockAttrs(dom: HTMLElement): {
  align: ParaAlign | null
  indentFirst: boolean | null
  indentLeft: number
} {
  const style = styleText(dom)
  const align = /text-align\s*:\s*(justify|left|center|right)/.exec(style)?.[1] as ParaAlign | undefined
  let indentFirst: boolean | null = null
  const indent = /text-indent\s*:\s*([\d.]+)(em|px)?/.exec(style)
  if (indent) {
    const value = Number(indent[1])
    const em = indent[2] === 'px' ? value / 16 : value
    indentFirst = em > 0.25
  }
  let indentLeft = 0
  const left = /padding-left\s*:\s*([\d.]+)(em|px)/.exec(style)
  if (left) {
    const value = Number(left[1])
    const em = left[2] === 'px' ? value / 16 : value
    indentLeft = Math.min(4, Math.max(0, Math.round(em / 2)))
  }
  return { align: align ?? null, indentFirst, indentLeft }
}

/** Alignment read back from a block object's inline style. */
function readBlockAttrs(dom: HTMLElement): { align: BlockAlign } {
  const style = styleText(dom)
  const align = /text-align\s*:\s*(left|center|right)/.exec(style)?.[1] as BlockAlign | undefined
  return { align: align ?? 'center' }
}

/**
 * Whether a pasted element is a page break: the marker this schema writes, a
 * `page-break-before/after: always` style, or the `<br>` a word processor uses
 * for the same thing. A styled element with content is not one — the words win.
 */
function isPageBreak(dom: HTMLElement): boolean {
  if (dom.hasAttribute('data-page-break')) return true
  if ((dom.textContent ?? '').trim()) return false
  return /page-break-(before|after)\s*:\s*always/.test(styleText(dom))
}

const textBlockAttrs = {
  align: { default: null },
  indentFirst: { default: null },
  indentLeft: { default: 0 }
}

const blockAttrs = { align: { default: 'center' } }

export function newId(prefix = 'o'): ObjectId {
  const rand = globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 10) ?? Math.random().toString(36).slice(2, 12)
  return `${prefix}${rand}`
}

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------

const nodes: Record<string, NodeSpec> = {
  /**
   * Root. `lang` picks the default font pair; `headingNumbering` switches the
   * "1.1.1" prefix on headings, which is what Chinese proposals expect and
   * English papers usually turn off.
   *
   * The title is named here instead of being a member of the `block` group, and
   * that is deliberate. ProseMirror answers "which block belongs at this
   * position?" with the first textblock of the content match (`defaultBlockAt`,
   * `fillBefore`), and a group the title belongs to is that answer everywhere:
   * Enter at the start of a line, or deleting the last block, made a second
   * manuscript title in the middle of the page. For the same reason the `block`
   * group must *start* with `paragraph` — see it, below.
   */
  doc: {
    content: 'title? block+',
    // Undecided block-level changes (a struck figure, a table) sit on the block
    // itself, so the container has to allow the suggestion marks
    // (prosemirror-suggest-changes/src/schema.ts, MIT). Textblocks are
    // untouched: inline text keeps carrying them.
    marks: 'suggestion_insert suggestion_delete suggestion_join',

    attrs: {
      lang: { default: 'zh' },
      headingNumbering: { default: true }
    }
  },

  text: { group: 'inline' },

  /**
   * The document title. Not numbered, not a section, and not part of the `block`
   * group: `doc` names it directly, so the only place it can appear is the
   * document's first child — which is the only place a manuscript name belongs.
   */
  title: {
    content: 'inline*',
    defining: true,
    attrs: { align: { default: null } },
    parseDOM: [
      {
        tag: 'h1.manuscript-title',
        getAttrs: (dom) => ({ align: readTextBlockAttrs(dom as HTMLElement).align })
      }
    ],
    toDOM: (node): DOMOutputSpec => [
      'h1',
      { class: 'manuscript-title', ...styleAttr(textBlockStyle(node.attrs)) },
      0
    ]
  },

  /**
   * A body paragraph. Alignment and indents are the three decisions a style
   * cannot make for the reader; null means "follow the export layout" (Chinese
   * body copy is justified, 2-character first-line indent).
   *
   * Declared before `heading` on purpose: the first textblock of the `block`
   * group is what ProseMirror makes where a position has no type of its own
   * (Enter at the start of a line, the line left after the last block is
   * deleted), and that has to be body text, never a section heading.
   */
  paragraph: {
    content: 'inline*',
    group: 'block',
    attrs: textBlockAttrs,
    parseDOM: [{ tag: 'p', getAttrs: (dom) => readTextBlockAttrs(dom as HTMLElement) }],
    toDOM: (node): DOMOutputSpec => ['p', styleAttr(textBlockStyle(node.attrs)), 0]
  },

  /**
   * Section heading, levels 1–3 only. The plan deliberately stops at 3: a
   * proposal needs three levels, and every extra level costs a style in
   * Word, Typst and LaTeX.
   *
   * `numbered: false` is a heading that is a section without being part of the
   * count: 摘要, 参考文献, 致谢. It takes no number and does not advance the
   * counter, so the numbered sections after it stay consecutive. A document
   * written before this attribute existed leaves it at the default, true.
   */
  heading: {
    attrs: {
      level: { default: 2 },
      id: { default: null },
      numbered: { default: true },
      align: { default: null }
    },
    content: 'inline*',
    group: 'block',
    defining: true,
    parseDOM: [1, 2, 3].map((level) => ({
      tag: `h${level + 1}`,
      getAttrs: (dom) => ({ level, align: readTextBlockAttrs(dom as HTMLElement).align })
    })),
    toDOM: (node): DOMOutputSpec => [
      `h${node.attrs.level + 1}`,
      {
        'data-level': node.attrs.level,
        'data-numbered': node.attrs.numbered === false ? 'false' : 'true',
        ...styleAttr(textBlockStyle(node.attrs))
      },
      0
    ]
  },

  blockquote: {
    content: 'paragraph+',
    // Undecided block-level changes (a struck figure, a table) sit on the block
    // itself, so the container has to allow the suggestion marks
    // (prosemirror-suggest-changes/src/schema.ts, MIT). Textblocks are
    // untouched: inline text keeps carrying them.
    marks: 'suggestion_insert suggestion_delete suggestion_join',
    group: 'block',
    defining: true,
    parseDOM: [{ tag: 'blockquote' }],
    toDOM: (): DOMOutputSpec => ['blockquote', 0]
  },

  bullet_list: {
    content: 'list_item+',
    group: 'block',
    parseDOM: [{ tag: 'ul' }],
    toDOM: (): DOMOutputSpec => ['ul', 0]
  },

  ordered_list: {
    content: 'list_item+',
    group: 'block',
    attrs: { order: { default: 1 } },
    parseDOM: [{ tag: 'ol', getAttrs: (dom) => ({ order: Number((dom as HTMLElement).getAttribute('start') ?? 1) }) }],
    toDOM: (node): DOMOutputSpec => (node.attrs.order === 1 ? ['ol', 0] : ['ol', { start: node.attrs.order }, 0])
  },

  list_item: {
    content: 'paragraph block*',
    // Undecided block-level changes (a struck figure, a table) sit on the block
    // itself, so the container has to allow the suggestion marks
    // (prosemirror-suggest-changes/src/schema.ts, MIT). Textblocks are
    // untouched: inline text keeps carrying them.
    marks: 'suggestion_insert suggestion_delete suggestion_join',

    defining: true,
    parseDOM: [{ tag: 'li' }],
    toDOM: (): DOMOutputSpec => ['li', 0]
  },

  /** Literal code. No marks inside, so copying it never drags formatting in. */
  code_block: {
    content: 'text*',
    marks: '',
    group: 'block',
    code: true,
    defining: true,
    attrs: { lang: { default: '' } },
    parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }],
    toDOM: (): DOMOutputSpec => ['pre', ['code', 0]]
  },

  // --- display objects -----------------------------------------------------

  /**
   * Displayed equation. Atomic: the LaTeX source lives in an attribute and the
   * number is derived, so the node itself contains nothing editable. The
   * editor renders it with KaTeX and a derived "(3)" on the right.
   */
  /**
   * The table of contents, at most one per document.
   *
   * An atom: in the editor it renders as the current heading list (read-only,
   * derived on every render) and carries nothing itself. What it *means* is
   * "the exports put their own table of contents here", so the entries can
   * never disagree with the headings — Word writes a TOC field, Typst
   * `#outline()`, LaTeX `\tableofcontents`, Markdown a list. It holds no
   * content, which is why deleting it can never lose text.
   */
  toc: {
    inline: false,
    atom: true,
    selectable: true,
    group: 'block',
    parseDOM: [{ tag: 'div[data-toc]' }],
    toDOM: (): DOMOutputSpec => ['div', { 'data-toc': '' }, 0],
    leafText: () => '目录'
  },

  math_display: {
    inline: false,
    atom: true,
    draggable: true,
    selectable: true,
    group: 'block',
    attrs: { id: { default: null }, latex: { default: '' }, ...blockAttrs },
    parseDOM: [
      {
        tag: 'div[data-math-display]',
        getAttrs: (dom) => ({ latex: (dom as HTMLElement).getAttribute('data-latex') ?? '', ...readBlockAttrs(dom as HTMLElement) })
      }
    ],
    toDOM: (node): DOMOutputSpec => [
      'div',
      { 'data-math-display': '', 'data-latex': node.attrs.latex, ...styleAttr(blockStyle(node.attrs)) },
      0
    ],
    leafText: (node) => `$${node.attrs.latex}$`
  },

  /**
   * A page break: an atom with no content, so the document never stores page
   * geometry — only "a new page starts here". The editor draws a rule, Word
   * writes `<w:br w:type="page"/>`, Typst `pagebreak()`, LaTeX `\newpage`.
   * Markdown has no page-break syntax, so it exports as a blank line.
   */
  page_break: {
    inline: false,
    atom: true,
    selectable: true,
    group: 'block',
    parseDOM: [
      { tag: 'div[data-page-break]' },
      // A word processor pastes `page-break-before: always` on a div, a br or
      // (rarely) a paragraph. The selector is only a cheap first pass: the
      // attribute check rejects anything that is not exactly `always`, and
      // anything that carries words, which belong to the text and not to a
      // break.
      { tag: '[style*="page-break"]', getAttrs: (dom) => (isPageBreak(dom as HTMLElement) ? null : false) }
    ],
    toDOM: (): DOMOutputSpec => ['div', { class: 'page-break', 'data-page-break': '' }],
    leafText: () => ''
  },

  /**
   * A picture with its caption. `figure` isolates the cursor: you cannot fall
   * into an image, and the caption can be reached by arrow keys.
   *
   * `image` is not part of the `block` group, so it can only ever appear
   * inside a figure — dragging a file into the document produces a figure,
   * not a bare picture in the middle of a paragraph.
   */
  figure: {
    content: 'image figure_caption?',
    group: 'block',
    defining: true,
    isolating: true,
    attrs: { id: { default: null }, ...blockAttrs },
    parseDOM: [
      { tag: 'figure', getAttrs: (dom) => readBlockAttrs(dom as HTMLElement) }
    ],
    toDOM: (node): DOMOutputSpec => ['figure', styleAttr(blockStyle(node.attrs)), 0]
  },

  image: {
    inline: false,
    atom: true,
    draggable: true,
    selectable: true,
    attrs: {
      src: { default: '' },
      alt: { default: '' },
      /** Rendered width in CSS pixels (1/96 inch); height keeps the ratio. */
      width: { default: 0 },
      height: { default: 0 }
    },
    parseDOM: [
      {
        tag: 'img[src]',
        getAttrs: (dom) => {
          const el = dom as HTMLElement
          return {
            src: el.getAttribute('src') ?? '',
            alt: el.getAttribute('alt') ?? '',
            width: Number(el.getAttribute('width') ?? 0),
            height: Number(el.getAttribute('height') ?? 0)
          }
        }
      }
    ],
    toDOM: (node): DOMOutputSpec => [
      'img',
      { src: node.attrs.src, alt: node.attrs.alt, width: String(node.attrs.width), height: String(node.attrs.height) }
    ]
  },

  /** Descriptive text only — the "图 3" prefix is derived. */
  figure_caption: {
    content: 'inline*',
    defining: true,
    parseDOM: [{ tag: 'figcaption' }],
    toDOM: (): DOMOutputSpec => ['figcaption', 0]
  },

  /**
   * Table with caption. The wrapper exists because the caption must stay in
   * document order (so it moves with the table) while `table` itself has to
   * keep the exact node type prosemirror-tables expects.
   */
  table_block: {
    content: 'table_caption table',
    group: 'block',
    defining: true,
    isolating: true,
    attrs: { id: { default: null }, ...blockAttrs },
    parseDOM: [
      // Above `figure`'s own `tag: 'figure'` rule: parse rules are ordered by
      // `priority` alone (50 unless one says otherwise), and `figure` is
      // declared before this node, so without the 60 a copied or imported
      // `<figure data-table-block>` was read as a figure with an empty picture
      // and its caption and rows spilled out as sibling blocks.
      { tag: 'figure[data-table-block]', priority: 60, getAttrs: (dom) => readBlockAttrs(dom as HTMLElement) },
      { tag: 'div[data-table-block]', priority: 60, getAttrs: (dom) => readBlockAttrs(dom as HTMLElement) }
    ],
    // A `<caption>` is only valid *inside* `<table>`, and this node holds the
    // caption and the table as siblings, so the pair is rendered like a figure:
    // a `<figure>` with a `<figcaption>` above the table.
    toDOM: (node): DOMOutputSpec => ['figure', { 'data-table-block': '', ...styleAttr(blockStyle(node.attrs)) }, 0]
  },

  table_caption: {
    content: 'inline*',
    defining: true,
    parseDOM: [
      // Same collision as above, against `figure_caption`'s plain `figcaption`.
      { tag: 'figcaption[data-table-caption]', priority: 60 },
      { tag: 'caption' }
    ],
    toDOM: (): DOMOutputSpec => ['figcaption', { 'data-table-caption': '' }, 0]
  },

  table: {
    content: 'table_row+',
    tableRole: 'table',
    isolating: true,
    group: 'table',
    attrs: { grid: { default: null } },
    parseDOM: [{ tag: 'table', getAttrs: (dom) => ({ grid: readColWidths(dom as HTMLElement) }) }],
    toDOM: (node): DOMOutputSpec => ['table', node.attrs.grid ? { 'data-grid': node.attrs.grid.join(',') } : {}, 0]
  },

  // prosemirror-tables insists on these two node names being the row/cell
  // roles; it does not care what else is in the schema.
  table_row: {
    content: '(table_header | table_cell)+',
    tableRole: 'row',
    parseDOM: [{ tag: 'tr' }],
    toDOM: (): DOMOutputSpec => ['tr', 0]
  },

  table_header: {
    content: 'paragraph block*',
    // Block-level pending changes sit on the block itself (see `doc`).
    marks: 'suggestion_insert suggestion_delete suggestion_join',

    tableRole: 'header_cell',
    isolating: true,
    attrs: cellAttrs(),
    parseDOM: [{ tag: 'th', getAttrs: (dom) => readCellSpan(dom as HTMLElement) }],
    // Merge attributes have to reach the DOM: the browser lays the table out
    // from `colspan`/`rowspan`, and prosemirror-tables reads them back from
    // there. Without this a merged table looks and behaves like a grid.
    toDOM: (node): DOMOutputSpec => cellToDOM('th', node)
  },

  table_cell: {
    content: 'paragraph block*',
    // Block-level pending changes sit on the block itself (see `doc`).
    marks: 'suggestion_insert suggestion_delete suggestion_join',

    tableRole: 'cell',
    isolating: true,
    attrs: cellAttrs(),
    parseDOM: [{ tag: 'td', getAttrs: (dom) => readCellSpan(dom as HTMLElement) }],
    toDOM: (node): DOMOutputSpec => cellToDOM('td', node)
  },

  // --- inline objects ------------------------------------------------------

  /** Inline equation. `latex` is the single source of truth. */
  math_inline: {
    inline: true,
    group: 'inline',
    atom: true,
    draggable: true,
    selectable: true,
    attrs: { latex: { default: '' } },
    parseDOM: [{ tag: 'span[data-math-inline]', getAttrs: (dom) => ({ latex: (dom as HTMLElement).getAttribute('data-latex') ?? '' }) }],
    toDOM: (node): DOMOutputSpec => ['span', { 'data-math-inline': '', 'data-latex': node.attrs.latex }, 0],
    leafText: (node) => `$${node.attrs.latex}$`
  },

  /**
   * Footnote. The text lives in the node, in place, so writing a footnote is
   * editing text — not a dialog. The editor shows the body when the caret is
   * inside and collapses it to a superscript otherwise.
   */
  footnote: {
    inline: true,
    group: 'inline',
    content: 'paragraph+',
    // Undecided block-level changes (a struck figure, a table) sit on the block
    // itself, so the container has to allow the suggestion marks
    // (prosemirror-suggest-changes/src/schema.ts, MIT). Textblocks are
    // untouched: inline text keeps carrying them.
    marks: 'suggestion_insert suggestion_delete suggestion_join',

    isolating: true,
    attrs: { id: { default: null } },
    parseDOM: [{ tag: 'span[data-footnote]' }],
    toDOM: (): DOMOutputSpec => ['span', { 'data-footnote': '' }, 0]
  },

  /** Citation of one or more library items, rendered as "[1,2]". */
  citation: {
    inline: true,
    group: 'inline',
    atom: true,
    draggable: true,
    selectable: true,
    attrs: {
      ids: { default: [] },
      /** e.g. "5" — rendered after the numbers per the CSL style. */
      locator: { default: null },
      /** e.g. "page" | "chapter"; CSL label name. */
      label: { default: null },
      prefix: { default: null },
      suffix: { default: null }
    },
    parseDOM: [{ tag: 'span[data-citation]' }],
    toDOM: (node): DOMOutputSpec => ['span', { 'data-citation': node.attrs.ids.join(' ') }, 0],
    leafText: (node) => `[${node.attrs.ids.join(',')}]`
  },

  /** "图 3" / "式 2" — points at an object, never at a copied number. */
  cross_ref: {
    inline: true,
    group: 'inline',
    atom: true,
    selectable: true,
    draggable: true,
    attrs: {
      target: { default: null },
      /** `label` = "图 3"; `number` = "3". */
      form: { default: 'label' }
    },
    parseDOM: [{ tag: 'span[data-cross-ref]' }],
    toDOM: (node): DOMOutputSpec => ['span', { 'data-cross-ref': node.attrs.target }, 0],
    leafText: () => '·'
  }
}

/** `colspan`/`rowspan`/`colwidth` as DOM attributes, for a merged cell. */
function cellToDOM(tag: 'th' | 'td', node: PMNode): DOMOutputSpec {
  const attrs: Record<string, string> = {}
  if (Number(node.attrs.colspan) > 1) attrs.colspan = String(node.attrs.colspan)
  if (Number(node.attrs.rowspan) > 1) attrs.rowspan = String(node.attrs.rowspan)
  const widths: number[] = node.attrs.colwidth ?? []
  if (widths.length) attrs['data-colwidth'] = widths.join(',')
  return [tag, attrs, 0]
}

function cellAttrs(): Record<string, { default: unknown }> {
  return {
    colspan: { default: 1 },
    rowspan: { default: 1 },
    colwidth: { default: null }
  }
}

/**
 * The merge a cell carries in HTML: `<td colspan="2" rowspan="3">`.
 *
 * `toDOM` writes both (a merged cell would otherwise not lay out at all), so a
 * copy or an import that does not read them back turns every merge into a plain
 * grid of 1×1 cells.
 */
function readCellSpan(dom: HTMLElement): { colspan: number; rowspan: number } {
  const span = (name: string): number => {
    const value = Number(dom.getAttribute(name))
    return Number.isFinite(value) && value > 1 ? Math.floor(value) : 1
  }
  return { colspan: span('colspan'), rowspan: span('rowspan') }
}

function readColWidths(table: HTMLElement): number[] | null {
  const raw = table.getAttribute('data-grid')
  if (!raw) return null
  const widths = raw.split(',').map(Number)
  return widths.every((n) => Number.isFinite(n) && n > 0) ? widths : null
}

// ---------------------------------------------------------------------------
// Marks
// ---------------------------------------------------------------------------

/**
 * Suggestion marks share one `id` per logical edit: the text the model wants
 * gone and the text it wants in its place accept or reject together.
 */
const suggestionAttrs = {
  id: { default: null },
  author: { default: '' },
  /** ISO 8601, stored as a string so JSON round-trips unchanged. */
  time: { default: '' }
}

const suggestionParse = (dom: HTMLElement) => ({
  id: dom.getAttribute('data-suggestion'),
  author: dom.getAttribute('data-author') ?? '',
  time: dom.getAttribute('data-time') ?? ''
})

const marks: Record<string, MarkSpec> = {
  strong: {
    parseDOM: [{ tag: 'strong' }, { tag: 'b' }, { style: 'font-weight=bold' }],
    toDOM: (): DOMOutputSpec => ['strong', 0]
  },
  em: {
    parseDOM: [{ tag: 'em' }, { tag: 'i' }, { style: 'font-style=italic' }],
    toDOM: (): DOMOutputSpec => ['em', 0]
  },
  sup: {
    parseDOM: [{ tag: 'sup' }],
    toDOM: (): DOMOutputSpec => ['sup', 0]
  },
  sub: {
    parseDOM: [{ tag: 'sub' }],
    toDOM: (): DOMOutputSpec => ['sub', 0]
  },
  code: {
    parseDOM: [{ tag: 'code' }],
    toDOM: (): DOMOutputSpec => ['code', 0]
  },
  link: {
    attrs: { href: { default: '' }, title: { default: null } },
    inclusive: false,
    parseDOM: [
      {
        tag: 'a[href]',
        getAttrs: (dom) => ({ href: (dom as HTMLElement).getAttribute('href') ?? '', title: (dom as HTMLElement).getAttribute('title') })
      }
    ],
    toDOM: (mark): DOMOutputSpec => ['a', { href: mark.attrs.href, title: mark.attrs.title }, 0]
  },
  suggestion_insert: {
    attrs: suggestionAttrs,
    inclusive: true,
    parseDOM: [{ tag: 'ins[data-suggestion]', getAttrs: (dom) => suggestionParse(dom as HTMLElement) }],
    toDOM: (mark): DOMOutputSpec => [
      'ins',
      { 'data-suggestion': mark.attrs.id, 'data-author': mark.attrs.author, 'data-time': mark.attrs.time },
      0
    ]
  },
  suggestion_delete: {
    attrs: suggestionAttrs,
    inclusive: false,
    parseDOM: [{ tag: 'del[data-suggestion]', getAttrs: (dom) => suggestionParse(dom as HTMLElement) }],
    toDOM: (mark): DOMOutputSpec => [
      'del',
      { 'data-suggestion': mark.attrs.id, 'data-author': mark.attrs.author, 'data-time': mark.attrs.time },
      0
    ]
  },
  /**
   * A paragraph mark the reader deleted with the words: the boundary *after*
   * the block carrying this mark. It is a node mark, never inline — there is no
   * character to hang it on — and it is the only thing that makes accepting a
   * cross-block deletion merge the two paragraphs, the way Word does.
   *
   * 照 prosemirror-suggest-changes/src/schema.ts 的 `blockBoundarySuggestion`
   * （MIT）：它也用节点标记表达「块边界被删掉了」，接受时 join、拒绝时只去掉标记。
   */
  suggestion_join: {
    attrs: suggestionAttrs,
    inclusive: false,
    parseDOM: [{ tag: 'span[data-suggestion-join]', getAttrs: (dom) => suggestionParse(dom as HTMLElement) }],
    toDOM: (mark): DOMOutputSpec => [
      'span',
      { 'data-suggestion-join': mark.attrs.id, 'data-author': mark.attrs.author, 'data-time': mark.attrs.time },
      0
    ]
  }
}

export const manuscriptSchema = new Schema({ nodes, marks })

export type ManuscriptNode = keyof typeof nodes

/** Marks that the presence of a suggestion disqualifies: a tracked deletion
 * cannot itself be a suggestion insertion, and vice versa. */
export const SUGGESTION_MARKS = ['suggestion_insert', 'suggestion_delete', 'suggestion_join'] as const

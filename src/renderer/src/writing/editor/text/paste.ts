/**
 * 粘贴 from another application: what survives, and where it lands.
 *
 * Two jobs, both in one place because they share the insertion:
 *
 * 1. **What survives.** Word, Pages, a web page and a chat window all put far
 *    more on the clipboard than a manuscript has a place for. The schema keeps
 *    bold, italic, superscript, subscript, a link, a heading's level, lists and
 *    a paragraph's alignment; everything else — the font, its size, the colour,
 *    the shading, the line spacing, Word's `mso-*` vocabulary, `<o:p>`, an empty
 *    `<span>` — either has no mark to land in or is the source's page furniture.
 *    `cleanPastedHtml` rewrites the clipboard's HTML to exactly that, before
 *    ProseMirror parses it (`transformPastedHTML`).
 * 2. **Where it lands.** ProseMirror's own paste into a paragraph wraps block
 *    content in the first inline node that can hold it — in this schema that is
 *    `footnote`, so pasting two Word paragraphs put a footnote in the middle of
 *    the line (measured in the e2e). Word splits the line instead; that is what
 *    `pasteTransaction` / `dropTransaction` do here. A text drag is still
 *    ProseMirror's own (its slice is inline, nothing to wrap).
 *
 * Nothing here reads the DOM: the HTML is parsed with `hast-util-from-html`,
 * the same way the table group reads a pasted table, so the rules run under
 * node in `tests/writingTextPaste.test.mjs`.
 */
import { fromHtml } from 'hast-util-from-html'
import { Fragment, Slice, type Node as PMNode, type Schema } from 'prosemirror-model'
import { Plugin, TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import type { Transform } from 'prosemirror-transform'
import type { EditorView } from 'prosemirror-view'

import { newId } from '../../../../../shared/writing/schema/schema.ts'

// ---------------------------------------------------------------------------
// What survives a paste
// ---------------------------------------------------------------------------

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

/** Page furniture: nothing in it is words, and some of it would be pasted as words. */
const DROPPED_TAGS = new Set([
  'style',
  'script',
  'meta',
  'link',
  'title',
  'head',
  'base',
  'noscript',
  'template',
  'iframe',
  'object',
  'embed',
  'svg',
  'canvas',
  'form',
  'input',
  'button',
  'select',
  'textarea'
])

/**
 * Elements whose only job in the source was appearance this schema has no mark
 * for. Their words stay, the element goes.
 */
const UNWRAPPED_TAGS = new Set(['font', 'u', 's', 'strike', 'center', 'big', 'small'])

/** Elements whose children are blocks: whitespace between them is layout, not text. */
const BLOCK_TAGS = new Set([
  'html', 'body', 'div', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'blockquote', 'figure', 'figcaption', 'pre',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'hr'
])

/**
 * The attributes worth keeping, per tag, mapped to their spelling in HTML.
 *
 * A short list on purpose: everything else (`class`, `id`, `lang`, `dir`,
 * `align`, `border`, `onclick`, the rest of a web page's bookkeeping) is either
 * the source's styling or is dropped by the schema anyway. `data-*` is kept
 * separately — that is how this schema writes the parts of a document a plain
 * `<p>` cannot say.
 */
const KEPT_ATTRIBUTES: Record<string, Record<string, string>> = {
  a: { href: 'href', title: 'title' },
  img: { src: 'src', alt: 'alt', width: 'width', height: 'height' },
  ol: { start: 'start' },
  td: { colSpan: 'colspan', rowSpan: 'rowspan' },
  th: { colSpan: 'colspan', rowSpan: 'rowspan' }
}

/** A `data-*` property of hast (`dataMathInline`) back to its attribute (`data-math-inline`). */
function dataAttribute(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
}

/**
 * The inline style a pasted element keeps.
 *
 * Kept, because the schema reads them back: the alignment, the first-line
 * indent, the left indent (what `textBlockStyle` writes and `parseDOM` reads),
 * the two bold/italic declarations (`font-weight: bold` is the mark's parse
 * rule), and a page break, which a word processor writes as a style.
 *
 * Dropped, because nothing here can hold them: font family, size, colour,
 * background, line height, letter spacing, and all of `mso-*`.
 */
export function cleanStyle(style: string): string {
  const kept: string[] = []
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':')
    if (colon < 0) continue
    const name = declaration.slice(0, colon).trim().toLowerCase()
    const value = declaration
      .slice(colon + 1)
      .replace(/!important/i, '')
      .trim()
      .toLowerCase()
    if (!name || !value) continue
    if (name === 'text-align' && /^(left|right|center|justify)$/.test(value)) {
      kept.push(`${name}: ${value}`)
    } else if (name === 'text-indent' && /^-?[\d.]+(px|pt|em|%)?$/.test(value)) {
      kept.push(`${name}: ${value}`)
    } else if (name === 'padding-left' && /^[\d.]+(px|em|%)$/.test(value)) {
      kept.push(`${name}: ${value}`)
    } else if (name === 'font-weight' && value === 'bold') {
      kept.push(`${name}: ${value}`)
    } else if (name === 'font-style' && value === 'italic') {
      kept.push(`${name}: ${value}`)
    } else if (/^page-break-(before|after)$/.test(name) && value === 'always') {
      kept.push(`${name}: ${value}`)
    }
  }
  return kept.join('; ')
}

/**
 * The attributes a pasted element keeps.
 *
 * The legacy `align` attribute is read as alignment because old HTML (and
 * Word's own fallback) writes it instead of a style; only when the element has
 * no `text-align` of its own, so the style always wins.
 */
export function keptAttributes(tag: string, properties: Record<string, unknown> = {}): Record<string, string> {
  const kept: Record<string, string> = {}
  const allowed = KEPT_ATTRIBUTES[tag] ?? {}
  for (const [name, attribute] of Object.entries(allowed)) {
    const value = properties[name]
    if (value === undefined || value === null || value === false) continue
    kept[attribute] = String(value)
  }
  const legacy = properties.align
  if (BLOCK_TAGS.has(tag) && typeof legacy === 'string' && /^(left|right|center|justify)$/.test(legacy)) {
    kept.style = `text-align: ${legacy}`
  }
  const style = properties.style
  if (typeof style === 'string') {
    const clean = cleanStyle(style)
    if (clean) kept.style = clean
    else delete kept.style
  }
  for (const [name, value] of Object.entries(properties)) {
    if (!name.startsWith('data') || value === undefined || value === null || value === false) continue
    const text = String(value)
    // An empty `data-page-break=""` is how a page break is written; dropping it
    // because it is empty would lose the break.
    kept[dataAttribute(name)] = text
  }
  return kept
}

/**
 * A heading's tag for this schema.
 *
 * Word writes "标题 1" as `<h1>`, and this schema's levels are one tag deeper
 * (level 1 prints as `<h2>`); without the step, `<h1>` matches nothing and its
 * words are wrapped into a `title` block — a second manuscript name in the
 * document (measured). Levels stop at three, so anything deeper is the deepest.
 */
export function headingTag(tag: string): string {
  const match = /^h([1-6])$/.exec(tag)
  if (!match) return tag
  return `h${Math.min(4, Number(match[1]) + 1)}`
}

function cleanChildren(parent: HastNode, blockParent: boolean): HastNode[] {
  const out: HastNode[] = []
  for (const child of parent.children ?? []) {
    if (child.type === 'text') {
      if (!child.value) continue
      if (blockParent && !child.value.trim()) continue
      out.push(child)
      continue
    }
    // Comments, doctypes and the conditional comments Word wraps its XML in.
    if (child.type !== 'element') continue
    const tag = (child.tagName ?? '').toLowerCase()
    // `o:p`, `w:…`, `st1:…`: a namespaced tag is another application's format.
    if (!tag || tag.includes(':') || DROPPED_TAGS.has(tag)) continue
    const children = cleanChildren(child, BLOCK_TAGS.has(tag))
    if (UNWRAPPED_TAGS.has(tag)) {
      out.push(...children)
      continue
    }
    const properties = keptAttributes(tag, child.properties)
    // A span that had nothing but `class`/`mso-*` on it is noise on every word
    // of a Word paste.
    if (tag === 'span' && Object.keys(properties).length === 0) {
      out.push(...children)
      continue
    }
    out.push({ type: 'element', tagName: headingTag(tag), properties, children })
  }
  return out
}

const VOID_TAGS = new Set(['br', 'img', 'hr', 'col', 'input', 'meta', 'link'])

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttribute(value: string): string {
  return escapeText(value).replace(/"/g, '&quot;')
}

function serializeNode(node: HastNode): string {
  if (node.type === 'text') return escapeText(node.value ?? '')
  const tag = node.tagName ?? ''
  let html = `<${tag}`
  for (const [name, value] of Object.entries(node.properties ?? {})) {
    html += ` ${name}="${escapeAttribute(String(value))}"`
  }
  html += '>'
  if (VOID_TAGS.has(tag)) return html
  for (const child of node.children ?? []) html += serializeNode(child)
  return `${html}</${tag}>`
}

/**
 * The clipboard's HTML, cut down to what a manuscript can hold.
 *
 * Two pastes are left exactly as they came, and both for the same reason — the
 * other owner knows better: a copy from this editor carries ProseMirror's own
 * slice markup (`data-pm-slice`) with the ids, formulas and picture widths the
 * document needs, and a table is read by the table group's plugin, which runs
 * before this one and builds nodes from the clipboard itself.
 */
export function cleanPastedHtml(html: string): string {
  if (!html) return html
  if (ownCopy(html)) return html
  if (/<table[\s>]/i.test(html)) return html
  const tree = fromHtml(html, { fragment: true }) as HastNode
  return cleanChildren(tree, true)
    .map(serializeNode)
    .join('')
}

// ---------------------------------------------------------------------------
// Where it lands
// ---------------------------------------------------------------------------

/**
 * The blocks a paste or drop from another application is made of, or `null` when
 * the slice is words.
 *
 * Two things have to be undone here, both measured in the real editor:
 *
 * - ProseMirror's own paste normalisation wraps a run of paragraphs into the
 *   first inline node that can hold them — `footnote` in this schema — before a
 *   paste handler sees the slice. Pasting two Word paragraphs into the middle of
 *   a line arrived here as one footnote whose body was both paragraphs.
 * - The wrapping is told apart from a real footnote by its id: the editor always
 *   gives a footnote one (`insertFootnote`), a wrapping node has none.
 *
 * Words are left alone: ProseMirror knows how to fit a text slice into the line
 * at the caret, which is a text offset and not a block boundary.
 *
 * A node that is not a block the document can hold — the rows of a copied cell
 * range, a bare `table` — is left to ProseMirror too, which is where the
 * built-in paste already declines it; inserting it between blocks would make an
 * invalid document.
 */
function pastedBlocks(slice: Slice): Fragment | null {
  const out: PMNode[] = []
  let words = false
  slice.content.forEach((node) => {
    if (!node.isInline) {
      if (!node.type.spec.group?.split(' ').includes('block')) words = true
      else out.push(node)
      return
    }
    if (node.type.name === 'footnote' && node.attrs.id == null) {
      node.forEach((child) => out.push(child))
      return
    }
    words = true
  })
  if (words || !out.length) return null
  return Fragment.fromArray(out)
}

/**
 * Whether the clipboard HTML was written by this editor.
 *
 * A copy from the page carries ProseMirror's own slice markup (`data-pm-slice`),
 * and that slice is what a paste should be built from: it opens exactly where
 * the reader's selection did and holds the blocks around the words. Two groups
 * ask this question — this one to keep its HTML cleaning off it, the table group
 * to keep its grid reader off it — and they have to agree, or a copy of a
 * paragraph and a table is read as a table alone.
 */
export function ownCopy(html: string): boolean {
  return html.includes('data-pm-slice')
}

/**
 * Where to put blocks given a position inside (or beside) a line: the range to
 * replace (`at`–`to`, empty for a plain insertion) and nothing else.
 *
 * Three shapes, three answers:
 *
 * - An empty paragraph is *replaced by* the blocks, so a paste into a fresh line
 *   does not leave an empty line above the words (this is where every paste
 *   starts). It has to be one `replaceWith` rather than a delete followed by an
 *   insert: a document keeps at least one body block, so deleting the line first
 *   made ProseMirror fill the hole with a fresh empty paragraph, and the words
 *   landed beside it.
 * - The title line is stepped over: a manuscript has one title, and splitting it
 *   would make two.
 * - The start and the end of a line put the blocks beside it rather than inside
 *   it, so a paste at the end of a paragraph does not leave an empty paragraph
 *   under the words.
 * - Anywhere else the line is split at the caret, which is what Word does.
 */
function blockPosition(tr: Transform, pos: number): { at: number; to: number } {
  const $pos = tr.doc.resolve(pos)
  if (!$pos.parent.inlineContent) return { at: pos, to: pos }
  const paragraph = tr.doc.type.schema.nodes.paragraph
  if ($pos.parent.type === paragraph && $pos.parent.content.size === 0) {
    return { at: $pos.before(), to: $pos.after() }
  }
  if ($pos.parent.type.name === 'title') return { at: $pos.after($pos.depth), to: $pos.after($pos.depth) }
  if ($pos.parentOffset === 0) return { at: $pos.before($pos.depth), to: $pos.before($pos.depth) }
  if ($pos.parentOffset === $pos.parent.content.size) {
    return { at: $pos.after($pos.depth), to: $pos.after($pos.depth) }
  }
  tr.split(pos)
  // `split` leaves `pos` at the end of the line's first half; the boundary
  // between the halves is the end of that block.
  const $split = tr.doc.resolve(pos)
  const at = $split.parent.inlineContent ? $split.after($split.depth) : pos
  return { at, to: at }
}

/**
 * Puts a block slice at `pos`, returning where its content now ends.
 *
 * Both a paste and a drop of blocks land here, which is the point: the two
 * should not disagree about where a paragraph starts.
 */
function insertBlockSlice(tr: Transform, pos: number, slice: Slice): number {
  const { at, to } = blockPosition(tr, pos)
  tr.replaceWith(at, to, withIds(slice.content, idsIn(tr.doc)))
  return at + slice.content.size
}

/**
 * The prefix a fresh id gets, for the objects a manuscript addresses by id.
 *
 * Nothing in the clipboard carries one: an id is a block's identity *here*, so
 * it is not written to the DOM, and a copied figure, table, equation or
 * footnote arrives with `id: null`. Left null it would print without a number
 * and could not be cross-referenced (`validate` in
 * `shared/writing/schema/json.ts` rejects it), and two footnotes sharing an id
 * would both print the first one's number. So the paste gives it a new one — a
 * copy is a new object, and the object it was copied from stays where it is.
 */
const ID_PREFIX: Record<string, string> = { figure: 'f', table_block: 't', math_display: 'e', footnote: 'fn' }

/** Every id already in `doc`, so a pasted object can never take one of them. */
function idsIn(doc: PMNode): Set<string> {
  const ids = new Set<string>()
  doc.descendants((node) => {
    if (typeof node.attrs.id === 'string' && node.attrs.id) ids.add(node.attrs.id)
    return true
  })
  return ids
}

function withIds(fragment: Fragment, taken: Set<string> = new Set()): Fragment {
  const fresh = (node: PMNode): PMNode => {
    const prefix = ID_PREFIX[node.type.name]
    const id = node.attrs.id
    // A node with an id of its own (a picture dragged within one document)
    // keeps it unless the document already holds that id: a copy must never
    // shadow the object it was copied from.
    const needs = prefix && (id == null || taken.has(String(id)))
    const attrs = needs ? { ...node.attrs, id: uniqueId(prefix, taken) } : node.attrs
    let content = node.content
    if (node.childCount) {
      const children: PMNode[] = []
      node.forEach((child) => children.push(fresh(child)))
      content = Fragment.fromArray(children)
    }
    return attrs === node.attrs && content === node.content
      ? node
      : node.type.create(attrs, content, node.marks)
  }
  const out: PMNode[] = []
  fragment.forEach((node) => out.push(fresh(node)))
  return Fragment.fromArray(out)
}

/** A fresh id that is not one of `taken`, and is remembered as taken. */
function uniqueId(prefix: string, taken: Set<string>): string {
  let id = newId(prefix)
  while (taken.has(id)) id = newId(prefix)
  taken.add(id)
  return id
}

/**
 * The transaction a paste makes when the built-in one would wrap the content.
 *
 * Answers `null` — "let ProseMirror do it" — for a slice of text (the ordinary
 * case, and the one its own machinery gets right) and for a caret that is
 * already at block level (an empty document root, a selected picture).
 */
export function pasteTransaction(
  state: EditorState,
  slice: Slice
): Transaction | null {
  const content = pastedBlocks(slice)
  if (!content) return null
  const { from, to, $from } = state.selection
  const inline = $from.parent.inlineContent
  if (!inline && $from.depth > 0) return null
  const tr = state.tr.delete(from, to)
  const at = insertBlockSlice(tr, from, new Slice(content, 0, 0))
  return tr.setSelection(TextSelection.near(tr.doc.resolve(at), -1)).scrollIntoView()
}

/**
 * The transaction a drop makes: the same insertion, and for a move the source
 * goes in the same transaction so that one ⌘Z puts the words back where they
 * were.
 *
 * Text slices are left to ProseMirror: their insertion point is a text offset,
 * which `prosemirror-view` already works out.
 */
export function dropTransaction(
  state: EditorState,
  slice: Slice,
  pos: number,
  move: boolean
): Transaction | null {
  const content = pastedBlocks(slice)
  if (!content) return null
  const source = state.selection
  if (move) {
    if (source.empty) return null
    // Dropped inside the words being moved: nothing moves, and the default
    // would have inserted a copy of them into themselves.
    if (pos > source.from && pos < source.to) return null
  }
  const tr = state.tr
  if (move) tr.delete(source.from, source.to)
  const at = insertBlockSlice(tr, tr.mapping.map(pos), new Slice(content, 0, 0))
  return tr.setSelection(TextSelection.near(tr.doc.resolve(at), -1)).scrollIntoView()
}

// ---------------------------------------------------------------------------
// Plain text
// ---------------------------------------------------------------------------

/**
 * The paragraphs a plain text paste writes.
 *
 * One paragraph per non-empty line, which is what `⇧⌘V` promises: no marks, no
 * alignment, no list — the words as they are in the clipboard. Empty lines are
 * separators, not empty paragraphs, in the same way the editor's own plain
 * paste treats them.
 */
export function plainTextSlice(text: string, schema: Schema): Slice {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .filter((line) => line.trim().length > 0)
  const paragraphs = lines.map((line) => schema.nodes.paragraph.create(null, schema.text(line)))
  return new Slice(Fragment.fromArray(paragraphs), 0, 0)
}

/** The transaction `⇧⌘V` makes: the words as paragraphs, at the caret. */
export function plainTextTransaction(state: EditorState, text: string): Transaction | null {
  const slice = plainTextSlice(text, state.schema)
  if (!slice.content.size) return null
  const { from, to, $from } = state.selection
  const tr = state.tr.delete(from, to)
  if (!$from.parent.inlineContent) return tr.replaceSelection(slice)
  const at = insertBlockSlice(tr, from, slice)
  return tr.setSelection(TextSelection.near(tr.doc.resolve(at), -1)).scrollIntoView()
}

/**
 * Reads the clipboard's text for `⇧⌘V`.
 *
 * The clipboard is read through the browser's own API rather than a paste
 * event: on macOS the window never sees a paste for `⇧⌘V` (measured — only the
 * three key downs arrive), so there is nothing to read the data from. A refusal
 * (no permission) answers the empty string, and the paste does nothing.
 */
async function clipboardText(): Promise<string> {
  try {
    return await navigator.clipboard.readText()
  } catch {
    return ''
  }
}

// ---------------------------------------------------------------------------
// The plugin
// ---------------------------------------------------------------------------

/**
 * The paste and drop hooks.
 *
 * `handleKeyDown` claims `⇧⌘V` before the editor's keymap, and only that key:
 * every other one returns `false` so the next binding sees it.
 */
export function pastePlugin(): Plugin {
  return new Plugin({
    props: {
      transformPastedHTML: (html: string) => cleanPastedHtml(html),
      handlePaste(view: EditorView, event: ClipboardEvent, slice: Slice) {
        const transaction = pasteTransaction(view.state, slice)
        if (!transaction) return false
        event.preventDefault()
        view.dispatch(transaction.setMeta('paste', true))
        return true
      },
      handleDrop(view: EditorView, event: DragEvent, slice: Slice, move: boolean) {
        // A drag that started on the page is ProseMirror's: its slice opens
        // where the reader's selection did, and only its own drop point knows
        // how to fit that. What this handler adds is the payload dragged in from
        // another application, which arrives as whole blocks and would otherwise
        // be wrapped in a footnote at the pointer.
        if (view.dragging) return false
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        if (pos == null) return false
        const transaction = dropTransaction(view.state, slice, pos, move)
        if (!transaction) return false
        event.preventDefault()
        view.dispatch(transaction)
        return true
      },
      handleKeyDown(view: EditorView, event: KeyboardEvent) {
        if (!event.metaKey || !event.shiftKey || event.altKey || event.ctrlKey) return false
        if (event.key.toLowerCase() !== 'v') return false
        event.preventDefault()
        const target = view
        void clipboardText().then((text) => {
          if (!text || target.isDestroyed) return
          const transaction = plainTextTransaction(target.state, text)
          if (!transaction) return
          target.dispatch(transaction.setMeta('paste', true))
        })
        return true
      }
    }
  })
}

/**
 * Math, from markdown to final HTML.
 *
 * The rendering used to happen inside `rehype-katex`, which writes a string and
 * then parses it back into a tree on every frame of a stream — about half the
 * cost of a frame. Here the rehype step only marks the node with its source, and
 * a memoised component does the KaTeX call once per distinct formula. The output
 * markup is exactly what `rehype-katex` produced, so the CSS, the `data-link`
 * twins and the selection copy keep working.
 */

import katex from 'katex'

interface HNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HNode[]
  value?: string
  position?: { start?: { offset?: number }; end?: { offset?: number } }
}

/**
 * Lets a formula carry `\htmlData{link=x}{…}` and `\htmlClass{t1}{…}`, which is
 * how a term in an equation joins a `data-link` or takes a tone. Nothing else
 * KaTeX marks as untrusted (`\href`, `\url`, `\includegraphics`) is allowed.
 */
export const katexTrust = (context: { command: string }) =>
  context.command === '\\htmlData' || context.command === '\\htmlClass'

/**
 * Models write math as `\[...\]` / `\(...\)` as often as `$$`; remark-math only
 * knows the dollar forms. Code spans keep their backslashes.
 */
const SEGMENT = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/

const DISPLAY_MATH = /\\\[([\s\S]*?)\\\]/g
const INLINE_MATH = /\\\(([\s\S]*?)\\\)/g

export function normalizeMath(source: string) {
  return source
    .split(SEGMENT)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            .replace(DISPLAY_MATH, (_, body: string) => `\n$$\n${body.trim()}\n$$\n`)
            .replace(INLINE_MATH, (_, body: string) => `$${body.trim()}$`)
    )
    .join('')
}

/**
 * Maps offsets in a normalised text back to the text it came from.
 *
 * A replacement has no character-to-character correspondence with what it
 * replaced (`\[x\]` is five characters, `\n$$\nx\n$$\n` is nine), so an offset
 * inside one is clamped to the edge the caller asks for: a span that begins in
 * a replacement begins at its first source character, and one that ends in it
 * ends at its last. Between replacements the mapping is a constant shift.
 */
export interface SourceEdits {
  /** Offset in the normalised text → offset in the source text. */
  toSource(offset: number, edge: 'start' | 'end'): number
}

const IDENTITY_EDITS: SourceEdits = { toSource: (offset) => offset }

/** One run of normalised text that replaced one run of source text. */
interface Edit {
  normStart: number
  normEnd: number
  srcStart: number
  srcEnd: number
}

/**
 * `normalizeMath` for a document, plus the map back to the file.
 *
 * The text is produced by the same two replacements, in the same order, so an
 * answer and a document of the same source render identically. The one
 * difference is an inline formula written inside a display formula
 * (`\[a \(b\) c\]`), which the answer path rewrites and this one leaves
 * alone: it is invalid LaTeX, and keeping the map simple is worth more than
 * reproducing it.
 *
 * `SourceEdits` is what `sourceSpans` needs, so a span written into the DOM can
 * carry the file's own offsets even after remark-math's rewrites.
 */
export function normalizeMathMapped(source: string): { text: string; edits: SourceEdits } {
  const chunks: Chunk[] = []
  let base = 0
  source.split(SEGMENT).forEach((part, index) => {
    // Odd indices are code spans and fences: `normalizeMath` never touches them.
    if (index % 2 === 1) chunks.push(exact(part, base))
    else chunks.push(...normalisePart(part, base))
    base += part.length
  })

  let text = ''
  const edits: Edit[] = []
  for (const chunk of chunks) {
    if (!chunk.exact) {
      edits.push({
        normStart: text.length,
        normEnd: text.length + chunk.text.length,
        srcStart: chunk.srcStart,
        srcEnd: chunk.srcEnd
      })
    }
    text += chunk.text
  }
  return { text, edits: sourceEdits(edits, text.length) }
}

/** A run of text; `exact` runs map to their source range character by character. */
interface Chunk {
  text: string
  srcStart: number
  srcEnd: number
  exact: boolean
}

const exact = (text: string, srcStart: number): Chunk => ({
  text,
  srcStart,
  srcEnd: srcStart + text.length,
  exact: true
})

const replaced = (text: string, srcStart: number, srcEnd: number): Chunk => ({
  text,
  srcStart,
  srcEnd,
  exact: false
})

/** Display formulas first, then inline ones in the text left untouched, as `normalizeMath` does. */
function normalisePart(part: string, base: number): Chunk[] {
  const chunks: Chunk[] = []
  let last = 0
  for (const match of part.matchAll(DISPLAY_MATH)) {
    const at = match.index ?? 0
    if (at > last) chunks.push(exact(part.slice(last, at), base + last))
    chunks.push(replaced(`\n$$\n${(match[1] ?? '').trim()}\n$$\n`, base + at, base + at + match[0].length))
    last = at + match[0].length
  }
  if (last < part.length) chunks.push(exact(part.slice(last), base + last))

  const out: Chunk[] = []
  for (const chunk of chunks) {
    if (!chunk.exact) {
      out.push(chunk)
      continue
    }
    let inner = 0
    for (const match of chunk.text.matchAll(INLINE_MATH)) {
      const at = match.index ?? 0
      if (at > inner) out.push(exact(chunk.text.slice(inner, at), chunk.srcStart + inner))
      out.push(
        replaced(`$${(match[1] ?? '').trim()}$`, chunk.srcStart + at, chunk.srcStart + at + match[0].length)
      )
      inner = at + match[0].length
    }
    if (inner < chunk.text.length) out.push(exact(chunk.text.slice(inner), chunk.srcStart + inner))
  }
  return out
}

/** A binary search over the disjoint, ordered replacements, then a constant shift. */
function sourceEdits(edits: readonly Edit[], length: number): SourceEdits {
  if (edits.length === 0) return IDENTITY_EDITS
  // Shift contributed by the first n replacements: what `toSource` adds to an
  // offset that sits after them. Adjacent replacements never overlap.
  const shiftAfter: number[] = []
  let shift = 0
  for (const edit of edits) {
    shift += edit.srcEnd - edit.srcStart - (edit.normEnd - edit.normStart)
    shiftAfter.push(shift)
  }

  return {
    toSource(offset, edge) {
      const at = Math.max(0, Math.min(Math.floor(offset), length))
      let lo = 0
      let hi = edits.length - 1
      let hit = -1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (edits[mid].normStart <= at) {
          hit = mid
          lo = mid + 1
        } else hi = mid - 1
      }
      if (hit < 0) return at

      const edit = edits[hit]
      if (at >= edit.normEnd) return at + shiftAfter[hit]
      // An offset exactly at the start is outside the replacement for an end
      // edge: the text before it ends where the replacement begins.
      if (edge === 'end' && at <= edit.normStart) return at + (hit > 0 ? shiftAfter[hit - 1] : 0)
      return edge === 'start' ? edit.srcStart : edit.srcEnd
    }
  }
}

/** Strips the `$$`/`$` a model may add around an already-fenced expression. */
export function mathSource(code: string) {
  return code
    .replace(/^\s*\$\$?/, '')
    .replace(/\$\$?\s*$/, '')
    .trim()
}

/** KaTeX calls are pure for these inputs, so the HTML can be kept. */
const CACHE_LIMIT = 400
const cache = new Map<string, string>()

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * `strict: 'ignore'` silences the `\htmlData` "HTML extension is disabled on
 * strict mode" warning the default mode logs; it changes no markup. `trust` is
 * what decides whether the command runs, and that is unchanged.
 */
export function renderMath(tex: string, display: boolean): string {
  const key = `${display ? 'd' : 'i'}${tex}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit

  let html: string
  try {
    html = katex.renderToString(tex, {
      displayMode: display,
      throwOnError: false,
      strict: 'ignore',
      trust: katexTrust
    })
  } catch (error) {
    // KaTeX writes its own error span for a parse error (`throwOnError: false`);
    // this mirrors the markup rehype-katex used when something else went wrong.
    html = `<span class="katex-error" style="color:#cc0000" title="${escapeHtml(
      String(error)
    )}">${escapeHtml(tex)}</span>`
  }

  // The old path parsed KaTeX's HTML into hast, which drops a trailing `;` of an
  // inline style; the same attribute text keeps the DOM identical to before.
  html = html.replace(/(style="[^"]*);"/g, '$1"')

  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string)
  cache.set(key, html)
  return html
}

/** Only tests need this: the cache is keyed by formula text and never stale. */
export function clearMathCache() {
  cache.clear()
}

const classesOf = (node: HNode): string[] => {
  const value = node.properties?.className
  return Array.isArray(value) ? (value as string[]) : []
}

function textOf(node: HNode): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

/**
 * The formula keeps the source position of the node it replaced, so a document
 * can map a selection inside it back to the `$…$` the reader wrote.
 */
function mathNode(tex: string, display: boolean, position?: HNode['position']): HNode {
  return {
    type: 'element',
    tagName: 'math-node',
    properties: display ? { dataTex: tex, dataDisplay: 'true' } : { dataTex: tex },
    children: [],
    ...(position ? { position } : {})
  }
}

/**
 * Replaces the nodes remark-math emits with a `math-node` element carrying the
 * source; `MathNode` in `Markdown.tsx` renders it. Mirrors what rehype-katex
 * visited: `code.language-math` (display when it sits in a `pre` or carries
 * `math-display`, which `displayMath` adds) and any element with a math class.
 */
export function rehypeMath() {
  return (tree: HNode): void => {
    const visit = (parent: HNode) => {
      const children = parent.children
      if (!children) return
      for (let i = 0; i < children.length; i++) {
        const node = children[i]
        if (node.type !== 'element') continue
        // A fenced formula is a `pre` holding a math `code`: the block goes away.
        const code = node.tagName === 'pre' ? (node.children ?? []).find((c) => c.type === 'element') : undefined
        if (code && classesOf(code).includes('language-math')) {
          // `displayMath` builds the `pre` itself for a lone inline formula, and
          // that wrapper has no position of its own; the code inside does.
          children[i] = mathNode(textOf(node), true, node.position ?? code.position)
          continue
        }
        const classes = classesOf(node)
        if (
          classes.includes('language-math') ||
          classes.includes('math-display') ||
          classes.includes('math-inline')
        ) {
          children[i] = mathNode(textOf(node), classes.includes('math-display'), node.position)
          continue
        }
        visit(node)
      }
    }
    visit(tree)
  }
}

/**
 * A small, offset-preserving XML scanner.
 *
 * Why not a DOM: writing Word revisions means splicing bytes into
 * document.xml.  A DOM round-trip re-serialises the whole file, which makes
 * every untouched paragraph drift.  This scanner records where every element
 * starts and ends in the original string, so edits can be done as string
 * concatenation and everything outside the edit stays byte-identical.
 */

export interface XmlElement {
  /** Qualified name as written, e.g. "w:p". */
  tag: string
  /** Local name, e.g. "p". */
  name: string
  prefix: string
  /** Offset of "<". */
  start: number
  /** Offset just after the opening ">" (start of the content). */
  openEnd: number
  /** Offset of "</" for a normal element, or `end` for a self-closing one. */
  closeStart: number
  /** Offset just after the element. */
  end: number
  selfClosing: boolean
  attrs: Record<string, string>
  children: XmlElement[]
  parent: XmlElement | null
}

const NAME = /^[A-Za-z_:][-\w:.]*/

function isNameChar(ch: string): boolean {
  return /[-\w:.]/.test(ch)
}

/** Find the ">" that closes a start tag, ignoring quoted attribute values. */
function findTagEnd(src: string, from: number): number {
  let quote = ''
  for (let i = from; i < src.length; i++) {
    const ch = src[i]
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return i
    }
  }
  return -1
}

function parseAttrs(src: string, from: number, to: number): Record<string, string> {
  const attrs: Record<string, string> = {}
  let i = from
  while (i < to) {
    while (i < to && /\s/.test(src[i])) i++
    if (i >= to) break
    const start = i
    while (i < to && !/[\s=/>]/.test(src[i])) i++
    const name = src.slice(start, i)
    while (i < to && /\s/.test(src[i])) i++
    if (src[i] !== '=') {
      // Not a name=value pair (the '/' of "<w:b/>" lands here). Skip at least
      // one char so the loop always makes progress.
      if (i === start) i++
      continue
    }
    i++
    while (i < to && /\s/.test(src[i])) i++
    const quote = src[i]
    if (quote !== '"' && quote !== "'") {
      const valueStart = i
      while (i < to && !/[\s/>]/.test(src[i])) i++
      attrs[name] = src.slice(valueStart, i)
      continue
    }
    const valueStart = i + 1
    i++
    while (i < to && src[i] !== quote) i++
    attrs[name] = decodeEntities(src, valueStart, i).text
    i++
  }
  return attrs
}

export interface ScannedXml {
  /** Top-level elements, in document order. */
  roots: XmlElement[]
  source: string
}

export function scanXml(source: string): ScannedXml {
  const roots: XmlElement[] = []
  const stack: XmlElement[] = []
  let i = 0
  while (i < source.length) {
    const lt = source.indexOf('<', i)
    if (lt === -1) break
    if (source.startsWith('<!--', lt)) {
      const close = source.indexOf('-->', lt + 4)
      if (close === -1) throw new Error(`unterminated comment at ${lt}`)
      i = close + 3
      continue
    }
    if (source.startsWith('<![CDATA[', lt)) {
      const close = source.indexOf(']]>', lt + 9)
      if (close === -1) throw new Error(`unterminated CDATA at ${lt}`)
      i = close + 3
      continue
    }
    if (source.startsWith('<?', lt)) {
      const close = source.indexOf('?>', lt + 2)
      if (close === -1) throw new Error(`unterminated processing instruction at ${lt}`)
      i = close + 2
      continue
    }
    if (source.startsWith('<!', lt)) {
      const close = source.indexOf('>', lt + 2)
      if (close === -1) throw new Error(`unterminated declaration at ${lt}`)
      i = close + 1
      continue
    }
    if (source[lt + 1] === '/') {
      const close = source.indexOf('>', lt + 2)
      if (close === -1) throw new Error(`unterminated close tag at ${lt}`)
      const tag = source.slice(lt + 2, close).trim()
      const open = stack.pop()
      if (!open) throw new Error(`close tag </${tag}> without open tag at ${lt}`)
      if (open.tag !== tag) throw new Error(`close tag </${tag}> does not match <${open.tag}> at ${lt}`)
      open.closeStart = lt
      open.end = close + 1
      i = close + 1
      continue
    }
    const tagEnd = findTagEnd(source, lt + 1)
    if (tagEnd === -1) throw new Error(`unterminated start tag at ${lt}`)
    const m = NAME.exec(source.slice(lt + 1, tagEnd))
    if (!m) {
      i = tagEnd + 1
      continue
    }
    const tag = m[0]
    const selfClosing = source[tagEnd - 1] === '/'
    const colon = tag.indexOf(':')
    const el: XmlElement = {
      tag,
      name: colon === -1 ? tag : tag.slice(colon + 1),
      prefix: colon === -1 ? '' : tag.slice(0, colon),
      start: lt,
      openEnd: tagEnd + 1,
      closeStart: tagEnd + 1,
      end: tagEnd + 1,
      selfClosing,
      attrs: parseAttrs(source, lt + 1 + tag.length, tagEnd),
      children: [],
      parent: stack.length ? stack[stack.length - 1] : null
    }
    if (el.parent) el.parent.children.push(el)
    else roots.push(el)
    if (selfClosing) {
      el.closeStart = tagEnd + 1
      el.end = tagEnd + 1
    } else {
      stack.push(el)
    }
    i = tagEnd + 1
  }
  if (stack.length) throw new Error(`unclosed element <${stack[stack.length - 1].tag}>`)
  return { roots, source }
}

/** Pre-order walk, including the element itself. */
export function* walk(el: XmlElement): Generator<XmlElement> {
  yield el
  for (const child of el.children) yield* walk(child)
}

export function findAll(el: XmlElement, tag: string, into: XmlElement[] = []): XmlElement[] {
  for (const node of walk(el)) if (node.tag === tag) into.push(node)
  return into
}

export function first(el: XmlElement, tag: string): XmlElement | undefined {
  for (const node of walk(el)) if (node.tag === tag) return node
  return undefined
}

/** Raw character data between the tags, entities not decoded. */
export function rawText(src: string, el: XmlElement): string {
  return el.selfClosing ? '' : src.slice(el.openEnd, el.closeStart)
}

/** Decoded text of an element that only contains character data. */
export function textOf(src: string, el: XmlElement): string {
  return decodeEntities(src, el.openEnd, el.closeStart).text
}

export interface Decoded {
  text: string
  /**
   * `starts[i]` is the source offset where character i begins; the last entry
   * is the end offset.  Lets a writer splice a specific character range of a
   * text node without guessing.
   */
  starts: number[]
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

export function decodeEntities(src: string, start: number, end: number): Decoded {
  let text = ''
  const starts: number[] = []
  let i = start
  while (i < end) {
    const ch = src[i]
    if (ch === '&') {
      const semi = src.indexOf(';', i + 1)
      if (semi !== -1 && semi < end && semi - i <= 12) {
        const body = src.slice(i + 1, semi)
        let decoded: string | null = null
        if (body.startsWith('#x') || body.startsWith('#X')) {
          const code = Number.parseInt(body.slice(2), 16)
          if (Number.isFinite(code)) decoded = String.fromCodePoint(code)
        } else if (body.startsWith('#')) {
          const code = Number.parseInt(body.slice(1), 10)
          if (Number.isFinite(code)) decoded = String.fromCodePoint(code)
        } else if (Object.prototype.hasOwnProperty.call(ENTITIES, body)) {
          decoded = ENTITIES[body]
        }
        if (decoded !== null) {
          starts.push(i)
          text += decoded
          i = semi + 1
          continue
        }
      }
    }
    starts.push(i)
    text += ch
    i++
  }
  starts.push(end)
  return { text, starts }
}

export function escapeXmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function escapeXmlAttr(text: string): string {
  return escapeXmlText(text).replace(/"/g, '&quot;')
}

/** Offset of the closing "</" of the root element that contains `el`. */
export function rootCloseStart(root: XmlElement): number {
  return root.closeStart
}

export { isNameChar }

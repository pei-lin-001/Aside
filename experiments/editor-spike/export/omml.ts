/**
 * OMML fixups for mathml2omml's output.
 *
 * MathML puts a big operator's operand *after* it:
 *
 *     <msubsup><mo>∫</mo><mn>0</mn><mi>∞</mi></msubsup> <mi>e</mi> ...
 *
 * OMML nests it *inside* (`<m:nary>…<m:e>operand</m:e></m:nary>`). mathml2omml
 * 0.5.0 emits `<m:e/>` and leaves the operand as the next sibling, which Word
 * and LibreOffice both render as a placeholder box — the equation still reads
 * "∫ □ e^{-x²} dx". This pass moves the operand in, and is the only place the
 * spike rewrites OMML.
 *
 * Done on a parsed tree rather than with regexes: the operand can be any
 * element (a fraction, a parenthesis group, another n-ary operator), and
 * finding "the next sibling element" needs nesting awareness.
 */

export interface XmlNode {
  tag: string
  attrs: string
  children: Array<XmlNode | string>
  selfClosing: boolean
}

const TOKEN = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*"[^"]*")*)\s*(\/?)>|([^<]+)/g

/** A deliberately small XML reader: enough for the flat, attribute-simple OMML. */
export function parseXml(source: string): XmlNode {
  const root: XmlNode = { tag: '#root', attrs: '', children: [], selfClosing: false }
  const stack: XmlNode[] = [root]
  TOKEN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN.exec(source))) {
    const [, closing, tag, attrs, selfClosing, text] = match
    if (text !== undefined) {
      if (text.trim()) stack[stack.length - 1].children.push(decodeXml(text))
      continue
    }
    if (closing) {
      if (stack.length > 1) stack.pop()
      continue
    }
    const node: XmlNode = { tag, attrs: attrs ?? '', children: [], selfClosing: selfClosing === '/' }
    stack[stack.length - 1].children.push(node)
    if (!node.selfClosing) stack.push(node)
  }
  return root
}

export function serializeXml(node: XmlNode | string): string {
  // The root is a node, but a child may be a bare string, so the string check
  // has to come first for the recursive call to type-check.
  if (typeof node === 'string') return escapeXml(node)
  if (node.tag === '#root') return node.children.map(serializeXml).join('')
  const attrs = node.attrs ? ` ${node.attrs.trim()}` : ''
  if (node.selfClosing) return `<${node.tag}${attrs}/>`
  const inner = node.children.map((child) => (typeof child === 'string' ? escapeXml(child) : serializeXml(child))).join('')
  return `<${node.tag}${attrs}>${inner}</${node.tag}>`
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** Elements an n-ary operand can be: anything that renders as one expression. */
const OPERAND_TAGS = new Set([
  'm:r',
  'm:f',
  'm:sSup',
  'm:sSub',
  'm:sSubSup',
  'm:sPre',
  'm:rad',
  'm:d',
  'm:nary',
  'm:func',
  'm:acc',
  'm:bar',
  'm:groupChr',
  'm:box',
  'm:borderBox',
  'm:e',
  'm:limLow',
  'm:limUpp',
  'm:eqArr',
  'm:m'
])

/**
 * Moves a big operator's operand into its empty `<m:e>`.
 *
 * Walks children in order; when a `<m:nary>` (or `<m:func>`) has an empty
 * `<m:e/>` and a following sibling is a complete expression, that sibling is
 * removed from the parent and placed inside.
 */
export function fillOperands(root: XmlNode): number {
  let filled = 0
  const visit = (node: XmlNode): void => {
    for (let i = 0; i < node.children.length; i += 1) {
      const child = node.children[i]
      if (typeof child === 'string') continue
      if (child.tag !== 'm:nary' && child.tag !== 'm:func') {
        visit(child)
        continue
      }
      const operand = child.children.find(
        (inner): inner is XmlNode => typeof inner !== 'string' && inner.tag === 'm:e'
      )
      const isEmpty = operand && (operand.children.length === 0 || (operand.children.length === 1 && typeof operand.children[0] === 'string' && !operand.children[0].trim()))
      if (!isEmpty) continue
      // The operand is the next sibling element, if it is one complete expression.
      let next = i + 1
      while (next < node.children.length && typeof node.children[next] === 'string') next += 1
      const candidate = node.children[next]
      if (!candidate || typeof candidate === 'string' || !OPERAND_TAGS.has(candidate.tag)) continue
      // A self-closing `<m:e/>` has to become a real element, or the operand
      // is written into a node that still serializes as empty.
      operand.selfClosing = false
      operand.children = [candidate]
      node.children.splice(next, 1)
      filled += 1
      // The moved subtree may itself contain n-ary operators whose operands are
      // still outside; visiting it now fixes them in place.
      visit(candidate)
    }
  }
  visit(root)
  return filled
}

/** `<m:oMath>…</m:oMath>` with every big operator's operand put back inside. */
export function fixOmml(omml: string): string {
  const tree = parseXml(omml)
  const filled = fillOperands(tree)
  return filled ? serializeXml(tree) : omml
}

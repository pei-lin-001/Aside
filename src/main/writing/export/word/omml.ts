/**
 * LaTeX → OMML, and the fixups mathml2omml's output needs.
 *
 * The chain is the one the spike settled on: temml renders the same LaTeX the
 * editor previews into *presentation* MathML, mathml2omml turns that into
 * Office Math. Word then treats the result as a native equation the author can
 * keep editing, which is the fidelity bar in docs/plan/writing.md.
 *
 * Deliberately free of `docx`: the conversion is a string in, string out, so
 * it can be tested without building a package, and the Word writer wraps the
 * string in `ImportedXmlComponent` itself.
 */
import { mml2omml } from 'mathml2omml'
import temml from 'temml'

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

/**
 * Elements an n-ary operand can be: anything that renders as one expression.
 * A big operator followed by plain text (`\sum x`) has to move that text's run
 * in as well, or Word draws the operand as an empty box.
 */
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
 * MathML puts the operand *after* the operator (`<msubsup><mo>∫</mo>…</msubsup>
 * <mi>e</mi>`); OMML nests it *inside* (`<m:nary>…<m:e>e</m:e></m:nary>`).
 * mathml2omml 0.5.0 emits `<m:e/>` and leaves the operand as the next sibling,
 * which Word and LibreOffice both render as a placeholder box — the equation
 * still reads "∫ □ e^{-x²} dx". This pass is the only place the exporter
 * rewrites OMML, and the reason it runs on a parsed tree rather than with
 * regexes: the operand can be any element, and "the next sibling element"
 * needs nesting awareness.
 */
export function fillOperands(root: XmlNode): number {
  let filled = 0
  const visit = (node: XmlNode): void => {
    // Fix nested subtrees first: an operand may itself hold a big operator.
    for (const child of node.children) if (typeof child !== 'string') visit(child)
    // Then fill this level right to left. In `\sum\sum x` the inner sum has to
    // take `x` before the outer sum takes the inner one; left to right, the
    // outer sum would swallow the still-empty inner one and `x` would be left
    // outside the whole nest.
    for (let i = node.children.length - 1; i >= 0; i -= 1) {
      const child = node.children[i]
      if (typeof child === 'string' || (child.tag !== 'm:nary' && child.tag !== 'm:func')) continue
      const operand = child.children.find((inner): inner is XmlNode => typeof inner !== 'string' && inner.tag === 'm:e')
      const isEmpty =
        operand &&
        (operand.children.length === 0 ||
          (operand.children.length === 1 && typeof operand.children[0] === 'string' && !operand.children[0].trim()))
      if (!isEmpty) continue
      // The operand is the next sibling element, if it is one complete expression.
      let next = i + 1
      while (next < node.children.length && typeof node.children[next] === 'string') next += 1
      const candidate = node.children[next]
      if (!candidate || typeof candidate === 'string' || !OPERAND_TAGS.has(candidate.tag)) continue
      // A self-closing `<m:e/>` has to become a real element, or the operand is
      // written into a node that still serializes as empty.
      operand.selfClosing = false
      operand.children = [candidate]
      node.children.splice(next, 1)
      filled += 1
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

/**
 * `mpadded` is a MathML layout hint mathml2omml 0.5.0 does not know: it warns
 * ("Type not supported: mpadded") for every temml `\mathrm{…}` or stretchy
 * delimiter. The element only carries spacing, and its children are kept by
 * the converter anyway, so it is replaced with an equivalent `mrow` before the
 * conversion. Done on the tag only: attributes such as `lspace` have no OMML
 * counterpart.
 */
export function stripMpadded(mathml: string): string {
  // Rename the tag only: attributes and the self-closing slash stay, so the
  // result is still well-formed MathML.
  return mathml.replace(/<(\/?)(mpadded)(?=[\s/>])/g, '<$1mrow')
}

/**
 * LaTeX → OMML, or null when the source is not something temml can parse.
 *
 * Returning null rather than throwing is what lets the writer keep the LaTeX
 * visible in the document and report "N 条公式未能转换" instead of failing the
 * whole export for one malformed formula.
 */
export function latexToOmml(latex: string): string | null {
  try {
    const mathml = stripMpadded(temml.renderToString(latex, { throwOnError: true, displayMode: false }))
    return fixOmml(mml2omml(mathml))
  } catch {
    return null
  }
}

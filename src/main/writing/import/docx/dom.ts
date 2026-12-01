/**
 * Small DOM helpers for reading .docx parts.
 *
 * Unlike the write-back spike, the importer never has to preserve byte offsets:
 * it turns a package into a fresh manuscript, so a real DOM is the right tool.
 * `@xmldom/xmldom` is used because it is already a dependency of the PDF reader
 * and needs no network install.
 *
 * Elements are matched by namespace + local name, never by prefix: Word always
 * writes `w:`/`m:`/`a:` today, but strict OOXML only fixes the namespaces.
 */
import { DOMParser, type Document as XmlDocument, type Element as XmlElement, type Node as XmlNode } from '@xmldom/xmldom'

export const NS = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  m: 'http://schemas.openxmlformats.org/officeDocument/2006/math',
  rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
  docRel: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
  v: 'urn:schemas-microsoft-com:vml',
  mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006'
} as const

export type El = XmlElement
export type XmlDoc = XmlDocument

/**
 * Parse one XML part. A part that does not parse is the whole import's
 * failure: a half-read manuscript silently loses content, which is worse than
 * telling the reader the file is broken.
 */
export function parseXml(xml: string, part: string): XmlDocument {
  let fatal = ''
  const parser = new DOMParser({
    onError: (level, message) => {
      if (level === 'fatalError') fatal ||= message
    }
  })
  try {
    const document = parser.parseFromString(xml, 'application/xml')
    if (fatal) throw new Error(fatal)
    return document
  } catch (error) {
    throw new Error(`无法读取 .docx：${part} 不是完整的 XML（${(error as Error).message}）`)
  }
}

function isElement(node: XmlNode | null): node is El {
  return Boolean(node) && node!.nodeType === 1
}

export function elementChildren(el: XmlNode | null): El[] {
  const out: El[] = []
  if (!el) return out
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const child = el.childNodes.item(i)
    if (isElement(child)) out.push(child)
  }
  return out
}

/** Direct children with the given namespace and local name. */
export function kids(el: El | null, ns: string, local: string): El[] {
  return elementChildren(el).filter((child) => child.localName === local && (!child.namespaceURI || child.namespaceURI === ns))
}

export function kid(el: El | null | undefined, ns: string, local: string): El | null {
  return kids(el ?? null, ns, local)[0] ?? null
}

/** All descendants with the given local name, in document order (including `el`). */
export function descendants(el: El, ns: string, local: string, out: El[] = []): El[] {
  if (el.localName === local && (!el.namespaceURI || el.namespaceURI === ns)) out.push(el)
  for (const child of elementChildren(el)) descendants(child, ns, local, out)
  return out
}

/** Attribute by namespace + local name, falling back to the prefixed spelling. */
export function attr(el: El | null, ns: string, local: string, prefix = 'w'): string | null {
  if (!el) return null
  return el.getAttributeNS(ns, local) ?? el.getAttribute(`${prefix}:${local}`) ?? el.getAttribute(local)
}

export function wAttr(el: El | null, local: string): string | null {
  return attr(el, NS.w, local)
}

export function wVal(el: El | null): string | null {
  return wAttr(el, 'val')
}

export function mVal(el: El | null): string | null {
  return attr(el, NS.m, 'val', 'm')
}

/** True when an OOXML on/off element is on: absent `val`, or val not 0/false/off. */
export function onOff(el: El | null): boolean {
  if (!el) return false
  const value = wVal(el)
  return value === null || !['0', 'false', 'off'].includes(value)
}

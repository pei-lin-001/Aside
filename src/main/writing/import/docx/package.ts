/**
 * Reading a .docx package: the zip, its XML parts and the relationships that
 * connect `r:embed` / `r:id` ids to media parts.
 */
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { elementChildren, parseXml, type XmlDoc } from './dom.ts'

export interface Package {
  /** Part name -> bytes, as fflate unzipped it. */
  entries: Map<string, Uint8Array>
}

export function readPackage(data: Uint8Array): Package {
  let unzipped: Record<string, Uint8Array>
  try {
    unzipped = unzipSync(data)
  } catch {
    throw new Error('无法读取这个 .docx 文件：它不是有效的 Word 文档（可能是 .doc 改的后缀，或已损坏）。')
  }
  const entries = new Map<string, Uint8Array>()
  for (const name of Object.keys(unzipped)) entries.set(name, unzipped[name])
  if (!entries.has('word/document.xml')) {
    throw new Error('无法读取这个 .docx 文件：压缩包里没有正文（word/document.xml）。')
  }
  return { entries }
}

export function partBytes(pkg: Package, name: string): Uint8Array | null {
  return pkg.entries.get(name) ?? null
}

export function partText(pkg: Package, name: string): string | null {
  const bytes = pkg.entries.get(name)
  return bytes ? strFromU8(bytes) : null
}

export function partXml(pkg: Package, name: string): XmlDoc | null {
  const text = partText(pkg, name)
  return text === null ? null : parseXml(text, name)
}

export interface Relationship {
  type: string
  /** Part name for internal targets, URL for external ones. */
  target: string
  external: boolean
}

/** The `_rels` part that belongs to `part`, e.g. word/_rels/document.xml.rels. */
export function relsPartFor(part: string): string {
  const dir = posix.dirname(part)
  const base = posix.basename(part)
  return `${dir === '.' ? '' : `${dir}/`}_rels/${base}.rels`
}

/** Relationship id -> target, from the part's own `.rels`. */
export function readRelationships(pkg: Package, part: string): Map<string, Relationship> {
  const map = new Map<string, Relationship>()
  const xml = partXml(pkg, relsPartFor(part))
  if (!xml) return map
  const root = xml.documentElement
  if (!root) return map
  for (const rel of elementChildren(root)) {
    if (rel.localName !== 'Relationship') continue
    const id = rel.getAttribute('Id')
    const target = rel.getAttribute('Target')
    if (!id || !target) continue
    const external = (rel.getAttribute('TargetMode') ?? '').toLowerCase() === 'external'
    map.set(id, { type: rel.getAttribute('Type') ?? '', target, external })
  }
  return map
}

/** Resolve a relationship target against the folder of the part that owns it. */
export function resolvePart(part: string, target: string): string {
  const clean = target.replace(/^\/+/, '')
  return posix.normalize(posix.join(posix.dirname(part), clean))
}

export interface MediaFile {
  bytes: Uint8Array
  /** Lower-case extension without the dot, best-effort. */
  ext: string
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'svg', 'webp', 'tif', 'tiff', 'emf', 'wmf'])

/**
 * The image bytes an `r:embed` / `r:id` points at. External links and
 * embedded objects are refused here; the caller decides whether to warn.
 */
export function readMedia(pkg: Package, rels: Map<string, Relationship>, id: string, ownerPart: string): MediaFile | null {
  const rel = rels.get(id)
  if (!rel || rel.external) return null
  if (rel.type && !rel.type.endsWith('/image')) return null
  const part = resolvePart(ownerPart, rel.target)
  const bytes = pkg.entries.get(part)
  if (!bytes) return null
  const ext = (part.split('.').pop() ?? '').toLowerCase()
  return { bytes, ext: IMAGE_EXTENSIONS.has(ext) ? ext : '' }
}

export function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

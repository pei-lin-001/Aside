/**
 * Images: relationship id -> data URI.
 *
 * The reading view is HTML, so figures are inlined.  Only images are
 * extracted; anything else (embedded objects, charts) is shown as a marker
 * because it would need a renderer of its own.
 */
import { strFromU8 } from './deps.ts'
import { readText, type DocxPackage } from './docxZip.ts'
import { scanXml } from './xmlScan.ts'

export type MediaMap = Map<string, string>

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  tif: 'image/tiff',
  tiff: 'image/tiff'
}

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

/** r:embed id -> data URI for every image reachable from document.xml. */
export function collectMedia(pkg: DocxPackage): MediaMap {
  const map: MediaMap = new Map()
  const rels = readText(pkg, 'word/_rels/document.xml.rels')
  if (!rels) return map
  const { roots } = scanXml(rels)
  const relationships = roots.flatMap((r) => r.children.filter((c) => c.tag === 'Relationship'))
  for (const rel of relationships) {
    if (!/\/image$/.test(rel.attrs.Type ?? '')) continue
    const id = rel.attrs.Id
    const target = rel.attrs.Target
    if (!id || !target) continue
    const part = target.startsWith('/') ? target.slice(1) : `word/${target.replace(/^\.\//, '')}`
    const bytes = pkg.entries.get(part)
    if (!bytes) continue
    const ext = part.split('.').pop()?.toLowerCase() ?? ''
    const mime = MIME[ext]
    if (!mime) continue
    map.set(id, `data:${mime};base64,${base64(bytes)}`)
  }
  return map
}

/** Plain text of a part, for callers that only need XML strings. */
export function partText(pkg: DocxPackage, name: string): string | null {
  const bytes = pkg.entries.get(name)
  return bytes ? strFromU8(bytes) : null
}

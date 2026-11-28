import { open } from 'node:fs/promises'

/**
 * What a project file is, before anything is decoded or sent to the window.
 *
 * Classification is by name and a little magic: a `.pdf` or a `%PDF-` header is
 * a PDF even when its name lies, an image is one of the six types this view
 * can show, and everything else goes to the text reader, which still has the
 * final say (`不是文本文件` for a binary that is neither). The limits live here
 * so `doc:read` and its tests cannot disagree about them.
 */

/** Bigger than this is not a paper to read in this window. */
export const MAX_PDF_BYTES = 512 * 1024 * 1024
/** An image is shown, not parsed page by page; its own ceiling is lower. */
export const MAX_IMAGE_BYTES = 64 * 1024 * 1024
/** The renderer refuses to decode an image with more pixels than this. */
export const MAX_IMAGE_PIXELS = 80_000_000

export const PDF_MIME = 'application/pdf'

/** Enough of a big file to see a signature, and cheap to read. */
export const SNIFF_BYTES = 8 * 1024

export type BinaryKind = 'pdf' | 'image'

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml'
}

/** The extension without its dot, lowercased; '' when the name has none. */
function extensionOf(path: string): string {
  const name = String(path ?? '').slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  // A leading dot starts a hidden name, not an extension.
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-

function hasPdfMagic(head: Uint8Array): boolean {
  if (!head || head.length < PDF_MAGIC.length) return false
  return PDF_MAGIC.every((byte, index) => head[index] === byte)
}

/**
 * `pdf`, `image`, or undefined for "let the text reader decide". The name is
 * checked first because an image has no cheap magic that is worth a second
 * branch; a PDF may be named anything but still starts with `%PDF-`.
 */
export function binaryKindOf(path: string, head: Uint8Array): BinaryKind | undefined {
  const extension = extensionOf(path)
  if (extension === 'pdf' || hasPdfMagic(head)) return 'pdf'
  if (IMAGE_MIME[extension]) return 'image'
  return undefined
}

/** The MIME a token records; a PDF by magic alone is still a PDF. */
export function mimeOf(kind: BinaryKind, path: string): string {
  if (kind === 'pdf') return PDF_MIME
  return IMAGE_MIME[extensionOf(path)] ?? 'application/octet-stream'
}

export function maxBytesOf(kind: BinaryKind): number {
  return kind === 'pdf' ? MAX_PDF_BYTES : MAX_IMAGE_BYTES
}

/** One sentence for both kinds: the reader cannot make the file smaller. */
export const TOO_LARGE = '文件太大，换个小一点的'

/** The opening bytes of a file, read through a handle so big files stay cheap. */
export async function readHead(full: string, bytes = SNIFF_BYTES): Promise<Uint8Array> {
  const handle = await open(full, 'r')
  try {
    const chunk = Buffer.alloc(bytes)
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, 0)
    return chunk.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

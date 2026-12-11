/**
 * Images for the Word export: read the bytes from the manuscript folder, learn
 * the real pixel size from the file itself, and scale to the text column.
 *
 * The manuscript stores a display width but no pixel data, and the stored
 * width can be absent (0) or wrong. Both exporters and the acceptance check
 * need the *natural* size, so it is read from the image header rather than
 * trusted from the attributes: PNG, JPEG, GIF and BMP are the formats Word's
 * own `drawing` supports, and those are the four the sniffer knows.
 */
import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'

export type ImageKind = 'png' | 'jpg' | 'gif' | 'bmp'

export interface LoadedImage {
  data: Uint8Array
  kind: ImageKind
  /** Natural size in pixels. */
  width: number
  height: number
}

export interface ImagePlacement {
  /** Display size in CSS pixels at 96 dpi — what `docx` takes. */
  width: number
  height: number
}

/**
 * Read one manuscript image.
 *
 * `src` is relative to the draft folder (`assets/x.png`), while the caller
 * hands us the `assets/` folder itself, so the prefix is dropped. Anything
 * that resolves outside `assetsDir` is refused rather than read: a manuscript
 * file is user data, and `../..` in it must not become a file read.
 */
export function loadImage(assetsDir: string, src: string): LoadedImage | null {
  let path: string
  try {
    const root = resolve(assetsDir)
    const relative = src.replace(/^\.?[\\/]?(assets[\\/])?/, '')
    path = resolve(root, relative)
    if (path !== root && !path.startsWith(root + sep)) return null
    const data = new Uint8Array(readFileSync(path))
    const kind = imageKind(data)
    const size = kind ? imageSize(data, kind) : null
    if (!kind || !size) return null
    return { data, kind, width: size.width, height: size.height }
  } catch {
    return null
  }
}

/** Format by magic bytes, not by extension: the attribute can lie, the file cannot. */
export function imageKind(data: Uint8Array): ImageKind | null {
  if (data.length > 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'png'
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg'
  if (data.length > 6 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) return 'gif'
  if (data.length > 26 && data[0] === 0x42 && data[1] === 0x4d) return 'bmp'
  return null
}

export function imageSize(data: Uint8Array, kind: ImageKind = imageKind(data) ?? 'png'): { width: number; height: number } | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  try {
    if (kind === 'png') {
      // IHDR is the first chunk: length (4) + type (4) + width (4) + height (4).
      if (data.length < 24) return null
      return { width: view.getUint32(16), height: view.getUint32(20) }
    }
    if (kind === 'gif') {
      if (data.length < 10) return null
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) }
    }
    if (kind === 'bmp') {
      if (data.length < 26) return null
      return { width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)) }
    }
    return jpegSize(data)
  } catch {
    return null
  }
}

/**
 * JPEG has no fixed header: walk the segments to the first frame header
 * (SOF0–SOF15 except the three markers that are not frame headers).
 */
function jpegSize(data: Uint8Array): { width: number; height: number } | null {
  let offset = 2
  while (offset + 8 < data.length) {
    if (data[offset] !== 0xff) {
      offset += 1
      continue
    }
    const marker = data[offset + 1]
    if (marker === 0xff) {
      offset += 1
      continue
    }
    // Standalone markers carry no length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2
      continue
    }
    const length = (data[offset + 2] << 8) | data[offset + 3]
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isFrame) {
      const height = (data[offset + 5] << 8) | data[offset + 6]
      const width = (data[offset + 7] << 8) | data[offset + 8]
      if (!width || !height) return null
      return { width, height }
    }
    offset += 2 + length
  }
  return null
}

export interface FitOptions {
  naturalWidth: number
  naturalHeight: number
  /** Width the author chose in the editor, in CSS pixels; 0 means "natural size". */
  requestedWidth?: number
  /** Usable text width, in CSS pixels at 96 dpi. */
  maxWidth: number
  /** Usable text height; a picture may not be taller than its page. */
  maxHeight?: number
}

/**
 * Scale a picture into the text column at its own aspect ratio.
 *
 * The stored width is what the author saw in the editor, so it wins when it is
 * present; the ratio always comes from the file's real pixels, because a
 * resized-in-editor width with the original height attribute would stretch.
 */
export function fitImage(options: FitOptions): ImagePlacement {
  const naturalWidth = Math.max(1, Math.round(options.naturalWidth))
  const naturalHeight = Math.max(1, Math.round(options.naturalHeight))
  const requested = options.requestedWidth && options.requestedWidth > 0 ? options.requestedWidth : naturalWidth
  let width = Math.max(1, Math.min(requested, options.maxWidth))
  let height = Math.max(1, Math.round((width * naturalHeight) / naturalWidth))
  const maxHeight = options.maxHeight
  if (maxHeight && height > maxHeight) {
    height = maxHeight
    width = Math.max(1, Math.round((height * naturalWidth) / naturalHeight))
  }
  return { width, height }
}

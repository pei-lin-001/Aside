import { TextDecoder } from 'node:util'

/**
 * Text encodings the file tools can read and write back. Detection is by
 * content, never by file name: a BOM says UTF-8/UTF-16, valid UTF-8 is UTF-8,
 * and anything else without NULs that decodes cleanly as GB18030 is Chinese
 * legacy text. New files are always UTF-8.
 */
export type TextEncoding = 'utf-8' | 'utf-8-bom' | 'gb18030' | 'utf-16le' | 'utf-16be'

export interface DecodedText {
  text: string
  encoding: TextEncoding
}

/** How the encoding is named to the reader and the model. */
export const ENCODING_LABEL: Record<TextEncoding, string> = {
  'utf-8': 'UTF-8',
  'utf-8-bom': 'UTF-8 BOM',
  gb18030: 'GB18030',
  'utf-16le': 'UTF-16 LE',
  'utf-16be': 'UTF-16 BE'
}

const utf8 = new TextDecoder('utf-8', { fatal: true })
const utf16le = new TextDecoder('utf-16le', { fatal: true })
const utf16be = new TextDecoder('utf-16be', { fatal: true })
const gb18030 = new TextDecoder('gb18030', { fatal: true })

function decode(decoder: TextDecoder, bytes: Uint8Array): string | null {
  try {
    return decoder.decode(bytes)
  } catch {
    return null
  }
}

/** The decoded text and its encoding, or null when this is not text at all. */
export function decodeBytes(raw: Buffer): DecodedText | null {
  if (!raw.length) return { text: '', encoding: 'utf-8' }
  if (raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
    const text = decode(utf8, raw.subarray(3))
    return text === null ? null : { text, encoding: 'utf-8-bom' }
  }
  if (raw[0] === 0xff && raw[1] === 0xfe) {
    const text = decode(utf16le, raw.subarray(2))
    return text === null ? null : { text, encoding: 'utf-16le' }
  }
  if (raw[0] === 0xfe && raw[1] === 0xff) {
    const text = decode(utf16be, raw.subarray(2))
    return text === null ? null : { text, encoding: 'utf-16be' }
  }
  // A NUL means binary: valid UTF-8 accepts it, and BOM-marked UTF-16 was
  // already handled above. GB18030 text never needs one either.
  if (raw.includes(0)) return null
  const plain = decode(utf8, raw)
  if (plain !== null) return { text: plain, encoding: 'utf-8' }
  const legacy = decode(gb18030, raw)
  return legacy === null ? null : { text: legacy, encoding: 'gb18030' }
}

/**
 * GB18030's two-byte area is GBK; Node has a decoder but no encoder. Building
 * the reverse table once (~10 ms) is enough for writing legacy files back. The
 * four-byte area is deliberately not supported: characters there are rare, and
 * refusing them with a clear message is better than guessing a mapping that
 * may differ between GB18030 revisions.
 */
let gbk: Map<string, number> | null = null

function gbkTable(): Map<string, number> {
  if (gbk) return gbk
  const table = new Map<string, number>()
  // The one non-ASCII single byte in the range: cheaper to seed than to make
  // every euro sign fail the round-trip check later.
  table.set('€', 0x80)
  for (let lead = 0x81; lead <= 0xfe; lead += 1) {
    for (let trail = 0x40; trail <= 0xfe; trail += 1) {
      if (trail === 0x7f) continue
      const text = decode(gb18030, Uint8Array.of(lead, trail))
      // The first byte pair wins (U+3000 has two spellings); a file using the
      // other spelling is caught by the lossless round-trip check before writing.
      if (text && text.length === 1 && !table.has(text)) table.set(text, (lead << 8) | trail)
    }
  }
  gbk = table
  return table
}

function encodeGb18030(text: string): Buffer {
  const table = gbkTable()
  const bytes: number[] = []
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code < 0x80) {
      bytes.push(code)
      continue
    }
    const pair = table.get(char)
    if (pair === undefined)
      throw new Error(
        `GB18030 两字节区里没有字符「${char}」（U+${code.toString(16).toUpperCase()}）`
      )
    if (pair <= 0xff) bytes.push(pair)
    else bytes.push(pair >> 8, pair & 0xff)
  }
  return Buffer.from(bytes)
}

export function encodeText(text: string, encoding: TextEncoding): Buffer {
  switch (encoding) {
    case 'utf-8':
      return Buffer.from(text, 'utf8')
    case 'utf-8-bom':
      return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')])
    case 'utf-16le':
      return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
    case 'utf-16be': {
      const little = Buffer.from(text, 'utf16le')
      const big = Buffer.alloc(little.length)
      for (let at = 0; at < little.length; at += 2) {
        big[at] = little[at + 1]
        big[at + 1] = little[at]
      }
      return Buffer.concat([Buffer.from([0xfe, 0xff]), big])
    }
    case 'gb18030':
      return encodeGb18030(text)
  }
}

/**
 * True when the text can be written back as exactly these bytes. An edit keeps
 * every byte it does not touch, so a file whose encoding would change on a
 * round trip (four-byte GB18030 characters, a duplicated mapping) must not be
 * edited silently.
 */
export function isLossless(text: string, raw: Buffer, encoding: TextEncoding): boolean {
  try {
    return encodeText(text, encoding).equals(raw)
  } catch {
    return false
  }
}

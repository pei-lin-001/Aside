/**
 * Sample images are generated, not committed: a 2×1 pixel PNG per manuscript
 * asset. The exporters only need a real decodable image of the right size, and
 * generating them keeps the repository free of binary blobs that nobody can
 * diff. `width`/`height` in the manuscript JSON is what the layout uses.
 */
import { deflateSync } from 'node:zlib'

export interface SampleImage {
  data: Uint8Array
  width: number
  height: number
}

const cache = new Map<string, SampleImage>()

/** CRC-32, needed to write a valid PNG chunk. */
function crc32(bytes: Uint8Array): number {
  let table = crcTable
  if (!table) {
    table = new Int32Array(256)
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c
    }
    crcTable = table
  }
  let crc = -1
  for (const byte of bytes) crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xff]
  return (crc ^ -1) >>> 0
}
let crcTable: Int32Array | null = null

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, body.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(body, 8)
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)))
  return out
}

/**
 * A PNG with a diagonal gradient and a border. Deterministic per `seed`, so
 * screenshots of two exports can be compared.
 */
export function makeSampleImage(seed: string, width = 480, height = 200): SampleImage | null {
  if (!/\.(png)$/i.test(seed)) return null
  const key = `${seed}:${width}x${height}`
  const hit = cache.get(key)
  if (hit) return hit

  const raw = new Uint8Array(height * (1 + width * 3))
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const r0 = 40 + (h % 60)
  const g0 = 70 + ((h >> 8) % 60)
  const b0 = 90 + ((h >> 16) % 60)
  let offset = 0
  for (let y = 0; y < height; y += 1) {
    raw[offset] = 0
    offset += 1
    for (let x = 0; x < width; x += 1) {
      const t = (x / width + y / height) / 2
      const border = x < 3 || y < 3 || x >= width - 3 || y >= height - 3
      raw[offset] = border ? 210 : Math.round(r0 + t * (235 - r0))
      raw[offset + 1] = border ? 210 : Math.round(g0 + t * (235 - g0))
      raw[offset + 2] = border ? 215 : Math.round(b0 + t * (235 - b0))
      offset += 3
    }
  }
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 8 // bit depth
  header[9] = 2 // truecolour
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array())
  ]
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const data = new Uint8Array(total)
  let at = 0
  for (const part of parts) {
    data.set(part, at)
    at += part.length
  }
  const image = { data, width, height }
  cache.set(key, image)
  return image
}

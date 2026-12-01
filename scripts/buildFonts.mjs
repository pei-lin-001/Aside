#!/usr/bin/env node
/**
 * Builds the fonts the PDF export ships with: `resources/fonts/*`.
 *
 * Typst reads TrueType/OpenType but not WOFF, and the app must not depend on
 * macOS's Songti/Heiti (they cannot be redistributed). The Chinese faces are
 * therefore converted from the WOFF files `@fontsource/noto-serif-sc` and
 * `@fontsource/noto-sans-sc` already install: a WOFF is a table directory plus
 * the same tables, each zlib-compressed, so converting is decoding — no
 * rendering, no subsetting, no glyph is touched.
 *
 * What it does per face:
 *   1. rebuild a plain sfnt (the format Typst loads) from the WOFF tables;
 *   2. rewrite the `name` table. The fontsource Chinese subsets carry the
 *      variable font's default instance name on every weight ("Noto Serif SC
 *      ExtraLight" for all of 200–900), so the family would read wrong in the
 *      exported PDF's metadata and the weight would look like a bug. Noto's
 *      OFL declares no Reserved Font Names, so the family is reset;
 *   3. copy the Latin serif (Libertinus Serif, OFL) as-is;
 *   4. write the licence texts next to the fonts.
 *
 * The decoder is deliberately strict: a table that does not inflate to its
 * declared length aborts the build, because a silently broken font produces
 * tofu pages rather than an error.
 *
 * Usage: node scripts/buildFonts.mjs
 *   FONTS_SOURCE_DIR  another node_modules root (defaults to the project's)
 *   FONTS_LATIN_DIR   a folder with LibertinusSerif-*.otf
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { inflateSync } from 'node:zlib'

const require = createRequire(import.meta.url)
const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..')
const OUT = join(ROOT, 'resources', 'fonts')
/** A @fontsource package's folder: the project's, or another node_modules root's. */
function fontsourceDir(name) {
  if (process.env.FONTS_SOURCE_DIR) return join(process.env.FONTS_SOURCE_DIR, '@fontsource', name)
  return dirname(require.resolve(`@fontsource/${name}/package.json`))
}

/** WOFF 1.0, the container the fontsource subsets ship. */
const WOFF_SIGNATURE = 0x774f4646

const u16 = (buffer, at) => buffer.readUInt16BE(at)
const u32 = (buffer, at) => buffer.readUInt32BE(at)

// ---------------------------------------------------------------------------
// WOFF → sfnt
// ---------------------------------------------------------------------------

function tableChecksum(data) {
  const padded = data.length % 4 === 0 ? data : Buffer.concat([data, Buffer.alloc(4 - (data.length % 4))])
  let sum = 0
  for (let at = 0; at < padded.length; at += 4) sum = (sum + padded.readUInt32BE(at)) >>> 0
  return sum
}

/** Reads a WOFF into `{ flavor, tables }`, verifying every table's length. */
function readWoff(buffer) {
  if (buffer.length < 44 || u32(buffer, 0) !== WOFF_SIGNATURE) throw new Error('not a WOFF file')
  const flavor = u32(buffer, 4)
  const count = u16(buffer, 12)
  const tables = []
  for (let index = 0; index < count; index += 1) {
    const at = 44 + index * 20
    const tag = buffer.toString('latin1', at, at + 4)
    const offset = u32(buffer, at + 4)
    const compressed = u32(buffer, at + 8)
    const original = u32(buffer, at + 12)
    const raw = buffer.subarray(offset, offset + compressed)
    const data = compressed < original ? inflateSync(raw) : Buffer.from(raw)
    if (data.length !== original) {
      throw new Error(`${tag}: inflated to ${data.length} bytes, expected ${original}`)
    }
    tables.push({ tag, data })
  }
  return { flavor, tables }
}

/**
 * The sfnt writer: header, 16-byte table records sorted by tag, padded data.
 *
 * `head` is special. Its directory checksum and the file's
 * `checkSumAdjustment` are only correct when the field itself is zero while
 * summing, so it is zeroed first and the adjustment is written back last.
 */
function writeSfnt({ flavor, tables }) {
  const sorted = [...tables]
    .sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0))
    .map((table) => (table.tag === 'head' ? { tag: table.tag, data: zeroAdjustment(table.data) } : table))
  const count = sorted.length
  const entrySelector = Math.floor(Math.log2(count))
  const searchRange = 16 * 2 ** entrySelector
  let offset = 12 + count * 16
  const directory = Buffer.alloc(count * 16)
  for (let index = 0; index < count; index += 1) {
    const { tag, data } = sorted[index]
    const at = index * 16
    directory.write(tag, at, 4, 'latin1')
    directory.writeUInt32BE(tableChecksum(data), at + 4)
    directory.writeUInt32BE(offset, at + 8)
    directory.writeUInt32BE(data.length, at + 12)
    offset += data.length + ((4 - (data.length % 4)) % 4)
  }
  const header = Buffer.alloc(12)
  header.writeUInt32BE(flavor, 0)
  header.writeUInt16BE(count, 4)
  header.writeUInt16BE(searchRange, 6)
  header.writeUInt16BE(entrySelector, 8)
  header.writeUInt16BE(16 * count - searchRange, 10)

  const parts = [header, directory]
  for (const table of sorted) {
    parts.push(table.data)
    const pad = (4 - (table.data.length % 4)) % 4
    if (pad) parts.push(Buffer.alloc(pad))
  }
  const sfnt = Buffer.concat(parts)

  const headIndex = sorted.findIndex((table) => table.tag === 'head')
  if (headIndex >= 0) {
    const headOffset = u32(directory, headIndex * 16 + 8)
    sfnt.writeUInt32BE((0 - tableChecksum(sfnt)) >>> 0, headOffset + 8)
  }
  return sfnt
}

/** A copy of `head` with its `checkSumAdjustment` (offset 8) at zero. */
function zeroAdjustment(data) {
  const copy = Buffer.from(data)
  copy.writeUInt32BE(0, 8)
  return copy
}

// ---------------------------------------------------------------------------
// name table
// ---------------------------------------------------------------------------

function readNameTable(buffer) {
  const count = u16(buffer, 2)
  const storage = u16(buffer, 4)
  const records = []
  for (let index = 0; index < count; index += 1) {
    const at = 6 + index * 12
    const platform = u16(buffer, at)
    const encoding = u16(buffer, at + 2)
    const language = u16(buffer, at + 4)
    const nameId = u16(buffer, at + 6)
    const length = u16(buffer, at + 8)
    const offset = u16(buffer, at + 10)
    const store = Buffer.from(buffer.subarray(storage + offset, storage + offset + length))
    const value = platform === 3 || platform === 0 ? store.swap16().toString('utf16le') : store.toString('latin1')
    records.push({ platform, encoding, language, nameId, value })
  }
  return records
}

function writeNameTable(records) {
  const sorted = [...records].sort(
    (a, b) => a.platform - b.platform || a.encoding - b.encoding || a.language - b.language || a.nameId - b.nameId
  )
  if (sorted.length > 0xffff) throw new Error('too many name records')
  const encoded = sorted.map((record) =>
    record.platform === 3 || record.platform === 0
      ? Buffer.from(record.value, 'utf16le').swap16()
      : Buffer.from(record.value, 'latin1')
  )
  const storageOffset = 6 + sorted.length * 12
  const header = Buffer.alloc(6)
  header.writeUInt16BE(0, 0) // format 0
  header.writeUInt16BE(sorted.length, 2)
  header.writeUInt16BE(storageOffset, 4)
  const directory = Buffer.alloc(sorted.length * 12)
  let offset = 0
  for (let index = 0; index < sorted.length; index += 1) {
    const record = sorted[index]
    const at = index * 12
    directory.writeUInt16BE(record.platform, at)
    directory.writeUInt16BE(record.encoding, at + 2)
    directory.writeUInt16BE(record.language, at + 4)
    directory.writeUInt16BE(record.nameId, at + 6)
    directory.writeUInt16BE(encoded[index].length, at + 8)
    directory.writeUInt16BE(offset, at + 10)
    offset += encoded[index].length
  }
  return Buffer.concat([header, directory, ...encoded])
}

/**
 * Family / subfamily / full / PostScript names, plus the typographic two.
 *
 * Name id 1 is "family + style" for everything but Regular because some old
 * Windows software only reads id 1; id 16/17 carry the real split.
 */
function relabel(tables, { family, style, postScript }) {
  const table = tables.find((entry) => entry.tag === 'name')
  if (!table) throw new Error('no name table')
  const legacyFamily = style === 'Regular' ? family : `${family} ${style}`
  const replacements = new Map([
    [1, legacyFamily],
    [2, style],
    [3, `${legacyFamily};${postScript}`],
    [4, legacyFamily],
    [6, postScript],
    [16, family],
    [17, style]
  ])
  // Name id 18 is the Mac "compatible full" name, which would keep the stale
  // family; only Regular keeps it, where it is identical anyway.
  const records = readNameTable(table.data)
    .filter((record) => !(record.nameId === 18 && style !== 'Regular'))
    .map((record) => (replacements.has(record.nameId) ? { ...record, value: replacements.get(record.nameId) } : record))
  const seen = new Set(records.map((record) => `${record.platform}/${record.encoding}/${record.language}/${record.nameId}`))
  for (const [nameId, value] of [
    [16, family],
    [17, style]
  ]) {
    if (!seen.has(`3/1/1033/${nameId}`)) records.push({ platform: 3, encoding: 1, language: 1033, nameId, value })
  }
  table.data = writeNameTable(records)
}

// ---------------------------------------------------------------------------
// Faces
// ---------------------------------------------------------------------------

/**
 * The plan's 宋体/黑体 pairing in open-source form: Noto Serif SC for body text,
 * Noto Sans SC for headings, regular and bold each. Only the
 * `chinese-simplified` subset is needed — it covers Latin, punctuation and GB
 * 2312, and the alternative (all 101 unicode-range slices) is 8 fonts times
 * 101 files.
 */
const CJK_FACES = [
  { family: 'Noto Serif SC', package: 'noto-serif-sc', weight: 400, style: 'Regular', file: 'NotoSerifSC-Regular.ttf' },
  { family: 'Noto Serif SC', package: 'noto-serif-sc', weight: 700, style: 'Bold', file: 'NotoSerifSC-Bold.ttf' },
  { family: 'Noto Sans SC', package: 'noto-sans-sc', weight: 400, style: 'Regular', file: 'NotoSansSC-Regular.ttf' },
  { family: 'Noto Sans SC', package: 'noto-sans-sc', weight: 700, style: 'Bold', file: 'NotoSansSC-Bold.ttf' }
]

/**
 * A committed copy, so the build does not need TeX Live on the machine.
 * `resources/fonts/LibertinusSerif-*.otf` is where it lives; the copy step
 * below then resolves to itself and is a no-op.
 */
const FALLBACK_LATIN = join(ROOT, 'resources', 'fonts')

/** Libertinus Serif, the Latin serif paired with Noto Serif SC. */
const LATIN_FACES = ['Regular', 'Bold', 'Italic', 'BoldItalic']

/**
 * Where Libertinus Serif comes from. A TeX Live install carries it;
 * `FONTS_LATIN_DIR` overrides the search, and `SOURCES.md` records the copy
 * that was used.
 */
function latinDir() {
  const candidates = [
    process.env.FONTS_LATIN_DIR,
    FALLBACK_LATIN,
    '/Library/TeX/Root/texmf-dist/fonts/opentype/public/libertinus-fonts',
    '/usr/local/texlive/2025/texmf-dist/fonts/opentype/public/libertinus-fonts',
    '/usr/local/texlive/2024/texmf-dist/fonts/opentype/public/libertinus-fonts',
    '/usr/share/texlive/texmf-dist/fonts/opentype/public/libertinus-fonts',
    '/usr/share/texmf/fonts/opentype/public/libertinus-fonts'
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'LibertinusSerif-Regular.otf'))) return candidate
  }
  throw new Error(
    `Libertinus Serif not found. Install TeX Live's libertinus-fonts or set FONTS_LATIN_DIR. Tried:\n  ${candidates.join('\n  ')}`
  )
}

/** The OFL text, wherever a TeX distribution keeps its documentation. */
function latinLicense(latin, latinFaces) {
  const candidates = [
    join(latin, 'OFL.txt'),
    join(latin, 'OFL-Libertinus.txt'),
    join(latin, '..', '..', '..', '..', 'doc', 'fonts', 'libertinus-fonts', 'OFL.txt')
  ]
  for (const candidate of candidates) if (existsSync(candidate)) return candidate
  throw new Error(`no OFL.txt near ${latinFaces}`)
}

function main() {
  mkdirSync(OUT, { recursive: true })
  const report = []

  for (const face of CJK_FACES) {
    const packageDir = fontsourceDir(face.package)
    const woff = join(packageDir, 'files', `${face.package}-chinese-simplified-${face.weight}-normal.woff`)
    if (!existsSync(woff)) throw new Error(`missing source font: ${woff}`)
    const sfnt = readWoff(readFileSync(woff))
    relabel(sfnt.tables, {
      family: face.family,
      style: face.style,
      postScript: `${face.family.replace(/ /g, '')}-${face.style}`
    })
    const data = writeSfnt(sfnt)
    writeFileSync(join(OUT, face.file), data)
    report.push({
      file: face.file,
      bytes: data.length,
      family: `${face.family} ${face.style}`,
      source: `@fontsource/${face.package}/files/${face.package}-chinese-simplified-${face.weight}-normal.woff (WOFF → sfnt)`
    })
  }

  // The Latin faces are committed, so the search normally resolves to the
  // output folder itself and the copy below is skipped rather than copying a
  // file onto itself.
  const latin = latinDir()
  const latinIsOutput = resolve(latin) === resolve(OUT)
  for (const style of LATIN_FACES) {
    const file = `LibertinusSerif-${style}.otf`
    const target = join(OUT, file)
    if (!latinIsOutput) copyFileSync(join(latin, file), target)
    if (!existsSync(target)) throw new Error(`missing Latin face: ${target}`)
    report.push({
      file,
      bytes: statSync(target).size,
      family: 'Libertinus Serif',
      source: latinIsOutput ? `libertinus-fonts/${file} (committed copy)` : `libertinus-fonts/${file} (from ${latin})`
    })
  }

  // The licence texts travel with the fonts, as the OFL requires.
  copyFileSync(join(fontsourceDir('noto-serif-sc'), 'LICENSE'), join(OUT, 'OFL-Noto.txt'))
  const license = latinLicense(latin, latinIsOutput ? 'resources/fonts' : latin)
  if (resolve(license) !== resolve(join(OUT, 'OFL-Libertinus.txt'))) copyFileSync(license, join(OUT, 'OFL-Libertinus.txt'))

  const total = report.reduce((sum, entry) => sum + entry.bytes, 0)
  writeFileSync(
    join(OUT, 'SOURCES.md'),
    [
      '# Fonts bundled for the PDF export',
      '',
      'Generated by `node scripts/buildFonts.mjs`. Do not edit the binaries by hand.',
      '',
      '| file | bytes | family | source |',
      '|---|---|---|---|',
      ...report.map((entry) => `| ${entry.file} | ${entry.bytes} | ${entry.family} | ${entry.source} |`),
      '',
      `Total: ${(total / 1024 / 1024).toFixed(1)} MB.`,
      '',
      'Licences: `OFL-Noto.txt` (SIL OFL 1.1, Google Inc.), `OFL-Libertinus.txt` (SIL OFL 1.1, The Libertinus Project Authors).',
      '',
      'Typst reads TrueType/OpenType, not WOFF. The Chinese faces are the fontsource WOFF tables',
      'rebuilt as sfnt with the `name` table relabelled to the real family and weight; no glyph or',
      'metric changed. `Noto Serif SC` and `Noto Sans SC` are OFL with no Reserved Font Names.',
      ''
    ].join('\n')
  )

  console.log(`wrote ${report.length} fonts to ${OUT} (${(total / 1024 / 1024).toFixed(1)} MB)`)
  for (const entry of report) console.log(`  ${entry.file}  ${(entry.bytes / 1024 / 1024).toFixed(2)} MB`)
}

main()

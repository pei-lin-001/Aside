/**
 * numbering.xml: which paragraphs are list items, of which kind, at which
 * level, and what number the list starts at.
 *
 * Word stores list formatting in two places: the paragraph's `w:numPr` (or the
 * one its style carries) names a `w:num`, and numbering.xml maps that to an
 * abstract definition whose levels say bullet vs decimal and where counting
 * starts. A `w:startOverride` on the `w:num` is how a restarted list keeps its
 * first number, so it has to be read as well as the abstract level.
 */
import { NS, attr, kid, kids, parseXml, wVal, type El } from './dom.ts'
import { partText, type Package } from './package.ts'

export interface ListLevel {
  /** `w:numFmt/@w:val`: bullet, decimal, lowerLetter, upperRoman, none… */
  format: string
  start: number
}

export interface NumberingTable {
  level(numId: string, ilvl: number): ListLevel | null
  /** 'bullet' | 'ordered' | null (numbering that shows no marker). */
  kind(numId: string, ilvl: number): 'bullet' | 'ordered' | null
}

const EMPTY: NumberingTable = {
  level: () => null,
  kind: () => null
}

export function readNumbering(pkg: Package): NumberingTable {
  const xml = partText(pkg, 'word/numbering.xml')
  if (!xml) return EMPTY
  const document = parseXml(xml, 'word/numbering.xml')
  const root = document.documentElement
  if (!root) return EMPTY

  const abstractLevels = new Map<string, Map<number, ListLevel>>()
  for (const abstract of kids(root, NS.w, 'abstractNum')) {
    const id = attr(abstract, NS.w, 'abstractNumId')
    if (!id) continue
    const levels = new Map<number, ListLevel>()
    for (const lvl of kids(abstract, NS.w, 'lvl')) {
      const ilvl = Number(attr(lvl, NS.w, 'ilvl') ?? 0)
      const level = Number.isFinite(ilvl) ? ilvl : 0
      // A `w:lvl` without `w:ilvl` is the level 0 definition; when a real one
      // is already there the first one wins, as in Word and mammoth.
      if (levels.has(level)) continue
      const format = wVal(kid(lvl, NS.w, 'numFmt')) ?? 'decimal'
      const start = Number(wVal(kid(lvl, NS.w, 'start')) ?? 1)
      levels.set(level, { format: format || 'decimal', start: Number.isFinite(start) ? start : 1 })
    }
    abstractLevels.set(id, levels)
  }

  const numToAbstract = new Map<string, string>()
  const overrides = new Map<string, Map<number, number>>()
  for (const num of kids(root, NS.w, 'num')) {
    const numId = attr(num, NS.w, 'numId')
    const abstractId = wVal(kid(num, NS.w, 'abstractNumId'))
    if (!numId || !abstractId) continue
    numToAbstract.set(numId, abstractId)
    const starts = new Map<number, number>()
    for (const override of kids(num, NS.w, 'lvlOverride')) {
      const ilvl = Number(attr(override, NS.w, 'ilvl') ?? 0)
      const start = Number(wVal(kid(override, NS.w, 'startOverride')) ?? NaN)
      if (Number.isFinite(ilvl) && Number.isFinite(start)) starts.set(ilvl, start)
    }
    if (starts.size) overrides.set(numId, starts)
  }

  const levelOf = (numId: string, ilvl: number): ListLevel | null => {
    const abstractId = numToAbstract.get(numId)
    const base = abstractId ? abstractLevels.get(abstractId)?.get(ilvl) : undefined
    if (!base) return null
    const override = overrides.get(numId)?.get(ilvl)
    return override === undefined ? base : { ...base, start: override }
  }

  return {
    level: levelOf,
    kind(numId, ilvl) {
      const level = levelOf(numId, ilvl)
      if (!level) return null
      if (level.format === 'bullet') return 'bullet'
      if (level.format === 'none') return null
      return 'ordered'
    }
  }
}

/** The `w:numPr` of a paragraph (or its style) as a numId / ilvl pair. */
export function readNumPr(pPr: El | null, styleNumId: string | null): { numId: string; ilvl: number } | null {
  const numPr = kid(pPr, NS.w, 'numPr')
  const direct = numPr ? wVal(kid(numPr, NS.w, 'numId')) : null
  const numId = direct || styleNumId
  if (!numId || numId === '0') return null
  const ilvlValue = numPr ? wVal(kid(numPr, NS.w, 'ilvl')) : null
  const ilvl = Number(ilvlValue ?? 0)
  return { numId, ilvl: Number.isFinite(ilvl) ? Math.max(0, ilvl) : 0 }
}

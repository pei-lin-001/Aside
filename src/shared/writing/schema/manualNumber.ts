/**
 * Whether a heading's own words already carry its number.
 *
 * Authors number by hand all the time — 第一章 绪论, 1 研究背景, 1.1 国内外研究
 * 现状, 一、引言, （一）方法与数据 — and a document that numbers its headings
 * automatically prints a second number in front of theirs: 「1 第一章 绪论」,
 * 「1.1 1.1 国内外研究现状」. Recognizing the shape is what keeps that from
 * happening; where it is recognized the heading is stored unnumbered
 * (`numbered: false`), so the number on screen is the one the author wrote.
 *
 * Shared by the importer and the editor: a heading that arrives from Word and
 * one that is typed must be treated the same way.
 */

const MANUAL_NUMBER = new RegExp(
  '^(?:' +
    // 第一章 / 第 2 节 / 第三篇
    '第\\s*[0-9一二三四五六七八九十百千]+\\s*[章节篇部讲]' +
    // 1.1 / 2.3.4 — dotted, with or without a trailing dot
    '|[0-9]{1,2}(?:\\.[0-9]+)+\\.?' +
    // 1. / 2、
    '|[0-9]{1,2}[.、．]' +
    // 1 研究背景 — a bare number, as long as it does not start a quantity
    '|[0-9]{1,2}[\\s\\u3000]+(?![年月日份个%])' +
    // 一、引言
    '|[一二三四五六七八九十]+[、.．]' +
    // （一） / (2)
    '|[（(][0-9一二三四五六七八九十]+[)）]' +
    ')'
)

export function startsWithManualNumber(text: string): boolean {
  const trimmed = text.replace(/^[\s\u3000]+/, '')
  return trimmed.length > 0 && MANUAL_NUMBER.test(trimmed)
}

/**
 * The number a heading's own words carry, or null when they carry none.
 *
 * Only the shapes `startsWithManualNumber` accepts are read, so "2020 年的进展"
 * stays prose rather than becoming a section 2020. The parts are kept apart
 * because "3.2 方法" names a *second-level* section: the walk needs its own
 * level's component, and the earlier components say what the parent counters
 * already were.
 *
 * 一 to 九十九 are read as the Chinese numerals a 开题报告 actually uses;
 * beyond that the shape is rare enough that a wrong guess is worse than
 * leaving the count to +1.
 */
export function manualNumberParts(text: string): number[] | null {
  const trimmed = text.replace(/^[\s\u3000]+/, '')
  if (!trimmed) return null
  const chapter = /^第\s*([0-9]{1,3}|[一二三四五六七八九十]{1,3})\s*[章节篇部讲]/.exec(trimmed)
  if (chapter) {
    const value = numberValue(chapter[1])
    return value === null ? null : [value]
  }
  const bracketed = /^[（(]\s*([0-9]{1,3}|[一二三四五六七八九十]{1,3})\s*[)）]/.exec(trimmed)
  if (bracketed) {
    const value = numberValue(bracketed[1])
    return value === null ? null : [value]
  }
  const dotted = /^([0-9]{1,3}(?:\.[0-9]{1,3})+)[.．]?/.exec(trimmed)
  if (dotted) return dotted[1].split('.').map((part) => Number(part))
  const arabic = /^([0-9]{1,3})(?:\s|[、．]|\.(?=\s|$))/.exec(trimmed)
  if (arabic) return [Number(arabic[1])]
  const chinese = /^([一二三四五六七八九十]{1,3})[、.．]/.exec(trimmed)
  if (chinese) {
    const value = numberValue(chinese[1])
    return value === null ? null : [value]
  }
  return null
}

/** An Arabic numeral, or a Chinese one from 一 to 九十九. */
function numberValue(raw: string): number | null {
  if (/^[0-9]+$/.test(raw)) return Number(raw)
  const digits: Record<string, number> = {
    一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9
  }
  if (raw === '十') return 10
  if (raw.length === 2 && raw[0] === '十') return 10 + (digits[raw[1]] ?? NaN)
  if (raw.length === 2 && raw[1] === '十') return digits[raw[0]] * 10
  if (raw.length === 3 && raw[1] === '十') return digits[raw[0]] * 10 + (digits[raw[2]] ?? NaN)
  if (raw.length === 1) return digits[raw] ?? null
  return null
}

/**
 * The same question for a caption, whose own word ("表" / "图") sits before
 * the number the author typed: "表 1 研究进度安排" is hand-numbered even though
 * the line begins with 表 rather than a digit.
 */
export function startsWithManualCaptionNumber(text: string): boolean {
  return startsWithManualNumber(text.replace(/^(?:表|图|Table|Figure)\s*/i, ''))
}

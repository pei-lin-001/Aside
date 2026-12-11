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

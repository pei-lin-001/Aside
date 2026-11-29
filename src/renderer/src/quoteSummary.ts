/**
 * One plain line of a quoted passage, for the collapsed quote chip.
 *
 * The full passage is markdown and may be a heading, a formula or a fence; a
 * one-row summary should read as the passage's words, not as its markup. Math
 * and code are the exceptions: their content is literal, so it is lifted out
 * before the marks are stripped and put back unchanged.
 */

/** Private-use sentinels; a markdown file has no reason to contain them. */
const OPEN = '\uE000'
const CLOSE = '\uE001'

/** Pull math, code and escaped characters aside, so marks cannot touch them. */
function protectLiterals(source: string): { text: string; kept: string[] } {
  const kept: string[] = []
  let text = ''
  for (let at = 0; at < source.length; ) {
    // A backslash escapes the next character; that character is literal, so it
    // is set aside and never seen as an emphasis mark.
    if (source[at] === '\\') {
      if (at + 1 < source.length) {
        text += `${OPEN}${kept.length}${CLOSE}`
        kept.push(source[at + 1])
      }
      at += 2
      continue
    }
    // Inline code and a fenced block are literal: their backticks and stars are
    // not markdown, and their text should survive exactly as written.
    if (source[at] === '`' || source.startsWith('~~~', at)) {
      const mark = source[at]
      let run = 1
      while (source[at + run] === mark) run += 1
      if (mark === '`' || run >= 3) {
        let close = at + run
        let found = -1
        while (close < source.length) {
          const next = source.indexOf(mark, close)
          if (next < 0) break
          // An inline code span is one line; a fence may cross lines.
          if (run < 3 && source.slice(close, next).includes('\n')) break
          let end = next
          while (source[end] === mark) end += 1
          if (end - next === run) {
            found = next
            break
          }
          close = end
        }
        if (found >= 0) {
          let value = source.slice(at + run, found)
          // A fence's first line names its language, not its content.
          if (run >= 3) {
            const line = value.indexOf('\n')
            if (line >= 0) value = value.slice(line + 1)
          }
          text += `${OPEN}${kept.length}${CLOSE}`
          kept.push(value)
          at = found + run
          continue
        }
      }
    }
    if (source[at] === '$') {
      const marker = source[at + 1] === '$' ? '$$' : '$'
      let close = at + marker.length
      while (close < source.length) {
        if (source[close] === '\\') {
          close += 2
          continue
        }
        if (source.startsWith(marker, close)) break
        close += 1
      }
      if (close < source.length) {
        text += `${OPEN}${kept.length}${CLOSE}`
        kept.push(source.slice(at, close + marker.length))
        at = close + marker.length
        continue
      }
    }
    text += source[at]
    at += 1
  }
  return { text, kept }
}

/**
 * The passage as one line of plain text: marks removed, math kept as its TeX,
 * every run of whitespace collapsed to one space. Never adds text of its own.
 */
export function quoteSummary(source: string): string {
  const { text: protectedText, kept } = protectLiterals(source.replace(/\r\n?/g, '\n'))
  let text = protectedText
    // Comments and HTML are not part of the passage's words.
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?[A-Za-z][^>\n]*>/g, ' ')
    // Rules and table separators carry no words.
    .replace(/^[ \t]{0,3}(?:=+|-{3,}|\*{3,}|_{3,})[ \t]*$/gm, ' ')
    .replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/gm, ' ')
    // Block marks: headings, quotes, list bullets, task checkboxes.
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]{0,3}(?:>[ \t]?)+/gm, '')
    .replace(/^[ \t]*(?:[-+*]|\d+[.)])[ \t]+/gm, '')
    .replace(/^[ \t]*\[[ xX]\][ \t]+/gm, '')
    // Links and images keep their words, not their targets.
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/!\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    // A reference definition's target is not part of the passage's words.
    .replace(/^[ \t]*\[[^\]]+\]:[ \t]*\S.*$/gm, ' ')
    // Emphasis and strikethrough marks.
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[\s([{'"“‘])_([^_\n]+)_($|[\s)\]}>.,;:!?'"”’])/g, '$1$2$3')
    .replace(/\*([^*\n]+)\*/g, '$1')
    // A table row's cells are separated by pipes, not joined into one word.
    .replace(/\|/g, ' ')
  for (let index = 0; index < kept.length; index += 1) {
    text = text.replace(`${OPEN}${index}${CLOSE}`, () => kept[index])
  }
  return text.replace(/\s+/g, ' ').trim()
}

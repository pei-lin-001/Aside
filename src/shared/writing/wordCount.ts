/**
 * 字数: the one word count the app shows.
 *
 * The rule is Word's 字数, which is what the number under a Chinese manuscript
 * means: Word adds up 中文字符和朝鲜语单词 and 非中文单词, and 中文字符 counts every
 * fullwidth character — a Chinese comma is a character of the text, not
 * nothing. So: one CJK character is one word, one fullwidth character (CJK
 * symbols and punctuation, the vertical and compatibility forms, and the
 * fullwidth digits, letters and punctuation) is one word, one run of Latin
 * letters or digits is one word, and halfwidth punctuation and whitespace are
 * nothing. `你好` is two, `正文一句。` is five because the `。` counts, `hello
 * brave` is two, `2024` is one, `3,402` is one, `GPT-4` is one and `１２３` is
 * three.
 *
 * The marks Chinese and English share — “ ” ‘ ’, —, … and · — are counted by the
 * company they keep, which is how Word reads them too: `“你好”` is four and
 * `“Hello”` is one, so a shared mark is a character when the nearest word
 * character beside it is Chinese and nothing when it is not. `don’t` is one
 * either way: the apostrophe inside a Latin word is part of that word already.
 *
 * Three places show this number — the list's 字数 column, the history panel and
 * the editor's status line — so it is written here once and they all call it.
 * They used to count different ways: one manuscript read 676 in the list and 612
 * in the history panel, another 770 against 138 (see
 * `docs/plan/writing-audit-doc.md` #7). A number the reader is meant to trust
 * cannot depend on which page they are looking at.
 *
 * Two document facts decide the rest:
 *
 * - A formula is one word. Its LaTeX is the formula's source, not the words on
 *   the page, so counting `E=mc^2` by its characters would be wrong twice. It
 *   also breaks a word, so text on either side of it reads as two words.
 * - A picture contributes nothing of its own. Its caption is a text block like
 *   any other and is counted with the rest of the prose.
 *
 * Pure and dependency-free — no ProseMirror, no Node — because the main process
 * counts a manuscript it only has as JSON (a list row, a snapshot), and the
 * renderer counts a ProseMirror document by its `toJSON()`.
 */

/**
 * The three character classes 字数 is built from, written once each and spliced
 * into the patterns below: the token pattern and the context test that decides
 * a shared mark have to agree about what counts as Chinese, and two copies of a
 * Unicode range drift apart.
 *
 * - `CJK`: Han, kana and Hangul, one word per character — that is what 字数
 *   means for Chinese, Japanese and Korean text alike. `\p{L}` would fold Han
 *   into the Latin alternative, so the scripts are written out instead of
 *   relying on Unicode classes.
 * - `FULLWIDTH`: the rest of 中文字符 — CJK symbols and punctuation (U+3000, the
 *   ideographic space, left out because it is whitespace), the vertical and
 *   compatibility forms, and the fullwidth ASCII variants, digits and letters
 *   included.
 * - `SHARED`: the marks Chinese and English share, whose count depends on what
 *   sits beside them.
 */
const CJK = '\\u3040-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF\\uAC00-\\uD7AF'
const FULLWIDTH = '\\u3001-\\u303F\\uFE30-\\uFE4F\\uFF01-\\uFF60\\uFFE0-\\uFFE6'
const SHARED = '\\u2018-\\u201D\\u00B7\\u2014\\u2026'

const CJK_OR_FULLWIDTH = new RegExp(`[${CJK}${FULLWIDTH}]`, 'u')
const SHARED_MARK = new RegExp(`^[${SHARED}]$`, 'u')

/**
 * One CJK character, one fullwidth character, one shared mark, one run of
 * letters, or one number.
 *
 * The order matters: a Latin run swallows the digits and the apostrophe glued
 * to it (`GPT-4`, `mc2`, `don’t`), so a number or a mark is only a token of its
 * own when it does not start inside a word.
 */
const TOKEN = new RegExp(
  `[${CJK}]` +
    `|[A-Za-z\\u00C0-\\u024F][A-Za-z0-9\\u00C0-\\u024F'’.-]*` +
    '|\\d+(?:[.,]\\d+)*' +
    `|[${FULLWIDTH}]` +
    `|[${SHARED}]`,
  'gu'
)

/**
 * Whether the nearest character beside a shared mark, skipping spaces and the
 * other shared marks, is one 字数 counts by the character.
 *
 * A run of marks is judged once by the word it belongs to, which is why both
 * dashes of `——研究` count and both of `--` count for nothing: the run's own
 * marks are not evidence either way. In `“Hello”` the character nearest each
 * quote is a Latin letter, so neither quote is a character of Chinese text.
 */
function besideChinese(text: string, index: number): boolean {
  const looksChinese = (from: number, step: 1 | -1): boolean => {
    for (let i = from; i >= 0 && i < text.length; i += step) {
      const char = text[i] as string
      if (/\s/u.test(char) || SHARED_MARK.test(char)) continue
      return CJK_OR_FULLWIDTH.test(char)
    }
    return false
  }
  return looksChinese(index - 1, -1) || looksChinese(index + 1, 1)
}

/** How many words the text of one run of prose holds. */
export function countTextWords(text: string): number {
  let words = 0
  for (const match of text.matchAll(TOKEN)) {
    // A shared mark is a character of the Chinese sentence it sits in and
    // nothing in an English one.
    if (SHARED_MARK.test(match[0]) && !besideChinese(text, match.index)) continue
    words += 1
  }
  return words
}

/** A node that is a word rather than words: an inline or display formula. */
const FORMULA = new Set(['math_inline', 'math_display'])

interface CountableNode {
  type?: unknown
  text?: unknown
  content?: unknown
}

/**
 * How many words a manuscript holds.
 *
 * `doc` is a manuscript's `document.json` document — the shape
 * `serializeManuscript` writes and `DocumentJson` describes. Text is joined
 * across sibling inline nodes before it is counted, so a word split by a mark
 * (`hel` + strong `lo`) is still one word, and a formula between two words
 * keeps them apart. Recursion is by `content`, so a table cell, a footnote or a
 * caption is counted like a paragraph.
 */
export function countDocumentWords(doc: unknown): number {
  if (!doc || typeof doc !== 'object') return 0

  let words = 0

  const visit = (node: CountableNode): void => {
    if (FORMULA.has(node.type as string)) {
      words += 1
      return
    }
    if (typeof node.text === 'string') {
      words += countTextWords(node.text)
      return
    }
    if (!Array.isArray(node.content)) return

    // Text siblings form one run: a mark, a comment anchor or any other inline
    // node between them does not start a new word, and a formula does.
    let run = ''
    for (const child of node.content) {
      if (!child || typeof child !== 'object') continue
      const item = child as CountableNode
      if (item.type === 'text' && typeof item.text === 'string') {
        run += item.text
        continue
      }
      if (run) {
        words += countTextWords(run)
        run = ''
      }
      visit(item)
    }
    if (run) words += countTextWords(run)
  }

  visit(doc as CountableNode)
  return words
}

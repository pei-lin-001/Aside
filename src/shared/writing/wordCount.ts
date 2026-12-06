/**
 * 字数: the one word count the app shows.
 *
 * The rule is Word's 字数, which is what the number under a Chinese manuscript
 * means: every CJK character is one word, every run of Latin letters or digits
 * is one word, and punctuation and whitespace are nothing. So `你好` is two,
 * `hello brave` is two, `2024` is one, `3,402` is one and `GPT-4` is one.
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
 * One CJK character, one run of letters, or one number.
 *
 * The order matters: a Latin run swallows the digits attached to it (`GPT-4`,
 * `mc2`), so a number is only a token of its own when it does not start inside
 * a word. `\p{L}` would fold Han into the Latin alternative, so the scripts are
 * written out instead of relying on Unicode classes. Han, kana and Hangul are
 * one word per character; that is what 字数 means for Chinese, Japanese and
 * Korean text alike.
 */
const TOKEN =
  /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]|[A-Za-z\u00C0-\u024F][A-Za-z0-9\u00C0-\u024F'’.-]*|\d+(?:[.,]\d+)*/gu

/** How many words the text of one run of prose holds. */
export function countTextWords(text: string): number {
  let words = 0
  for (const _ of text.matchAll(TOKEN)) words += 1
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

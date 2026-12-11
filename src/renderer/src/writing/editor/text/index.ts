/**
 * The text and paste group (`docs/plan/writing-native.md`, 四): the word count,
 * cleaning up pasted formatting, pasting as plain text, find and replace, and
 * the keys that act on words.
 *
 * This file only assembles: the keys and input rules live in `keys.ts` (tested
 * without a DOM by `tests/writingTextKeys.test.mjs`), the search and the count
 * in `find.ts` / `count.ts` (`tests/writingTextFind.test.mjs`), the two pieces
 * of chrome in `findBar.ts` / `wordCount.ts`, what a paste keeps and where it
 * lands in `paste.ts` (`tests/writingTextPaste.test.mjs`), and the list
 * numbering rows in `listNumbering.ts` (same test file). The group never edits
 * the editor's own assembly (`../index.ts`).
 *
 * The plugins are added before `manuscriptKeymap` (see `../extensions.ts`), so
 * Tab/⇧Tab reach this group first; the list binding declines a table cell's Tab
 * (`false`) so the table keeps advancing to the next cell. ⌘F and ⌥⌘F are read
 * here too, before the base keymap and before the browser's own find UI.
 */
import type { EditorExtension, ExtensionContext } from '../extensions.ts'
import { textPlugins } from './keys.ts'
import { createFindBar, findPlugin } from './findBar.ts'
import { createWordCount, wordCountPlugin } from './wordCount.ts'
import { listContextMenu } from './listNumbering.ts'
import { pastePlugin } from './paste.ts'
import './text.css'

export function textExtension(ctx: ExtensionContext): EditorExtension {
  const find = createFindBar(ctx)
  const words = createWordCount(ctx)
  return {
    // After the group's keys: a caret inside a footnote keeps Esc for leaving
    // the note, and the find bar answers the next one.
    plugins: [...textPlugins(ctx.schema), findPlugin(find), wordCountPlugin(words), pastePlugin()],
    contextMenu: listContextMenu(),
    destroy() {
      find.destroy()
      words.destroy()
    }
  }
}

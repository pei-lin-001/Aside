/**
 * The navigation and menu group (`docs/plan/writing-native.md`, 四): the
 * paragraph-format keys and the toolbar actions behind them.
 *
 * What lives here is the part of the format bar the reader reaches with a key:
 *
 * - ⇧⌘J / L / E / R align the block at the caret (两端 / 左 / 居中 / 右);
 * - ⌘[ and ⌘] step the left indent of body text in and out.
 *
 * The indents are the one place where a key already means something else: in a
 * list item ⌘[ and ⌘] are 降级 and 升级, which is what Word and 飞书 do and what
 * `keymap.ts` binds. This group's plugin is added before the editor's own
 * keymap (see `../extensions.ts`), so the list's keys stay the list's by this
 * file declining them (`false`), and a paragraph is the only thing left for the
 * indent step. Both commands, and the alignment ones, come from
 * `../layout/commands.ts` — the frozen contract the exporters read too, so a
 * paragraph aligned here prints aligned.
 *
 * The keys themselves live in `keys.ts` (tested without a DOM by
 * `tests/writing/writingNavBar.test.mjs`). The toolbar half is the same
 * commands: the alignment menu, the two indent
 * buttons and the page break in the 插入 menu are declared in `../formatBar.ts`
 * and claimed here through `barActions`, before the editor's own `runAction`
 * sees them. The insertions the editor already implements (图片, 表格, 公式,
 * 脚注, 引用文献, 交叉引用, 目录) are not touched by this group.
 *
 * The right-click menu lives here too (`contextMenu.ts`): the surface the audit
 * found missing, and the place the other groups' rows are drawn. Its rows are
 * the clipboard's own and whatever `ctx.contextMenuAt` returns for the press;
 * the arithmetic is in `menu.ts` (`tests/writing/writingNavMenu.test.mjs`).
 */
import type { Command } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

import type { EditorExtension, ExtensionContext } from '../extensions.ts'
import {
  changeLeftIndent,
  insertPageBreak,
  layoutAt,
  setFirstLineIndent,
  setParagraphAlign
} from '../layout/commands.ts'
import { createContextMenu } from './contextMenu.ts'
import { navPlugins } from './keys.ts'
import { createOutlinePanel, outlinePlugin } from './outlinePanel.ts'
import { attachManuscriptZoom } from './zoom.ts'
import './nav.css'

export function navExtension(ctx: ExtensionContext): EditorExtension {
  /**
   * Runs one of the group's commands for a toolbar press.
   *
   * `true` whatever the command answers: the action belongs to this group, so
   * the bar must not fall through to the editor's `runAction` for an item it
   * owns. A command that can do nothing (the caret is already centred, the
   * indent is already at its end) simply dispatches nothing.
   */
  function run(view: EditorView, command: Command): true {
    command(view.state, (transaction) => view.dispatch(transaction))
    view.focus()
    return true
  }

  const barActions: NonNullable<EditorExtension['barActions']> = {
    'align-justify': (view) => run(view, setParagraphAlign('justify')),
    'align-left': (view) => run(view, setParagraphAlign('left')),
    'align-center': (view) => run(view, setParagraphAlign('center')),
    'align-right': (view) => run(view, setParagraphAlign('right')),
    // A switch, so the command needs the state it is in: on becomes off, and the
    // other way round. `null` — the layout's own indent — counts as off.
    'indent-first': (view) =>
      run(view, setFirstLineIndent(layoutAt(view.state).indentFirst !== true)),
    'indent-increase': (view) => run(view, changeLeftIndent(1)),
    'indent-decrease': (view) => run(view, changeLeftIndent(-1)),
    // A page break is an insertion, not a paragraph setting; it belongs to this
    // group only because it shares the file of the block commands.
    'page-break': (view) => run(view, insertPageBreak())
  }

  const menu = createContextMenu(ctx)
  // The outline beside the paper. Built before the view exists, like the menu:
  // `view()` is only asked once a reader presses a row or a transaction lands.
  const outline = createOutlinePanel(ctx, () => ctx.view())

  // The page's zoom. The page head owns the buttons and reads the same channel
  // through `mount.dataset.manuscriptKey` (`ManuscriptView.tsx`); this side owns
  // the sheet. The editor is assembled before the view exists, which is why the
  // zoom never asks for it until a reader acts.
  const key = ctx.options.mount.dataset.manuscriptKey ?? ''
  const sheet = ctx.scroller.querySelector<HTMLElement>('.we-sheet')
  const detachZoom = sheet
    ? attachManuscriptZoom({
        key,
        root: ctx.root,
        scroller: ctx.scroller,
        sheet,
        view: ctx.view
      })
    : () => undefined

  return {
    plugins: [...navPlugins(ctx.schema), menu.plugin, outlinePlugin(() => outline.rebuild())],
    barActions,
    destroy: () => {
      menu.destroy()
      outline.destroy()
      detachZoom()
    }
  }
}

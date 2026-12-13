import assert from 'node:assert/strict'
import test from 'node:test'

import {
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { makeFolder, writeManuscript } from '../scripts/e2eWriting.mjs'
import { manuscriptSchema } from '../src/shared/writing/schema/schema.ts'
import { countRange, countWords } from '../src/renderer/src/writing/editor/text/count.ts'
import { act, goto, launchApp, settle } from './harness.mjs'

/**
 * 文字与粘贴: the keys that act on words, with real keys and a real mouse.
 *
 * The unit test `tests/writingTextKeys.test.mjs` drives the same plugins on a
 * bare state; this file is the other half — a click at a coordinate the reader
 * could hit, a key the browser really sends, and the document read back from
 * the editor afterwards. The difference matters: an input rule only fires when
 * the browser's own text input reaches the plugin, and a triple click is
 * ProseMirror counting three presses, neither of which a unit test can show.
 */

const FOLDER = '键位'
const LONG =
  '长段落第一句写在这里，用来量一行能放多少字。长段落第二句继续写下去，让这一段在纸面上折成两行以上，才有所谓的一行可以往下扩选。长段落第三句是第三句，三击它应该选中整段而不只是一个词。'
const FIRST = '第一段正文一句话，用来放行内公式。'

const item = (value) => ({
  type: 'list_item',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }]
})

/** A manuscript with a title, a short paragraph, a long one and a three-item list. */
function manuscriptDoc() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '文字键位' }] },
        { type: 'paragraph', content: [{ type: 'text', text: FIRST }] },
        { type: 'paragraph', content: [{ type: 'text', text: LONG }] },
        { type: 'bullet_list', content: [item('第一项'), item('第二项'), item('第三项')] },
        { type: 'paragraph', content: [{ type: 'text', text: '最后一段。' }] }
      ]
    }
  }
}

async function boot(t, label, folder = FOLDER, document = manuscriptDoc()) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder: root }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(root, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      await writeManuscript(project, folder, document)
      return { project }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** The list the reader comes in through: 文稿, then the row, then the page. */
async function openManuscript(page) {
  await goto(page, 'manuscripts')
  await page.waitForFunction(
    () => document.querySelectorAll('.manuscript-row').length === 1,
    undefined,
    { timeout: 10000 }
  )
  await settle(page)
  await act(page, { kind: 'click', landmark: 'manuscript-row' })
  await page.waitForSelector('.we-page', { timeout: 10000 })
  await settle(page)
}

/** The document as the editor holds it, not as the page looks. */
const documentJson = (page) =>
  page.evaluate(() => window.__asideWritingEditor.getManuscript().doc.toJSON())

/** What the editor's own selection says: `null` for a caret. */
const selection = (page) => page.evaluate(() => window.__asideWritingEditor.selection())

/**
 * A point on the words `needle` inside the `index`-th match of `selector`.
 *
 * The reader clicks at a coordinate; the test measures one and sends the same
 * real mouse press. A locator's `click()` would let Playwright scroll and
 * click the element it found, which is not the same gesture.
 *
 * The point is a quarter into the *first* character of the needle, measured on
 * that character's own box. A fixed number of pixels would not do: the sheet is
 * painted at the reader's zoom (`nav/zoom.ts`, `transform: scale()` on
 * `.we-sheet`), so 6 screen pixels are a third of a character at 100% and most
 * of one at 69%, and ProseMirror resolves a point past a glyph's middle to the
 * position *after* it — which is how a drop meant for the start of a paragraph
 * landed one character in.
 */
async function pointOnWords(page, { selector, index = 0, needle }) {
  const point = await page.evaluate(
    ({ selector, index, needle }) => {
      const root = [...document.querySelectorAll(selector)][index]
      if (!root) return null
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = needle ? node.textContent.indexOf(needle) : 0
        if (at < 0) continue
        // The needle's first character, so the point is where the reader's own
        // press would start the words — whatever the sheet is scaled to.
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + 1)
        const rect = range.getBoundingClientRect()
        if (rect.width < 1 || rect.height < 4) continue
        return {
          x: Math.round(rect.left + rect.width / 4),
          y: Math.round(rect.top + rect.height / 2)
        }
      }
      return null
    },
    { selector, index, needle }
  )
  assert.ok(point, `页面上找不到 ${selector}[${index}] 里的「${needle}」`)
  return point
}

async function clickOnWords(page, options) {
  const point = await pointOnWords(page, options)
  await page.mouse.click(point.x, point.y)
  await settle(page)
  return point
}

/**
 * One row of the toolbar's 插入 menu (`[data-insert="…"]`), pressed the way
 * the reader presses it: the menu, then the row.
 *
 * Every insertion lives in that menu (`formatBar.ts`'s `INSERTS`), and the row
 * carries its action as `data-insert` — two rows can share a visible word, the
 * handle cannot. The menu is on `body` (`data-landmark="popover"`), not a child
 * of the bar.
 */
async function insertRow(page, action) {
  await page.locator('.we-bar-button[aria-label="插入"]').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
  await page.locator(`[data-insert="${action}"]`).click({ timeout: 5000 })
}

/** Whether the browser caret is inside a footnote's own editable body. */
const caretInFootnote = (page) =>
  page.evaluate(() => {
    const selection = window.getSelection()
    return Boolean(selection?.anchorNode?.parentElement?.closest?.('.footnote-node'))
  })

/** The block whose words are `needle`. */
const blockWith = (json, needle) =>
  json.content.find((block) => block.content?.some((child) => child.text?.includes(needle)))

test('列表项里 Tab 降一级、⇧Tab 升回，正文里 Tab 不插入也不跳出', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-text-tab')
  try {
    await openManuscript(page)

    // 第二项, the reader's own second item.
    await clickOnWords(page, { selector: '.we-prose li', index: 1, needle: '第二项' })
    await page.keyboard.press('Tab')
    await settle(page)

    let json = await documentJson(page)
    const list = json.content.find((block) => block.type === 'bullet_list')
    assert.equal(list.content.length, 2, '第二项 is still a sibling of 第一项')
    assert.deepEqual(
      list.content[0].content.map((child) => child.type),
      ['paragraph', 'bullet_list'],
      '第一项 did not grow a nested list'
    )
    assert.equal(list.content[0].content[1].content[0].content[0].content[0].text, '第二项')

    await page.keyboard.press('Shift+Tab')
    await settle(page)
    json = await documentJson(page)
    const lifted = json.content.find((block) => block.type === 'bullet_list')
    assert.equal(lifted.content.length, 3, '第二项 did not come back to the first level')
    assert.equal(lifted.content[1].content[0].content[0].text, '第二项')

    // Tab in body text: nothing inserted, and the caret stays in the page.
    await clickOnWords(page, { selector: '.we-prose p', index: 1, needle: '长段落' })
    const before = await documentJson(page)
    await page.keyboard.press('Tab')
    await settle(page)
    assert.deepEqual(await documentJson(page), before, 'Tab changed the document outside a list')
    assert.equal(
      await page.evaluate(() => Boolean(document.activeElement?.classList?.contains('we-prose'))),
      true,
      'Tab moved the focus out of the editor'
    )
  } catch (error) {
    console.log(await app.screenshot('writing-text-tab-fail'))
    throw error
  }
})

test('打 $E=mc^2$ 变成行内公式，⌘Z 换回打出来的字', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-text-math')
  try {
    await openManuscript(page)
    await clickOnWords(page, { selector: '.we-prose p', index: 0, needle: '第一段' })
    // The Mac's end-of-line, not `End`: Playwright sends a key named End, which
    // this platform's contenteditable does nothing with (measured: the caret
    // stays where the click left it), and the typed sentence would land at the
    // start of the paragraph.
    await page.keyboard.press('Meta+ArrowRight')
    await page.keyboard.type('质能方程 $E=mc^2$ 就这样')
    await settle(page)

    const block = blockWith(await documentJson(page), '质能方程')
    assert.deepEqual(
      block.content.map((child) => child.type),
      ['text', 'math_inline', 'text'],
      'the dollars stayed as text'
    )
    assert.equal(block.content[1].attrs.latex, 'E=mc^2')
    // The space that follows the formula is kept; the browser may store it as a
    // non-breaking space, which is still the same visible space.
    assert.match(block.content[2].text, /^[ \u00a0]就这样$/, 'the words after the formula were eaten')

    // ⌘Z takes the conversion away. The words typed after the formula share
    // that undo step (history groups changes half a second apart), so what
    // comes back is the typed marker text, not the whole sentence; the unit
    // test pins the immediate undo (`undoInputRule`, which is only in charge
    // while the conversion is the last change).
    await page.keyboard.press('Meta+z')
    await settle(page)
    const undone = blockWith(await documentJson(page), '质能方程')
    assert.equal(undone.content.length, 1, 'the formula is still there')
    assert.match(
      undone.content[0].text,
      /质能方程 \$E=mc\^2/,
      'the typed marker text did not come back'
    )
  } catch (error) {
    console.log(await app.screenshot('writing-text-math-fail'))
    throw error
  }
})

test('工具条插脚注后打的字进脚注，Esc 回到标记之后', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-text-footnote')
  try {
    await openManuscript(page)
    await clickOnWords(page, { selector: '.we-prose p', index: 1, needle: '长段落' })

    await insertRow(page, 'footnote')
    await settle(page)
    assert.equal(await caretInFootnote(page), true, '插入后光标不在脚注里')

    await page.keyboard.type('脚注内容')
    await settle(page)
    let block = blockWith(await documentJson(page), '长段落')
    const note = block.content.find((child) => child.type === 'footnote')
    assert.ok(note, 'the footnote is gone')
    assert.equal(note.content[0].content[0].text, '脚注内容', 'the typing did not land in the note')

    // Esc leaves the note; the next characters belong to the sentence, after
    // the marker.
    await page.keyboard.press('Escape')
    await settle(page)
    assert.equal(await caretInFootnote(page), false, 'Esc left the caret inside the note')
    await page.keyboard.type('结尾')
    await settle(page)

    block = blockWith(await documentJson(page), '长段落')
    const after = block.content.find((child) => child.type === 'text' && child.text.startsWith('结尾'))
    assert.ok(after, 'the typed characters did not land after the marker')
    const still = block.content.find((child) => child.type === 'footnote')
    assert.equal(still.content[0].content[0].text, '脚注内容', 'the note’s own text changed')
  } catch (error) {
    console.log(await app.screenshot('writing-text-footnote-fail'))
    throw error
  }
})

test('⇧↓ 扩选一行，读到的是非空选区', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-text-select')
  try {
    await openManuscript(page)
    await clickOnWords(page, { selector: '.we-prose p', index: 1, needle: '长段落' })
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+ArrowDown')
    await settle(page)

    const range = await selection(page)
    assert.ok(range, '⇧↓ 之后编辑器里仍是空选区')
    assert.ok(range.text.trim().length > 0, '选区里没有字')
    assert.ok(LONG.includes(range.text), `选区跨出了本段：「${range.text}」`)
    // The browser's own selection agrees with the editor's: the caret really
    // moved, it is not a stale state read.
    assert.equal(
      await page.evaluate(() => window.getSelection()?.toString() ?? ''),
      range.text
    )
  } catch (error) {
    console.log(await app.screenshot('writing-text-select-fail'))
    throw error
  }
})

test('三击选中整段，而不是一个词', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-text-click3')
  try {
    await openManuscript(page)
    const point = await pointOnWords(page, { selector: '.we-prose p', index: 1, needle: '第三句' })
    // Three real presses at one point inside the double-click window: that is
    // what ProseMirror counts as a triple click.
    await page.mouse.click(point.x, point.y)
    await page.mouse.click(point.x, point.y)
    await page.mouse.click(point.x, point.y)
    await settle(page)

    const range = await selection(page)
    assert.ok(range, '三击之后是空选区')
    assert.equal(range.text, LONG, '三击只选中了一部分')
  } catch (error) {
    console.log(await app.screenshot('writing-text-click3-fail'))
    throw error
  }
})

/**
 * The document the find test works on: a phrase split by a mark, a formula
 * whose LaTeX must not be searchable, a second paragraph with the same word,
 * and a paragraph long enough to have three hits of one phrase.
 */
function findDocument() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '查找替换' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '这是一段用于查找的句子，中间有加粗的' },
            { type: 'text', marks: [{ type: 'strong' }], text: '关键词' },
            { type: 'text', text: '，还有公式 ' },
            { type: 'math_inline', attrs: { latex: 'E=mc^2' } },
            { type: 'text', text: ' 和英文 Find Me。' }
          ]
        },
        { type: 'paragraph', content: [{ type: 'text', text: '第二段里也有一个关键词，用来测试下一个。' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '长段落第一句。长段落第二句。长段落第三句。' }] }
      ]
    }
  }
}

const findOpen = (page) =>
  page.evaluate(() => {
    const bar = document.querySelector('[data-landmark="we-find"]')
    return Boolean(bar && !bar.hidden)
  })

const findCount = async (page) =>
  (await page.locator('[data-landmark="we-find"] .we-find-count').innerText()).trim()

const wordLabel = async (page) =>
  (await page.locator('[data-landmark="we-word-count"]').innerText()).trim()

test('⌘F 查找、Enter 走匹配、⌥⌘F 全部替换一次撤销、字数', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-text-find', '查找', findDocument())
  try {
    await openManuscript(page)
    // The find bar ends on the paper's right edge; give the sheet a pane it
    // fits in, so that edge is the visible one (the fit floor allows a wider
    // page than a narrow pane, and the bar then ends on the pane instead).
    await page.setViewportSize({ width: 1728, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1728, undefined, { timeout: 10000 })
    await settle(page)

    // --- the word count on a settled page: the pure function on the same doc ---
    let json = await documentJson(page)
    let counted = countWords(manuscriptSchema.nodeFromJSON(json))
    assert.ok(counted > 0, 'the fixture has no words')
    await page.waitForFunction(
      (expected) =>
        document.querySelector('[data-landmark="we-word-count"]')?.textContent?.trim() === `${expected} 字`,
      counted,
      { timeout: 10_000 }
    )
    assert.equal(await wordLabel(page), `${counted} 字`)

    // --- ⌘F: the bar arrives under the toolbar, on the sheet's right edge ---
    await page.keyboard.press('Meta+f')
    await page.waitForSelector('[data-landmark="we-find"]:not([hidden])', { timeout: 5000 })
    await settle(page)
    assert.equal(await findOpen(page), true, '⌘F did not open the find bar')
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
      '查找',
      'the keyboard did not land in the find field'
    )
    const box = await page.evaluate(() => {
      const bar = document.querySelector('[data-landmark="we-find"]').getBoundingClientRect()
      const sheet = document.querySelector('.we-page').getBoundingClientRect()
      const toolbar = document.querySelector('[data-landmark="toolbar"]').getBoundingClientRect()
      return { barRight: bar.right, sheetRight: sheet.right, barTop: bar.top, toolbarBottom: toolbar.bottom }
    })
    assert.ok(Math.abs(box.barRight - box.sheetRight) <= 1, `查找条不贴着纸面右沿：${box.barRight} / ${box.sheetRight}`)
    assert.ok(box.barTop > box.toolbarBottom, '查找条压在工具条上')

    // --- typing highlights every hit and puts the selection on the first ---
    await page.keyboard.type('关键词')
    await settle(page)
    assert.equal(await findCount(page), '1/2', `the count read ${await findCount(page)}`)
    assert.equal(await page.locator('.we-find-hit').count(), 2, 'not every hit is highlighted')
    assert.equal(await page.locator('.we-find-current').count(), 1, 'the current hit is not marked')
    const first = await selection(page)
    assert.equal(first?.text, '关键词', 'the document selection is not on the first hit')

    // --- Enter walks forward, and wraps after the last hit ---
    await page.keyboard.press('Enter')
    await settle(page)
    assert.equal(await findCount(page), '2/2')
    const second = await selection(page)
    assert.equal(second?.text, '关键词')
    assert.ok(second.from > first.from, 'Enter did not move to the next hit')

    await page.keyboard.press('Enter')
    await settle(page)
    assert.equal(await findCount(page), '1/2', 'the third Enter did not wrap')
    assert.equal((await selection(page)).from, first.from, 'wrapping did not come back to the first hit')

    // --- a formula's LaTeX is not words ---
    await page.keyboard.press('Meta+a')
    await page.keyboard.type('E=mc^2')
    await settle(page)
    assert.equal(await findCount(page), '0/0', 'the formula was searched')
    assert.equal(await page.locator('.we-find-hit').count(), 0)

    // --- case-insensitive ---
    await page.keyboard.press('Meta+a')
    await page.keyboard.type('find me')
    await settle(page)
    assert.equal(await findCount(page), '1/1')
    assert.equal((await selection(page))?.text, 'Find Me', 'the lowercase query did not find the capitalised words')

    // --- Esc closes and leaves the reader on the hit ---
    await page.keyboard.press('Escape')
    await settle(page)
    assert.equal(await findOpen(page), false, 'Esc did not close the find bar')
    assert.equal((await selection(page))?.text, 'Find Me', 'Esc did not leave the selection on the hit')
    assert.equal(
      await page.evaluate(() => Boolean(document.activeElement?.classList?.contains('we-prose'))),
      true,
      'Esc did not hand the keyboard back to the page'
    )

    // --- ⌥⌘F: the replacement row, then one ⌘Z to undo the whole replacement ---
    await page.keyboard.press('Meta+Alt+f')
    await page.waitForSelector('[data-landmark="we-find"]:not([hidden])', { timeout: 5000 })
    await settle(page)
    assert.equal(
      await page.evaluate(
        () => !document.querySelector('[data-landmark="we-find"] .we-find-replace').hidden
      ),
      true,
      '⌥⌘F did not expand the replacement row'
    )

    await page.keyboard.press('Meta+a')
    await page.keyboard.type('关键词')
    await settle(page)
    // Both hits are counted; which one is current depends on where the caret
    // was (the bar reopened on 「Find Me」, later in the same paragraph).
    assert.match(await findCount(page), /^[12]\/2$/, 'the count did not show two hits')

    await page.locator('.we-find-replace .we-find-input').click({ timeout: 5000 })
    await page.keyboard.type('术语')
    await page.getByRole('button', { name: '全部替换', exact: true }).click({ timeout: 5000 })
    await settle(page)

    json = await documentJson(page)
    let flat = JSON.stringify(json)
    assert.equal(flat.includes('关键词'), false, 'some hits were not replaced')
    assert.equal((flat.match(/术语/g) ?? []).length, 2, 'the replacement did not land twice')
    const strong = json.content[1].content.find((child) => child.text === '术语')
    assert.deepEqual(strong?.marks?.map((mark) => mark.type), ['strong'], 'the replacement lost its bold')
    assert.equal(await findCount(page), '0/0')

    // One ⌘Z takes both back: the replacement was one transaction.
    await page.keyboard.press('Meta+z')
    await settle(page)
    json = await documentJson(page)
    flat = JSON.stringify(json)
    assert.equal(flat.includes('术语'), false, '⌘Z left the replacement behind')
    assert.equal((flat.match(/关键词/g) ?? []).length, 2, '⌘Z restored only one of the two hits')
    // The bar follows the document it is searching: the two hits are back on
    // the page and counted again.
    assert.equal(await page.locator('.we-find-hit').count(), 2, 'the highlights did not come back after ⌘Z')
    // The replacement left no current hit; the undo brings both back and the
    // count follows (none chosen until Enter).
    assert.equal(await findCount(page), '0/2', 'the count did not follow the undo')

    // The bar stayed open across the undo; close it from the page.
    await page.keyboard.press('Escape')
    await settle(page)
    assert.equal(await findOpen(page), false)

    // --- with a selection the count reads "选中的 / 全文 字" ---
    await clickOnWords(page, { selector: '.we-prose p', index: 1, needle: '第二段里' })
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    await settle(page)
    const range = await selection(page)
    assert.ok(range, 'the line was not selected')
    json = await documentJson(page)
    const doc = manuscriptSchema.nodeFromJSON(json)
    const selected = countRange(doc, range.from, range.to)
    assert.ok(selected > 0, 'the selection has no words')
    assert.equal(await wordLabel(page), `${selected} / ${countWords(doc)} 字`)

    // --- typing later still lands on the right total (the count is debounced) ---
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Meta+ArrowDown')
    await page.keyboard.type('新的一段。')
    await settle(page)
    json = await documentJson(page)
    const total = countWords(manuscriptSchema.nodeFromJSON(json))
    await page.waitForFunction(
      (expected) =>
        document.querySelector('[data-landmark="we-word-count"]')?.textContent?.trim() === `${expected} 字`,
      total,
      { timeout: 10_000 }
    )
  } catch (error) {
    console.log(await app.screenshot('writing-text-find-fail'))
    throw error
  }
})

// ---------------------------------------------------------------------------
// 粘贴: what a foreign clipboard keeps, and where it lands
// ---------------------------------------------------------------------------

/**
 * Puts HTML (and its text flavour) on the system clipboard, then pastes it with
 * the reader's own ⌘V.
 *
 * Electron 45 writes the clipboard as `ClipboardItem`s; the window then reads it
 * through the browser's paste event, so everything between the clipboard and the
 * document — Chromium's parser, `transformPastedHTML`, the schema — is the real
 * path. A synthetic `ClipboardEvent` (what the audit used) skips all of it.
 */
async function writeClipboard(app, { html, text }) {
  await app.app.evaluate(
    async ({ clipboard, ClipboardItem }, data) => {
      await clipboard.write([new ClipboardItem({ 'text/plain': data.text, 'text/html': data.html })])
    },
    { html, text }
  )
}

/** The first text node whose words are `needle`, anywhere in the document. */
function textNodeWith(json, needle) {
  let found = null
  const walk = (node) => {
    if (found) return
    if (node.type === 'text' && node.text.includes(needle)) {
      found = node
      return
    }
    for (const child of node.content ?? []) walk(child)
  }
  walk(json)
  return found
}

/** Words in the document, as one string per top-level block, for order assertions. */
const blockWords = (json) =>
  json.content.map((node) => (node.content ?? []).map((child) => child.text ?? `[${child.type}]`).join(''))

const WORD_PASTE_HTML = [
  '<html xmlns:o="urn:schemas-microsoft-com:office:office"><head>',
  '<meta name=Generator content="Microsoft Word 15">',
  '<style><!-- p.MsoNormal {mso-style-name:Normal; font-size:10.5pt;} --></style></head>',
  '<body lang=ZH-CN><div class=WordSection1>',
  "<p class=MsoNormal style='mso-pagination:widow-orphan;font-size:10.5pt;font-family:宋体;color:#c00000'>",
  "<b>加粗的标记</b><span style='mso-spacerun:yes'>&nbsp;</span>普通文字<o:p></o:p></p>",
  "<p class=MsoNormal align=center style='text-align:center;line-height:150%'>",
  "<span style='font-size:14pt;color:#1F4E79'>居中的段</span></p>",
  "<h1 style='mso-outline-level:1'><span lang=EN-US>Word 一级标题</span></h1>",
  '</div></body></html>'
].join('')

test('粘贴 Word 的 HTML：颜色丢掉、加粗和居中留下、一次只出一份', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-text-paste-word', '粘贴')
  try {
    await openManuscript(page)
    // The paste goes at the end of the last paragraph: one line, so the Mac's
    // end-of-line lands at the end of the paragraph (the middle of the long
    // paragraph is only the end of its first wrapped line).
    await clickOnWords(page, { selector: '.we-prose p', index: await lastParagraphIndex(page), needle: '最后一段' })
    await page.keyboard.press('Meta+ArrowRight')
    await settle(page)

    const before = await documentJson(page)
    await writeClipboard(app, {
      html: WORD_PASTE_HTML,
      text: '加粗的标记\u00a0普通文字\n居中的段\nWord 一级标题'
    })
    await page.keyboard.press('Meta+v')
    await page.waitForFunction(
      () => JSON.stringify(window.__asideWritingEditor.getManuscript().doc.toJSON()).includes('加粗的标记'),
      undefined,
      { timeout: 10_000 }
    )
    await settle(page)

    const json = await documentJson(page)
    const flat = JSON.stringify(json)

    // One paste, one copy. The audit read two of the same paragraph; the
    // clipboard now goes through the real paste event, and this counts them.
    assert.equal((flat.match(/加粗的标记/g) ?? []).length, 1, '一次粘贴出了两份内容')
    assert.equal((flat.match(/居中的段/g) ?? []).length, 1, '一次粘贴出了两份内容')

    // Bold survives, and nothing else about the run does: no colour, no font,
    // no size, no line height, no `mso-*`, no `<o:p>`.
    const bold = textNodeWith(json, '加粗的标记')
    assert.deepEqual(bold.marks?.map((mark) => mark.type), ['strong'], '加粗丢失了')
    const plain = textNodeWith(json, '普通文字')
    assert.equal(plain.marks, undefined, '普通文字带上了标记')
    assert.equal(plain.text, '\u00a0普通文字', `加粗之后多出了字：「${plain.text}」`)

    // The paragraph's alignment is the schema's own `align`, read back from the
    // style; the colour that sat next to it in the same style is gone because no
    // mark can hold it.
    assert.equal(blockWith(json, '居中的段').attrs.align, 'center', '居中丢失了')

    // A Word heading keeps its level (h1 is this schema's level 1).
    const heading = json.content.find((node) => node.type === 'heading')
    assert.ok(heading, '标题没有变成标题')
    assert.equal(heading.attrs.level, 1)
    assert.equal(heading.content[0].text, 'Word 一级标题')

    // The paste split nothing into a footnote: the two paragraphs are paragraphs.
    assert.equal(flat.includes('footnote'), false, '粘贴被包成了脚注')
    assert.deepEqual(
      blockWords(json).slice(5),
      ['加粗的标记\u00a0普通文字', '居中的段', 'Word 一级标题'],
      '粘贴的段落顺序或数量不对'
    )

    // The whole paste is one step of history.
    await page.keyboard.press('Meta+z')
    await settle(page)
    assert.deepEqual(blockWords(await documentJson(page)), blockWords(before), '一次 ⌘Z 没有收回整次粘贴')
  } catch (error) {
    console.log(await app.screenshot('writing-text-paste-word-fail'))
    throw error
  }
})

test('粘贴整段到一行中间：按行拆开，不包成脚注', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-text-paste-mid', '行中')
  try {
    await openManuscript(page)
    // The caret in the middle of the long paragraph, put there by a press on the
    // words — the place where ProseMirror's own paste wraps the content in the
    // first inline node that can hold it, which in this schema is a footnote.
    await clickOnWords(page, { selector: '.we-prose p', index: 1, needle: '第二句' })
    await settle(page)
    const caret = await page.evaluate(() => {
      const selection = window.getSelection()
      return selection?.anchorNode?.textContent?.slice(0, selection.anchorOffset) ?? null
    })
    assert.ok(caret && LONG.startsWith(caret), `光标不在长段落里：「${caret}」`)

    await writeClipboard(app, {
      html: '<p style="color:#c00000;font-family:宋体;mso-line-height:1.5">中途的段</p><p>第二段</p>',
      text: '中途的段\n第二段'
    })
    await page.keyboard.press('Meta+v')
    await page.waitForFunction(
      () => JSON.stringify(window.__asideWritingEditor.getManuscript().doc.toJSON()).includes('中途的段'),
      undefined,
      { timeout: 10_000 }
    )
    await settle(page)

    const json = await documentJson(page)
    const words = blockWords(json)
    assert.equal(JSON.stringify(json).includes('footnote'), false, `粘贴被包成了脚注：${JSON.stringify(blockWords(json))}`)
    assert.equal((JSON.stringify(json).match(/中途的段/g) ?? []).length, 1, '一次粘贴出了两份')

    // The line was split where the caret was, and the two halves still make the
    // paragraph the reader had.
    const at = words.indexOf('中途的段')
    assert.equal(words[at + 1], '第二段')
    assert.equal(words[at - 1] + words[at + 2], LONG, '拆行之后少了或多了字')
    assert.equal(caret, words[at - 1], '拆行不在光标处')

    // The colour went, the paragraphs stayed paragraphs.
    for (const text of ['中途的段', '第二段']) {
      const node = textNodeWith(json, text)
      assert.equal(node.marks, undefined, `${text} 带上了标记`)
    }
    assert.equal(blockWith(json, '中途的段').attrs.align, null)
  } catch (error) {
    console.log(await app.screenshot('writing-text-paste-mid-fail'))
    throw error
  }
})

test('⇧⌘V 粘贴为纯文本：段落不带任何标记', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-text-paste-plain', '纯文本')
  try {
    await openManuscript(page)
    await clickOnWords(page, { selector: '.we-prose p', index: await lastParagraphIndex(page), needle: '最后一段' })
    await page.keyboard.press('Meta+ArrowRight')
    await settle(page)

    await writeClipboard(app, {
      html: '<b>纯文本甲</b><p style="text-align:center;color:red">纯文本乙</p>',
      text: '纯文本甲\n纯文本乙'
    })
    // The clipboard is read through `navigator.clipboard`, which is asynchronous:
    // the words are the condition, not a wait.
    await page.keyboard.press('Meta+Shift+v')
    await page.waitForFunction(
      () => JSON.stringify(window.__asideWritingEditor.getManuscript().doc.toJSON()).includes('纯文本甲'),
      undefined,
      { timeout: 10_000 }
    )
    await settle(page)

    const json = await documentJson(page)
    const flat = JSON.stringify(json)
    const first = textNodeWith(json, '纯文本甲')
    const second = textNodeWith(json, '纯文本乙')
    assert.ok(first && second, '⇧⌘V 没有插入文字')
    assert.equal(first.marks, undefined, '纯文本粘贴带上了加粗')
    assert.equal(second.marks, undefined, '纯文本粘贴带上了标记')
    assert.equal((flat.match(/纯文本甲/g) ?? []).length, 1, '一次粘贴出了两份')
    assert.deepEqual(blockWords(json).slice(5), ['纯文本甲', '纯文本乙'], '纯文本没有按行拆成段落')
    assert.equal(blockWith(json, '纯文本乙').attrs.align, null, '纯文本粘贴带上了居中')
  } catch (error) {
    console.log(await app.screenshot('writing-text-paste-plain-fail'))
    throw error
  }
})

/**
 * A drag, as far as this harness can make one.
 *
 * Measured, not assumed: `page.mouse` down/move/up fires no `dragstart` in this
 * window, and `Input.setInterceptDrags` never reports a drag either, so Chromium
 * here never starts a native drag. What is dispatched instead is the pair of
 * events the browser would send, with a real `DataTransfer` and real coordinates:
 * the editor's own `dragstart` handler serialises the selection into it, and the
 * drop goes through `prosemirror-view`'s own drop path. Only the source of the
 * events is a stand-in.
 */
async function dragWordsTo(page, { from, to }) {
  return page.evaluate(
    ({ from, to }) => {
      const prose = document.querySelector('.we-prose')
      const data = new DataTransfer()
      prose.dispatchEvent(
        new DragEvent('dragstart', {
          dataTransfer: data,
          clientX: from.x,
          clientY: from.y,
          bubbles: true,
          cancelable: true
        })
      )
      const target = document.elementFromPoint(to.x, to.y)
      const over = new DragEvent('dragover', {
        dataTransfer: data,
        clientX: to.x,
        clientY: to.y,
        bubbles: true,
        cancelable: true
      })
      target.dispatchEvent(over)
      const cursor = document.querySelector('[class*="prosemirror-dropcursor"]')
      target.dispatchEvent(
        new DragEvent('drop', {
          dataTransfer: data,
          clientX: to.x,
          clientY: to.y,
          bubbles: true,
          cancelable: true
        })
      )
      prose.dispatchEvent(new DragEvent('dragend', { dataTransfer: data, bubbles: true }))
      return { dropCursor: Boolean(cursor), data: data.getData('text/plain') }
    },
    { from, to }
  )
}

test('拖动选中文字到别处：移动、有落点提示、一步撤销', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-text-drag', '拖动')
  try {
    await openManuscript(page)
    const before = await documentJson(page)
    const last = await lastParagraphIndex(page)
    // Select the last paragraph's words with real keys.
    await clickOnWords(page, { selector: '.we-prose p', index: last, needle: '最后一段' })
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    await settle(page)
    const selected = await selection(page)
    assert.ok(selected?.text.startsWith('最后一段'), '没有选中要拖的文字')

    const from = await pointOnWords(page, { selector: '.we-prose p', index: last, needle: '最后一段' })
    const to = await pointOnWords(page, { selector: '.we-prose p', index: 0, needle: '第一段' })
    const dragged = await dragWordsTo(page, { from, to })
    assert.equal(dragged.data.includes('最后一段'), true, 'dragstart 没有把选中的文字放进剪贴板')
    assert.equal(dragged.dropCursor, true, '拖动时没有落点提示')
    await settle(page)

    let json = await documentJson(page)
    let words = blockWords(json)
    assert.equal((JSON.stringify(json).match(/最后一段/g) ?? []).length, 1, '拖动变成了复制')
    assert.equal(words[1].startsWith('最后一段'), true, `拖动的文字不在落点：${words[1]}`)
    assert.equal(
      json.content.length,
      before.content.length,
      `移动改变了块数：${JSON.stringify(words)}`
    )

    // One ⌘Z puts it back: the move was one transaction.
    await page.keyboard.press('Meta+z')
    await settle(page)
    json = await documentJson(page)
    words = blockWords(json)
    assert.equal(words[1], FIRST, '⌘Z 没有把落点那一段还原')
    assert.equal(words[2], LONG, '⌘Z 没有还原后面的段落')
    assert.equal(words.filter((line) => line.includes('最后一段')).length, 1, '⌘Z 之后文字丢了')
    assert.equal(words[words.length - 1], '最后一段。', '⌘Z 没有把文字放回原处')
  } catch (error) {
    console.log(await app.screenshot('writing-text-drag-fail'))
    throw error
  }
})

/** The index among `.we-prose p` of the paragraph holding `needle`. */
function paragraphIndexWith(page, needle) {
  return page.evaluate((text) => {
    const paragraphs = [...document.querySelectorAll('.we-prose p')]
    return paragraphs.findIndex((paragraph) => paragraph.textContent.includes(text))
  }, needle)
}

async function lastParagraphIndex(page) {
  const index = await paragraphIndexWith(page, '最后一段')
  assert.ok(index >= 0, '找不到「最后一段」那一段')
  return index
}

/** Two ordered lists in a row, which is what Word's 重新编号 / 继续编号 are about. */
function numberedDoc() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '编号' }] },
        { type: 'ordered_list', attrs: { order: 1 }, content: [item('第一项'), item('第二项')] },
        { type: 'ordered_list', attrs: { order: 1 }, content: [item('第三项'), item('第四项')] }
      ]
    }
  }
}

test('有序列表的右键菜单给出「重新从 1 开始」和「继续上一列表编号」', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-text-numbering', '编号', numberedDoc())
  try {
    await openManuscript(page)
    // The right click a menu surface would forward: the position under the
    // pointer, and the element it landed on. The caret is put inside the second
    // list first, the way a press would leave it.
    const inList = await page.evaluate(() => {
      const json = window.__asideWritingEditor.getManuscript().doc.toJSON()
      const size = (node) =>
        node.type === 'text' ? node.text.length : 2 + (node.content ?? []).reduce((sum, child) => sum + size(child), 0)
      let pos = 0
      for (const block of json.content.slice(0, 2)) pos += size(block)
      window.__asideWritingEditor.seek(pos + 3, pos + 3)
      return pos + 3
    })
    await settle(page)
    const rows = await page.evaluate((pos) => {
      const editor = window.__asideWritingEditor
      const list = document.querySelectorAll('.we-prose ol')[1]
      return editor.contextMenuAt(pos, list).map((group) => ({
        id: group.id,
        items: group.items.map((row) => ({ label: row.label, disabled: row.disabled === true }))
      }))
    }, inList)
    assert.deepEqual(rows, [
      {
        id: 'list',
        items: [
          { label: '重新从 1 开始', disabled: true },
          { label: '继续上一列表编号', disabled: false }
        ]
      }
    ])

    // In body text there is no list row at all.
    const body = await page.evaluate(() => {
      const editor = window.__asideWritingEditor
      const title = document.querySelector('.we-prose h1, .we-prose .manuscript-title')
      editor.seek(2, 2)
      return editor.contextMenuAt(2, title).map((group) => group.id)
    })
    assert.deepEqual(body, [])
  } catch (error) {
    console.log(await app.screenshot('writing-text-numbering-fail'))
    throw error
  }
})

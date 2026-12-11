import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, writeManuscript } from '../scripts/e2eWriting.mjs'
import { frames, goto, launchApp, settle } from './harness.mjs'

/**
 * 图片, end to end: the picture is selected by a press, scaled by a corner,
 * dragged to another place, aligned, opened at its own size and deleted.
 *
 * Every press here is a real pointer at coordinates measured from the page
 * (`page.mouse`), never `.click()` on an element: what these gestures have to
 * survive is the browser's own hit testing — a handle under the pointer, a
 * figure's caption in the way, the sticky bar above the sheet — and an
 * element-targeted click would answer whether the handler exists, not whether
 * the reader can reach it.
 *
 * The picture enters the document the way a reader's does: pasted through the
 * editor's own clipboard handler, which stores the bytes through `saveAsset`
 * and inserts a figure. The document is then read back from the editor after
 * every gesture, so "the width changed" means the *document* changed, which is
 * what the exporters and the saved file see.
 */

const FIGURE_BYTES = readFileSync(
  join(import.meta.dirname, '..', 'tests', 'fixtures', 'writing', 'assets', 'pipeline.png')
)
/** The fixture is 480×200, so a scaled picture has a ratio that is easy to read. */
const NATURAL = { width: 480, height: 200 }

async function boot(t, label, { theme = 'light', seed }) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.preferences = { theme }
      await writeSettings(userData, settings)
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      return { project, ...(seed ? await seed({ userData, root: project }) : {}) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** A title and two paragraphs: the picture is pasted in later, as a reader would. */
function textDocument(title, paragraphs) {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: title }] },
        ...paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
      ]
    }
  }
}

const PARAGRAPHS = ['第一段正文，图要挪到这之前。', '第二段正文，图要落在这之后。']

async function seedText({ root }) {
  return writeManuscript(root, '带图', textDocument('图与版式', PARAGRAPHS))
}

async function openManuscript(page, folder = '带图') {
  await goto(page, { kind: 'manuscript', projectId: 'p1', folder })
  await page.waitForSelector('.we-page', { timeout: 10000 })
  await settle(page)
}

/** The box of one element, in the page's own coordinates. */
async function boxOf(page, selector) {
  const box = await page.evaluate((sel) => {
    const element = document.querySelector(sel)
    if (!element) return null
    const rect = element.getBoundingClientRect()
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
  }, selector)
  assert.ok(box, `页面上没有 ${selector}`)
  return box
}

const middle = (box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 })

/** The document's figures, read from the editor rather than from the pixels. */
async function figures(page) {
  return page.evaluate(() =>
    window.__asideWritingEditor
      .getManuscript()
      .doc.toJSON()
      .content.filter((node) => node.type === 'figure')
  )
}

/** The top-level blocks of the document, as types: the order a move changed. */
async function outline(page) {
  return page.evaluate(() =>
    window.__asideWritingEditor
      .getManuscript()
      .doc.toJSON()
      .content.map((node) =>
        node.type === 'paragraph' ? `p:${(node.content ?? []).map((child) => child.text ?? '').join('').slice(0, 4)}` : node.type
      )
  )
}

/**
 * The page's scale: screen pixels per layout pixel.
 *
 * The sheet opens fitted to the reading column — a `transform: scale()` on
 * `.we-sheet`, the factor on the editor's root in `data-zoom` (0.69 with the
 * right column open at 1280) — so a picture the document says is 480 wide is 334
 * pixels wide on screen. Read from the sheet's own box, the way the editor reads
 * it, and 1 when there is no sheet yet.
 */
async function pageScale(page) {
  return page.evaluate(() => {
    const sheet = document.querySelector('.we-sheet')
    if (!sheet || !(sheet.offsetWidth > 0)) return 1
    const scale = sheet.getBoundingClientRect().width / sheet.offsetWidth
    return Number.isFinite(scale) && scale > 0 ? scale : 1
  })
}

/** The picture as the document has it and as the screen draws it. */
async function pictureWidths(page) {
  const [figure] = await figures(page)
  const drawn = await page.evaluate(() => {
    const picture = document.querySelector('[data-landmark="we-image"] img')
    return picture ? picture.getBoundingClientRect().width : 0
  })
  return { stored: Number(figure.content[0].attrs.width), drawn }
}

/** What the page says about the picture's selection: frame, corners, strip. */
async function selectionState(page) {
  return page.evaluate(() => {
    const figure = document.querySelector('figure.ProseMirror-selectednode')
    const strip = document.querySelector('.we-image-bar')
    return {
      figure: Boolean(figure),
      pictureInFigure: Boolean(figure?.querySelector('[data-landmark="we-image"]')),
      handles: [...document.querySelectorAll('[data-landmark="we-image-handle"]')].filter(
        (handle) => handle.getBoundingClientRect().width > 0
      ).length,
      strip: Boolean(strip && !strip.hidden),
      labels: strip ? [...strip.querySelectorAll('button')].map((button) => button.getAttribute('aria-label')) : []
    }
  })
}

/** Pastes the fixture through the editor's clipboard handler, as a reader would. */
async function pastePicture(page) {
  await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
    const file = new File([bytes], 'pipeline.png', { type: 'image/png' })
    const data = new DataTransfer()
    data.items.add(file)
    document.querySelector('.we-prose')?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    )
  }, FIGURE_BYTES.toString('base64'))
  // The editor awaits `saveAsset` before inserting the figure, so a decoded
  // picture of the fixture's size is the condition: the document names it, and it
  // is laid out at that width. Not at that many *screen* pixels — the page is
  // fitted to the column, so 480 of its own pixels are 334 on screen.
  await page.waitForFunction(
    (natural) => {
      const picture = document.querySelector('[data-landmark="we-image"] img')
      return Boolean(
        picture &&
          picture.complete &&
          picture.naturalWidth === natural.width &&
          picture.offsetWidth === natural.width
      )
    },
    NATURAL,
    { timeout: 20000 }
  )
  await settle(page)
}

test('图片：单击选中、拖角缩放、⌘Z 复原、拖动换位', { timeout: 150_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-image-gestures', { seed: seedText })
  try {
    await openManuscript(page)

    // Paste with the caret in the first paragraph: the figure lands between the
    // two paragraphs, which is where the move and the Backspace below need it.
    const first = await boxOf(page, '.we-prose > p')
    // The caret goes to the end of the line. ⌘→, not End: in a contenteditable on
    // macOS, End scrolls the pane to the document's end and leaves the caret —
    // which put the picture this paste inserts above the viewport.
    await page.mouse.click(first.left + 6, first.top + 8)
    await page.keyboard.press('Meta+ArrowRight')
    await pastePicture(page)
    assert.deepEqual(await outline(page), ['title', 'p:第一段正', 'figure', 'p:第二段正'])

    // 1. A press on the picture selects the figure: a frame, four corners and the
    //    strip above it.
    const picture = middle(await boxOf(page, '[data-landmark="we-image"] img'))
    await page.mouse.click(picture.x, picture.y)
    await settle(page)
    const selected = await selectionState(page)
    assert.equal(selected.figure, true, '单击图片没有选中 figure')
    assert.equal(selected.pictureInFigure, true)
    assert.equal(selected.handles, 4, '选中后不是四角手柄')
    assert.equal(selected.strip, true, '选中后没有浮条')
    for (const label of ['靠左', '居中', '靠右', '替换图片', '看原图'])
      assert.ok(selected.labels.includes(label), `浮条上没有「${label}」：${selected.labels.join('、')}`)

    // 2. The bottom-right corner dragged 200 screen pixels to the left: narrower,
    //    same ratio, and the edge follows the pointer for exactly those 200. The
    //    width the document gets is the page's own pixels, which are larger than
    //    the screen's while the page is fitted to the column.
    const scale = await pageScale(page)
    const before = await pictureWidths(page)
    const corner = middle(await boxOf(page, '[data-landmark="we-image-handle"][data-corner="se"]'))
    await page.mouse.move(corner.x, corner.y)
    await page.mouse.down()
    await page.mouse.move(corner.x - 200, corner.y, { steps: 10 })
    // The width is on screen while the pointer is still down, as a share of the
    // column: the number the reader watches.
    const chip = await page.evaluate(() => {
      const label = document.querySelector('.we-image-size')
      return label && !label.hidden ? label.textContent : null
    })
    assert.match(String(chip), /^\d+%$/, `拖动中没有显示百分比：${String(chip)}`)
    await page.mouse.up()
    await settle(page)

    const [scaled] = await figures(page)
    const image = scaled.content[0]
    const expected = NATURAL.width - 200 / scale
    assert.ok(image.attrs.width < NATURAL.width, `拖动后宽度没有变小：${image.attrs.width}`)
    assert.ok(
      Math.abs(image.attrs.width - expected) <= 3,
      `宽度应为 ${expected.toFixed(0)} 上下（200 屏幕像素 ÷ ${scale.toFixed(3)}），实际 ${image.attrs.width}`
    )
    const after = await pictureWidths(page)
    assert.ok(
      Math.abs(before.drawn - after.drawn - 200) <= 3,
      `屏幕上的宽度应缩小 200，实际 ${(before.drawn - after.drawn).toFixed(1)}`
    )
    assert.ok(
      Math.abs(image.attrs.width / image.attrs.height - NATURAL.width / NATURAL.height) < 0.02,
      `比例变了：${image.attrs.width}×${image.attrs.height}`
    )

    // 3. One ⌘Z takes the whole gesture back.
    await page.keyboard.press('Meta+z')
    await settle(page)
    const [restored] = await figures(page)
    assert.equal(restored.content[0].attrs.width, NATURAL.width)
    assert.equal(restored.content[0].attrs.height, NATURAL.height)

    // 4. Dragging the picture above the first paragraph moves the whole figure.
    const from = middle(await boxOf(page, '[data-landmark="we-image"] img'))
    const target = await boxOf(page, '.we-prose > p')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(target.left + 40, target.top + 3, { steps: 12 })
    // The seam under the pointer is drawn while the button is still down.
    const line = await page.evaluate(() => {
      const drop = document.querySelector('.we-image-drop')
      return drop && !drop.hidden ? drop.getBoundingClientRect().height : 0
    })
    assert.ok(line > 0, '拖动时没有落点指示线')
    await page.mouse.up()
    await settle(page)
    assert.deepEqual(await outline(page), ['title', 'figure', 'p:第一段正', 'p:第二段正'])

    // The undo of a move is one step as well, and it puts the figure back.
    await page.keyboard.press('Meta+z')
    await settle(page)
    assert.deepEqual(await outline(page), ['title', 'p:第一段正', 'figure', 'p:第二段正'])
  } catch (error) {
    console.log(await app.screenshot('writing-image-gestures-fail'))
    throw error
  }
})

test('图片：对齐高亮、双击看原图、右键菜单、Delete 删除并可撤销', { timeout: 150_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-image-actions', { seed: seedText })
  try {
    await openManuscript(page)
    const first = await boxOf(page, '.we-prose > p')
    await page.mouse.click(first.left + 6, first.top + 8)
    await page.keyboard.press('Meta+ArrowRight')
    await pastePicture(page)

    const picture = middle(await boxOf(page, '[data-landmark="we-image"] img'))
    await page.mouse.click(picture.x, picture.y)
    await settle(page)

    // 靠左 then 居中: the figure carries the layout group's own attribute, and
    // the strip's pressed state follows it.
    const press = async (label) => {
      const button = middle(await boxOf(page, `.we-image-bar button[aria-label="${label}"]`))
      await page.mouse.click(button.x, button.y)
      await settle(page)
    }
    await press('靠左')
    assert.equal((await figures(page))[0].attrs.align, 'left')
    const pressed = await page.evaluate(() =>
      [...document.querySelectorAll('.we-image-bar button')].map((button) => [
        button.getAttribute('aria-label'),
        button.getAttribute('aria-pressed')
      ])
    )
    assert.deepEqual(
      pressed.filter(([, state]) => state === 'true').map(([label]) => label),
      ['靠左']
    )
    await press('居中')
    assert.equal((await figures(page))[0].attrs.align, 'center')

    // 看原图 by double press: the picture at its own size, closed by Esc.
    const centre = middle(await boxOf(page, '[data-landmark="we-image"] img'))
    await page.mouse.dblclick(centre.x, centre.y)
    await page.waitForFunction(() => {
      const frame = document.querySelector('.we-image-full')
      const shown = frame?.querySelector('img')
      return Boolean(frame && !frame.hidden && shown?.complete && shown.naturalWidth === 480)
    }, undefined, { timeout: 10000 })
    const full = await page.evaluate(() => {
      const shown = document.querySelector('.we-image-full img')
      const rect = shown?.getBoundingClientRect()
      return rect ? { width: Math.round(rect.width), height: Math.round(rect.height) } : null
    })
    // The original size, not the drawn one: the fixture is 480×200.
    assert.deepEqual(full, { width: 480, height: 200 })
    await page.keyboard.press('Escape')
    await settle(page)
    assert.equal(await page.evaluate(() => document.querySelector('.we-image-full')?.hidden ?? true), true)

    // The right-click menu's rows for a press on the picture.
    const rows = await page.evaluate(() => {
      const target = document.querySelector('[data-landmark="we-image"]')
      return window.__asideWritingEditor
        .contextMenuAt(0, target)
        .flatMap((group) => group.items.map((item) => `${group.id}:${item.label}`))
    })
    assert.deepEqual(rows, [
      'image:替换图片',
      'image:看原图',
      'image:靠左',
      'image:居中',
      'image:靠右',
      'image:删除'
    ])

    // 1. Backspace at the start of the paragraph under the picture selects it;
    //    it takes a second press (Delete) to take it away.
    const below = await boxOf(page, '.we-prose > p:nth-of-type(2)')
    await page.mouse.click(below.left + 6, below.top + 8)
    await page.keyboard.press('Meta+ArrowLeft')
    await page.keyboard.press('Backspace')
    await settle(page)
    assert.equal((await selectionState(page)).figure, true, '图后段首退格没有先选中图')
    assert.equal((await figures(page)).length, 1, '第一次退格就删掉了图')

    // The second press is the one that takes it away, caption and all.
    await page.keyboard.press('Backspace')
    await settle(page)
    assert.deepEqual(await outline(page), ['title', 'p:第一段正', 'p:第二段正'])
    assert.equal((await figures(page)).length, 0, '第二次退格没有删掉 figure')
    const caption = await page.evaluate(() => document.querySelector('.we-page')?.textContent?.includes('图 1') ?? false)
    assert.equal(caption, false, '图题跟着图一起删掉')

    // And the deletion is one undo step.
    await page.keyboard.press('Meta+z')
    await settle(page)
    assert.equal((await figures(page)).length, 1, '⌘Z 没有把图找回来')

    // Delete on a picture the reader pressed does the same, in one press.
    const again = middle(await boxOf(page, '[data-landmark="we-image"] img'))
    await page.mouse.click(again.x, again.y)
    await page.keyboard.press('Delete')
    await settle(page)
    assert.equal((await figures(page)).length, 0, 'Delete 没有删掉 figure')
  } catch (error) {
    console.log(await app.screenshot('writing-image-actions-fail'))
    throw error
  }
})

test('替换图片：保留宽度与图题', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-image-replace', {
    seed: async ({ root }) => {
      const dir = await writeManuscript(root, '带图', {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [
            { type: 'title', content: [{ type: 'text', text: '图与版式' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '第一段正文。' }] },
            {
              type: 'figure',
              attrs: { id: 'f1', align: 'center' },
              content: [
                { type: 'image', attrs: { src: 'assets/pipeline.png', alt: '整体流程', width: 480, height: 200 } },
                { type: 'figure_caption', content: [{ type: 'text', text: '示意图' }] }
              ]
            },
            { type: 'paragraph', content: [{ type: 'text', text: '第二段正文。' }] }
          ]
        }
      })
      await writeFile(join(dir, 'assets', 'pipeline.png'), FIGURE_BYTES)
      return { dir }
    }
  })
  try {
    await openManuscript(page)
    await page.waitForFunction(() => {
      const picture = document.querySelector('[data-landmark="we-image"] img')
      return Boolean(picture && picture.complete && picture.naturalWidth === 480)
    }, undefined, { timeout: 15000 })
    const picture = middle(await boxOf(page, '[data-landmark="we-image"] img'))
    await page.mouse.click(picture.x, picture.y)
    await settle(page)
    // The system picker is answered by the harness: nothing is shown on screen.
    const choosing = page.waitForEvent('filechooser', { timeout: 8000 })
    const button = middle(await boxOf(page, '.we-image-bar button[aria-label="替换图片"]'))
    await page.mouse.click(button.x, button.y)
    const chooser = await choosing
    await chooser.setFiles(join(import.meta.dirname, '..', 'tests', 'fixtures', 'writing', 'assets', 'photo.png'))
    await page.waitForFunction(
      (before) => {
        const img = document.querySelector('[data-landmark="we-image"] img')
        return Boolean(img && img.complete && img.naturalWidth > 0 && img.getAttribute('src') !== before)
      },
      await page.evaluate(() => document.querySelector('[data-landmark="we-image"] img')?.getAttribute('src')),
      { timeout: 15000 }
    )
    await settle(page)
    const [figure] = await figures(page)
    assert.equal(figure.content[0].attrs.width, 480, '替换后宽度没有保留')
    assert.match(figure.content[0].attrs.src, /^assets\/[a-f0-9]{64}\.png$/)
    assert.equal(figure.content[1].content[0].text, '示意图', '替换后图题变了')
  } catch (error) {
    console.log(await app.screenshot('writing-image-replace-fail'))
    throw error
  }
})

test('截图：选中态与拖动中，浅色深色各一张', { timeout: 150_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-image-shots', {
    seed: async ({ root }) => writeManuscript(root, '带图', textDocument('图与版式', PARAGRAPHS))
  })
  try {
    await openManuscript(page)
    // The figure enters through the editor's own paste handler, so the
    // screenshot shows the same picture the gestures above work on, and the
    // autosave is what carries it across the theme change's reload.
    const first = await boxOf(page, '.we-prose > p')
    await page.mouse.click(first.left + 6, first.top + 8)
    await page.keyboard.press('Meta+ArrowRight')
    await pastePicture(page)
    await page.waitForFunction(
      () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
      undefined,
      { timeout: 15000 }
    )

    /** The two states this file is evidence for, in whichever theme is on. */
    const shots = async (theme) => {
      const picture = middle(await boxOf(page, '[data-landmark="we-image"] img'))
      await page.mouse.click(picture.x, picture.y)
      await settle(page)
      console.log(await app.screenshot(`image-selected-${theme}`))

      // Mid-drag: the picture has let go of the ink and the seam under the
      // pointer is drawn. Far enough to reach the paragraph under the picture —
      // the seam only appears where the figure could really land, and right
      // below itself is not a move.
      await page.mouse.move(picture.x, picture.y)
      await page.mouse.down()
      await page.mouse.move(picture.x, picture.y + 310, { steps: 16 })
      await frames(page, 3)
      console.log(await app.screenshot(`image-dragging-${theme}`))
      await page.mouse.up()
      await settle(page)
      // Put the figure back where it was, for the next theme's frame.
      await page.keyboard.press('Meta+z')
      await settle(page)
    }

    await shots('light')

    // The reader's own appearance setting, then the reload it takes: the same
    // window, the same manuscript, the other theme.
    await page.evaluate(async () => {
      const settings = await window.api.getSettings()
      await window.api.saveSettings({
        ...settings,
        preferences: { ...(settings.preferences ?? {}), theme: 'dark' }
      })
    })
    await page.reload()
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', undefined, {
      timeout: 15000
    })
    await openManuscript(page)
    await shots('dark')
  } catch (error) {
    console.log(await app.screenshot('writing-image-shots-fail'))
    throw error
  }
})

// --- the page's zoom --------------------------------------------------------
//
// `⌘+` / `⌘-` scale the page, and the group's numbers must survive it: a stored
// width is a document unit, not a screen pixel. The bug these scenarios pin down
// was a gesture that mixed the two — at 67% a +40px drag stored a width 118
// smaller, and at 150% the same drag stored nothing, because the picture was
// already clamped to a column it had silently exceeded.
//
// The zoom is the reader's own: ⌘= and ⌘- walk the stops the file reader uses
// (`zoom.ts`), the sheet is painted larger with a `transform: scale()` while its
// layout — and therefore its own CSS pixels — stay as they are, and the editor's
// root carries the factor in `data-zoom`.

const ZOOMS = [0.67, 1, 1.5]

/** Presses ⌘= / ⌘- (⌘0 at fit) until `data-zoom` is `factor`. */
async function zoomTo(page, factor) {
  const settled = () =>
    page.evaluate(() => Number(document.querySelector('.we')?.dataset.zoom ?? 1))
  let value = await settled()
  for (let step = 0; step < 12 && Math.abs(value - factor) > 1e-6; step += 1) {
    const was = value
    await page.keyboard.press(was < factor ? 'Meta+=' : was > factor ? 'Meta+-' : 'Meta+0')
    await page.waitForFunction(
      (previous) => Number(document.querySelector('.we')?.dataset.zoom ?? 1) !== previous,
      was,
      { timeout: 5000 }
    )
    await settle(page)
    value = await settled()
  }
  assert.equal(value, factor, `缩放没有走到 ${factor}`)
  // The factor the page reports and the factor it paints are one number: the two
  // widths this scenario subtracts are read from either side of it.
  const painted = await page.evaluate(() => {
    const sheet = document.querySelector('.we-sheet')
    return sheet ? sheet.getBoundingClientRect().width / sheet.offsetWidth : 1
  })
  assert.ok(Math.abs(painted - value) <= 0.01, `缩放 ${value} 画出来是 ${painted}`)
}

test(
  '图片：67% / 100% / 150% 缩放下拖角，存下的是文档单位，屏幕上是手指走的距离',
  { timeout: 150_000 },
  async (t) => {
    const { app, page } = await boot(t, 'writing-image-zoom', { seed: seedText })
    try {
      await openManuscript(page)

      // The picture goes in at the page's own scale (fitted to the column), and
      // every drag below is a distance the reader's hand travelled on screen.
      const first = await boxOf(page, '.we-prose > p')
      await page.mouse.click(first.left + 6, first.top + 8)
      await page.keyboard.press('Meta+ArrowRight')
      await pastePicture(page)

      const centre = middle(await boxOf(page, '[data-landmark="we-image"] img'))
      await page.mouse.click(centre.x, centre.y)
      await settle(page)
      // Well under the column: a picture held at `max-width` cannot be widened at
      // all, so one clamped by the column would hide the very numbers below.
      const corner = middle(await boxOf(page, '[data-landmark="we-image-handle"][data-corner="se"]'))
      await page.mouse.move(corner.x, corner.y)
      await page.mouse.down()
      await page.mouse.move(corner.x - 200, corner.y, { steps: 10 })
      await page.mouse.up()
      await settle(page)
      const small = await pictureWidths(page)
      assert.ok(small.stored < NATURAL.width / 2, `起点的宽度没有缩小：${small.stored}`)

      for (const zoom of ZOOMS) {
        await zoomTo(page, zoom)

        // The picture is pressed again after the scale changed, as a reader would
        // after pressing ⌘+: it is also what re-places the strip.
        const at = await boxOf(page, '[data-landmark="we-image"] img')
        await page.mouse.click(at.left + at.width / 2, at.top + at.height * 0.7)
        await settle(page)
        assert.equal((await selectionState(page)).strip, true, `${zoom}：选中图片后没有浮条`)

        // The strip straddles the picture's top edge, centred on it — at every
        // zoom, because it hangs off a screen-space box and lives outside the
        // transformed sheet, so the scale is applied to the picture once and not
        // again to the surface pointing at it.
        const strip = await boxOf(page, '.we-image-bar')
        const picture = await boxOf(page, '[data-landmark="we-image"] img')
        assert.ok(
          Math.abs(strip.left + strip.width / 2 - (picture.left + picture.width / 2)) <= 2,
          `${zoom}：浮条没有对准图片（浮条中心 ${strip.left + strip.width / 2}，图片中心 ${picture.left + picture.width / 2}）`
        )
        assert.ok(
          Math.abs(strip.top + strip.height / 2 - picture.top) <= 2,
          `${zoom}：浮条的腰不在图片上沿（${strip.top + strip.height / 2} vs ${picture.top}）`
        )

        // The corner dragged 40 screen pixels to the right.
        const before = await pictureWidths(page)
        const handle = middle(
          await boxOf(page, '[data-landmark="we-image-handle"][data-corner="se"]')
        )
        await page.mouse.move(handle.x, handle.y)
        await page.mouse.down()
        await page.mouse.move(handle.x + 40, handle.y, { steps: 8 })
        await page.mouse.up()
        await settle(page)
        const after = await pictureWidths(page)

        const expected = 40 / zoom
        assert.ok(
          Math.abs(after.stored - before.stored - expected) <= expected * 0.03,
          `${zoom}：存下的宽度应变化 ${expected.toFixed(1)}，实际 ${after.stored - before.stored}`
        )
        assert.ok(
          Math.abs(after.drawn - before.drawn - 40) <= 3,
          `${zoom}：屏幕上的宽度应变化 40，实际 ${(after.drawn - before.drawn).toFixed(1)}`
        )

        // One press, one undo: the next factor starts from the same picture.
        await page.keyboard.press('Meta+z')
        await settle(page)
        assert.equal((await pictureWidths(page)).stored, before.stored, `${zoom}：撤销没有回到原点`)
      }
    } catch (error) {
      console.log(await app.screenshot('writing-image-zoom-fail'))
      throw error
    }
  }
)

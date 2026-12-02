import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { launchApp, settle, waitUntil } from './harness.mjs'

/**
 * Typing in a note must not move the text under the caret.
 *
 * Autosave rewrites the note in the store, and a rewrite that re-mounted or
 * re-measured the editor would scroll it — the reader sees their line jump every
 * 400 ms of typing. The editor's own top offset is measured before and after a
 * burst of typing that crosses several autosaves.
 */

const BURSTS = ['第一句话。', '第二句话接着写。', '第三句。', '第四句收尾。']

/**
 * Everything that must stay put while a save lands: the editor's own box, the
 * scroller's offset, and the line the caret is on. Typing moves the caret and
 * may scroll to follow it, so the measurement is always taken twice around a
 * save with nothing typed in between.
 */
async function geometry(page) {
  return page.evaluate(() => {
    const editor = document.querySelector('.note-panel .cm-editor')
    const scroller = document.querySelector('.note-panel .cm-scroller')
    const caret = document.querySelector('.note-panel .cm-cursor')
    const content = document.querySelector('.note-panel .cm-content')
    return {
      editorTop: editor ? Math.round(editor.getBoundingClientRect().top) : null,
      editorHeight: editor ? Math.round(editor.getBoundingClientRect().height) : null,
      scrollTop: scroller?.scrollTop ?? null,
      caretTop: caret ? Math.round(caret.getBoundingClientRect().top) : null,
      contentHeight: content ? Math.round(content.getBoundingClientRect().height) : null
    }
  })
}

test('笔记自动保存不会让正文跳动', async (t) => {
  const app = await launchApp({
    label: 'note-save',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-note', title: '笔记测试' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.note-launch').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    await page.locator('.note-act[aria-label="新建笔记"]').click()
    await page.waitForSelector('.note-panel .cm-content', { timeout: 5000 })
    await page.locator('.note-panel .cm-content').click()

    // A few screens of text, so the editor is really scrolled and the caret sits
    // at the bottom of it: a layout change has somewhere to move to.
    await page.keyboard.type('标题\n\n')
    for (let i = 0; i < 40; i += 1) await page.keyboard.type(`第 ${i} 行正文，用来把编辑器撑满。\n`)

    assert.ok((await geometry(page)).scrollTop > 0, '编辑器已经滚动')

    // Type in bursts, each one followed until it has landed on disk, so several
    // saves happen while the reader is still in the note. Each burst is measured
    // right after the last keystroke and again after the save; nothing is typed
    // in between, so any change is the save's doing. The debounce is invisible
    // to the page (it looks still for 400 ms before it writes), so the note's
    // own file is the fact that the save happened — not a guessed duration.
    const notesDir = join(app.userData, 'notes')
    for (const burst of BURSTS) {
      await page.keyboard.type(burst)
      const before = await geometry(page)
      await waitUntil(
        async () => {
          const names = (await readdir(notesDir)).filter((name) => name.endsWith('.json'))
          if (names.length !== 1) return false
          return (await readFile(join(notesDir, names[0]), 'utf8')).includes(burst)
        },
        { timeoutMs: 5000, what: `「${burst}」落盘` }
      )
      await settle(page)
      const after = await geometry(page)
      for (const key of ['editorTop', 'editorHeight', 'scrollTop', 'caretTop', 'contentHeight'])
        assert.equal(after[key], before[key], `「${burst}」自动保存后 ${key} 没有变化`)
    }

    // The save actually happened: the note is on disk with every burst in it.
    const files = await readdir(notesDir)
    assert.equal(files.filter((name) => name.endsWith('.json')).length, 1, '写出了一个笔记文件')
    const stored = JSON.parse(await readFile(join(notesDir, files[0]), 'utf8'))
    for (const burst of BURSTS) assert.match(stored.text, new RegExp(burst), `保存了「${burst}」`)
  } catch (error) {
    console.log(await app.screenshot('note-save-fail'))
    throw error
  }
})

/**
 * A note's body is markdown, and it must read the way the same markdown reads
 * in an answer: a fence is a highlighted block, a table is a table, a display
 * formula is centred, a figure fence is a figure and a widget runs. The note
 * editor keeps the source as the only truth, so these are blocks it hands to
 * the answer's own renderer rather than a second markdown pipeline.
 */
const RICH = [
  '# 线性代数',
  '',
  '矩阵的迹是特征值之和。',
  '',
  '$$ \\operatorname{tr}(A) = \\sum_i \\lambda_i $$',
  '',
  '| 量 | 值 |',
  '| :--- | ---: |',
  '| 能量 | $E=mc^2$ |',
  '',
  '```ts',
  'const answer = 42',
  '```',
  '',
  '```html',
  '<div class="compare"><div><span class="chip t1">过拟合</span><p>训练集上很准。</p></div>',
  '<div><span class="chip t4">欠拟合</span><p>训练集上也不准。</p></div></div>',
  '```',
  '',
  '```widget',
  '<label>阻尼 <input type="range" min="0" max="1" step="0.05" value="0.2" data-var="d"></label>',
  '<p style="height:40px">滑块 <output data-show="d"></output></p>',
  '```',
  ''
].join('\n')

async function writeNote(userData, note) {
  await mkdir(join(userData, 'notes'), { recursive: true })
  await writeFile(join(userData, 'notes', `${note.id}.json`), JSON.stringify(note, null, 2))
}

/** The note's stored body, read back from its own file. */
async function storedNote(app, id) {
  const dir = join(app.userData, 'notes')
  const files = await readdir(dir)
  const name = files.find((entry) => entry === `${id}.json`)
  assert.ok(name, '笔记文件存在')
  return JSON.parse(await readFile(join(dir, name), 'utf8'))
}

/** Opens the notebook and the one note it holds. */
async function openNote(page) {
  await page.locator('.note-launch').click()
  await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
  await page.waitForSelector('.note-panel .note-row', { timeout: 5000 })
  await page.locator('.note-row').first().click()
  await page.waitForSelector('.note-panel .cm-content', { timeout: 5000 })
  // A sheet without the caret reads as a page: every block is drawn.
  await page.locator('.note-panel .note-head').click()
  await settle(page)
}

test('笔记里的围栏、表格、公式、图示和 widget 与对话用同一套渲染', async (t) => {
  const app = await launchApp({
    label: 'note-render',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-rich', title: '渲染' }))
      await writeNote(userData, {
        id: 'note-rich',
        title: '线性代数',
        text: RICH,
        sessionId: 'conv-rich',
        createdAt: Date.now(),
        updatedAt: Date.now()
      })
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await openNote(page)

    // Each block is the answer's own renderer: shiki's highlighted code, a
    // real table, KaTeX's display markup, a figure's chips and a live frame.
    const blocks = await page.evaluate(() =>
      [...document.querySelectorAll('.note-panel .cm-note-block')].map((node) => ({
        code: Boolean(node.querySelector('.code .code-body .shiki, .code .code-body pre')),
        table: Boolean(node.querySelector('table')),
        math: Boolean(node.querySelector('.katex-display')),
        figure: Boolean(node.querySelector('.figure .chip')),
        widget: Boolean(node.querySelector('iframe.figure-widget'))
      }))
    )
    const seen = (key) => blocks.some((block) => block[key])
    for (const key of ['code', 'table', 'math', 'figure', 'widget'])
      assert.ok(seen(key), `笔记里渲染出了 ${key}`)

    // The blocks sit in the source's own order, and a widget's frame is exactly
    // as tall as its content — no empty band above or below it.
    const order = await page.evaluate(() => {
      const root = document.querySelector('.note-panel .cm-content')
      const seen = []
      for (const node of root.querySelectorAll('.cm-line, .cm-note-block')) {
        if (node.querySelector('.code')) seen.push('code')
        else if (node.querySelector('.katex-display')) seen.push('math')
        else if (node.querySelector('table')) seen.push('table')
        else if (node.querySelector('iframe')) seen.push('widget')
        else if (node.querySelector('.figure .chip')) seen.push('figure')
      }
      const frame = root.querySelector('iframe')
      const host = frame?.closest('.cm-note-block')
      return {
        seen,
        frameHeight: Math.round(frame?.getBoundingClientRect().height ?? -1),
        frameStyle: frame?.style.height,
        hostHeight: Math.round(host?.getBoundingClientRect().height ?? -1)
      }
    })
    assert.deepEqual(order.seen, ['math', 'table', 'code', 'figure', 'widget'], '块的顺序与源码一致')
    assert.equal(order.frameStyle, `${order.frameHeight}px`, 'iframe 高度等于内容高度')
    assert.ok(
      Math.abs(order.hostHeight - order.frameHeight) <= 2,
      `widget 容器不留空白（${order.hostHeight} vs ${order.frameHeight}）`
    )

    // The source under them is unchanged: a block is editing the note, not a
    // converted copy of it.
    assert.equal((await storedNote(app, 'note-rich')).text, RICH)

    // A caret on a block puts its source back, so it can be edited.
    await page.locator('.note-panel .cm-note-block .code-lang').first().click()
    await settle(page)
    assert.equal(
      await page.evaluate(() => document.querySelectorAll('.note-panel .cm-note-block').length),
      4,
      '光标进入围栏后那一块显示源码'
    )
  } catch (error) {
    console.log(await app.screenshot('note-render-fail'))
    throw error
  }
})

test('拖动笔记：整条标题栏都能拖，⌥ 时正文里的任意位置也能拖', async (t) => {
  const app = await launchApp({
    label: 'note-drag',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-drag', title: '拖动' }))
      await writeNote(userData, {
        id: 'note-drag',
        title: '一个写得很长的标题，长到把标题栏撑满也不剩下多少空白',
        text: '正文第一行\n正文第二行\n',
        sessionId: 'conv-drag',
        createdAt: Date.now(),
        updatedAt: Date.now()
      })
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await openNote(page)
    const rect = () => page.locator('.note-panel').boundingBox()

    // The strip between the title and the first button is the handle even with
    // a title that fills the bar.
    const grip = await page.locator('.note-panel .note-head-grip').boundingBox()
    assert.ok(grip && grip.width >= 12, '标题栏留出了可拖的空白')
    // Hovering the strip paints nothing: an empty filled square reads as a
    // broken button in both themes.
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await settle(page)
    assert.equal(
      await page.evaluate(() =>
        getComputedStyle(document.querySelector('.note-panel .note-head-grip')).backgroundColor
      ),
      'rgba(0, 0, 0, 0)',
      '悬停时空白条不画底色'
    )
    const before = await rect()
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    assert.match(
      await page.evaluate(() => getComputedStyle(document.querySelector('.note-panel .note-head-grip')).cursor),
      /grab|grabbing/,
      '悬停时光标是可移动'
    )
    await page.mouse.move(grip.x - 60, grip.y + 40, { steps: 8 })
    assert.equal(
      await page.evaluate(() => document.querySelector('.note-panel')?.classList.contains('is-dragging')),
      true,
      '拖动时卡片有抬起状态'
    )
    await page.mouse.up()
    const after = await rect()
    assert.ok(Math.abs(after.x - before.x) > 40 && Math.abs(after.y - before.y) > 20, '标题栏空白处能拖动')

    // ⌥ on the body drags the sheet too, without selecting text.
    const line = await page.locator('.note-panel .cm-line').first().boundingBox()
    await page.keyboard.down('Alt')
    await page.mouse.move(line.x + 20, line.y + line.height / 2)
    await page.mouse.down()
    await page.mouse.move(line.x - 70, line.y + line.height / 2 + 30, { steps: 8 })
    await page.mouse.up()
    await page.keyboard.up('Alt')
    const moved = await rect()
    assert.ok(Math.abs(moved.x - after.x) > 40, '⌥ 在正文里也能拖')
    assert.equal(
      (await page.evaluate(() => String(window.getSelection()))).trim(),
      '',
      '⌥ 拖动不选中文字'
    )
  } catch (error) {
    console.log(await app.screenshot('note-drag-fail'))
    throw error
  }
})

test('马克笔与字色：源码是可移植的 HTML，重开笔记仍然显示', async (t) => {
  const app = await launchApp({
    label: 'note-marks',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-marks', title: '标记' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  const lineText = async () => (await page.locator('.note-panel .cm-line').first().textContent()) ?? ''
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.note-launch').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    await page.locator('.note-act[aria-label="新建笔记"]').click()
    await page.waitForSelector('.note-panel .cm-content', { timeout: 5000 })
    await page.locator('.note-panel .cm-content').click()
    await page.keyboard.type('这一段要标出来')

    // The new note's own id, so each save below is read from the file it went
    // to rather than from whichever note the list happens to show first. A note
    // gets its file on its first save, so the list is waited for the same way
    // the marks are (the debounce is invisible to the page).
    const listed = await waitUntil(
      async () => (await page.evaluate(() => window.api.listNotes()))[0] ?? null,
      { timeoutMs: 5000, what: '新建笔记落盘' }
    )
    const noteId = listed.id

    // A whole line is selected with the keyboard: End first collapses whatever
    // was selected into a caret at the line's end, then Shift+Home selects the
    // line itself. The bar appears beside the selection a frame later.
    const pickLine = async () => {
      await page.keyboard.press('End')
      await page.keyboard.press('Shift+Home')
      await page.waitForSelector('.note-format', { timeout: 3000 }).catch(async (error) => {
        console.log(
          'no bar:',
          await page.evaluate(() => ({
            selection: String(window.getSelection()),
            focused: document.activeElement?.className,
            lines: document.querySelector('.note-panel .cm-line')?.textContent
          }))
        )
        throw error
      })
    }

    // The highlighter's button applies the last colour (yellow, the default).
    // The words stay selected afterwards, and a selection never opens a label
    // (the reader is marking words, not editing source), so the stored form is
    // read from the note's own file rather than from the DOM. Autosave is a
    // debounce the page cannot show, so each press is followed until its own
    // mark is in the file.
    await pickLine()
    await page.locator('.note-format-btn').first().click()
    await waitUntil(
      async () => (await storedNote(app, noteId)).text.includes('<mark data-c="yellow">这一段要标出来</mark>'),
      { timeoutMs: 5000, what: '马克笔落盘' }
    )
    let stored = await storedNote(app, noteId)
    assert.match(stored.text, /<mark data-c="yellow">这一段要标出来<\/mark>/, '马克笔写成约定的 HTML')

    // A palette colour recolours the same words rather than nesting a mark.
    await pickLine()
    await page.locator('.note-format-more').first().click()
    await page.locator('.note-format-dot[data-color="green"]').click()
    await waitUntil(
      async () => (await storedNote(app, noteId)).text.includes('<mark data-c="green">这一段要标出来</mark>'),
      { timeoutMs: 5000, what: '换色落盘' }
    )
    stored = await storedNote(app, noteId)
    assert.equal((stored.text.match(/<mark/g) ?? []).length, 1, '只有一层标记')
    assert.match(stored.text, /<mark data-c="green">这一段要标出来<\/mark>/)

    // ⌘⇧H repeats the last highlighter colour; the same press lifts it again.
    await pickLine()
    await page.keyboard.press('Meta+Shift+H')
    await waitUntil(
      async () => !(await storedNote(app, noteId)).text.includes('<mark'),
      { timeoutMs: 5000, what: '撤掉马克笔落盘' }
    )
    stored = await storedNote(app, noteId)
    assert.equal((stored.text.match(/<mark/g) ?? []).length, 0, '再按一次去掉')

    // Text ink is its own format, saved to disk in the agreed shape.
    await pickLine()
    await page.locator('.note-format-btn').nth(1).click()
    await waitUntil(
      async () => (await storedNote(app, noteId)).text.includes('<span data-c="red">这一段要标出来</span>'),
      { timeoutMs: 5000, what: '字色落盘' }
    )
    stored = await storedNote(app, noteId)
    assert.match(stored.text, /<span data-c="red">这一段要标出来<\/span>/, '字色写成约定的 HTML')

    // Reopened: the mark is shown, and the stored form is hidden, like any
    // other markdown marker away from the caret. A press on the sheet's title
    // bar first drops the selection, which folds the format bar — otherwise it
    // floats over the note's own buttons.
    await page.locator('.note-panel .note-title').click()
    await settle(page)
    await page.locator('.note-act[aria-label="返回笔记列表"]').click()
    await page.locator('.note-row').first().click()
    await page.waitForSelector('.note-panel .cm-content', { timeout: 5000 })
    await page.locator('.note-panel .note-head').click()
    await settle(page)
    assert.equal(
      await page.locator('.note-panel .cm-line .cm-note-fg-red').count(),
      1,
      '重新打开后字色还在'
    )
    assert.doesNotMatch(await lineText(), /data-c=/, '预览里不显示标记源码')
  } catch (error) {
    console.log(await app.screenshot('note-marks-fail'))
    throw error
  }
})

test('标记标签只在光标所在的那一个里露出；格式浮层不遮住选区', async (t) => {
  const NOTE = [
    '矩阵的迹等于特征值之和，用 ==黄色标出== 的重点，和 <span data-c="red">红色</span> 的字。',
    '',
    '第二段也有一条 <mark data-c="blue">蓝色</mark> 的标记。',
    ''
  ].join('\n')
  const app = await launchApp({
    label: 'note-labels',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-label', title: '标签' }))
      await writeNote(userData, {
        id: 'note-label',
        title: '标签',
        text: NOTE,
        sessionId: 'conv-label',
        createdAt: Date.now(),
        updatedAt: Date.now()
      })
    }
  })
  t.after(() => app.close())
  const page = app.page
  const lines = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.note-panel .cm-line')].map((node) => node.textContent)
    )
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await openNote(page)

    // Read as a page: every label is hidden, only the effect shows.
    for (const line of await lines()) assert.doesNotMatch(line ?? '', /data-c=/, '预览里不显示标签源码')

    // The yellow mark is written `==黄色标出==`, starting at column 14 of the
    // line; its words begin at 16. Home then sixteen steps lands inside them.
    await page.locator('.note-panel .cm-line').first().click()
    await page.keyboard.press('Home')
    for (let i = 0; i < 16; i += 1) await page.keyboard.press('ArrowRight')
    await settle(page)
    assert.match(
      (await lines()).join('\n'),
      /==黄色标出==/,
      '光标所在的标记露出标签'
    )
    assert.doesNotMatch((await lines()).join('\n'), /data-c=/, '同一段的其它标记仍然藏着')
    // The bar fades in over its preset; shoot the settled panel, not the fade.
    const panelBox = await page.locator('.note-panel').boundingBox()
    await page.screenshot({
      path: '/tmp/notes-shots/note-label-open.png',
      clip: panelBox
    })

    // Leaving it folds the label away again.
    await page.keyboard.press('Home')
    await settle(page)
    assert.doesNotMatch((await lines()).join('\n'), /==/, '光标离开后标签藏回去')

    // Selecting words and opening the bar: labels stay hidden, and the bar sits
    // clear of every selected line.
    await page.locator('.note-panel .cm-line').first().click()
    await page.keyboard.press('Home')
    await page.keyboard.down('Shift')
    for (let i = 0; i < 12; i += 1) await page.keyboard.press('ArrowRight')
    await page.keyboard.up('Shift')
    await page.waitForSelector('.note-format', { timeout: 3000 })
    await settle(page)
    for (const line of await lines()) assert.doesNotMatch(line ?? '', /data-c=/, '选中时不露标签')

    // The colours are a second panel hanging outside the row's box, so the
    // measured bar is the pair's own union, not the row alone.
    const box = () =>
      page.evaluate(() => {
        const row = document.querySelector('.note-format-row').getBoundingClientRect()
        const palette = document.querySelector('.note-format-palette')?.getBoundingClientRect()
        const top = palette ? Math.min(row.top, palette.top) : row.top
        const bottom = palette ? Math.max(row.bottom, palette.bottom) : row.bottom
        const sel = window.getSelection()?.getRangeAt(0).getBoundingClientRect()
        return {
          bar: { top, bottom },
          sel: sel ? { top: sel.top, bottom: sel.bottom } : null
        }
      })
    let at = await box()
    assert.ok(at.sel, '选区还在')
    // Above the words when the title bar leaves room, under them otherwise;
    // either way it never covers a selected line.
    assert.ok(
      at.bar.bottom <= at.sel.top || at.bar.top >= at.sel.bottom,
      '浮层不压住选中的文字'
    )

    // The palette grows upward from the row; the selection stays clear.
    await page.locator('.note-format-more').first().click()
    await settle(page)
    at = await box()
    assert.ok(
      at.bar.bottom <= at.sel.top || at.bar.top >= at.sel.bottom,
      '色板展开后也不压住选中的文字'
    )
    // The colours are their own panel of the same paper, not bare dots on the
    // page: same fill and depth as the row, with the concentric radius.
    const skin = await page.evaluate(() => {
      const row = getComputedStyle(document.querySelector('.note-format-row'))
      const palette = getComputedStyle(document.querySelector('.note-format-palette'))
      return {
        fillsMatch: row.backgroundColor === palette.backgroundColor,
        bothShadow: row.boxShadow !== 'none' && palette.boxShadow !== 'none',
        rowRadius: parseFloat(row.borderTopLeftRadius),
        paletteRadius: parseFloat(palette.borderTopLeftRadius),
        dotGap: parseFloat(palette.gap),
        pad: parseFloat(palette.paddingTop)
      }
    })
    assert.ok(skin.fillsMatch, '色板与浮层同一种纸')
    assert.ok(skin.bothShadow, '色板有同样的阴影')
    // 4px grid: dot gap, panel padding, and the step between the two panels.
    for (const value of [skin.dotGap, skin.pad]) assert.equal(value % 4, 0, '间距落在 4px 网格上')
    assert.ok(skin.paletteRadius < skin.rowRadius, '内层圆角小于外层，同心')
    await page.keyboard.press('Escape')
    await settle(page)
  } catch (error) {
    console.log(await app.screenshot('note-labels-fail'))
    throw error
  }
})

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { launchApp } from './harness.mjs'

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

    // Type in bursts, each one followed by the autosave's own quiet period, so
    // several saves land while the reader is still in the note. Each burst is
    // measured right after the last keystroke and again after the save; nothing
    // is typed in between, so any change is the save's doing.
    for (const burst of BURSTS) {
      await page.keyboard.type(burst)
      const before = await geometry(page)
      await page.waitForTimeout(900)
      const after = await geometry(page)
      for (const key of ['editorTop', 'editorHeight', 'scrollTop', 'caretTop', 'contentHeight'])
        assert.equal(after[key], before[key], `「${burst}」自动保存后 ${key} 没有变化`)
    }

    // The save actually happened: the note is on disk with every burst in it.
    const dir = join(app.userData, 'notes')
    const files = await import('node:fs/promises').then((fs) => fs.readdir(dir))
    assert.equal(files.filter((name) => name.endsWith('.json')).length, 1, '写出了一个笔记文件')
    const stored = JSON.parse(await readFile(join(dir, files[0]), 'utf8'))
    for (const burst of BURSTS) assert.match(stored.text, new RegExp(burst), `保存了「${burst}」`)
  } catch (error) {
    console.log(await app.screenshot('note-save-fail'))
    throw error
  }
})

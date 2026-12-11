import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, goto, launchApp, settle } from './harness.mjs'

/**
 * 脚注, end to end: inserting one leaves the caret in it, and the note behaves
 * like the prose it is once it is there.
 *
 * The bug this file exists for was not in the document model — the selection
 * after `insertFootnote` was already inside the note — but in the box the empty
 * note was given by CSS: `display: inline` around a single line break is zero
 * wide, and Chromium cannot paint a caret in a box that has no width, so the
 * first character went to the nearest real text (the sentence *before* the
 * marker). Only a real keystroke in a real window shows that; a unit test drives
 * the transaction and never asks the browser where its caret is.
 */

const FOLDER = '脚注'
const LONG =
  '长段落第一句写在这里，用来量一行能放多少字。长段落第二句继续写下去，让这一段在纸面上折成两行以上，足够长到能看见换行。长段落第三句是第三句。'

function manuscriptDoc() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '脚注' }] },
        { type: 'paragraph', content: [{ type: 'text', text: LONG }] },
        { type: 'paragraph', content: [{ type: 'text', text: '最后一段。' }] }
      ]
    }
  }
}

/**
 * A manuscript whose sentence already carries a footnote — the reader's own
 * note, with words in it, which is where the caret has nowhere to sit.
 */
function documentWithNote() {
  const document = manuscriptDoc()
  document.doc.content[1].content.push({
    type: 'footnote',
    attrs: { id: 'fn-a' },
    content: [{ type: 'paragraph', content: [{ type: 'text', text: '既中有的注文' }] }]
  })
  document.doc.content[1].content.push({ type: 'text', text: '后面还有话。' })
  return document
}

async function boot(t, label, document = manuscriptDoc()) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      await writeManuscript(project, FOLDER, document)
      return { project }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

async function openManuscript(page) {
  await goto(page, 'manuscripts')
  await page.waitForFunction(() => document.querySelectorAll('.manuscript-row').length === 1, undefined, {
    timeout: 10000
  })
  await settle(page)
  await act(page, { kind: 'click', landmark: 'manuscript-row' })
  await page.waitForSelector('.we-page', { timeout: 10000 })
  await settle(page)
}

const documentJson = (page) => page.evaluate(() => window.__asideWritingEditor.getManuscript().doc.toJSON())

/** The footnote in the document, or `null`. */
async function footnoteOf(page) {
  const json = await documentJson(page)
  let note = null
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'footnote') note = node
    for (const child of node.content ?? []) walk(child)
  }
  walk(json)
  return note
}

/** The note's own text, as one string. */
const noteText = (note) => (note?.content ?? []).map((block) => (block.content ?? []).map((run) => run.text ?? '').join('')).join('')

/** The paragraph whose words are `needle`. */
const blockWith = (json, needle) => json.content.find((block) => block.content?.some((child) => child.text?.includes(needle)))

/** A point a quarter into the first character of `needle`. */
async function pointOnWords(page, { selector, index, needle }) {
  // `index` names the n-th match of the selector; without it the node's words
  // are searched wherever they are, which is what a reader does — they see
  // 「第二句」 on the page, not the third paragraph of the document.
  const point = await page.evaluate(
    ({ selector, index, needle }) => {
      const roots = [...document.querySelectorAll(selector)]
      for (const root of index === undefined ? roots : [roots[index]]) {
        if (!root) continue
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = needle ? node.textContent.indexOf(needle) : 0
          if (at < 0) continue
          const range = document.createRange()
          range.setStart(node, at)
          range.setEnd(node, at + 1)
          const rect = range.getBoundingClientRect()
          if (rect.width < 1 || rect.height < 4) continue
          return { x: Math.round(rect.left + rect.width / 4), y: Math.round(rect.top + rect.height / 2) }
        }
      }
      return null
    },
    { selector, index, needle }
  )
  assert.ok(point, `页面上找不到 ${selector} 里的「${needle}」`)
  return point
}

async function clickOnWords(page, options) {
  const point = await pointOnWords(page, options)
  await page.mouse.click(point.x, point.y)
  await settle(page)
  return point
}

/** One row of the toolbar's 插入 menu, pressed the way the reader presses it. */
async function insertRow(page, action) {
  await page.locator('.we-bar-button[aria-label="插入"]').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
  await page.locator(`[data-insert="${action}"]`).click({ timeout: 5000 })
  await settle(page)
}

/** Whether the browser's caret is inside a footnote's own editable body. */
const caretInFootnote = (page) =>
  page.evaluate(() => {
    const selection = window.getSelection()
    const node = selection?.anchorNode
    const element = node?.nodeType === 3 ? node.parentElement : node
    return Boolean(element?.closest?.('.footnote-node'))
  })

/** The body paragraph's own box, as the reader's eye measures it. */
const paragraphBox = (page, needle) =>
  page.evaluate((needle) => {
    const root = [...document.querySelectorAll('.we-prose p')].find(
      (el) => !el.closest('.footnote-node') && el.textContent.includes(needle)
    )
    if (!root) return null
    const rect = root.getBoundingClientRect()
    return { top: Math.round(rect.top * 10) / 10, height: Math.round(rect.height * 10) / 10 }
  }, needle)

test('插入脚注后直接打的字进脚注，段落不多出一行', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-footnote-type')
  try {
    await openManuscript(page)
    await clickOnWords(page, { selector: '.we-prose p', needle: '第二句' })
    const before = await paragraphBox(page, '长段落')

    await insertRow(page, 'footnote')
    assert.equal(await caretInFootnote(page), true, '插入后光标不在脚注里')

    // The paragraph must not grow a line just because it now carries an empty
    // note: the note is inline furniture, not a block.
    const after = await paragraphBox(page, '长段落')
    assert.ok(
      Math.abs(after.height - before.height) <= 1,
      `插入脚注后段落从 ${before.height} 高变成了 ${after.height}`
    )
    assert.ok(Math.abs(after.top - before.top) <= 1, `插入脚注后段落从 ${before.top} 挪到了 ${after.top}`)

    await page.keyboard.type('Q')
    await settle(page)
    let note = await footnoteOf(page)
    assert.equal(noteText(note), 'Q', '打的字没有进脚注')
    let block = blockWith(await documentJson(page), '长段落')
    assert.ok(
      !block.content.some((child) => child.type === 'text' && child.text.includes('Q')),
      'Q 跑进了正文'
    )

    // The note the caret is in is the one that shows the wash. `:focus-within`
    // cannot do this (focus is on the editor root), so a decoration names it.
    assert.equal(
      await page.evaluate(() => document.querySelectorAll('.footnote-node.is-caret').length),
      1,
      '光标所在脚注没有被标记'
    )

    await page.keyboard.type('脚注里的话')
    await settle(page)
    note = await footnoteOf(page)
    assert.equal(noteText(note), 'Q脚注里的话')
    await app.screenshot('footnote-typing')
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-type-fail'))
    throw error
  }
})

test('中文输入法打出的第一个字也进脚注', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-footnote-ime')
  try {
    await openManuscript(page)
    await clickOnWords(page, { selector: '.we-prose p', needle: '第二句' })
    await insertRow(page, 'footnote')
    assert.equal(await caretInFootnote(page), true, '插入后光标不在脚注里')

    // The composition path is the one that cannot be intercepted after the
    // fact: the browser writes the committed text itself, at the caret it has
    // already resolved. If the box has no width, that caret is in the sentence.
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.imeSetComposition', { text: 'pin', selectionStart: 3, selectionEnd: 3 })
    await settle(page)
    await cdp.send('Input.insertText', { text: '拼' })
    await settle(page)

    assert.equal(await caretInFootnote(page), true, '输入法打完光标不在脚注里')
    const note = await footnoteOf(page)
    assert.equal(noteText(note), '拼', '输入法的字没有进脚注')
    const block = blockWith(await documentJson(page), '长段落')
    assert.ok(
      !block.content.some((child) => child.type === 'text' && child.text.includes('拼')),
      '输入法的字跑进了正文'
    )
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-ime-fail'))
    throw error
  }
})

test('Esc 和 → 从脚注末尾回到正文，之后打的字在正文里', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-footnote-exit')
  try {
    await openManuscript(page)
    await clickOnWords(page, { selector: '.we-prose p', needle: '第二句' })

    await insertRow(page, 'footnote')
    await page.keyboard.type('脚注甲')
    await settle(page)

    await page.keyboard.press('Escape')
    await settle(page)
    assert.equal(await caretInFootnote(page), false, 'Esc 之后光标还在脚注里')
    await page.keyboard.type('正文乙')
    await settle(page)

    let block = blockWith(await documentJson(page), '长段落')
    assert.equal(noteText(await footnoteOf(page)), '脚注甲', 'Esc 之后打的字改动了脚注')
    assert.ok(
      block.content.some((child) => child.type === 'text' && child.text.startsWith('正文乙')),
      'Esc 之后打的字没有落进正文'
    )

    // → at the end of a note leaves it too; the caret is what the next
    // character follows, not the note.
    await insertRow(page, 'footnote')
    await page.keyboard.type('脚注丙')
    await settle(page)
    await page.keyboard.press('ArrowRight')
    await settle(page)
    assert.equal(await caretInFootnote(page), false, '→ 在脚注末尾没有回到正文')
    await page.keyboard.type('正文丁')
    await settle(page)

    block = blockWith(await documentJson(page), '长段落')
    assert.ok(
      block.content.some((child) => child.type === 'text' && child.text.includes('正文丁')),
      '→ 之后打的字没有落进正文'
    )
    const notes = await page.evaluate(() => {
      const json = window.__asideWritingEditor.getManuscript().doc.toJSON()
      const found = []
      const walk = (node) => {
        if (!node || typeof node !== 'object') return
        if (node.type === 'footnote') found.push(node)
        for (const child of node.content ?? []) walk(child)
      }
      walk(json)
      return found.length
    })
    assert.equal(notes, 2, '两个脚注少了一个')
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-exit-fail'))
    throw error
  }
})

test('点进已有脚注能改，退格删字，标记还在', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-footnote-edit', documentWithNote())
  try {
    await openManuscript(page)
    assert.equal(await page.locator('.footnote-node').count(), 1, '页面上没有那个脚注')

    // The reader clicks into the note's own words, not at a number.
    await clickOnWords(page, { selector: '.footnote-node', needle: '有的' })
    assert.equal(await caretInFootnote(page), true, '点在脚注里的字上，光标却不在脚注里')
    assert.equal(
      await page.evaluate(() => document.querySelectorAll('.footnote-node.is-caret').length),
      1,
      '光标所在脚注没有被标记'
    )

    await page.keyboard.type('新')
    await settle(page)
    assert.match(noteText(await footnoteOf(page)), /新/, '在脚注中间打的字没有进脚注')

    await page.keyboard.press('Backspace')
    await settle(page)
    const note = await footnoteOf(page)
    assert.ok(note, '退格把脚注删掉了')
    assert.equal(noteText(note).includes('新'), false, '退格没有删掉刚打的字')
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-edit-fail'))
    throw error
  }
})

test('标记后面退格删掉整个脚注，一次撤销就回来', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-footnote-delete')
  try {
    await openManuscript(page)
    await clickOnWords(page, { selector: '.we-prose p', needle: '第二句' })

    await insertRow(page, 'footnote')
    await page.keyboard.type('要删的注')
    await settle(page)
    await page.keyboard.press('Escape')
    await settle(page)
    assert.equal(await caretInFootnote(page), false, 'Esc 之后光标还在脚注里')

    // The caret sits right after the marker; Backspace there removes the note,
    // its words with it — not one character of the sentence.
    await page.keyboard.press('Backspace')
    await settle(page)
    assert.equal(await page.locator('.footnote-node').count(), 0, '退格没有删掉脚注')
    assert.equal(await footnoteOf(page), null, '文档里还有脚注')
    let block = blockWith(await documentJson(page), '长段落')
    assert.ok(
      !block.content.some((child) => child.type === 'text' && child.text.includes('要删的注')),
      '脚注的字留在了正文里'
    )

    await page.keyboard.press('Meta+z')
    await settle(page)
    assert.equal(await page.locator('.footnote-node').count(), 1, '一次撤销没有把脚注带回来')
    assert.equal(noteText(await footnoteOf(page)), '要删的注', '撤销回来的脚注不是原来那个')
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-delete-fail'))
    throw error
  }
})

test('选中一段话插脚注：选中的字留下，脚注在选区末尾', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-footnote-selection')
  try {
    await openManuscript(page)

    // A real drag across 第二句继续写下去, from the first character to the last.
    const from = await pointOnWords(page, { selector: '.we-prose p', needle: '第二句' })
    const to = await page.evaluate(() => {
      const root = [...document.querySelectorAll('.we-prose p')].find((el) => !el.closest('.footnote-node'))
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent.indexOf('去，让')
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(node, at + 1)
        range.setEnd(node, at + 2)
        const rect = range.getBoundingClientRect()
        if (rect.width < 1) continue
        return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
      }
      return null
    })
    assert.ok(to, '找不到选区的末端')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 12 })
    await page.mouse.up()
    await settle(page)
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '')
    assert.ok(selected.includes('第二句'), `拖动只选中了「${selected}」`)

    await insertRow(page, 'footnote')
    await page.keyboard.type('选区的注')
    await settle(page)

    const block = blockWith(await documentJson(page), '长段落')
    const flat = block.content.map((child) => (child.type === 'text' ? child.text : `[${child.type}]`)).join('')
    assert.match(flat, /第二句/, '选中的字被脚注吃掉了')
    assert.match(flat, /\[footnote\]/, '脚注没有插进段落')
    const beforeNote = block.content.slice(0, block.content.findIndex((child) => child.type === 'footnote'))
    assert.match(
      beforeNote.map((child) => child.text ?? '').join(''),
      /第二句继续写下去/,
      '选中的字没有留在脚注前面'
    )
    assert.equal(noteText(await footnoteOf(page)), '选区的注')
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-selection-fail'))
    throw error
  }
})

test('点在脚注第一个字的左半边，打的字进脚注开头', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-footnote-start', documentWithNote())
  try {
    await openManuscript(page)
    // A quarter into the note's first character: the reader's press lands
    // before it, which is the note's own first position.
    await clickOnWords(page, { selector: '.footnote-body p', needle: '既中有的注文' })
    assert.equal(await caretInFootnote(page), true, '点在脚注第一个字上，光标却不在脚注里')

    await page.keyboard.type('补')
    await settle(page)
    assert.equal(noteText(await footnoteOf(page)), '补既中有的注文', '打的字没有进脚注开头')
    const block = blockWith(await documentJson(page), '长段落')
    assert.ok(
      !block.content.some((child) => child.type === 'text' && child.text.includes('补')),
      '字跑进了标记前那句正文'
    )

    // One ⌘Z takes it back and nothing else moved.
    await page.keyboard.press('Meta+z')
    await settle(page)
    assert.equal(noteText(await footnoteOf(page)), '既中有的注文', '一次撤销没有回到原样')
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-start-fail'))
    throw error
  }
})

test('脚注开头再按 ← 出到标记前，打的字进正文', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-footnote-arrows', documentWithNote())
  try {
    await openManuscript(page)
    // After the note's second character (a quarter into its third).
    await clickOnWords(page, { selector: '.footnote-body p', needle: '有的注文' })

    // Two ← reach the note's start, which is a position no click can give.
    await page.keyboard.press('ArrowLeft')
    await settle(page)
    await page.keyboard.press('ArrowLeft')
    await settle(page)
    assert.equal(await caretInFootnote(page), true, '两次 ← 之后光标不在脚注里')
    await page.keyboard.type('二')
    await settle(page)
    assert.equal(noteText(await footnoteOf(page)), '二既中有的注文', '← 到脚注开头后打的字没进脚注开头')

    // From the note's start, one more ← is the position before the marker: the
    // reader is back in the sentence there, and that is not the note's to keep.
    // The note now reads 二既中有…, so its third character is 中.
    await clickOnWords(page, { selector: '.footnote-body p', needle: '中有的注文' })
    await page.keyboard.press('ArrowLeft')
    await settle(page)
    await page.keyboard.press('ArrowLeft')
    await settle(page)
    await page.keyboard.press('ArrowLeft')
    await settle(page)
    assert.equal(await caretInFootnote(page), false, '脚注开头再按 ← 没有出到正文')
    await page.keyboard.type('前')
    await settle(page)

    const block = blockWith(await documentJson(page), '长段落')
    const before = block.content.slice(0, block.content.findIndex((child) => child.type === 'footnote'))
    assert.equal(before.map((child) => child.text ?? '').join(''), `${LONG}前`, '← 出到正文后打的字没有落在标记前')
    assert.equal(noteText(await footnoteOf(page)), '二既中有的注文', '出到正文后打的字又进了脚注')
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-arrows-fail'))
    throw error
  }
})

test('脚注开头用输入法打的字也进脚注开头', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-footnote-start-ime', documentWithNote())
  try {
    await openManuscript(page)
    await clickOnWords(page, { selector: '.footnote-body p', needle: '既中有的注文' })
    assert.equal(await caretInFootnote(page), true, '点在脚注第一个字上，光标却不在脚注里')

    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.imeSetComposition', { text: 'pin', selectionStart: 3, selectionEnd: 3 })
    await settle(page)
    await cdp.send('Input.insertText', { text: '拼' })
    await settle(page)

    // The composed word is the note's first word — and the composition's own
    // preview is not left in front of it.
    assert.equal(noteText(await footnoteOf(page)), '拼既中有的注文', '输入法的字没有干净地进脚注开头')
    const block = blockWith(await documentJson(page), '长段落')
    assert.ok(
      !block.content.some((child) => child.type === 'text' && /pin|拼/.test(child.text)),
      '输入法的字跑进了标记前那句正文'
    )
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-start-ime-fail'))
    throw error
  }
})

test('脚注开头退格不删字，光标出到标记前', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-footnote-start-backspace', documentWithNote())
  try {
    await openManuscript(page)
    const before = await documentJson(page)
    await clickOnWords(page, { selector: '.footnote-body p', needle: '既中有的注文' })

    // Word's answer: the caret steps out of the note, and nothing is deleted —
    // the marker is not the character before the caret.
    await page.keyboard.press('Backspace')
    await settle(page)
    assert.deepEqual(await documentJson(page), before, '脚注开头退格改动了文稿')
    assert.equal(await caretInFootnote(page), false, '脚注开头退格没有把光标移出脚注')

    await page.keyboard.type('后')
    await settle(page)
    const block = blockWith(await documentJson(page), '长段落')
    const beforeNote = block.content.slice(0, block.content.findIndex((child) => child.type === 'footnote'))
    assert.equal(beforeNote.map((child) => child.text ?? '').join(''), `${LONG}后`, '退格后打的字没有进正文')
    assert.equal(noteText(await footnoteOf(page)), '既中有的注文', '退格后打的字进了脚注')
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-start-backspace-fail'))
    throw error
  }
})

test('刚插入的空脚注，一次退格就没了，⌘Z 一次回来', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-footnote-empty-backspace')
  try {
    await openManuscript(page)
    await clickOnWords(page, { selector: '.we-prose p', needle: '第二句' })
    const before = await documentJson(page)

    await insertRow(page, 'footnote')
    assert.equal(await page.locator('.footnote-node').count(), 1, '插入后页面上没有脚注')
    assert.equal(await caretInFootnote(page), true, '插入后光标不在脚注里')

    // The reader inserted it by mistake and has written nothing in it: one
    // Backspace takes the note away, and the sentence is exactly as it was.
    await page.keyboard.press('Backspace')
    await settle(page)
    assert.equal(await page.locator('.footnote-node').count(), 0, '退格没有删掉空脚注')
    assert.deepEqual(await documentJson(page), before, '删掉空脚注之后正文和插入前不一样')
    assert.equal(await caretInFootnote(page), false, '删掉空脚注后光标还在脚注里')

    // One ⌘Z, and the note it made is back — empty, as it was.
    await page.keyboard.press('Meta+z')
    await settle(page)
    assert.equal(await page.locator('.footnote-node').count(), 1, '一次撤销没有把空脚注带回来')
    assert.equal(noteText(await footnoteOf(page)), '', '撤销回来的脚注里有字')

    // Deleted again, the caret stays where the marker was: what the reader
    // types next joins the sentence at that point.
    const box = await page.evaluate(() => {
      const rect = document.querySelector('.footnote-node > .footnote-body')?.getBoundingClientRect()
      return rect ? { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) } : null
    })
    assert.ok(box, '撤销之后页面上没有脚注')
    await page.mouse.click(box.x, box.y)
    await settle(page)
    assert.equal(await caretInFootnote(page), true, '点在空脚注上没有把光标放进去')
    await page.keyboard.press('Backspace')
    await settle(page)
    assert.equal(await page.locator('.footnote-node').count(), 0, '第二次退格没有删掉空脚注')

    await page.keyboard.type('字')
    await settle(page)
    const block = blockWith(await documentJson(page), '长段落')
    assert.equal(block.content[0].text, LONG.replace('第二句', '字第二句'), '退格后打的字没有落在标记原位')
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-empty-backspace-fail'))
    throw error
  }
})

test('导出的 Word 里脚注是真正的 footnote', { timeout: 120_000 }, async (t) => {
  const document = documentWithNote()
  document.doc.content[1].content[1].content[0].content[0].text = '导出的注文一句'
  const { app, page } = await boot(t, 'writing-footnote-export', document)
  try {
    await openManuscript(page)
    const target = join(app.userData, 'exports', '脚注.docx')
    await page.evaluate((file) => window.api.e2e.dialog({ filePath: file }), target)
    await act(page, 'click:page-head control=导出')
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await page.locator('.manuscript-export-menu .library-menu-row', { hasText: 'Word' }).click({ timeout: 5000 })
    const outcome = await page.waitForFunction(
      () => {
        if (document.querySelector('.notice.is-state')?.textContent?.includes('已导出')) return 'exported'
        const error = document.querySelector('.notice.is-error')
        if (error?.textContent?.trim()) return `error: ${error.textContent}`
        return false
      },
      undefined,
      { timeout: 60_000, polling: 100 }
    )
    assert.equal(await outcome.jsonValue(), 'exported', 'Word 导出没有完成')

    const entries = unzipSync(new Uint8Array(await readFile(target)))
    assert.ok(entries['word/footnotes.xml'], 'docx 里没有 word/footnotes.xml')
    const footnotes = strFromU8(entries['word/footnotes.xml'])
    const text = [...footnotes.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]).join('')
    assert.match(text, /导出的注文一句/, 'word/footnotes.xml 里没有脚注正文')
    // A footnote reference in the body, not the note's words run into it.
    const body = strFromU8(entries['word/document.xml'])
    assert.match(body, /<w:footnoteReference/, '正文里没有脚注标记')
    assert.equal(body.includes('导出的注文一句'), false, '脚注正文被塞进了正文')
  } catch (error) {
    console.log(await app.screenshot('writing-footnote-export-fail'))
    throw error
  }
})

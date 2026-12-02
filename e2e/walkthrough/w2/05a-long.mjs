import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from '../../fixtures.mjs'
import { makeFolder, writeManuscript } from '../../../scripts/e2eWriting.mjs'
import { story, shot } from './lib.mjs'

/** Story 5A: paste ~22k Chinese characters, then measure input, scroll and a rewrite. */

const FIXTURE_PATH = new URL('../../../tests/fixtures/writing/long.json', import.meta.url).pathname

function plainText() {
  const file = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'))
  const out = []
  const visit = (node) => {
    if (!node || typeof node !== 'object') return
    if (typeof node.text === 'string') out.push(node.text)
    for (const child of node.content ?? []) visit(child)
  }
  for (const block of file.doc.content) {
    const text = (block.content ?? []).map((child) => child.text ?? '').join('')
    if (text.trim()) out.push(text)
  }
  return out.join('\n\n')
}


async function saved(page) {
  await page.waitForFunction(
    () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
    undefined,
    { timeout: 30000 }
  )
}

await story(
  's5-long',
  {
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      await writeManuscript(project, '短稿', { schemaVersion: 1, doc: { type: 'doc', attrs: { lang: 'zh', headingNumbering: true }, content: [{ type: 'title', content: [{ type: 'text', text: '短稿' }] }, { type: 'paragraph', content: [{ type: 'text', text: '短稿正文。' }] }] } })
      fake.plan({ text: '这是改写后的那一段。', chunks: 3 })
      fake.default({ text: '收到。', chunks: 3 })
      return { project }
    }
  },
  async (app) => {
    const page = app.page
    const text = plainText().slice(0, 24000)
    console.log('PASTE CHARS', text.length, 'paragraphs', text.split('\n\n').length)

    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-entry[aria-label="文稿"]').click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.locator('.library-import').click()
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await page.waitForTimeout(400)

    await page.locator('.manuscript-title').click()
    await page.keyboard.insertText('长稿性能')
    await page.locator('.we-prose > p').first().click({ position: { x: 8, y: 6 } })

    // A real paste from the platform clipboard, carrying the paragraphs as HTML
    // the way a browser or Word does; plain text would arrive as one block.
    const html = text
      .split('\n\n')
      .map((line) => `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
      .join('')
    const pasteStart = Date.now()
    // The editor's own paste path, with the formats a browser puts on the
    // clipboard. A real ⌘V needs a clipboard this sandbox will not share.
    await page.evaluate((payload) => {
      const data = new DataTransfer()
      data.setData('text/plain', payload.text)
      data.setData('text/html', payload.html)
      const target = document.querySelector('.we-prose')
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, { text, html })
    await page.waitForFunction(
      (need) => (document.querySelector('.we-prose')?.textContent?.length ?? 0) >= need,
      text.length - 500,
      { timeout: 60000 }
    )
    console.log('PASTE TO DOM MS', Date.now() - pasteStart)
    await saved(page)
    console.log('PASTE TO SAVED MS', Date.now() - pasteStart)
    console.log('PASTE STATE', await page.evaluate(() => ({
      chars: document.querySelector('.we-prose')?.textContent?.length ?? 0,
      paragraphs: document.querySelectorAll('.we-prose > p').length,
      allP: document.querySelectorAll('.we-prose p').length,
      html: document.querySelector('.we-prose')?.innerHTML.slice(0, 180),
      save: document.querySelector('.manuscript-save')?.textContent
    })))
    console.log(
      'DOC',
      await page.evaluate(() => ({
        chars: document.querySelector('.we-prose')?.textContent?.length ?? 0,
        paragraphs: document.querySelectorAll('.we-prose > p').length
      }))
    )
    await shot(page, '05a-pasted')

    // Input latency: the time from beforeinput to the frame that shows the text.
    await page.evaluate(() => {
      window.__lat = []
      let start = 0
      const prose = document.querySelector('.we-prose')
      prose.addEventListener('beforeinput', () => {
        start = performance.now()
      }, true)
      const observer = new MutationObserver(() => {
        if (!start) return
        const t = start
        start = 0
        requestAnimationFrame(() => window.__lat.push(Math.round((performance.now() - t) * 10) / 10))
      })
      observer.observe(prose, { subtree: true, childList: true, characterData: true })
    })
    await page.evaluate(() => {
      const scroller = document.querySelector('.we-scroll')
      scroller.scrollTop = scroller.scrollHeight * 0.3
    })
    await page.waitForTimeout(400)
    // Fixed coordinates: the one 24k paragraph is still re-laying out, so a
    // locator click never sees it as "stable".
    await page.mouse.click(640, 430)
    await page.keyboard.press('End')
    for (let i = 0; i < 5; i += 1) await page.keyboard.type('测')
    await page.waitForTimeout(500)
    console.log('INPUT LATENCY MS', await page.evaluate(() => window.__lat))

    // Scroll to the end and back, timing the wheel.
    const scrollStart = Date.now()
    await page.mouse.move(700, 500)
    for (let i = 0; i < 8; i += 1) await page.mouse.wheel(0, 4000)
    await page.waitForTimeout(600)
    console.log('WHEEL 8x4000 MS', Date.now() - scrollStart, 'scrollTop', await page.evaluate(() => document.querySelector('.we-scroll')?.scrollTop))
    await shot(page, '05b-scrolled')
    await page.keyboard.press('Meta+ArrowDown')
    await page.waitForTimeout(600)
    await shot(page, '05c-bottom')

  }
)

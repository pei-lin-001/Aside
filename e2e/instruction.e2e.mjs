import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULT_PROMPTS, builtinStamp } from '../src/shared/prompts.ts'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { gone, launchApp, waitUntil } from './harness.mjs'

/**
 * 设置 → 指令 is where the reader's three prompt slots live, and the only place
 * the app shows whether a built-in moved on under an override. The page's whole
 * job is the state each slot is in, so the scenario reads the tags and presses
 * the buttons rather than comparing pixels: an override must survive a version
 * bump until the reader says otherwise, and pressing 改用内置 must clear it.
 *
 * The style layer lost its slot: it is one built-in now, so a profile that still
 * holds a 文风 override must show nothing for it and keep sending the built-in.
 */

const SLOTS = ['主对话', '分支', '图示']

/** The reader's own text, distinguishable from every built-in. */
const MINE = '只说一句话。'
const MY_FIGURE = '不画图。'
/** What the 文风 slot used to hold in an older profile. */
const MY_STYLE = '只说要点。'

async function boot(t, preferences) {
  const app = await launchApp({
    label: 'instruction',
    seed: async ({ userData, fake }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      await writeSettings(
        userData,
        preferences ? { ...settings, preferences } : settings
      )
      await writeSession(userData, makeSession({ id: 'conv-i', title: '指令' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await openInstruction(page)
  return { app, page }
}

async function openInstruction(page) {
  await page.keyboard.press('Meta+Comma')
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await page.locator('.sheet-nav-item', { hasText: '指令' }).click()
  await page.waitForSelector('.prompt-slot', { timeout: 5000 })
}

/** Polls the settings file until `done` accepts its preferences; returns them. */
async function waitForSettings(read, done, timeout = 10_000) {
  try {
    // The file is the fact: the save is debounced, so the page looks still
    // while the write is still to come. A read caught mid-write is not an
    // answer, which is why a throw here means "not yet".
    return await waitUntil(
      async () => {
        try {
          const prefs = JSON.parse(await read())?.preferences
          return done(prefs) ? prefs : null
        } catch {
          return null
        }
      },
      { timeoutMs: timeout, what: 'settings.json' }
    )
  } catch {
    throw new Error('settings.json 没有等到期望的内容')
  }
}

/** One row's label, tag, button text and box text, in page order. */
function rows(page) {
  return page.$$eval('.prompt-slot', (sections) =>
    sections.map((section) => ({
      label: section.querySelector('h3')?.textContent?.trim() ?? '',
      tag: section.querySelector('.slot-tag')?.textContent?.trim() ?? '',
      button: section.querySelector('.slot-head .btn')?.textContent?.trim() ?? '',
      box: section.querySelector('textarea')?.value ?? ''
    }))
  )
}

test('指令页三栏：没有文风栏，默认显示内置、按钮是恢复内置', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t)
  try {
    const listed = await rows(page)
    assert.deepEqual(listed.map((row) => row.label), SLOTS)
    for (const row of listed) {
      assert.equal(row.tag, '内置', `${row.label} 没有覆盖值`)
      assert.equal(row.button, '恢复内置')
      assert.ok(row.box.length > 0, `${row.label} 的框显示此刻发给模型的文本`)
    }
    // Each box is its own built-in block, not a copy of the neighbouring one.
    assert.equal(listed[0].box, DEFAULT_PROMPTS.main)
    assert.equal(listed[1].box, DEFAULT_PROMPTS.branch)
    assert.equal(listed[2].box, DEFAULT_PROMPTS.figure)
  } catch (error) {
    console.log(await app.screenshot('instruction-defaults-fail'))
    throw error
  }
})

test('旧设置里的文风覆盖值不显示、不生效，也不出现在保存结果里', { timeout: 60_000 }, async (t) => {
  // Exactly the shape of a profile written by the release that had a style slot.
  const { app, page } = await boot(t, {
    prompt: { main: MINE, style: MY_STYLE },
    promptBasis: { main: builtinStamp(DEFAULT_PROMPTS.main), style: builtinStamp('旧的内置文风') }
  })
  try {
    const listed = await rows(page)
    assert.deepEqual(listed.map((row) => row.label), SLOTS)
    for (const row of listed) assert.doesNotMatch(row.box, /只说要点。/)
    // The main override still counts as written against today's built-in.
    assert.equal(listed[0].tag, '已修改')
    assert.equal(listed[0].box, MINE)

    // Touching any row saves the whole profile, and the dead key is dropped:
    // nothing reads it, so it must stop being carried forward.
    await page.locator('.prompt-slot').nth(0).locator('textarea').fill(MINE + '再短一点。')
    const settingsPath = `${app.userData}/settings.json`
    const read = () => page.evaluate((path) => window.api.e2e.readFile(path), settingsPath)
    const stored = await waitForSettings(read, (prefs) => prefs?.prompt?.main === MINE + '再短一点。')
    assert.equal(stored.prompt.style, undefined)
    assert.equal(stored.promptBasis.style, undefined)
  } catch (error) {
    console.log(await app.screenshot('instruction-style-dropped-fail'))
    throw error
  }
})

test('旧设置：没有 promptBasis 的覆盖值显示「有新的内置版本」，按钮是「改用内置」', { timeout: 60_000 }, async (t) => {
  // Written before the field existed — exactly the reader's own settings file.
  const { app, page } = await boot(t, { prompt: { main: MINE, figure: MY_FIGURE } })
  try {
    const [main, branch, figure] = await rows(page)
    for (const row of [main, figure]) {
      assert.equal(row.tag, '有新的内置版本')
      assert.equal(row.button, '改用内置')
    }
    // The override is still what the prompt sends: nothing was rewritten.
    assert.equal(main.box, MINE)
    assert.equal(figure.box, MY_FIGURE)
    // Slots without an override are untouched by the others' state.
    assert.equal(branch.tag, '内置')

    // 改用内置 clears the override and the row goes back to the built-in text.
    await page.locator('.prompt-slot').nth(0).locator('.slot-head .btn').click()
    await page.waitForFunction(
      (text) => document.querySelectorAll('.prompt-slot textarea')[0]?.value === text,
      DEFAULT_PROMPTS.main,
      { timeout: 5000 }
    )
    const after = await rows(page)
    assert.equal(after[0].tag, '内置')
    assert.equal(after[0].button, '恢复内置')
    // The neighbouring override kept its own state.
    assert.equal(after[2].tag, '有新的内置版本')
  } catch (error) {
    console.log(await app.screenshot('instruction-legacy-fail'))
    throw error
  }
})

test('今天写的覆盖值先显示「已修改」；改一行后提示消失，只剩被改的那一行', { timeout: 60_000 }, async (t) => {
  // A save from this release stamped today's built-in, so it asks nothing. The
  // figure slot is left over from an older build, so it does.
  const saved = {
    prompt: { main: MINE, figure: MY_FIGURE },
    promptBasis: { main: builtinStamp(DEFAULT_PROMPTS.main) }
  }
  const { app, page } = await boot(t, saved)
  try {
    const [main, , figure] = await rows(page)
    assert.equal(main.tag, '已修改')
    assert.equal(main.button, '恢复内置')
    assert.equal(figure.tag, '有新的内置版本')
    assert.equal(figure.button, '改用内置')

    // Typing in the figure box settles it: the write re-stamps that slot.
    const box = page.locator('.prompt-slot').nth(2).locator('textarea')
    await box.click()
    await box.fill(MY_FIGURE + '再画小一点。')
    await page.waitForFunction(
      () => document.querySelectorAll('.prompt-slot')[2]?.querySelector('.slot-tag')?.textContent === '已修改',
      undefined,
      { timeout: 5000 }
    )
    // The box keeps focus (no blur), so the store — not the blur handler — is
    // what settled it. The main row's state is unchanged.
    assert.equal((await rows(page))[0].tag, '已修改')
  } catch (error) {
    console.log(await app.screenshot('instruction-settled-fail'))
    throw error
  }
})

test('写进设置文件：覆盖值与当时内置的哈希一起落盘，重开还在', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, { prompt: { main: MINE } })
  try {
    // Recover: adopt the built-in, write a branch override of our own.
    await page.locator('.prompt-slot').nth(0).locator('.slot-head .btn').click()
    const box = page.locator('.prompt-slot').nth(1).locator('textarea')
    await box.click()
    await box.fill(MY_FIGURE)
    // Only the store notices a fill: the page settles a slot on change, not on
    // blur. Pressing elsewhere is the reader's own way to leave the box.
    await page.locator('.prompt-slot').nth(2).locator('h3').click()

    // Settings saves are debounced, so the file is polled from here rather than
    // with `waitForFunction`: an async predicate resolves to a truthy Promise
    // and the wait returns before the read it was meant to wait for.
    const settingsPath = `${app.userData}/settings.json`
    const read = () => page.evaluate((path) => window.api.e2e.readFile(path), settingsPath)
    const stored = await waitForSettings(read, (prefs) => prefs?.prompt?.branch === MY_FIGURE)
    assert.equal(stored.prompt.branch, MY_FIGURE)
    assert.equal(stored.prompt.main, undefined, '恢复内置把键删掉了')
    assert.equal(
      stored.promptBasis.branch,
      builtinStamp(DEFAULT_PROMPTS.branch),
      '保存时记下当时内置文本的哈希'
    )
    assert.equal(stored.promptBasis.main, undefined)

    // Reopening the page shows the state the file describes.
    await page.keyboard.press('Escape')
    await gone(page, '.sheet')
    await openInstruction(page)
    const [main, branch] = await rows(page)
    assert.equal(main.tag, '内置')
    assert.equal(branch.tag, '已修改')
    assert.equal(branch.box, MY_FIGURE)
  } catch (error) {
    console.log(await app.screenshot('instruction-persist-fail'))
    throw error
  }
})

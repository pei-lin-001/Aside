import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { act, ask, launchApp, settle, switchTo, waitForIdle, waitUntil } from './harness.mjs'

/**
 * The walk's fixes, one scenario each, driven through the real window: the
 * model field that showed a model it did not save, the 900px layout, the
 * unconfigured composer, the provider key state, a real network failure, a
 * note's list row, 新对话 pressed twice and the branch bar across a restart.
 *
 * Every scenario starts from an empty profile unless it seeds a conversation;
 * the fake model is the only endpoint. Pictures for the report go to
 * /tmp/aside-e2e/shots/polish.
 */

const SHOTS = '/tmp/aside-e2e/shots/polish'

async function shot(page, name) {
  await mkdir(SHOTS, { recursive: true })
  // A focus ring left by the click that set the scene is state, not the scene.
  await page
    .evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    .catch(() => undefined)
  await page
    .evaluate(() => {
      for (const animation of document.getAnimations()) {
        try {
          animation.finish()
        } catch {
          // Infinite animations cannot finish; leave them.
        }
      }
    })
    .catch(() => undefined)
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

async function boot(t, label, seed, options = {}) {
  const app = await launchApp({ label, seed, ...options })
  t.after(() => app.close().catch(() => undefined))
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

async function settings(page) {
  await page.locator('.rail-settings').click()
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await settle(page)
}

async function closeSettings(page) {
  await page.keyboard.press('Escape')
  await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })
}

/**
 * The window's content size, then the page's own `innerWidth`: the layout is
 * laid out against the page, so the new size is real only once the renderer has
 * it. What the columns do with it is the caller's `settle`.
 */
async function resize(app, page, width, height) {
  await app.app.evaluate(({ BrowserWindow }, size) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height)
  }, { width, height })
  await page.waitForFunction((w) => window.innerWidth === w, width, { timeout: 5000 })
}

async function sessionsOnDisk(page) {
  return page.evaluate(async () => {
    const rows = await window.api.listSessions()
    const loaded = []
    for (const row of rows) loaded.push(await window.api.loadSession(row.id))
    return loaded.filter(Boolean)
  })
}

function emptyOf(session) {
  return Object.keys(session.nodes).length === 0 && Object.keys(session.threads).length === 1
}

test('模型预设：新预设显示并保存同一个模型，作主预设后能发出', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'fix-model', async ({ userData, fake }) => {
    const settings = settingsFor({ baseURL: fake.baseURL })
    // A second provider on the same fake server, so switching one for the
    // other is a real switch with a known catalog.
    settings.providers.push({
      id: 'fake2',
      name: 'E2E2',
      kind: 'openai',
      baseURL: fake.baseURL
    })
    await writeSettings(userData, settings)
    fake.default({ text: '收到，这是假模型的回答。', chunks: 2 })
  })

  await settings(page)
  await page.locator('.sheet-nav-item', { hasText: '模型预设' }).click()
  await page.locator('button', { hasText: '添加预设' }).click()
  // The preset's own model is picked when it is added; its save is the page's.
  await settle(page)

  // What the picker displays is what the preset stores.
  await page.waitForFunction(
    () => {
      const button = document.querySelector(
        '.sheet .select-button[aria-label="新预设 的模型 id"]'
      )
      return Boolean(button && button.textContent?.includes('e2e-model'))
    },
    undefined,
    { timeout: 10_000 }
  )
  assert.equal(
    await page.locator('.sheet .select-button[aria-label="新预设 的模型 id"]').innerText(),
    'e2e-model'
  )
  const stored = await page.evaluate(async () => (await window.api.getSettings()).presets.at(-1))
  assert.equal(stored.model, 'e2e-model', '界面显示的模型必须写进设置')
  assert.match(
    await page.locator('.fold-head', { hasText: '新预设' }).innerText(),
    /e2e-model/
  )
  // Switching the provider resets the model; the field shows the new
  // provider's first model, so that is what the preset must store.
  await page.locator('.sheet .select-button[aria-label="新预设 使用的供应商"]').click()
  await page.locator('.select-pop .select-option', { hasText: 'E2E2' }).first().click()
  await page.waitForFunction(
    () => {
      const button = document.querySelector(
        '.sheet .select-button[aria-label="新预设 的模型 id"]'
      )
      return Boolean(button && button.textContent?.includes('e2e-model'))
    },
    undefined,
    { timeout: 10_000 }
  )
  await waitUntil(
    async () =>
      await page.evaluate(async () => {
        const preset = (await window.api.getSettings()).presets.at(-1)
        return preset?.providerId === 'fake2'
      }),
    { what: '换供应商落盘' }
  )
  const switched = await page.evaluate(async () => (await window.api.getSettings()).presets.at(-1))
  assert.equal(switched.providerId, 'fake2')
  assert.equal(switched.model, 'e2e-model', '换供应商后显示的模型没有写进设置')
  assert.match(await page.locator('.fold-head', { hasText: '新预设' }).innerText(), /e2e-model/)
  await shot(page, 'settings-presets')

  // Make it the main preset and ask: the app must not answer 「还没有填写模型 id」.
  await page.locator('.sheet .select-button[aria-label="主对话所用预设"]').click()
  await page.locator('.select-pop .select-option', { hasText: '新预设' }).first().click()
  await closeSettings(page)
  await ask(page, '这一问用新预设')
  await waitForIdle(page)
  assert.equal(app.fake.turns().length, 1)
  assert.match(
    await page.locator('.msg-reply .prose').last().innerText(),
    /收到，这是假模型的回答/
  )
})

test('900 宽：右栏让出 350 的中栏，选择条只剩完整可点的图标', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'fix-narrow', async ({ userData, fake, root }) => {
    await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
    await writeProject(userData, projectRow({ id: 'p1', name: '开题', root }))
    await writeSession(userData, makeSession({ id: 'conv-m', title: '窄窗测试', projectId: 'p1' }))
    fake.default({ text: '第一段回答，用来开一条分支。\n\n第二段回答。', chunks: 4, delay: 5 })
  })

  await switchTo(page, 'conv-m')
  await ask(page, '什么是迹？')
  await waitForIdle(page)

  // Open the bar wide, then shrink the window under it: the column has to give
  // room back on the same pass, not keep the width it chose at 1400.
  await resize(app, page, 1400, 800)
  await settle(page)
  await act(page, 'click:page-head control=分支栏')
  await page.waitForSelector('.margin', { timeout: 5000 })
  await page.locator('.page .msg-reply .fork-glyph').last().click()
  await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })

  await resize(app, page, 1000, 760)
  await settle(page)
  await resize(app, page, 900, 700)
  await settle(page)

  const widths = await page.evaluate(() => ({
    window: window.innerWidth,
    rail: Math.round(document.querySelector('.rail')?.getBoundingClientRect().width ?? -1),
    page: Math.round(document.querySelector('.page')?.getBoundingClientRect().width ?? -1),
    margin: Math.round(document.querySelector('.margin')?.getBoundingClientRect().width ?? -1)
  }))
  assert.equal(widths.window, 900)
  assert.equal(widths.rail, 220)
  assert.ok(widths.page >= 349, `中栏只有 ${widths.page}px`)
  assert.ok(widths.margin <= 331, `右栏 ${widths.margin}px 抢走了中栏`)
  assert.equal(
    widths.rail + widths.page + widths.margin,
    900,
    `三栏之和不是窗口：${JSON.stringify(widths)}`
  )

  // Both composers at this width: the three pickers are icon buttons, with
  // the whole button and a hover name — no half-cut label.
  const chips = page.locator('.composer-page .composer-picks .select-quiet .select-button')
  await chips.first().waitFor({ timeout: 5000 })
  const count = await chips.count()
  assert.equal(count, 3, '模型 / 思考 / 权限三个控件')
  for (let index = 0; index < count; index++) {
    const chip = chips.nth(index)
    const box = await chip.boundingBox()
    assert.ok(box && box.width >= 24 && box.height >= 24, `选择条按钮被压成 ${JSON.stringify(box)}`)
    // Names come from HoverNames (data-name); a native title would show a second tip.
    assert.ok(
      (await chip.getAttribute('data-name'))?.trim(),
      `第 ${index + 1} 个选择条按钮没有 data-name`
    )
    assert.equal(await chip.getAttribute('title'), null, `第 ${index + 1} 个选择条按钮还有原生 title`)
    assert.equal((await chip.innerText()).trim(), '', '窄宽度下不应再显示半截文字')
  }
  const valuesHidden = await page
    .locator('.composer-page .composer-picks .select-value')
    .first()
    .evaluate((el) => getComputedStyle(el).display)
  assert.equal(valuesHidden, 'none')

  const marginChips = page.locator('.margin .composer-picks .select-quiet .select-button')
  const marginCount = await marginChips.count()
  assert.ok(marginCount >= 2, `右栏选择条只有 ${marginCount} 个控件`)
  for (let index = 0; index < marginCount; index++) {
    const chip = marginChips.nth(index)
    const box = await chip.boundingBox()
    assert.ok(box && box.width >= 24 && box.height >= 24, `右栏选择条按钮被压成 ${JSON.stringify(box)}`)
    assert.ok((await chip.getAttribute('data-name'))?.trim(), '右栏选择条按钮没有 data-name')
    assert.equal(await chip.getAttribute('title'), null, '右栏选择条按钮还有原生 title')
  }
  assert.equal(
    await page.locator('.margin .composer-picks .select-value').first().evaluate((el) => getComputedStyle(el).display),
    'none'
  )

  await shot(page, '900-light')

  // Dark, through the real reading page.
  await page.keyboard.press('Meta+,')
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await page.locator('.sheet-nav-item', { hasText: '阅读' }).click()
  await page.locator('.seg-pick', { hasText: '深色' }).click()
  await settle(page)
  await closeSettings(page)
  await settle(page)
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
  await shot(page, '900-dark')

  // A glyph button still opens its menu (after the pictures: the focus ring
  // would otherwise sit on the chip the reader is looking at).
  await act(page, 'click:composer control=这次回答使用哪个模型')
  await page.waitForSelector('.select-pop', { state: 'visible', timeout: 3000 })
  await page.keyboard.press('Escape')
  await page.waitForSelector('.select-pop', { state: 'detached', timeout: 3000 })

})

test('空 profile：发送位置先是「未配置模型 / 去设置」，配好后立即能发', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'fix-unconfigured', undefined)
  app.fake.default({ text: '配置好了，这是回答。', chunks: 2 })

  // First screen: the preset's provider needs a key and has none.
  await page.waitForSelector('.composer-page .composer-unready', { timeout: 10_000 })
  assert.equal(
    (await page.locator('.composer-page .composer-unready-label').innerText()).trim(),
    '未配置模型'
  )
  assert.equal(await page.locator('.composer-page .send').count(), 0)
  await shot(page, 'empty-profile')

  // Enter does not send and the words stay.
  const box = page.locator('.composer-page textarea.composer-input')
  await box.click()
  await box.fill('第一问')
  await box.press('Enter')
  // Nothing was sent: the page is quiet and no request left the window.
  await settle(page)
  assert.equal(app.fake.turns().length, 0)
  assert.equal(await box.inputValue(), '第一问')

  // 去设置 lands on the provider that needs the key, with its row unfolded.
  await page.locator('.composer-unready button', { hasText: '去设置' }).click()
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await page.waitForSelector('#provider-openai.is-open', { timeout: 5000 })
  assert.match(await page.locator('.sheet-nav-item.is-current').innerText(), /供应商/)

  // Fill the address and the key the way a reader would.
  await page.locator('#provider-openai input[aria-label="OpenAI 的地址"]').fill(app.fake.baseURL)
  await settle(page)
  await page.locator('#provider-openai input[aria-label="OpenAI 的 API key"]').fill('e2e-key')
  await page.locator('#provider-openai button', { hasText: '保存' }).click()
  // The address is loopback now, so the row hides its key state (a local
  // endpoint takes no key); the field's own placeholder still reports the save.
  await page.waitForFunction(
    () =>
      document
        .querySelector('#provider-openai input[aria-label="OpenAI 的 API key"]')
        ?.getAttribute('placeholder') === '已保存',
    undefined,
    { timeout: 5000 }
  )
  await closeSettings(page)

  // The same composer recovers without a restart.
  await page.waitForSelector('.composer-page .composer-unready', { state: 'detached', timeout: 5000 })
  await box.click()
  await box.press('Enter')
  await page.waitForSelector('.msg-reply .prose', { timeout: 20_000 })
  await waitForIdle(page)
  assert.equal(app.fake.turns().length, 1)
  assert.match(await page.locator('.msg-reply .prose').last().innerText(), /配置好了/)
})

test('空 profile：缺模型时去设置落在模型预设页，选好模型后恢复', { timeout: 90_000 }, async (t) => {
  const { page } = await boot(t, 'fix-unconfigured-model', async ({ userData, fake }) => {
    const settings = settingsFor({ baseURL: fake.baseURL })
    settings.presets[0].model = ''
    await writeSettings(userData, settings)
  })

  await page.waitForSelector('.composer-page .composer-unready', { timeout: 10_000 })

  // Leave the sheet on another page first: the request has to name its own
  // page instead of inheriting the one the reader used last.
  await page.keyboard.press('Meta+,')
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await page.locator('.sheet-nav-item', { hasText: '用量' }).click()
  await settle(page)
  await closeSettings(page)

  await page.locator('.composer-unready button', { hasText: '去设置' }).click()
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await page.waitForFunction(
    () => document.querySelector('.sheet-nav-item.is-current')?.textContent?.includes('模型预设'),
    undefined,
    { timeout: 3000 }
  )

  // The preset's own field writes the first model it shows.
  await page.locator('.fold-head', { hasText: '主思考' }).click()
  await page.waitForFunction(
    () => {
      const button = document.querySelector('.sheet .select-button[aria-label="主思考 的模型 id"]')
      return Boolean(button && button.textContent?.includes('e2e-model'))
    },
    undefined,
    { timeout: 10_000 }
  )
  // The settings file is written after the page's own debounce.
  await settle(page)
  const stored = await page.evaluate(async () => (await window.api.getSettings()).presets[0].model)
  assert.equal(stored, 'e2e-model')
  await closeSettings(page)
  await page.waitForSelector('.composer-page .send', { timeout: 5000 })
  assert.equal(await page.locator('.composer-page .composer-unready').count(), 0)
})

test('供应商页：不需要 Key 的不显示状态，缺的显示「未填 Key」', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t, 'fix-provider-key', undefined)
  await settings(page)
  await page.locator('.sheet-nav-item', { hasText: '供应商' }).click()
  await page.waitForSelector('#provider-openai', { timeout: 5000 })

  assert.match(
    await page.locator('#provider-openai .fold-head .key-state').innerText(),
    /未填 Key/
  )
  assert.match(
    await page.locator('#provider-anthropic .fold-head .key-state').innerText(),
    /未填 Key/
  )
  // The local Ollama daemon takes no key: there is no state to report at all.
  assert.equal(await page.locator('#provider-ollama .fold-head .key-state').count(), 0)
  // Ollama Cloud is not local, so it is a provider that does need one.
  assert.match(
    await page.locator('#provider-ollama-cloud .fold-head .key-state').innerText(),
    /未填 Key/
  )
  assert.equal(await page.locator('text=未保存').count(), 0)
})

test('网络失败说「连不上」，详情保留原始错误', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t, 'fix-network', async ({ userData, fake }) => {
    // Nothing listens on port 1: the request fails before it leaves the machine.
    await writeSettings(userData, settingsFor({ baseURL: 'http://127.0.0.1:1/v1' }))
    fake.default({ text: '不会被问到的回答。', chunks: 1 })
  })

  await page.locator('.composer-page textarea.composer-input').fill('这一问连不上')
  await page.locator('.composer-page textarea.composer-input').press('Enter')
  await page.waitForSelector('.page .msg-error', { timeout: 20_000 })
  await settle(page)
  const text = await page.locator('.page .msg-error .error-note-text').innerText()
  assert.match(text, /连不上 E2E/)
  assert.ok(!text.includes('没有权限读取'), text)
  await page.locator('.page .msg-error .error-detail-toggle').click()
  const detail = await page.locator('.page .msg-error .error-detail-body').innerText()
  assert.match(detail, /ECONNREFUSED|fetch failed/)
})

test('笔记列表行：只留链接文字，没有 Markdown 和 aside://', { timeout: 90_000 }, async (t) => {
  const { page } = await boot(t, 'fix-note-row', async ({ userData, fake }) => {
    await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
    await writeSession(userData, makeSession({ id: 'conv-note', title: '笔记测试' }))
    fake.default({
      text: '特征向量是被线性变换保持方向的那个向量。\n\n特征值就是它在那个方向上被拉伸的倍数。',
      chunks: 5,
      delay: 10
    })
    // U21：浮片靠退场动画才点得到，修好后去掉
  }, { motion: 'real' })

  await switchTo(page, 'conv-note')
  await ask(page, '什么是特征向量？')
  await waitForIdle(page)
  await settle(page)

  const para = page.locator('.page .msg-reply .prose p').last()
  const box = await para.boundingBox()
  await page.mouse.move(box.x + 4, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 8, box.y + box.height / 2, { steps: 14 })
  await page.mouse.up()
  // The chip arrives with the selection; its entrance is the page's own motion.
  await settle(page)
  await page.locator('.pick-acts button', { hasText: '存入笔记' }).click()
  // Writing the note is an IPC round trip: the file is the fact, not the chip.
  await waitUntil(
    async () =>
      await page.evaluate(async () => {
        const notes = await window.api.listNotes()
        return notes.some((note) => `${note.heading} ${note.preview}`.includes('特征向量'))
      }),
    { what: '存入的段落落盘到笔记' }
  )

  await act(page, 'click:note-button')
  await page.waitForSelector('.note-panel.is-open .note-row', { timeout: 5000 })
  const row = await page.locator('.note-row').first().innerText()
  assert.ok(!row.includes('aside://'), row)
  assert.ok(!row.includes(']('), row)
  assert.ok(!row.includes('**'), row)
  assert.match(row, /什么是特征向量/, row)
})

test('新对话：同一范围已有空对话时直接切回，不新建', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t, 'fix-new-twice', async ({ userData, fake }) => {
    await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
  })

  await act(page, 'click:rail control=新对话')
  await act(page, 'click:rail control=新对话')

  const sessions = await sessionsOnDisk(page)
  assert.equal(sessions.length, 1, `两个空对话：${sessions.map((s) => s.id).join(', ')}`)
  assert.ok(emptyOf(sessions[0]))
  assert.equal(await page.locator('.rail-item[data-session-id]').count(), 1)
})

test('打开项目：切走的那个空对话从列表和磁盘删掉', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'fix-project-blank', async ({ userData, fake }) => {
    await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
  })

  // The app opened with one empty conversation; adding a project leaves it.
  await page.evaluate((folder) => window.api.e2e.dialog({ paths: [folder] }), app.folder)
  await act(page, 'click:rail control=打开文件夹')
  // The left-behind blank conversation is deleted after the project's own one is
  // written: the disk is where that finishes, so that is what waits. The
  // project's id is part of the condition — the app already has one blank
  // conversation before the press, and waiting for "one" alone would return
  // before anything happened.
  await waitUntil(
    async () => {
      const sessions = await sessionsOnDisk(page)
      return sessions.length === 1 && Boolean(sessions[0].projectId)
    },
    { timeoutMs: 10_000, what: '切走的空对话从列表和磁盘删掉' }
  )

  const sessions = await sessionsOnDisk(page)
  assert.equal(sessions.length, 1, `空对话没删：${sessions.map((s) => s.id).join(', ')}`)
  assert.ok(sessions[0].projectId, '留下的是项目里的新对话')
  assert.ok(emptyOf(sessions[0]))
})

test('打开项目：有草稿的空对话留着', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'fix-project-draft', async ({ userData, fake }) => {
    await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
  })

  await page.locator('.composer-page textarea.composer-input').fill('还没发出去的半句话')
  await page.evaluate((folder) => window.api.e2e.dialog({ paths: [folder] }), app.folder)
  await act(page, 'click:rail control=打开文件夹')
  // The project's new conversation is written; the draft is not deleted.
  await waitUntil(
    async () => {
      const sessions = await sessionsOnDisk(page)
      return sessions.length === 2 && sessions.some((session) => !session.projectId)
    },
    { timeoutMs: 10_000, what: '项目的新对话落盘，草稿还在' }
  )

  const sessions = await sessionsOnDisk(page)
  assert.equal(sessions.length, 2, `有草稿的对话被删了：${sessions.map((s) => s.id).join(', ')}`)
  const loose = sessions.find((session) => !session.projectId)
  assert.ok(loose, '没有草稿的那一场')
  assert.equal(await page.locator(`.rail-item[data-session-id="${loose.id}"]`).count(), 1)
  await page.locator(`.rail-item[data-session-id="${loose.id}"] .rail-open`).click()
  // The session file is read on the switch; the draft appears once it has.
  await settle(page)
  assert.equal(
    await page.locator('.composer-page textarea.composer-input').inputValue(),
    '还没发出去的半句话'
  )
})

test('分支栏：从 ⑂ 打开也记进 study-margin，重启后仍开着', { timeout: 90_000 }, async (t) => {
  const first = await launchApp({
    label: 'fix-margin-a',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'c', title: '分支开关' }))
      fake.default({ text: '回答。', chunks: 2 })
    }
  })
  try {
    const page = first.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'c')
    await ask(page, '一层问题')
    await waitForIdle(page)
    await page.locator('.page .msg-reply .fork-glyph').last().click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    const follow = page.locator('.margin .composer-margin textarea')
    await follow.fill('二层问题')
    await follow.press('Enter')
    await waitForIdle(page)
    assert.equal(await page.locator('.margin').count(), 1)
    assert.equal(await page.evaluate(() => localStorage.getItem('study-margin')), 'open')
  } finally {
    await first.close().catch(() => undefined)
  }

  const second = await launchApp({
    label: 'fix-margin-b',
    dataDir: first.userData,
    seed: async ({ userData, fake }) => {
      const settings = JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8'))
      for (const provider of settings.providers) provider.baseURL = fake.baseURL
      await writeSettings(userData, settings)
      fake.default({ text: '回答。', chunks: 2 })
    }
  })
  t.after(() => second.close().catch(() => undefined))
  const page = second.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  // The remembered state is a column that has to be on screen, not a guess.
  await page.locator('.margin').waitFor({ timeout: 10_000 })
  assert.equal(await page.locator('.margin').count(), 1, '重启后分支栏应仍开着')
  assert.equal(await page.evaluate(() => localStorage.getItem('study-margin')), 'open')

  // Closing writes the same key; the answer's branch chip opens it again.
  await act(page, 'click:right-head control=关闭分支栏')
  await settle(page)
  assert.equal(await page.evaluate(() => localStorage.getItem('study-margin')), 'closed')
  await page.locator('.page .fork-chip').first().click()
  await page.waitForSelector('.margin', { timeout: 5000 })
  assert.equal(await page.evaluate(() => localStorage.getItem('study-margin')), 'open')
})

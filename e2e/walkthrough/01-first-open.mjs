import { story, shot, seen, consoleTail } from './lib.mjs'

/**
 * Story 1: a reader opens the app for the first time, finds a model, and asks
 * their first question.
 *
 * The profile ships with five providers and no key. This reader has a local
 * endpoint (Ollama on their own machine, which is what the harness's fake
 * server looks like) so the whole road is walked: 设置 → 供应商 → 添加 → 自定义
 * → 地址 → 模型预设 → 主思考 → 供应商/模型 → 回对话 → 提问.
 */
await story('first-open', {}, async (app) => {
  const page = app.page
  const baseURL = app.fake.baseURL
  app.fake.default({ text: '特征值是线性变换下方向不变的非零向量对应的伸缩倍数。', chunks: 6, delay: 60 })

  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.locator('.rail-settings').click()
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await page.waitForTimeout(300)
  await page.locator('.sheet-nav-item', { hasText: '供应商' }).click()
  await page.waitForTimeout(300)

  await page.locator('button', { hasText: '添加供应商' }).click()
  await page.waitForTimeout(300)
  const custom = page.locator('.template', { hasText: '自定义' })
  await custom.scrollIntoViewIfNeeded()
  await page.waitForTimeout(150)
  await custom.click()
  await page.waitForTimeout(300)
  await page.locator('.sheet input[aria-label="自定义 的地址"]').fill(baseURL)
  await page.waitForTimeout(400)
  console.log('STEP 1 provider:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '01a-provider'))

  // The preset still points at OpenAI: switch it to the new provider and give
  // it a model id. The model field falls back to a text box, since a custom
  // endpoint has no catalog.
  await page.locator('.sheet-nav-item', { hasText: '模型预设' }).click()
  await page.waitForTimeout(300)
  await page.locator('.fold-head', { hasText: '主思考' }).click()
  await page.waitForTimeout(400)
  console.log('STEP 2 preset open:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '01b-preset-open'))

  await page.locator('.sheet button[aria-haspopup="listbox"]', { hasText: 'OpenAI' }).first().click()
  await page.waitForTimeout(300)
  console.log('STEP 3 provider select:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '01c-provider-select'))
  await page.locator('.select-pop button', { hasText: '自定义' }).first().click()
  await page.waitForTimeout(400)
  console.log('STEP 4 provider chosen:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '01d-provider-chosen'))

  const model = page.locator('.sheet .select-button[aria-label="主思考 的模型 id"], .sheet input[aria-label="主思考 的模型 id"]')
  console.log('model fields:', await model.count())
  console.log(await shot(page, '01d-model-field'))
  if (await page.locator('.sheet .select-button[aria-label="主思考 的模型 id"]').count()) {
    await page.locator('.sheet .select-button[aria-label="主思考 的模型 id"]').click()
    await page.waitForTimeout(300)
    console.log('MODEL OPTIONS:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '01e-model-options'))
    await page.locator('.select-pop .select-option', { hasText: 'e2e-model' }).first().click()
  } else {
    await page.locator('.sheet input[aria-label="主思考 的模型 id"]').fill('e2e-model')
  }
  await page.waitForTimeout(500)
  console.log('STEP 5 model typed:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '01e-model-typed'))

  // Back to the conversation and ask.
  await page.keyboard.press('Escape')
  await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })
  const folded = await page.evaluate(() => document.documentElement.innerHTML.includes('rail-folded'))
  console.log('rail folded after Escape:', folded)
  const footer = page.locator('.composer-page .composer-foot, .composer-page .composer-meta')
  console.log('composer foot:', await footer.count())
  console.log('STEP 6 back on conversation:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '01f-back'))

  const box = page.locator('.composer-page textarea.composer-input')
  await box.click()
  await box.fill('什么是特征值？')
  await box.press('Enter')
  await page.waitForSelector('.msg-reply .prose', { timeout: 20000 })
  await page.waitForFunction(() => !document.querySelector('.caret'), undefined, { timeout: 20000 })
  await page.waitForTimeout(500)
  console.log('STEP 7 answered:', JSON.stringify(await seen(page)))
  console.log('ANSWER:', JSON.stringify(await page.locator('.msg-reply .prose').last().innerText()))
  console.log(await shot(page, '01g-answered'))
  console.log(consoleTail(app, 5))
})

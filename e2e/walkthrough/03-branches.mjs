import { settingsFor, writeSettings, writeSession, makeSession } from '../fixtures.mjs'
import { shot, seen, launch, consoleTail } from './lib.mjs'

/**
 * Story 3: ask something, open a branch on the answer, open a branch inside
 * that branch, one more inside that, move between all three and back to the
 * main conversation, then quit and find them again.
 *
 * One app run, then a second launch on the same profile. The branch bar's list
 * is being reworked by another worker; what this story watches is only whether
 * a reader can get in, get back and find things again.
 */
const label = 'branches'
const first = await launch({
  label: `${label}-a`,
  seed: async ({ userData, fake }) => {
    await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
    await writeSession(userData, makeSession({ id: 'conv-main', title: '开题：特征值' }))
    fake.default({
      text: '第一层回答：特征值刻画线性变换在某个方向上的伸缩。\n\n第二段：它满足 Av = λv，其中 v 非零。',
      chunks: 6,
      delay: 20
    })
  }
})
const pageOf = (app) => app.page
const askIn = async (page, selector, text) => {
  const box = page.locator(selector)
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await page.waitForFunction(
    (sel) => document.querySelector(sel)?.value === '',
    selector,
    { timeout: 5000 }
  )
}
const waitIdle = (page) =>
  page.waitForFunction(
    () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
    undefined,
    { timeout: 30000 }
  )

let branchIds = []
try {
  const page = pageOf(first)
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  // Open the seeded conversation.
  await page.locator('.rail-item[data-session-id="conv-main"] .rail-open').click()
  await page.waitForTimeout(500)

  // Level 0: the main conversation.
  await askIn(page, '.composer-page textarea.composer-input', '特征值到底在刻画什么？')
  await waitIdle(page)
  console.log('STEP 1 main answered:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '03a-main-answered'))

  // Level 1: the answer's fork action.
  await page.locator('.page .msg-reply .fork-glyph').last().click()
  await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
  await page.waitForTimeout(500)
  console.log('STEP 2 branch 1 open:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '03b-branch1-open'))
  first.fake.default({ text: '第二层回答：几何上它对应把某个方向拉长 λ 倍。', chunks: 4, delay: 20 })
  await askIn(page, '.margin .composer-margin textarea', '能画个几何图景吗？')
  await waitIdle(page)
  console.log('STEP 3 branch 1 answered:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '03c-branch1-answered'))

  // Level 2: fork the branch's own answer.
  await page.locator('.margin .msg-reply .fork-glyph').last().click()
  await page.waitForTimeout(700)
  console.log('STEP 4 branch 2:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '03d-branch2-open'))
  first.fake.default({ text: '第三层回答：λ 也可以是复数，那对应旋转加伸缩。', chunks: 4, delay: 20 })
  await askIn(page, '.margin .composer-margin textarea', '复特征值怎么理解？')
  await waitIdle(page)
  console.log('STEP 5 branch 2 answered:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '03e-branch2-answered'))

  // Level 3.
  await page.locator('.margin .msg-reply .fork-glyph').last().click()
  await page.waitForTimeout(700)
  console.log('STEP 6 branch 3:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '03f-branch3-open'))
  first.fake.default({ text: '第四层回答：旋转矩阵的特征值是 e^{±iθ}。', chunks: 4, delay: 20 })
  await askIn(page, '.margin .composer-margin textarea', '那旋转矩阵呢？')
  await waitIdle(page)
  console.log('STEP 7 branch 3 answered:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '03g-branch3-answered'))

  // Where can the reader go from here? Collect the crumbs and the tree.
  console.log('CRUMBS:', JSON.stringify(await page.locator('.margin .crumbs').innerText().catch(() => 'none')))
  console.log('CRUMB BUTTONS:', await page.locator('.margin .crumb').count())
  const treeButton = page.locator('.margin .tree-btn')
  console.log('tree button:', await treeButton.count(), await treeButton.getAttribute('aria-label'))
  if (await treeButton.count()) {
    await treeButton.click()
    await page.waitForTimeout(600)
    console.log('STEP 8 tree open:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '03h-tree'))
    // The whole tree as the reader sees it.
    const rows = await page.locator('.thread-tree-row').allInnerTexts()
    console.log('TREE ROWS:', JSON.stringify(rows))
    branchIds = await page.locator('.thread-tree-row').evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-thread-id') ?? el.textContent)
    )
    console.log('TREE DATA:', JSON.stringify(branchIds))
  }

  // Back to the main conversation: the breadcrumb's first crumb should be it.
  const crumbs = page.locator('.margin .crumb')
  console.log('crumb texts:', JSON.stringify(await crumbs.allInnerTexts()))
  if (await crumbs.count() > 1) {
    await crumbs.first().click()
    await page.waitForTimeout(700)
    console.log('STEP 9 after first crumb:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '03i-first-crumb'))
  }

  // Close the whole column and return to the main conversation in the middle.
  const close = page.locator('.margin .close')
  if (await close.count()) {
    await close.click()
    await page.waitForTimeout(700)
  }
  console.log('STEP 10 column closed:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '03j-column-closed'))

  // The fork glyph on the main answer should bring the branches back.
  const chipCount = await page.locator('.page .fork-list, .page .fork-chip').count()
  console.log('fork chips under the answer:', chipCount)
  if (chipCount) {
    console.log('chip labels:', JSON.stringify(await page.locator('.page .fork-chip, .page .fork-list').allInnerTexts()))
  }
  console.log(await shot(page, '03k-main-chips'))
  console.log(consoleTail(first, 8))
} catch (error) {
  console.log('FIRST RUN FAILED:', error.message)
  console.log(await shot(pageOf(first), '03-fail'))
  console.log(consoleTail(first, 40))
  process.exitCode = 1
} finally {
  await first.close().catch(() => undefined)
}

// Second launch, same profile: are the branches still findable?
const second = await launch({
  label: `${label}-b`,
  dataDir: first.userData,
  seed: async ({ userData, fake }) => {
    // Point the profile at this run's fake server; everything else is what the
    // first run left on disk.
    const { readFile } = await import('node:fs/promises')
    const { join } = await import('node:path')
    const path = join(userData, 'settings.json')
    const settings = JSON.parse(await readFile(path, 'utf8'))
    for (const provider of settings.providers) provider.baseURL = fake.baseURL
    await writeSettings(userData, settings)
    fake.default({ text: '重启后的回答。', chunks: 3, delay: 0 })
  }
})
try {
  const page = second.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.waitForTimeout(800)
  console.log('RESTART STEP 1:', JSON.stringify(await seen(page)))
  console.log(await shot(page, '03l-restart'))
  const railTitle = await page.locator('.rail-title').first().innerText().catch(() => 'none')
  console.log('rail:', JSON.stringify(railTitle))
  // Open the conversation and look for the branches.
  await page.locator('.rail-item .rail-open').first().click()
  await page.waitForTimeout(800)
  console.log('RESTART STEP 2:', JSON.stringify(await seen(page)))
  console.log('fork chips after restart:', await page.locator('.fork-chip, .fork-list').count())
  console.log(await shot(page, '03m-restart-conversation'))
  const reopen = page.locator('.page .msg-reply .fork-glyph').last()
  if (await reopen.count()) {
    await reopen.click()
    await page.waitForTimeout(800)
    console.log('RESTART STEP 3 (fork glyph):', JSON.stringify(await seen(page)))
    console.log(await shot(page, '03n-restart-branch'))
    const tree = page.locator('.margin .tree-btn')
    if (await tree.count()) {
      await tree.click()
      await page.waitForTimeout(600)
      console.log('RESTART TREE ROWS:', JSON.stringify(await page.locator('.thread-tree-row').allInnerTexts()))
      console.log(await shot(page, '03o-restart-tree'))
    }
    const crumbTexts = await page.locator('.margin .crumb').allInnerTexts()
    console.log('RESTART CRUMBS:', JSON.stringify(crumbTexts))
  }
} catch (error) {
  console.log('SECOND RUN FAILED:', error.message)
  console.log(await shot(second.page, '03-restart-fail'))
  console.log(consoleTail(second, 40))
  process.exitCode = 1
} finally {
  await second.close().catch(() => undefined)
}

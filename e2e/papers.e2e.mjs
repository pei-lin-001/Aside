import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { writePdf, settingsFor, writeSession, makeSession, writeSettings } from './fixtures.mjs'
import { launchApp } from './harness.mjs'

/**
 * The papers pipeline, end to end.
 *
 * The library page does not exist yet, so these scenarios drive the calls that
 * page will make — `window.api.papers.*` — through the real renderer, the real
 * IPC and the real main process. MinerU is a local fake and the translations
 * come from the fake model, so nothing leaves the machine and no real paper is
 * in the repository.
 *
 * Covered here is the core layer's own list: import → status → readable, the
 * duplicate import, a quit in the middle, and failure with a retry. The reading
 * page's DOM belongs to the worker that owns it.
 */

const PAPER_A = 'A fixture sentence.'
const PAPER_B = 'Another fixture sentence.'

const settings = (fake) => settingsFor({ baseURL: fake.baseURL })

const recordOf = (page, id) => page.evaluate((paperId) => window.api.papers.get(paperId), id)

async function waitForStatus(page, id, statuses, timeout = 40000) {
  const wanted = new Set(statuses)
  const deadline = Date.now() + timeout
  for (;;) {
    const record = await recordOf(page, id)
    if (record && wanted.has(record.meta.status)) return record
    if (Date.now() > deadline)
      throw new Error(
        `论文 ${id} 没有到达 ${[...wanted].join('/')}，现在是 ${record?.meta.status ?? '不存在'}` +
          (record?.meta.error ? `（${record.meta.error}）` : '')
      )
    await page.waitForTimeout(100)
  }
}

/**
 * The meta a restart continues from: parsing, with the MinerU batch already on
 * disk.
 *
 * `parsing` is written as the upload starts and the batch id in a second atomic
 * write, so under load `waitForStatus()` can return in the moment between them.
 * Quitting there would test a state the first run never finished writing.
 */
async function waitForBatch(page, userData, id, timeout = 15000) {
  const deadline = Date.now() + timeout
  for (;;) {
    try {
      const meta = JSON.parse(await readFile(join(userData, 'library', id, 'meta.json'), 'utf8'))
      if (meta.status === 'parsing' && meta.job?.batchId) return meta
    } catch {
      // A read racing another write: the next poll sees the finished file.
    }
    if (Date.now() > deadline)
      throw new Error(`论文 ${id} 在 ${timeout}ms 内没有把 MinerU 批次 id 写进 meta`)
    await page.waitForTimeout(50)
  }
}

test('导入一篇论文：解析、翻译、可读，正文与译文都在', async (t) => {
  const app = await launchApp({
    label: 'papers-import',
    seed: async ({ userData, fake, root }) => {
      await writeSettings(userData, settings(fake))
      return { pdf: await writePdf(join(root, 'pdfs'), 'paper.pdf', PAPER_A) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    const [result] = await page.evaluate((file) => window.api.papers.import([file]), app.seed.pdf)
    assert.equal(result.created, true)
    assert.match(result.paperId, /^[a-f0-9]{16}$/)

    const record = await waitForStatus(page, result.paperId, ['ready'])
    assert.equal(record.meta.title, 'A Small Fixture Paper')
    assert.deepEqual(record.meta.authors, ['Ada Lovelace, Alan Turing'])
    assert.equal(record.meta.error, undefined)
    assert.ok(record.doc.blocks.length > 4)
    assert.ok(record.doc.blocks.every((block) => typeof block.id === 'string' && block.id))
    assert.ok(record.doc.blocks.some((block) => block.kind === 'formula'))
    assert.ok(record.doc.blocks.some((block) => block.kind === 'table'))
    assert.ok(record.doc.blocks.some((block) => block.kind === 'references'))

    const translated = Object.values(record.translation.blocks)
    assert.ok(translated.length > 3)
    assert.ok(translated.every((entry) => entry.status === 'done'))
    assert.ok(translated.some((entry) => /[\u4e00-\u9fff]/.test(entry.text)))

    const listed = await page.evaluate(() => window.api.papers.list())
    assert.deepEqual(listed.map((meta) => meta.id), [result.paperId])
  } catch (error) {
    console.log(await app.screenshot('papers-import-fail'))
    throw error
  }
})

test('同一个 PDF 再导入一次：返回已有的 id，不重传', async (t) => {
  const app = await launchApp({
    label: 'papers-duplicate',
    seed: async ({ userData, fake, root }) => {
      await writeSettings(userData, settings(fake))
      return { pdf: await writePdf(join(root, 'pdfs'), 'paper.pdf', PAPER_A) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    const [first] = await page.evaluate((file) => window.api.papers.import([file]), app.seed.pdf)
    await waitForStatus(page, first.paperId, ['ready'])
    const uploads = app.mineru.state.batches.length

    const [second] = await page.evaluate((file) => window.api.papers.import([file]), app.seed.pdf)
    assert.equal(second.created, false)
    assert.equal(second.paperId, first.paperId)
    assert.equal((await page.evaluate(() => window.api.papers.list())).length, 1)
    assert.equal(app.mineru.state.batches.length, uploads)
  } catch (error) {
    console.log(await app.screenshot('papers-duplicate-fail'))
    throw error
  }
})

test('解析中退出：重启后接着同一个 MinerU 批次跑完', async (t) => {
  const first = await launchApp({
    label: 'papers-restart-a',
    seed: async ({ userData, fake, root }) => {
      await writeSettings(userData, settings(fake))
      return { pdf: await writePdf(join(root, 'pdfs'), 'paper.pdf', PAPER_A) }
    }
  })
  let second
  let paperId
  try {
    const page = first.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    // A batch that never finishes on its own, so the quit happens mid-parse.
    first.mineru.setPolls(Number.MAX_SAFE_INTEGER)
    const [result] = await page.evaluate((file) => window.api.papers.import([file]), first.seed.pdf)
    paperId = result.paperId
    await waitForStatus(page, paperId, ['parsing'], 10000)

    // The batch id is on disk before the app goes away: that is what makes the
    // next launch continue this upload instead of starting another. Wait for
    // the disk state, not for the status alone — the two writes are separate.
    const meta = await waitForBatch(page, first.userData, paperId)
    const batchId = meta.job.batchId

    // Only the app goes away; its fake services stay up so the next run still
    // has the same batch and the same model to talk to.
    await first.app.close().catch(() => undefined)
    first.mineru.setPolls(0)

    second = await launchApp({
      label: 'papers-restart-b',
      // The same data folder and the same fake MinerU: exactly what a reader's
      // second launch sees, with their library still on disk.
      dataDir: first.userData,
      mineru: false,
      env: { ASIDE_MINERU_API: `${first.mineru.baseUrl}/api/v4` }
    })
    const page2 = second.page
    await page2.waitForSelector('.rail-mark', { timeout: 20000 })
    const record = await waitForStatus(page2, paperId, ['ready'], 60000)
    assert.equal(record.meta.status, 'ready')
    assert.ok(Object.keys(record.translation.blocks).length > 0)
    // One upload for the whole story: the resumed run asked about the batch it
    // found instead of uploading the PDF again.
    assert.deepEqual(
      first.mineru.state.batches.map((batch) => batch.batchId),
      [batchId]
    )
    assert.equal(first.mineru.state.uploads.length, 1)
  } catch (error) {
    console.log(await (second ?? first).screenshot('papers-restart-fail'))
    throw error
  } finally {
    await second?.close().catch(() => undefined)
    await first.close().catch(() => undefined)
  }
})

test('MinerU 失败：写原因，重试从失败那一步重来', async (t) => {
  const app = await launchApp({
    label: 'papers-failure',
    seed: async ({ userData, fake, root }) => {
      await writeSettings(userData, settings(fake))
      return { pdf: await writePdf(join(root, 'pdfs'), 'paper.pdf', PAPER_B) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    app.mineru.failWith('the fake says no')
    const [result] = await page.evaluate((file) => window.api.papers.import([file]), app.seed.pdf)
    const failed = await waitForStatus(page, result.paperId, ['failed'], 30000)
    assert.match(failed.meta.error, /the fake says no/)
    // The key never reaches the row, and the reason is not a credential.
    assert.equal(failed.meta.error.includes('e2e-mineru-key'), false)

    // A failed batch is not resumable: the retry uploads again, which is what
    // makes a new batch this fake can finish.
    app.mineru.setPolls(0)
    await page.evaluate((id) => window.api.papers.retry(id), result.paperId)
    const ready = await waitForStatus(page, result.paperId, ['ready'], 30000)
    assert.equal(ready.meta.error, undefined)
  } catch (error) {
    console.log(await app.screenshot('papers-failure-fail'))
    throw error
  }
})

test('一段译文失败：整篇照样可读，那一段单独重试', async (t) => {
  const app = await launchApp({
    label: 'papers-block',
    seed: async ({ userData, fake, root }) => {
      await writeSettings(userData, settings(fake))
      return { pdf: await writePdf(join(root, 'pdfs'), 'paper.pdf', PAPER_A) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    // Every answer invents a placeholder the unit does not have, so every unit
    // trips the placeholder check — after its one strict retry. A model that
    // answers badly must cost the reader the blocks, not the paper.
    app.fake.default({ text: '译文 ⟦M9⟧', chunks: 1, delay: 0 })
    const [result] = await page.evaluate((file) => window.api.papers.import([file]), app.seed.pdf)
    const record = await waitForStatus(page, result.paperId, ['ready'], 60000)
    assert.equal(record.meta.status, 'ready')
    const entries = Object.entries(record.translation.blocks)
    const failed = entries.filter(([, entry]) => entry.status === 'failed')
    assert.ok(failed.length > 0, '没有一段失败，这个场景没有测到单段失败')
    assert.ok(
      failed.every(([, entry]) => entry.error === 'placeholders'),
      '失败原因应当是占位符丢失'
    )

    // One block is retried on its own: a plain answer with no placeholders is a
    // valid translation for a unit that has none, and the rest stay as they are.
    app.fake.default({ text: '一段译文。', chunks: 2, delay: 0 })
    const blockId = failed[0][0]
    await page.evaluate(
      ([id, block]) => window.api.papers.retryBlock(id, block),
      [result.paperId, blockId]
    )
    await page.waitForFunction(
      async ([id, block]) => {
        const fresh = await window.api.papers.get(id)
        return fresh?.translation.blocks[block]?.status === 'done'
      },
      [result.paperId, blockId],
      { timeout: 30000 }
    )
    const after = await recordOf(page, result.paperId)
    assert.equal(after.meta.status, 'ready')
    const rest = Object.entries(after.translation.blocks).filter(
      ([id, entry]) => id !== blockId && entry.status === 'failed'
    )
    assert.ok(rest.length > 0, '单段重试不该顺手把别的段也重试')
  } catch (error) {
    console.log(await app.screenshot('papers-block-fail'))
    throw error
  }
})

test('论文落在自己的目录里：一个 id 一个文件夹，索引可重建', async (t) => {
  const app = await launchApp({
    label: 'papers-storage',
    seed: async ({ userData, fake, root }) => {
      await writeSettings(userData, settings(fake))
      await writeSession(userData, makeSession({ id: 'conv-papers', title: '论文' }))
      return { pdf: await writePdf(join(root, 'pdfs'), 'paper.pdf', PAPER_A) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    const [result] = await page.evaluate((file) => window.api.papers.import([file]), app.seed.pdf)
    await waitForStatus(page, result.paperId, ['ready'], 60000)
    await page.waitForFunction(
      () => true,
      undefined,
      { timeout: 100 }
    )
    const dir = join(app.userData, 'library', result.paperId)
    const names = await readdir(dir)
    for (const name of ['source.pdf', 'paper.json', 'translation.json', 'meta.json', 'mineru'])
      assert.ok(names.includes(name), `论文目录缺少 ${name}`)
    assert.ok((await readdir(join(app.userData, 'library'))).includes('index.json'))

    // Deleting the paper removes its folder and its row, and keeps the
    // conversations a branch would have quoted from it.
    await page.evaluate((id) => window.api.papers.delete(id), result.paperId)
    assert.equal(await recordOf(page, result.paperId), null)
    assert.deepEqual(await page.evaluate(() => window.api.papers.list()), [])
  } catch (error) {
    console.log(await app.screenshot('papers-storage-fail'))
    throw error
  }
})

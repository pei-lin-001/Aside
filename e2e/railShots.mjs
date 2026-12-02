/**
 * Screenshots of the rail, the library and the notes panel, for docs/ui-assets.md.
 *
 * Not a pass/fail scenario: it opens the two entries, the list in both themes
 * and the panel's only door (the launcher above the composer), and captures
 * what a person reads. The images are looked at, not asserted on.
 *
 *   ASIDE_E2E_OUT=out-e2e node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     e2e/railShots.mjs
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  makeSession,
  projectRow,
  settingsFor,
  tinyPdf,
  writePaper,
  writePaperIndex,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { launchApp } from './harness.mjs'

const SHOTS = '/tmp/aside-e2e/shots/rail'

const meta = (id, fields) => ({
  id,
  title: '',
  authors: [],
  year: null,
  status: 'ready',
  projectIds: [],
  addedAt: Date.now(),
  ...fields
})

async function boot(label, { papers = true } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder, root }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, [
        projectRow({ id: 'p1', name: 'NOBLE', root: folder }),
        projectRow({ id: 'p2', name: 'HSISR', root: folder })
      ])
      await writeSession(userData, makeSession({ id: 'conv-a', title: '谱半径与迭代矩阵' }))
      await writeSession(
        userData,
        makeSession({ id: 'conv-b', title: '带位移的 QR 迭代', projectId: 'p1' })
      )
      if (!papers) return
      const pdf = tinyPdf('A fixture sentence.')
      const dir = join(root, 'pdfs')
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'slow.pdf'), tinyPdf('A paper being parsed.'))
      const rows = [
        meta('aaaaaaaaaaaaaaaa', {
          title: 'Convergence of Iterative Methods for Sparse Linear Systems',
          authors: ['Ada Lovelace', 'Alan Turing'],
          year: 1998,
          projectIds: ['p1'],
          addedAt: 5_000
        }),
        meta('bbbbbbbbbbbbbbbb', {
          title: 'A Shifted QR Algorithm Without Shifts',
          authors: ['Grace Hopper'],
          year: null,
          failedUnits: 2,
          pendingUnits: 3,
          projectIds: ['p2'],
          addedAt: 4_000
        }),
        meta('cccccccccccccccc', {
          title: 'On the Conditioning of Eigenvalue Problems',
          authors: ['James Wilkinson'],
          year: 1965,
          addedAt: 3_000
        }),
        meta('dddddddddddddddd', {
          title: 'A Paper That Failed',
          status: 'failed',
          error: '没有 MinerU key',
          addedAt: 2_000
        })
      ]
      for (const row of rows) await writePaper(userData, row, pdf)
      await writePaperIndex(userData, rows)
      return { slow: join(dir, 'slow.pdf') }
    }
  })
  const { page } = app
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  if (app.seed?.slow) {
    // A stage in progress is the pipeline's to say: the fake MinerU is told to
    // answer `running` long enough for the row to be captured mid-parse.
    app.mineru.setPolls(1_000_000)
    // The import's own row is newest, so the list has five rows by the time the
    // library opens, and its stage is the pipeline's own.
    await page.evaluate((file) => window.api.papers.import([file]), app.seed.slow)
  }
  return app
}

async function theme(page, scheme) {
  await page.emulateMedia({ colorScheme: scheme })
  await page.waitForTimeout(250)
}

for (const scheme of ['light', 'dark']) {
  // The rail at rest, and the library with rows in every state.
  const app = await boot(`rail-shots-${scheme}`)
  try {
    const { page } = app
    await theme(page, scheme)
    await page.screenshot({ path: join(SHOTS, `rail-${scheme}.png`) })
    await page.locator('.rail-entry[aria-label="论文库"]').click()
    await page.waitForFunction(() => document.querySelectorAll('.library-row').length === 5)
    // The live row is parsing; wait until the pipeline has said so.
    await page.waitForFunction(
      () => document.querySelector('.library-status .spinner') !== null,
      undefined,
      { timeout: 20000 }
    )
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(SHOTS, `library-${scheme}.png`) })
    // A filter, so the chosen place is in the same image as the state it names.
    await page.locator('.library-filter button', { hasText: 'NOBLE' }).click()
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(SHOTS, `library-filter-${scheme}.png`) })
  } finally {
    await app.close()
  }

  // An empty library is its own picture: one control, no copy.
  const empty = await boot(`rail-shots-empty-${scheme}`, { papers: false })
  try {
    const { page } = empty
    await theme(page, scheme)
    await page.locator('.rail-entry[aria-label="论文库"]').click()
    await page.waitForSelector('.library-drop', { timeout: 5000 })
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(SHOTS, `library-empty-${scheme}.png`) })
  } finally {
    await empty.close()
  }

  // The notes panel has one door outside the rail: the launcher above the
  // composer. It is the only entry the list pages do not show, so it gets the
  // same pair of frames.
  const notes = await boot(`rail-shots-notes-${scheme}`)
  try {
    const { page } = notes
    await theme(page, scheme)
    await page.locator('.note-launch').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(SHOTS, `notes-panel-${scheme}.png`) })
  } finally {
    await notes.close()
  }
}

await mkdir(SHOTS, { recursive: true })
console.log(SHOTS)

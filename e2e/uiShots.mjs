/**
 * Screenshots of every main surface, settled, in light and dark.
 *
 * Not a pass/fail scenario: it seeds a realistic profile (twelve conversations,
 * two projects with files, a long multi-part answer) and walks the surfaces a
 * reader actually sees — the empty first launch, the conversation, a branch,
 * each composer state, the rail groups, a project file, a PDF, every settings
 * page, the floating surfaces, a notice and an error. The images are read by a
 * person.
 *
 *   ASIDE_E2E_OUT=out-e2e-ui node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     e2e/uiShots.mjs
 *
 * PNGs land in /tmp/aside-e2e/shots/ui/; the folder is emptied first so a run
 * leaves exactly the set it captured.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  makeProjectFolder,
  makeSession,
  projectRow,
  settingsFor,
  writePdf,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { ask, frames, launchApp, settled, switchTo, waitForIdle } from './harness.mjs'

// ASIDE_SHOTS_DIR lets two runs side by side keep separate folders.
const SHOTS = process.env.ASIDE_SHOTS_DIR || '/tmp/aside-e2e/shots/ui'
const WIDE = [1440, 900]
const NARROW = [1024, 720]

const LONG_TITLE = 'Sparse Attention 与长上下文推理：从 FlashAttention 到 Ring Attention 的一条路线'
const SECOND_LONG = '组会上要讲的三个问题，以及我还没想清楚的地方（附推导与实验）'

const MAIN_NODES = {
  u1: { id: 'u1', role: 'user', content: '为什么注意力要除以 √d_k？先给我一个直观的解释。', createdAt: 1 },
  a1: {
    id: 'a1',
    role: 'assistant',
    content: [
      '## 直观解释',
      '',
      '点积的方差随维度线性增长：若 $q_i, k_i$ 独立且均值为零、方差为一，则',
      '',
      '$$ \\operatorname{Var}(q \\cdot k) = d_k $$',
      '',
      '维度越高，分数越容易落进 softmax 的饱和区，梯度随之消失。除以 $\\sqrt{d_k}$ 把方差拉回 1，温度就不再由维度暗中决定。',
      '',
      '- 缩放发生在 softmax 之前',
      '- 它不改变 argmax，只改变分布的陡峭程度',
      '- 多头之间共享同一个缩放因子'
    ].join('\n'),
    createdAt: 2
  },
  u2: {
    id: 'u2',
    role: 'user',
    content: '那温度参数和这个缩放是什么关系？顺便给一段可以运行的代码。',
    createdAt: 3
  },
  a2: {
    id: 'a2',
    role: 'assistant',
    content: [
      '温度是一个额外的、可学习的缩放：$\\operatorname{softmax}(q k^{\\mathsf T} / (\\tau \\sqrt{d_k}))$。',
      '',
      '```python',
      'import math',
      '',
      'def attention(q, k, v, temperature=1.0):',
      '    scale = math.sqrt(q.shape[-1]) * temperature',
      '    scores = q @ k.transpose(-2, -1) / scale',
      '    weights = scores.softmax(dim=-1)',
      '    return weights @ v',
      '```',
      '',
      '温度越低分布越尖，$\\tau \\to 0$ 时退化为 argmax。',
      '',
      '> 工程上很少同时调温度和 $\\sqrt{d_k}$：后者是定义的一部分，前者是采样策略。'
    ].join('\n'),
    createdAt: 4
  },
  u3: {
    id: 'u3',
    role: 'user',
    content: '把三种缩放放在一起对比，列一个表。',
    createdAt: 5
  },
  a3: {
    id: 'a3',
    role: 'assistant',
    content: [
      '三种常见写法：',
      '',
      '| 写法 | 公式 | 使用场景 |',
      '| --- | --- | --- |',
      '| 标准缩放 | $q k^{\\mathsf T} / \\sqrt{d_k}$ | 大多数 Transformer |',
      '| 不缩放 | $q k^{\\mathsf T}$ | 维度很小的检索头 |',
      '| 可学习温度 | $q k^{\\mathsf T} / \\tau$ | 蒸馏与对比学习 |',
      '',
      '三者只差一个标量，但训练初期的梯度尺度差别很大。'
    ].join('\n'),
    createdAt: 6
  },
  u4: {
    id: 'u4',
    role: 'user',
    content: '最后给我一个可以背下来的版本，再补一句长上下文里的注意事项。',
    createdAt: 7
  },
  a4: {
    id: 'a4',
    role: 'assistant',
    content: [
      '一句话版本：**除以 $\\sqrt{d_k}$ 是为了让 logits 的方差不随宽度漂移**。',
      '',
      '长上下文里还要注意位置编码：RoPE 的相对相位在超出训练长度后会外推失真，这时缩放因子已经不是主要矛盾。',
      '',
      '$$ \\operatorname{softmax}\\left(\\frac{QK^{\\mathsf T}}{\\sqrt{d_k}}\\right)V $$',
      '',
      '如果只改一处，先确认 $d_k$ 与训练时一致，再去动温度。'
    ].join('\n'),
    createdAt: 8
  }
}

/** The twelve rows the rail is meant to be judged with. */
function sessionSeeds(now) {
  const stamp = (index) => now - index * 60_000
  return [
    { id: 'conv-main', title: '注意力机制：为什么除以 $\\sqrt{d_k}$', updatedAt: stamp(0) },
    { id: 'conv-1', title: '读 Sparse Attention 的几点疑问', updatedAt: stamp(1) },
    { id: 'conv-2', title: 'How does rotary position embedding interact with long context?', updatedAt: stamp(2) },
    { id: 'conv-3', title: LONG_TITLE, updatedAt: stamp(3) },
    { id: 'conv-4', title: SECOND_LONG, updatedAt: stamp(4) },
    { id: 'conv-5', title: '笔记整理', updatedAt: stamp(5) },
    { id: 'conv-p1a', title: '线性代数里的二次型', updatedAt: stamp(6), projectId: 'p1' },
    { id: 'conv-p1b', title: 'project notes: eigenvalues in the wild', updatedAt: stamp(7), projectId: 'p1' },
    { id: 'conv-p1c', title: '把 notes.md 的推导重写一遍', updatedAt: stamp(8), projectId: 'p1' },
    { id: 'conv-p2a', title: 'Sparse attention kernels', updatedAt: stamp(9), projectId: 'p2' },
    { id: 'conv-p2b', title: '论文里的实验设置', updatedAt: stamp(10), projectId: 'p2' },
    { id: 'conv-p2c', title: 'Ablation 该怎么补', updatedAt: stamp(11), projectId: 'p2' }
  ]
}

async function seedProfile({ userData, fake }) {
  const folderA = await makeProjectFolder('ui-project-a')
  const folderB = await makeProjectFolder('ui-project-b')
  await writePdf(folderA, 'paper.pdf', 'Sparse attention, a fixture paper.')
  await writePdf(folderB, 'paper.pdf', 'Sparse attention, a fixture paper.')
  const now = Date.now()
  const settings = {
    ...settingsFor({ baseURL: fake.baseURL }),
    activeSessionId: 'conv-main',
    preferences: { theme: 'system' }
  }
  await writeSettings(userData, settings)
  const projects = [
    projectRow({ id: 'p1', name: '表征学习', root: folderA }),
    projectRow({ id: 'p2', name: 'Sparse Attention', root: folderB })
  ]
  await writeFile(join(userData, 'projects.json'), JSON.stringify(projects, null, 2))
  for (const seed of sessionSeeds(now)) {
    await writeSession(
      userData,
      makeSession({
        id: seed.id,
        title: seed.title,
        updatedAt: seed.updatedAt,
        createdAt: seed.updatedAt,
        ...(seed.projectId ? { projectId: seed.projectId } : {}),
        ...(seed.id === 'conv-main' ? { nodes: MAIN_NODES, nodeIds: Object.keys(MAIN_NODES) } : {})
      })
    )
  }
}

async function boot(label, theme, { empty = false } = {}) {
  const app = await launchApp({
    label,
    seed: async (context) => {
      if (empty) {
        await writeSettings(context.userData, {
          ...settingsFor({ baseURL: context.fake.baseURL }),
          preferences: { theme: 'system' }
        })
      } else {
        await seedProfile(context)
      }
    }
  })
  const { page } = app
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.emulateMedia({ colorScheme: theme })
  await page.waitForFunction(
    (want) => document.documentElement.dataset.theme === want,
    theme,
    { timeout: 5000 }
  )
  await page.waitForTimeout(400)
  return app
}

/** Set the window's content size; the screenshots then have that width. */
async function resize(app, [width, height]) {
  await app.app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setContentSize(size[0], size[1])
  }, [width, height])
  await app.page.waitForTimeout(500)
  const actual = await app.page.evaluate(() => [window.innerWidth, window.innerHeight])
  if (actual[0] !== width || actual[1] !== height)
    console.warn(`窗口尺寸是 ${actual.join('x')}，不是 ${width}x${height}`)
}

const written = []
const failures = []

async function snap(app, name) {
  const { page } = app
  await settled(page).catch(() => undefined)
  await frames(page, 2)
  await page.waitForTimeout(650)
  const path = join(SHOTS, `${name}.png`)
  await page.screenshot({ path })
  written.push(name)
  console.log(path)
  return path
}

/** Run one surface; a failure is reported and the rest of the walk continues. */
async function surface(name, run) {
  try {
    await run()
  } catch (error) {
    failures.push(`${name}: ${error.message}`)
    console.error(`[失败] ${name}: ${error.message}`)
  }
}

async function openConversation(page, id) {
  await switchTo(page, id)
  await page.waitForSelector('.composer-page', { timeout: 10000 })
}

async function wideShots(app, theme) {
  const { page } = app
  await resize(app, WIDE)

  await surface('conversation-main', async () => {
    await openConversation(page, 'conv-main')
    await snap(app, `conversation-main-${theme}`)
    // The settled state is scrolled to the latest turn; the top of the same
    // conversation is the only place the code block and opening markdown show.
    await page.locator('.page-scroll').evaluate((node) => {
      node.scrollTop = 0
    })
    await page.waitForTimeout(700)
    await snap(app, `conversation-main-top-${theme}`)
    await page.locator('.page-scroll').evaluate((node) => {
      node.scrollTop = node.scrollHeight
    })
    await page.waitForTimeout(700)
    await resize(app, NARROW)
    await snap(app, `conversation-main-${theme}-narrow`)
    await resize(app, WIDE)
  })

  await surface('composer', async () => {
    await openConversation(page, 'conv-main')
    const input = page.locator('.composer-page textarea.composer-input')
    // Blur without a click: a click at the window's left edge lands on a rail
    // row and opens that conversation instead of just taking the focus away.
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await snap(app, `composer-empty-${theme}`)
    await input.fill('第一行：先把问题写清楚。\n第二行：再补上约束条件。\n第三行：留一句给以后的自己。')
    await snap(app, `composer-multiline-${theme}`)
    await input.fill('')
    await input.click()
    await snap(app, `composer-focused-${theme}`)
  })

  await surface('generating', async () => {
    await openConversation(page, 'conv-main')
    const repliesBefore = await page.locator('.msg-reply .prose').count()
    app.fake.plan({
      text:
        '这是一段正在流式到达的回答。它要足够长，长到页面里能看到光标还在走动，也能看到停止按钮。' +
        '第二句继续展开：注意力分数在长序列上如何变化，温度与缩放各自负责什么，工程实现里又有哪些取舍。',
      chunks: 10,
      delay: 400
    })
    await ask(page, '再展开讲讲长上下文里的缩放。')
    await page.waitForSelector('.send-stop', { state: 'visible', timeout: 10000 })
    // The caret exists from the first frame but is not always visible, and the
    // previous answers already have prose: the new reply is the signal.
    await page.waitForFunction(
      (before) => document.querySelectorAll('.msg-reply .prose').length > before,
      repliesBefore,
      { timeout: 10000 }
    )
    await page.waitForFunction(
      () => {
        const replies = document.querySelectorAll('.msg-reply .prose')
        const last = replies[replies.length - 1]
        return Boolean(last) && (last.textContent ?? '').length > 24
      },
      undefined,
      { timeout: 10000 }
    )
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(SHOTS, `conversation-generating-${theme}.png`) })
    written.push(`conversation-generating-${theme}`)
    await waitForIdle(page, 30000)
  })

  await surface('branch', async () => {
    await openConversation(page, 'conv-main')
    const paragraph = page.locator('.msg-reply .prose p').last()
    await paragraph.scrollIntoViewIfNeeded()
    const box = await paragraph.boundingBox()
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + 3, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.72, y, { steps: 10 })
    await page.mouse.up()
    await page.waitForSelector('.fork-pick', { timeout: 5000 })
    await snap(app, `overlay-quick-ask-${theme}`)
    await page.locator('.fork-pick').click()
    await page.waitForSelector('.margin', { timeout: 5000 })
    await page.waitForTimeout(900)
    await snap(app, `branch-open-${theme}`)
    await resize(app, NARROW)
    await snap(app, `branch-open-${theme}-narrow`)
    await resize(app, WIDE)
    await page.locator('.margin [aria-label="关闭分支面板"]').click()
    await page.waitForSelector('.margin', { state: 'detached', timeout: 5000 }).catch(() => undefined)
    await page.waitForTimeout(500)
  })

  await surface('rail', async () => {
    await openConversation(page, 'conv-main')
    await page.locator('.rail-item[data-session-id="conv-1"]').hover()
    await snap(app, `rail-hover-${theme}`)
    await page.locator('.rail-label-toggle').first().click()
    await snap(app, `rail-folded-${theme}`)
    await page.locator('.rail-label-toggle').first().click()
    await page.waitForTimeout(700)
    await snap(app, `rail-groups-${theme}`)
  })

  await surface('file', async () => {
    await openConversation(page, 'conv-p1a')
    await page.locator('[data-browser-anchor="p1"]').click()
    await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
    await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
    await page.waitForSelector('.file-head .file-name', { timeout: 8000 })
    await page.waitForTimeout(900)
    await snap(app, `project-file-open-${theme}`)

    // A quote taken from this file lands in the conversation beside it, and
    // stays there when the file is closed.
    const paragraph = page.locator('.file-scroll .prose p').first()
    const box = await paragraph.boundingBox()
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + 3, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.8, y, { steps: 10 })
    await page.mouse.up()
    await page.waitForSelector('.quote-pick', { timeout: 5000 })
    await page.locator('.quote-pick').click()
    await page.waitForTimeout(600)
    await page.locator('.file-head .close').click()
    await page.waitForSelector('.file-head', { state: 'detached', timeout: 8000 })
    await page.waitForSelector('.composer-page .quote-chip', { timeout: 5000 })
    await snap(app, `composer-quote-${theme}`)

    // The PDF is a project file, not a paper from the library (there is no
    // library surface on main); it is the PDF reader's own settled state.
    await openConversation(page, 'conv-p1a')
    await page.locator('[data-browser-anchor="p1"]').click()
    await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
    const pdfRow = page.locator('.browser .doc-row', { hasText: 'paper.pdf' }).first()
    if ((await pdfRow.count()) === 0) throw new Error('文件浏览器里没有 paper.pdf')
    await pdfRow.click()
    await page.waitForSelector('.pdf-page, .pdf-canvas, canvas', { timeout: 10000 })
    await page.waitForTimeout(1600)
    await snap(app, `pdf-project-open-${theme}`)
    await page.locator('.file-head .close').click()
    await page.waitForSelector('.file-head', { state: 'detached', timeout: 8000 })
    await page.waitForTimeout(500)
  })

  await surface('settings', async () => {
    await page.locator('.rail-foot .ghost').click()
    await page.waitForSelector('.sheet', { timeout: 10000 })
    await page.waitForTimeout(700)
    const tabs = page.locator('.sheet-nav-item')
    const count = await tabs.count()
    for (let i = 0; i < count; i += 1) {
      await tabs.nth(i).click()
      await page.waitForTimeout(650)
      const label = (await tabs.nth(i).innerText()).trim() || `page-${i}`
      const slug = label.replace(/[^\p{Script=Han}\w-]+/gu, '-').replace(/^-|-$/g, '')
      await snap(app, `settings-${slug}-${theme}`)
    }
    await page.keyboard.press('Escape')
    await page.waitForSelector('.sheet', { state: 'detached', timeout: 8000 }).catch(() => undefined)
    await page.waitForTimeout(500)
  })

  await surface('confirm', async () => {
    await openConversation(page, 'conv-main')
    const row = page.locator('.rail-item[data-session-id="conv-main"]')
    await row.hover()
    await row.locator('.rail-more').click()
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    await page.waitForSelector('.confirm', { timeout: 5000 })
    await snap(app, `overlay-confirm-${theme}`)
    await page.keyboard.press('Escape')
    await page.waitForSelector('.confirm', { state: 'detached', timeout: 5000 }).catch(() => undefined)
    await page.waitForTimeout(400)
  })

  await surface('select', async () => {
    await openConversation(page, 'conv-main')
    await page.locator('.composer-page .select-button[aria-label="这次回答使用哪个模型"]').click()
    await page.waitForSelector('.composer-page .select-pop', { timeout: 5000 })
    await snap(app, `overlay-select-${theme}`)
    await page.keyboard.press('Escape')
    await page.waitForSelector('.composer-page .select-pop', { state: 'detached', timeout: 5000 }).catch(() => undefined)
  })

  await surface('notes', async () => {
    await openConversation(page, 'conv-main')
    await page.locator('.msg-reply .msg-acts .msg-act[aria-label="存入笔记"]').last().click()
    await page.waitForSelector('.notice', { timeout: 5000 })
    await snap(app, `notice-saved-${theme}`)
    await page.locator('.note-launch').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    await page.waitForTimeout(900)
    await snap(app, `overlay-notes-${theme}`)
    await page.locator('.note-act[aria-label="收起笔记"]').first().click()
    await page.waitForTimeout(700)
  })

  await surface('error', async () => {
    await openConversation(page, 'conv-1')
    app.fake.plan({
      error: { status: 500, body: '{"error":{"message":"模型服务暂时不可用 (e2e)"}}' }
    })
    await ask(page, '这次请求应该失败。')
    await page.waitForSelector('.error-note, .msg-error', { timeout: 15000 })
    await page.waitForTimeout(800)
    await snap(app, `conversation-error-${theme}`)
  })

  await surface('rail-collapsed', async () => {
    await openConversation(page, 'conv-main')
    await resize(app, NARROW)
    await page.locator('.rail-fold').click()
    await page.waitForSelector('.shell.rail-folded', { timeout: 5000 })
    await page.waitForTimeout(900)
    await snap(app, `rail-collapsed-${theme}-narrow`)
    await page.locator('.rail-unfold').click()
    await page.waitForTimeout(700)
    await resize(app, WIDE)
  })
}

async function emptyShot(theme) {
  const app = await boot(`ui-empty-${theme}`, theme, { empty: true })
  try {
    await resize(app, WIDE)
    await app.page.waitForSelector('.composer-page, .rail-empty, .boot', { timeout: 15000 })
    await app.page.waitForTimeout(1000)
    await snap(app, `empty-launch-${theme}`)
  } finally {
    await app.close()
  }
}

await rm(SHOTS, { recursive: true, force: true })
await mkdir(SHOTS, { recursive: true })

for (const theme of ['light', 'dark']) {
  await emptyShot(theme)
  const app = await boot(`ui-${theme}`, theme)
  try {
    await wideShots(app, theme)
  } finally {
    await app.close()
  }
}

console.log(`\n${written.length} 张截图 -> ${SHOTS}`)
if (failures.length) {
  console.error(`\n${failures.length} 个界面没有拍到：`)
  for (const line of failures) console.error(`- ${line}`)
  process.exitCode = 1
}

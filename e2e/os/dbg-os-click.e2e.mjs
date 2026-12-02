/**
 * `dbg act --os`, and the defect only it can catch (docs/plan/debug-harness.md
 * 「系统级真实点击」).
 *
 * THIS FILE TAKES OVER THE USER'S SCREEN. It opens a real window, raises it over
 * everything else, moves the real pointer with cliclick and clicks. The lead runs
 * it at acceptance only, after telling the user; the daily suite never calls it
 * (`pnpm e2e` does not recurse into `e2e/os/`, and without `ASIDE_OS_CLICK=1`
 * every scenario here is skipped).
 *
 *   ASIDE_OS_CLICK=1 ASIDE_E2E_OUT=out-e2e-<名字> \
 *     perl -e 'alarm 600; exec @ARGV' node --test e2e/os/dbg-os-click.e2e.mjs
 *
 * What it is for: Playwright's input arrives through CDP, so it crosses a macOS
 * window-drag region and lands on the element anyway. A reader whose button is
 * dead under a drag region cannot be reproduced that way — the harness would
 * report a working app. The scenario injects exactly that cover: a transparent
 * layer over 新对话 that is `-webkit-app-region: drag` and `pointer-events: none`.
 *
 *   - `elementFromPoint` still answers the button (so the bridge's hit check and
 *     Playwright's own occlusion check both pass),
 *   - the button's computed app-region is still `no-drag` (so the audit passes),
 *   - Playwright's click reaches the button and the conversation opens,
 *   - the system's click at the same point is eaten by the window server, and the
 *     recorder in the page sees nothing.
 *
 * That last line is the whole reason `--os` exists; three of the four checks
 * above cannot see it.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { goto, launchApp, settle } from '../harness.mjs'
import { createCommands } from '../../scripts/debug/commands.mjs'
import { socketPath } from '../../scripts/debug/session.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const CLI = join(ROOT, 'scripts', 'debug', 'cli.mjs')

/** The gate: without it, nothing here runs. */
const ENABLED = process.env.ASIDE_OS_CLICK === '1'
const SKIP =
  '会显示窗口、移动用户真实鼠标：只在负责人验收时用 ASIDE_OS_CLICK=1 运行（先告诉用户）'

/** 新对话, as an act: the landmark is the rail, the control is the labelled button. */
const NEW_CHAT = { kind: 'click', landmark: 'rail', control: '新对话' }

/** One command through the real CLI, parsed: `{ ok, data, error }` plus the raw streams. */
function dbg(args, { timeout = 120_000 } = {}) {
  const result = spawnSync(
    process.execPath,
    ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', CLI, ...args],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout,
      env: { ...process.env, ASIDE_E2E_OUT: process.env.ASIDE_E2E_OUT || 'out-e2e' }
    }
  )
  const stdout = result.stdout ?? ''
  let reply = null
  try {
    reply = JSON.parse(stdout)
  } catch {
    reply = null
  }
  return { ...(reply ?? {}), stdout, stderr: result.stderr ?? '' }
}

/** Where the page is, from the bridge's own snapshot. */
const placeOf = (page) =>
  page.evaluate(() => {
    const snapshot = window.__asideDebug.snapshot()
    return { kind: snapshot.place.kind, sessionId: snapshot.session?.id ?? null }
  })

/** `snapshot().place.kind` becomes `kind`, read from the page, not from a timer. */
const placeBecomes = (page, kind, timeout = 15_000) =>
  page.waitForFunction(
    (want) => window.__asideDebug.snapshot().place.kind === want,
    kind,
    { timeout }
  )

/**
 * The cover this scenario is about: a transparent layer over 新对话 that the
 * window server treats as a drag region while the page's own hit-testing skips
 * it. `pointer-events: none` is what makes it invisible to `elementFromPoint`
 * (and therefore to Playwright and to the bridge's hit check); `-webkit-app-region:
 * drag` is what makes the system read the press as a window drag.
 *
 * The injection proves it took, rather than trusting that it did: a cover that
 * changed nothing would make the negative half green for no reason. The three
 * facts read back are the three the four checks above depend on.
 */
async function injectCover(page) {
  const facts = await page.evaluate(() => {
    const button = document.querySelector('.rail-new')
    if (!button) return null
    const rect = button.getBoundingClientRect()
    const cover = document.createElement('div')
    cover.dataset.osCover = '1'
    Object.assign(cover.style, {
      position: 'fixed',
      left: `${rect.left - 4}px`,
      top: `${rect.top - 4}px`,
      width: `${rect.width + 8}px`,
      height: `${rect.height + 8}px`,
      background: 'transparent',
      pointerEvents: 'none',
      zIndex: '2147483000'
    })
    cover.style.setProperty('-webkit-app-region', 'drag')
    document.body.appendChild(cover)
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return {
      cover: getComputedStyle(cover).webkitAppRegion,
      button: getComputedStyle(button).webkitAppRegion,
      hit: hit === button || button.contains(hit) ? 'button' : String(hit?.className ?? hit?.tagName ?? '（空）')
    }
  })
  assert.ok(facts, '页面上没有 .rail-new，这个场景什么都没注入')
  assert.equal(facts.cover, 'drag', `注入的透明层没有成为拖窗区（计算值 ${facts.cover}），这一跑不能算自证`)
  assert.equal(facts.button, 'no-drag', `按钮自己的计算值应是 no-drag，实际 ${facts.button}`)
  assert.equal(facts.hit, 'button', `elementFromPoint 应仍命中按钮，实际命中 ${facts.hit}`)
}

/** A launch plus the session's `act` handler over it — the same code `dbg act` runs. */
async function withAct(t, label, body) {
  const app = await launchApp({ seed: 'tour', label })
  t.after(() => app.close())
  const run = createCommands({ page: app.page, app, root: ROOT, ensureBuild: null })
  await goto(app.page, { kind: 'library' })
  return body({ app, page: app.page, run })
}

test(
  'act --os：真实系统点击到达按钮，新对话打开（无注入）',
  { skip: ENABLED ? false : SKIP, timeout: 180_000 },
  async (t) => {
    const started = dbg(['start', '--seed', 'tour', '--w', '1280'])
    assert.equal(started.ok, true, `dbg start 失败：${started.stdout}\n${started.stderr}`)
    const id = started.data.id
    t.after(() => dbg(['stop', '--id', id]))

    // From the library, so 新对话 has to change the middle column: a click that
    // arrives is then visible as the place, not only as the recorder's answer.
    const went = dbg(['goto', '--id', id, 'library'])
    assert.equal(went.ok, true, `dbg goto library 失败：${went.stdout}\n${went.stderr}`)

    const acted = dbg(['act', '--id', id, '--os', 'click:rail control=新对话'])
    assert.equal(acted.ok, true, `dbg act --os 失败：${acted.stdout}\n${acted.stderr}`)
    assert.equal(acted.data.os?.delivered, true, `系统点击没有到达：${JSON.stringify(acted.data)}`)
    assert.deepEqual(
      acted.data.violation ?? null,
      null,
      '到达了就不该有违例'
    )
    assert.match(acted.data.os.args?.[0] ?? '', /^c:\d+,\d+$/, '发出的是一个系统单击')

    const after = dbg(['snapshot', '--id', id])
    assert.equal(after.ok, true, `dbg snapshot 失败：${after.stdout}\n${after.stderr}`)
    assert.equal(after.data.place.kind, 'conversation', '点击到达了，但界面没有按读者的意思换到新对话')
  }
)

test(
  '注入拖窗区后 Playwright 点得到：它穿过盖层，这就是它的盲区',
  { skip: ENABLED ? false : SKIP, timeout: 180_000 },
  async (t) =>
    withAct(t, 'os-playwright', async ({ page }) => {
      await injectCover(page)
      const before = await placeOf(page)
      assert.equal(before.kind, 'library')
      await page.locator('.rail-new').click({ timeout: 10_000 })
      await placeBecomes(page, 'conversation')
      const after = await placeOf(page)
      assert.equal(after.kind, 'conversation', 'Playwright 的点击没有换到新对话')
      // The reader's own evidence that a conversation is there: the input box.
      // (Not a new session id: 新对话 on an already blank conversation stays in it
      // on purpose, so the id is the wrong thing to count.)
      assert.equal(
        await page.locator('.composer-page textarea.composer-input').count(),
        1,
        'Playwright 的点击之后中栏不是一段对话'
      )
      // End this half at rest, so nothing in flight spills into the judgement
      // the next scenario makes.
      await settle(page)
    })
)

test(
  '同一注入下 act --os 报 delivered=false 并点名：系统点击被拖窗区吃掉',
  { skip: ENABLED ? false : SKIP, timeout: 180_000 },
  async (t) =>
    withAct(t, 'os-miss', async ({ page, run }) => {
      await injectCover(page)
      const before = await placeOf(page)
      const answer = await run({ cmd: 'act', act: NEW_CHAT, os: true })
      assert.equal(answer.skipped, false, `planAct 就判了违例：${JSON.stringify(answer.violation)}`)
      assert.equal(answer.os?.delivered, false, `系统点击居然到达了：${JSON.stringify(answer.os)}`)
      const violation = answer.violation
      assert.ok(violation, '没有到达却当成通过：没有任何违例')
      assert.equal(violation.check, 'hit')
      assert.match(violation.measured, /系统点击没有到达/)
      assert.match(violation.measured, /rail control=新对话/)
      assert.match(violation.measured, /屏幕点 \(\d+, \d+\)/)
      assert.match(violation.measured, /窗口内 \(\d+, \d+\)/)
      // The press never arrived, so nothing changed behind it.
      const after = await placeOf(page)
      assert.deepEqual(after, before, '系统点击没有到达，界面却动了')
    })
)

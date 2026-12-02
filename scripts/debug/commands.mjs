/**
 * What the session does with one `DbgCommand`: the app-side handlers.
 *
 * Every handler answers a `DbgReply`'s data or throws; the server measures the
 * time and shapes the envelope. Three rules run through all of them:
 *
 * - A command that needs the in-app bridge replies `bridge missing` while the
 *   bridge is not there, instead of failing in a way that reads like a product
 *   bug.
 * - Nothing here sends a fixed wait. What "done" means is the app's own state:
 *   the page's inner size, `<html data-theme>`, the boot screen gone, the
 *   bridge's `settle()`.
 * - The session remembers the last `goto` (place + state). A theme change is a
 *   settings write and a page reload, and a fresh document lands in a plain
 *   conversation (§四 rule 7), so everything that reloads walks that place again
 *   before it answers (see `page.mjs`).
 *
 * `goto`, `snapshot` and `audit` answer with the viewport they were measured at,
 * so a matrix cell says which width and theme its numbers belong to.
 */
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { describeAct } from './harnessHelpers.mjs'
import { osAct } from './osClick.mjs'
import { createSession, paintedSize, paintedTheme } from './page.mjs'

/** The viewport a command's answer was measured at. */
async function viewportOf(page) {
  const [size, theme] = await Promise.all([paintedSize(page), paintedTheme(page)])
  return { ...size, theme }
}

/**
 * The violation a system click that never arrived is reported as.
 *
 * `hit`, because that is what went wrong from the reader's side: the plan's hit
 * check said the point belongs to the target, and the press still never got
 * there. The measurement carries both coordinate systems — a screen point is
 * what was clicked, a window point is what can be compared with a snapshot — and
 * what the recorder did see, so a press eaten by a drag region (nothing at all)
 * reads differently from one that arrived somewhere else.
 */
function osMissViolation(action, os, place) {
  const events = Array.isArray(os?.events) ? os.events : []
  const landed = [...new Set(events.map((event) => event?.on).filter(Boolean))].slice(0, 3)
  const detail = events.length
    ? `记录器收到 ${events.length} 个事件，落在 ${landed.join('、') || '（未知位置）'}`
    : '记录器一个事件都没有收到（拖窗区会这样吃掉整个按下）'
  const target = describeAct(action)
  return {
    check: 'hit',
    place,
    target,
    at: os?.cssPoint,
    measured: `系统点击没有到达 ${target}：屏幕点 (${os?.point?.x}, ${os?.point?.y})，窗口内 (${os?.cssPoint?.x}, ${os?.cssPoint?.y})；${detail}`,
    expected: '记录器收到落在目标内、isTrusted 的 pointerdown（系统点击确实到达了目标）'
  }
}

export function createCommands({ page, app, root, ensureBuild, exec }) {
  const session = createSession({ page })
  const { viaBridge, needBridge } = session

  const commands = {
    async goto(command) {
      const settleResult = await session.goto(command.place, command.state)
      return { place: command.place, viewport: await viewportOf(page), settle: settleResult }
    },

    async snapshot() {
      return viaBridge('snapshot')
    },

    /**
     * The violations, plus where they were measured: the viewport from the page,
     * the place from the bridge's own `snapshot().place`.
     *
     * The place has to come from the bridge — deriving it here would be a second
     * copy of §四 rule 2, and a report that says 「论文库」 while the window is in
     * a manuscript is worse than no place at all. One snapshot per audit is a
     * few milliseconds against a two-second budget, and it is the same read the
     * audit itself is judged by.
     */
    async audit(command) {
      const violations = await viaBridge('audit', command.checks ? { checks: command.checks } : undefined)
      const place = await viaBridge('snapshot').then((snap) => snap?.place ?? null)
      return { place, viewport: await viewportOf(page), violations }
    },

    /**
     * The bridge plans and hit-checks the action; the driver sends the input at
     * the coordinates it answered, so a covered target is reported instead of
     * clicked through.
     *
     * With `--os` the same plan is sent by the operating system (`osClick.mjs`)
     * instead of CDP: the window is shown for the length of one press, cliclick
     * posts a real mouse event, and the page's recorder says whether it arrived.
     * A press that never arrived is a violation, not a pass — cliclick exits 0
     * when the window server hands the press to a drag region.
     */
    async act(command) {
      await needBridge()
      const plan = await viaBridge('planAct', command.act)
      if (plan?.violation) return { skipped: true, violation: plan.violation, at: plan.at ?? null }
      const at = plan?.at
      if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y))
        throw new Error('planAct 没有给出坐标，没有发送任何输入')
      const act = command.act
      if (command.os) {
        const os = await osAct({ app, page, plan: { at }, act, exec })
        if (!os.delivered) {
          const place = await viaBridge('snapshot').then(
            (snapshot) => snapshot?.place ?? null,
            () => null
          )
          return { skipped: false, at, os, violation: osMissViolation(act, os, place) }
        }
        return { skipped: false, at, os, settle: await session.quiet('act') }
      }
      if (act.kind === 'key') await page.keyboard.press(act.keys)
      else if (act.kind === 'hover') await page.mouse.move(at.x, at.y)
      else if (act.kind === 'click') await page.mouse.click(at.x, at.y)
      // A double click is the reader's own gesture for "this word": a real
      // press at a real coordinate, and no drag that could move something.
      else if (act.kind === 'selectText') await page.mouse.dblclick(at.x, at.y)
      else if (act.kind === 'drag') {
        await page.mouse.move(at.x, at.y)
        await page.mouse.down()
        await page.mouse.move(at.x + act.dx, at.y + act.dy, { steps: 12 })
        await page.mouse.up()
      }
      return { skipped: false, at, settle: await session.quiet('act') }
    },

    async shot(command) {
      const path = resolve(root, command.path)
      mkdirSync(dirname(path), { recursive: true })
      const buffer = await page.screenshot({ path, animations: 'disabled' })
      return { path, bytes: buffer.length }
    },

    async eval(command) {
      // The expression runs in the page and its value comes back as JSON: a
      // function or undefined is reported as a string rather than as a silent
      // null, which is what a person debugging needs to see.
      return page.evaluate((source) => {
        const value = (0, eval)(source)
        try {
          return JSON.parse(JSON.stringify(value ?? null))
        } catch {
          return String(value)
        }
      }, command.js)
    },

    async size(command) {
      const actual = await session.resize(command.w, command.h)
      return { w: actual.w, h: actual.h }
    },

    async theme(command) {
      return session.setTheme(command.theme)
    },

    async reload() {
      return session.reload(ensureBuild)
    },

    async events(command) {
      return viaBridge('events', command.since)
    }
  }

  return async function run(command) {
    const handler = commands[command?.cmd]
    if (!handler) throw new Error(`不认识的命令 ${command?.cmd}`)
    return handler(command)
  }
}

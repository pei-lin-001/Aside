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
import { createSession, paintedSize, paintedTheme } from './page.mjs'

/** The viewport a command's answer was measured at. */
async function viewportOf(page) {
  const [size, theme] = await Promise.all([paintedSize(page), paintedTheme(page)])
  return { ...size, theme }
}

export function createCommands({ page, root, ensureBuild }) {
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
     * clicked through. `--os` (system-level cliclick) is reserved and not built.
     */
    async act(command) {
      if (command.os) throw new Error('not enabled: --os（系统级点击）尚未实现')
      await needBridge()
      const plan = await viaBridge('planAct', command.act)
      if (plan?.violation) return { skipped: true, violation: plan.violation, at: plan.at ?? null }
      const at = plan?.at
      if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y))
        throw new Error('planAct 没有给出坐标，没有发送任何输入')
      const act = command.act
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

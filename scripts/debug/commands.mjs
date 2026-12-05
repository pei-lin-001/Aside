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
 * so a reading says which width and theme its numbers belong to.
 */

import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { needMissing } from './args.mjs'
import { compactManuscript } from './doc.mjs'
import { describeAct } from './harnessHelpers.mjs'
import { osAct, osDrag } from './osClick.mjs'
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

/**
 * What a double click selected, as the page itself knows it.
 *
 * `dbg act select:` used to answer ok when nothing was selected: the DOM's
 * selection is empty in places where the editor holds its own (a note's
 * CodeMirror, the writing editor's ProseMirror with the caret elsewhere), and a
 * scenario's next step then worked on nothing and reported success. Both doors
 * are read here, and empty is a failure of the command that promised the
 * selection.
 */
async function selectedText(page) {
  return page.evaluate(() => {
    const text = String(window.getSelection()?.toString() ?? '')
    if (text.length) return { length: text.length, text: text.slice(0, 80), source: 'dom' }
    const editor = window.__asideWritingEditor
    const selection = typeof editor?.selection === 'function' ? editor.selection() : null
    if (selection && selection.text.length)
      return { length: selection.text.length, text: selection.text.slice(0, 80), source: 'editor' }
    return null
  })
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
        // A drag has its own recorder and its own judgement (`osDrag`): the
        // question is not only "did the press land" but "did the browser start a
        // drag and did anything accept it", which pointer events cannot answer.
        if (act.kind === 'drag') {
          const os = await osDrag({
            app,
            page,
            from: at,
            to: { x: at.x + act.dx, y: at.y + act.dy },
            modifiers: command.alt ? ['alt'] : [],
            exec
          })
          if (!os.delivered) {
            const place = await viaBridge('snapshot').then(
              (snapshot) => snapshot?.place ?? null,
              () => null
            )
            return { skipped: false, at, os, violation: osMissViolation(act, os, place) }
          }
          return { skipped: false, at, os, settle: await session.quiet('act') }
        }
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
      // `insertText` goes through the input path an IME commits with: any script,
      // no key names, so 「中文」 is typed as itself instead of as six keys.
      else if (act.kind === 'type') await page.keyboard.insertText(act.text)
      else if (act.kind === 'hover') await page.mouse.move(at.x, at.y)
      else if (act.kind === 'click') await page.mouse.click(at.x, at.y)
      else if (act.kind === 'rclick') await page.mouse.click(at.x, at.y, { button: 'right' })
      // A double click is the reader's own gesture for "this word": a real
      // press at a real coordinate, and no drag that could move something.
      else if (act.kind === 'selectText') {
        await page.mouse.dblclick(at.x, at.y)
        const selection = await selectedText(page)
        if (!selection)
          throw new Error(
            `act select：双击 ${act.landmark}${act.index === undefined ? '' : `[${act.index}]`} 之后没有选中文字（页面选区为空，编辑器选区也为空）`
          )
        return { skipped: false, at, selection, settle: await session.quiet('act') }
      } else if (act.kind === 'drag') {
        await page.mouse.move(at.x, at.y)
        await page.mouse.down()
        await page.mouse.move(at.x + act.dx, at.y + act.dy, { steps: 12 })
        await page.mouse.up()
      }
      return {
        skipped: false,
        at,
        ...(act.kind === 'type' ? { typed: act.text } : {}),
        settle: await session.quiet('act')
      }
    },

    async shot(command) {
      const path = resolve(root, command.path)
      mkdirSync(dirname(path), { recursive: true })
      const buffer = await page.screenshot({ path, animations: 'disabled' })
      return { path, bytes: buffer.length }
    },

    async eval(command) {
      // `--need` is the assertion that the probe reached the state it means to
      // measure: `grip:null` after a click that never opened the right column
      // reads exactly like `grip:null` because nothing is wrong. Checked in the
      // page first, and a selector with no visible element is a failure, not an
      // answer.
      const need = command.need ?? []
      if (need.length) {
        const readings = await page.evaluate(
          (selectors) =>
            selectors.map((selector) => {
              const nodes = [...document.querySelectorAll(selector)]
              const visible = nodes.some((node) => {
                const box = node.getBoundingClientRect()
                return box.width > 0 && box.height > 0
              })
              return { selector, matched: nodes.length, visible }
            }),
          need
        )
        const missing = needMissing(readings)
        if (missing.length) throw new Error(`状态没到：${missing[0]} 没有可见元素`)
      }
      // The expression runs in the page and its value comes back as JSON: a
      // function or undefined is reported as a string rather than as a silent
      // null, which is what a person debugging needs to see.
      //
      // `await` is opt-in: with it the expression's Promise is waited for in the
      // page (a clipboard write, a save), which is what turned 157 eval calls
      // into "write, then read the document again to find out whether it worked".
      return page.evaluate(
        async ([source, wait]) => {
          let value = (0, eval)(source)
          if (wait) value = await value
          try {
            return JSON.parse(JSON.stringify(value ?? null))
          } catch {
            return String(value)
          }
        },
        [command.js, command.await === true]
      )
    },

    /**
     * The writing editor's document — what 43 of the first round's evals were
     * reading by hand. `compact` is the shape a person reads between steps;
     * without it the whole ProseMirror JSON comes back, for when a shape is what
     * is in doubt.
     */
    async doc(command) {
      const read = await page.evaluate(() => {
        const editor = window.__asideWritingEditor
        if (!editor || typeof editor.getManuscript !== 'function') return null
        const manuscript = editor.getManuscript()
        const selection = typeof editor.selection === 'function' ? editor.selection() : null
        return {
          doc: JSON.parse(JSON.stringify(manuscript.doc ?? manuscript)),
          references: JSON.parse(JSON.stringify(manuscript.references ?? [])),
          selection: selection ? { from: selection.from, to: selection.to, text: selection.text } : null
        }
      })
      if (!read) throw new Error('dbg doc：当前页面没有写作编辑器，先 goto manuscript:<标题>')
      if (!command.compact) return read
      return compactManuscript(read.doc, { selection: read.selection })
    },

    /**
     * Where an element is, and what its scroller is doing.
     *
     * The question behind most geometry evals was "is it on screen, and what is
     * the page scrolled to" — the two numbers a click that missed needs. The rect
     * is in viewport coordinates, `inViewport` is the intersection with the
     * window, `scroller` is the nearest ancestor that actually scrolls, and `zoom`
     * is the editor root's `data-zoom` when the sheet is scaled (a 100px box drawn
     * at 150px has a 1.5 zoom, and a size read without it is a lie).
     */
    async geom(command) {
      return page.evaluate((target) => {
        const label =
          target.kind === 'landmark'
            ? `${target.landmark}${target.index === undefined ? '' : `[${target.index}]`}`
            : target.selector
        const element =
          target.kind === 'landmark'
            ? document.querySelectorAll(`[data-landmark="${target.landmark}"]`)[target.index ?? 0]
            : document.querySelector(target.selector)
        if (!element) throw new Error(`dbg geom：页面上没有 ${label}`)
        const rect = element.getBoundingClientRect()
        const round = (value) => Math.round(value * 10) / 10
        const viewport = { width: window.innerWidth, height: window.innerHeight }
        let scroller = null
        for (let node = element.parentElement; node && node !== document.documentElement; node = node.parentElement) {
          const style = getComputedStyle(node)
          if (!/(auto|scroll)/.test(style.overflowY)) continue
          scroller = {
            tag: node.tagName.toLowerCase(),
            scrollTop: Math.round(node.scrollTop),
            clientHeight: node.clientHeight,
            scrollHeight: node.scrollHeight
          }
          break
        }
        const zoom =
          element.closest('[data-zoom]')?.dataset.zoom ??
          document.querySelector('[data-zoom]')?.dataset.zoom ??
          null
        return {
          target: label,
          rect: {
            left: round(rect.left),
            top: round(rect.top),
            right: round(rect.right),
            bottom: round(rect.bottom),
            width: round(rect.width),
            height: round(rect.height)
          },
          viewport,
          inViewport:
            rect.width >= 1 &&
            rect.height >= 1 &&
            rect.bottom > 0 &&
            rect.right > 0 &&
            rect.top < viewport.height &&
            rect.left < viewport.width,
          scroller,
          zoom: zoom === null ? null : Number(zoom)
        }
      }, command.target)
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

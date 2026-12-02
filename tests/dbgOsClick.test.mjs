/**
 * `dbg act --os`: the arithmetic, the cliclick arguments, and what the page's
 * recorder has to say before the act counts as delivered
 * (docs/plan/debug-harness.md 「系统级真实点击」).
 *
 * Everything here runs against doubles. cliclick is the `exec` parameter and the
 * Electron app is an object with the three methods the module asks for, so no
 * pointer moves, no window appears, and no accessibility permission is needed —
 * the real run is the lead's acceptance pass, not this file.
 *
 * What each group is for:
 * - `screenPoint`: the one conversion where a mistake is invisible — a window on
 *   a second display, a zoomed page, a point rounded to the wrong pixel — and
 *   the click lands somewhere plausible instead of on the target.
 * - `cliclickArgs`: the gesture, as cliclick spells it.
 * - `deliveredOf`: the judgement. The recorder is the only evidence a real click
 *   arrived, so "trusted", "inside the target" and "the right event" are three
 *   separate ways for it to be absent.
 * - `osAct`: the order (reveal → point → install → exec → wait → clean up) and
 *   the promise that the window goes back as it was.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cliclickArgs,
  deliveredOf,
  osAct,
  screenPoint
} from '../scripts/debug/osClick.mjs'

const BOUNDS = { x: 100, y: 50, width: 1280, height: 800 }

/**
 * A launch handle, as far as `osAct` can tell: `app.app.evaluate` runs the
 * callback in this process with an object that looks like Electron's API, and
 * every window call is recorded.
 */
function fakeApp({ contentBounds = BOUNDS, zoom = 1, visible = false, onTop = false } = {}) {
  const win = {
    visible,
    onTop,
    calls: [],
    isVisible() {
      return this.visible
    },
    isAlwaysOnTop() {
      return this.onTop
    },
    show() {
      this.visible = true
      this.calls.push('show')
    },
    hide() {
      this.visible = false
      this.calls.push('hide')
    },
    focus() {
      this.calls.push('focus')
    },
    setAlwaysOnTop(next) {
      this.onTop = next
      this.calls.push(`onTop:${next}`)
    },
    getContentBounds() {
      return contentBounds
    },
    webContents: { getZoomFactor: () => zoom }
  }
  const electronApp = {
    focus(options) {
      win.calls.push(`app.focus:${options?.steal === true}`)
    },
    hide() {
      win.calls.push('app.hide')
    }
  }
  // A launch handle's `.app` is Playwright's ElectronApplication; the only method
  // this module asks of it is `evaluate`.
  const handle = {
    win,
    app: {
      evaluate: async (callback, argument) =>
        callback({ app: electronApp, BrowserWindow: { getAllWindows: () => [win] } }, argument)
    }
  }
  return handle
}

/**
 * A page whose three bridge calls are told apart by what their callback does:
 * the installer adds listeners, the remover takes them off, and everything else
 * is a read. That is the same order `osAct` makes them in, so a wrong order in
 * the module shows up as a wrong answer here.
 */
function fakePage({ events = [], target = 'button.rail-new（地标 rail）「新对话」', box = null } = {}) {
  const calls = []
  return {
    calls,
    async evaluate(callback, argument) {
      const source = String(callback)
      if (source.includes('removeEventListener')) {
        calls.push({ kind: 'remove' })
        return true
      }
      if (source.includes('addEventListener')) {
        calls.push({ kind: 'install', argument })
        return { target, box }
      }
      calls.push({ kind: 'read' })
      return events
    }
  }
}

/** An `exec` that records its arguments and answers like cliclick would. */
function fakeExec(answer = { stdout: '', stderr: '' }) {
  const calls = []
  const exec = async (args) => {
    calls.push(args)
    return answer
  }
  return { calls, exec }
}

const INSIDE = { type: 'pointerdown', isTrusted: true, inside: true, x: 40, y: 25, on: 'button.rail-new' }

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------

test('screenPoint：内容区原点 + 页面坐标', () => {
  assert.deepEqual(screenPoint({ x: 100, y: 50 }, { x: 40, y: 25 }), { x: 140, y: 75 })
  assert.deepEqual(screenPoint({ x: 0, y: 0 }, { x: 0, y: 0 }), { x: 0, y: 0 })
})

test('screenPoint：副屏在主屏左边、上面时是负坐标', () => {
  // A display placed left of the main one: its windows have negative x, and a
  // window above it negative y. Both are ordinary screen points.
  assert.deepEqual(
    screenPoint({ x: -1280, y: -300 }, { x: 10, y: 20 }),
    { x: -1270, y: -280 }
  )
  assert.deepEqual(screenPoint({ x: -1, y: -1 }, { x: 0, y: 0 }), { x: -1, y: -1 })
})

test('screenPoint：缩放不为 1 时按 zoomFactor 换算', () => {
  assert.deepEqual(screenPoint({ x: 100, y: 50 }, { x: 40, y: 25 }, 1.5), { x: 160, y: 88 })
  // 100 + 100 * 0.8 = 180, 50 + 10 * 0.8 = 58
  assert.deepEqual(screenPoint({ x: 100, y: 50 }, { x: 100, y: 10 }, 0.8), { x: 180, y: 58 })
})

test('screenPoint：取整到最近的整点，缩放无效时当作 1', () => {
  // Nearest point, not floor: the cursor's grid is whole points, and the nearest
  // one is never more than half a point away.
  assert.deepEqual(screenPoint({ x: 0, y: 0 }, { x: 10.4, y: 10.6 }), { x: 10, y: 11 })
  assert.deepEqual(screenPoint({ x: 0, y: 0 }, { x: 10.5, y: -10.5 }), { x: 11, y: -10 })
  assert.deepEqual(screenPoint({ x: 0, y: 0 }, { x: 10.4, y: 10.6 }, 0), { x: 10, y: 11 })
  assert.deepEqual(screenPoint({ x: 0, y: 0 }, { x: 10.4, y: 10.6 }, Number.NaN), { x: 10, y: 11 })
})

test('screenPoint：少了坐标就报错，不猜一个点', () => {
  assert.throws(() => screenPoint(null, { x: 1, y: 2 }), /内容区/)
  assert.throws(() => screenPoint({ x: 1, y: 2 }, { x: Number.NaN, y: 2 }), /页面坐标/)
})

// ---------------------------------------------------------------------------
// cliclick arguments
// ---------------------------------------------------------------------------

test('cliclickArgs：四种鼠标动作各自的写法', () => {
  assert.deepEqual(cliclickArgs('hover', { x: 10, y: 20 }), ['m:10,20'])
  assert.deepEqual(cliclickArgs('click', { x: 10, y: 20 }), ['c:10,20'])
  assert.deepEqual(cliclickArgs('selectText', { x: 10, y: 20 }), ['dc:10,20'])
  assert.deepEqual(cliclickArgs('drag', { x: 10, y: 20 }, { dx: 30, dy: -5 }), [
    'dd:10,20',
    'dm:40,15',
    'du:40,15'
  ])
})

test('cliclickArgs：坐标和位移也要是整点', () => {
  assert.deepEqual(cliclickArgs('click', { x: 10.4, y: 20.6 }), ['c:10,21'])
  assert.deepEqual(cliclickArgs('drag', { x: 10, y: 20 }, { dx: 2.4, dy: 2.6 }), [
    'dd:10,20',
    'dm:12,23',
    'du:12,23'
  ])
  assert.throws(() => cliclickArgs('click', { x: Number.NaN, y: 1 }), /屏幕点/)
  assert.throws(() => cliclickArgs('drag', { x: 1, y: 2 }, { dx: Number.NaN }), /位移/)
})

test('cliclickArgs：key 不能走 --os，报错要说清为什么', () => {
  assert.throws(() => cliclickArgs('key', { x: 1, y: 2 }), /key 不能用 --os/)
  assert.throws(() => cliclickArgs('key', { x: 1, y: 2 }), /按键/)
})

test('cliclickArgs：不认识的类型报错', () => {
  assert.throws(() => cliclickArgs('scroll', { x: 1, y: 2 }), /不认识的 act 类型/)
})

// ---------------------------------------------------------------------------
// delivered
// ---------------------------------------------------------------------------

test('deliveredOf：落在目标内的可信 pointerdown 才算到达', () => {
  assert.equal(deliveredOf('click', [INSIDE]), true)
  assert.equal(deliveredOf('selectText', [INSIDE]), true)
  assert.equal(deliveredOf('drag', [INSIDE]), true)
  // A press and everything after it: the press is what counts.
  assert.equal(
    deliveredOf('click', [
      { ...INSIDE, type: 'pointermove' },
      INSIDE,
      { ...INSIDE, type: 'pointerup', inside: false },
      { ...INSIDE, type: 'click' }
    ]),
    true
  )
})

test('deliveredOf：落在别处、不可信、没有事件都算没到达', () => {
  assert.equal(deliveredOf('click', [{ ...INSIDE, inside: false }]), false)
  assert.equal(deliveredOf('click', [{ ...INSIDE, isTrusted: false }]), false)
  assert.equal(deliveredOf('click', []), false)
  assert.equal(deliveredOf('click', null), false)
  // A release without a press is not a click: the window server may deliver it
  // after a press it took for a window drag.
  assert.equal(deliveredOf('click', [{ ...INSIDE, type: 'pointerup' }]), false)
})

test('deliveredOf：hover 没有按下，靠移动证明鼠标到了', () => {
  assert.equal(deliveredOf('hover', [{ ...INSIDE, type: 'pointermove' }]), true)
  assert.equal(deliveredOf('hover', [INSIDE]), false)
})

// ---------------------------------------------------------------------------
// osAct
// ---------------------------------------------------------------------------

test('osAct：显示窗口、算屏幕点、按顺序调 exec，然后隐藏回去', async () => {
  const handle = fakeApp()
  const page = fakePage({ events: [INSIDE] })
  const { calls, exec } = fakeExec()
  const answer = await osAct({
    app: handle,
    page,
    plan: { at: { x: 40, y: 25 } },
    act: { kind: 'click', landmark: 'rail', control: '新对话' },
    exec
  })
  assert.equal(answer.delivered, true)
  assert.deepEqual(answer.point, { x: 140, y: 75 })
  assert.deepEqual(answer.cssPoint, { x: 40, y: 25 })
  assert.deepEqual(answer.args, ['c:140,75'])
  assert.deepEqual(calls, [['c:140,75']], 'exec 收到的就是 cliclick 的参数')
  assert.equal(typeof answer.waitedMs, 'number')
  // The window was hidden (ASIDE_E2E launches it that way) and is hidden again.
  assert.deepEqual(handle.win.calls, ['show', 'focus', 'app.focus:true', 'onTop:true', 'onTop:false', 'hide', 'app.hide'])
  assert.equal(handle.win.visible, false)
  // The recorder went on before the press and came off after it.
  assert.deepEqual(
    page.calls.map((call) => call.kind),
    ['install', 'read', 'remove']
  )
  assert.deepEqual(page.calls[0].argument, { key: '__asideOsEvents', at: { x: 40, y: 25 } })
})

test('osAct：原本可见的窗口不隐藏，层级也回到原样', async () => {
  const handle = fakeApp({ visible: true, onTop: true })
  const page = fakePage({ events: [INSIDE] })
  const { exec } = fakeExec()
  await osAct({ app: handle, page, plan: { at: { x: 0, y: 0 } }, act: { kind: 'click', landmark: 'rail' }, exec })
  assert.equal(handle.win.visible, true)
  assert.deepEqual(handle.win.calls, ['focus', 'app.focus:true', 'onTop:true', 'onTop:true'])
})

test('osAct：zoomFactor 进到屏幕点里', async () => {
  const handle = fakeApp({ zoom: 2 })
  const page = fakePage({ events: [INSIDE] })
  const { calls, exec } = fakeExec()
  await osAct({
    app: handle,
    page,
    plan: { at: { x: 40, y: 25 } },
    act: { kind: 'click', landmark: 'rail' },
    exec
  })
  assert.deepEqual(calls, [['c:180,100']])
})

test('osAct：系统点击没到达时 delivered 是 false，不抛错', async () => {
  const handle = fakeApp()
  const page = fakePage({ events: [{ ...INSIDE, inside: false, on: 'button.os-cover' }] })
  const { exec } = fakeExec()
  const answer = await osAct({
    app: handle,
    page,
    plan: { at: { x: 40, y: 25 } },
    act: { kind: 'click', landmark: 'rail', control: '新对话' },
    exec,
    // The deadline is a parameter: the point of this test is the answer, not a
    // second of wall time.
    waitMs: 30,
    pollMs: 5
  })
  assert.equal(answer.delivered, false)
  assert.equal(answer.events[0].on, 'button.os-cover', '落在哪里也要带回来，报告才说得清')
  assert.equal(handle.win.visible, false)
})

test('osAct：记录器什么都没收到时，等到期限就收手', async () => {
  const handle = fakeApp()
  const page = fakePage({ events: [] })
  const { exec } = fakeExec()
  const answer = await osAct({
    app: handle,
    page,
    plan: { at: { x: 40, y: 25 } },
    act: { kind: 'hover', landmark: 'rail' },
    exec,
    waitMs: 60,
    pollMs: 5
  })
  assert.equal(answer.delivered, false)
  assert.deepEqual(answer.events, [])
  assert.ok(answer.waitedMs >= 55, `等到的 ${answer.waitedMs}ms 不该比期限早`)
  const reads = page.calls.filter((call) => call.kind === 'read').length
  assert.ok(reads >= 2, '轮询页面状态，不是睡一次再问')
})

test('osAct：exec 失败也要卸记录器、把窗口放回去', async () => {
  const handle = fakeApp()
  const page = fakePage({ events: [INSIDE] })
  await assert.rejects(
    osAct({
      app: handle,
      page,
      plan: { at: { x: 40, y: 25 } },
      act: { kind: 'click', landmark: 'rail' },
      exec: async () => {
        throw new Error('cliclick 失败（c:140,75）：no such file')
      }
    }),
    /cliclick 失败/
  )
  assert.deepEqual(
    page.calls.map((call) => call.kind),
    ['install', 'remove']
  )
  assert.equal(handle.win.visible, false)
  assert.deepEqual(handle.win.calls.slice(-2), ['hide', 'app.hide'])
})

test('osAct：key 在动鼠标之前就报错，窗口仍然放回去', async () => {
  const handle = fakeApp()
  const page = fakePage({ events: [INSIDE] })
  const { calls, exec } = fakeExec()
  await assert.rejects(
    osAct({ app: handle, page, plan: { at: { x: 40, y: 25 } }, act: { kind: 'key', keys: 'Enter' }, exec }),
    /key 不能用 --os/
  )
  assert.deepEqual(calls, [], '没有发出任何 cliclick 调用')
  assert.deepEqual(
    page.calls.map((call) => call.kind),
    ['remove'],
    '窗口已经显示过，记录器没装上也不要紧，清理照旧'
  )
  assert.equal(handle.win.visible, false)
})

test('osAct：没有 plan 坐标或没有 app 句柄就不动', async () => {
  const { exec } = fakeExec()
  await assert.rejects(
    osAct({ app: fakeApp(), page: fakePage(), plan: {}, act: { kind: 'click', landmark: 'rail' }, exec }),
    /plan 没有给出页面坐标/
  )
  await assert.rejects(
    osAct({
      app: { page: {} },
      page: fakePage(),
      plan: { at: { x: 1, y: 2 } },
      act: { kind: 'click', landmark: 'rail' },
      exec
    }),
    /launchApp 的句柄/
  )
})

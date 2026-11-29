import assert from 'node:assert/strict'
import test from 'node:test'

import {
  claimTransient,
  escapeCloses,
  escapeOwner,
  escapeTaken,
  focusLeft,
  isClaimed,
  ownsEscape,
  pressIsOutside,
  releaseTransient,
  resetTransient,
  scrolledAway,
  toggleTarget
} from '../src/renderer/src/transient.ts'

/** A stand-in for a DOM node the contains() checks can answer for. */
const nodes = () => {
  const inside = { mine: true }
  const outside = { mine: false }
  const box = { contains: (node) => node === inside }
  return { inside, outside, box }
}

test('toggle：关着的打开，开着的关上', () => {
  assert.equal(toggleTarget(false), true)
  assert.equal(toggleTarget(true), false)
  // Applying it twice is the classic double-click: back where it started.
  assert.equal(toggleTarget(toggleTarget(true)), true)
})

test('toggle：状态在事件发生的那一刻读，晚到的点击不会被并成两次', () => {
  // What the second click of bug 2 read: the panel was already open by then.
  let open = false
  open = toggleTarget(open)
  assert.equal(open, true)
  open = toggleTarget(open)
  assert.equal(open, false)
})

test('按在面板或触发按钮上都不算「按到外面」', () => {
  const { inside, outside, box } = nodes()
  assert.equal(pressIsOutside(inside, box, null), false)
  assert.equal(pressIsOutside(inside, null, box), false)
  assert.equal(pressIsOutside(outside, box, box), true)
  // A press nothing can place — a null target, a bare object — is on the page.
  assert.equal(pressIsOutside(null, box, box), true)
  assert.equal(pressIsOutside({}, box, box), true)
})

test('按在触发按钮上时，外层不关：关与开只由那一次点击决定', () => {
  const { inside, box } = nodes()
  // This is the whole of bug 2's cause: the press told the panel to close, and
  // the click that followed found it closed and opened it again.
  assert.equal(pressIsOutside(inside, box, box), false)
})

test('滚出窗口：整块都看不见才算，露出一半还留着', () => {
  const viewport = { top: 0, bottom: 800 }
  assert.equal(scrolledAway({ top: -100, bottom: -1 }, viewport), true)
  assert.equal(scrolledAway({ top: 800, bottom: 900 }, viewport), true)
  assert.equal(scrolledAway({ top: -100, bottom: 20 }, viewport), false)
  assert.equal(scrolledAway({ top: 700, bottom: 900 }, viewport), false)
  assert.equal(scrolledAway({ top: 100, bottom: 200 }, viewport), false)
})

test('焦点离开：进到别处才算，留在里面不算', () => {
  const { inside, outside, box } = nodes()
  assert.equal(focusLeft(box, inside), false)
  assert.equal(focusLeft(box, outside), true)
  // Focus going nowhere counts as leaving, or a card would hang on screen.
  assert.equal(focusLeft(box, null), true)
})

test('Escape 只处理 Escape 本身，且只处理能读的按键', () => {
  assert.equal(escapeCloses({ key: 'Escape' }), true)
  // Any other key is the reader typing, not a command to close anything.
  assert.equal(escapeCloses({ key: 'Enter' }), false)
  assert.equal(escapeCloses({ key: ' ' }), false)
  assert.equal(escapeCloses({ key: 'a' }), false)
  assert.equal(escapeCloses({ key: 'Escape', composing: true }), false)
  assert.equal(escapeCloses({ key: 'Escape', defaultPrevented: true }), false)
  assert.equal(escapeCloses({ key: 'Escape', repeat: true }), false)
})

test('同一层的 popover 只留一个：开新的会把旧的关掉', () => {
  resetTransient()
  const first = Symbol('first')
  const second = Symbol('second')
  let firstClosed = 0
  claimTransient(first, 'popover', () => {
    firstClosed += 1
  })
  assert.equal(isClaimed(first), true)

  claimTransient(second, 'popover', () => undefined)
  assert.equal(firstClosed, 1, 'the popover beneath is closed through its own close path')
  assert.equal(isClaimed(first), false)
  assert.equal(isClaimed(second), true)
})

test('被顶掉的 popover 不会再自己回来：先收下 claim 再打开', () => {
  resetTransient()
  const first = Symbol('first')
  const second = Symbol('second')
  // The old mechanism let the replaced surface's own later event re-open it;
  // the claim makes the open conditional on having won.
  const won = claimTransient(first, 'popover', () => undefined)
  assert.equal(won, true)
  claimTransient(second, 'popover', () => undefined)
  assert.equal(isClaimed(first), false)
  // Re-claiming is allowed — that is a deliberate new open — and closes the
  // popover that had replaced it.
  let secondClosed = 0
  claimTransient(first, 'popover', () => undefined)
  assert.equal(secondClosed, 0)
  assert.equal(isClaimed(first), true)
  assert.equal(isClaimed(second), false)
})

test('关掉的 popover 交回位置，后面的一层不受影响', () => {
  resetTransient()
  const sheet = Symbol('sheet')
  const question = Symbol('question')
  claimTransient(sheet, 'modal', () => undefined)
  claimTransient(question, 'alert', () => undefined)
  releaseTransient(question)
  assert.equal(isClaimed(question), false)
  assert.equal(isClaimed(sheet), true)
})

test('Escape 归最里面的那个：先 popover，再问题，最后设置', () => {
  resetTransient()
  const sheet = Symbol('sheet')
  const question = Symbol('question')
  const menu = Symbol('menu')
  claimTransient(sheet, 'modal', () => undefined)
  assert.equal(escapeOwner(), sheet)

  // A question asked from inside the sheet answers Escape; the sheet stays.
  claimTransient(question, 'alert', () => undefined)
  assert.equal(escapeOwner(), question)
  assert.equal(ownsEscape(sheet), false)

  // A select opened inside the question is the innermost thing of all.
  claimTransient(menu, 'popover', () => undefined)
  assert.equal(escapeOwner(), menu)
  assert.equal(ownsEscape(question), false)

  releaseTransient(menu)
  assert.equal(escapeOwner(), question)
  releaseTransient(question)
  assert.equal(escapeOwner(), sheet)
})

test('两个机关层：后开的那个先答 Escape', () => {
  resetTransient()
  const first = Symbol('first')
  const second = Symbol('second')
  claimTransient(first, 'alert', () => undefined)
  claimTransient(second, 'alert', () => undefined)
  assert.equal(escapeOwner(), second)
})

test('弹层打开不会关掉设置面板：只收掉弹层下面的 popover', () => {
  resetTransient()
  const sheet = Symbol('sheet')
  const menu = Symbol('menu')
  const inner = Symbol('inner')
  let menuClosed = 0
  claimTransient(sheet, 'modal', () => undefined)
  claimTransient(menu, 'popover', () => {
    menuClosed += 1
  })
  claimTransient(inner, 'popover', () => undefined)
  assert.equal(menuClosed, 1)
  assert.equal(isClaimed(sheet), true)
  assert.equal(isClaimed(inner), true)
})

test('设置里问一个问题：设置不关，问题回答完设置还在', () => {
  resetTransient()
  const sheet = Symbol('sheet')
  const question = Symbol('question')
  claimTransient(sheet, 'modal', () => undefined)
  // Opening the question must not close the sheet it was asked from.
  claimTransient(question, 'alert', () => undefined)
  assert.equal(isClaimed(sheet), true)
  assert.equal(isClaimed(question), true)
})

test('有弹层打开时，页面级的 Escape 不再属于页面', () => {
  resetTransient()
  assert.equal(escapeTaken(), false)
  // A menu owns the key even though the page's own listener was registered
  // first and therefore runs first: the registry, not the order, decides.
  claimTransient(Symbol('menu'), 'popover', () => undefined)
  assert.equal(escapeTaken(), true)
  const sheet = Symbol('sheet')
  claimTransient(sheet, 'modal', () => undefined)
  assert.equal(escapeTaken(), true)
  releaseTransient(sheet)
  // The menu that the sheet replaced is gone too, so the page has the key back.
  assert.equal(escapeTaken(), false)
})

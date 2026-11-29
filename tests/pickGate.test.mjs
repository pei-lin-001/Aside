import assert from 'node:assert/strict'
import test from 'node:test'

import {
  newPickGate,
  pickCollapsed,
  pickHidden,
  pickPressed,
  pickSchedule,
  pickShows,
  selectionUsable
} from '../src/renderer/src/pickGate.ts'

/** A selection reading as the show time sees it. */
const live = { live: true, supported: true }
const gone = { live: false, supported: true }
const unsupported = { live: true, supported: false }
const MARK = '12:hello@100,200'

/** Schedules a show against the gate as it is now. */
const scheduleAt = (gate) => pickSchedule(gate)

test('选区可用：折叠的、只有空白的都不算', () => {
  assert.equal(selectionUsable(null), false)
  assert.equal(selectionUsable({ isCollapsed: true, text: '' }), false)
  assert.equal(selectionUsable({ isCollapsed: true, text: 'hello' }), false)
  assert.equal(selectionUsable({ isCollapsed: false, text: '   \n\t' }), false)
  assert.equal(selectionUsable({ isCollapsed: false, text: 'hello' }), true)
})

test('选中后安排的显示，在仍然有效时出现', () => {
  const gate = newPickGate()
  const schedule = scheduleAt(gate)
  assert.equal(pickShows(gate, schedule, live, MARK), true)
})

test('bug 1：选中后先按下别处，延迟的显示不得再出现', () => {
  // The reader selects a passage; the chip is scheduled for the next frame.
  let gate = newPickGate()
  const schedule = scheduleAt(gate)

  // Before that frame runs, they press somewhere else. The press is what the
  // gate reads — the release that follows may or may not collapse the
  // selection, and either way the chip must not come back.
  gate = pickPressed(gate, { outside: true, mark: MARK })

  assert.equal(pickShows(gate, schedule, live, MARK), false)
  // Even if the DOM selection somehow survived the press unchanged.
  assert.equal(pickShows(gate, schedule, gone, MARK), false)
})

test('bug 1：按下别处再松开，同一个选区不再显示；换了选区才显示', () => {
  let gate = newPickGate()
  gate = pickPressed(gate, { outside: true, mark: MARK })
  // The same passage, still selected (a press on an unselectable control).
  assert.equal(pickShows(gate, scheduleAt(gate), live, MARK), false)
  // A new selection elsewhere is a new ask.
  assert.equal(pickShows(gate, scheduleAt(gate), live, '12:hello@400,500'), true)
})

test('选区折叠后，同一段话重新选中可以再出现', () => {
  let gate = newPickGate()
  gate = pickPressed(gate, { outside: true, mark: MARK })
  assert.equal(pickShows(gate, scheduleAt(gate), live, MARK), false)
  // The reader cleared the selection (a click into the composer, say).
  gate = pickCollapsed(gate)
  assert.equal(pickShows(gate, scheduleAt(gate), live, MARK), true)
})

test('显示前选区已经没了、或不在可显示的区域，就不显示', () => {
  const gate = newPickGate()
  assert.equal(pickShows(gate, scheduleAt(gate), gone, MARK), false)
  assert.equal(pickShows(gate, scheduleAt(gate), unsupported, MARK), false)
})

test('按下之后、显示之前又选中了别处：旧的那次安排作废', () => {
  let gate = newPickGate()
  const schedule = scheduleAt(gate)
  gate = pickPressed(gate, { outside: true, mark: MARK })
  // A fresh schedule made after the press is allowed; the old one is not.
  assert.equal(pickShows(gate, schedule, live, '12:next@10,20'), false)
  assert.equal(pickShows(gate, scheduleAt(gate), live, '12:next@10,20'), true)
})

test('Escape 之后同一选区不再出现，再选别的照样出现', () => {
  let gate = newPickGate()
  gate = pickHidden(gate, MARK)
  assert.equal(pickShows(gate, scheduleAt(gate), live, MARK), false)
  assert.equal(pickShows(gate, scheduleAt(gate), live, '3:new@1,2'), true)
})

test('在 chip 上按下不算「按到别处」', () => {
  const gate = newPickGate()
  const pressed = pickPressed(gate, { outside: false, mark: MARK })
  // The generation still moves on, so a show scheduled before the press is
  // retired, but the selection itself is not dismissed — the click is about it.
  assert.equal(pickShows(pressed, scheduleAt(pressed), live, MARK), true)
})

test('gate 是不可变的：旧状态不会被后来的事件改写', () => {
  const gate = newPickGate()
  const after = pickPressed(gate, { outside: true, mark: MARK })
  assert.equal(gate.generation, 0)
  assert.equal(gate.dismissed, '')
  assert.equal(after.generation, 1)
  assert.equal(after.dismissed, MARK)
  // A press with nothing selected retires pending shows without dismissing
  // anything: the reader had no selection to dismiss.
  const empty = pickPressed(gate, { outside: true, mark: '' })
  assert.equal(empty.dismissed, '')
})

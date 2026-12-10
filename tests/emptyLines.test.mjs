import assert from 'node:assert/strict'
import test from 'node:test'

import {
  EMPTY_LINES,
  ERASE_MS,
  GAP_MS,
  HOLD_MS,
  PUNCTUATION_PAUSE,
  TYPE_MIN,
  TYPE_SPAN,
  lineSteps,
  nextIndex,
  startIndex
} from '../src/renderer/src/emptyLines.ts'

/** A repeatable "random" number in [0, 1). */
const fixed = (value) => () => value

test('one sentence is typed a character at a time, each within the range', () => {
  const text = EMPTY_LINES[0]
  for (const value of [0, 0.5, 0.999]) {
    const steps = lineSteps(text, fixed(value))
    const typed = steps.slice(0, Array.from(text).length)
    assert.deepEqual(
      typed.map((step) => step.shown),
      Array.from(text).map((_, index) => index + 1)
    )
    for (const step of typed) {
      const pause = text[step.shown - 1] === '？' ? PUNCTUATION_PAUSE : 0
      assert.equal(step.delay, Math.round(TYPE_MIN + value * TYPE_SPAN) + pause)
      assert.ok(step.delay - pause >= TYPE_MIN && step.delay - pause <= TYPE_MIN + TYPE_SPAN)
      assert.equal(step.caret, 'on')
    }
  }
})

test('a punctuation mark adds the extra pause after it', () => {
  const steps = lineSteps('卡，住', fixed(0))
  assert.deepEqual(
    steps.slice(0, 3).map((step) => step.delay),
    [TYPE_MIN, TYPE_MIN + PUNCTUATION_PAUSE, TYPE_MIN]
  )
})

test('the hold comes after the whole sentence, with a blinking caret', () => {
  const text = '读到哪儿了？'
  const steps = lineSteps(text, fixed(0))
  const hold = steps[Array.from(text).length]
  assert.deepEqual(hold, { shown: Array.from(text).length, delay: HOLD_MS, caret: 'blink' })
})

test('erasing steps back one character at a time, then the pause before the next line', () => {
  const text = '从哪个问题开始？'
  const length = Array.from(text).length
  const steps = lineSteps(text, fixed(0))
  const erase = steps.slice(length + 1, length + 1 + length)
  assert.deepEqual(erase.map((step) => step.shown), Array.from(text).map((_, i) => length - 1 - i))
  assert.ok(erase.every((step) => step.delay === ERASE_MS && step.caret === 'on'))
  assert.deepEqual(steps.at(-1), { shown: 0, delay: GAP_MS, caret: 'off' })
  assert.equal(steps.length, length * 2 + 2)
})

test('a sentence that is already empty still holds and waits', () => {
  const steps = lineSteps('', fixed(0))
  assert.deepEqual(steps, [
    { shown: 0, delay: HOLD_MS, caret: 'blink' },
    { shown: 0, delay: GAP_MS, caret: 'off' }
  ])
})

test('the first sentence is random and the rest follow in order', () => {
  assert.equal(startIndex(fixed(0)), 0)
  assert.equal(startIndex(fixed(0.999)), EMPTY_LINES.length - 1)
  assert.equal(startIndex(fixed(1)), 0)
  let index = startIndex(fixed(0.5), EMPTY_LINES.length)
  const seen = [EMPTY_LINES[index]]
  for (let turn = 1; turn < EMPTY_LINES.length; turn++) {
    index = nextIndex(index)
    seen.push(EMPTY_LINES[index])
  }
  assert.equal(new Set(seen).size, EMPTY_LINES.length)
  assert.equal(nextIndex(EMPTY_LINES.length - 1), 0)
})

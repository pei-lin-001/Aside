import assert from 'node:assert/strict'
import test from 'node:test'

import { MOTION } from '../src/renderer/src/motion.ts'
import { exitMs } from '../src/renderer/src/pop.ts'

/**
 * The one number `pop.ts` decides on its own. It has to be the table's, not a
 * copy of it: a node that outlives a shorter exit than the sheet plays would
 * be taken away mid-fade, and one that outlives a longer one would leave a
 * transparent box over the page for the extra time.
 */
test('a departure lasts exactly what the sheet says it does', () => {
  assert.equal(exitMs(false), MOTION.popOut * 1000)
  assert.equal(exitMs(true), MOTION.content * 1000)
})

test('calm departures are the slower of the two, never the pop exit', () => {
  // The calm block gives every fade `--motion-content`, which is longer than
  // `--motion-pop-out`: getting these the wrong way round would cut the fade.
  assert.ok(
    exitMs(true) > exitMs(false),
    `calm ${exitMs(true)}ms should outlast the pop exit ${exitMs(false)}ms`
  )
})

test('the number is milliseconds, for a timer', () => {
  for (const reduced of [false, true]) {
    const value = exitMs(reduced)
    assert.ok(Number.isFinite(value), 'finite')
    assert.ok(value >= 100 && value <= 400, `${value}ms is a departure, not a pause`)
  }
})

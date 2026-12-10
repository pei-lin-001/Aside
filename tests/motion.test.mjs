import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MOTION,
  PRESETS,
  SPRING,
  EASE,
  cssTime,
  linearEasing,
  prefersReducedMotion,
  presenceSpec,
  springProgress
} from '../src/renderer/src/motion.ts'

test('the spring lands exactly on its target', () => {
  for (const name of Object.keys(SPRING)) {
    const params = SPRING[name]
    const { points } = springProgress(params.visualDuration, params.bounce)
    assert.equal(points.at(-1).p, 1, `${name} ends at 1`)
    assert.equal(points[0].p, 0, `${name} starts at 0`)
  }
})

test('a bounce of 0 never overshoots', () => {
  for (const name of Object.keys(SPRING)) {
    const params = SPRING[name]
    const { points } = springProgress(params.visualDuration, params.bounce)
    for (const { p } of points) {
      assert.ok(p <= 1 + 1e-9, `${name} stays at or below 1, saw ${p}`)
      assert.ok(p >= -1e-9, `${name} stays at or above 0, saw ${p}`)
    }
  }
})

test('progress rises monotonically and is dense enough to read as motion', () => {
  const { points } = springProgress(SPRING.pop.visualDuration, 0)
  assert.ok(points.length >= 32, 'at least 32 samples')
  for (let i = 1; i < points.length; i += 1) {
    assert.ok(points[i].p >= points[i - 1].p - 1e-9, `monotonic at sample ${i}`)
    assert.ok(points[i].t > points[i - 1].t, `time advances at sample ${i}`)
  }
})

test('the flat spring is close to its target by its visual duration', () => {
  // bounce = 0 is critically damped: most of the way, not all of it, at vd.
  const vd = 0.22
  const { points } = springProgress(vd, 0, 400)
  const atVd = points.reduce((best, point) =>
    Math.abs(point.t - vd) < Math.abs(best.t - vd) ? point : best
  )
  assert.ok(atVd.p > 0.9 && atVd.p < 1, `progress at vd is ${atVd.p}`)
  // The tail is short: the whole curve is 1.15 vd.
  assert.ok(Math.abs(points.at(-1).t - vd * 1.15) < 1e-9)
})

test('linear() is a valid CSS easing string', () => {
  for (const name of Object.keys(SPRING)) {
    const params = SPRING[name]
    const easing = linearEasing(params.visualDuration, params.bounce)
    assert.match(easing, /^linear\(/, `${name} starts with linear(`)
    assert.match(easing, /\)$/, `${name} closes its parenthesis`)
    const stops = easing.slice('linear('.length, -1).split(', ')
    assert.ok(stops.length >= 8, `${name} has enough stops (${stops.length})`)
    for (const stop of stops) {
      assert.match(stop, /^-?\d+\.\d{4} \d+\.\d%$/, `${name}: "${stop}" is "p 0.0%"`)
    }
    const first = stops[0].split(' ')
    const last = stops.at(-1).split(' ')
    assert.equal(Number(first[1].replace('%', '')), 0, `${name} starts at 0%`)
    assert.equal(Number(last[1].replace('%', '')), 100, `${name} ends at 100%`)
    assert.equal(last[0], '1.0000', `${name} ends at progress 1`)
  }
})

test('every preset names params, and only the allowed ones', () => {
  for (const name of Object.keys(PRESETS)) {
    const preset = PRESETS[name]
    for (const side of ['in', 'out']) {
      const transition = preset[side]
      if (transition.type === 'spring') {
        assert.equal(typeof transition.visualDuration, 'number', `${name}.${side} has a duration`)
        assert.equal(transition.bounce, 0, `${name}.${side} does not bounce`)
      } else {
        assert.ok(transition.duration > 0, `${name}.${side} has a positive duration`)
        assert.ok(['easeIn', 'easeOut'].includes(transition.ease), `${name}.${side} eases`)
      }
    }
  }
})

test('preset durations match the plan', () => {
  assert.deepEqual(PRESETS.quick.in, { type: 'spring', visualDuration: 0.18, bounce: 0 })
  assert.deepEqual(PRESETS.pop.in, { type: 'spring', visualDuration: 0.22, bounce: 0 })
  assert.deepEqual(PRESETS.pop.out, { type: 'tween', duration: 0.14, ease: 'easeIn' })
  assert.deepEqual(PRESETS.layout.in, { type: 'spring', visualDuration: 0.3, bounce: 0 })
  assert.deepEqual(PRESETS.panel.in, { type: 'spring', visualDuration: 0.36, bounce: 0 })
  assert.deepEqual(PRESETS.panel.out, { type: 'tween', duration: 0.24, ease: 'easeIn' })
  assert.deepEqual(PRESETS.content.in, { type: 'tween', duration: 0.16, ease: 'easeOut' })
})

test('the variable table carries the same numbers the presets do', () => {
  assert.equal(cssTime(MOTION.instant), '0.1s')
  assert.equal(MOTION.quick, SPRING.quick.visualDuration)
  assert.equal(MOTION.popIn, SPRING.pop.visualDuration)
  assert.equal(MOTION.layout, SPRING.layout.visualDuration)
  assert.equal(MOTION.panelIn, SPRING.panel.visualDuration)
  assert.equal(MOTION.popOut, PRESETS.pop.out.duration)
  assert.equal(MOTION.panelOut, PRESETS.panel.out.duration)
  assert.equal(MOTION.content, PRESETS.content.in.duration)
  assert.equal(MOTION.washHold, 1.2)
  assert.equal(MOTION.washFade, 0.8)
})

test('cssTime drops trailing zeros instead of printing them', () => {
  assert.equal(cssTime(0.1), '0.1s')
  assert.equal(cssTime(0.3), '0.3s')
  assert.equal(cssTime(1.2), '1.2s')
  assert.equal(cssTime(0.8), '0.8s')
})

test('the two static eases are different curves', () => {
  assert.notEqual(EASE.in, EASE.out)
  assert.match(EASE.out, /^cubic-bezier\(/)
  assert.match(EASE.in, /^cubic-bezier\(/)
})

test('a panel slides from the side it lives on', () => {
  assert.equal(presenceSpec('panel', { side: 'right' }).initial.x, 12)
  assert.equal(presenceSpec('panel', { side: 'left' }).initial.x, -12)
  assert.equal(presenceSpec('panel').initial.x, 12, 'right is the default')
})

test('pop scales, rise lifts, collapse animates height, fade only fades', () => {
  const pop = presenceSpec('pop')
  assert.ok(pop.initial.scale < 1)
  assert.ok(pop.exit.scale < 1)
  assert.equal(pop.initial.opacity, 0)

  const rise = presenceSpec('rise')
  assert.equal(rise.initial.y, 6)
  assert.equal(rise.animate.y, 0)
  assert.equal(rise.initial.scale, undefined, 'new content does not scale')
  assert.deepEqual(rise.transition, PRESETS.pop.in, 'rise wears the overlay timing')

  const collapse = presenceSpec('collapse')
  assert.equal(collapse.initial.height, 0)
  assert.equal(collapse.animate.height, 'auto')
  assert.deepEqual(collapse.transition, PRESETS.layout.in)

  const fade = presenceSpec('fade')
  assert.deepEqual(fade.initial, { opacity: 0 })
  assert.deepEqual(fade.exit, { opacity: 0, pointerEvents: 'none' })
})

test('under reduced motion every kind is a bare fade', () => {
  for (const kind of ['pop', 'panel', 'rise', 'collapse', 'fade']) {
    const spec = presenceSpec(kind, { reduced: true })
    assert.deepEqual(spec.initial, { opacity: 0 }, `${kind} starts transparent`)
    assert.deepEqual(spec.animate, { opacity: 1 }, `${kind} ends opaque`)
    assert.deepEqual(spec.exit, { opacity: 0, pointerEvents: 'none' }, `${kind} leaves transparent and inert`)
    assert.deepEqual(spec.transition, PRESETS.content.in, `${kind} uses --motion-content`)
    assert.deepEqual(spec.exitTransition, PRESETS.content.out)
  }
})

test('every departing surface stops taking clicks on its first exit frame', () => {
  for (const kind of ['pop', 'panel', 'rise', 'collapse', 'fade']) {
    const spec = presenceSpec(kind)
    assert.equal(spec.exit.pointerEvents, 'none', `${kind} is inert while leaving`)
  }
  assert.equal(presenceSpec('panel', { gutter: 400 }).exit.pointerEvents, 'none')
})

test('reduced motion is false where matchMedia does not exist', () => {
  assert.equal(typeof globalThis.window, 'undefined')
  assert.equal(prefersReducedMotion(), false)
})

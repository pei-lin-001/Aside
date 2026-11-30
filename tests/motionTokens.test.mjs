import assert from 'node:assert/strict'
import { readFile, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { BEGIN, END, motionBlock, withMotionBlock } from '../scripts/motionTokens.mjs'
import { MOTION, PRESETS, SPRING, cssTime, linearEasing } from '../src/renderer/src/motion.ts'

const ROOT = new URL('..', import.meta.url).pathname
const CSS = await readFile(join(ROOT, 'src/renderer/src/styles.css'), 'utf8')

/** Only these may appear as literal times or curves; everything else is a var. */
const ALLOWED_LITERAL_TIMES = new Map([
  ['0s', 'a transition delay or duration of zero: visibility waits for nothing'],
  ['0.01ms', 'the calm block: collapses loops, animation-only, never a transition'],
  ['steps(1)', 'the caret blink: a step function, not a duration (see --motion-blink)'],
  ['linear', 'a curve keyword for the wash fade and the spinner, where easing must not bend']
])

/** Declarations that are exempt, with the reason each one is. */
const ALLOWED_LITERAL_CURVES = new Map([
  ['ease-in-out', 'the process dot pulses both ways; a symmetric loop has no out/in'],
  ['linear', 'the spinner turns at a constant rate, by definition']
])

/** Every `transition:`/`animation` shorthand and longhand in the sheet. */
function motionDeclarations(css) {
  const out = []
  const lines = css.split('\n')
  let selector = ''
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const head = /^([^ \t/*][^{]*?)\s*\{\s*$/.exec(line)
    if (head) selector = head[1].trim()
    if (line.trim() === '}') selector = ''
    const match = /^\s*(transition|animation)(-[a-z-]+)?\s*:\s*(.*)$/.exec(line)
    if (!match) continue
    let value = match[3]
    let consumed = i
    while (!value.trimEnd().endsWith(';') && consumed < lines.length - 1) {
      consumed += 1
      value += ' ' + lines[consumed].trim()
    }
    out.push({ line: i + 1, selector, property: match[2] ? `${match[1]}-${match[2]}` : match[1], value: value.trim().replace(/;$/, '') })
    i = consumed
  }
  return out
}

/** `var(--x)` references a declaration makes, in order. */
function varsIn(value) {
  return [...value.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1])
}

const DECLARATIONS = motionDeclarations(CSS)

test('the sheet has motion declarations to check at all', () => {
  assert.ok(DECLARATIONS.length > 100, `found ${DECLARATIONS.length}`)
})

test('every transition and animation duration names a --motion-* variable', () => {
  const offenders = []
  for (const declaration of DECLARATIONS) {
    if (declaration.property !== 'transition' && declaration.property !== 'animation') continue
    if (/^\s*none\s*$/.test(declaration.value)) continue
    // A duration is the token that carries a unit; there must be no literal one.
    for (const literal of declaration.value.matchAll(/(?<![\w(])(\d*\.?\d+)(ms|s)\b/g)) {
      const token = literal[0]
      if (ALLOWED_LITERAL_TIMES.has(token)) continue
      offenders.push(`${declaration.line} ${declaration.selector}: "${token}" in "${declaration.value}"`)
    }
  }
  assert.deepEqual(offenders, [], 'literal durations found — use var(--motion-*)')
})

test('every transition and animation curve names an --ease-* variable', () => {
  const offenders = []
  for (const declaration of DECLARATIONS) {
    if (declaration.property !== 'transition' && declaration.property !== 'animation') continue
    if (/^\s*none\s*$/.test(declaration.value)) continue
    for (const literal of declaration.value.matchAll(/cubic-bezier\([^)]*\)|linear\([^)]*\)/g)) {
      offenders.push(`${declaration.line} ${declaration.selector}: "${literal[0]}"`)
    }
    // Bare keywords: a shorthand's third component, when it is not a var().
    for (const word of declaration.value.split(/[,\s]+/)) {
      if (!/^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)$/.test(word)) continue
      if (ALLOWED_LITERAL_CURVES.has(word)) continue
      offenders.push(`${declaration.line} ${declaration.selector}: "${word}"`)
    }
  }
  assert.deepEqual(offenders, [], 'literal curves found — use var(--ease-*)')
})

test('a declaration only names variables the generated block defines', () => {
  const defined = new Set([...motionBlock().matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1]))
  const offenders = []
  for (const declaration of DECLARATIONS) {
    for (const name of varsIn(declaration.value)) {
      if (name.startsWith('--motion-') || name.startsWith('--ease-')) {
        if (!defined.has(name)) offenders.push(`${declaration.line}: ${name} is not defined`)
      }
    }
  }
  assert.deepEqual(offenders, [])
})

test('the old per-site names are gone', () => {
  for (const name of ['--fast', '--slow', '--ease']) {
    const used = new RegExp(`var\\(${name}\\)`).test(CSS)
    const defined = new RegExp(`^\\s*${name}\\s*:`, 'm').test(CSS)
    assert.equal(used, false, `var(${name}) is still used`)
    assert.equal(defined, false, `${name} is still defined`)
  }
})

test('styles.css carries the generated block verbatim', () => {
  const start = CSS.indexOf(BEGIN)
  const end = CSS.indexOf(END)
  assert.ok(start >= 0, 'BEGIN marker present')
  assert.ok(end > start, 'END marker after BEGIN')
  const inFile = CSS.slice(start, end + END.length)
  assert.equal(inFile, motionBlock())
})

test('regenerating is idempotent and leaves the rest of the file alone', () => {
  const once = withMotionBlock(CSS)
  assert.equal(once, CSS, 'the block in the file is already current')
  const twice = withMotionBlock(once)
  assert.equal(twice, once)
})

test('the block replaces stale content between the markers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-tokens-'))
  const file = join(dir, 'styles.css')
  const stale = `:root {\n${BEGIN}\n--motion-quick: 9s;\n${END}\n}\n.after { color: red; }`
  await writeFile(file, stale)
  const next = withMotionBlock(stale)
  assert.ok(next.includes('--motion-quick: 0.18s;'))
  assert.ok(!next.includes('9s'))
  assert.ok(next.endsWith('.after { color: red; }'), 'content after the block survives')
})

test('the block declares one variable per value the plan names', () => {
  const block = motionBlock()
  const names = [...block.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1])
  assert.deepEqual(names, [
    '--motion-instant',
    '--motion-quick',
    '--motion-pop-in',
    '--motion-pop-out',
    '--motion-layout',
    '--motion-panel-in',
    '--motion-panel-out',
    '--motion-content',
    '--motion-wash-hold',
    '--motion-wash-fade',
    '--motion-spin',
    '--motion-pulse',
    '--motion-blink',
    '--motion-shape',
    '--ease-spring-quick',
    '--ease-spring-pop',
    '--ease-spring-layout',
    '--ease-spring-panel',
    '--ease-out',
    '--ease-in'
  ])
})

test('the block carries the numbers motion.ts holds, not copies of them', () => {
  const block = motionBlock()
  const value = (name) => new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm').exec(block)?.[1]
  assert.equal(value('--motion-instant'), cssTime(MOTION.instant))
  assert.equal(value('--motion-quick'), cssTime(MOTION.quick))
  assert.equal(value('--motion-pop-in'), cssTime(MOTION.popIn))
  assert.equal(value('--motion-pop-out'), cssTime(MOTION.popOut))
  assert.equal(value('--motion-layout'), cssTime(MOTION.layout))
  assert.equal(value('--motion-panel-in'), cssTime(MOTION.panelIn))
  assert.equal(value('--motion-panel-out'), cssTime(MOTION.panelOut))
  assert.equal(value('--motion-content'), cssTime(MOTION.content))
  assert.equal(value('--motion-wash-hold'), cssTime(MOTION.washHold))
  assert.equal(value('--motion-wash-fade'), cssTime(MOTION.washFade))
  assert.equal(value('--motion-spin'), cssTime(MOTION.spin))
  assert.equal(value('--motion-shape'), linearEasing(SPRING.pop.visualDuration, 0))
  for (const name of Object.keys(SPRING)) {
    assert.equal(value(`--ease-spring-${name}`), 'var(--motion-shape)')
  }
})

test('no TypeScript writes a duration of its own', async () => {
  const files = [
    'src/renderer/src/Message.tsx',
    'src/renderer/src/jumpWash.ts',
    'src/renderer/src/PdfView.tsx',
    'src/renderer/src/Markdown.tsx',
    'src/renderer/src/JumpRail.tsx',
    'src/renderer/src/store/threads.ts'
  ]
  const offenders = []
  for (const file of files) {
    const source = await readFile(join(ROOT, file), 'utf8')
    for (const line of source.split('\n')) {
      if (/^\s*(\*|\/\/)/.test(line)) continue
      for (const literal of line.matchAll(/(?<![\w.])(\d+(?:\.\d+)?)\s*(ms|s)\b/g)) {
        offenders.push(`${file}: "${literal[0]}" — ${line.trim()}`)
      }
    }
  }
  assert.deepEqual(offenders, [], 'durations in TS must come from motion.ts')
})

test('no TypeScript writes its own easing curve', async () => {
  const files = ['src/renderer/src/Message.tsx', 'src/renderer/src/jumpWash.ts']
  const offenders = []
  for (const file of files) {
    const source = await readFile(join(ROOT, file), 'utf8')
    for (const line of source.split('\n')) {
      if (/^\s*(\*|\/\/)/.test(line)) continue
      if (/cubic-bezier\(|['"](ease|ease-in|ease-out|ease-in-out|linear)['"]/.test(line)) {
        offenders.push(`${file}: ${line.trim()}`)
      }
    }
  }
  assert.deepEqual(offenders, [], 'curves in TS must come from motion.ts')
})

test('the preset names are the ones the sheet and the components use', () => {
  assert.deepEqual(Object.keys(PRESETS).sort(), ['content', 'layout', 'panel', 'pop', 'quick'])
  assert.deepEqual(Object.keys(SPRING).sort(), ['layout', 'panel', 'pop', 'quick'])
})

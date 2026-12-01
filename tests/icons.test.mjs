import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { ICONS, ICON_NAMES } from '../src/renderer/src/icons/icons.ts'

/**
 * The set is data, so the pen is checked here rather than in every component:
 * one grid, one stroke, currentColor, and nothing that could smuggle in a
 * second visual language.
 */
const TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'])

const UNIVERSAL = [
  'panel',
  'settings',
  'copy',
  'retry',
  'restore',
  'close',
  'attach',
  'send',
  'stop',
  'search',
  'find',
  'folder',
  'folder-plus',
  'file',
  'file-plus',
  'plus',
  'minus',
  'chevron',
  'chevron-left',
  'chevron-right',
  'check',
  'trash',
  'edit',
  'external',
  'export',
  'arrow-left',
  'arrow-right',
  'marker',
  'chat',
  'server',
  'book',
  'library',
  'chart',
  'sliders',
  'gauge',
  'database',
  'sun',
  'moon',
  'monitor'
]

const SIGNATURE = [
  'fork',
  'branch-tree',
  'inherit',
  'note',
  'process',
  'think',
  'move-main',
  'quote'
]

test('the set keeps every promised name', () => {
  for (const name of [...UNIVERSAL, ...SIGNATURE]) {
    assert.ok(ICON_NAMES.includes(name), `missing ${name}`)
  }
  assert.equal(new Set(ICON_NAMES).size, ICON_NAMES.length)
})

test('every icon is inner markup, not a second svg', () => {
  for (const name of ICON_NAMES) {
    const markup = ICONS[name]
    assert.equal(typeof markup, 'string', name)
    assert.ok(markup.length > 0, `${name} is empty`)
    assert.doesNotMatch(markup, /<svg\b/i, `${name} must not carry its own svg`)
    assert.doesNotMatch(markup, /\bviewBox=/i, `${name} must use the shared viewBox`)
    assert.doesNotMatch(markup, /\bclass=|\bstyle=|\bid=/i, `${name} must not carry styling hooks`)
    assert.doesNotMatch(markup, /<title\b|<desc\b/i, `${name} must be labelled by Icon.tsx`)
  }
})

test('the shared pen is not overridden', () => {
  for (const name of ICON_NAMES) {
    const markup = ICONS[name]
    assert.doesNotMatch(markup, /\bstroke-width=/i, `${name} must inherit the 1.6 stroke`)
    assert.doesNotMatch(markup, /\bstroke-linecap=|\bstroke-linejoin=/i, `${name} must inherit caps and joins`)
    for (const match of markup.matchAll(/\bstroke="([^"]*)"/g)) {
      assert.equal(match[1], 'none', `${name} may only turn the stroke off (for a dot or the stop square)`)
    }
    for (const match of markup.matchAll(/\bfill="([^"]*)"/g)) {
      assert.ok(
        match[1] === 'none' || match[1] === 'currentColor',
        `${name} may only fill with currentColor (dots, stop square)`
      )
    }
    assert.doesNotMatch(markup, /#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i, `${name} must not hard-code a colour`)
    assert.doesNotMatch(markup, /<foreignObject|<image|<use\b/i, `${name} must stay a drawing`)
  }
})

test('every element is one of the drawing primitives', () => {
  for (const name of ICON_NAMES) {
    for (const match of ICONS[name].matchAll(/<([a-zA-Z][\w-]*)\b/g)) {
      assert.ok(TAGS.has(match[1]), `${name} uses <${match[1]}>`)
    }
  }
})

const RENDERER = fileURLToPath(new URL('../src/renderer/src', import.meta.url))

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? sourceFiles(path) : [path]
  })
}

test('nothing imports the retired Icons.tsx', () => {
  const callers = sourceFiles(join(RENDERER, '..')).filter((path) =>
    /from\s+['"][^'"]*Icons['"]/.test(readFileSync(path, 'utf8'))
  )
  assert.deepEqual(callers, [])
})

test('no tsx still paints a bare icon glyph', () => {
  const hits = []
  for (const path of sourceFiles(RENDERER).filter((file) => file.endsWith('.tsx'))) {
    const source = readFileSync(path, 'utf8')
    for (const match of source.matchAll(/>\s*[×＋↩✓]\s*</g)) hits.push(`${path}: ${match[0]}`)
  }
  assert.deepEqual(hits, [])
})

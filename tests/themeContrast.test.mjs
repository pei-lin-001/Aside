import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_THEME,
  LAUNCH_BACKGROUND,
  normalizeTheme,
  resolveTheme
} from '../src/shared/theme.ts'

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, '..', 'src/renderer/src/styles.css'), 'utf8')

/** The declarations inside a top-level block, given its exact opening selector. */
function declarations(selector) {
  const start = css.indexOf(`${selector} {`)
  assert.notEqual(start, -1, `styles.css 里没有 ${selector} 块`)
  const open = css.indexOf('{', start)
  let depth = 0
  for (let at = open; at < css.length; at++) {
    if (css[at] === '{') depth++
    else if (css[at] === '}' && --depth === 0) return css.slice(open + 1, at)
  }
  throw new Error(`${selector} 块没有闭合`)
}

/** Only the literal colour tokens; the mixes are checked where they are used. */
function colourTokens(selector) {
  const found = {}
  for (const match of declarations(selector).matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-f]{3,8})\s*;/gi))
    found[match[1]] = match[2]
  return found
}

const THEMES = {
  light: { tokens: colourTokens(':root') },
  dark: { tokens: colourTokens(":root[data-theme='dark']") }
}

for (const [name, theme] of Object.entries(THEMES))
  assert.ok(theme.tokens.paper, `${name} 主题缺少 --paper`)

/** sRGB relative luminance, WCAG 2.x. */
function luminance(hex) {
  const value = hex.replace('#', '')
  const full =
    value.length === 3
      ? value
          .split('')
          .map((digit) => digit + digit)
          .join('')
      : value
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = parseInt(full.slice(at, at + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

const SURFACES = ['paper', 'paper-raise', 'margin']

/** --ink and --ink-2 lead the page, so they must clear AAA body contrast. */
const BODY = ['ink', 'ink-2']
/** Secondary text, marks and category inks: AA for normal text. */
const TEXT = ['ink-3', 'ink-think', 'accent-ink', 'aside-ink', 'danger']
const TONES = ['tone-1', 'tone-2', 'tone-3', 'tone-4', 'tone-5']
/** The note's text inks: the reader's own marks, two themes each. */
const FGS = ['fg-red', 'fg-orange', 'fg-green', 'fg-blue', 'fg-purple', 'fg-gray']

test('两套主题的墨色在三种底色上都达到 WCAG 对比度', () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    const problems = []
    for (const family of [BODY, TEXT, TONES]) {
      for (const token of family) {
        const ink = theme.tokens[token]
        assert.ok(ink, `${name} 主题缺少 --${token}`)
        for (const surface of SURFACES) {
          const ratio = contrast(ink, theme.tokens[surface])
          const min = BODY.includes(token) ? 7 : 4.5
          if (ratio < min)
            problems.push(`--${token} on --${surface}: ${ratio.toFixed(2)}:1 < ${min}:1`)
        }
      }
    }
    assert.deepEqual(problems, [], `${name} 主题的对比度不足`)
  }
})

test('笔记的字色在两套主题的纸面上都达到 WCAG AA', () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    for (const token of FGS) {
      const ink = theme.tokens[token]
      assert.ok(ink, `${name} 主题缺少 --${token}`)
      for (const surface of ['paper', 'paper-raise']) {
        const ratio = contrast(ink, theme.tokens[surface])
        assert.ok(ratio >= 4.5, `${name} 主题 --${token} on --${surface}: ${ratio.toFixed(2)}:1`)
      }
    }
  }
})

test('旁问灰蓝与松烟墨绿作为图形标记在纸上都够清楚', () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    for (const token of ['aside', 'accent']) {
      const ratio = contrast(theme.tokens[token], theme.tokens.paper)
      assert.ok(ratio >= 3, `${name} 主题 --${token} 对 --paper 只有 ${ratio.toFixed(2)}:1`)
    }
  }
})

test('窗口启动色就是两套主题的 --paper', () => {
  for (const [name, theme] of Object.entries(THEMES))
    assert.equal(
      LAUNCH_BACKGROUND[name],
      theme.tokens.paper,
      `${name} 主题的启动底色和 styles.css 的 --paper 不一致`
    )
})

test('外观偏好：旧配置读成跟随系统，系统色只影响跟随系统', () => {
  assert.equal(normalizeTheme(undefined), DEFAULT_THEME)
  assert.equal(normalizeTheme('system'), 'system')
  assert.equal(normalizeTheme('dark'), 'dark')
  assert.equal(normalizeTheme('sepia'), 'system')
  assert.equal(resolveTheme('system', true), 'dark')
  assert.equal(resolveTheme('system', false), 'light')
  assert.equal(resolveTheme('light', true), 'light')
  assert.equal(resolveTheme('dark', false), 'dark')
})

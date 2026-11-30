/**
 * Six palettes for direction C.
 *
 * `node experiments/style-tiles/palettes.mjs` writes `palettes.css` next to
 * this file. The file is committed: the page must open without running node.
 * The script is deterministic — the same table in, the same CSS out.
 *
 * What changes between palettes is only hue and chroma:
 *
 *   - the chrome (canvas, rail, tab bar, bubbles) takes one hue at a very low
 *     chroma, keeping mist's lightness for every role;
 *   - the accent takes its own hue and chroma;
 *   - the aside mark is either mist's rust or one cool replacement;
 *   - ink is the chrome hue at 0.004 chroma, so text harmonises without anyone
 *     seeing a coloured word.
 *
 * Lightness is copied from direction C as it stands, role by role, so the six
 * differ in hue alone and the comparison is fair.
 */

import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))

// ---------------------------------------------------------------------------
// OKLCH <-> sRGB
// ---------------------------------------------------------------------------

const mul = (m, v) => m.map((row) => row.reduce((sum, k, i) => sum + k * v[i], 0))

/** 3x3 inverse by cofactors; the matrices here are well conditioned. */
function inv3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  return [
    [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det]
  ]
}

/** Linear sRGB -> LMS cone response. */
const TO_LMS = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005]
]
/** cube-rooted LMS -> OKLab. */
const TO_LAB = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766]
]
const FROM_LAB = inv3(TO_LAB)
const FROM_LMS = inv3(TO_LMS)

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toGamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
/** cbrt that keeps the sign, as the OKLab transform expects for wide gamuts. */
const cbrt = (v) => Math.sign(v) * Math.abs(v) ** (1 / 3)

/** [r, g, b] 0–255 -> { L, C, h } with h in degrees. */
export function rgbToOklch([r, g, b]) {
  const linear = [r, g, b].map((v) => toLinear(v / 255))
  const lms = mul(TO_LMS, linear).map(cbrt)
  const [L, a, bb] = mul(TO_LAB, lms)
  const C = Math.hypot(a, bb)
  let h = (Math.atan2(bb, a) * 180) / Math.PI
  if (h < 0) h += 360
  return { L, C, h: C < 1e-4 ? NaN : h }
}

/** { L, C, h } -> [r, g, b] 0–255, clamped into gamut. */
export function oklchToRgb({ L, C, h }) {
  const rad = ((Number.isFinite(h) ? h : 0) * Math.PI) / 180
  const lab = [L, C * Math.cos(rad), C * Math.sin(rad)]
  const lms = mul(FROM_LAB, lab).map((v) => v ** 3)
  const linear = mul(FROM_LMS, lms).map((v) => Math.min(1, Math.max(0, v)))
  return linear.map((v) => Math.round(toGamma(v) * 255))
}

const hex = (rgb) => `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`
const fromHex = (value) =>
  [1, 3, 5].map((i) => parseInt(value.replace('#', '').slice(i - 1, i + 1), 16))

/** The mist hex as an OKLCH triple, for reuse of its lightness. */
const lch = (value) => rgbToOklch(fromHex(value))

/** Recolour one mist hex: keep its L, take the palette's hue and a chroma. */
function recolour(value, h, C) {
  const base = lch(value)
  return hex(oklchToRgb({ L: base.L, C: Math.min(C, 0.3), h }))
}

/**
 * A desk field: mist's lightness shifted one step, at the palette's own hue.
 *
 * An achromatic palette (graphite) borrows its accent's hue here, so the
 * desktop behind the glass is a cool grey rather than a pink one — hue 0 at
 * any chroma is red, not "no colour".
 */
function desk(value, h, C, step, fallbackHue) {
  const base = lch(value)
  const hue = C === 0 ? fallbackHue : h
  return hex(oklchToRgb({ L: clamp(base.L + step, 0.05, 0.98), C: clamp(C + 0.016, 0.016, 0.04), h: hue }))
}

/** Same luminance, new chroma ceiling — used for ink, where small is right. */
function inkOf(value, h, C) {
  const base = lch(value)
  return hex(oklchToRgb({ L: base.L, C: Math.min(C, base.C + 1e-4), h }))
}

// ---------------------------------------------------------------------------
// Direction C as it stands — the lightness source and the mist palette itself
// ---------------------------------------------------------------------------

const MIST = {
  light: {
    canvas: '#e7e8ea',
    sheet: '#ffffff',
    sheetInner: '#f4f5f6',
    rail: '#f2f3f4',
    railRaise: '#e5e6e9',
    tabbar: '#f4f5f6',
    asideBg: '#f2f3f4',
    bubble: '#e5e6e9',
    tabActive: '#ffffff',
    ink: '#1a1d1e',
    ink2: '#4a5052',
    ink3: '#5c6264',
    accent: '#33587a',
    accentInk: '#2c4e6d',
    accentWash: '#e2e8ee',
    onAccent: '#ffffff',
    aside: '#9d4b34',
    asideInk: '#8c4530',
    asideWash: '#f2e6e0',
    rule: '#dcdde0',
    shade: '#141720',
    matTint: '#f4f5f6',
    desk1: '#9fb6c2',
    desk2: '#c7bda6',
    desk3: '#8697a3'
  },
  dark: {
    canvas: '#101112',
    sheet: '#1c1f20',
    sheetInner: '#171a1b',
    rail: '#141516',
    railRaise: '#202324',
    tabbar: '#131415',
    asideBg: '#141516',
    bubble: '#202324',
    tabActive: '#232627',
    ink: '#eceeea',
    ink2: '#b4b8b6',
    ink3: '#949896',
    accent: '#a8c6dd',
    accentInk: '#b7d0e2',
    accentWash: '#1d2a34',
    onAccent: '#0c1519',
    aside: '#d68f75',
    asideInk: '#e5a088',
    asideWash: '#392722',
    rule: '#323536',
    shade: '#000000',
    matTint: '#141516',
    desk1: '#27404a',
    desk2: '#3b352c',
    desk3: '#1d323a'
  }
}

// ---------------------------------------------------------------------------
// The six palettes
// ---------------------------------------------------------------------------

/**
 * `frame`  the chrome hue and its (very low) chroma
 * `accent` the light accent as an OKLCH triple
 * `aside`  'rust' keeps mist's mark, or an OKLCH triple for a cool one
 */
const PALETTES = [
  { id: 'mist', name: '雾蓝', frame: { h: 250, C: 0.004 }, keepMist: true },
  {
    id: 'graphite',
    name: '石墨',
    frame: { h: 0, C: 0 },
    // Near-black charcoal: the filled button is the darkest thing on the page,
    // which is what makes it read as the primary action without any hue.
    accent: { L: 0.32, C: 0.012, h: 260 },
    aside: 'rust'
  },
  {
    id: 'indigo',
    name: '靛青',
    frame: { h: 275, C: 0.006 },
    accent: { L: 0.42, C: 0.11, h: 270 },
    aside: 'rust'
  },
  {
    id: 'celadon',
    name: '青瓷',
    frame: { h: 190, C: 0.006 },
    accent: { L: 0.45, C: 0.07, h: 195 },
    aside: 'rust'
  },
  {
    id: 'garnet',
    name: '石榴红',
    frame: { h: 60, C: 0.005 },
    accent: { L: 0.4, C: 0.09, h: 20 },
    // The warm frame would swallow a warm mark, so this one goes cool.
    aside: { L: 0.48, C: 0.07, h: 245 }
  },
  {
    id: 'plum',
    name: '黛紫',
    frame: { h: 300, C: 0.005 },
    accent: { L: 0.4, C: 0.08, h: 320 },
    aside: 'rust'
  }
]

/**
 * The desk behind the glass is the same hue as the chrome, three steps apart in
 * lightness. Rotating the hue instead produced magenta and green fields under a
 * blue-grey window, which reads as a spill rather than a desktop.
 */
const DESK_STEPS = [-0.09, 0.05, -0.04]

/** Shared geometry of the accent family, measured from mist. */
const ACCENT_SHAPE = {
  // accent-ink sits this much darker than accent in light.
  inkDrop: 0.041,
  // the wash is this fraction of the accent's chroma above 0.9 lightness.
  washChroma: 0.25,
  washL: 0.9175,
  // dark: a pale accent at ~0.80, chroma kept below the glow threshold.
  darkL: 0.8,
  darkChromaRatio: 0.87,
  darkChromaMin: 0.02,
  darkChromaMax: 0.07,
  darkInkL: 0.834,
  darkInkChromaRatio: 0.84,
  darkWashL: 0.2578,
  darkWashChromaRatio: 0.46,
  darkOnAccentL: 0.16
}

const ASIDE_SHAPE = {
  inkDrop: 0.045,
  washL: 0.945,
  washChromaRatio: 0.17,
  darkL: 0.78,
  darkChromaRatio: 0.7,
  darkInkL: 0.815,
  darkWashL: 0.28,
  darkWashChromaRatio: 0.36
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

function accentFamily(light, hue) {
  const { L, C } = light
  const darkC = clamp(C * ACCENT_SHAPE.darkChromaRatio, ACCENT_SHAPE.darkChromaMin, ACCENT_SHAPE.darkChromaMax)
  return {
    light: {
      accent: hex(oklchToRgb(light)),
      accentInk: hex(oklchToRgb({ L: clamp(L - ACCENT_SHAPE.inkDrop, 0.15, 0.9), C, h: hue })),
      accentWash: hex(oklchToRgb({ L: ACCENT_SHAPE.washL, C: C * ACCENT_SHAPE.washChroma, h: hue })),
      onAccent: '#ffffff'
    },
    dark: {
      accent: hex(oklchToRgb({ L: ACCENT_SHAPE.darkL, C: darkC, h: hue })),
      accentInk: hex(
        oklchToRgb({ L: ACCENT_SHAPE.darkInkL, C: darkC * ACCENT_SHAPE.darkInkChromaRatio, h: hue })
      ),
      accentWash: hex(
        oklchToRgb({ L: ACCENT_SHAPE.darkWashL, C: C * ACCENT_SHAPE.darkWashChromaRatio, h: hue })
      ),
      onAccent: hex(oklchToRgb({ L: ACCENT_SHAPE.darkOnAccentL, C: darkC * 0.3, h: hue }))
    }
  }
}

function asideFamily(spec) {
  if (spec === 'rust') {
    return {
      light: { aside: MIST.light.aside, asideInk: MIST.light.asideInk, asideWash: MIST.light.asideWash },
      dark: { aside: MIST.dark.aside, asideInk: MIST.dark.asideInk, asideWash: MIST.dark.asideWash }
    }
  }
  const { L, C, h } = spec
  return {
    light: {
      aside: hex(oklchToRgb(spec)),
      asideInk: hex(oklchToRgb({ L: clamp(L - ASIDE_SHAPE.inkDrop, 0.15, 0.9), C, h })),
      asideWash: hex(oklchToRgb({ L: ASIDE_SHAPE.washL, C: C * ASIDE_SHAPE.washChromaRatio, h }))
    },
    dark: {
      aside: hex(oklchToRgb({ L: ASIDE_SHAPE.darkL, C: C * ASIDE_SHAPE.darkChromaRatio, h })),
      asideInk: hex(
        oklchToRgb({ L: ASIDE_SHAPE.darkInkL, C: C * ASIDE_SHAPE.darkChromaRatio, h })
      ),
      asideWash: hex(oklchToRgb({ L: ASIDE_SHAPE.darkWashL, C: C * ASIDE_SHAPE.darkWashChromaRatio, h }))
    }
  }
}

/** One palette's tokens, both themes, from mist's lightness and its own hue. */
function build(palette) {
  if (palette.keepMist) {
    // mist IS the hand-tuned block already in tiles.css; nothing to override.
    return null
  }
  const { h, C } = palette.frame
  const inkC = Math.min(C, 0.004)
  const accent = palette.accent ?? lch(MIST.light.accent)
  const accentHue = accent.h
  const accents = accentFamily({ L: accent.L, C: accent.C, h: accent.h }, accentHue)
  const asides = asideFamily(palette.aside ?? 'rust')

  const L = MIST.light
  const D = MIST.dark

  return {
    light: {
      // The sheet stays pure white in every palette, so the paper never moves.
      sheet: '#ffffff',
      canvas: recolour(L.canvas, h, C),
      sheetInner: recolour(L.sheetInner, h, C),
      rail: recolour(L.rail, h, C),
      railRaise: recolour(L.railRaise, h, C),
      tabbar: recolour(L.tabbar, h, C),
      asideBg: recolour(L.asideBg, h, C),
      bubble: recolour(L.bubble, h, C),
      tabActive: L.tabActive,
      ink: inkOf(L.ink, h, inkC),
      ink2: inkOf(L.ink2, h, inkC),
      ink3: inkOf(L.ink3, h, inkC),
      ...accents.light,
      ...asides.light,
      rule: recolour(L.rule, h, Math.min(C, 0.004)),
      shade: recolour(L.shade, h, Math.max(C, 0.012)),
      matTint: recolour(L.matTint, h, C),
      desk1: desk(L.desk1, h, C, DESK_STEPS[0], accentHue),
      desk2: desk(L.desk2, h, C, DESK_STEPS[1], accentHue),
      desk3: desk(L.desk3, h, C, DESK_STEPS[2], accentHue)
    },
    dark: {
      canvas: recolour(D.canvas, h, C),
      sheet: recolour(D.sheet, h, C),
      sheetInner: recolour(D.sheetInner, h, C),
      rail: recolour(D.rail, h, C),
      railRaise: recolour(D.railRaise, h, C),
      tabbar: recolour(D.tabbar, h, C),
      asideBg: recolour(D.asideBg, h, C),
      bubble: recolour(D.bubble, h, C),
      tabActive: recolour(D.tabActive, h, C),
      ink: inkOf(D.ink, h, inkC),
      ink2: inkOf(D.ink2, h, inkC),
      ink3: inkOf(D.ink3, h, inkC),
      ...accents.dark,
      ...asides.dark,
      rule: recolour(D.rule, h, Math.min(C, 0.004)),
      shade: D.shade,
      matTint: recolour(D.matTint, h, C),
      desk1: desk(D.desk1, h, C, DESK_STEPS[0], accentHue),
      desk2: desk(D.desk2, h, C, DESK_STEPS[1], accentHue),
      desk3: desk(D.desk3, h, C, DESK_STEPS[2], accentHue)
    }
  }
}

// ---------------------------------------------------------------------------
// Emit
// ---------------------------------------------------------------------------

const VAR = {
  canvas: '--canvas',
  sheet: '--sheet',
  sheetInner: '--sheet-inner',
  rail: '--rail',
  railRaise: '--rail-raise',
  tabbar: '--tabbar',
  asideBg: '--aside-bg',
  bubble: '--bubble',
  tabActive: '--tab-active',
  ink: '--ink',
  ink2: '--ink-2',
  ink3: '--ink-3',
  accent: '--accent',
  accentInk: '--accent-ink',
  accentWash: '--accent-wash',
  onAccent: '--on-accent',
  aside: '--aside',
  asideInk: '--aside-ink',
  asideWash: '--aside-wash',
  rule: '--rule',
  shade: '--shade',
  matTint: '--mat-tint',
  desk1: '--desk-1',
  desk2: '--desk-2',
  desk3: '--desk-3'
}

/** One token per line, in a fixed order. `--sheet` is light-fixed at #ffffff. */
function block(palette, theme, tokens) {
  const lines = []
  for (const [key, name] of Object.entries(VAR)) {
    if (key === 'sheet' && theme === 'light') continue
    if (tokens[key] === undefined) continue
    lines.push(`  ${name}: ${tokens[key]};`)
  }
  const hair = tokens.ink
  const alpha = theme === 'light' ? '0.09' : '0.09'
  const rgb = fromHex(hair).join(', ')
  lines.push(`  --hair: rgba(${rgb}, ${alpha});`)
  return `[data-dir='C'][data-pal='${palette.id}'][data-theme='${theme}'] {\n${lines.join('\n')}\n}`
}

function generate() {
  const out = [
    '/*',
    ' * Generated by palettes.mjs — do not edit by hand.',
    ' *',
    ' * Six colourways for direction C. Only hue, chroma and the accent/aside',
    ' * families change; every role keeps the lightness it has in the hand-tuned',
    ' * mist block in tiles.css. Palettes other than mist are emitted here; mist',
    ' * is the base [data-dir="C"] block itself, so its values cannot drift.',
    ' */',
    ''
  ]

  for (const palette of PALETTES) {
    const built = build(palette)
    if (!built) continue
    out.push(`/* ${palette.name} */`)
    out.push(block(palette, 'light', built.light))
    out.push('')
    out.push(block(palette, 'dark', built.dark))
    out.push('')
  }

  // Swatches for the toolbar, in both themes.
  out.push('/* Toolbar swatches: the light accent as a small mark, and its dark twin. */')
  for (const palette of PALETTES) {
    const accent = palette.accent ?? lch(MIST.light.accent)
    const light = palette.keepMist ? MIST.light.accent : hex(oklchToRgb(accent))
    const darkC = clamp(accent.C * ACCENT_SHAPE.darkChromaRatio, ACCENT_SHAPE.darkChromaMin, ACCENT_SHAPE.darkChromaMax)
    const dark = palette.keepMist
      ? MIST.dark.accent
      : hex(oklchToRgb({ L: ACCENT_SHAPE.darkL, C: darkC, h: accent.h }))
    out.push(`[data-pal-swatch='${palette.id}'] { background: ${light}; }`)
    out.push(`[data-theme='dark'] [data-pal-swatch='${palette.id}'] { background: ${dark}; }`)
  }
  out.push('')
  return out.join('\n')
}

// ---------------------------------------------------------------------------
// Self-check: the pairs the page has to keep legible, computed without a browser
// ---------------------------------------------------------------------------

const relLum = (value) => {
  const [r, g, b] = fromHex(value).map((c) => {
    const x = c / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [hi, lo] = [relLum(a), relLum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

function verify() {
  let failures = 0
  const rows = []
  for (const palette of PALETTES) {
    const built = build(palette) ?? MIST
    for (const theme of ['light', 'dark']) {
      const t = built[theme]
      const pairs = [
        ['ink/sheet', t.ink, t.sheet, 7],
        ['ink/canvas', t.ink, t.canvas, 7],
        ['ink/rail', t.ink, t.rail, 7],
        ['ink2/canvas', t.ink2, t.canvas, 4.5],
        ['ink3/canvas', t.ink3, t.canvas, 4.5],
        ['ink3/sheet', t.ink3, t.sheet, 4.5],
        ['accentInk/sheet', t.accentInk, t.sheet, 4.5],
        ['onAccent/accent', t.onAccent, t.accent, 4.5],
        ['asideInk/asideWash', t.asideInk, t.asideWash, 4.5]
      ]
      for (const [name, fg, bg, min] of pairs) {
        const value = contrast(fg, bg)
        if (value < min) failures++
        rows.push({
          palette: palette.id,
          theme,
          pair: name,
          value: value.toFixed(2),
          min,
          ok: value >= min ? '' : 'FAIL'
        })
      }
    }
  }
  console.table(rows.filter((r) => r.ok || process.argv.includes('--all')))
  console.log(failures === 0 ? 'palette self-check: all pairs pass' : `palette self-check: ${failures} failing`)
  return failures
}

// Only the entry module writes files; importing this for its conversions must
// not touch the generated CSS.
const isEntry = process.argv[1] && import.meta.url === `file://${process.argv[1]}`

if (isEntry) {
  if (process.argv.includes('--verify')) {
    process.exitCode = verify() === 0 ? 0 : 1
  } else {
    const css = generate()
    writeFileSync(join(HERE, 'palettes.css'), css)
    const failures = verify()
    console.log(`wrote palettes.css (${css.split('\n').length} lines)`)
    if (failures) process.exitCode = 1
  }
}

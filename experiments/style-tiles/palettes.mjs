/**
 * Five colourways for direction C, built on one off-white ("米白") base.
 *
 * `node experiments/style-tiles/palettes.mjs` writes `palettes.css` next to
 * this file. The file is committed: the page must open without running node.
 * The script is deterministic — the same table in, the same CSS out.
 *
 * The base is one neutral: canvas oklch(0.945), chrome oklch(0.962), sheet
 * oklch(0.988), hue 85, at three chroma steps chosen by the 米白深浅 switch.
 * A palette changes only the accent and the aside mark, and the text ink takes
 * its hue from the accent at a chroma too low to read as colour. The three
 * surfaces are the whole depth model: the desk is deepest, the chrome one step
 * up, the paper the brightest and floating on its shadow.
 *
 * Everything else is derived, so no value can drift from the rules below:
 *
 *   surfaces   the three L values, chroma from the cream step (sheet at half)
 *   accent     the table's light triple; dark is L 0.80 at reduced chroma
 *   washes     a tint at a fixed lightness, chroma a fraction of the accent
 *   ink        the previous C text lightness, the accent's hue, chroma ≤ 0.01
 *   dark       canvas 0.17 / chrome 0.19 / sheet 0.225, chroma scaled down so
 *              the dark never turns brown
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
const fromHex = (value) => [0, 2, 4].map((i) => parseInt(value.slice(1 + i, 3 + i), 16))
const tok = (L, C, h) => hex(oklchToRgb({ L, C, h }))
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/** Mist's text lightness, kept so the reading tone of direction C does not move. */
const INK_L = {
  light: { ink: 0.228, ink2: 0.427, ink3: 0.492 },
  dark: { ink: 0.946, ink2: 0.779, ink3: 0.676 }
}

// ---------------------------------------------------------------------------
// The base: one off-white in three chroma steps
// ---------------------------------------------------------------------------

const HUE = 85

/** 淡 / 中 / 浓 — the amount of cream in the paper. 中 is the default. */
const CREAMS = [
  { id: '1', name: '淡', C: 0.004 },
  { id: '2', name: '中', C: 0.007 },
  { id: '3', name: '浓', C: 0.011 }
]

const SURFACE_L = {
  light: { canvas: 0.945, rail: 0.962, sheet: 0.988 },
  // The dark canvas is specified at chroma 0.004, which is 中 scaled by this
  // ratio; the other steps keep their proportion instead of going brown.
  dark: { canvas: 0.17, rail: 0.19, sheet: 0.225 }
}
const DARK_CHROMA_RATIO = 0.57

/** The five colourways. Only the accent and the aside mark differ. */
const PALETTES = [
  {
    id: 'ink',
    name: '墨',
    // Near-black with a breath of blue: the filled button is the darkest thing
    // on the page, so the primary action reads without colour.
    accent: { L: 0.28, C: 0.012, h: 260 },
    aside: { L: 0.5, C: 0.05, h: 245 }
  },
  {
    id: 'slate',
    name: '石板',
    accent: { L: 0.4, C: 0.045, h: 250 },
    // Grey ochre, kept this quiet on purpose: a warm mark next to a cool
    // accent only works while it stays almost grey.
    aside: { L: 0.52, C: 0.045, h: 75 }
  },
  {
    id: 'pine',
    name: '松烟',
    accent: { L: 0.4, C: 0.04, h: 175 },
    aside: { L: 0.5, C: 0.05, h: 250 }
  },
  {
    id: 'indigo',
    name: '黛蓝',
    accent: { L: 0.38, C: 0.07, h: 265 },
    aside: { L: 0.52, C: 0.04, h: 200 }
  },
  {
    id: 'steel',
    name: '钢青',
    accent: { L: 0.45, C: 0.03, h: 230 },
    aside: { L: 0.5, C: 0.04, h: 300 }
  }
]

// ---------------------------------------------------------------------------
// Derivation rules
// ---------------------------------------------------------------------------

const SHAPE = {
  // The accent family, measured from the old hand-tuned C block.
  accentInkDrop: 0.04,
  accentWashL: 0.925,
  accentWashC: 0.22,
  accentWashCClamp: [0.004, 0.02],
  onAccentL: 0.988,
  onAccentC: 0.003,
  darkAccentL: 0.8,
  darkAccentCRatio: 0.85,
  darkAccentCClamp: [0.008, 0.07],
  darkAccentInkL: 0.842,
  darkAccentInkCRatio: 0.8,
  darkAccentWashL: 0.265,
  darkAccentWashC: 0.4,
  darkAccentWashCClamp: [0.006, 0.03],
  darkOnAccentL: 0.16,

  // The aside mark.
  asideInkDrop: 0.045,
  asideWashL: 0.943,
  asideWashC: 0.16,
  asideWashCClamp: [0.005, 0.018],
  // One step above the dark accent (0.80) so the mark never reads as the
  // accent when both are pale: in dark the two are otherwise the same tone.
  darkAsideL: 0.845,
  darkAsideCRatio: 0.75,
  darkAsideInkL: 0.875,
  darkAsideInkCRatio: 0.7,
  darkAsideWashL: 0.3,
  darkAsideWashC: 0.4,

  // Text: hue from the accent, chroma never above 0.01.
  inkCRatio: 0.12,
  inkCClamp: [0.004, 0.009],
  darkInkCRatio: 0.1,
  darkInkCClamp: [0.003, 0.007],

  // Surfaces that are not the three tiers.
  sheetInnerDrop: 0.02,
  sheetInnerCRatio: 0.6,
  railRaiseL: 0.983,
  darkRailRaiseL: 0.24,
  darkSheetInnerL: 0.205,
  bubbleL: 0.935,
  darkBubbleL: 0.245,

  ruleL: 0.9,
  darkRuleL: 0.3,
  shadeL: 0.2,
  shadeC: 0.014,
  darkShadeL: 0.04,
  darkShadeC: 0.006,

  // The desk behind the glass: the accent's hue at three quiet lightnesses.
  deskL: [0.8, 0.865, 0.735],
  darkDeskL: [0.3, 0.36, 0.24],
  deskCRatio: 0.9,
  deskCClamp: [0.016, 0.05]
}

/** One theme of one palette at one cream step. */
function build(palette, cream, theme) {
  const dark = theme === 'dark'
  const L = SURFACE_L[theme]
  const c = dark ? cream.C * DARK_CHROMA_RATIO : cream.C
  const accent = palette.accent
  const aside = palette.aside
  const accentC = dark
    ? clamp(accent.C * SHAPE.darkAccentCRatio, ...SHAPE.darkAccentCClamp)
    : accent.C
  const asideC = dark ? aside.C * SHAPE.darkAsideCRatio : aside.C
  const inkC = dark
    ? clamp(accent.C * SHAPE.darkInkCRatio, ...SHAPE.darkInkCClamp)
    : clamp(accent.C * SHAPE.inkCRatio, ...SHAPE.inkCClamp)
  const sheetC = c / 2
  const deskC = clamp(accent.C * SHAPE.deskCRatio, ...SHAPE.deskCClamp)

  const ink = dark
    ? {
        ink: tok(INK_L.dark.ink, inkC, accent.h),
        ink2: tok(INK_L.dark.ink2, inkC, accent.h),
        ink3: tok(INK_L.dark.ink3, inkC, accent.h)
      }
    : {
        ink: tok(INK_L.light.ink, inkC, accent.h),
        ink2: tok(INK_L.light.ink2, inkC, accent.h),
        ink3: tok(INK_L.light.ink3, inkC, accent.h)
      }

  const accentFamily = dark
    ? {
        accent: tok(SHAPE.darkAccentL, accentC, accent.h),
        accentInk: tok(SHAPE.darkAccentInkL, accentC * SHAPE.darkAccentInkCRatio, accent.h),
        accentWash: tok(
          SHAPE.darkAccentWashL,
          clamp(accent.C * SHAPE.darkAccentWashC, ...SHAPE.darkAccentWashCClamp),
          accent.h
        ),
        onAccent: tok(SHAPE.darkOnAccentL, accentC * 0.3, accent.h)
      }
    : {
        accent: tok(accent.L, accentC, accent.h),
        accentInk: tok(accent.L - SHAPE.accentInkDrop, accentC, accent.h),
        accentWash: tok(
          SHAPE.accentWashL,
          clamp(accent.C * SHAPE.accentWashC, ...SHAPE.accentWashCClamp),
          accent.h
        ),
        onAccent: tok(SHAPE.onAccentL, SHAPE.onAccentC, HUE)
      }

  const asideFamily = dark
    ? {
        aside: tok(SHAPE.darkAsideL, asideC, aside.h),
        asideInk: tok(SHAPE.darkAsideInkL, asideC * SHAPE.darkAsideInkCRatio, aside.h),
        asideWash: tok(SHAPE.darkAsideWashL, aside.C * SHAPE.darkAsideWashC, aside.h)
      }
    : {
        aside: tok(aside.L, asideC, aside.h),
        asideInk: tok(aside.L - SHAPE.asideInkDrop, asideC, aside.h),
        asideWash: tok(
          SHAPE.asideWashL,
          clamp(aside.C * SHAPE.asideWashC, ...SHAPE.asideWashCClamp),
          aside.h
        )
      }

  const surfaces = dark
    ? {
        canvas: tok(L.canvas, c, HUE),
        rail: tok(L.rail, c, HUE),
        tabbar: tok(L.rail, c, HUE),
        asideBg: tok(L.rail, c, HUE),
        matTint: tok(L.rail, c, HUE),
        sheet: tok(L.sheet, sheetC, HUE),
        sheetInner: tok(SHAPE.darkSheetInnerL, sheetC * SHAPE.sheetInnerCRatio, HUE),
        railRaise: tok(SHAPE.darkRailRaiseL, c, HUE),
        bubble: tok(SHAPE.darkBubbleL, c, HUE),
        // The active tab is a piece of paper lifted out of the bar.
        tabActive: tok(L.sheet, sheetC, HUE)
      }
    : {
        canvas: tok(L.canvas, c, HUE),
        rail: tok(L.rail, c, HUE),
        tabbar: tok(L.rail, c, HUE),
        asideBg: tok(L.rail, c, HUE),
        matTint: tok(L.rail, c, HUE),
        sheet: tok(L.sheet, sheetC, HUE),
        sheetInner: tok(L.sheet - SHAPE.sheetInnerDrop, sheetC * SHAPE.sheetInnerCRatio, HUE),
        railRaise: tok(SHAPE.railRaiseL, sheetC, HUE),
        bubble: tok(SHAPE.bubbleL, c, HUE),
        tabActive: tok(L.sheet, sheetC, HUE)
      }

  const desks = (dark ? SHAPE.darkDeskL : SHAPE.deskL).map((deskL) => tok(deskL, deskC, accent.h))

  return {
    ...surfaces,
    ...ink,
    ...accentFamily,
    ...asideFamily,
    rule: tok(dark ? SHAPE.darkRuleL : SHAPE.ruleL, cream.C, HUE),
    shade: tok(
      dark ? SHAPE.darkShadeL : SHAPE.shadeL,
      dark ? SHAPE.darkShadeC : SHAPE.shadeC,
      accent.h
    ),
    desk1: desks[0],
    desk2: desks[1],
    desk3: desks[2],
    matAlpha: dark ? 0.7 : 0.94,
    hairAlpha: 0.09
  }
}

// ---------------------------------------------------------------------------
// Emit
// ---------------------------------------------------------------------------

const VAR = [
  ['canvas', '--canvas'],
  ['sheet', '--sheet'],
  ['sheetInner', '--sheet-inner'],
  ['rail', '--rail'],
  ['railRaise', '--rail-raise'],
  ['tabbar', '--tabbar'],
  ['asideBg', '--aside-bg'],
  ['bubble', '--bubble'],
  ['tabActive', '--tab-active'],
  ['ink', '--ink'],
  ['ink2', '--ink-2'],
  ['ink3', '--ink-3'],
  ['accent', '--accent'],
  ['accentInk', '--accent-ink'],
  ['accentWash', '--accent-wash'],
  ['onAccent', '--on-accent'],
  ['aside', '--aside'],
  ['asideInk', '--aside-ink'],
  ['asideWash', '--aside-wash'],
  ['rule', '--rule'],
  ['shade', '--shade'],
  ['matTint', '--mat-tint'],
  ['desk1', '--desk-1'],
  ['desk2', '--desk-2'],
  ['desk3', '--desk-3']
]

function block(palette, cream, theme, tokens) {
  const lines = VAR.map(([key, name]) => `  ${name}: ${tokens[key]};`)
  const rgb = fromHex(tokens.ink).join(', ')
  lines.push(`  --hair: rgba(${rgb}, ${tokens.hairAlpha});`)
  lines.push(`  --mat-alpha: ${tokens.matAlpha};`)
  return `[data-dir='C'][data-pal='${palette.id}'][data-cream='${cream.id}'][data-theme='${theme}'] {\n${lines.join('\n')}\n}`
}

function generate() {
  const out = [
    '/*',
    ' * Generated by palettes.mjs — do not edit by hand.',
    ' *',
    ' * Five colourways for direction C on one off-white base. `data-cream` is',
    ' * the 米白深浅 switch (1 淡 / 2 中 / 3 浓); only the neutral surfaces take it,',
    ' * so a palette keeps its accent at every depth. The sheet is the brightest',
    ' * of the three surfaces and floats on the canvas; the chrome sits between.',
    ' */',
    ''
  ]

  for (const palette of PALETTES) {
    out.push(`/* ${palette.name} · ${palette.id} */`)
    for (const cream of CREAMS) {
      for (const theme of ['light', 'dark']) {
        out.push(block(palette, cream, theme, build(palette, cream, theme)))
        out.push('')
      }
    }
  }

  out.push('/* Toolbar swatches: the light accent, and the same accent prepared for dark. */')
  for (const palette of PALETTES) {
    const light = build(palette, CREAMS[1], 'light')
    const dark = build(palette, CREAMS[1], 'dark')
    out.push(`[data-pal-swatch='${palette.id}'] { background: ${light.accent}; }`)
    out.push(`[data-theme='dark'] [data-pal-swatch='${palette.id}'] { background: ${dark.accent}; }`)
  }
  out.push('')
  return out.join('\n')
}

// ---------------------------------------------------------------------------
// Self-check: every pair the page has to keep legible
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

/** OKLab distance — for "the mark and the accent must read as two colours". */
function deltaE(a, b) {
  const lab = (value) => {
    const lch = rgbToOklch(fromHex(value))
    const rad = (lch.h * Math.PI) / 180
    return [lch.L, lch.C * Math.cos(rad), lch.C * Math.sin(rad)]
  }
  const [x, y] = [lab(a), lab(b)]
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}

function verify(verbose) {
  let failures = 0
  const rows = []
  const close = []
  for (const palette of PALETTES) {
    for (const cream of CREAMS) {
      for (const theme of ['light', 'dark']) {
        const t = build(palette, cream, theme)
        const pairs = [
          ['ink/sheet', t.ink, t.sheet, 7],
          ['ink/canvas', t.ink, t.canvas, 7],
          ['ink/rail', t.ink, t.rail, 7],
          ['ink3/tabbar', t.ink3, t.tabbar, 4.5],
          ['ink2/canvas', t.ink2, t.canvas, 4.5],
          ['ink2/sheet', t.ink2, t.sheet, 4.5],
          ['ink3/canvas', t.ink3, t.canvas, 4.5],
          ['ink3/sheet', t.ink3, t.sheet, 4.5],
          ['accentInk/sheet', t.accentInk, t.sheet, 4.5],
          ['accentInk/wash', t.accentInk, t.accentWash, 4.5],
          ['onAccent/accent', t.onAccent, t.accent, 4.5],
          ['asideInk/wash', t.asideInk, t.asideWash, 4.5],
          ['asideInk/sheet', t.asideInk, t.sheet, 4.5],
          ['aside/sheet', t.aside, t.sheet, 3]
        ]
        for (const [name, fg, bg, min] of pairs) {
          const value = contrast(fg, bg)
          if (value < min) failures++
          rows.push({
            palette: palette.id,
            cream: cream.id,
            theme,
            pair: name,
            fg,
            bg,
            value: value.toFixed(2),
            min,
            ok: value >= min ? '' : 'FAIL'
          })
        }
        close.push({
          palette: palette.id,
          theme,
          'accent/aside ΔE': deltaE(t.accent, t.aside).toFixed(2),
          'canvas→rail': contrast(t.canvas, t.rail).toFixed(3),
          'rail→sheet': contrast(t.rail, t.sheet).toFixed(3)
        })
      }
    }
  }
  console.table(verbose ? rows : rows.filter((r) => r.ok))
  console.table(close.filter((row, i) => i % 3 === 0))
  console.log(failures === 0 ? 'palette self-check: all pairs pass' : `palette self-check: ${failures} failing`)
  return failures
}

// Only the entry module writes files; importing this for its conversions must
// not touch the generated CSS.
const isEntry = process.argv[1] && import.meta.url === `file://${process.argv[1]}`

if (isEntry) {
  if (process.argv.includes('--verify')) {
    process.exitCode = verify(process.argv.includes('--all')) === 0 ? 0 : 1
  } else {
    const css = generate()
    writeFileSync(join(HERE, 'palettes.css'), css)
    const failures = verify(process.argv.includes('--all'))
    console.log(`wrote palettes.css (${css.split('\n').length} lines)`)
    if (failures) process.exitCode = 1
  }
}

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BODY_SIZE_PT,
  HEADING_SIZES_PT,
  LATEX_FONTS,
  LAYOUTS,
  LINE_SPACING,
  MARGIN_CM,
  PAGE,
  TEXT_WIDTH_CM,
  TITLE_SIZE_PT,
  TYPST_FONTS,
  lineSpacingTwips,
  resolveLayout
} from '../../src/main/writing/export/layout.ts'
import { STYLE_PRESETS } from '../../src/main/writing/export/word/styles.ts'

// The layout is the one place the four exporters agree on a page. These tests
// pin it to Word's own preset: if a number moves here it has to move there too,
// or the PDF and the .docx stop looking like the same document.

test('page is A4 with 2.5 cm margins', () => {
  assert.deepEqual(PAGE, { widthMm: 210, heightMm: 297 })
  assert.equal(MARGIN_CM, 2.5)
  // The text column the writers size figures and tables against.
  assert.equal(TEXT_WIDTH_CM, 16)
  for (const layout of Object.values(LAYOUTS)) assert.equal(layout.marginCm, 2.5)
})

test('type sizes and spacing match the Word presets exactly', () => {
  assert.equal(BODY_SIZE_PT, 12)
  assert.deepEqual(HEADING_SIZES_PT, [16, 14, 12])
  assert.equal(TITLE_SIZE_PT, 18)
  assert.equal(LINE_SPACING, 1.5)
  for (const [lang, layout] of Object.entries(LAYOUTS)) {
    const word = STYLE_PRESETS[lang]
    assert.equal(layout.bodySizePt, word.bodySizePt, `${lang} body size`)
    assert.deepEqual([...layout.headingSizesPt], word.headingSizesPt, `${lang} heading sizes`)
    assert.equal(layout.titleSizePt, word.titleSizePt, `${lang} title size`)
    assert.equal(layout.lineSpacing, word.lineSpacing, `${lang} line spacing`)
    assert.equal(layout.firstLineIndentChars, word.firstLineIndentChars, `${lang} indent`)
    assert.equal(layout.headingBold, word.headingBold, `${lang} bold headings`)
  }
})

test('fonts are roles: 宋体/黑体 in Chinese, one serif in English', () => {
  assert.deepEqual(LAYOUTS.zh.fonts, { body: 'serif', heading: 'sans' })
  assert.deepEqual(LAYOUTS.en.fonts, { body: 'serif', heading: 'serif' })
  // Every role a layout can name has a name in every format that maps roles.
  for (const layout of Object.values(LAYOUTS)) {
    for (const role of [layout.fonts.body, layout.fonts.heading]) {
      assert.ok(TYPST_FONTS[role]?.length, `typst stack for ${role}`)
      assert.ok(LATEX_FONTS[role]?.latin && LATEX_FONTS[role].cjk, `latex family for ${role}`)
    }
  }
  // The PDF must not name a macOS system font: the bundle cannot ship one.
  const bundled = Object.values(TYPST_FONTS).flat().join(' ')
  assert.doesNotMatch(bundled, /SimSun|SimHei|Songti|Heiti|Times New Roman/)
})

test('page numbers are centred, as Word’s footer has them', () => {
  for (const layout of Object.values(LAYOUTS)) assert.equal(layout.pageNumber, 'center')
})

test('resolveLayout follows the document and refuses a lang override', () => {
  assert.equal(resolveLayout('zh').lang, 'zh')
  assert.equal(resolveLayout('zh', { lang: 'en' }).lang, 'zh')
  // An override that is not about language still applies.
  assert.equal(resolveLayout('en', { bodySizePt: 10 }).bodySizePt, 10)
  assert.equal(resolveLayout('en', { bodySizePt: 10 }).lang, 'en')
})

test('line spacing converts to Word’s 240-per-line unit', () => {
  assert.equal(lineSpacingTwips(1), 240)
  assert.equal(lineSpacingTwips(1.5), 360)
  assert.equal(lineSpacingTwips(2), 480)
})

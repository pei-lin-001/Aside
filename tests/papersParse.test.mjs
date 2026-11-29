import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import {
  buildUnits,
  captionNumber,
  captionParts,
  clean,
  columnGeometry,
  headingLevel,
  isFigureCaption,
  isFigureLabel,
  isReferencesHeading,
  localizedCaptionLabel,
  makeBlockId,
  measureTypography,
  mergeParagraphTexts,
  numberToRoman,
  parseStructure,
  placeReferences,
  romanToNumber,
  shouldMergeParagraph,
  splitAbstract,
  splitIndexTerms,
  splitNumberPrefix
} from '../src/main/papers/parse.ts'

/** The experiment's paper data, read-only: a fixture, never written to. */
const DATA = join(import.meta.dirname, '..', 'experiments', 'paper-translate', 'data')

async function mineruOf(paper) {
  const dir = join(DATA, paper)
  const contentName = (await import('node:fs/promises'))
    .readdir(dir)
    .then((names) => names.find((name) => name.endsWith('_content_list.json')))
  const contentList = JSON.parse(await readFile(join(dir, await contentName), 'utf8'))
  const layout = JSON.parse(await readFile(join(dir, 'layout.json'), 'utf8'))
  return { contentList, layout }
}

test('段落合并：没有句末标点 + 下段小写才合并', () => {
  assert.equal(shouldMergeParagraph('the model is trained on', 'remotely sensed images.'), true)
  assert.equal(shouldMergeParagraph('the model is trained.', 'remotely sensed images.'), false)
  assert.equal(shouldMergeParagraph('the model is trained on', 'Remotely sensed images.'), false)
  assert.equal(shouldMergeParagraph('', 'lowercase.'), false)
  assert.equal(shouldMergeParagraph('not finished [12]', 'and continues.'), true)
  assert.equal(shouldMergeParagraph('not finished. [12]', 'and continues.'), false)
})

test('段落合并：分页/分栏的碎片合成一段', () => {
  const merged = mergeParagraphTexts([
    'The model is trained on',
    'remotely sensed color images and then',
    'transferred to HSI.',
    'A new sentence starts here.'
  ])
  assert.deepEqual(merged, [
    'The model is trained on remotely sensed color images and then transferred to HSI.',
    'A new sentence starts here.'
  ])
})

test('参考文献标题：大写、混合大小写和带编号都识别', () => {
  assert.equal(isReferencesHeading('REFERENCES'), true)
  assert.equal(isReferencesHeading('References'), true)
  assert.equal(isReferencesHeading('VI. REFERENCES'), true)
  assert.equal(isReferencesHeading('Related Work'), false)
  assert.equal(isReferencesHeading('Reference'), true)
})

test('摘要与关键词标签拆开，正文不丢', () => {
  assert.deepEqual(splitAbstract('Abstract— This paper studies HSI.'), {
    label: 'Abstract',
    body: 'This paper studies HSI.'
  })
  assert.equal(splitIndexTerms('Index Terms— Blind SR, HSI.'), 'Blind SR, HSI.')
})

test('标题编号：罗马数字与字母层级', () => {
  assert.equal(headingLevel('I. INTRODUCTION'), 1)
  assert.equal(headingLevel('IV. EXPERIMENTS'), 1)
  assert.equal(headingLevel('A. Supervised Learning'), 2)
  assert.equal(headingLevel('C. Unsupervised Scheme'), 2)
  assert.deepEqual(splitNumberPrefix('A. Problem Formulation'), {
    prefix: 'A.',
    rest: 'Problem Formulation'
  })
})

test('表格/图编号：罗马数字与阿拉伯数字都能读', () => {
  assert.equal(romanToNumber('XIV'), 14)
  assert.equal(numberToRoman(14), 'XIV')
  assert.equal(captionNumber('TABLE III DETAILS', 'table'), 3)
  assert.equal(captionNumber('Table 12: Results', 'table'), 12)
  assert.equal(captionNumber('Fig. 7. Results', 'figure'), 7)
  assert.equal(captionNumber('Figure 9: Results', 'figure'), 9)
})

test('图题/表题编号：编号留在外面，只把正文送给模型', () => {
  assert.deepEqual(captionParts('Fig. 3. Results.', 'figure'), { label: 'Fig. 3.', body: 'Results.' })
  assert.deepEqual(captionParts('TABLE II RESULTS', 'table'), { label: 'TABLE II', body: 'RESULTS' })
  assert.equal(localizedCaptionLabel('Fig. 4.'), '图 4.')
  assert.equal(localizedCaptionLabel('TABLE II'), '表 II')
})

test('块 id：块序号 + 原文哈希，同一段原文重新解析仍得到同一个 id', () => {
  const a = makeBlockId(3, 'The model is trained on HSI.')
  assert.equal(a, makeBlockId(3, 'The model is trained on HSI.'))
  assert.notEqual(a, makeBlockId(3, 'The model is trained on RGB.'))
  assert.match(a, /^b003-[a-f0-9]{8}$/)
})

test('图内标签：只有贴着图、单行、不成句的短字才算', () => {
  const lineBox = 10
  const figures = [{ src: 'a.jpg', box: [300, 100, 500, 300] }]
  // A legend row under the figure, and text inside the figure.
  assert.equal(isFigureLabel('ERCSR', [330, 300, 380, 310], figures, lineBox), true)
  assert.equal(isFigureLabel('Ours', [430, 300, 460, 311], figures, lineBox), true)
  assert.equal(isFigureLabel('k', [310, 200, 330, 210], figures, lineBox), true)
  // Real running text: too far away, a sentence, beside the figure or two lines.
  assert.equal(isFigureLabel('approximated as', [330, 340, 420, 350], figures, lineBox), false)
  assert.equal(
    isFigureLabel('This paragraph is a sentence.', [330, 300, 480, 310], figures, lineBox),
    false
  )
  assert.equal(isFigureLabel('ERCSR', [600, 300, 650, 310], figures, lineBox), false)
  assert.equal(isFigureLabel('ERCSR', [330, 300, 480, 330], figures, lineBox), false)
  assert.equal(isFigureLabel('ERCSR', [330, 300, 380, 310], [], lineBox), false)
})

test('版面几何：两栏、栏间距与页边距从 layout 里量出来', () => {
  const pageSize = [612, 792]
  const text = (x0, x1) => ({ type: 'text', bbox: [x0, 100, x1, 200] })
  const layout = {
    pdf_info: [
      {
        page_size: pageSize,
        para_blocks: [text(45, 290), text(300, 566), text(45, 290), text(300, 566)]
      }
    ]
  }
  const geometry = columnGeometry(layout, pageSize)
  assert.equal(geometry.columns, 2)
  assert.equal(geometry.pageWidth, 612)
  // The column box is the page minus both margins and the ±10pt gap.
  assert.equal(geometry.wideThreshold, ((612 - 45 - 46 - 10) / 2) * 1.15)
  assert.ok(measureTypography(layout).lineBox > 0)
})

test('liang2023 解析结构：标题、摘要、层级、图表、参考文献和脚注', { skip: !existsSync(join(DATA, 'liang2023')) }, async () => {
  const { contentList, layout } = await mineruOf('liang2023')
  const { doc, units } = parseStructure({ paperId: 'abcdef0123456789', contentList, layout })
  assert.match(doc.front.title, /^Blind Super-Resolution/)
  assert.equal(doc.front.authors.length, 1)
  assert.match(doc.front.abstract, /^Hyperspectral image/)
  assert.match(doc.front.indexTerms, /^Blind super-resolution/)
  const headings = doc.blocks.filter((block) => block.kind === 'heading')
  assert.ok(
    headings.some((block) => block.label === 'I.' && block.source === 'INTRODUCTION' && block.level === 1)
  )
  assert.ok(headings.some((block) => block.level === 2 && block.source === 'Supervised Nonblind Single HSI Super-Resolution'))
  assert.ok(headings.some((block) => block.label === 'III.' && block.level === 1))
  const figures = doc.blocks.filter((block) => block.kind === 'figure')
  const tables = doc.blocks.filter((block) => block.kind === 'table')
  assert.deepEqual(figures.map((figure) => figure.number).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.deepEqual(tables.map((table) => table.number), [1, 2, 3, 4, 5, 6, 7])
  assert.match(tables[3].caption, /^TABLE IV /)
  assert.equal(doc.blocks.filter((block) => block.kind === 'formula').length, 8)
  assert.equal(doc.blocks.find((block) => block.kind === 'references').entries.length, 53)
  assert.equal(doc.blocks.filter((block) => block.kind === 'footnote').length, 4)
  // A figure's own legend row hangs under the figure instead of running as text.
  const labelled = figures.filter((figure) => figure.labels?.length)
  assert.deepEqual(labelled.flatMap((figure) => figure.labels.map((label) => label.text)), [
    'ERCSR',
    'Bi-3DQRNN',
    'DLGNN',
    'Ours'
  ])
  // Every unit the translator sees is a block that exists, or front matter.
  const ids = new Set(doc.blocks.map((block) => block.id))
  assert.ok(
    units.every((unit) => !unit.blockId || unit.blockId.startsWith('front:') || ids.has(unit.blockId))
  )
  assert.ok(units.every((unit) => !doc.blocks.some((block) => block.kind === 'footnote' && block.source === unit.source)))
})

test('eigensr2025 解析结构：标题、摘要、两级标题、图表和参考文献', { skip: !existsSync(join(DATA, 'eigensr2025')) }, async () => {
  const { contentList, layout } = await mineruOf('eigensr2025')
  const { doc } = parseStructure({ paperId: '0123456789abcdef', contentList, layout })
  assert.match(doc.front.title, /^EigenSR/)
  assert.equal(doc.front.authors.length, 2)
  assert.match(doc.front.abstract, /^Single hyperspectral image/)
  assert.equal(doc.front.meta[0].startsWith('Code —'), true)
  const headings = doc.blocks.filter((block) => block.kind === 'heading')
  assert.ok(headings.some((block) => block.source === 'Methodology' && block.level === 1))
  assert.ok(headings.some((block) => block.source === 'Problem Formulation' && block.level === 2))
  assert.equal(doc.blocks.filter((block) => block.kind === 'figure').length, 6)
  assert.equal(doc.blocks.filter((block) => block.kind === 'table').length, 5)
  assert.equal(doc.blocks.filter((block) => block.kind === 'formula').length, 5)
  assert.equal(doc.blocks.find((block) => block.kind === 'references').entries.length, 54)
  assert.equal(doc.blocks.filter((block) => block.kind === 'footnote').length, 6)
})

test('图表被搬到第一次提到它的段落后面，没提到的留在原位', () => {
  const text = (source) => ({ type: 'text', source, sectionPath: [], pageIdx: 0 })
  const figure = { type: 'figure', pageIdx: 0, bbox: null, panels: [{ src: 'a.jpg', label: '' }], caption: 'Fig. 1. A plot.', panelLabels: [], order: 1, number: 1, wide: false }
  const moved = placeReferences([text('The first paragraph.'), figure, text('As Fig. 1 shows, ...')])
  assert.deepEqual(
    moved.map((item) => item.type === 'text' ? item.source : item.type),
    ['The first paragraph.', 'As Fig. 1 shows, ...', 'figure']
  )
})

test('解析：没有正文内容就明确失败，不产出空文档', () => {
  assert.throws(() => parseStructure({ paperId: 'abcdef0123456789', contentList: [], layout: {} }), /没有返回正文内容/)
  assert.equal(isFigureCaption('Fig. 2. Results'), true)
  assert.equal(clean('  a\n b  '), 'a b')
})

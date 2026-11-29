import assert from 'node:assert/strict'
import test from 'node:test'

import {
  attachFigureLabels,
  captionNumber,
  headingLevel,
  isFigureLabel,
  isReferencesHeading,
  mergeParagraphTexts,
  numberToRoman,
  romanToNumber,
  shouldMergeParagraph,
  splitAbstract,
  splitIndexTerms,
  splitNumberPrefix
} from '../src/parse.mjs'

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

import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parsePaper } from '../src/parse.mjs'
import { buildTranslationUnits } from '../src/translate.mjs'

const liangDir = fileURLToPath(new URL('../data/liang2023', import.meta.url))
const eigenDir = fileURLToPath(new URL('../data/eigensr2025', import.meta.url))

test('liang2023 解析结构：标题、摘要、层级、图表、参考文献和脚注', { skip: !existsSync(liangDir) }, async () => {
  const paper = await parsePaper(liangDir, 'liang2023')
  assert.match(paper.title, /^Blind Super-Resolution/)
  assert.equal(paper.authors.length, 1)
  assert.match(paper.abstract, /^Hyperspectral image/)
  assert.match(paper.indexTerms, /^Blind super-resolution/)
  assert.equal(paper.body.some((block) => block.type === 'heading' && /abstract/i.test(block.source)), false)
  const headings = paper.body.filter((block) => block.type === 'heading')
  assert.ok(headings.some((block) => block.source === 'I. INTRODUCTION' && block.level === 1))
  assert.ok(headings.some((block) => block.source === 'A. Supervised Nonblind Single HSI Super-Resolution' && block.level === 2))
  assert.ok(headings.some((block) => block.source === 'III. TSBSR FRAMEWORK' && block.level === 1))
  const figures = paper.body.filter((block) => block.type === 'figure')
  const tables = paper.body.filter((block) => block.type === 'table')
  assert.deepEqual(figures.map((figure) => figure.number).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.deepEqual(tables.map((table) => table.number), [1, 2, 3, 4, 5, 6, 7])
  assert.match(tables[3].caption, /^TABLE IV /)
  assert.equal(paper.body.filter((block) => block.type === 'equation').length, 8)
  assert.equal(paper.body.find((block) => block.type === 'references').entries.length, 53)
  assert.equal(paper.footnotes.length, 4)
  assert.equal(paper.typography.bodySize, 10)
  assert.equal(paper.typography.linePitch, 12)
  assert.equal(paper.geometry.gap, 6)
  assert.equal(paper.geometry.marginLeft, 45)
  assert.equal(paper.geometry.marginRight, 47)
  const units = buildTranslationUnits(paper)
  assert.equal(units.some((unit) => paper.footnotes.includes(unit.body)), false)
  assert.ok(units.some((unit) => unit.id === 'heading:0' && unit.label === 'I.' && unit.body === 'INTRODUCTION'))
})

test('eigensr2025 解析结构：标题、摘要、两级标题、图表和参考文献', { skip: !existsSync(eigenDir) }, async () => {
  const paper = await parsePaper(eigenDir, 'eigensr2025')
  assert.match(paper.title, /^EigenSR/)
  assert.equal(paper.authors.length, 2)
  assert.match(paper.abstract, /^Single hyperspectral image/)
  assert.equal(paper.meta[0].startsWith('Code —'), true)
  const headings = paper.body.filter((block) => block.type === 'heading')
  assert.ok(headings.some((block) => block.source === 'Methodology' && block.level === 1))
  assert.ok(headings.some((block) => block.source === 'Problem Formulation' && block.level === 2))
  assert.equal(paper.body.filter((block) => block.type === 'figure').length, 6)
  assert.equal(paper.body.filter((block) => block.type === 'table').length, 5)
  assert.equal(paper.body.filter((block) => block.type === 'equation').length, 5)
  assert.equal(paper.body.find((block) => block.type === 'references').entries.length, 54)
  assert.equal(paper.footnotes.length, 6)
  assert.equal(paper.typography.bodySize, 10)
  assert.equal(paper.typography.linePitch, 11)
  assert.equal(paper.geometry.gap, 21)
  assert.equal(paper.geometry.marginLeft, 50)
  assert.equal(paper.geometry.marginRight, 52)
})

test('图内标签：只有贴着图、单行、不成句的短字才算', () => {
  const lineBox = 10
  const figures = [[300, 100, 500, 300]]
  // A legend row under the figure, and text inside the figure.
  assert.equal(isFigureLabel('ERCSR', [330, 300, 380, 310], figures, lineBox), true)
  assert.equal(isFigureLabel('Ours', [430, 300, 460, 311], figures, lineBox), true)
  assert.equal(isFigureLabel('k', [310, 200, 330, 210], figures, lineBox), true)
  // Real running text: too far away, a sentence, beside the figure or two lines.
  assert.equal(isFigureLabel('approximated as', [330, 340, 420, 350], figures, lineBox), false)
  assert.equal(isFigureLabel('This paragraph is a sentence.', [330, 300, 480, 310], figures, lineBox), false)
  assert.equal(isFigureLabel('ERCSR', [600, 300, 650, 310], figures, lineBox), false)
  assert.equal(isFigureLabel('ERCSR', [330, 300, 480, 330], figures, lineBox), false)
  assert.equal(isFigureLabel('ERCSR', [330, 300, 380, 310], [], lineBox), false)
})

test('liang2023：图例行被标成图内标签，正文一段不动', { skip: !existsSync(liangDir) }, async () => {
  const paper = await parsePaper(liangDir, 'liang2023')
  const labels = paper.body.filter((block) => block.figureLabel)
  assert.deepEqual(labels.map((block) => block.source), ['ERCSR', 'Bi-3DQRNN', 'DLGNN', 'Ours'])
  assert.ok(labels.every((block) => block.type === 'text' && block.pageIdx === 10))
  // The paragraphs on both sides of the legend are still there.
  assert.ok(paper.body.some((block) => block.type === 'text' && block.source.startsWith('The testing data is from Pavia University')))
  assert.ok(paper.body.some((block) => block.type === 'text' && block.source.startsWith('In Fig. 7, we show the reconstruction results')))
})

test('eigensr2025：没有图内标签混进正文', { skip: !existsSync(eigenDir) }, async () => {
  const paper = await parsePaper(eigenDir, 'eigensr2025')
  assert.equal(paper.body.filter((block) => block.figureLabel).length, 0)
})

test('图内标签挂到所属图上：位置按图的宽度换成百分比，找不到图就不丢', () => {
  const figure = { type: 'figure', pageIdx: 3, bbox: [400, 100, 800, 300], panels: [{ src: 'images/a.jpg', label: '' }], caption: '' }
  const other = { type: 'figure', pageIdx: 3, bbox: [40, 100, 380, 300], panels: [{ src: 'images/b.jpg', label: '' }], caption: '' }
  const paper = {
    body: [
      { type: 'text', source: 'Before.', sectionPath: [] },
      { type: 'text', source: 'Ours', sectionPath: [], pageIdx: 3, figureLabel: { src: 'images/a.jpg', box: [560, 300, 600, 312] } },
      { type: 'text', source: 'ERCSR', sectionPath: [], pageIdx: 3, figureLabel: { src: 'images/a.jpg', box: [420, 300, 470, 312] } },
      figure,
      other,
      { type: 'text', source: 'Orphan', sectionPath: [], pageIdx: 3, figureLabel: { src: 'images/missing.jpg', box: [700, 300, 760, 312] } }
    ]
  }
  attachFigureLabels(paper)
  assert.deepEqual(paper.body.map((block) => block.source ?? block.type), ['Before.', 'figure', 'figure', 'Orphan'])
  // Left to right, not the order the blocks arrived in; percent of the figure width.
  assert.deepEqual(figure.labels, [{ text: 'ERCSR', x: 11.3 }, { text: 'Ours', x: 45 }])
  // The row's line box (12/1000 of the page height) as a share of the figure
  // width (400/1000 of the page width), over the 1.2 leading: 3.24 cqw.
  assert.equal(figure.labelSize, 3.24)
  assert.equal(other.labels, undefined)
})

test('标签挤在一起时，字号只缩到不重叠为止', () => {
  const figure = { type: 'figure', pageIdx: 1, bbox: [100, 100, 500, 300], panels: [{ src: 'images/a.jpg', label: '' }], caption: '' }
  const label = (text, box) => ({ type: 'text', source: text, sectionPath: [], pageIdx: 1, figureLabel: { src: 'images/a.jpg', box } })
  const paper = {
    pageSize: [612, 792],
    body: [figure, label('ABCDEFGHIJ', [180, 300, 280, 312]), label('ABCDEFGHIJ', [260, 300, 360, 312])]
  }
  attachFigureLabels(paper)
  // A 20 cqw gap for two ten-letter labels.
  assert.deepEqual(figure.labels.map((label) => label.x), [32.5, 52.5])
  assert.ok(figure.labelSize < 3.24)
  assert.ok(figure.labelSize > 3.24 * 0.8, 'shrinks no further than the overlap needs')
})

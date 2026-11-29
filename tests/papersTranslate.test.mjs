import assert from 'node:assert/strict'
import test from 'node:test'

import { cacheKey } from '../src/main/papers/cache.ts'
import {
  annotateGlossary,
  normalizeHeadingTranslation,
  normalizeTranslatedUnits,
  stripEnglishParentheticals,
  stripLeadingLabel,
  stripLeadingSectionHeading,
  stripTermAnnotations
} from '../src/main/papers/normalize.ts'
import {
  buildGlossaryMessages,
  buildTranslationMessages,
  formatGlossary,
  glossarySource,
  parseGlossary,
  relevantGlossary
} from '../src/main/papers/prompt.ts'
import { protectText, restoreText, validatePlaceholders } from '../src/main/papers/protect.ts'
import { sanitizeTranslation, localizedCaptionLabel } from '../src/main/papers/translateText.ts'
import { headerTranslation, replaceFirstRow, shouldTranslateHeader, tableHeaderTexts } from '../src/main/papers/tables.ts'

const glossary = [
  { term: 'Hyperspectral Image', zh: '高光谱图像', abbr: 'HSI' },
  { term: 'Super-Resolution', zh: '超分辨率', abbr: 'SR' },
  { term: 'Nonnegative Matrix Factorization', zh: '非负矩阵分解', abbr: 'NMF' },
  { term: 'Pseudo-HR HSI', zh: '伪高分辨率高光谱图像', abbr: '' },
  { term: 'TSBSR Framework', zh: 'TSBSR框架', abbr: 'TSBSR' }
]

const doc = {
  paperId: 'abcdef0123456789',
  front: {
    title: 'A Test Paper',
    authors: [],
    abstract: 'This abstract defines hyperspectral image (HSI) super-resolution.',
    abstractLabel: 'Abstract',
    indexTerms: 'HSI, super-resolution',
    meta: []
  },
  blocks: [
    { kind: 'heading', id: 'b000', order: 0, source: 'INTRODUCTION', label: 'I.', level: 1 },
    {
      kind: 'paragraph',
      id: 'b001',
      order: 1,
      source: 'The first introduction paragraph.',
      sectionPath: ['INTRODUCTION']
    },
    {
      kind: 'paragraph',
      id: 'b002',
      order: 2,
      source: 'A second paragraph.',
      sectionPath: ['INTRODUCTION']
    },
    {
      kind: 'heading',
      id: 'b003',
      order: 3,
      source: 'Method',
      label: 'A.',
      level: 2
    },
    {
      kind: 'paragraph',
      id: 'b004',
      order: 4,
      source: 'The method starts here.',
      sectionPath: ['INTRODUCTION', 'Method']
    }
  ],
  pageSize: [612, 792],
  columns: 2
}

// --- protect --------------------------------------------------------------

test('占位符：行内公式里的方括号不会被当成引用', () => {
  const result = protectText('Let $[a,b] \\in \\mathbb{R}$ and see [12], [3, 5], [7]–[9].')
  assert.equal(result.tokens.filter((token) => token.type === 'math').length, 1)
  assert.equal(result.tokens.filter((token) => token.type === 'citation').length, 3)
  assert.match(result.text, /⟦M1⟧/)
  assert.match(result.text, /⟦C1⟧/)
  assert.doesNotMatch(result.text, /\$[a,b]/)
})

test('占位符：恢复后公式和引用原样回来', () => {
  const result = protectText('See $x_[1]$ and [12].')
  assert.equal(restoreText(result.text, result.tokens), 'See $x_[1]$ and [12].')
})

test('占位符：缺一个、重复、出现未知占位符都不通过', () => {
  const result = protectText('$x$ [12]')
  const good = result.text
  assert.equal(validatePlaceholders(good, result.tokens).ok, true)
  const missing = validatePlaceholders(good.replace('⟦C1⟧', ''), result.tokens)
  assert.equal(missing.ok, false)
  assert.deepEqual(missing.missing, ['⟦C1⟧'])
  const duplicated = validatePlaceholders(`${good} ⟦M1⟧`, result.tokens)
  assert.equal(duplicated.ok, false)
  assert.deepEqual(duplicated.duplicated, ['⟦M1⟧'])
  const unexpected = validatePlaceholders(`${good} ⟦M9⟧`, result.tokens)
  assert.equal(unexpected.ok, false)
  assert.deepEqual(unexpected.unexpected, ['⟦M9⟧'])
})

test('占位符：区间引用保持一个整体', () => {
  const result = protectText('compare [7]–[9] with [12].')
  assert.equal(result.tokens.length, 2)
  assert.equal(result.tokens[0].value, '[7]–[9]')
})

// --- normalize ------------------------------------------------------------

test('术语注音：全角/半角括号都剥离，非术语括号保留', () => {
  const text =
    '高光谱图像（Hyperspectral Image, HSI）和超分辨率(Super-Resolution, SR)，以及 HSI（Pseudo-HR HSI）与（即 SSPSR）。'
  const stripped = stripTermAnnotations(text, glossary)
  assert.equal(stripped, '高光谱图像和超分辨率，以及 HSI与（即 SSPSR）。')
})

test('术语注音：全篇只在第一个正文位置加一次', () => {
  const items = [
    { id: 'title', kind: 'title', text: '高光谱图像（Hyperspectral Image, HSI）' },
    { id: 'heading', kind: 'heading', text: '超分辨率（Super-Resolution, SR）' },
    {
      id: 'abstract',
      kind: 'abstract',
      text: '高光谱图像（Hyperspectral Image, HSI）与超分辨率（Super-Resolution, SR）。'
    },
    { id: 'p1', kind: 'paragraph', text: '高光谱图像（Hyperspectral Image, HSI）再次出现。' }
  ]
  const out = annotateGlossary(items, glossary)
  assert.equal(out[0].text, '高光谱图像')
  assert.equal(out[1].text, '超分辨率')
  assert.equal(
    out[2].text,
    '高光谱图像（Hyperspectral Image, HSI）与超分辨率（Super-Resolution, SR）。'
  )
  assert.equal(out[3].text, '高光谱图像再次出现。')
})

test('术语注音：正文第一次出现才插入；标题与标题行不插入', () => {
  const out = annotateGlossary(
    [
      { id: 'title', kind: 'title', text: '高光谱图像' },
      { id: 'heading', kind: 'heading', text: '超分辨率' },
      { id: 'p1', kind: 'paragraph', text: '这里谈高光谱图像。' },
      { id: 'p2', kind: 'paragraph', text: '高光谱图像再次出现。' }
    ],
    glossary
  )
  assert.equal(out[0].text, '高光谱图像')
  assert.equal(out[1].text, '超分辨率')
  assert.equal(out[2].text, '这里谈高光谱图像（Hyperspectral Image, HSI）。')
  assert.equal(out[3].text, '高光谱图像再次出现。')
})

test('术语注音：长词优先，短词不会插进长词内部', () => {
  const out = annotateGlossary(
    [{ id: 'p', kind: 'paragraph', text: '伪高分辨率高光谱图像随后变成高光谱图像。' }],
    glossary
  )
  assert.equal(
    out[0].text,
    '伪高分辨率高光谱图像（Pseudo-HR HSI）随后变成高光谱图像（Hyperspectral Image, HSI）。'
  )
  const negated = annotateGlossary(
    [{ id: 'p', kind: 'paragraph', text: '非盲超分辨率先出现，之后才是盲超分辨率。' }],
    [{ term: 'Blind Super-Resolution', zh: '盲超分辨率', abbr: '' }]
  )
  assert.equal(negated[0].text, '非盲超分辨率先出现，之后才是盲超分辨率（Blind Super-Resolution）。')
})

test('标题编号、摘要与关键词标签只保留一份', () => {
  assert.equal(normalizeHeadingTranslation('III. TSBSR框架', 'III.'), 'TSBSR框架')
  assert.equal(normalizeHeadingTranslation('A. 方法', 'A.'), '方法')
  assert.equal(normalizeHeadingTranslation('方法', 'A.'), '方法')
  assert.equal(stripLeadingSectionHeading('I. 引言\n\n遥感图像。', 'I. 引言', '引言'), '遥感图像。')
  assert.equal(stripLeadingSectionHeading('引言 遥感图像。', 'I. 引言', '引言'), '遥感图像。')
  assert.equal(stripLeadingLabel('摘要\n\n高光谱图像。', '摘要'), '高光谱图像。')
  assert.equal(stripLeadingLabel('关键词——高光谱图像。', '关键词'), '高光谱图像。')
  assert.equal(stripEnglishParentheticals('C. 无监督方案（Unsupervised Scheme）'), 'C. 无监督方案')
  assert.equal(stripEnglishParentheticals('标题（TSBSR）'), '标题')
  assert.equal(stripEnglishParentheticals('标题（中文说明）'), '标题（中文说明）')
})

test('normalizeTranslatedUnits 组合清理：题号、摘要、正文串标题、注音', () => {
  const units = [
    { id: 'h', kind: 'heading', label: 'III.', raw: 'III. TSBSR框架（TSBSR Framework, TSBSR）' },
    { id: 'a', kind: 'abstract', label: '', raw: '摘要\n\n高光谱图像（Hyperspectral Image, HSI）研究。' },
    { id: 'p', kind: 'paragraph', label: '', raw: 'III. TSBSR框架\n\n高光谱图像（Hyperspectral Image, HSI）方法。' }
  ]
  const out = normalizeTranslatedUnits(units, glossary)
  assert.equal(out[0].normalized, 'TSBSR框架')
  assert.equal(out[1].normalized, '高光谱图像（Hyperspectral Image, HSI）研究。')
  assert.equal(out[2].normalized, '高光谱图像方法。')
})

// --- prompt ---------------------------------------------------------------

test('glossary 提示包含标题、摘要、小节名和每节第一段，而不是全文', () => {
  const source = glossarySource(doc)
  assert.match(source, /A Test Paper/)
  assert.match(source, /This abstract defines/)
  assert.match(source, /INTRODUCTION/)
  assert.match(source, /The first introduction paragraph\./)
  assert.match(source, /The method starts here\./)
  assert.doesNotMatch(source, /A second paragraph\./)
  const messages = buildGlossaryMessages(doc)
  assert.match(messages[1].content, /TASK: GLOSSARY/)
  assert.match(messages[1].content, /JSON array/)
})

test('翻译提示包含术语表、章节路径、上一段和源文本', () => {
  const messages = buildTranslationMessages({
    source: 'The second paragraph studies HSI.',
    glossary: [
      { term: 'HSI', zh: '高光谱图像', abbr: 'HSI' },
      { term: 'graph', zh: '图', abbr: '' }
    ],
    sectionPath: ['INTRODUCTION'],
    previous: 'The first paragraph.',
    strict: true
  })
  const user = messages[1].content
  assert.match(user, /HSI → 高光谱图像, HSI/)
  assert.doesNotMatch(user, /graph → 图/)
  assert.match(user, /INTRODUCTION/)
  assert.match(user, /The first paragraph\./)
  assert.match(user, /<<<SOURCE>>>\nThe second paragraph studies HSI\.\n<<<END>>>/)
  assert.match(messages[0].content, /Never add parenthetical English/)
  assert.match(messages[0].content, /abbreviation/)
  assert.match(user, /previous attempt/)
  assert.match(user.trim(), /code fences\.$/)
})

test('glossary JSON 与竖线表都能解析', () => {
  assert.deepEqual(parseGlossary('[{"term":"HSI","zh":"高光谱图像","abbr":"HSI"}]'), [
    { term: 'HSI', zh: '高光谱图像', abbr: 'HSI' }
  ])
  assert.deepEqual(parseGlossary('HSI | 高光谱图像 | HSI\nSR | 超分辨率'), [
    { term: 'HSI', zh: '高光谱图像', abbr: 'HSI' },
    { term: 'SR', zh: '超分辨率', abbr: '' }
  ])
})

test('术语表只保留当前段落出现的词，并有上限', () => {
  const terms = [
    { term: 'HSI', zh: '高光谱图像', abbr: '' },
    { term: 'blind super-resolution', zh: '盲超分辨率', abbr: '' },
    { term: 'graph', zh: '图', abbr: '' }
  ]
  const selected = relevantGlossary(terms, 'Blind super-resolution on an HSI.')
  assert.deepEqual(selected.map((entry) => entry.term), ['blind super-resolution', 'HSI'])
  const many = Array.from({ length: 20 }, (_, index) => ({
    term: `term${index}`,
    zh: `${index}`,
    abbr: ''
  }))
  assert.equal(relevantGlossary(many, many.map((entry) => entry.term).join(' ')).length, 12)
  assert.equal(formatGlossary([]), '(no glossary)')
})

test('cache key：同内容相同，源/上下文/模型变化后不同', () => {
  const base = {
    source: 'A paragraph.',
    context: 'Previous.',
    sectionPath: ['I'],
    glossary: 'HSI → 高光谱',
    model: 'mock'
  }
  assert.equal(cacheKey(base), cacheKey({ ...base }))
  assert.notEqual(cacheKey(base), cacheKey({ ...base, source: 'Another paragraph.' }))
  assert.notEqual(cacheKey(base), cacheKey({ ...base, context: 'Other.' }))
  assert.notEqual(cacheKey(base), cacheKey({ ...base, model: 'openai:test' }))
})

// --- tables, captions, cleanup -------------------------------------------

test('表头：已知词有译名，数字和型号不动', () => {
  assert.equal(shouldTranslateHeader('Dataset'), true)
  assert.equal(shouldTranslateHeader('PSNR'), false)
  assert.equal(shouldTranslateHeader('Bi-3DQRNN'), false)
  assert.equal(shouldTranslateHeader('37.2'), false)
  assert.equal(headerTranslation('Dataset'), '数据集')
  assert.equal(headerTranslation('params.'), '参数量')
})

test('表头替换只动第一行，单元格里的其它文字不碰', () => {
  const html = '<table><tr><th>Dataset</th><th>PSNR</th></tr><tr><td>CAVE</td><td>37.2</td></tr></table>'
  assert.deepEqual(tableHeaderTexts(html), ['Dataset', 'PSNR'])
  const replaced = replaceFirstRow(html, new Map([['Dataset', '数据集']]))
  assert.match(replaced, /<th>数据集<\/th>/)
  assert.match(replaced, /<td>CAVE<\/td>/)
})

test('模型输出清理：代码围栏和“译文：”前缀', () => {
  assert.equal(sanitizeTranslation('```\n译文：你好\n```'), '你好')
  assert.equal(sanitizeTranslation('  **译文：** 你好  '), '你好')
  assert.equal(sanitizeTranslation('**Translation:** hi'), 'hi')
  assert.equal(localizedCaptionLabel('Fig. 2.'), '图 2.')
})

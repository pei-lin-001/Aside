import assert from 'node:assert/strict'
import test from 'node:test'

import {
  annotateGlossary,
  normalizeHeadingTranslation,
  normalizeTranslatedUnits,
  stripLeadingLabel,
  stripLeadingSectionHeading,
  stripEnglishParentheticals,
  stripTermAnnotations
} from '../src/normalize.mjs'

const glossary = [
  { term: 'Hyperspectral Image', zh: '高光谱图像', abbr: 'HSI' },
  { term: 'Super-Resolution', zh: '超分辨率', abbr: 'SR' },
  { term: 'Nonnegative Matrix Factorization', zh: '非负矩阵分解', abbr: 'NMF' },
  { term: 'Pseudo-HR HSI', zh: '伪高分辨率高光谱图像', abbr: '' },
  { term: 'TSBSR Framework', zh: 'TSBSR框架', abbr: 'TSBSR' }
]

test('术语注音：全角/半角括号都剥离，非术语括号保留', () => {
  const text = '高光谱图像（Hyperspectral Image, HSI）和超分辨率(Super-Resolution, SR)，以及 HSI（Pseudo-HR HSI）与（即 SSPSR）。'
  const stripped = stripTermAnnotations(text, glossary)
  assert.equal(stripped, '高光谱图像和超分辨率，以及 HSI与（即 SSPSR）。')
})

test('术语注音：全篇只在第一个正文位置加一次', () => {
  const items = [
    { id: 'title', kind: 'title', text: '高光谱图像（Hyperspectral Image, HSI）' },
    { id: 'heading', kind: 'heading', text: '超分辨率（Super-Resolution, SR）' },
    { id: 'abstract', kind: 'abstract', text: '高光谱图像（Hyperspectral Image, HSI）与超分辨率（Super-Resolution, SR）。' },
    { id: 'p1', kind: 'paragraph', text: '高光谱图像（Hyperspectral Image, HSI）再次出现。' }
  ]
  const out = annotateGlossary(items, glossary)
  assert.equal(out[0].text, '高光谱图像')
  assert.equal(out[1].text, '超分辨率')
  assert.equal(out[2].text, '高光谱图像（Hyperspectral Image, HSI）与超分辨率（Super-Resolution, SR）。')
  assert.equal(out[3].text, '高光谱图像再次出现。')
})

test('术语注音：正文第一次出现才插入；标题与标题行不插入', () => {
  const out = annotateGlossary([
    { id: 'title', kind: 'title', text: '高光谱图像' },
    { id: 'heading', kind: 'heading', text: '超分辨率' },
    { id: 'p1', kind: 'paragraph', text: '这里谈高光谱图像。' },
    { id: 'p2', kind: 'paragraph', text: '高光谱图像再次出现。' }
  ], glossary)
  assert.equal(out[0].text, '高光谱图像')
  assert.equal(out[1].text, '超分辨率')
  assert.equal(out[2].text, '这里谈高光谱图像（Hyperspectral Image, HSI）。')
  assert.equal(out[3].text, '高光谱图像再次出现。')
})

test('术语注音：长词优先，短词不会插进长词内部', () => {
  const out = annotateGlossary([
    { id: 'p', kind: 'paragraph', text: '伪高分辨率高光谱图像随后变成高光谱图像。' }
  ], glossary)
  assert.equal(out[0].text, '伪高分辨率高光谱图像（Pseudo-HR HSI）随后变成高光谱图像（Hyperspectral Image, HSI）。')
  const negated = annotateGlossary([
    { id: 'p', kind: 'paragraph', text: '非盲超分辨率先出现，之后才是盲超分辨率。' }
  ], [{ term: 'Blind Super-Resolution', zh: '盲超分辨率', abbr: '' }])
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

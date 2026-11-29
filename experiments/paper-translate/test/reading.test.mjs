import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

import { readingPageHtml } from '../src/reading.mjs'
import { parsePaper } from '../src/parse.mjs'
import { buildTranslationUnits, CacheMissError, cacheModelId, captionParts, loadCachedPaper } from '../src/translate.mjs'
import { cacheKey } from '../src/cache.mjs'
import { glossarySource, formatGlossary, relevantGlossary, PROMPT_VERSION } from '../src/prompt.mjs'
import { protectText } from '../src/protect.mjs'

const exec = promisify(execFile)
const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url))
const liangDir = fileURLToPath(new URL('../data/liang2023', import.meta.url))
const eigenDir = fileURLToPath(new URL('../data/eigensr2025', import.meta.url))
const cacheDir = fileURLToPath(new URL('../.cache', import.meta.url))

const TABLE = '<table><tr><td>Dataset</td><td>Scale</td></tr><tr><td>Pavia</td><td>×4</td></tr></table>'

function figure(number, wide = false) {
  return {
    type: 'figure',
    panels: [{ src: `images/figure-${number}.jpg`, label: '' }],
    caption: `Fig. ${number}. Caption ${number}.`,
    captionZh: `图 ${number} 说明 ${number}。`,
    wide,
    number
  }
}

function table(number) {
  return {
    type: 'table',
    html: TABLE,
    caption: `TABLE ${number} Caption ${number}.`,
    captionZh: `表 ${number} 说明 ${number}。`,
    number
  }
}

function paper(body) {
  return {
    paperId: 'tiny',
    dataDir: '/tmp/paper-translate-none',
    title: 'A Continuous Reading Page',
    titleZh: '连续的阅读页',
    authors: ['Ada Lovelace'],
    abstract: 'The abstract in English.',
    abstractZh: '摘要正文。',
    indexTerms: 'Reading, typesetting.',
    indexTermsZh: '阅读，排版。',
    meta: [],
    footnotes: ['A footnote.'],
    tableHeaders: new Map([['dataset', '数据集'], ['scale', '缩放']]),
    body
  }
}

test('阅读页：图表按正文顺序出现，不分栏、不浮动', () => {
  const html = readingPageHtml(paper([
    { type: 'heading', level: 1, source: 'I. INTRODUCTION', zh: 'I. 引言' },
    { type: 'text', source: 'First paragraph.', zh: '第一段。' },
    figure(1),
    { type: 'text', source: 'Second paragraph.', zh: '第二段。' },
    table(1),
    figure(2, true),
    { type: 'text', source: 'Third paragraph.', zh: '第三段。' }
  ]))

  const markers = [
    ['第一段', '第一段。'],
    ['figure-1', '<figure class="figure">'],
    ['第二段', '第二段。'],
    ['<table', '<table>'],
    ['figure-2', '<figure class="figure">'],
    ['第三段', '第三段。']
  ]
  let previous = -1
  for (const [name, needle] of markers) {
    const at = html.indexOf(needle, previous + 1)
    assert.ok(at > previous, `${name} appears after the block before it`)
    previous = at
  }
  assert.match(html, /class="figure-media breakout"/)
  // No print pagination: nothing floats, nothing spans columns, no page boxes.
  assert.doesNotMatch(html, /float\s*:/)
  assert.doesNotMatch(html, /column-count|column-span|column-fill/)
  assert.doesNotMatch(html, /@page/)
})

test('阅读页：每个译文的块都带英文原文，点开就在下面', () => {
  const html = readingPageHtml(paper([
    { type: 'heading', level: 1, source: 'I. INTRODUCTION', zh: 'I. 引言' },
    { type: 'text', source: 'First paragraph [1] with $x$.', zh: '第一段 [1]，其中 $x$。' },
    figure(1),
    table(2),
    { type: 'equation', latex: 'Y = UV', number: '2' }
  ]))

  const pairs = [...html.matchAll(/<div class="block[^"]*"[^>]*>([\s\S]*?)<div class="source-wrap"[\s\S]*?<div class="source" lang="en"><div class="source-text">([\s\S]*?)<\/div><\/div><\/div>/g)]
    .map((match) => ({ zh: match[1], source: match[2] }))

  const sourceOf = (needle) => {
    const found = pairs.find((pair) => pair.zh.includes(needle))
    assert.ok(found, `a block containing ${needle}`)
    return found.source
  }

  assert.equal(sourceOf('连续的阅读页'), 'A Continuous Reading Page')
  assert.equal(sourceOf('摘要正文'), 'The abstract in English.')
  assert.equal(sourceOf('关键词'), 'Reading, typesetting.')
  assert.equal(sourceOf('引言'), 'I. INTRODUCTION')
  assert.ok(sourceOf('第一段').startsWith('First paragraph <span class="cite">[1]</span> with <span class="katex">'))
  assert.equal(sourceOf('图 1'), 'Fig. 1. Caption 1.')
  assert.equal(sourceOf('表 2'), 'TABLE 2 Caption 2.')
  // The heading keeps its own number, the caption its 图/表 label.
  assert.ok(!sourceOf('引言').includes('>I.'))
  assert.ok(html.includes('<span class="heading-number">I.</span><span class="heading-text">引言</span>'))
  assert.ok(html.includes('<span class="caption-label">图 1</span> <span class="caption-text">说明 1。</span>'))
  // Equations are math, not a translated block: KaTeX renders them at build time.
  assert.match(html, /<span class="katex">/)
  assert.match(html, /class="equation-number">\(2\)/)
})

test('阅读页：资源都是相对路径，没有 http(s)', () => {
  const html = readingPageHtml(paper([
    { type: 'text', source: 'One paragraph.', zh: '一段。' },
    figure(1)
  ]))
  assert.equal(/<(?:img|link|script|iframe|source)\b[^>]*(?:src|href)="(?:https?:)?\/\//i.test(html), false)
  assert.equal(/url\(\s*['"]?https?:/i.test(html), false)
  assert.ok(html.includes('href="katex/katex.min.css"'))
  assert.ok(html.includes('src="images/figure-1.jpg"'))
  assert.ok(!html.includes('<script src'))
})

test('缓存模型名与翻译器一致', () => {
  assert.equal(cacheModelId('mock'), 'mock')
  assert.equal(cacheModelId('ollama-cloud/gemma4:31b'), 'openai:ollama-cloud/gemma4:31b')
  assert.equal(cacheModelId('openai:gpt-x'), 'openai:gpt-x')
  assert.equal(cacheModelId(''), '')
})

test('离线重排：缓存缺一条就报错，不会去找翻译器', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'paper-translate-cache-'))
  try {
    const error = await loadCachedPaper(paper([
      { type: 'text', source: 'One paragraph.', zh: '' }
    ]), { cacheDir }).then(() => null, (reason) => reason)
    assert.ok(error instanceof CacheMissError)
    assert.match(error.message, /no complete translation cache for tiny/)
    assert.ok(error.attempts.length > 0)
    assert.ok(error.attempts.every((attempt) => attempt.missing.includes('glossary')))
  } finally {
    await rm(cacheDir, { recursive: true, force: true })
  }
})

test('render 子命令：缓存缺失时退出码为 1，不产生页面', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'paper-translate-render-'))
  try {
    await writeFile(join(dir, 'layout.json'), JSON.stringify({ pdf_info: [] }))
    await writeFile(join(dir, 'aa_content_list.json'), JSON.stringify([
      { type: 'text', text_level: 1, text: 'Tiny Paper', page_idx: 0 },
      { type: 'text', text_level: 2, text: 'Abstract— A tiny abstract.', page_idx: 0 },
      { type: 'text', text_level: 2, text: 'I. INTRODUCTION', page_idx: 0 },
      { type: 'text', text: 'A tiny paragraph.', page_idx: 0 }
    ]))
    const cacheDir = join(dir, 'cache')
    await mkdir(cacheDir)
    let failure = null
    try {
      await exec(process.execPath, [
        cli, 'render', '--paper', 'tiny', '--data', dir, '--cache', cacheDir, '--out', join(dir, 'out')
      ], { env: { ...process.env, TRANSLATE_BASE_URL: 'http://127.0.0.1:9/v1', TRANSLATE_MODEL: 'never-used' }, timeout: 30_000 })
    } catch (error) {
      failure = error
    }
    assert.ok(failure, 'render exits non-zero on a cache miss')
    assert.equal(failure.code, 1)
    assert.match(failure.stderr, /no complete translation cache for tiny/)
    assert.doesNotMatch(failure.stdout, /\[translate\]/)
    const index = await readFile(join(dir, 'out', 'index.html'), 'utf8').then(() => true, () => false)
    assert.equal(index, false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

async function fillCache(paper, cacheDir, model) {
  const dir = join(cacheDir, paper.paperId)
  await mkdir(dir, { recursive: true })
  const write = (key, text) => writeFile(join(dir, `${key}.json`), JSON.stringify({ key, text, at: 'test' }))
  await write(cacheKey({ source: glossarySource(paper), kind: 'glossary', model, promptVersion: PROMPT_VERSION }), '[]')
  for (const unit of buildTranslationUnits(paper)) {
    const key = cacheKey({
      source: unit.body,
      context: unit.context ?? '',
      sectionPath: unit.sectionPath ?? [],
      glossary: formatGlossary(relevantGlossary([], unit.body)),
      model,
      kind: unit.kind,
      promptVersion: PROMPT_VERSION
    })
    const parts = protectText(unit.body)
    await write(key, ['译文', ...parts.tokens.map((token) => token.token)].join(' '))
  }
}

test('阅读页：图题的公式从缓存复原后由 KaTeX 排出来', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'paper-translate-caption-'))
  try {
    const paper = {
      paperId: 'tiny',
      dataDir: '/tmp/paper-translate-none',
      title: 'A Paper',
      authors: ['Ada Lovelace'],
      abstract: 'An abstract.',
      indexTerms: '',
      meta: [],
      footnotes: [],
      body: [
        { type: 'heading', level: 1, source: 'I. INTRODUCTION', sectionPath: ['I. INTRODUCTION'] },
        { type: 'text', source: 'A paragraph.', sectionPath: ['I. INTRODUCTION'] },
        { type: 'figure', number: 1, panels: [{ src: '', label: '' }], caption: 'Fig. 1. Results for $k_1$ and $\\sigma$.', sectionPath: ['I. INTRODUCTION'] }
      ]
    }
    await fillCache(paper, cacheDir, 'mock')
    await loadCachedPaper(paper, { cacheDir, models: ['mock'] })
    const figure = paper.body.find((block) => block.type === 'figure')
    assert.equal((figure.captionZh.match(/class="katex"/g) || []).length, 2)

    const html = readingPageHtml(paper)
    const start = html.indexOf('class="block caption-block"')
    const block = html.slice(start, html.indexOf('</figure>', start))
    const [summary, source] = block.split('<div class="source-wrap"')
    assert.ok((summary.match(/class="katex"/g) || []).length >= 2)
    assert.ok((source.match(/class="katex"/g) || []).length >= 2)
  } finally {
    await rm(cacheDir, { recursive: true, force: true })
  }
})

test('离线重排：图内标签挂到 Fig. 7 下面，缓存仍然全中', { skip: !existsSync(liangDir) || !existsSync(cacheDir) }, async () => {
  const paper = await parsePaper(liangDir, 'liang2023')
  const marked = paper.body.filter((block) => block.figureLabel)
  // loadCachedPaper throws on any miss, so reaching the next line is the check.
  await loadCachedPaper(paper, { cacheDir })
  assert.equal(paper.body.some((block) => block.figureLabel), false)
  const figure = paper.body.find((block) => block.type === 'figure' && block.number === 7)
  assert.deepEqual(figure.labels, [
    { text: 'ERCSR', x: 12.3 },
    { text: 'Bi-3DQRNN', x: 37.6 },
    { text: 'DLGNN', x: 62.8 },
    { text: 'Ours', x: 88 }
  ])
  // Every marked label ended up on a figure, in source order and none lost.
  const attached = paper.body.flatMap((block) => block.labels ?? [])
  assert.equal(attached.length, marked.length)
  assert.deepEqual(attached.map((label) => label.text), marked.map((block) => block.source))
  const after = paper.body.find((block) => block.type === 'text' && block.source.startsWith('In Fig. 7, we show'))
  assert.ok(after?.zh, 'the paragraph after the legend keeps its translation')

  const html = readingPageHtml(paper)
  const strip = html.match(/<div class="figure-labels"[^>]*>([\s\S]*?)<\/div>/)[1]
  assert.deepEqual([...strip.matchAll(/style="left: ([\d.]+)%">([^<]+)</g)].map((match) => [match[2], Number(match[1])]), [
    ['ERCSR', 12.3], ['Bi-3DQRNN', 37.6], ['DLGNN', 62.8], ['Ours', 88]
  ])
  assert.equal(/source-wrap|<details/.test(strip), false, 'labels carry no source toggle')
})

test('两份论文的图表题：原文里有多少公式，译文里就排出来多少', { skip: !existsSync(liangDir) || !existsSync(cacheDir) }, async () => {
  const papers = [[liangDir, 'liang2023'], [eigenDir, 'eigensr2025']]
  let checked = 0
  for (const [dir, id] of papers) {
    const paper = await parsePaper(dir, id)
    await loadCachedPaper(paper, { cacheDir })
    for (const block of paper.body) {
      if (block.type !== 'figure' && block.type !== 'table') continue
      const body = captionParts(block.caption ?? '', block.type === 'table' ? 'table' : 'figure').body
      const math = protectText(body).tokens.length
      if (!math) continue
      checked += 1
      const rendered = (block.captionZh?.match(/class="katex"/g) || []).length
      assert.ok(rendered >= math, `${id} ${block.type} ${block.number}: ${rendered} of ${math} formulas`)
    }
  }
  assert.equal(checked, 6)
})

test('阅读页：图内标签在图下面排成一行，不带原文开关', () => {
  const html = readingPageHtml(paper([
    { type: 'text', source: 'One paragraph.', zh: '一段。' },
    {
      type: 'figure',
      number: 1,
      panels: [{ src: 'images/figure-1.jpg', label: '' }],
      caption: 'Fig. 1. Caption.',
      captionZh: '图 1 说明。',
      labelSize: 3.18,
      labels: [{ text: 'ERCSR', x: 12.3 }, { text: 'Ours', x: 88 }]
    }
  ]))
  const strip = html.indexOf('<div class="figure-labels" style="font-size: 3.18cqw">')
  assert.ok(strip > html.indexOf('<div class="panels">'))
  assert.ok(strip < html.indexOf('<figcaption>'))
  const block = html.slice(strip, html.indexOf('</div>', strip))
  assert.ok(block.includes('style="left: 12.3%">ERCSR<'))
  assert.ok(block.includes('style="left: 88%">Ours<'))
  assert.equal(block.includes('source-wrap'), false)
})

test('阅读页：块本身就是开关，标题号挂到左边', () => {
  const html = readingPageHtml(paper([
    { type: 'heading', level: 1, source: 'I. INTRODUCTION', zh: 'I. 引言' },
    { type: 'text', source: 'First paragraph.', zh: '第一段。' },
    { type: 'heading', level: 2, source: 'A. Settings', zh: 'A. 设置' }
  ]))
  // No native disclosure widgets: every translated block is its own control.
  assert.doesNotMatch(html, /<details|<summary/)
  // Title, abstract, keywords, two headings and one paragraph.
  assert.equal((html.match(/tabindex="0" role="button" aria-expanded="false"/g) || []).length, 6)
  assert.match(html, /<span class="heading-number">I\.<\/span><span class="heading-text">引言<\/span>/)
  assert.match(html, /<span class="heading-number">A\.<\/span><span class="heading-text">设置<\/span>/)
  // The source is English, folded away, and clipped to nothing while closed.
  assert.match(html, /<div class="source-wrap" aria-hidden="true"><div class="source" lang="en"><div class="source-text">First paragraph\.<\/div>/)
  // The gutter bar: 2px accent, faint on hover, solid when open or focused.
  assert.match(html, /\.block\[tabindex\]::before \{[^}]*left: -14px;[^}]*width: 2px;/)
  assert.match(html, /\.block\[tabindex\]:hover::before \{ opacity: 0\.4; \}/)
  assert.match(html, /\.block\[tabindex\]\[aria-expanded='true'\]::before \{ opacity: 1; \}/)
  assert.match(html, /@media \(prefers-reduced-motion: reduce\) \{\s*\.source-wrap \{ transition: none; \}/)
  // A references heading has no source, so it is not a control.
  const refs = readingPageHtml(paper([
    { type: 'heading', level: 1, source: 'REFERENCES', references: true },
    { type: 'references', entries: ['[1] A paper.'] }
  ]))
  assert.match(refs, /<div class="heading-block references-heading"><h2 class="section-title references-title">参考文献<\/h2><\/div>/)
  assert.equal((refs.match(/tabindex="0"/g) || []).length, 3)
})

test('阅读页：展开只靠左侧那一条竖线，行内公式不比正文大', () => {
  const html = readingPageHtml(paper([{ type: 'text', source: 'A paragraph.', zh: '一段。' }]))
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1]
  // The open block is marked by the gutter bar alone; the English changes type
  // and ink and starts at the translation's edge, with no rule of its own.
  const source = css.match(/\.source-text \{[^}]*\}/)[0]
  assert.doesNotMatch(source, /border-left|padding[^;]*\d+px/)
  assert.match(source, /padding: 0\.5em 0 0\.9em;/)
  // KaTeX's own 1.21em is larger than the text it sits in.
  assert.match(css, /\.katex \{ font-size: 1\.05em; \}/)
  assert.match(css, /\.katex-display \.katex \{ font-size: 1\.1em; \}/)
  assert.match(css, /table \.katex \{ font-size: 1em; \}/)
})

test('阅读页：颜色只在 :root 里定义', () => {
  const html = readingPageHtml(paper([]))
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, '')
  const outside = css.replace(/:root\s*\{[^}]*\}/g, '')
  assert.doesNotMatch(outside, /#[0-9a-f]{3,8}\b/i, 'no hex colours outside :root')
  assert.doesNotMatch(outside, /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/i, 'no colour functions outside :root')
  // The tokens themselves live in :root, in both schemes.
  assert.match(css, /:root \{[^}]*--paper: #ffffff;[^}]*--accent: #1d5e4d;/)
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{\s*:root \{[^}]*--paper: #16181b;[^}]*--accent: #7db8a1;/)
  assert.match(css, /--figure-bg: #ffffff;\s*--figure-ink: #1b1f24;/)
})

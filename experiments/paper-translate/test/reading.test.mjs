import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

import { readingPageHtml } from '../src/reading.mjs'
import { CacheMissError, cacheModelId, loadCachedPaper } from '../src/translate.mjs'

const exec = promisify(execFile)
const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url))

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
  assert.match(html, /class="panels breakout"/)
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

  const pairs = [...html.matchAll(/<summary>([\s\S]*?)<\/summary><div class="source" lang="en">([\s\S]*?)<\/div><\/details>/g)]
    .map((match) => ({ zh: match[1], source: match[2] }))

  const sourceOf = (needle) => {
    const found = pairs.find((pair) => pair.zh.includes(needle))
    assert.ok(found, `a block containing ${needle}`)
    return found.source
  }

  assert.equal(sourceOf('连续的阅读页'), 'A Continuous Reading Page')
  assert.equal(sourceOf('摘要正文'), 'The abstract in English.')
  assert.equal(sourceOf('关键词'), 'Reading, typesetting.')
  assert.equal(sourceOf('I. 引言'), 'I. INTRODUCTION')
  assert.ok(sourceOf('第一段').startsWith('First paragraph <span class="cite">[1]</span> with <span class="katex">'))
  assert.equal(sourceOf('图 1'), 'Fig. 1. Caption 1.')
  assert.equal(sourceOf('表 2'), 'TABLE 2 Caption 2.')
  // The heading keeps its own number, the caption its 图/表 label.
  assert.ok(!sourceOf('I. 引言').includes('>I.'))
  assert.ok(html.includes('I. 引言'))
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

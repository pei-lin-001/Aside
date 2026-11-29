import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  afterParse,
  afterTranslation,
  NO_MINERU_KEY,
  parseProgress,
  progressOf,
  resumable,
  resumeStatus,
  stepFor,
  TranslationBatcher,
  failure
} from '../src/main/papers/queue.ts'
import { mapPool, runTranslation } from '../src/main/papers/translate.ts'

const META = {
  id: 'abcdef0123456789',
  title: '',
  authors: [],
  year: null,
  status: 'parsing',
  projectIds: [],
  addedAt: 1
}

const sourceFrom = (messages) => {
  const user = messages.at(-1).content
  return user.match(/<<<SOURCE>>>\n([\s\S]*?)\n<<<END>>>/)?.[1] ?? ''
}

/** What the model actually sees: math and citations already replaced. */
const PROTECTED_B = 'Second paragraph with ⟦M1⟧ and ⟦C1⟧.'
const FAST = { attempts: 1, retryBaseMs: 1 }

/** A translator that answers every unit with a marker and remembers the sources. */
function fakeTranslator({ fail = new Set(), lose = new Set() } = {}) {
  const seen = []
  const translate = async (messages) => {
    const source = sourceFrom(messages)
    // The glossary call reads the whole front matter; only units are counted.
    if (messages.at(-1).content.includes('TASK: GLOSSARY')) return '[]'
    seen.push(source)
    if (fail.has(source)) throw new Error('network down')
    if (lose.has(source)) return `译文 ${source.replace(/⟦\w+⟧/g, '')}`
    return `译文 ${source}`
  }
  return { translate, seen }
}

const DOC = {
  paperId: 'abcdef0123456789',
  front: {
    title: 'Title',
    authors: [],
    abstract: 'An abstract.',
    abstractLabel: 'Abstract',
    indexTerms: '',
    meta: []
  },
  blocks: [],
  pageSize: [612, 792],
  columns: 2
}

const UNITS = [
  {
    id: 'a',
    blockId: 'a',
    kind: 'paragraph',
    source: 'First paragraph.',
    label: '',
    sectionPath: [],
    context: ''
  },
  {
    id: 'b',
    blockId: 'b',
    kind: 'paragraph',
    source: 'Second paragraph with $x$ and [12].',
    label: '',
    sectionPath: [],
    context: 'First paragraph.'
  }
]

async function cacheDirOf(t) {
  const root = await mkdtemp(join(tmpdir(), 'aside-papers-cache-'))
  t.after(async () => {
    await rm(root, { recursive: true, force: true })
  })
  return root
}

test('翻译：每个单元得到一条 done，占位符原样回到译文里', async (t) => {
  const cacheDir = await cacheDirOf(t)
  const translator = fakeTranslator()
  const result = await runTranslation({
    doc: DOC,
    units: UNITS,
    translator: translator.translate,
    cacheDir,
    cacheModel: 'fake:model'
  })
  assert.equal(result.entries.a.status, 'done')
  assert.equal(result.entries.b.status, 'done')
  assert.match(result.entries.b.text, /\$x\$/)
  assert.match(result.entries.b.text, /\[12\]/)
  assert.equal(result.translated, 2)
})

test('翻译：一篇里一段失败只标那段，其它段照样完成', async (t) => {
  const cacheDir = await cacheDirOf(t)
  const translator = fakeTranslator({ fail: new Set([PROTECTED_B]) })
  const settled = []
  const result = await runTranslation({
    doc: DOC,
    units: UNITS,
    translator: translator.translate,
    cacheDir,
    cacheModel: 'fake:model',
    onUnit: (unit, entry) => settled.push([unit.id, entry.status]),
    ...FAST
  })
  assert.equal(result.entries.a.status, 'done')
  assert.equal(result.entries.b.status, 'failed')
  assert.match(result.entries.b.error, /request:/)
  assert.deepEqual(settled.sort(), [
    ['a', 'done'],
    ['b', 'failed']
  ])
})

test('翻译：模型丢掉占位符时单元失败，不把坏译文写进页面', async (t) => {
  const cacheDir = await cacheDirOf(t)
  const translator = fakeTranslator({ lose: new Set([PROTECTED_B]) })
  const result = await runTranslation({
    doc: DOC,
    units: UNITS,
    translator: translator.translate,
    cacheDir,
    cacheModel: 'fake:model',
    ...FAST
  })
  assert.equal(result.entries.b.status, 'failed')
  assert.equal(result.entries.b.error, 'placeholders')
  assert.equal(result.entries.a.status, 'done')
})

test('翻译：第二次跑读缓存，不再调用模型', async (t) => {
  const cacheDir = await cacheDirOf(t)
  const first = fakeTranslator()
  await runTranslation({
    doc: DOC,
    units: UNITS,
    translator: first.translate,
    cacheDir,
    cacheModel: 'fake:model'
  })
  const second = fakeTranslator()
  const result = await runTranslation({
    doc: DOC,
    units: UNITS,
    translator: second.translate,
    cacheDir,
    cacheModel: 'fake:model'
  })
  assert.equal(second.seen.length, 0)
  // The glossary and both units came from the cache: no call at all.
  assert.equal(result.cacheHits, 3)
  assert.equal(result.entries.a.status, 'done')
})

test('翻译：缓存键随模型名变化，换模型就要重新翻', async (t) => {
  const cacheDir = await cacheDirOf(t)
  await runTranslation({
    doc: DOC,
    units: UNITS,
    translator: fakeTranslator().translate,
    cacheDir,
    cacheModel: 'fake:one'
  })
  const other = fakeTranslator()
  const result = await runTranslation({
    doc: DOC,
    units: UNITS,
    translator: other.translate,
    cacheDir,
    cacheModel: 'fake:two'
  })
  assert.equal(result.cacheHits, 0)
  assert.ok(other.seen.length >= UNITS.length)
})

test('翻译：已完成的单元在续跑时被跳过，失败的会被再试一次', async (t) => {
  const cacheDir = await cacheDirOf(t)
  const known = {
    a: { unitId: 'a', text: '旧的甲', status: 'done' },
    b: { unitId: 'b', text: '', status: 'failed', error: 'placeholders' }
  }
  const translator = fakeTranslator()
  const result = await runTranslation({
    doc: DOC,
    units: UNITS,
    translator: translator.translate,
    cacheDir,
    cacheModel: 'fake:model',
    known,
    ...FAST
  })
  assert.equal(result.entries.a.text, '旧的甲')
  assert.equal(result.entries.b.status, 'done')
  assert.deepEqual(translator.seen, [PROTECTED_B])
})

test('翻译：单段重试用 force，只翻那一段', async (t) => {
  const cacheDir = await cacheDirOf(t)
  const translator = fakeTranslator()
  const result = await runTranslation({
    doc: DOC,
    units: UNITS,
    translator: translator.translate,
    cacheDir,
    cacheModel: 'fake:model',
    known: {
      a: { unitId: 'a', text: '旧的甲', status: 'done' },
      b: { unitId: 'b', text: '旧的乙', status: 'done' }
    },
    force: ['b'],
    ...FAST
  })
  assert.equal(result.entries.a.text, '旧的甲')
  assert.notEqual(result.entries.b.text, '旧的乙')
  assert.deepEqual(translator.seen, [PROTECTED_B])
})

test('翻译：表格表头的译文单独给出，供表格第一行替换', async (t) => {
  const cacheDir = await cacheDirOf(t)
  const translator = fakeTranslator()
  const units = [
    {
      id: 'header:Dataset',
      kind: 'table header',
      source: 'Dataset',
      label: '',
      sectionPath: [],
      context: '',
      tableHeader: 'Dataset'
    }
  ]
  const result = await runTranslation({
    doc: DOC,
    units,
    translator: translator.translate,
    cacheDir,
    cacheModel: 'fake:model'
  })
  assert.equal(result.tableHeaders.Dataset, '译文 Dataset')
})

test('翻译：术语表失败不影响整篇，只是没有术语统一', async (t) => {
  const cacheDir = await cacheDirOf(t)
  const translator = async (messages) => {
    if (messages.at(-1).content.includes('TASK: GLOSSARY')) throw new Error('glossary down')
    return `译文 ${sourceFrom(messages)}`
  }
  const result = await runTranslation({
    doc: DOC,
    units: UNITS,
    translator,
    cacheDir,
    cacheModel: 'fake:model',
    ...FAST
  })
  assert.equal(result.glossary.length, 0)
  assert.match(result.glossaryError, /glossary down/)
  assert.equal(result.entries.a.status, 'done')
})

test('mapPool：保持源顺序，并发不超过上限', async () => {
  let active = 0
  let peak = 0
  const out = await mapPool([5, 1, 3, 2], 2, async (value) => {
    active += 1
    peak = Math.max(peak, active)
    await new Promise((resolve) => setTimeout(resolve, value))
    active -= 1
    return value * 2
  })
  assert.deepEqual(out, [10, 2, 6, 4])
  assert.ok(peak <= 2)
})

// --- queue ----------------------------------------------------------------

test('队列：状态决定下一步；失败从自己那一步续跑', () => {
  assert.equal(stepFor({ ...META, status: 'parsing' }), 'parse')
  assert.equal(stepFor({ ...META, status: 'translating' }), 'translate')
  assert.equal(stepFor({ ...META, status: 'ready' }), null)
  assert.equal(stepFor({ ...META, status: 'failed' }), 'parse')

  const failedTranslate = { ...META, status: 'failed', error: '没模型', job: { step: 'translate' } }
  assert.equal(resumeStatus(failedTranslate).status, 'translating')
  assert.equal(resumeStatus(failedTranslate).error, undefined)
  const failedParse = { ...META, status: 'failed', error: '网络', job: { step: 'parse' } }
  assert.equal(resumeStatus(failedParse).status, 'parsing')
  // A ready paper is left exactly as it is.
  assert.equal(resumeStatus({ ...META, status: 'ready' }).status, 'ready')
})

test('队列：只有解析中与翻译中的论文在重启时自动继续', () => {
  const list = [
    { ...META, id: 'aaaaaaaaaaaaaaaa', status: 'parsing' },
    { ...META, id: 'bbbbbbbbbbbbbbbb', status: 'translating' },
    { ...META, id: 'cccccccccccccccc', status: 'failed' },
    { ...META, id: 'dddddddddddddddd', status: 'ready' }
  ]
  assert.deepEqual(resumable(list).map((meta) => meta.id), ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'])
})

test('队列：进度只有知道总数时才带 total', () => {
  assert.deepEqual(progressOf('upload', 0), { stage: 'upload', done: 0 })
  assert.deepEqual(progressOf('parse', 3, 9), { stage: 'parse', done: 3, total: 9 })
  assert.deepEqual(
    parseProgress({ state: 'running', done: false, failed: false, results: [{ extract_progress: { extracted_pages: 2, total_pages: 5 } }] }),
    { stage: 'parse', done: 2, total: 5 }
  )
})

test('队列：解析完接着翻译；整篇可读，失败段只留计数', () => {
  const parsed = afterParse(META, 'Real Title', ['A. Author'])
  assert.equal(parsed.status, 'translating')
  assert.equal(parsed.title, 'Real Title')
  assert.deepEqual(parsed.authors, ['A. Author'])

  const ready = afterTranslation(
    { ...META, status: 'translating' },
    {
      translated: 8,
      entries: {
        a: { unitId: 'a', text: '甲', status: 'done' },
        b: { unitId: 'b', text: '', status: 'failed', error: 'placeholders' }
      }
    },
    10
  )
  assert.equal(ready.status, 'ready')
  assert.equal(ready.failedUnits, 1)
  assert.equal(ready.pendingUnits, 8)
})

test('队列：失败写原因并记住是哪一步', () => {
  const next = failure({ ...META, status: 'translating' }, 'translate', '没有可用的翻译模型')
  assert.equal(next.status, 'failed')
  assert.equal(next.error, '没有可用的翻译模型')
  assert.equal(next.job.step, 'translate')
  assert.equal(NO_MINERU_KEY, '没有 MinerU key')
})

test('译文增量：按 300ms 批一块，结束时一次冲干净', async () => {
  const batches = []
  const batcher = new TranslationBatcher((entries, headers) => batches.push({ entries, headers }), 20)
  batcher.push({ unitId: 'a', text: '甲', status: 'done' })
  batcher.push({ unitId: 'b', text: '乙', status: 'done' }, { source: 'Dataset', text: '数据集' })
  batcher.push({ unitId: 'c', text: '丙', status: 'done' })
  assert.equal(batches.length, 0)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(batches.length, 1)
  assert.deepEqual(Object.keys(batches[0].entries).sort(), ['a', 'b', 'c'])
  assert.deepEqual(batches[0].headers, { Dataset: '数据集' })

  batcher.push({ unitId: 'd', text: '丁', status: 'done' })
  batcher.flush()
  assert.equal(batches.length, 2)
  assert.deepEqual(Object.keys(batches[1].entries), ['d'])
})

test('译文增量：同一段在批里被后来的结果替换，不会发两遍', async () => {
  const batches = []
  const batcher = new TranslationBatcher((entries) => batches.push(entries), 10)
  batcher.push({ unitId: 'a', text: '', status: 'failed' })
  batcher.push({ unitId: 'a', text: '甲', status: 'done' })
  batcher.flush()
  assert.equal(batches.length, 1)
  assert.equal(batches[0].a.status, 'done')
})

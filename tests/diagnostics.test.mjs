import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  extensionOf,
  isChannelName,
  isErrorName,
  isModelId,
  scrubMessage,
  scrubStack
} from '../src/main/diagnostics/scrub.ts'
import { validateEntry } from '../src/main/diagnostics/validate.ts'
import { createDiagWriter } from '../src/main/diagnostics/writer.ts'

/**
 * What the diagnostics log keeps and, more to the point, what it never keeps
 * (docs/plan/debug-harness.md §D). The log runs in the reader's app, so the
 * only thing that makes "no content" a property rather than an intention is
 * that every entry passes the same two functions and these tests push the
 * reader's words through them.
 */

const SENTINEL = 'SENTINEL-7f3a 机密正文'
const ROOT = '/repo'

// --- scrubbing --------------------------------------------------------------

test('消息只留第一行', () => {
  assert.equal(scrubMessage('生成失败（400）\n    at fetch (/repo/out/main/index.js:1:2)'), '生成失败（400）')
})

test('错误消息里的引号内容换成省略号，句子的其余部分还在', () => {
  const scrubbed = scrubMessage(
    "Cannot read properties of undefined (reading '机密正文')"
  )
  assert.equal(scrubbed.includes('机密正文'), false, scrubbed)
  assert.match(scrubbed, /Cannot read properties of undefined/)
  assert.match(scrubbed, /reading …/)
})

test('错误消息里的路径换成省略号，系统给的那句话还在', () => {
  const scrubbed = scrubMessage(
    "ENOENT: no such file or directory, open '/Users/reader/开题报告/document.json'"
  )
  assert.equal(scrubbed.includes('Users'), false, scrubbed)
  assert.equal(scrubbed.includes('开题报告'), false, scrubbed)
  assert.match(scrubbed, /^ENOENT: no such file or directory, open …/)
})

test('错误消息里的网址换成省略号', () => {
  const scrubbed = scrubMessage('连接失败：https://relay.example.com/v1/messages?key=abc 超时')
  assert.equal(scrubbed.includes('relay.example.com'), false, scrubbed)
  assert.equal(scrubbed.includes('abc'), false, scrubbed)
  assert.match(scrubbed, /连接失败：… 超时/)
})

test('中文引号里的内容也去掉', () => {
  const scrubbed = scrubMessage('找不到「开题报告」这个文稿')
  assert.equal(scrubbed.includes('开题报告'), false, scrubbed)
  assert.match(scrubbed, /找不到…这个文稿/)
})

test('栈只留应用自己的帧：相对路径 + 行号，没有绝对路径', () => {
  const stack = [
    'Error: 保存失败',
    '    at saveManuscript (/repo/out/main/index.js:12:34)',
    '    at async /repo/out/renderer/assets/index-abc.js?v=3:1:99',
    '    at async readFile (node:internal/fs/promises:1:2)',
    '    at openDoc (/Users/reader/机密正文/开题报告.md:3:4)',
    '    at Module._compile (/repo/node_modules/some-lib/index.js:7:8)'
  ].join('\n')
  const scrubbed = scrubStack(stack, { root: ROOT })
  assert.match(scrubbed, /at saveManuscript out\/main\/index\.js:12/)
  // The cache-busting query a dev renderer appends is not part of the file.
  assert.match(scrubbed, /out\/renderer\/assets\/index-abc\.js:1/)
  assert.equal(scrubbed.includes(ROOT), false, '绝对路径进了栈')
  assert.equal(scrubbed.includes('node:internal'), false, 'node 内部的帧留下了')
  assert.equal(scrubbed.includes('机密正文'), false, '读者的文件进了栈')
  assert.equal(scrubbed.includes('node_modules'), false, '依赖的帧留下了')
  assert.equal(scrubbed.split('\n').length, 2)
})

test('一条不属于应用的栈就是没有栈', () => {
  assert.equal(scrubStack('Error: x\n    at f (node:internal/x:1:2)', { root: ROOT }), undefined)
})

test('文件只按扩展名记', () => {
  assert.equal(extensionOf('/tmp/开题报告.docx'), 'docx')
  assert.equal(extensionOf('.PDF'), 'pdf')
  assert.equal(extensionOf('docx'), 'docx')
  assert.equal(extensionOf('/tmp/开题报告'), '')
  assert.equal(extensionOf(SENTINEL), '')
  assert.equal(extensionOf(undefined), '')
})

test('标识符只接受像标识符的值', () => {
  assert.equal(isChannelName('writing:history-read'), true)
  assert.equal(isChannelName('e2e:readFile'), true)
  assert.equal(isChannelName(SENTINEL), false)
  assert.equal(isModelId('claude-sonnet-4-5'), true)
  assert.equal(isModelId('meta-llama/Llama-3-70b'), true)
  assert.equal(isModelId('SENTINEL-7f3a'), true) // an id-shaped token is still an id
  assert.equal(isModelId(SENTINEL), false)
  assert.equal(isErrorName('Uncaught (in promise)'), true)
  assert.equal(isErrorName(SENTINEL), false)
})

// --- validation -------------------------------------------------------------

test('未知的 kind 丢掉，多出来的字段丢掉', () => {
  assert.equal(validateEntry({ kind: 'nope', ms: 1 }), null)
  assert.equal(validateEntry(null), null)
  assert.equal(validateEntry('x'), null)
  const entry = validateEntry({
    kind: 'startup',
    ms: 1200,
    extra: 'anything',
    message: SENTINEL
  })
  assert.deepEqual(Object.keys(entry).sort(), ['kind', 'ms', 't', 'v'])
  assert.equal(entry.ms, 1200)
  assert.equal(entry.v, 1)
})

test('渲染进程只能报自己的错误和长任务，process 由主进程定', () => {
  assert.equal(validateEntry({ kind: 'startup', ms: 5 }, { source: 'renderer' }), null)
  assert.equal(validateEntry({ kind: 'ipc', channel: 'a:b', ms: 5 }, { source: 'renderer' }), null)

  const error = validateEntry(
    { kind: 'error', process: 'main', name: 'TypeError', message: 'x', place: 'manuscript' },
    { source: 'renderer' }
  )
  assert.equal(error.process, 'renderer')
  assert.equal(error.place, 'manuscript')

  const longtask = validateEntry({ kind: 'longtask', ms: 80.04 }, { source: 'renderer' })
  assert.equal(longtask.ms, 80)
})

test('保存与导出记扩展名，只按扩展名', () => {
  const saved = validateEntry({ kind: 'save', ms: 812, ok: true })
  assert.deepEqual([saved.kind, saved.ms, saved.ok, saved.format], ['save', 812, true, undefined])

  const exported = validateEntry({ kind: 'export', ms: 40, ok: false, format: '/tmp/开题报告.docx' })
  assert.equal(exported.format, 'docx')
  assert.equal(exported.ok, false)

  assert.equal(validateEntry({ kind: 'export', ms: 40, format: SENTINEL }).format, undefined)
  assert.equal(validateEntry({ kind: 'save', ms: 'soon' }), null)
})

test('模型请求的四个阶段', () => {
  assert.deepEqual(
    validateEntry({ kind: 'stream', model: 'e2e-model', phase: 'start' }, { now: () => 7 }),
    { t: 7, v: 1, kind: 'stream', model: 'e2e-model', phase: 'start' }
  )
  const failed = validateEntry({
    kind: 'stream',
    model: 'e2e-model',
    phase: 'error',
    ms: 123.44,
    error: "连接失败：'机密正文'"
  })
  assert.equal(failed.ms, 123.4)
  assert.equal(failed.error.includes('机密正文'), false)
  assert.equal(validateEntry({ kind: 'stream', model: SENTINEL, phase: 'start' }), null)
  assert.equal(validateEntry({ kind: 'stream', model: 'm', phase: 'later' }), null)
})

// --- the sentinel -----------------------------------------------------------

test('哨兵文字进不了日志：每一种 entry 的文字字段都试一遍', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diag-sentinel-'))
  try {
    const writer = createDiagWriter({ dir, flushDelayMs: 0, rotateEveryMs: 0 })
    // Every entry the log can hold, with the reader's words pushed into each
    // field that can carry text, in the shapes they really arrive in: a title
    // in a quoted fragment, a manuscript in a path, a file name in a channel.
    const raw = [
      {
        kind: 'error',
        process: 'main',
        name: SENTINEL,
        message: `打开 "${SENTINEL}" 失败`,
        stack: [
          `Error: ${SENTINEL}`,
          `    at save (/repo/out/main/index.js:1:2)`,
          `    at open (/tmp/${SENTINEL}/开题报告.md:3:4)`
        ].join('\n'),
        place: SENTINEL
      },
      { kind: 'error', process: 'renderer', name: 'TypeError', message: `读取「${SENTINEL}」失败` },
      // An error carrying a path, the one place a file name always turns up.
      { kind: 'error', message: `ENOENT: no such file, open '/Users/reader/${SENTINEL}/开题报告.md'` },
      { kind: 'ipc', channel: SENTINEL, ms: 300, ok: false },
      { kind: 'ipc', channel: 'writing:save', ms: 300, ok: false },
      { kind: 'stream', model: SENTINEL, phase: 'start' },
      { kind: 'stream', model: 'e2e-model', phase: 'error', ms: 5, error: `失败："${SENTINEL}"` },
      { kind: 'save', ms: 5, ok: true, format: SENTINEL },
      { kind: 'export', ms: 5, ok: false, format: `/tmp/${SENTINEL}.docx` },
      { kind: 'longtask', ms: 80, place: SENTINEL },
      { kind: 'memory', rssMb: 1, heapMb: 1, process: SENTINEL },
      { kind: 'startup', ms: SENTINEL }
    ]
    for (const entry of raw) {
      for (const source of ['main', 'renderer']) {
        const clean = validateEntry(entry, { source, root: ROOT })
        if (clean) writer.append(clean)
      }
    }
    await writer.flush()

    const names = await readdir(dir).catch(() => [])
    const namesOfFiles = names.filter((name) => name.endsWith('.jsonl'))
    assert.ok(namesOfFiles.length, '一条也没写')
    let text = ''
    for (const name of namesOfFiles) text += await readFile(join(dir, name), 'utf8')

    for (const word of ['SENTINEL', '7f3a', '机密正文', '开题报告', 'reader']) {
      assert.equal(text.includes(word), false, `日志里出现了「${word}」：\n${text}`)
    }
    // The entries that are allowed to exist are still there: the log is not
    // "clean" because it is empty.
    const lines = text.trim().split('\n').map((line) => JSON.parse(line))
    assert.ok(lines.some((line) => line.kind === 'ipc' && line.channel === 'writing:save'))
    assert.ok(lines.some((line) => line.kind === 'export' && line.format === 'docx'))
    assert.ok(lines.some((line) => line.kind === 'stream' && line.model === 'e2e-model' && line.phase === 'error'))
    for (const line of lines) assert.equal(line.v, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

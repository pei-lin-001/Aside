import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  CALLS_FILE_NAME,
  NOTE_KINDS,
  appendRecord,
  callsFile,
  logCall,
  logNote,
  makeCallRecord,
  makeNoteRecord,
  parseCallLines,
  parseSince,
  quantile,
  readCalls,
  summarize
} from '../scripts/debug/usage.mjs'
import { parseArgs } from '../scripts/debug/args.mjs'
import { renderMarkdown } from '../scripts/debug/render.mjs'

/**
 * `pnpm dbg`'s own record of being used.
 *
 * The tool is supposed to say whether it helped, so the arithmetic behind that
 * answer is checked here rather than by whoever reads the table and wonders
 * whether 「95」 was two calls or twenty. Nothing here starts an app: the writers
 * take a directory, the summary takes records.
 */

const AT = Date.parse('2026-12-02T10:00:00.000Z')

/** One call record, as the CLI would have written it, with only what a test cares about. */
const call = (over = {}) =>
  makeCallRecord({ who: 'w1', cmd: 'goto', args: ['library'], ok: true, exit: 0, ms: 100, ...over }, AT)

test('一行调用：ts 是 ISO，参数原样保留，error 只在前 300 字', () => {
  const record = makeCallRecord(
    {
      who: 'w2',
      cmd: 'eval',
      args: ['1 + 1', '--md'],
      ok: false,
      exit: 1,
      ms: 12.6,
      overBudget: true,
      error: `  读不出来\n${'x'.repeat(400)}  `
    },
    AT
  )
  assert.equal(record.ts, '2026-12-02T10:00:00.000Z')
  assert.equal(record.who, 'w2')
  assert.equal(record.cmd, 'eval')
  assert.deepEqual(record.args, ['1 + 1', '--md'])
  assert.equal(record.ok, false)
  assert.equal(record.exit, 1)
  assert.equal(record.ms, 13)
  assert.equal(record.overBudget, true)
  assert.equal(record.error.length, 300)
  assert.doesNotMatch(record.error, /\n/)
})

test('没出错就没有 error 键；没给 who 时记成 lead', () => {
  const record = makeCallRecord({ cmd: 'ls', args: [], ok: true, exit: 0, ms: 3 })
  assert.equal('error' in record, false)
  assert.equal(record.who, 'lead')
  assert.deepEqual(record.args, [])
})

test('一行备注：kind 缺省 clumsy，cmd 没给就不出现', () => {
  const plain = makeNoteRecord({ who: 'w3', note: '  shot 不能按地标截  ' }, AT)
  assert.deepEqual(plain, {
    ts: '2026-12-02T10:00:00.000Z',
    who: 'w3',
    note: 'shot 不能按地标截',
    kind: 'clumsy'
  })
  const wrong = makeNoteRecord({ note: '页数不对', kind: 'wrong', cmd: 'goto' }, AT)
  assert.equal(wrong.kind, 'wrong')
  assert.equal(wrong.cmd, 'goto')
  // A kind nobody defined is a typo, not a fourth kind.
  assert.equal(makeNoteRecord({ note: 'x', kind: 'slow' }, AT).kind, 'clumsy')
})

test('parseCallLines：坏行、半个对象、空行都跳过，调用与备注分开', () => {
  const text = [
    JSON.stringify(call()),
    '{ "ts": "2026-12-02T10:00:00.000Z", "note": ',
    '',
    '   ',
    '"just a string"',
    '123',
    'null',
    JSON.stringify({ ts: '2026-12-02T10:00:01.000Z' }),
    JSON.stringify(makeNoteRecord({ note: '想要 --jsonpath' }, AT))
  ].join('\n')
  const records = parseCallLines(text)
  assert.equal(records.length, 2)
  assert.equal(records[0].cmd, 'goto')
  assert.equal(records[1].note, '想要 --jsonpath')
  assert.deepEqual(parseCallLines(''), [])
})

test('quantile：最近秩，四个数里 p95 是最大的那个', () => {
  assert.equal(quantile([], 0.5), 0)
  assert.equal(quantile([7], 0.95), 7)
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2)
  assert.equal(quantile([1, 2, 3, 4], 0.95), 4)
  assert.equal(quantile([1, 2, 3, 4, 5], 0.5), 3)
})

test('汇总：按命令计数、失败、超预算与 p50 / p95', () => {
  const records = [
    call({ cmd: 'goto', ms: 100 }),
    call({ cmd: 'goto', ms: 200 }),
    call({ cmd: 'goto', ms: 300 }),
    call({ cmd: 'goto', ms: 900, ok: false, exit: 1, error: '会话没有回答' }),
    call({ cmd: 'shot', ms: 40, overBudget: true }),
    call({ cmd: 'ls', ms: 1, who: 'w2' })
  ]
  const summary = summarize(records)
  assert.deepEqual(summary.totals, { calls: 6, failed: 1, overBudget: 1, notes: 0 })
  const goto = summary.byCmd.find((row) => row.cmd === 'goto')
  assert.deepEqual(goto, {
    cmd: 'goto',
    count: 4,
    failed: 1,
    overBudget: 0,
    p50: 200,
    p95: 900
  })
  // Most-used first, so the table leads with the command people actually lean on.
  assert.deepEqual(
    summary.byCmd.map((row) => row.cmd),
    ['goto', 'ls', 'shot']
  )
  assert.deepEqual(summary.byWho, [
    { who: 'w1', count: 5, failed: 1 },
    { who: 'w2', count: 1, failed: 0 }
  ])
})

test('汇总：失败明细只收失败的，最多最近 30 条，顺序与记录一致', () => {
  const records = Array.from({ length: 40 }, (_, index) =>
    call({ cmd: `c${index}`, ms: index, ok: false, exit: 1, error: `错 ${index}` })
  )
  records.push(call({ cmd: 'good', ms: 5 }))
  const summary = summarize(records)
  assert.equal(summary.failures.length, 30)
  assert.equal(summary.failures[0].cmd, 'c10')
  assert.equal(summary.failures[29].cmd, 'c39')
  assert.deepEqual(summary.failures[0].args, ['library'])
  assert.equal(summary.failures[0].error, '错 10')
  // 一条 exit 非零的也算失败，即便命令自己说 ok。
  const odd = summarize([call({ ok: true, exit: 1, cmd: 'audit' })])
  assert.equal(odd.failures.length, 1)
})

test('汇总：--since 与 --who 同时过滤调用和备注', () => {
  const records = [
    makeCallRecord({ who: 'w1', cmd: 'goto', ms: 10 }, AT - 2 * 3_600_000),
    makeCallRecord({ who: 'w1', cmd: 'goto', ms: 20 }, AT - 60_000),
    makeCallRecord({ who: 'w2', cmd: 'goto', ms: 30 }, AT - 60_000),
    makeNoteRecord({ who: 'w1', note: '两小时前的抱怨' }, AT - 2 * 3_600_000),
    makeNoteRecord({ who: 'w1', note: '刚才的抱怨' }, AT - 60_000),
    makeNoteRecord({ who: 'w2', note: '别人的抱怨' }, AT - 60_000)
  ]
  const lastHour = parseSince('1h', AT)
  const summary = summarize(records, { since: lastHour })
  assert.equal(summary.since, '2026-12-02T09:00:00.000Z')
  assert.equal(summary.totals.calls, 2)
  assert.equal(summary.totals.notes, 2)
  assert.deepEqual(
    summary.notes.flatMap((group) => group.items.map((item) => item.note)),
    ['刚才的抱怨', '别人的抱怨']
  )
  const mine = summarize(records, { since: lastHour, who: 'w1' })
  assert.equal(mine.totals.calls, 1)
  assert.deepEqual(mine.byWho, [{ who: 'w1', count: 1, failed: 0 }])
  assert.deepEqual(
    mine.notes.flatMap((group) => group.items.map((item) => item.note)),
    ['刚才的抱怨']
  )
  // 没有 ts 的记录放不进时间轴：有 --since 时丢掉，没有时保留。
  const undated = { who: 'w1', cmd: 'goto', args: [], ok: true, exit: 0, ms: 1 }
  assert.equal(summarize([undated]).totals.calls, 1)
  assert.equal(summarize([undated], { since: lastHour }).totals.calls, 0)
})

test('汇总：备注按 kind 分组，未知 kind 落回 clumsy，空的组也在', () => {
  const summary = summarize([
    makeNoteRecord({ who: 'w1', note: '找不到页', kind: 'missing' }, AT),
    makeNoteRecord({ who: 'w1', note: '结果不对', kind: 'wrong', cmd: 'audit' }, AT),
    makeNoteRecord({ who: 'w2', note: '不顺手' }, AT),
    makeNoteRecord({ who: 'w2', note: 'kind 写错的一个' }, AT)
  ])
  assert.deepEqual(summary.notes.map((group) => group.kind), NOTE_KINDS)
  const byKind = Object.fromEntries(summary.notes.map((group) => [group.kind, group.count]))
  assert.deepEqual(byKind, { clumsy: 2, wrong: 1, missing: 1 })
  const wrong = summary.notes.find((group) => group.kind === 'wrong')
  assert.deepEqual(wrong.items, [
    { ts: '2026-12-02T10:00:00.000Z', who: 'w1', note: '结果不对', cmd: 'audit' }
  ])
  assert.deepEqual(summarize([call()]).notes.map((group) => group.count), [0, 0, 0])
})

test('parseSince：ISO 与 2h / 1d 这类跨度，坏值报错而不是不过滤', () => {
  const now = Date.parse('2026-12-02T10:00:00.000Z')
  assert.equal(parseSince('2h', now), now - 7_200_000)
  assert.equal(parseSince('1d', now), now - 86_400_000)
  assert.equal(parseSince('90s', now), now - 90_000)
  assert.equal(parseSince('1.5h', now), now - 5_400_000)
  assert.equal(parseSince('2026-12-01T10:00:00.000Z', now), Date.parse('2026-12-01T10:00:00.000Z'))
  assert.equal(parseSince(undefined, now), null)
  assert.equal(parseSince('', now), null)
  assert.throws(() => parseSince('昨天', now), /--since/)
  assert.throws(() => parseSince('2', now), /--since/)
})

test('写入：一行一条，读回的是同一批记录；目录坏了也不抛', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'aside-dbg-usage-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  assert.equal(logCall({ who: 'w1', cmd: 'ls', args: [], ok: true, exit: 0, ms: 2 }, { dir, now: AT }), true)
  assert.equal(logNote({ who: 'w1', note: '想按页截' }, { dir, now: AT }), true)
  const file = callsFile(dir)
  assert.equal(file, join(dir, CALLS_FILE_NAME))
  const lines = (await readFile(file, 'utf8')).trim().split('\n')
  assert.equal(lines.length, 2)
  const records = readCalls({ dir })
  assert.equal(records[0].cmd, 'ls')
  assert.equal(records[1].note, '想按页截')
  // 读一个不存在的目录是零条记录，不是异常。
  assert.deepEqual(readCalls({ dir: join(dir, 'nope') }), [])
  // 写不进去时只返回 false：CLI 已经打完答案了，日志不能改它的退出码。
  const blocker = join(dir, 'a-file')
  await writeFile(blocker, 'x')
  assert.equal(appendRecord({ ts: 'x' }, { dir: blocker }), false)
  assert.equal(logCall({ cmd: 'ls' }, { dir: blocker }), false)
})

test('note / usage 的 --kind、--cmd、--who 是取值 flag，不会被当成位置参数', () => {
  const { positionals, flags } = parseArgs(['note', '这个命令不顺手', '--kind', 'clumsy', '--cmd', 'shot'])
  assert.deepEqual(positionals, ['note', '这个命令不顺手'])
  assert.equal(flags.kind, 'clumsy')
  assert.equal(flags.cmd, 'shot')
  assert.equal(parseArgs(['usage', '--since', '2h', '--who', 'w1']).flags.who, 'w1')
})

test('--md：usage 的表格读得出来（命令、按人、失败、备注）', () => {
  const summary = summarize([
    makeCallRecord({ who: 'w1', cmd: 'goto', args: ['library'], ms: 120 }, AT),
    makeCallRecord({ who: 'w2', cmd: 'act', args: ['click:rail-row[0]'], ms: 80, ok: false, exit: 1, error: '没有命中' }, AT),
    makeNoteRecord({ who: 'w2', note: '看不到落点', kind: 'clumsy', cmd: 'act' }, AT),
    makeNoteRecord({ who: 'w1', note: '想要 --jsonpath', kind: 'missing' }, AT)
  ])
  const md = renderMarkdown({ command: 'usage', data: summary })
  assert.match(md, /\|\s*命令\s*\|\s*次数\s*\|\s*失败\s*\|\s*超预算\s*\|\s*p50 ms\s*\|\s*p95 ms\s*\|/)
  assert.match(md, /\|\s*goto\s*\|\s*1\s*\|\s*0\s*\|\s*0\s*\|\s*120\s*\|\s*120\s*\|/)
  assert.match(md, /\|\s*act\s*\|\s*1\s*\|\s*1\s*\|/)
  assert.match(md, /没有命中/)
  assert.match(md, /click:rail-row\[0\]/)
  assert.match(md, /clumsy/)
  assert.match(md, /看不到落点/)
  assert.match(md, /missing/)
  assert.match(md, /想要 --jsonpath/)
  // 空记录：说的是「还没有」，不是一张空表。
  assert.match(renderMarkdown({ command: 'usage', data: summarize([]) }), /还没有/)
})

test('cli 每次执行都记账：退出码、超预算、出错路径都写一行', async () => {
  const source = await readFile(new URL('../scripts/debug/cli.mjs', import.meta.url), 'utf8')
  assert.match(source, /logCall\(\{/, 'cli.mjs 没有写调用记录')
  assert.match(source, /exit: process\.exitCode/, '记录里没有真的退出码')
  assert.match(source, /overBudget: outcome\.overBudget/, '记录里没有超预算')
  assert.match(source, /error: outcome\.error/, '出错的那一次没有记下错误')
  // 记账在所有分支之后：dispatch 抛错的那条路径也要留下这一行。
  // 最后一次才是这一行自己的记录；`dbg run` 的每一步也各写一行，排在前头。
  const logged = source.lastIndexOf('logCall({')
  assert.ok(logged > source.indexOf('} catch (error) {'), '记账在 catch 之前，出错的调用会漏记')
  assert.match(source, /case 'note':/, 'cli.mjs 没有 note 子命令')
  assert.match(source, /case 'usage':/, 'cli.mjs 没有 usage 子命令')
  assert.match(source, /logNote\(\{/, 'note 没有写备注')
  const render = await readFile(new URL('../scripts/debug/render.mjs', import.meta.url), 'utf8')
  assert.match(render, /command === 'usage'/, '--md 没有 usage 的表格')
})

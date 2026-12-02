/**
 * The helpers every migrated e2e calls (docs/plan/debug-harness.md 阶段 3):
 * `e2e/harness.mjs`'s `settle` / `goto` / `act` / `snapshot` / `audit`, and the
 * shorthand `act` accepts.
 *
 * The half that needs a window is proved by `e2e/dbg-session.e2e.mjs` and by the
 * migrated scenarios themselves. This file proves the half that cannot be seen
 * there and would otherwise be a convention: the shorthand parser (a mistyped
 * `control=` must be an error, not a click on the landmark's centre), and the
 * `known` rule the audit uses to excuse a frozen product problem (the same rule
 * `e2e/audit-selfcheck.e2e.mjs` wrote first — if the two ever disagree, one file
 * fails for a violation the other accepts).
 */
import assert from 'node:assert/strict'
import test, { describe } from 'node:test'
import { parseAct } from '../scripts/debug/args.mjs'
import {
  act,
  audit,
  describeAct,
  describeEvent,
  describeViolation,
  isKnownViolation,
  settle,
  settleMsOf,
  speedMotion,
  targetStructure,
  unexpectedViolations
} from '../scripts/debug/harnessHelpers.mjs'
import {
  balance,
  countsFrom,
  defaultShards,
  e2eFiles,
  mediansFrom,
  parseCli,
  resolveSelection,
  summaryText
} from '../scripts/debug/shard.mjs'
import { geometryTable, planCell, viewportOfReplies, violationsTable } from '../scripts/debug/matrix.mjs'
import { renderMarkdown } from '../scripts/debug/render.mjs'
import { BUDGET_MS } from '../src/shared/debug.ts'

// ---------------------------------------------------------------------------
// The shorthand parser
// ---------------------------------------------------------------------------

test('act 简写：五种动作，和 --state 用的是同一份地标写法', () => {
  assert.deepEqual(parseAct('hover:rail-row[1]'), { kind: 'hover', landmark: 'rail-row', index: 1 })
  assert.deepEqual(parseAct('click:note-button'), { kind: 'click', landmark: 'note-button' })
  assert.deepEqual(parseAct('select:text-col'), { kind: 'selectText', landmark: 'text-col' })
  assert.deepEqual(parseAct('drag:rail[2]:40,-12'), { kind: 'drag', landmark: 'rail', index: 2, dx: 40, dy: -12 })
  assert.deepEqual(parseAct('key:Meta+Enter'), { kind: 'key', keys: 'Meta+Enter' })
})

test('act 简写：control= 点地标里的那个控件，名字里可以带空格和等号', () => {
  assert.deepEqual(parseAct('click:page-head control=导出'), {
    kind: 'click',
    landmark: 'page-head',
    control: '导出'
  })
  assert.deepEqual(parseAct('hover:toolbar[1] control=加粗'), {
    kind: 'hover',
    landmark: 'toolbar',
    index: 1,
    control: '加粗'
  })
  // A label with an `=` in it is still just a label: the marker is the last
  // thing that splits, so `a=b` names the control `a=b`.
  assert.deepEqual(parseAct('click:toolbar control=a=b').control, 'a=b')
  // The marker is exact: `control =x` is part of the landmark text, and the
  // landmark parser rejects it rather than silently dropping the control.
  assert.throws(() => parseAct('click:page-head control =导出'), /地标写法/)
  assert.throws(() => parseAct('click:page-head control='), /control= 后面缺少控件/)
  // A drag has no control: the displacement is what it names, and `control=`
  // in it would be read as part of the target, which is an error.
  assert.throws(() => parseAct('drag:rail-row control=导出:10,0'), /地标写法/)
})

test('act 简写写错时说出样子，不猜', () => {
  assert.throws(() => parseAct(''), /act 的写法/)
  assert.throws(() => parseAct('swipe:rail-row'), /不认识的 act 类型/)
  assert.throws(() => parseAct('drag:rail-row:40'), /dx,dy/)
  assert.throws(() => parseAct('key:'), /缺少按键/)
})

test('describeAct：失败信息里说的是人话', () => {
  assert.equal(describeAct({ kind: 'click', landmark: 'page-head', control: '导出' }), 'click page-head control=导出')
  assert.equal(describeAct({ kind: 'key', keys: 'Enter' }), '按键 Enter')
  assert.equal(describeAct({ kind: 'drag', landmark: 'rail', dx: 4, dy: 0 }), '拖动 rail by 4,0')
})

// ---------------------------------------------------------------------------
// The known rule
// ---------------------------------------------------------------------------

const KNOWN = [
  { place: 'conversation', check: 'name', target: 'rail-row › button', reason: '第 0 行' },
  { place: 'conversation', check: 'name', target: 'rail-row[1] › button', reason: '第 1 行' },
  {
    place: 'conversation',
    check: 'name',
    target: 'rail-row[3] › button[aria-label="节点"]',
    reason: '带属性的那个控件'
  },
  { place: 'manuscript', check: 'alignment', target: 'page-title', reason: '页头标题比工具条右 38px' }
]

const violation = (over = {}) => ({
  check: 'name',
  place: 'conversation',
  target: 'rail-row[3] › button[aria-label="节点"]',
  measured: 'title=正文',
  expected: 'data-name',
  ...over
})

test('known：地方、检查、结构地址三者完全相等才算已知', () => {
  assert.equal(isKnownViolation(violation(), KNOWN), true, '第 3 行的那条')
  assert.equal(isKnownViolation(violation({ place: 'library' }), KNOWN), false, '别的地方的同一条不是这一条')
  assert.equal(isKnownViolation(violation({ check: 'hit' }), KNOWN), false, '别的检查不算')
  assert.equal(
    isKnownViolation(violation({ target: 'msg-row[3] › button[aria-label="节点"]' }), KNOWN),
    false,
    '别的地标不算'
  )
})

test('known：只有结构地址是前缀不算已知，索引多一位也不算', () => {
  // `rail-row` used to excuse every row under the landmark. An entry now names
  // one address: index 0's own entry is `rail-row › button`, and a bare
  // `rail-row` is not an address any violation can land on.
  assert.equal(isKnownViolation(violation({ target: 'rail-row › button' }), KNOWN), true)
  assert.equal(
    isKnownViolation(violation({ target: 'rail-row › button' }), [{ place: 'conversation', check: 'name', target: 'rail-row' }]),
    false,
    '只写地标的条目谁都不放过'
  )
  assert.equal(
    isKnownViolation(violation({ target: 'rail-row[2] › button' }), KNOWN),
    false,
    'rail-row 不再放过第 2 行'
  )
  assert.equal(
    isKnownViolation(violation({ target: 'rail-row[10] › button' }), KNOWN),
    false,
    'rail-row[1] 不放过 rail-row[10]'
  )
  // A prefix, not a substring, and not a prefix either: `rail-project` is not
  // `rail`.
  assert.equal(
    isKnownViolation(violation({ target: 'rail-project[0] › button' }), KNOWN),
    false,
    '前缀不是相等'
  )
})

test('known：标签文字不同但结构相同，仍是那一条；结构不同就不是', () => {
  const measure = (text) =>
    violation({ target: `rail-row[1] › button「${text}」`, measured: `原生 title="${text}"` })
  const title = '盲设定下的监督够不够'
  assert.equal(isKnownViolation(measure(`${title}2 天前`), KNOWN), true, '第 1 行，标签带相对时间')
  assert.deepEqual(
    unexpectedViolations([measure(`${title}2 天前`)], KNOWN),
    [],
    '同一行过的第二个时钟刻度也放过'
  )
  assert.equal(isKnownViolation(measure('未命名的钻研2 天前'), KNOWN), true, '同一行、不同标题：结构相同')
  // Same words, different row: the words are not the address.
  assert.equal(
    isKnownViolation(violation({ target: 'rail-row[2] › button「盲设定下的监督够不够2 天前」' }), KNOWN),
    false,
    '第 2 行没有自己的条目'
  )
  // Same words, different control under the same landmark.
  assert.equal(
    isKnownViolation(violation({ target: 'rail-row[1] › span「盲设定下的监督够不够」' }), KNOWN),
    false,
    '同一个地标下的别的控件不算'
  )
})

test('targetStructure：只去掉「…」里的标签，属性与索引照旧', () => {
  assert.equal(
    targetStructure('rail-row[1] › button「为什么不能直接双三次3 小时前」'),
    'rail-row[1] › button'
  )
  assert.equal(targetStructure('page-head › span[aria-label="已保存"]'), 'page-head › span[aria-label="已保存"]')
  assert.equal(targetStructure('page-title'), 'page-title')
  assert.equal(targetStructure('button[aria-label="新对话"]'), 'button[aria-label="新对话"]')
  // A label in the middle keeps the two steps apart instead of welding them.
  assert.equal(targetStructure('rail-row[2] › button「标题」'), 'rail-row[2] › button')
  assert.equal(targetStructure(undefined), '')
})

test('known：没写 known 就一处都不放过，写了一部分其余照报', () => {
  const knownOne = [violation()]
  const others = [violation(), violation({ check: 'overflow', target: 'text-col' })]
  assert.deepEqual(unexpectedViolations(others, knownOne), [others[1]])
  assert.deepEqual(unexpectedViolations(others, []), others, '空 known 不放行任何违例')
  assert.deepEqual(unexpectedViolations(others), others, '不给 known 时全报')
  assert.deepEqual(unexpectedViolations(others, undefined), others)
})

test('describeViolation：检查、目标、实测、期望都在一行里', () => {
  assert.equal(
    describeViolation(violation()),
    '[name] rail-row[3] › button[aria-label="节点"]：实测 title=正文，期望 data-name'
  )
})

// ---------------------------------------------------------------------------
// The error a settled call raises
// ---------------------------------------------------------------------------

/**
 * A page that answers bridge calls from a table, shaped like Playwright's.
 *
 * The `{ value }` envelope is the helper's own convention (`bridgeCall`), and it
 * is here rather than simplified away because it is what tells a legitimate
 * `undefined` apart from a bridge that is not installed.
 */
function fakePage(answers) {
  const calls = []
  return {
    calls,
    evaluate: async (fn, args) => {
      const [method, list] = args
      calls.push([method, list])
      const answer = answers[method]
      if (answer === undefined) throw new Error(`没有 ${method}`)
      return { value: typeof answer === 'function' ? answer(...list) : answer }
    }
  }
}

test('settle：ok 时返回结果，并把 waitedMs 记进这一页的总数', async () => {
  const waits = [40, 60]
  const page = fakePage({
    settle: () => ({
      ok: true,
      waitedMs: waits.shift(),
      frames: 3,
      waitedFor: ['layout'],
      pending: [],
      quietAt: { layout: 40 }
    })
  })
  const first = await settle(page)
  assert.equal(first.waitedMs, 40)
  assert.equal(settleMsOf(page), 40)
  await settle(page, { timeoutMs: 2000 })
  assert.equal(settleMsOf(page), 100, '两次 settle 加起来')
  assert.deepEqual(page.calls.at(-1), ['settle', [{ timeoutMs: 2000 }]], '上限原样传给桥')
  assert.equal(settleMsOf(fakePage({})), 0, '没等过的一页是 0')
})

test('settle：ok 为 false 时抛出的错误带 pending、quietAt 和最后 20 条事件', async () => {
  const events = Array.from({ length: 25 }, (_, index) => ({
    kind: 'action',
    t: 1_700_000_000_000 + index,
    name: `第 ${index} 个动作`
  }))
  const page = fakePage({
    settle: {
      ok: false,
      waitedMs: 2000,
      frames: 120,
      waitedFor: ['animations', 'requests'],
      pending: ['requests'],
      quietAt: { animations: 190, requests: 2000 }
    },
    events
  })
  await assert.rejects(settle(page, { timeoutMs: 2000 }), (error) => {
    assert.match(error.message, /settle 没有等到界面静止：2000ms（上限 2000ms）/)
    assert.match(error.message, /pending：requests/)
    assert.match(error.message, /quietAt：animations 190ms、requests 2000ms/)
    // The last 20, not all 25: the ring's tail is the scene, the beginning is
    // history the caller already knows.
    assert.match(error.message, /第 5 个动作/)
    assert.doesNotMatch(error.message, /第 4 个动作/)
    assert.equal(error.message.split('\n').filter((line) => line.startsWith('  ')).length, 20)
    return true
  })
  // A timeout still counts toward the test's settle total: it is time the test
  // spent waiting for this page.
  assert.equal(settleMsOf(page), 2000)
})

test('settle：页面没有桥时，错误说的是桥，不是产品', async () => {
  const page = fakePage({})
  page.evaluate = async () => ({ missing: true })
  await assert.rejects(settle(page), /bridge missing/)
})

// ---------------------------------------------------------------------------
// speedMotion
// ---------------------------------------------------------------------------

/**
 * A page shaped like Playwright's for `speedMotion`: it records the CDP
 * commands a session was sent, and runs the page-side function against a stub
 * `window` so the bridge half is answered the way the page would answer it.
 */
function speedPage({ bridge } = {}) {
  const commands = []
  const sessions = []
  const page = {
    commands,
    sessions,
    context: () => ({
      newCDPSession: async () => {
        const session = {
          send: async (method, params) => commands.push([method, params])
        }
        sessions.push(session)
        return session
      }
    }),
    // The helper's page-side function closes over `window`, which is what a
    // real evaluate would give it.
    evaluate: async (fn, arg) => {
      globalThis.window = { __asideDebug: bridge }
      try {
        return await fn(arg)
      } finally {
        delete globalThis.window
      }
    }
  }
  return page
}

test('speedMotion：先 enable 再设速率，恢复时把 1 送回同一个会话', async () => {
  const page = speedPage()
  const fast = await speedMotion(page, 10)
  assert.deepEqual(page.commands, [
    ['Animation.enable', undefined],
    ['Animation.setPlaybackRate', { playbackRate: 10 }]
  ])
  assert.deepEqual(fast, { playbackRate: 10, cdp: 'ok', motion: 'unavailable' }, '没有桥方法就照实说')

  await speedMotion(page, 10)
  assert.equal(page.sessions.length, 1, '同一个页面只开一个会话，速率是会话的属性')

  const restored = await speedMotion(page, 1)
  assert.deepEqual(page.commands.at(-1), ['Animation.setPlaybackRate', { playbackRate: 1 }])
  assert.equal(restored.playbackRate, 1)
})

test('speedMotion：桥上有 instantMotion 时连主线程那一半一起开关', async () => {
  const seen = []
  const page = speedPage({
    bridge: { instantMotion: async (on) => seen.push(on) }
  })
  const fast = await speedMotion(page, 10)
  assert.equal(fast.motion, 'on')
  const plain = await speedMotion(page, 1)
  assert.equal(plain.motion, 'off')
  assert.deepEqual(seen, [true, false], '加速与恢复各打开一次')
})

test('speedMotion：速率不是正数时在碰页面之前就报错', async () => {
  const page = speedPage()
  for (const rate of [0, -1, Number.NaN, '10']) {
    await assert.rejects(speedMotion(page, rate), /速率要是正数/)
  }
  assert.deepEqual(page.commands, [], '一个命令都没发')
  assert.equal(page.sessions.length, 0)
})

test('speedMotion：两个页面各自一个会话，速率不串页', async () => {
  const one = speedPage()
  const two = speedPage()
  await speedMotion(one, 10)
  await speedMotion(two, 1)
  assert.equal(one.sessions.length, 1)
  assert.equal(two.sessions.length, 1)
  assert.notEqual(one.sessions[0], two.sessions[0])
})

test('speedMotion：会话断了（渲染进程被换掉）时换一个新会话再设一次', async () => {
  const commands = []
  let opened = 0
  const page = {
    context: () => ({
      newCDPSession: async () => {
        opened += 1
        const broken = opened === 1
        return {
          send: async (method, params) => {
            if (broken && method === 'Animation.setPlaybackRate') throw new Error('Session closed')
            commands.push([method, params])
          }
        }
      }
    }),
    evaluate: async () => 'unavailable'
  }
  const answer = await speedMotion(page, 10)
  assert.equal(opened, 2, '旧会话断了就重开一个')
  assert.deepEqual(commands.at(-1), ['Animation.setPlaybackRate', { playbackRate: 10 }])
  assert.equal(answer.cdp, 'ok')
})

test('describeEvent：每种事件的细节都是判断用的那句', () => {
  const event = (extra) => describeEvent({ t: 1_700_000_000_000, ...extra })
  assert.match(event({ kind: 'ipc', channel: 'save:manuscript', ms: 120, ok: true }), /ipc save:manuscript 120ms ok/)
  assert.match(event({ kind: 'action', name: 'openSession' }), /action openSession/)
  assert.match(
    event({ kind: 'error', source: 'renderer', message: 'boom', stack: 'at a\nat b' }),
    /error renderer: boom（at a \/ at b）/
  )
  assert.match(event({ kind: 'settle', result: { waitedMs: 30, ok: false } }), /settle 30ms 未停稳/)
  assert.match(event({ kind: 'act', act: { kind: 'click', landmark: 'rail' }, ok: false }), /act click rail 被挡住/)
})

test('act：planAct 报违例时不发输入、不 settle；没违例才动真实坐标', async () => {
  const sent = []
  const bridge = fakePage({
    planAct: () => ({
      at: { x: 10, y: 20 },
      violation: { check: 'hit', place: 'conversation', target: 'rail › button', measured: 'div', expected: 'button' }
    })
  })
  bridge.mouse = { click: async (x, y) => sent.push([x, y]) }
  await assert.rejects(act(bridge, 'click:rail control=新对话'), /act click rail control=新对话 没有发送输入：\[hit\]/)
  assert.deepEqual(sent, [], '被盖住的目标不能硬点')

  const clear = fakePage({
    planAct: () => ({ at: { x: 10, y: 20 } }),
    settle: { ok: true, waitedMs: 5, frames: 2, waitedFor: [], pending: [], quietAt: {} }
  })
  const clicks = []
  clear.mouse = { click: async (x, y) => clicks.push([x, y]) }
  const result = await act(clear, { kind: 'click', landmark: 'rail', control: '新对话' })
  assert.deepEqual(clicks, [[10, 20]], '点在 planAct 给的坐标上')
  assert.equal(result.ok, true)
  assert.equal(result.settle.waitedMs, 5, '动了之后等静止')
  assert.equal(settleMsOf(clear), 5, 'act 的 settle 也记进总数')
})

// The audit's own throwing rule needs a bridge answer; the rule itself is the
// same `unexpectedViolations` the test above pins, so this only proves that a
// bridge that reports nothing clean returns [] and a dirty one throws.
test('audit：干净的页面返回违例列表，known 以外的才抛', async () => {
  const clean = fakePage({ audit: [] })
  assert.deepEqual(await audit(clean), [])
  const dirty = fakePage({ audit: [violation()] })
  await assert.rejects(audit(dirty), /audit 报出了 1 处不在 known 里的违例（共 1 处）/)
  assert.deepEqual(await audit(dirty, { known: KNOWN }), [violation()], 'known 里的照返回，交给调用方记录')
  const checks = fakePage({ audit: [] })
  await audit(checks, { checks: ['hit', 'overflow'] })
  assert.deepEqual(checks.calls.at(-1), ['audit', [{ checks: ['hit', 'overflow'] }]])
})

// ---------------------------------------------------------------------------
// The shard balancer (`scripts/debug/shard.mjs`)
//
// `pnpm e2e` launches up to four Electron processes; what can be wrong without
// a window is the arithmetic, and that is what this block pins. The end-to-end
// half — real files in real shards under one `ASIDE_TEST_RUN` — is
// `e2e/dbg-session.e2e.mjs`, because only that sees the records they write.
// ---------------------------------------------------------------------------

describe('shard balancer', () => {
  test('balance：最重的文件分散到不同片，片之间的估算差得不多', () => {
    const medians = new Map([
      ['e2e/generation.e2e.mjs', 40_000],
      ['e2e/writing.e2e.mjs', 20_000],
      ['e2e/rail.e2e.mjs', 8_000],
      ['e2e/copy.e2e.mjs', 4_000],
      ['e2e/delete.e2e.mjs', 3_000],
      ['e2e/toggles.e2e.mjs', 2_000]
    ])
    const shards = balance([...medians.keys()], { shards: 3, medians })
    assert.equal(shards.length, 3)
    // Every file exactly once, nothing dropped or duplicated.
    assert.deepEqual(
      shards.flatMap((shard) => shard.files).sort(),
      [...medians.keys()].sort()
    )
    for (const file of medians.keys())
      assert.equal(
        shards.filter((shard) => shard.files.includes(file)).length,
        1,
        `${file} 出现在不止一片里`
      )
    // The heaviest file cannot share a shard: 40s + 20s would be a shard 20s
    // longer than the makeable alternative.
    const generation = shards.find((shard) => shard.files.includes('e2e/generation.e2e.mjs'))
    assert.deepEqual(generation.files, ['e2e/generation.e2e.mjs'], '40s 的那一份自己一片')
    // The heaviest file is a lower bound no split can beat, so the check is
    // that nothing was piled onto it: every shard's estimate stays within one
    // 40-second file of the heaviest, and the light shards are close together.
    const totals = shards.map((shard) => shard.estimateMs)
    assert.ok(Math.max(...totals) <= 40_000, `有一片比最重的文件还重：${totals.join(' / ')}`)
    assert.ok(
      Math.max(...totals) - Math.min(...totals) <= 23_000,
      `片之间的估算差得太多：${totals.join(' / ')}`
    )
    assert.equal(totals.reduce((sum, value) => sum + value, 0), 77_000, '估算是每份的中位，加起来是全部')
  })

  test('balance：同一份历史永远分出同样的片，片内按文件名排序', () => {
    const files = ['e2e/c.e2e.mjs', 'e2e/a.e2e.mjs', 'e2e/b.e2e.mjs', 'e2e/d.e2e.mjs']
    const medians = new Map([
      ['e2e/a.e2e.mjs', 5_000],
      ['e2e/b.e2e.mjs', 5_000],
      ['e2e/c.e2e.mjs', 1_000],
      ['e2e/d.e2e.mjs', 1_000]
    ])
    const first = balance(files, { shards: 2, medians })
    const again = balance([...files].reverse(), { shards: 2, medians })
    assert.deepEqual(first, again, '输入的顺序不影响结果')
    for (const shard of first) assert.deepEqual(shard.files, [...shard.files].sort(), '片内按名字排，好读')
  })

  test('balance：没有历史的文件按已知的中位估，全部没有就轮转', () => {
    const medians = new Map([
      ['e2e/slow.e2e.mjs', 30_000],
      ['e2e/fast.e2e.mjs', 2_000]
    ])
    const shards = balance(
      ['e2e/slow.e2e.mjs', 'e2e/fast.e2e.mjs', 'e2e/new-a.e2e.mjs', 'e2e/new-b.e2e.mjs'],
      { shards: 2, medians }
    )
    // 16s is the median of (30s, 2s): an unknown file is estimated there, so the
    // two unknown ones do not pile into whichever shard the heaviest file left
    // open.
    const totals = shards.map((shard) => shard.estimateMs)
    assert.ok(Math.max(...totals) <= 32_000, `不认识的文件被估得太重：${totals.join(' / ')}`)
    assert.ok(
      shards.every((shard) => shard.files.length <= 2),
      `有一片装了三份：${shards.map((shard) => shard.files.join('、')).join(' | ')}`
    )

    // Nothing known at all: equal estimates, so the greedy pass is round-robin.
    const cold = balance(['a', 'b', 'c', 'd', 'e'], { shards: 2 })
    assert.deepEqual(
      cold.map((shard) => shard.files),
      [['a', 'c', 'e'], ['b', 'd']]
    )
    assert.equal(balance(['a', 'b'], { shards: 1 })[0].estimateMs, BUDGET_MS.e2eFileMedian * 2, '没有历史时按文件预算估')
  })

  test('balance：片数不超过文件数，也不会给出空片；没文件就是没片', () => {
    assert.deepEqual(balance([], { shards: 4 }), [])
    const one = balance(['e2e/only.e2e.mjs'], { shards: 4 })
    assert.equal(one.length, 1)
    assert.deepEqual(one[0].files, ['e2e/only.e2e.mjs'])
    const two = balance(['a', 'b', 'c'], { shards: 4 })
    assert.equal(two.length, 3)
    assert.ok(two.every((shard) => shard.files.length === 1))
  })

  test('mediansFrom：一个文件的中位取它每一次运行的墙钟，不是每条记录平均', () => {
    const records = [
      { file: 'e2e/a.e2e.mjs', test: 'x', ms: 1_000, t: 2_000, run: 'r1', ok: true },
      { file: 'e2e/a.e2e.mjs', test: 'y', ms: 1_000, t: 8_000, run: 'r1', ok: true },
      { file: 'e2e/a.e2e.mjs', test: 'x', ms: 1_000, t: 30_000, run: 'r2', ok: true },
      { file: 'e2e/a.e2e.mjs', test: 'y', ms: 1_000, t: 31_000, run: 'r2', ok: true },
      { file: 'e2e/b.e2e.mjs', test: 'z', ms: 500, t: 1_000, run: 'r1', ok: true }
    ]
    const medians = mediansFrom(records)
    assert.equal(medians.get('e2e/a.e2e.mjs'), 4_500, '两次运行 8s 和 2s，中位是 5s 取整为 4.5s')
    assert.equal(medians.get('e2e/b.e2e.mjs'), 500)
  })

  test('defaultShards：核数的一半，最多 4，最少 1', () => {
    assert.equal(defaultShards(12), 4)
    assert.equal(defaultShards(8), 4)
    assert.equal(defaultShards(7), 3)
    assert.equal(defaultShards(2), 1)
    assert.equal(defaultShards(1), 1)
  })

  test('resolveSelection：按名字找文件，先认文件名本身再认包含，找不到就报错', () => {
    const files = ['e2e/rail.e2e.mjs', 'e2e/copy.e2e.mjs', 'e2e/delete.e2e.mjs', 'e2e/motion-rail.e2e.mjs']
    // The file's own stem wins: `rail` is rail.e2e.mjs, not also motion-rail.
    assert.deepEqual(resolveSelection(['rail'], files), ['e2e/rail.e2e.mjs'])
    assert.deepEqual(resolveSelection(['copy', 'rail'], files), ['e2e/copy.e2e.mjs', 'e2e/rail.e2e.mjs'])
    assert.deepEqual(resolveSelection(['e2e/copy.e2e.mjs'], files), ['e2e/copy.e2e.mjs'], '整条路径也认')
    assert.deepEqual(resolveSelection(['rail.e2e.mjs'], files), ['e2e/rail.e2e.mjs'], '文件名也认')
    assert.deepEqual(resolveSelection(['copy', 'copy'], files), ['e2e/copy.e2e.mjs'], '重复的只跑一次')
    // A word with no file of its own takes the files whose name contains it.
    assert.deepEqual(resolveSelection(['dele'], files), ['e2e/delete.e2e.mjs'])
    assert.deepEqual(resolveSelection(['motion-'], files), ['e2e/motion-rail.e2e.mjs'])
    assert.throws(() => resolveSelection(['nothing'], files), /没有匹配 nothing/)
  })

  test('e2eFiles：列出来的都是 e2e/*.e2e.mjs', () => {
    const files = e2eFiles()
    assert.ok(files.length > 30, `e2e 文件太少：${files.length}`)
    assert.ok(files.includes('e2e/dbg-session.e2e.mjs'))
    assert.ok(files.every((file) => file.startsWith('e2e/') && file.endsWith('.e2e.mjs')))
    assert.deepEqual(files, [...files].sort())
  })

  test('countsFrom：node 的 spec 汇总行是合并摘要的数字来源', () => {
    const output = ['✔ one (1ms)', '✖ two (2ms)', 'ℹ tests 3', 'ℹ pass 2', 'ℹ fail 1', 'ℹ duration_ms 50'].join('\n')
    assert.deepEqual(countsFrom(output), { pass: 2, fail: 1 })
    assert.deepEqual(countsFrom(''), { pass: 0, fail: 0 })
    // A test whose own output looks like a count line must not be counted.
    assert.deepEqual(countsFrom('✔ ℹ pass 9 (1ms)'), { pass: 0, fail: 0 })
  })

  test('summaryText：一片失败就写清是哪一片、为什么，失败清单指到测试', () => {
    const results = [
      { index: 0, files: ['e2e/a.e2e.mjs'], logPath: '/repo/.test-runs/shards/1-1.log', code: 0, counts: { pass: 2, fail: 0 }, ms: 4_000 },
      { index: 1, files: ['e2e/b.e2e.mjs'], logPath: '/repo/.test-runs/shards/1-2.log', code: 1, counts: { pass: 0, fail: 1 }, ms: 6_000 }
    ]
    const records = [
      { file: 'e2e/a.e2e.mjs', test: '甲', ok: true, ms: 4_000, t: 10_000 },
      { file: 'e2e/b.e2e.mjs', test: '乙', ok: false, ms: 6_000, t: 16_000, error: 'Expected 1 to equal 2' }
    ]
    const text = summaryText({ shards: 2, results, records, wallMs: 6_500, budgetMs: BUDGET_MS.e2eAll })
    assert.match(text, /e2e 分片：2 片，2 个文件/)
    assert.match(text, /片 1： 1 个文件，4\.0s，2 通过 0 失败，通过/)
    assert.match(text, /片 2： 1 个文件，6\.0s，0 通过 1 失败，失败（退出码 1）/)
    assert.match(text, /输出：.*shards\/1-2\.log/)
    assert.match(text, /1 通过 1 失败，墙钟 6\.5s（预算 480\.0s）/)
    assert.match(text, /✖ e2e\/b\.e2e\.mjs › 乙：Expected 1 to equal 2/)
    assert.doesNotMatch(text, /超预算/)
  })

  test('summaryText：超预算与「跑完但没记录」都说出来', () => {
    const results = [{ index: 0, files: ['e2e/a.e2e.mjs'], logPath: 'x', code: 0, counts: { pass: 1, fail: 0 }, ms: 1_000 }]
    const records = [{ file: 'e2e/other.e2e.mjs', test: '丙', ok: true, ms: 1_000, t: 1_000 }]
    const text = summaryText({ shards: 1, results, records, wallMs: BUDGET_MS.e2eAll + 1, budgetMs: BUDGET_MS.e2eAll })
    assert.match(text, /超预算/)
    assert.match(text, /注意：第 1 片跑完但没有写出记录/)
  })

  test('parseCli：文件和参数一起给，参数不吞掉文件名', () => {
    assert.deepEqual(parseCli(['rail', 'copy']), {
      terms: ['rail', 'copy'],
      flags: { build: true, shards: undefined, timeoutMs: 900_000 }
    })
    const parsed = parseCli(['--shards', '2', '--no-build', 'rail', '--timeout', '120'])
    assert.deepEqual(parsed.terms, ['rail'])
    assert.equal(parsed.flags.shards, 2)
    assert.equal(parsed.flags.build, false)
    assert.equal(parsed.flags.timeoutMs, 120_000)
    assert.deepEqual(parseCli(['--shards=3']).flags.shards, 3)
    assert.throws(() => parseCli(['--wat']), /不认识的参数/)
  })
})

// ---------------------------------------------------------------------------
// The dbg matrix and its report (`scripts/debug/matrix.mjs`, `render.mjs`)
//
// Part of the same promise as the helpers: a matrix that loses the place, or a
// `--md` that prints 「2 项」 instead of the violations, is a report nobody can
// act on. The pure half is here; the live half is the acceptance sequence in
// the delivery report.
// ---------------------------------------------------------------------------

describe('dbg matrix', () => {
  test('planCell：每格先改尺寸、再改主题；没有自己的 goto 就回到记住的地方', () => {
    const cell = { width: 900, height: 800, theme: 'dark' }
    // A theme change is a reload, and a reload lands in a plain conversation
    // (§四 rule 7): without this goto the second cell of a matrix would measure
    // the wrong place — the exact bug this task fixes.
    assert.deepEqual(planCell(cell, [{ cmd: 'audit' }], { place: { kind: 'manuscript', projectId: 'p', folder: 'f' } }), [
      { cmd: 'size', w: 900, h: 800 },
      { cmd: 'theme', theme: 'dark' },
      { cmd: 'goto', place: { kind: 'manuscript', projectId: 'p', folder: 'f' } },
      { cmd: 'audit' }
    ])
    // The goto's own state travels with it: `--state overlay:exportMenu` has to
    // survive the reload too, or a matrix of one overlay measures a closed one.
    assert.deepEqual(
      planCell(cell, [{ cmd: 'audit' }], { place: { kind: 'manuscript', projectId: 'p', folder: 'f' }, state: { kind: 'overlay', overlay: 'exportMenu' } })[2],
      { cmd: 'goto', place: { kind: 'manuscript', projectId: 'p', folder: 'f' }, state: { kind: 'overlay', overlay: 'exportMenu' } }
    )
    // A cell that gotos itself must not do it twice.
    assert.deepEqual(planCell(cell, [{ cmd: 'goto', place: { kind: 'library' } }, { cmd: 'snapshot' }], { place: { kind: 'manuscript' } }), [
      { cmd: 'size', w: 900, h: 800 },
      { cmd: 'theme', theme: 'dark' },
      { cmd: 'goto', place: { kind: 'library' } },
      { cmd: 'snapshot' }
    ])
    // Nothing remembered (a fresh session): no goto to invent.
    assert.deepEqual(planCell(cell, [{ cmd: 'snapshot' }], null), [
      { cmd: 'size', w: 900, h: 800 },
      { cmd: 'theme', theme: 'dark' },
      { cmd: 'snapshot' }
    ])
  })

  test('viewportOfReplies：报的是桥量到的大小和主题，不是这一格要的', () => {
    const entry = { width: 900, height: 800, theme: 'light' }
    const fromSnapshot = viewportOfReplies(
      [
        { command: { cmd: 'size' }, reply: { ok: true } },
        { command: { cmd: 'snapshot' }, reply: { ok: true, data: { viewport: { w: 896, h: 800, theme: 'dark' } } } }
      ],
      entry
    )
    assert.deepEqual(fromSnapshot, { w: 896, h: 800, theme: 'dark' }, '量到什么就报什么')
    // Nothing measured (the cell failed early): say what the cell was set to,
    // rather than nothing at all.
    assert.deepEqual(viewportOfReplies([{ command: { cmd: 'audit' }, reply: { ok: false } }], entry), {
      w: 900,
      h: 800,
      theme: 'light'
    })
  })

  const snap = (place, boxes) => ({
    place,
    landmarks: Object.entries(boxes).map(([key, rect]) => {
      const match = /^(.*?)(?:\[(\d+)\])?$/.exec(key)
      return { id: match[1], index: Number(match[2] ?? 0), border: { x: 0, y: 0, w: 0, h: 0, ...rect } }
    })
  })

  test('geometryTable：一行一个地标，一列一格；缺的那格是 —', () => {
    const cells = [
      { cell: '900x800/light', ok: true, data: snap('manuscript', { sheet: { x: 284, w: 552 }, 'rail-row': { x: 23, w: 188 }, 'rail-row[1]': { x: 23, w: 188 }, 'note-button': { x: 826, y: 758 } }) },
      { cell: '1600x800/light', ok: true, data: snap('manuscript', { sheet: { x: 274, w: 1272 } }) }
    ]
    const geometry = geometryTable(cells)
    assert.deepEqual(geometry.columns, ['900x800/light', '1600x800/light'])
    const rows = Object.fromEntries(geometry.rows.map((row) => [row.landmark, row]))
    assert.equal(rows.sheet.values[0], '284 / 552')
    assert.equal(rows.sheet.values[1], '274 / 1272')
    // The declared row order is part of the report: the paper first, the rail
    // after, so a person reads the page's own columns before its navigation.
    const order = geometry.rows.map((row) => row.landmark)
    assert.ok(order.indexOf('sheet') < order.indexOf('rail-row'), `行的顺序不对：${order.join('、')}`)
    assert.deepEqual(
      order.filter((key) => key.startsWith('rail-row')),
      ['rail-row', 'rail-row[1]'],
      '索引按数字排'
    )
    // `y` where the design cares about it, and only there.
    assert.deepEqual(rows['note-button'].axes, ['x', 'y'])
    assert.equal(rows['note-button'].values[1], '—', '第二格没有这个地标，就是 —')
    assert.deepEqual(rows.sheet.axes, ['x', 'w'])
    // A landmark the declared list does not name is still shown, last.
    const extra = geometryTable([
      { cell: 'a', ok: true, data: snap('notes', { 'something-new': { x: 1, w: 2 } }) }
    ])
    assert.equal(extra.rows.at(-1).landmark, 'something-new')
    // No snapshot at all (a shot matrix): no geometry table.
    assert.equal(geometryTable([{ cell: 'a', ok: true, data: [{ path: 'x.png' }] }]), null)
  })

  test('violationsTable：同一处违例在几格里一模一样就并成一行，列出各自的格', () => {
    const same = { check: 'name', place: 'manuscript', target: 'rail-row', measured: 'title=x', expected: 'data-name' }
    const other = { ...same, target: 'page-title', measured: 'title=y' }
    const entries = [
      { cell: '900x800/light', ok: true, data: [same] },
      { cell: '1600x800/light', ok: true, data: [same, other] },
      { cell: '900x800/light/failed', ok: false, error: 'boom', data: null }
    ]
    const grouped = violationsTable(entries)
    assert.equal(grouped.length, 2)
    assert.deepEqual(grouped[0].cells, ['900x800/light', '1600x800/light'])
    assert.deepEqual(grouped[1].cells, ['1600x800/light'])
    assert.equal(grouped[0].place, 'manuscript', '地方跟着违例走，不跟着格')
  })

  test('--md：goto/snapshot 的矩阵是几何表，audit 的矩阵是违例表', () => {
    const cells = [
      { cell: '900x800/light', ok: true, data: snap('manuscript', { sheet: { x: 284, w: 552 } }), ms: 365 },
      { cell: '1600x800/light', ok: true, data: snap('manuscript', { sheet: { x: 274, w: 1272 } }), ms: 357 }
    ]
    const geometry = renderMarkdown({ command: 'goto', data: { cells } })
    assert.match(geometry, /\| 地标 \| 900x800\/light \| 1600x800\/light \|/)
    assert.match(geometry, /\| sheet（x \/ w） \| 284 \/ 552 \| 274 \/ 1272 \|/)
    // A shot matrix has no geometry: the summary table, not an empty grid.
    const shot = renderMarkdown({
      command: 'shot',
      data: { cells: [{ cell: '900x800/light', ok: true, data: { path: 'a.png' }, ms: 20 }] }
    })
    assert.match(shot, /\| 格 \| 状态 \| 用时 ms \| 摘要 \|/)
    assert.match(shot, /a\.png/)
    // The audit matrix: every violation with its cells; the single one has no
    // 格 column, because a single audit is about one page.
    const violation = { check: 'overflow', place: 'manuscript', target: 'sheet', measured: '357 > 328', expected: '==' }
    const matrix = renderMarkdown({
      command: 'audit',
      data: { cells: [{ cell: '900x800/light', ok: true, data: [violation], ms: 10 }] },
      auditEntries: [{ cell: '900x800/light', ok: true, data: [violation] }]
    })
    assert.match(matrix, /\| 检查 \| 地方 \| 目标 \| 格 \| 实测 \| 期望 \|/)
    assert.match(matrix, /900x800\/light/)
    const single = renderMarkdown({
      command: 'audit',
      data: [violation],
      auditEntries: [{ cell: '—', ok: true, data: [violation] }]
    })
    assert.match(single, /\| 检查 \| 地方 \| 目标 \| 实测 \| 期望 \|/)
    assert.match(single, /manuscript/)
    assert.doesNotMatch(single, /—/)
    assert.equal(renderMarkdown({ command: 'audit', data: [], auditEntries: [{ cell: '—', ok: true, data: [] }] }), '没有违例。')
  })

  test('--md：失败的格子和「矩阵跑完已放回」都写在表下面', () => {
    const text = renderMarkdown({
      command: 'goto',
      data: {
        cells: [{ cell: '900x800/light', ok: false, error: 'bridge missing', ms: 1 }],
        restored: { width: 1280, height: 800, theme: 'light' }
      }
    })
    assert.match(text, /### 失败的格子/)
    assert.match(text, /bridge missing/)
    assert.match(text, /已把会话放回 1280x800 light/)
  })
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { needMissing, normalizeKeys, parseAct, parseArgs, parseGeomTarget, parseNeed } from '../scripts/debug/args.mjs'
import { compactManuscript } from '../scripts/debug/doc.mjs'
import { STEP_COMMANDS, parseRunSteps, runSteps } from '../scripts/debug/runScript.mjs'

/**
 * `pnpm dbg run` and the act shorthands it depends on, as data.
 *
 * A script is a person's three or four commands in one process, so the things
 * worth pinning are the ones that would otherwise fail halfway through a real
 * run: which steps are allowed, what a step turns into, and the promise that the
 * first failure ends the run instead of carrying on into a session that is no
 * longer in the state the later steps assume.
 */

test('parseRunSteps：数组步骤是子命令和它的参数', () => {
  const steps = parseRunSteps(
    JSON.stringify([
      ['goto', 'manuscript:HSISR-方法'],
      ['act', 'click:we-image'],
      ['doc', '--compact'],
      ['geom', 'we-page[0]']
    ])
  )
  assert.deepEqual(steps, [
    { kind: 'command', cmd: 'goto', args: ['manuscript:HSISR-方法'] },
    { kind: 'command', cmd: 'act', args: ['click:we-image'] },
    { kind: 'command', cmd: 'doc', args: ['--compact'] },
    { kind: 'command', cmd: 'geom', args: ['we-page[0]'] }
  ])
})

test('parseRunSteps：eval 与 evalFile 两种对象步骤', () => {
  const steps = parseRunSteps(
    JSON.stringify([{ eval: 'document.title' }, { evalFile: '/tmp/probe.js' }])
  )
  assert.deepEqual(steps, [
    { kind: 'eval', js: 'document.title' },
    { kind: 'evalFile', path: '/tmp/probe.js' }
  ])
})

test('parseRunSteps：eval 步骤可以带 need，先断言状态到了', () => {
  const steps = parseRunSteps(
    JSON.stringify([
      { eval: 'document.title', need: ['[data-landmark=right-pane]'] },
      { evalFile: '/tmp/probe.js', need: ['[data-landmark=we-page]', '[data-landmark=page-head]'] }
    ])
  )
  assert.deepEqual(steps, [
    { kind: 'eval', js: 'document.title', need: ['[data-landmark=right-pane]'] },
    {
      kind: 'evalFile',
      path: '/tmp/probe.js',
      need: ['[data-landmark=we-page]', '[data-landmark=page-head]']
    }
  ])
  // The same assertion on the command line, as an array step: one flag, one list.
  assert.deepEqual(parseRunSteps(JSON.stringify([['eval', '--need', '[data-landmark]', '1+1']])), [
    { kind: 'command', cmd: 'eval', args: ['--need', '[data-landmark]', '1+1'] }
  ])
})

test('parseNeed：可重复，空选择器是错误而不是永远通过的断言', () => {
  assert.deepEqual(parseNeed(undefined), [])
  assert.deepEqual(parseNeed('[data-landmark=right-pane]'), ['[data-landmark=right-pane]'])
  const { flags } = parseArgs(['eval', '--need', 'a', '--need', 'b', '1+1'])
  assert.deepEqual(parseNeed(flags.need), ['a', 'b'])
  assert.deepEqual(parseNeed([' a ', 'b']), ['a', 'b'])
  assert.throws(() => parseNeed('  '), /--need 需要一个 CSS 选择器/)
  assert.throws(() => parseNeed(['a', 3]), /--need 需要一个 CSS 选择器/)
  // A script's `need` is the same list: not an array of one is still an error.
  assert.throws(() => parseRunSteps('[{"eval":"1","need":[""]}]'), /--need 需要一个 CSS 选择器/)
})

test('needMissing：没匹配到、匹配到但不可见，都算状态没到', () => {
  // The verdict the CLI acts on: nothing visible means the eval is not run.
  assert.deepEqual(
    needMissing([
      { selector: '[data-landmark=right-pane]', matched: 0, visible: false },
      { selector: '[data-landmark=we-page]', matched: 1, visible: true }
    ]),
    ['[data-landmark=right-pane]']
  )
  assert.deepEqual(needMissing([{ selector: 'a', matched: 2, visible: true }]), [])
  assert.deepEqual(needMissing([]), [])
})

test('parseRunSteps：空脚本是一个空运行，不是错误', () => {
  assert.deepEqual(parseRunSteps('[]'), [])
})

test('parseRunSteps：不是 JSON、不是数组、空步骤都说出原因', () => {
  assert.throws(() => parseRunSteps('goto x'), /脚本不是 JSON/)
  assert.throws(() => parseRunSteps('{"eval":"1"}'), /步骤的数组/)
  assert.throws(() => parseRunSteps('["goto"]'), /步骤要是参数数组/)
  assert.throws(() => parseRunSteps('[[]]'), /步骤的第一项/)
  assert.throws(() => parseRunSteps('[[null]]'), /步骤的第一项/)
  assert.throws(() => parseRunSteps('[{"eval":"  "}]'), /对象步骤只能是/)
  assert.throws(() => parseRunSteps('[{"cmd":"goto"}]'), /对象步骤只能是/)
  assert.throws(() => parseRunSteps('[42]'), /步骤要是参数数组/)
})

test('parseRunSteps：脚本自己不能开始或结束会话', () => {
  for (const cmd of ['start', 'stop', 'ls', 'run', 'note', 'usage']) {
    assert.throws(
      () => parseRunSteps(JSON.stringify([[cmd]])),
      /会话的开始和结束由 run 自己负责|这一步不是对一个会话做功|不是认识的命令/
    )
  }
  assert.throws(() => parseRunSteps('[["bogus"]]'), /不是认识的命令/)
})

test('parseRunSteps：报错指到第几步', () => {
  assert.throws(() => parseRunSteps('[ ["goto","x"], 42 ]'), /第 2 步/)
  assert.throws(() => parseRunSteps('[ ["goto","x"], ["bogus"] ]'), /第 2 步：不是认识的命令/)
})

test('STEP_COMMANDS：脚本能用的就是作用在一个会话上的那些命令', () => {
  assert.deepEqual(STEP_COMMANDS, [
    'goto',
    'snapshot',
    'audit',
    'act',
    'shot',
    'eval',
    'size',
    'theme',
    'reload',
    'events',
    'doc',
    'geom'
  ])
})

test('runSteps：每步的结果按顺序留下', async () => {
  const seen = []
  const outcome = await runSteps(
    [{ kind: 'command', cmd: 'goto', args: ['manuscript:开题报告'] }, { kind: 'eval', js: '1+1' }],
    async (step) => {
      seen.push(step.cmd ?? step.kind)
      return { ok: true, data: step.kind === 'eval' ? 2 : { place: 'x' }, ms: 7 }
    }
  )
  assert.equal(outcome.ok, true)
  assert.equal(outcome.stoppedAt, null)
  assert.deepEqual(seen, ['goto', 'eval'])
  assert.deepEqual(
    outcome.results.map((entry) => [entry.step.cmd, entry.ok, entry.data]),
    [
      ['goto', true, { place: 'x' }],
      ['eval', true, 2]
    ]
  )
})

test('runSteps：第一步失败就停，后面的步骤没有跑', async () => {
  const ran = []
  const outcome = await runSteps(
    [
      { kind: 'command', cmd: 'goto', args: ['manuscript:开题报告'] },
      { kind: 'command', cmd: 'act', args: ['click:we-image'] },
      { kind: 'command', cmd: 'doc', args: ['--compact'] }
    ],
    async (step) => {
      ran.push(step.cmd)
      if (step.cmd === 'act') return { ok: false, error: 'planAct：页面上没有 we-image[0]', ms: 3 }
      return { ok: true, data: step.cmd, ms: 1 }
    }
  )
  assert.deepEqual(ran, ['goto', 'act'])
  assert.equal(outcome.ok, false)
  assert.equal(outcome.stoppedAt, 1)
  assert.equal(outcome.results.length, 2)
  assert.equal(outcome.results[1].error, 'planAct：页面上没有 we-image[0]')
  assert.deepEqual(outcome.results[1].step, { cmd: 'act', args: ['click:we-image'] })
})

test('runSteps：抛出的异常也是某一步的失败，不是整轮运行崩掉', async () => {
  const outcome = await runSteps([{ kind: 'eval', js: 'boom()' }], async () => {
    throw new Error('boom is not defined')
  })
  assert.equal(outcome.ok, false)
  assert.equal(outcome.results[0].ok, false)
  assert.equal(outcome.results[0].error, 'boom is not defined')
  assert.deepEqual(outcome.results[0].step, { cmd: 'eval', args: ['boom()'] })
})

test('runSteps：每步回调拿到和结果里一样的条目', async () => {
  const logged = []
  await runSteps([{ kind: 'command', cmd: 'snapshot', args: [] }], async () => ({ ok: true, data: {}, ms: 5 }), {
    onStep: (entry) => logged.push(entry)
  })
  assert.equal(logged.length, 1)
  assert.deepEqual(logged[0].step, { cmd: 'snapshot', args: [] })
  assert.equal(logged[0].ms, 5)
})

test('normalizeKeys：Shift-ArrowDown 与 Shift+ArrowDown 是同一个键', () => {
  assert.equal(normalizeKeys('Shift-ArrowDown'), 'Shift+ArrowDown')
  assert.equal(normalizeKeys('Shift+ArrowDown'), 'Shift+ArrowDown')
  assert.equal(normalizeKeys('Meta-a'), 'Meta+a')
  assert.equal(normalizeKeys('Control-Shift-z'), 'Control+Shift-z')
})

test('normalizeKeys：没有修饰键的键原样留着', () => {
  assert.equal(normalizeKeys('Enter'), 'Enter')
  assert.equal(normalizeKeys('ArrowDown'), 'ArrowDown')
  assert.equal(normalizeKeys('F2'), 'F2')
  // Not a chord: a key name with a dash in it belongs to Playwright, which will
  // either know it or say it does not.
  assert.equal(normalizeKeys('Page-Down'), 'Page-Down')
  assert.throws(() => normalizeKeys('  '), /key: 后面缺少按键/)
})

test('parseAct：key 两种写法都到这里归一', () => {
  assert.deepEqual(parseAct('key:Shift-ArrowDown'), { kind: 'key', keys: 'Shift+ArrowDown' })
  assert.deepEqual(parseAct('key:Meta-a'), { kind: 'key', keys: 'Meta+a' })
  assert.deepEqual(parseAct('key:Enter'), { kind: 'key', keys: 'Enter' })
})

test('parseAct：type 打任何文字，空格和中文原样保留', () => {
  assert.deepEqual(parseAct('type:中文测试'), { kind: 'type', text: '中文测试' })
  // The shorthand itself is trimmed (a shell line's spaces are not text).
  assert.deepEqual(parseAct('type: 甲'), { kind: 'type', text: ' 甲' })
  assert.throws(() => parseAct('type:'), /type: 后面缺少要输入的文字/)
  assert.throws(() => parseAct('type:   '), /type: 后面缺少要输入的文字/)
})

test('parseAct：rclick 和 click 一样认地标、下标与控制名', () => {
  assert.deepEqual(parseAct('rclick:we-image'), { kind: 'rclick', landmark: 'we-image' })
  assert.deepEqual(parseAct('rclick:we-table[1]'), { kind: 'rclick', landmark: 'we-table', index: 1 })
  assert.deepEqual(parseAct('rclick:popover control=Word'), {
    kind: 'rclick',
    landmark: 'popover',
    control: 'Word'
  })
})

test('parseGeomTarget：小写连字符是地标，其余是 CSS 选择器', () => {
  assert.deepEqual(parseGeomTarget('we-page[0]'), { kind: 'landmark', landmark: 'we-page', index: 0 })
  assert.deepEqual(parseGeomTarget('sheet-text'), { kind: 'landmark', landmark: 'sheet-text' })
  assert.deepEqual(parseGeomTarget('.we-sheet'), { kind: 'css', selector: '.we-sheet' })
  assert.deepEqual(parseGeomTarget('[data-landmark="we-page"]'), {
    kind: 'css',
    selector: '[data-landmark="we-page"]'
  })
  assert.throws(() => parseGeomTarget(''), /geom 需要一个地标或 CSS 选择器/)
})

test('compactManuscript：每块一行，属性只留非默认值', () => {
  const compact = compactManuscript({
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', attrs: { align: null }, content: [{ type: 'text', text: '开题报告' }] },
        {
          type: 'heading',
          attrs: { level: 1, align: 'left', id: null, numbered: true },
          content: [{ type: 'text', text: '研究背景与意义' }]
        },
        {
          type: 'paragraph',
          attrs: { align: null, indentFirst: null, indentLeft: 2 },
          content: [{ type: 'text', text: '第一段' }]
        }
      ]
    }
  })
  assert.equal(compact.selection, null)
  assert.deepEqual(compact.blocks, [
    { type: 'title', text: '开题报告' },
    { type: 'heading', attrs: { level: 1, align: 'left' }, text: '研究背景与意义' },
    { type: 'paragraph', attrs: { indentLeft: 2 }, text: '第一段' }
  ])
})

test('compactManuscript：文字截到 40 字，选区带 from/to', () => {
  const compact = compactManuscript(
    { type: 'paragraph', attrs: {}, content: [{ type: 'text', text: '一'.repeat(80) }] },
    { selection: { from: 4, to: 12, text: '一二三四五六七八' } }
  )
  assert.equal(compact.blocks[0].text.length, 40)
  assert.deepEqual(compact.selection, { from: 4, to: 12 })
})

test('compactManuscript：空文档是空块表，不是崩', () => {
  assert.deepEqual(compactManuscript({ doc: { type: 'doc', content: [] } }), {
    selection: null,
    blocks: []
  })
})

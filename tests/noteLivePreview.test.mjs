import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorState } from '@codemirror/state'
import {
  insertNewlineContinueMarkupCommand,
  markdown,
  markdownLanguage
} from '@codemirror/lang-markdown'

import { computeLivePreview, toggleTask } from '../src/renderer/src/noteLivePreview.ts'

const cursorAt = (text, needle, offset = 0) => {
  const from = text.indexOf(needle)
  assert.notEqual(from, -1, `fixture is missing ${needle}`)
  return { from: from + offset, to: from + offset }
}

const hiddenSource = (text, preview) => preview.hidden.map((range) => text.slice(range.from, range.to))

const markedSource = (text, preview) => preview.dimmed.map((range) => text.slice(range.from, range.to))

const sample = `# Heading

**bold** *italic* \`inline\` ~~strike~~

> a quote

- bullet
1. one
- [ ] task
- [x] done

[text](https://example.com "title")

---

\`\`\`js
const x = 1
\`\`\`
`

test('实时预览：光标外的记号藏起来，光标行露出原文', () => {
  const text = '# Heading\n\n**bold** and *italic* and `inline`\n'
  const away = computeLivePreview(text, [{ from: text.length, to: text.length }])
  assert.ok(hiddenSource(text, away).includes('# '))
  assert.ok(hiddenSource(text, away).includes('**'))
  assert.ok(hiddenSource(text, away).includes('*'))
  assert.ok(hiddenSource(text, away).includes('`'))
  assert.equal(away.dimmed.length, 0)

  const onHeading = computeLivePreview(text, [{ from: 0, to: 0 }])
  assert.deepEqual(
    onHeading.dimmed.find((range) => text.slice(range.from, range.to) === '#'),
    { from: 0, to: 1 }
  )
  assert.equal(hiddenSource(text, onHeading).includes('# '), false)
  // Moving to the heading line must not reveal marks on other lines.
  assert.ok(hiddenSource(text, onHeading).includes('**'))
  assert.ok(hiddenSource(text, onHeading).includes('`'))
})

test('实时预览：选中多行时，这些行的记号都露出来', () => {
  const text = '**bold**\n*italic*\n'
  const start = text.indexOf('**') + 1
  const end = text.indexOf('*italic*') + 2
  const preview = computeLivePreview(text, [{ from: start, to: end }])
  assert.deepEqual(
    markedSource(text, preview).filter((mark) => mark === '**' || mark === '*').sort(),
    ['*', '*', '**', '**']
  )
  assert.equal(hiddenSource(text, preview).some((mark) => mark === '**' || mark === '*'), false)
})

test('实时预览：链接只露出文字，地址和括号藏起来', () => {
  const text = 'before [text](https://example.com "title") after\n'
  const link = computeLivePreview(text, [{ from: text.length, to: text.length }])
  assert.deepEqual(link.links, [
    {
      from: text.indexOf('text'),
      to: text.indexOf('text') + 4,
      href: 'https://example.com'
    }
  ])
  assert.ok(hiddenSource(text, link).includes('['))
  assert.ok(hiddenSource(text, link).includes('](https://example.com "title")'))
  assert.equal(hiddenSource(text, link).includes('text'), false)
})

test('实时预览：列表用真正的圆点、编号和复选框，编辑行保留原文', () => {
  const text = '- bullet\n1. one\n- [ ] task\n- [x] done\n'
  const away = computeLivePreview(text, [{ from: text.length, to: text.length }])
  assert.deepEqual(
    away.widgets.map((widget) => [widget.kind, widget.text, widget.checked]),
    [
      ['bullet', '•', undefined],
      ['ordered', '1.', undefined],
      ['task', '', false],
      ['task', '', true]
    ]
  )
  assert.ok(away.lines.some((line) => line.className.includes('cm-note-list-d1')))

  const onBullet = computeLivePreview(text, [{ from: 0, to: 0 }])
  assert.equal(onBullet.widgets.some((widget) => widget.kind === 'bullet'), false)
  assert.ok(markedSource(text, onBullet).includes('-'))
  // The other list rows are still rendered as markers.
  assert.ok(onBullet.widgets.some((widget) => widget.kind === 'ordered'))
})

test('实时预览：复选框改的是中间那个字符', () => {
  const text = '- [ ] task\n'
  const preview = computeLivePreview(text, [{ from: text.length, to: text.length }])
  const task = preview.widgets.find((widget) => widget.kind === 'task')
  assert.ok(task)
  assert.equal(text.slice(task.markerFrom, task.markerTo), '[ ]')
  const checked = toggleTask(text, task.markerFrom, task.markerTo)
  assert.deepEqual(checked, { from: text.indexOf('[') + 1, to: text.indexOf('[') + 2, insert: 'x' })
  assert.equal(
    `${text.slice(0, checked.from)}${checked.insert}${text.slice(checked.to)}`,
    '- [x] task\n'
  )
  const unchecked = toggleTask('- [x] task\n', task.markerFrom, task.markerTo)
  assert.deepEqual(unchecked, { from: 3, to: 4, insert: ' ' })
  assert.equal(toggleTask('- [z] task\n', task.markerFrom, task.markerTo), null)
})

test('实时预览：引用、代码围栏、分隔线和标题各有自己的行', () => {
  const away = computeLivePreview(sample, [{ from: sample.length, to: sample.length }])
  const hidden = hiddenSource(sample, away)
  assert.ok(hidden.includes('> '))
  assert.ok(hidden.includes('```'))
  assert.ok(hidden.includes('js'))
  assert.ok(hidden.includes('---'))
  assert.ok(away.lines.some((line) => line.className === 'cm-note-h1'))
  assert.ok(away.lines.some((line) => line.className.includes('cm-note-quote')))
  assert.ok(away.lines.some((line) => line.className.includes('cm-note-code')))
  assert.ok(away.lines.some((line) => line.className === 'cm-note-rule'))
  assert.ok(away.lines.filter((line) => line.className === 'cm-note-fence-hidden').length === 2)

  const onFence = computeLivePreview(sample, [
    cursorAt(sample, '```js', 1)
  ])
  assert.ok(hiddenSource(sample, onFence).includes('```js') === false)
  assert.equal(
    onFence.lines.some((line) => line.from === sample.indexOf('```js') && line.className === 'cm-note-fence-hidden'),
    false
  )
})

test('实时预览：所有替换区间互不重叠', () => {
  const preview = computeLivePreview(sample, [{ from: 0, to: 0 }])
  const ranges = [...preview.hidden, ...preview.widgets].sort(
    (a, b) => a.from - b.from || a.to - b.to
  )
  for (let index = 1; index < ranges.length; index++) {
    assert.ok(
      ranges[index].from >= ranges[index - 1].to,
      `overlap: ${sample.slice(ranges[index - 1].from, ranges[index - 1].to)} / ${sample.slice(
        ranges[index].from,
        ranges[index].to
      )}`
    )
  }
})

test('实时预览：光标落在任何一行，替换区间都不重叠', () => {
  const starts = [0]
  for (let at = 0; at < sample.length; at++) if (sample[at] === '\n') starts.push(at + 1)
  for (const at of [...starts, sample.length]) {
    const preview = computeLivePreview(sample, [{ from: at, to: at }])
    const ranges = [...preview.hidden, ...preview.widgets].sort(
      (a, b) => a.from - b.from || a.to - b.to
    )
    for (let index = 1; index < ranges.length; index++) {
      assert.ok(
        ranges[index].from >= ranges[index - 1].to,
        `overlap at ${at}: ${sample.slice(ranges[index - 1].from, ranges[index - 1].to)} / ${sample.slice(
          ranges[index].from,
          ranges[index].to
        )}`
      )
    }
  }
})

test('笔记原文：编辑器状态逐字节保留所有构造', () => {
  const state = EditorState.create({ doc: sample })
  assert.equal(state.doc.toString(), sample)
  // Preview computation reads the source and never writes it.
  computeLivePreview(sample, [{ from: 0, to: sample.length }])
  assert.equal(sample, state.doc.toString())
})

test('列表：回车续写；空项回车结束列表', () => {
  const extensions = [markdown({ base: markdownLanguage, addKeymap: false })]
  const run = (doc, head) => {
    const state = EditorState.create({ doc, selection: { anchor: head }, extensions })
    let next = null
    const handled = insertNewlineContinueMarkupCommand({ nonTightLists: false })({
      state,
      dispatch: (transaction) => {
        next = transaction.state
      }
    })
    return { handled, next }
  }

  const continued = run('- one', 5)
  assert.equal(continued.handled, true)
  assert.equal(continued.next?.doc.toString(), '- one\n- ')
  assert.equal(continued.next?.selection.main.head, 8)

  const ended = run('- one\n- ', 8)
  assert.equal(ended.handled, true)
  assert.equal(ended.next?.doc.toString(), '- one\n')
  assert.equal(ended.next?.selection.main.head, 6)

  const ordered = run('1. one', 6)
  assert.equal(ordered.next?.doc.toString(), '1. one\n2. ')
})

const formulas = (preview) => preview.math.map((math) => [math.kind, math.tex, math.active])

test('实时预览：行内公式在光标外换成公式，在光标里露出原文', () => {
  const text = '前 $E=mc^2$ 后\n'
  const away = computeLivePreview(text, [cursorAt(text, '后')])
  assert.deepEqual(formulas(away), [['inline', 'E=mc^2', false]])

  const inside = computeLivePreview(text, [cursorAt(text, 'E=mc^2', 2)])
  assert.deepEqual(formulas(inside), [['inline', 'E=mc^2', true]])

  // The widget is drawn while the caret is outside the formula's own text: a
  // caret on the closing `$` is inside it, one just before the opening `$` is
  // outside, and clicking the widget is what moves the caret in.
  assert.equal(computeLivePreview(text, [cursorAt(text, '$')]).math[0].active, false)
  const close = text.lastIndexOf('$')
  assert.equal(computeLivePreview(text, [{ from: close, to: close }]).math[0].active, true)
  assert.equal(computeLivePreview(text, [{ from: close + 1, to: close + 1 }]).math[0].active, false)
})

test('实时预览：代码里的美元符号不是公式，转义的也不是', () => {
  const text = [
    '`$inline$` and ```$fence$```',
    '',
    '```js',
    'const price = "$code$"',
    '```',
    '',
    '    $indented$',
    '',
    'escaped \\$x\\$ still text, $real$ here',
    ''
  ].join('\n')
  const preview = computeLivePreview(text, [{ from: text.length, to: text.length }])
  assert.deepEqual(formulas(preview), [['inline', 'real', false]])
})

test('实时预览：价格的美元符号不是公式', () => {
  for (const text of [
    '价格 $5 到 $10，转义 \\$x\\$ 也不算\n',
    'it costs $5 and $6 today\n',
    'a padded $ x $ formula\n'
  ]) {
    assert.deepEqual(formulas(computeLivePreview(text, [{ from: 0, to: 0 }])), [], text)
  }
})

test('实时预览：$$…$$ 是块级公式，光标进入任一行就显示原文', () => {
  const text = '前文\n\n$$\n\\frac{a}{b}\n$$\n\n后文\n'
  const away = computeLivePreview(text, [cursorAt(text, '后文')])
  assert.deepEqual(formulas(away), [['display', '\\frac{a}{b}', false]])

  const single = '$$E=mc^2$$\n\n后文\n'
  assert.deepEqual(formulas(computeLivePreview(single, [cursorAt(single, '后文')])), [
    ['display', 'E=mc^2', false]
  ])

  for (const needle of ['$$\n\\frac', '\\frac', '$$\n\n后文']) {
    const preview = computeLivePreview(text, [cursorAt(text, needle)])
    assert.equal(preview.math[0].active, true, needle)
  }
  assert.equal(computeLivePreview(text, [cursorAt(text, '前文')]).math[0].active, false)
})

test('实时预览：两个公式首尾相接时各算各的，不会连成一个', () => {
  const text = '$$\na\n$$\n$$\nb\n$$\n'
  const preview = computeLivePreview(text, [{ from: text.length, to: text.length }])
  assert.deepEqual(formulas(preview), [
    ['display', 'a', false],
    ['display', 'b', false]
  ])
})

const table = [
  '| 量 | 值 |',
  '| :--- | ---: |',
  '| 能量 | $E=mc^2$ |',
  '| 质量 | **m** |',
  ''
].join('\n')

test('实时预览：表格拆出表头、对齐、行和每格里的公式', () => {
  const preview = computeLivePreview(table, [cursorAt(table, '| 量')])
  const [found] = preview.tables
  assert.ok(found)
  assert.equal(found.source, table.trimEnd())
  assert.deepEqual(found.align, ['left', 'right'])
  assert.deepEqual(found.header.map((cell) => cell.text), ['量', '值'])
  assert.deepEqual(found.rows.map((row) => row.map((cell) => cell.text)), [
    ['能量', '$E=mc^2$'],
    ['质量', '**m**']
  ])
  const formula = found.rows[0][1].math[0]
  assert.equal(formula.tex, 'E=mc^2')
  assert.equal(found.rows[0][1].text.slice(formula.from, formula.to), '$E=mc^2$')
})

test('实时预览：光标在表格里显示原文，在表格外整块换成表格', () => {
  const text = `${table}\n后文\n`
  const away = computeLivePreview(text, [cursorAt(text, '后文')])
  assert.equal(away.tables[0].active, false)
  // Nothing inside a rendered table carries a mark of its own.
  assert.equal(away.marks.length, 0)
  assert.equal(away.hidden.length, 0)

  const inside = computeLivePreview(text, [cursorAt(text, '| 能量')])
  assert.equal(inside.tables[0].active, true)
  assert.ok(inside.marks.some((mark) => mark.className === 'cm-note-strong'))

  // A caret on the header or on a body row keeps the source too.
  assert.equal(computeLivePreview(text, [cursorAt(text, '| 量')]).tables[0].active, true)
})

test('实时预览：公式和表格的替换区间与其他替换不重叠', () => {
  const text = [
    '# 标题 $a^2$',
    '',
    '**粗** 与 $x$ 和 $$y$$',
    '',
    '$$\n\\frac{a}{b}\n$$',
    '',
    table,
    '- 列表 $z$',
    '> 引用 $w$',
    ''
  ].join('\n')
  const starts = [0]
  for (let at = 0; at < text.length; at++) if (text[at] === '\n') starts.push(at + 1)
  for (const at of [...starts, text.length]) {
    const preview = computeLivePreview(text, [{ from: at, to: at }])
    const ranges = [
      ...preview.hidden,
      ...preview.widgets,
      ...preview.math.filter((math) => !math.active),
      ...preview.tables.filter((entry) => !entry.active)
    ].sort((a, b) => a.from - b.from || a.to - b.to)
    for (let index = 1; index < ranges.length; index++) {
      assert.ok(
        ranges[index].from >= ranges[index - 1].to,
        `overlap at ${at}: ${text.slice(ranges[index - 1].from, ranges[index - 1].to)} / ${text.slice(
          ranges[index].from,
          ranges[index].to
        )}`
      )
    }
  }
})

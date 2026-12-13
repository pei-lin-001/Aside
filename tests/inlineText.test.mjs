import assert from 'node:assert/strict'
import test from 'node:test'

import {
  inlinePieces,
  inlinePlain,
  inlineSource,
  looksLikeMath,
  messagePieces,
  stripInlineMarkdown
} from '../src/renderer/src/inlineText.ts'

/** The pieces as one comparable string: text as itself, math in dollars. */
const show = (source, max) =>
  inlinePieces(source, max)
    .map((piece) => (piece.kind === 'text' ? piece.text : `$${piece.tex}$`))
    .join('')

test('标题里的行内公式切出来，其余是文字', () => {
  assert.deepEqual(inlinePieces('矩阵的迹 $\\operatorname{tr}(A)$ 等于特征值之和'), [
    { kind: 'text', text: '矩阵的迹 ' },
    { kind: 'math', tex: '\\operatorname{tr}(A)' },
    { kind: 'text', text: ' 等于特征值之和' }
  ])
  // `\[…\]` and `\(…\)` are written by models just as often.
  assert.equal(show('先 \\[a^2\\] 再 $b_1$ 完'), '先 $a^2$ 再 $b_1$ 完')
  assert.equal(show('写成 \\(x+y\\) 就好'), '写成 $x+y$ 就好')
})

test('价格不是公式，两个价格也不会被配成一段公式', () => {
  assert.equal(show('价格 $5 与 $6，不便宜'), '价格 $5 与 $6，不便宜')
  assert.equal(looksLikeMath('5'), false)
  assert.equal(looksLikeMath('1,200'), false)
  assert.equal(looksLikeMath('a^2'), true)
  assert.equal(looksLikeMath('矩阵'), false)
})

test('代码里的 $ 不开公式，反引号去掉、内容留下', () => {
  assert.equal(show('用 `$HOME` 和 `foo_bar`'), '用 $HOME 和 foo_bar')
  // An unterminated backtick keeps the rest of the line as it was written.
  assert.equal(show('半句 `没关'), '半句 `没关')
})

test('没有闭合的公式留在原文里', () => {
  assert.equal(show('到这里 $x^2 就断了'), '到这里 $x^2 就断了')
})

test('过长的一行截断并加省略号，公式按原文长度计数', () => {
  const out = inlinePieces('一二三四五六七八九十', 6)
  assert.equal(out.length, 1)
  assert.equal(out[0].text, '一二三四五…')
  const math = show('开头 $x$ 后面写很长很长很长', 12)
  assert.ok(math.endsWith('…'), math)
})

test('粗体、标题记号、链接目标都不留在一行里', () => {
  assert.equal(stripInlineMarkdown('## 这是 **粗体** 和 [链接](https://x)'), '这是 粗体 和 链接')
  assert.equal(stripInlineMarkdown('- 列表项 `code`'), '列表项 code')
  assert.equal(stripInlineMarkdown('**$a^2$** 的证明'), '$a^2$ 的证明')
})

test('只有一行：后面几行不进入标题', () => {
  assert.equal(inlinePlain('第一行\n\n第二行'), '第一行')
  assert.equal(inlinePlain(''), '')
})

/** A reader's message as comparable pieces: text as itself, math in dollars. */
const message = (source) =>
  messagePieces(source)
    .map((piece) => (piece.kind === 'text' ? piece.text : piece.display ? `$$${piece.tex}$$` : `$${piece.tex}$`))
    .join('')

test('读者消息里的行内公式被取出来，其余文字一字不改', () => {
  assert.deepEqual(messagePieces('为什么 $\\mathrm{tr}(A)$ 等于迹'), [
    { kind: 'text', text: '为什么 ' },
    { kind: 'math', tex: '\\mathrm{tr}(A)', display: false },
    { kind: 'text', text: ' 等于迹' }
  ])
  // `*` and `_` are the reader's own characters, not markdown.
  assert.equal(message('这是 *重点* 和 a_b 与 `code`'), '这是 *重点* 和 a_b 与 `code`')
  // A newline is a line break the reader meant.
  assert.equal(message('第一行\n第二行 $x^2$'), '第一行\n第二行 $x^2$')
})

test('独立成行的 $$…$$ 与 \\[…\\] 是块级公式，标记行不留空行', () => {
  assert.deepEqual(messagePieces('看这个：\n$$\n\\int_0^1 x dx\n$$\n就这样'), [
    { kind: 'text', text: '看这个：' },
    { kind: 'math', tex: '\\int_0^1 x dx', display: true },
    { kind: 'text', text: '就这样' }
  ])
  assert.equal(message('看这个：\n\\[\nE=mc^2\n\\]\n就这样'), '看这个：$$E=mc^2$$就这样')
  // A `$$…$$` inside a sentence stays inline.
  assert.equal(message('写成 $$x$$ 也行'), '写成 $x$ 也行')
})

test('价格、未闭合的公式、代码里的 $ 都原样留着', () => {
  assert.equal(message('这个 $5 和 $6 都不贵'), '这个 $5 和 $6 都不贵')
  assert.equal(message('公式 $x^2 没有闭合'), '公式 $x^2 没有闭合')
  assert.equal(message('用 `$HOME` 这个变量'), '用 `$HOME` 这个变量')
})

test('长公式标题按片段截断，公式整段保留，结尾没有悬空反斜杠', () => {
  // A title whose 80th character would fall inside `\sqrt{d}`: the old
  // character cap left the backslash in the rail's last visible slot.
  const title =
    '注意力机制：为什么除以 $\\sqrt{d_k}$，以及 $QK^{\\mathsf T}/\\sqrt{d}$ 的方差推导，再补一句很长很长的说明，把缩放、温度、位置编码和长上下文外推都放进来，直到这一行确实需要被截断为止'
  const source = inlineSource(title)
  // The source is not cut by character: both formulas survive whole.
  assert.ok(source.includes('$QK^{\\mathsf T}/\\sqrt{d}$'))
  const pieces = inlinePieces(source, 80)
  const text = pieces
    .filter((piece) => piece.kind === 'text')
    .map((piece) => piece.text)
    .join('')
  assert.ok(text.endsWith('…'), `cut text ends with an ellipsis: ${JSON.stringify(text)}`)
  assert.ok(!text.trimEnd().endsWith('\\'), `no dangling backslash: ${JSON.stringify(text)}`)
  for (const piece of pieces) {
    if (piece.kind !== 'math') continue
    assert.ok(
      piece.tex === '\\sqrt{d_k}' || piece.tex === 'QK^{\\mathsf T}/\\sqrt{d}',
      `a formula is kept whole: ${JSON.stringify(piece.tex)}`
    )
  }
})

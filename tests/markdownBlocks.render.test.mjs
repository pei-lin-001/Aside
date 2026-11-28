import assert from 'node:assert/strict'
import test from 'node:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'

import { hasDefinitions, splitAnswer } from '../src/renderer/src/markdownBlocks.ts'
import { REMARK_PLUGINS, rehypePlugins } from '../src/renderer/src/markdownPlugins.ts'
import { normalizeMath } from '../src/renderer/src/mathRender.ts'

/**
 * What the streaming view shows must equal what a full render of the same
 * partial answer shows. This renders through the real plugin chain (the same
 * one `MarkdownView` runs), once as one document and once as the blocks the
 * splitter hands out, and compares the two.
 */
const SCOPE = 'zz'

function render(content, { scope, figures }) {
  return renderToStaticMarkup(
    createElement(Markdown, {
      remarkPlugins: REMARK_PLUGINS,
      rehypePlugins: rehypePlugins({ figures, scope })
    }, normalizeMath(content))
  )
}

/**
 * The renderer names every id it makes after the block's scope, so two blocks
 * never share one. That makes the names differ between "one document" and "in
 * pieces" by design; only the id itself is replaced, never prose or a colour.
 */
const normalise = (html) =>
  html
    // remark-rehype writes the source's blank line as a text node between two
    // block elements; separate renders have no such seam. It is whitespace only.
    .replace(/>\n+</g, '><')
    .replace(/[\w:-]*zz[\w:-]*/g, 'ZID')

/** The split a sequence of frames produces, through the same `from` contract. */
function frames(content, cuts) {
  let blocks = []
  let tailAt = 0
  const out = []
  for (const cut of cuts) {
    const prefix = content.slice(0, cut)
    const part = splitAnswer(prefix, tailAt)
    blocks = [...blocks, ...part.blocks]
    tailAt = part.tailAt
    out.push({ prefix, blocks: [...blocks], tail: prefix.slice(tailAt) })
  }
  return out
}

const lineEnds = (content) => {
  const cuts = []
  for (let cut = 0; cut <= content.length; cut += 1) if (content[cut - 1] === '\n') cuts.push(cut)
  cuts.push(content.length)
  return cuts
}

const CORPUS = {
  中文段落: [
    '这是一段说明文字，里面有一个 `inline code`。',
    '',
    '第二段继续写：**强调**、[链接](https://example.com)、以及 `$` 不是公式。',
    '',
    '最后一行。'
  ].join('\n'),

  代码块: [
    '先看代码：',
    '',
    '```ts',
    'const a = 1',
    '',
    'const b = 2',
    '```',
    '',
    '再看说明。'
  ].join('\n'),

  公式: [
    '开普勒方程：',
    '',
    '$$',
    'M = E - e\\sin E',
    '$$',
    '',
    '行内的 $E=mc^2$ 与单独一行：',
    '',
    '$$E=mc^2$$',
    '',
    '以及方括号形式：',
    '',
    '\\[',
    'x + y',
    '',
    'z',
    '\\]',
    '',
    '结束。'
  ].join('\n'),

  图形: [
    '一个图形：',
    '',
    '```html',
    '<div class="box">',
    '<svg viewBox="0 0 10 10">',
    '<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs>',
    '<rect width="10" height="10" fill="url(#g)"/>',
    '</svg>',
    '</div>',
    '```',
    '',
    '图后说明。'
  ].join('\n'),

  表格与列表: [
    '| 项目 | 数值 |',
    '| --- | --- |',
    '| 甲 | 1 |',
    '| 乙 | 2 |',
    '',
    '- 第一项',
    '',
    '  续段',
    '',
    '  - 嵌套',
    '',
    '- 第二项',
    '',
    '> 引用一行',
    '>',
    '> 引用第二行',
    '',
    '标题',
    '===',
    '',
    '结尾。'
  ].join('\n'),

  长答案: Array.from({ length: 12 }, (_, index) =>
    [
      `第 ${index + 1} 段：这里是一些说明文字，带着 \`code-${index}\` 与 $x_{${index}}$。`,
      '',
      '```js',
      `const value = ${index}`,
      '',
      `console.log(value)`,
      '```',
      ''
    ].join('\n')
  ).join('\n')
}

test('每一帧的切块渲染与整段渲染一致（流式中）', () => {
  for (const [name, content] of Object.entries(CORPUS)) {
    const cuts = lineEnds(content)
    for (const frame of frames(content, cuts)) {
      // The old view parsed the whole prefix as live; the blocks a finished
      // answer has already produced render as settled, which is why the corpus
      // keeps raw prose svg out (that is the one deliberate difference).
      const full = render(frame.prefix, { scope: SCOPE, figures: false })
      const pieces = [
        ...frame.blocks.map((block, index) =>
          render(block, { scope: `${SCOPE}-b${index}`, figures: true })
        ),
        render(frame.tail, { scope: `${SCOPE}-b${frame.blocks.length}`, figures: false })
      ].join('')
      assert.equal(
        normalise(pieces),
        normalise(full),
        `${name} 在第 ${frame.prefix.length} 个字符处`
      )
    }
  }
})

test('settle 时保留切块与整段渲染一致', () => {
  for (const [name, content] of Object.entries(CORPUS)) {
    assert.equal(hasDefinitions(content), false, name)
    const split = splitAnswer(content)
    const pieces = [
      ...split.blocks.map((block, index) =>
        render(block, { scope: `${SCOPE}-b${index}`, figures: true })
      ),
      render(split.tail, { scope: `${SCOPE}-b${split.blocks.length}`, figures: true })
    ].join('')
    assert.equal(normalise(pieces), normalise(render(content, { scope: SCOPE, figures: true })), name)
  }
})

test('切块之间的 id 不重复', () => {
  const content = [
    '```html',
    '<div><svg viewBox="0 0 4 4"><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/></svg></div>',
    '```',
    '',
    '中间一段。',
    '',
    '```html',
    '<div><svg viewBox="0 0 4 4"><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/></svg></div>',
    '```'
  ].join('\n')
  const split = splitAnswer(content)
  const html = [
    ...split.blocks.map((block, index) => render(block, { scope: `${SCOPE}-b${index}`, figures: true })),
    render(split.tail, { scope: `${SCOPE}-b${split.blocks.length}`, figures: true })
  ].join('')
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1])
  assert.ok(ids.length > 0)
  assert.equal(new Set(ids).size, ids.length, ids.join(' '))
})

test('引用式定义：settle 整段渲染才解析链接', () => {
  const content = '看 [一]。\n\n[一]: /x\n'
  assert.equal(hasDefinitions(content), true)
  // A definition-shaped line inside a fence is a false positive on purpose: the
  // answer is then rendered in one piece, which is slower and still correct.
  assert.equal(hasDefinitions('普通一段。\n\n```\n[a]: /x\n```\n'), true)
  assert.equal(hasDefinitions('普通一段。\n\n没有定义。\n'), false)
  // The streamed blocks show the bare text; the settled full render resolves it.
  const split = splitAnswer(content)
  assert.ok(split.blocks.length > 0)
  assert.match(render(split.blocks[0], { scope: `${SCOPE}-b0`, figures: true }), /\[一\]/)
  assert.match(render(content, { scope: SCOPE, figures: true }), /<a>一<\/a>/)
})

test('已完成块里的裸 svg 按 settle 处理，正在到达的尾部先不显示', () => {
  const content = '<svg viewBox="0 0 4 4"><rect width="4" height="4"/></svg>\n\n之后。\n\n再之后。'
  const split = splitAnswer(content)
  assert.ok(split.blocks.length > 0)
  // A finished block is parsed as settled, so its figure is already there.
  assert.match(render(split.blocks[0], { scope: `${SCOPE}-b0`, figures: true }), /<svg/)
  // Live parsing hides a bare svg, which is what the old stream did (and what
  // the tail still does until its block finishes).
  assert.doesNotMatch(render(content, { scope: SCOPE, figures: false }), /<svg/)
})

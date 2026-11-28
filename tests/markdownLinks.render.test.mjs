// What an answer's links become, through the real plugin chain (`MarkdownView`'s,
// minus React components): a link is navigation, so http(s) and mailto survive,
// while everything a page could run or read stays out. Parsed back into hast so
// the assertions are about the DOM the reader clicks, not about a string.

import assert from 'node:assert/strict'
import test from 'node:test'

import { fromHtml } from 'hast-util-from-html'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'

import { REMARK_PLUGINS, rehypePlugins } from '../src/renderer/src/markdownPlugins.ts'
import { normalizeMath } from '../src/renderer/src/mathRender.ts'

function render(content, scope = 'zz') {
  return renderToStaticMarkup(
    createElement(
      Markdown,
      {
        remarkPlugins: REMARK_PLUGINS,
        rehypePlugins: rehypePlugins({ figures: true, scope })
      },
      normalizeMath(content)
    )
  )
}

const walk = (node, visit) => {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}
const elements = (html, tagName) => {
  const hits = []
  walk(fromHtml(html, { fragment: true }), (node) => {
    if (node.type === 'element' && node.tagName === tagName) hits.push(node)
  })
  return hits
}
const anchors = (html) => elements(html, 'a')
const hrefs = (html) => anchors(html).map((node) => node.properties?.href).filter(Boolean)

test('普通 Markdown 链接保留 http(s) 地址', () => {
  assert.deepEqual(hrefs(render('[文字](https://example.com/a)')), ['https://example.com/a'])
  assert.deepEqual(hrefs(render('[文字](http://example.com/b)')), ['http://example.com/b'])
})

test('autolink 与 GFM 裸地址也保留', () => {
  assert.deepEqual(hrefs(render('<https://example.com/auto>')), ['https://example.com/auto'])
  assert.deepEqual(hrefs(render('见 https://example.com/bare 这一段')), ['https://example.com/bare'])
})

test('表格、引用、列表里的链接一样保留', () => {
  const html = render(
    [
      '| 名字 | 地址 |',
      '| --- | --- |',
      '| 一 | [表格里的链接](https://example.com/table) |',
      '',
      '> [引用里的链接](https://example.com/quote)',
      '',
      '- [列表里的链接](https://example.com/list)'
    ].join('\n')
  )
  assert.deepEqual(hrefs(html), [
    'https://example.com/table',
    'https://example.com/quote',
    'https://example.com/list'
  ])
})

test('链接文字里有公式时地址不受影响', () => {
  const html = render('[速度为 $v$ 的变化](https://example.com/math)')
  assert.deepEqual(hrefs(html), ['https://example.com/math'])
  const [math] = elements(html, 'math-node')
  assert.equal(math.properties.dataTex, 'v')
})

test('mailto 保留，点击交给系统邮件客户端', () => {
  assert.deepEqual(hrefs(render('[写信](mailto:a@b.c)')), ['mailto:a@b.c'])
})

test('内联 SVG 图里的 <a> 也能保留 http(s)', () => {
  const html = render(
    '<svg viewBox="0 0 100 40"><a href="https://example.com/svg"><text>图里的链接</text></a></svg>'
  )
  assert.deepEqual(hrefs(html), ['https://example.com/svg'])
})

test('会执行、会读盘、没有文档基准的地址一律只留下 <a>', () => {
  const html = render(
    [
      '[脚本](javascript:alert(1))',
      '[数据](data:text/html;base64,PHNjcmlwdD4=)',
      '[文件](file:///etc/passwd)',
      '[vb](vbscript:msgbox(1))',
      '[相对](docs/a.md)',
      '[协议相对](//evil.example/x)',
      '<a href="javascript:alert(2)">原文里的链接</a>'
    ].join('\n\n')
  )
  // The element and its text stay — only the address is gone, so nothing is
  // clickable and no handler can run.
  assert.equal(anchors(html).length, 7)
  assert.deepEqual(hrefs(html), [])
})

test('图示围栏里的 #目标 跟着前缀改写，链接仍可点', () => {
  const html = render(
    ['```html', '<svg viewBox="0 0 100 40"><g id="fig-1"></g><a href="#fig-1">看这里</a></svg>', '```'].join('\n'),
    'note-abc'
  )
  assert.deepEqual(hrefs(html), ['#note-abc-0-fig-1'])
})

test('旁注与笔记用的 scope 不影响链接本身', () => {
  const html = render('[笔记里的链接](https://example.com/note)', 'note-abc')
  assert.deepEqual(hrefs(html), ['https://example.com/note'])
})

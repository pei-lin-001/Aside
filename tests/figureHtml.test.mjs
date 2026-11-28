import assert from 'node:assert/strict'
import test from 'node:test'

import { cssIsSafe, linkHrefIsAllowed, styleIsSafe, urlIsAllowed } from '../src/renderer/src/figureHtml.ts'

// The policy, not the walk: figureFence and figureCss both ask these, and a
// mistake here is silent in both.

test('会联网或会离开页面的 CSS 一律判为不安全', () => {
  for (const css of [
    '@import url("https://evil.example/x.css");',
    '.a { background: url(https://evil.example/p.png) }',
    "@font-face { font-family: X; src: url('/x.woff2') }",
    '.a { width: expression(alert(1)) }',
    '.a { behavior: url(#default#time2) }',
    '.a { position: fixed; inset: 0 }',
    '.a { position: sticky; top: 0 }'
  ])
    assert.equal(cssIsSafe(css), false, css)
})

test('正常排版与配色放行', () => {
  for (const css of [
    '.row { display: flex; gap: 12px; align-items: baseline }',
    '.bar { height: 6px; border-radius: 3px; background: var(--accent-wash) }',
    '.bar b { background: rgb(31 111 92 / 60%) }',
    '.x { background-image: url(#paint) }',
    '.y { background-image: url("data:image/svg+xml;base64,AAA") }',
    '.z { transition: background 0.14s cubic-bezier(0.32, 0.72, 0, 1) }',
    '.rel { position: relative; inset: 0 }'
  ])
    assert.equal(cssIsSafe(css), true, css)
})

test('行内 style 用同一套规则', () => {
  assert.equal(styleIsSafe('color: var(--accent); font-size: 13px'), true)
  assert.equal(styleIsSafe('position: fixed; top: 0'), false)
  assert.equal(styleIsSafe('background: url(https://evil.example/a.png)'), false)
})

test('链接可以指向浏览器，其余地址一律不行', () => {
  for (const href of ['#arrow', 'https://example.com/a', 'http://example.com', 'mailto:a@b.c', 'tel:+1']) {
    assert.equal(linkHrefIsAllowed(href), true, href)
  }
  for (const href of [
    'javascript:alert(1)',
    'data:text/html;base64,AAA',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
    'docs/a.md',
    '//evil.example/x'
  ]) {
    assert.equal(linkHrefIsAllowed(href), false, href)
  }
})

test('只有同文档与内联图片可以指向任何地方', () => {
  assert.equal(urlIsAllowed('#arrow'), true)
  assert.equal(urlIsAllowed(''), true)
  assert.equal(urlIsAllowed('data:image/png;base64,AAA'), true)
  assert.equal(urlIsAllowed('mailto:a@b.c'), true)
  for (const bad of [
    'https://evil.example/x',
    'http://127.0.0.1:11497/leak',
    '//evil.example/x',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html;base64,AAA'
  ])
    assert.equal(urlIsAllowed(bad), false, bad)
})

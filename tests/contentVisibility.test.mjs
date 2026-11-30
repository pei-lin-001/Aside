import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  estimateMessageHeight,
  SKIP_MIN_NODES
} from '../src/renderer/src/contentVisibility.ts'

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer', 'src')
const read = (name) => readFile(join(src, name), 'utf8')

test('打开时长对话才跳过离屏消息，短对话整段渲染', () => {
  // Five rounds are ten nodes: a thread that short has nothing to skip and must
  // keep the scrollbar it has today.
  assert.equal(SKIP_MIN_NODES, 11)
})

test('未落位的估算随文字变长，问题比同长度的回答矮', () => {
  const ask = estimateMessageHeight({ role: 'user', content: '一'.repeat(100) })
  const reply = estimateMessageHeight({ role: 'assistant', content: '一'.repeat(100) })
  assert.ok(ask > 0 && ask < 400, `ask ${ask}`)
  assert.ok(reply > ask)
  assert.ok(
    estimateMessageHeight({ role: 'assistant', content: '一'.repeat(1400) }) >
      estimateMessageHeight({ role: 'assistant', content: '一'.repeat(700) })
  )
  // An empty message still occupies its row.
  assert.ok(estimateMessageHeight({ role: 'assistant', content: '' }) > 0)
})

test('内容可见性挂在长对话上，流式消息永远不被跳过', async () => {
  const css = await read('styles.css')
  const rule = /\.thread-long > \.thread-in > \.msg:not\(\[data-live\]\)\s*\{([\s\S]*?)\}/.exec(css)
  assert.ok(rule, 'styles.css 没有给已定型的消息加 content-visibility 规则')
  assert.match(rule[1], /content-visibility:\s*auto/)
  assert.match(rule[1], /contain-intrinsic-size:\s*auto\s+\d+px/)

  const message = await read('Message.tsx')
  // The attribute is what the selector above reads; a message that is arriving
  // must carry it, or the pane would skip the one box that is growing in view.
  assert.match(message, /data-live=\{streaming \? '' : undefined\}/)
  // A closer estimate than the stylesheet's constant, while the message is settled.
  assert.match(message, /containIntrinsicSize: `auto \$\{estimateMessageHeight\(node\)\}px`/)

  const thread = await read('Thread.tsx')
  assert.match(thread, /thread\.nodeIds\.length >= SKIP_MIN_NODES/)
  assert.match(thread, /skips \? ' thread-long' : ''/)
})

test('代码块只在进入一屏范围后高亮，且一旦高亮不再退回', async () => {
  const markdown = await read('Markdown.tsx')
  // The observer is rooted in the pane, not the window: a window rootMargin is
  // cut off by the scroller's own clip and would fire only when already visible.
  assert.match(markdown, /root:\s*element\.closest<HTMLElement>\('\.pane-scroll'\)/)
  assert.match(markdown, /rootMargin:\s*'100% 0px'/)
  // Observing again after the skipped message lays out is what makes the
  // observer fire at all for a block that mounted inside a skipped subtree.
  assert.match(markdown, /contentvisibilityautostatechange/)
  // Copy and the plain text are still rendered before highlighting starts.
  assert.match(markdown, /<code>\{code\}<\/code>/)
})

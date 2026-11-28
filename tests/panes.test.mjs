import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer', 'src')
const read = (name) => readFile(join(src, name), 'utf8')

// Both panes are the same shell, so a fix cannot land in one and miss the other.
test('主对话与分支面板都通过 Conversation 渲染', async () => {
  for (const pane of ['App.tsx', 'Margin.tsx']) {
    const source = await read(pane)
    assert.match(source, /from '\.\/Conversation'/, `${pane} 没有 import Conversation`)
    assert.match(source, /<Conversation\b/, `${pane} 没有用 <Conversation>`)
    assert.doesNotMatch(source, /<Composer\b/, `${pane} 自己渲染了 Composer`)
    assert.doesNotMatch(source, /<Thread\b/, `${pane} 自己渲染了 Thread`)
  }
})

test('滚动容器只有一个类名，不在各面板里重复列出', async () => {
  const conversation = await read('Conversation.tsx')
  assert.match(conversation, /pane-scroll/, 'Conversation 没有给滚动容器加 pane-scroll')

  const thread = await read('Thread.tsx')
  assert.match(thread, /const SCROLLER = '\.pane-scroll'/, 'Thread 没有用共享的 SCROLLER')
  // A second class name in Thread is how a new pane silently loses scroll-follow.
  assert.doesNotMatch(thread, /page-scroll|margin-scroll/, 'Thread 里又出现了面板专属的滚动类名')
})

test('空对话保持空的，两个面板都不摆示例问题', async () => {
  const thread = await read('Thread.tsx')
  assert.match(thread, /thread\.nodeIds\.length === 0 && !stream/, '空对话没有单独的分支')
  assert.doesNotMatch(
    thread,
    /EXAMPLES|empty-ask|thread-empty/,
    '空对话又在教人怎么用了'
  )
})

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer', 'src')
const read = (name) => readFile(join(src, name), 'utf8')

// Both panes are the same shell, so a fix cannot land in one and miss the other.
test('主对话、分支面板与文档视图都通过 Conversation 渲染', async () => {
  for (const pane of ['ConversationView.tsx', 'Margin.tsx', 'DocumentView.tsx']) {
    const source = await read(pane)
    assert.match(source, /from '\.\/Conversation'/, `${pane} 没有 import Conversation`)
    assert.match(source, /<Conversation\b/, `${pane} 没有用 <Conversation>`)
    assert.doesNotMatch(source, /<Composer\b/, `${pane} 自己渲染了 Composer`)
    assert.doesNotMatch(source, /<Thread\b/, `${pane} 自己渲染了 Thread`)
  }
})

// The shell switches on `view`; the conversation column is one of the views.
test('App 通过 ConversationView 渲染主栏', async () => {
  const app = await read('App.tsx')
  assert.match(app, /from '\.\/ConversationView'/, 'App 没有 import ConversationView')
  assert.match(app, /<ConversationView\b/, 'App 没有用 <ConversationView>')
  assert.doesNotMatch(app, /<Conversation\b/, 'App 绕过 ConversationView 直接渲染了 Conversation')
})

// The third view is a page of the project, not another conversation pane.
test('App 对 project 视图渲染 ProjectView', async () => {
  const app = await read('App.tsx')
  assert.match(app, /from '\.\/ProjectView'/, 'App 没有 import ProjectView')
  assert.match(
    app,
    /view\.kind === 'project'[\s\S]{0,200}<ProjectView/,
    'App 没有把 project 视图交给 ProjectView'
  )
})

// A document is its own pane, rendered through the same shell as a conversation.
test('App 对 document 视图渲染 DocumentView', async () => {
  const app = await read('App.tsx')
  assert.match(app, /from '\.\/DocumentView'/, 'App 没有 import DocumentView')
  assert.match(app, /<DocumentView\s+doc=\{view\.doc\}/, 'App 没有把 document 视图交给 DocumentView')
})

// 2.7: a file session reads like any conversation row, with a glyph before the
// title; the project name opens the project page while the chevron folds.
test('左栏的文件会话行带 file 图标', async () => {
  const rail = await read('Rail.tsx')
  assert.match(
    rail,
    /session\.doc\s*&&\s*<Icon name="file"/,
    'Rail 没有给带 doc 的会话行加 file 图标'
  )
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

// 2.5/五: a file session has no projectId of its own, so the root comes from
// the file's project; and the attachment gate, the request and the stats line
// must price one plan, or the ring measures a request that was not sent.
test('工具根从 sessionProjectId 取，统计行与请求共用 requestPlan', async () => {
  for (const file of ['store/stream.ts', 'StatsLine.tsx']) {
    const source = await read(file)
    assert.match(source, /sessionProjectId\(/, `${file} 没有用 sessionProjectId`)
    assert.doesNotMatch(source, /session\??\.projectId/, `${file} 还在读 session.projectId`)
    assert.match(source, /requestPlan\(/, `${file} 没有用 requestPlan`)
    assert.doesNotMatch(source, /planDocumentContext|promptReserve\(/, `${file} 自己算了一份请求计划`)
  }

  // The document is read from the store in exactly the places that can capture
  // it for a send; the gate and the request receive the captured copy instead,
  // so they cannot price two versions of the same file.
  const stream = await read('store/stream.ts')
  assert.match(stream, /export function documentSource\(/, 'stream.ts 没有填 documentSource')
  assert.match(stream, /streamInto\(threadId, nodeId, snapshot\)/, 'streamInto 没有接上快照')

  const gate = stream.slice(stream.indexOf('function requestAttachments'))
  assert.match(gate, /input\.snapshot/, 'requestAttachments 没有用发送时的快照')
  assert.doesNotMatch(gate, /documentSource\(/, 'requestAttachments 又读了一次 store')

  const request = stream.slice(
    stream.indexOf('async function streamInto'),
    stream.indexOf('async function admit')
  )
  assert.match(request, /snapshot/, 'streamInto 没有收快照')
  assert.doesNotMatch(request, /documentSource\(/, 'streamInto 又读了一次 store')
})

// 2.1 (step 7): the project the text's paths point into comes from
// `sessionProjectId()`, never `session.projectId` — a file session keeps its
// project inside `session.doc`. With no project the context is null and nothing
// in the text or the tool rows is clickable.
test('路径入口的项目来自 sessionProjectId，由 App 放进 ProjectPaths 上下文', async () => {
  const app = await read('App.tsx')
  assert.match(app, /sessionProjectId\(s\.session\)/, 'App 没有从 sessionProjectId 取项目')
  assert.doesNotMatch(app, /session\??\.projectId/, 'App 还在读 session.projectId')
  assert.match(app, /<ProjectPathsContext\.Provider/, 'App 没有放进 ProjectPaths 上下文')

  const message = await read('Message.tsx')
  assert.match(message, /toolPaths\(node\)/, 'Message 没有从 wire 取工具行的路径')
  assert.match(message, /useProjectPaths\(\)/, 'Message 没有读 ProjectPaths 上下文')
})

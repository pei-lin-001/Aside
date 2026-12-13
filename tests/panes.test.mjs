import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer', 'src')
const read = (name) => readFile(join(src, name), 'utf8')

// Both panes are the same shell, so a fix cannot land in one and miss the other.
test('主对话与分支面板都通过 Conversation 渲染', async () => {
  for (const pane of ['ConversationView.tsx', 'Margin.tsx']) {
    const source = await read(pane)
    assert.match(source, /from '\.\/Conversation'/, `${pane} 没有 import Conversation`)
    assert.match(source, /<Conversation\b/, `${pane} 没有用 <Conversation>`)
    assert.doesNotMatch(source, /<Composer\b/, `${pane} 自己渲染了 Composer`)
    assert.doesNotMatch(source, /<Thread\b/, `${pane} 自己渲染了 Thread`)
  }
})

// The middle column is a file, not a second conversation: it must not borrow
// the shell, the composer or the thread, or the file would grow a message list.
test('中栏只有文件：FileView 不经过对话的壳', async () => {
  const source = await read('FileView.tsx')
  for (const name of ['Conversation', 'Composer', 'Thread']) {
    assert.doesNotMatch(
      source,
      new RegExp(`from '\\./${name}'`),
      `FileView 引了 ${name}，中栏会变成第二种正文`
    )
  }
  // Same scroller contract as the panes, so the shared scroll and the note
  // dock keep working over a file.
  assert.match(
    source,
    /className="pane-scroll page-scroll file-scroll( [\w-]+)?"/,
    'FileView 的滚动容器不再是 pane-scroll + page-scroll'
  )
})

// Step 4: which thread the right column shows is one pure decision, so the
// header's 对话, a mark click and a new aside cannot disagree about it.
test('右栏通过 rightPane 决定显示哪一层', async () => {
  const margin = await read('Margin.tsx')
  assert.match(margin, /from '\.\/rightPane'/, 'Margin 没有 import rightPane')
  assert.match(margin, /rightPane\(\{/, 'Margin 没有用 rightPane 决定内容')
  assert.doesNotMatch(margin, /DocAsideList|asidesOpen/, '右栏还留着过渡的旁问列表')
  // The focused aside names the file it was cut from, above its quote.
  assert.match(margin, /branch-doc/, '旁问头部没有文件行')
  // The file line opens only the conversation's own project; an anchor from
  // another project stays text.
  assert.match(margin, /sessionProjectId/, '旁问文件行没有按当前项目判断')
  assert.match(margin, /anchor\.doc\.projectId === projectId/, '旁问文件行没有比较项目')
})

// The file's header is the only way back to the conversation in a narrow
// window, and a mark is the reader saying "this passage": both open the layer.
test('FileView 的对话按钮与标记打开右栏', async () => {
  const view = await read('FileView.tsx')
  assert.match(view, /setConvoOpen\(true\)/, 'FileView 没有叫回右栏')
  assert.doesNotMatch(view, /setAsidesOpen/, 'FileView 还在用过渡的 asidesOpen')
  assert.match(view, />\s*对话\s*</, '页眉没有对话按钮')
})

// The file view no longer borrows the conversation's shell, so the shell keeps
// no seam for it: one send path, one focus path.
test('Composer 与 Conversation 不再为文件旁问留入口', async () => {
  const composer = await read('Composer.tsx')
  assert.doesNotMatch(composer, /onSend|docLoading/, 'Composer 还留着整篇旁问的入口')
  const conversation = await read('Conversation.tsx')
  assert.doesNotMatch(conversation, /onSend|onFocus|body\?/, 'Conversation 还留着文件的壳')
})

// The shell switches on `view`; the conversation column is one of the views.
test('App 通过 ConversationView 渲染主栏', async () => {
  const app = await read('App.tsx')
  assert.match(app, /from '\.\/ConversationView'/, 'App 没有 import ConversationView')
  assert.match(app, /<ConversationView\b/, 'App 没有用 <ConversationView>')
  assert.doesNotMatch(app, /<Conversation\b/, 'App 绕过 ConversationView 直接渲染了 Conversation')
})

// The shell switches on `view`: two kinds — a conversation, or the one file
// opened over it. A file is not a session, so opening it does not move the
// session, the stream or the margin's focus.
test('App 只有两种视图，file 交给 FileView', async () => {
  const app = await read('App.tsx')
  assert.match(app, /from '\.\/FileView'/, 'App 没有 import FileView')
  assert.match(
    app,
    /view\.kind === 'file'[\s\S]{0,160}<FileView/,
    'App 没有把 file 视图交给 FileView'
  )
  assert.match(app, /from '\.\/ConversationView'/, 'App 没有 import ConversationView')
  assert.doesNotMatch(app, /ProjectView|DocumentView/, 'App 还留着已经不存在的视图')
})

// A file's line numbers are chrome, not text: they sit in their own span, never
// inside the `data-src` span, because `spanOf()` reads an element's textContent.
// A digit in there would turn every line into a whole-line snapshot and throw
// each selection offset away (step 3 risk 3).
test('代码行号在 [data-src] 之外', async () => {
  const source = await read('SourceCode.tsx')
  assert.match(
    source,
    /<span className="doc-ln"[^>]*>[\s\S]{0,160}<span className="doc-line" data-src=/,
    'SourceCode 的每一行不是「行号，然后是带 data-src 的行」'
  )
  assert.doesNotMatch(source, /doc-ln"[^>]*data-src/, '行号自己带了 data-src')
})

// 5: a project's files belong to its conversations. Only the current project's
// name opens the rail's browser; every other name is the group's disclosure,
// like the chevron, and its folder glyph is only a mark. A plain conversation
// browses none.
test('左栏只有当前对话所属项目的名字打开文件弹出层', async () => {
  const rail = await read('Rail.tsx')
  assert.doesNotMatch(
    rail,
    /session\.doc\s*&&\s*<Icon name="file"/,
    'Rail 还在给带 doc 的会话行加 file 图标'
  )
  assert.match(rail, /sessionProjectId/, 'Rail 没有取当前对话的项目')
  assert.match(rail, /currentProject === project\.id/, 'Rail 没有按当前项目区分项目行')
  assert.match(rail, /openBrowser\(project\.id\)/, '当前项目没有打开文件弹出层')
  assert.match(
    rail,
    /currentProject === project\.id \?[\s\S]{0,200}onClick=\{\(\) => activateProject\(project\)\}/,
    '当前项目名没有打开文件的处理'
  )
  assert.match(
    rail,
    /currentProject === project\.id \?[\s\S]{0,260}title=\{project\.root\}/,
    '当前项目没有根路径 tooltip'
  )
  assert.match(
    rail,
    /currentProject === project\.id \?[\s\S]{0,360}data-browser-anchor=\{project\.id\}/,
    '当前项目没有弹出层锚点'
  )
  assert.match(
    rail,
    /<span className="rail-project-glyph" aria-hidden="true">/,
    '其他项目没有把文件夹图标做成普通字形'
  )
  assert.match(
    rail,
    /rail-project-toggle[\s\S]{0,160}toggleProject\(project\)/,
    '其他项目名没有只展开/收起'
  )
  assert.equal((rail.match(/title=\{project\.root\}/g) || []).length, 1, '根路径 tooltip 不止当前项目一处')
  assert.equal(
    (rail.match(/data-browser-anchor=\{project\.id\}/g) || []).length,
    1,
    '弹出层锚点不止当前项目一处'
  )
  assert.doesNotMatch(rail, /onClick=\{\(\) => openProject\(/, '项目名还在打开项目页')
})

test('打开文件、路径和弹出层的 store 动作按当前项目静默守卫', async () => {
  const file = await read('store/file.ts')
  assert.match(
    file,
    /canOpenProjectFile\(get\(\)\.session, doc\.projectId\)/,
    'openFile 没有项目守卫'
  )
  assert.match(
    file,
    /canOpenProjectFile\(get\(\)\.session, projectId\)/,
    'openProjectPath 没有项目守卫'
  )
  const browse = await read('store/browse.ts')
  assert.match(
    browse,
    /canOpenProjectFile\(get\(\)\.session, projectId\)/,
    'openBrowser 没有项目守卫'
  )
})

test('App 渲染 RailBrowser 与 QuickOpen，左栏开关来自 store', async () => {
  const app = await read('App.tsx')
  assert.match(app, /from '\.\/RailBrowser'/, 'App 没有 import RailBrowser')
  assert.match(app, /<RailBrowser\b/, 'App 没有用 <RailBrowser>')
  assert.match(app, /from '\.\/QuickOpen'/, 'App 没有 import QuickOpen')
  assert.match(app, /<QuickOpen\b/, 'App 没有用 <QuickOpen>')
  assert.match(app, /s\.railOpen/, 'App 的左栏开关没有从 store 取')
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
  assert.match(thread, /thread\.nodeIds\.length === 0 && !run/, '空对话没有单独的分支')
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
    // Either the id itself or the helper that reads it for both root and
    // instructions; both go through the document-aware sessionProjectId().
    assert.match(source, /sessionProjectId\(|projectScope\(/, `${file} 没有用 sessionProjectId`)
    assert.doesNotMatch(source, /session\??\.projectId/, `${file} 还在读 session.projectId`)
    assert.match(source, /requestPlan\(/, `${file} 没有用 requestPlan`)
    assert.doesNotMatch(source, /promptReserve\(/, `${file} 自己算了一份请求计划`)
  }

  // Revision step 2: a request is built from the session alone. The file text
  // a first question carries is stored on its thread, so there is no snapshot
  // to capture, thread from the gate to the request, or refresh when it moves.
  const stream = await read('store/stream.ts')
  assert.doesNotMatch(stream, /documentSource|documentBlocker|OpenDocument/, 'stream.ts 还在传正文快照')
  assert.match(
    stream,
    /streamInto\(\s*sessionId[^)]*threadId[^)]*nodeId[^)]*\)/,
    'streamInto 的签名没有带上它所属的会话'
  )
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

// Step 2: a file read is a discriminated union. The text reader must narrow on
// `kind` before touching `text`, or a PDF would be read as if it were decoded
// text; and the entry chunk must not gain pdf.js — only the lazy `pdf.ts` may
// import it (a later step adds the view).
test('DocFile 是可辨识联合，文件视图先看 kind', async () => {
  const view = await read('FileView.tsx')
  assert.match(view, /file\??\.kind === 'text'/, 'FileView 没有按 kind 收窄文件快照')
  assert.match(view, /text\.text/, 'FileView 的文本分支没有从收窄后的快照读 text')
  assert.doesNotMatch(view, /pdfjs-dist/, 'FileView 直接引了 pdfjs-dist，入口 chunk 会背上它')

  const margin = await read('Margin.tsx')
  assert.match(
    margin,
    /openDoc\.file\.kind !== 'text'/,
    'Margin 还在对非文本文件解析 text 锚点'
  )

  const file = await read('store/file.ts')
  assert.match(file, /openDoc\.file\.kind === 'text'/, 'store/file 没有按 kind 收窄文件快照')
  assert.match(file, /releaseDoc\(/, '换文件时没有释放旧 token')
})

// Step 3: a PDF is a stack of pages and an image is one sheet; both are the
// file view's children, and pdf.js stays behind `pdf.ts`'s dynamic import so
// the entry chunk never carries the parser for a reader who never opens one.
test('PDF 与图片各走自己的视图，pdfjs-dist 只在 pdf.ts', async () => {
  const view = await read('FileView.tsx')
  for (const name of ['PdfView', 'ImageView']) {
    assert.match(view, new RegExp(`from '\\./${name}'`), `FileView 没有 import ${name}`)
    assert.match(view, new RegExp(`<${name}\\b`), `FileView 没有用 <${name}>`)
  }
  assert.match(view, /pdfPage\.pages > 1/, '页眉没有当前页 / 总页数')
  assert.match(view, /1 页/, '单页 PDF 的页眉不是 1 页')
  assert.doesNotMatch(view, /pdfjs-dist/, 'FileView 直接引了 pdfjs-dist')

  const pdfView = await read('PdfView.tsx')
  assert.match(pdfView, /from '\.\/pdf'/, 'PdfView 没有经过 pdf.ts')
  assert.doesNotMatch(pdfView, /pdfjs-dist/, 'PdfView 直接引了 pdfjs-dist')
  assert.match(pdfView, /IntersectionObserver/, 'PdfView 没有虚拟化页槽')
  assert.match(pdfView, /OVERSCAN = '100% 0px'/, 'PdfView 的虚拟化范围不是一屏上下')
  assert.match(pdfView, /rootMargin: OVERSCAN/, 'PdfView 没有用 OVERSCAN 作观察范围')
  assert.match(pdfView, /limitCanvas\(/, 'PdfView 没有给 canvas 封顶')
  assert.match(pdfView, /placeFromScroll\(/, 'PdfView 重排前没有记住页内位置')
  assert.match(pdfView, /scrollForPlace\(/, 'PdfView 重排后没有回到那一页')

  const pdf = await read('pdf.ts')
  assert.match(pdf, /await import\('pdfjs-dist'\)/, 'pdf.ts 没有动态 import pdfjs-dist')
  assert.match(pdf, /pdf\.worker\.min\.mjs\?url/, 'pdf.ts 没有用 ?url 拿 worker')
  assert.match(pdf, /workerPort/, 'pdf.ts 没有把 worker 交给 workerPort')
  for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs'])
    assert.match(
      pdf,
      new RegExp(`aside://pdfjs/${folder}/`),
      `pdf.ts 没有 ${folder} 的 aside 地址`
    )

  // The lazy boundary is a fact about the whole renderer, not just the two
  // files above: one mention of the package, and it is the dynamic import.
  const mentions = []
  for (const file of await rendererSources(src))
    if ((await readFile(file, 'utf8')).includes('pdfjs-dist'))
      mentions.push(file.slice(src.length + 1))
  assert.deepEqual(mentions, ['pdf.ts'], 'pdfjs-dist 出现在 pdf.ts 之外')
})

// Zoom belongs to the file, not the window: the head names the stops, the
// view owns the anchor, the shortcuts stay out of text fields, and the menu
// carries no webContents zoom role that would fire beside the renderer.
test('文件缩放接管页眉与 ⌘ 键，菜单不再整窗缩放', async () => {
  const view = await read('FileView.tsx')
  assert.match(view, /className="file-zoom"/, '页眉没有缩放控件')
  assert.match(view, /zoomControl\.current\?\.step\(-1\)/, '页眉缩小没有连到视图')
  assert.match(view, /zoomControl\.current\?\.fit\(\)/, '页眉百分比没有回到 fit')
  assert.match(view, /zoomPercent\(/, '页眉没有显示相对 fit 的百分比')
  assert.match(view, /memoryKey=\{key\}/, '缩放没有按文件记忆')
  assert.match(view, /className="file-page-input"/, '页数不是可跳转的输入框')
  assert.match(view, /commitPageJump\(/, '页跳转没有提交')

  const pdfView = await read('PdfView.tsx')
  assert.match(pdfView, /event\.ctrlKey/, 'PDF 没有接住触控板捏合')
  assert.match(pdfView, /PINCH_SETTLE = 150/, '捏合没有等到静止再提交')
  assert.match(pdfView, /untransformPoint\(/, '捏合没有把指针换算回文档坐标')
  assert.match(pdfView, /element\.style\.transform = `scale/, '捏合没有先用 transform 预览')
  assert.match(pdfView, /anchorScroll\(/, '缩放后没有恢复锚点')
  assert.match(pdfView, /document\.createElement\('canvas'\)/, '缩放重渲染会先清空旧位图')

  const imageView = await read('ImageView.tsx')
  assert.match(imageView, /event\.ctrlKey/, '图片没有接住触控板捏合')
  assert.match(imageView, /pinchZoom\(/, '图片捏合没有走同一套档位')
  assert.match(imageView, /anchorScroll\(/, '图片缩放后没有恢复锚点')

  const keys = await read('useZoomKeys.ts')
  assert.match(keys, /event\.isComposing/, '快捷键没有避开输入法组合')
  assert.match(keys, /tagName === 'INPUT'/, '快捷键在输入框里也会触发')
  assert.match(keys, /settingsOpen/, '快捷键没有避开设置')

  const main = await readFile(join(src, '..', '..', 'main', 'index.ts'), 'utf8')
  assert.match(main, /Menu\.setApplicationMenu\(/, '应用菜单没有被接管')
  assert.doesNotMatch(main, /role: 'zoom(In|Out)'|role: 'resetZoom'/, '菜单还留着整窗缩放')
})

/** Every TypeScript source under the renderer, at any depth. */
async function rendererSources(dir) {
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await rendererSources(full)))
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

# 第二阶段修订：文件在中栏，对话在右栏（技术设计）

> 已实施，2026-11-28。

2026-11-28 定稿。修订对象是已经实施到 `5281d63` 的第二阶段（`docs/plan/stage-2-files.md`）。那一版的机制大多留下（读文件、编码、位置、标记、路径入口），方向改了一条：**文件不再是「一场会话的正文」，而是读者此刻在读的一份文件；对话留在右栏。**

这一版读完代码再写，凡是和 `stage-2-files.md` 冲突的段落以本文为准；没有提到的部分（`docRead`、`doc:probe`、`markdownSource` 的位置映射、`docSource` 的选区解析、`figureFence` / `normalizeMathMapped` 补 `position`、`--aside-wash` 的标记、路径检测）原样保留。

---

## 一、范围

| 做 | 不做 |
|---|---|
| 打开文件时中栏只有文件：自己的阅读宽度、像一份文档 | 同一场对话在中栏和右栏各显示一份 |
| 右栏是当前会话的主对话；旁问按今天的规则一层盖一层（`主对话 › 旁问 › …`） | 文件标签页、多个文件并排 |
| 选中一段 → 以当前对话为父、以文件段落为锚点开一条旁问，右栏打开它 | 整篇旁问、「本文的旁问」列表、文档输入框 |
| 问过的段落在文件里用 `--aside-wash` 标出，点标记在右栏聚焦那条旁问 | 每份文件一场会话、左栏的文件会话行 |
| 当前对话所属项目的名字旁一个文件夹入口：弹出层文件列表（搜索、最近、进目录、返回） | 项目页（`ProjectView`）作为中栏 |
| 有项目的对话里 ⌘P 打开文件的模糊搜索（`doc:index` + 本地排序） | 项目页的「最近」、`viewStack` / `返回` |
| 分支树画真正的连线（├ └ │），当前线程高亮 | 目录树、拖拽、重命名 |

### 1.1 已经实施、继续用的

| 机制 | 位置 |
|---|---|
| `doc:read` / `doc:list` / `doc:probe` / `doc:watch`、`doc:changed`、目录监视 + 窗口焦点重读 | `src/main/docRead.ts`、`index.ts`；渲染层的 effect 从 `DocumentView.tsx` 搬到 `FileView.tsx` |
| 解码、CRLF 归一、`MAX_BYTES = 240 000` 截断、SHA-256、`existingInside` 边界 | `docRead.ts`、`tools.ts`、`textEncoding.ts` |
| 选区 → 文件偏移：`sourceSpans` / `asideMarks` / `spansFromDom` / `boundaryOf` / `resolveSelection` / `watchSelection` | `markdownSource.ts`、`docSelection.ts`、`docSource.ts`、`selection.ts` |
| 位置回找：`buildTextLocator` / `resolveAnchor` / `clampSelection` | `anchor.ts` |
| 标记的合并与重定位：`mergeRanges` / `splitByRanges` / `asideIds` / `docMarkers` | `docSource.ts` |
| 整文件代码逐行 `data-src` + `codeToTokensWithThemes`（120 000 上限）、围栏整块定位 | `SourceCode.tsx`、`docSource.ts` |
| 路径检测与工具行路径、`ProjectPaths` 上下文、`doc:probe` 点击时确认 | `projectFiles.ts`、`projectPaths.ts`、`markdownSource.ts` 的 `docPaths` |
| `DocMarkdown` 的插件链（公式映射、图示、表格、相对链接） | `DocMarkdown.tsx`、`markdownPlugins.ts` |
| 会话树、`threadChain`、`walk`、`threadOutline`、`threadsForkedAt`、`forkThread` | `session.ts` |
| 分支面板的两层结构（面包屑 / 引文 / 继承 / 输入框 / `⑂` 树） | `Margin.tsx`、`Conversation.tsx` |

### 1.2 被推翻的

| 推翻 | 原因 |
|---|---|
| `Session.doc` 决定中栏（`viewFor()` → 文档视图） | 文件不是会话，打开文件和切换会话是两件事 |
| `createDocumentSession` / `docSessionMeta` / `blankDocumentSession` / `pinSession` / `persist(force)` | 没有「文件会话」这个对象了；会话从 `createSession()` / `newSession()` 起就落盘（`newSession` 立即 `persist`），也就不再有「还没保存的会话」需要先把笔记挂上去 |
| 整篇旁问（`wholeAside` / `docComposerThreadId` / `askAside`）、底部输入框绑整篇旁问 | 整篇的问题由「选中一段」代替；右栏的输入框是主对话的 |
| 正文进系统提示词（`ChatRequest.document`、`DocumentSection`、`documentSectionText`、`promptReserve({document})`、`documentSource()`） | 主对话的系统提示词必须逐字节不变（缓存前缀），文件只能进旁问的首问 |
| 文档旁问只读工具（`readOnly`） | 旁问是这场会话的分支，工具就是这场会话的工具 |
| `ProjectView`、`view:{kind:'project'}`、`viewStack` / `返回`、`openProject` / `back` | 浏览改走弹出层；打开文件不离开对话，没有要回去的地方 |
| 「本文的旁问」列表（`DocAsideList` / `docAsideRows` / `asidesOpen`） | 右栏是对话；找旁问用 `⑂` 树和文件里的标记 |
| 左栏文件会话行的 `file` 图标 | 会话不再分为两种 |

---

## 二、场景与决定

### 2.1 打开与关闭

| 入口 | 怎么认出路径 | 打开什么 |
|---|---|---|
| 回答正文里的路径、行内代码、相对链接 | `findPathMentions()` / `codePath()`（不变），点击时 `doc:probe` | 文件 → 中栏；目录 → 左栏该项目弹出层停在这个目录 |
| 工具折叠里的 `read` / `ls` / `grep` / `find` / `write` / `edit` 行 | `node.wire` 按 `ToolCall.id` 取 `path`（不变） | 同上 |
| 左栏当前对话所属项目的名字（文件夹图标） | 行自己的 `projectId`，且必须是 `sessionProjectId(session)` 命中的项目 | 该项目根的弹出层；其他项目的名字只展开/收起 |
| 弹出层 / ⌘P | 列表和索引都是主进程给的相对路径 | 文件 → 中栏 |
| 旁问头部的文件行（`src/a.ts · L42–45`） | 锚点自带的 `doc`；项目必须等于 `sessionProjectId(session)` | 那份文件；不匹配时路径仍是文字，不是入口 |
| 旧的文件会话（`Session.doc`） | 见 3.3；项目来自 `session.doc` | 打开会话时顺带打开它的文件（仍通过守卫） |

细节：

- **只开当前对话所属项目的文件。** `openFile()` / `openProjectPath()` / `openBrowser()` 都先过 `canOpenProjectFile(session, projectId)`；不匹配静默返回，不弹提示。回答里的路径、工具行、弹出层、⌘P、旁问文件行和旧文件会话都走这三个动作；左栏只有当前对话所属项目的名字有文件入口（2.4）。
- **一次只开一份文件。** 已经开着一份时，任何入口都替换它：`openFile(doc)` 先清快照（`openDoc = {status:'loading'}`），再读，读到才换 `view.doc`。旧文件的位置留在 `scrollMemory`（键 `docKey`）。同一份文件再点一次什么都不做（`docKey(view.doc) === docKey(doc)` 直接返回），快照、滚动位置、选区都还在。
- **打开文件不动会话、不停流。** 今天的 `openDocument()` 要 `stop()`，因为它会换会话；现在打开文件只换中栏，右栏还在看同一条线程，正在流回来的回答必须继续（`flushDelta()` 读 `get().session`，没变）。这是这一版比今天简单的地方。
- **不动右栏的焦点。** 读者正看着第 3 条旁问，从它的回答里点开一个文件：右栏仍是第 3 条，中栏换成那份文件。焦点只由读者自己的动作（面包屑、树、标记、`旁问`）改变。
- **关闭文件**：中栏回到这场对话。右栏按今天的规则——有焦点就是那条旁问，没有焦点就收起（`rightPane()` 返回 `null`）。因此「关掉文件」不会关掉读者正在读的旁问。
- **Esc 和 ✕ 都关文件。** Esc 只在没有别的东西认领时生效：设置面板、确认框、⌘P、弹出层、`⑂` 树、笔记卡、正在输入文字的输入框（`textarea` / `input`）都不算。实现沿用 `Notebook.tsx` 的写法：一个 window `keydown`，先看 `event.defaultPrevented` 和 `useChat.getState()` 里的几个开关。
- **打开的文件属于项目：同项目内切换或新建对话不关闭文件；离开项目时关闭，回到项目时恢复。** 具体地，`openSession()` / `newSession()` 不再置空 `view` / `openDoc`，只换 `session` 和 `focusThreadId`；文件、滚动位置（`scrollMemory` 按 `docKey`）和缩放都留在原处。离开项目（换到另一个项目或没有项目的对话）时关闭文件；回到项目时按 `localStorage` 记住的该项目最后一份文件恢复，读到才显示，文件或项目没了就静默留在对话。左栏的项目 `+` 因此也保留文件。
- **移除项目**：如果开着的文件属于被移除的项目，关掉文件；弹出层 / ⌘P 也关掉，这个项目记住的最后文件一并忘掉。会话的处置沿用今天（`sessionProjectId()` 命中的会话被删，然后 `openFirst()` / `newSession()`）。
- **没有项目的对话**：⌘P 不响应；回答里的路径不可点（`ProjectPaths` 为 null，和今天一样）；左栏没有任何一行能开弹出层。项目名只在当前对话属于那个项目时才是文件入口，其余只展开/收起（2.4）。

### 2.2 右栏：对话与旁问的层叠

右栏显示哪条线程，由一个纯函数说了算（`src/renderer/src/rightPane.ts`，可测）：

```ts
/** 只读 `kind`，所以这个模块只依赖 `view` 的形状，不 import store。 */
export function rightPane(input: {
  view: { kind: 'conversation' | 'file' }
  focusThreadId: string | null
  mainThreadId: string
  convoOpen: boolean
}): { threadId: string; layer: 'conversation' | 'aside' } | null
```

| 情况 | 右栏 |
|---|---|
| 有焦点（任意视图） | 那条旁问（`layer: 'aside'`）——今天的行为 |
| 没焦点，中栏是文件，`convoOpen` | 主对话（`layer: 'conversation'`） |
| 没焦点，其余 | `null`（收起）——今天的行为 |

- **层叠不变。** 焦点在一层一层加深：`focus(t)` 换掉右栏的内容，面包屑是 `threadChain()`，根那格写 `主对话`（不再是文件名），中间每格是那条线程的第一句（`threadLabel()`）。`✕` 关掉当前这一层（`focus(null)`），回到主对话；在主对话这一层再 `✕` 就把右栏收起来（`convoOpen = false`）。
- **`⑂` 树任何时候都在。** 主对话这一层也有：头部 = 面包屑（只有 `主对话` 一格）+ `⑂ n` + `✕`。树的每一行还是今天的 `threadOutline()`，加上连线（2.5）。
- **输入框跟着层走。** 主对话这层：占位 `问点什么…`，用主预设（`usesMainPreset(mainThreadId, mainThreadId)` 为真），发送走 `send(mainThreadId, …)`。旁问那层：占位 `追问…`，预设是那条线程自己的。`Composer` 的 `onSend` / `onFocus` 两个入口因此不再需要（整篇旁问没有了），`Conversation` 的 `body` 也一样。
- **会话还没有消息时**，这一层就是一条空线程加输入框：没有占位标题、没有示例问题（设计原则 4），中栏照旧是文件。
- **右栏的对话不是「第二种正文」。** 它是同一场对话的另一个位置，`Thread` 的滚动记忆键仍是 `sessionId:threadId`：文件开着时主对话记下的位置，关掉文件回到中栏时会接着用。宽度变了换行也变，位置可能差几行（`restoreTop()` 会钳到范围内），可以接受。
- **旁问头部的文件行。** 焦点线程的锚点是 `{kind:'doc'}` 时，`branch-quote` 上面多一行：`src/main/turn.ts · L42–45`（路径 `--mono --fs-2xs --ink-3`，行号是数据；锚点 `lost` 时这一行末尾写 `原文已改动`）。这一行是按钮：点它把那份文件打开在中栏（读者在左栏某条旧旁问里，想看看原文）。整篇锚点没有行号，只写路径。
- **文件开着时右栏头部有一个 `+`。** 它在当前项目里新开一场对话（`newSession(sessionProjectId(session))`），文件留在中栏；图标、`aria-label` 与左栏项目行的 `+` 相同。没有文件时右栏头部没有这个按钮，新对话仍走左栏头部的那一个。
- **新旁问挂在右栏此刻看着的那条线程下。** 显示主对话就挂在主对话下，显示某条旁问就挂在那条旁问下；`after` 取那条线程在创建那一刻的最后一条消息（父线程还没有消息就是 `null`）。右栏收起、屏幕上没有线程时回到主对话。理由：读者正读着一条旁问，从它的回答或它引的原文里再划一段来问，新的问题是那一条的延续，不该被拎回顶层；`after` 仍把上下文截在创建那一刻，所以这条延续看得到父线程当时的历史，看不到之后主对话又说了什么。面包屑因此可能读成 `主对话 › 旁问 › 旁问`，`⑂` 树里它也在父旁问那一层的下面。
- **焦点不改变中栏。** 在 `⑂` 树里跳到一条文件旁问，中栏仍是当前文件（或对话）。要看那份文件，点头部文件行。

### 2.3 中栏：文件的阅读页

中栏只剩两样：页眉、纸面。没有输入框、没有消息、没有跳转栏。

**页眉**（`position: static` 的一层，滚动时内容从它下面淡出，沿用 `.page-head::after` 的渐变，不做 `position: sticky`——页眉本来就在滚动区外）：

```
（展开对话列表的圆钮绝对定位在左上角，和别页一样）

src/main
 turn.ts                                      已截断  对话  复制  ✕
```

- 上行：目录（`--mono`、`--fs-2xs`、`--ink-3`，右边省略）。文件在项目根时写项目名。
- 下行：文件名（`--read`、`--fs-title`、字重 500、`--ink`，右边省略）。标题在地址下面，读起来是「先地址、再标题」。
- 右侧一组与文件名同一行（同一基线），`--fs-2xs`、`--ink-3`、数字用 `tabular-nums`：编码（只在非 UTF-8 时出现，`GB18030` / `UTF-16 LE`）、`已截断`（只在截断时）、`对话`（只在右栏真的不在时出现：`!convoOpen && focusThreadId === null`；点它把右栏叫回来）、`复制`（只在代码/纯文本文件上；`已复制` 1.4 秒）、`✕`（`--ctl-sm`，`aria-label="关闭文件"`）。
- `文件不在了` 用危险色写在目录那一行；`openDoc.status === 'error'` 时正文区只有一句错误，页眉保留。
- 宽度和标题的左边缘对齐：`.file-head` 内层 `max-width: var(--col)`、`margin-inline: auto`，和 `.page-title` 一样。

**纸面** `FileView` 自己渲染滚动容器，类名沿用面板的共享约定：

```html
<div class="pane-scroll page-scroll file-scroll">
  <article class="file-sheet">…</article>
</div>
```

- `.file-scroll` 只改两处：`padding-top: 8px`（页眉下不空一大截）、`padding-bottom: var(--note-dock-clear)`（笔记小圆钮在整份文件上都压得住最后一行）。
- `.file-sheet { max-width: var(--col); margin-inline: auto; }`——和对话一栏同宽，读者在「设置 → 阅读」里调的是同一个宽度。代码文件也用这个宽度：一列到底，长行在块内横向滚动（设计原则里一屏只有一个宽度）。

**Markdown 文件**（`.prose.file-sheet`，复用回答的组件与插件链）：

| 元素 | 规则 |
|---|---|
| 正文 | `--read`、`--fs-read`、`--reader-leading`、`--ink`，`overflow-wrap: break-word`（覆盖 `.prose` 的 `anywhere`：文档里的长路径不该被随手打断） |
| `h1` | `1.5em`、字重 500、`margin: 0 0 .7em`（文档的第一行就是标题，不带回答里那种「首段是 h1」的观感） |
| `h2` | `1.24em`、字重 600、`margin: 2em 0 .5em` |
| `h3` | `1.08em`、字重 600、`margin: 1.7em 0 .45em` |
| `h4`–`h6` | `1em`、字重 600、`margin: 1.5em 0 .35em` |
| 段落 | `margin: 0 0 .95em`、`text-wrap: pretty` |
| 列表 | `padding-left: 1.4em`，标记 `--ink-3` |
| 引用 | 沿用 `.prose blockquote` |
| 分隔线 | 沿用 `.prose hr` |
| 表格 | 沿用 `.prose table`（细线 `--rule`），加 `font-variant-numeric: tabular-nums`；外面可横向滚动（`display:block; overflow-x:auto` 的包装由现有表格规则决定，本阶段不改） |
| 行内代码 / 围栏 | 沿用回答的 `code` / `CodeBlock`（shiki、复制钮），`margin: 1.3em 0` |
| 图片 | 仍然不显示（`sanitizeFigures()` 丢掉 `img`），本阶段不补 |
| 链接与路径 | 沿用 `docPaths` + `Link`：文件里的路径与相对链接都能点开另一份文件 |

字号写成 `em` 倍数是刻意的：正文随读者的字号缩放（`--fs-read` 已经带 `--reader-scale`），标题必须跟着一起缩放。`--fs-title` 那一档属于界面（页面标题、面板标题），不跟阅读设置走，所以用在这里会错。

**代码 / 纯文本文件**（`.file-sheet.file-code`，`SourceCode`；代码不经 Markdown 管道，所以不套 `.prose`）：

- 不再套 `.code` 外框：没有圆角框、没有 `code-bar`（语言标签和复制钮移到页眉）。代码就是纸面。
- 每行是两格：

  ```html
  <span class="doc-line-row">
    <span class="doc-ln" aria-hidden="true">42</span>
    <span class="doc-line" data-src="1200:1243">…</span>
  </span>
  ```

  `data-src` **只在 `.doc-line` 上**，行号在它外面。`spanOf()` 把 `element.textContent` 当作 span 的值，`resolveSelection()` 用「区间长度 === 值长度」判断精确还是快照；行号写进去会让每一行都退化成整行快照（选区偏移就全丢了）。这条是硬约束，测试钉住。
- `.doc-line-row { display: flex; min-width: max-content; }`，`.doc-line { white-space: pre; }`：不折行；横向滚动在外层 `.doc-scroll { overflow-x: auto }`（不显示滚动条，沿用全局规则）。
- 行号 `.doc-ln`：`--mono`、`--fs-2xs`、`--ink-3`、右对齐、`user-select: none`、`position: sticky; left: 0; background: var(--paper)`——长行横向滚动时行号跟着留下，复制选中的文字里没有数字。
- 代码字体：`--mono`、`--fs-sm`、`line-height: 1.7`；颜色仍是 shiki 的双主题（`--shiki-light` / `--shiki-dark`），上限 120 000 字符。
- 空文件：纸面为空（设计原则 4），页眉照旧。
- 截断：到 240 000 字符为止，页眉写 `已截断`，正文里不加任何话。

**标记**：`--aside-wash` 打底、`--r-xs` 圆角，不加边框、不加图标、不写字。点一下 → `focus(最新那条)` + `convoOpen = true`。围栏、公式、图示是整块标记（`data-aside` 打在元素上，CSS 同一份底色），行为不变。

**滚动位置**：`scrollMemory` 按 `docKey`，第一次打开从开头；重读（watcher / 窗口焦点）不重置位置（`reloadDoc()` 在 `hash` 相同时什么都不换）。

### 2.4 浏览：左栏弹出层与 ⌘P

**左栏的项目行**：只有 `sessionProjectId(session)` 命中的那一行，`[folder 图标 + 项目名]` 打开这个项目的文件弹出层；行尾 `+`（在这个项目里新开对话）、`trash`、`chevron`（收起）不变。其他项目的名字只是一个展开/收起按钮，前面的文件夹图标只是字形：点名字只展开/收起这个项目，和 chevron 一样，没有浏览器的 tooltip、`aria-expanded` 浏览状态或弹出层锚点。没有项目的对话里，没有任何一行打开弹出层；要读一个项目的文件，先在那个项目里有一场对话。点名字不再换中栏（没有项目页了）。

**弹出层** `RailBrowser`（`createPortal` 到 `document.body`，`position: fixed`）：

- 位置：`left: calc(var(--rail-w) + 8px)`，`top` 取那一行的 `getBoundingClientRect().top`（钳到视口内）；`width: 320px`、`max-height: min(58vh, 460px)`、`--paper-raise`、`--shadow-pop`、`--r-md`、`--r-sm` 圆角的行。
- 顶部：项目名（`--fs-2xs`、`--ink-3`、`--ui`）+ 搜索框（`--fs-sm`，占位 `搜索文件`，`search` 图标，聚焦时底色 `--fill-hover`）。
- `path === ''` 且没有搜索词时，先一行 `最近`（最多 6 条，来自 `recentFiles`），再是目录内容；`path !== ''` 时第一行是返回：`chevron-left` + 上一层的名字（根目录时是项目名），点它上一层，搜索框为空时 `Backspace` 也上一层。
- 行：目录在前、文件在后，各自 `localeCompare`（和 `doc:list` 一致）；`folder` / `file` 图标（`--ink-3`）、名字 `--fs-sm`；选中的行 `--fill-hover`。行用今天项目页那套类（`.doc-row` / `.doc-row-name` / `.doc-row-path` / `.doc-list` / `.doc-label`）：页面没了，类留下复用。
- 搜索：**只过滤当前目录**（大小写不敏感的包含匹配，纯函数 `filterEntries()`）。递归搜索是 ⌘P 的事，这里再做一份会变成两个差不多的功能。
- 上限：`doc:list` 一次 300 行，超出写 `300 / 1234`（数据）；隐藏项与符号链接不列（和 `listProjectDir()` 一致）。
- 空目录：只有搜索框和返回行（原则 4）。项目文件夹不在：一行 `项目文件夹不在了`（危险色）。文件不在了：不另写，点开时那句错误照旧由 `openProjectPath()` 给。
- 关闭：点外面、Esc、选了一个文件、离开项目（换到另一个项目或没有项目的对话）、移除项目、收起左栏。同项目内换会话不关。点目录是往里走，不关。

**⌘P 快速打开** `QuickOpen`（居中，`top: 12vh`、`max-width: 560px`、`--paper-raise`、`--shadow-sheet`、`--r-lg`，背后 `--scrim`）：

- 只有在 `sessionProjectId(session)` 有项目时响应；`metaKey || ctrlKey` + `p`，`event.repeat` / `isComposing` / 设置面板开着 / 确认框开着时不管（和 `⌘J` 同一套守卫）。没有项目的对话里这个键什么都不做。
- 打开即 `doc:index`（新频道，见 5.1），同时读 `recentFiles`。索引到之前先显示最近，`Esc` 随时关。
- 搜索词为空：最近文件（存在索引里的那些，最多 8 条）。有词：`rankFiles(files, query, 50)`（纯函数）。
- 行：文件名（`--ink`、`--fs-sm`）+ 目录（`--mono`、`--fs-2xs`、`--ink-3`）；选中行 `--fill-hover`。↑↓ 移动、Enter 打开、Esc 关闭、鼠标悬停跟随。
- 空索引 / 项目文件夹不在：一行 `项目文件夹不在了`；搜不到：空列表，不写引导句。
- 索引上限 4000 条（和 `find` 工具同一个 `MAX_FILES`，同一套忽略规则：`SKIP_DIRS`、`.` 开头、符号链接不跟），超了只给前 4000 条（走的是排序后的深度优先顺序，可预测）。

### 2.5 分支树的连线

`threadOutline()` 的每一行多两个字段（只增不改，现有断言仍然成立）：

```ts
export interface ThreadRow {
  id: string
  depth: number
  label: string
  nodeCount: number
  empty: boolean
  /** 自己是父线程的最后一个孩子：画 └，否则画 ├。 */
  last: boolean
  /** 每一级祖先是否还有后面的兄弟：画 │，否则留白。长度 = max(0, depth - 1)。 */
  guides: boolean[]
}
```

深度优先遍历时顺手算：进入第 `i` 个孩子（共 `n` 个）时，孩子的 `guides = [...父的 guides, i < n - 1]`，`last = i === n - 1`。根行（含 `parentThreadId` 找不到的孤儿根）`guides = []`、`last = true`。

标记：

```tsx
<span className="tree-guides" aria-hidden="true">
  {row.guides.map((line, index) => (
    <span key={index} className={`tree-cell ${line ? 'is-line' : 'is-blank'}`} />
  ))}
  {row.depth > 0 && <span className={`tree-cell ${row.last ? 'is-end' : 'is-branch'}`} />}
</span>
<span className="thread-tree-label">{row.label}</span>
```

原来那行内联的 `paddingLeft: 8 + min(depth,8)*12` 删掉：缩进由格子本身给。深度超过 8 时只画前 7 格祖先 + 自己那一格（再深的层级共用最后一格，仍然连得上）。

CSS（只用现有 token，`--rule-2` 是弹出层边框已经在用的那一档；格子宽 `calc(var(--icon-gap) * 2)` = 12px，在 4px 网格上）：

```css
.tree-guides { display: flex; align-self: stretch; flex: 0 0 auto; }
.tree-cell { position: relative; width: calc(var(--icon-gap) * 2); height: 100%; }

/* 竖线：祖先的贯通到底；自己那一格只画上半（├ └ 都从这里接上来）。 */
.tree-cell.is-line::before,
.tree-cell.is-branch::before,
.tree-cell.is-end::before {
  content: ''; position: absolute; left: 50%; top: 0; bottom: 0;
  border-left: 1px solid var(--rule-2);
}
.tree-cell.is-end::before { bottom: 50%; }

/* 横线：从自己的竖线接到标签。非末位再向右连到下一级的竖线。 */
.tree-cell.is-branch::after,
.tree-cell.is-end::after {
  content: ''; position: absolute; top: 50%; left: 50%; width: 100%;
  border-top: 1px solid var(--rule-2);
}
.tree-cell.is-end::after { width: 50%; }
```

`is-branch`（├）的竖线是通的，接下一行同一列的 `is-branch` / `is-end`（它们都从顶边往下画），所以行与行之间不会断。`is-line` 是祖先贯通线，兄弟行之间也连续。当前线程仍是 `.is-current`（`--margin-raise` + `--ink` + 字重 500），计数仍是 `--aside-ink`。

---

## 三、数据与迁移

### 3.1 锚点带上文件

一条对话可以碰过好几份文件，所以「哪一份」必须在锚点里，不能靠会话推断：

```ts
export type Anchor =
  | { kind: 'node'; nodeId: string }
  /**
   * 从一份文件的某个位置开出来的旁问。
   * `after`：创建那一刻父线程的最后一条消息——旁问继承到那里为止，之后父线程
   * 再长也不进来（和消息锚点「截在分叉点」是同一条规则）。
   * `null` 表示当时父线程还没有消息（什么都不继承）；缺省只出现在旧文件里，
   * 那时父线程整个继承（旧版文档会话的父就是空的根线程，两种写法等价）。
   */
  | { kind: 'doc'; doc: DocRef; locator: DocLocator; after?: string | null }
```

- **为什么截在创建那一刻**，而不是整个继承父线程：
  1. 前缀稳定。旁问的上下文不随父线程增长而变，供应商的 prompt 缓存能一直命中；整个继承的话，父线程每说一句，所有旧旁问的请求前缀都变一次。
  2. 内容可预期。昨天问代码的旁问，不该在今天忽然「记得」主对话里刚聊的别的事——模型会把它当成读者刚说过的话。父线程是一条旁问时也一样：它的新追问不进这条已开的旁问。
  3. 和今天的规则一致：消息锚点截在分叉点，文件锚点截在创建时的末尾；两者都是「一条旁问的上下文在它诞生时定下来」。
- `threadsForkedAt()` 仍然只认消息锚点（文件位置不是一条消息，回答上的「已有分支」判断不适用），不变。
- `threadLabel()` 在没有消息时先退到 `thread.quote` 的第一行（前 28 字），再退到 `新分支`：刚划出来、还没问的旁问在 `⑂` 树和面包屑里就有名字。

### 3.2 首问带的那段文件文字

文件不能进系统提示词，所以它随旁问的**首问**发出。这段文字在创建旁问时算好、存在线程上（不是每次请求重算）：

```ts
/** 一条文件旁问首问里带的原文；创建时由 documentContext.ts 计划，之后逐字节重放。 */
export interface DocumentExcerpt {
  /** 项目相对路径，模型才知道是哪一份文件。 */
  title: string
  text: string
  /** 整份都放得下是 whole，只放得下窗口是 lines。 */
  mode: 'whole' | 'lines'
  /** 1-based，含两端；只有 lines 有。 */
  fromLine?: number
  toLine?: number
}

export interface Thread {
  // …
  /** 它首问里带的那段文件原文；见 `src/shared/docExcerpt.ts`。 */
  excerpt?: DocumentExcerpt
}
```

- **为什么存下来而不是每次重算**：首问的字节必须稳定（缓存前缀、`retry` 的同一问题、`StatsLine` 与真正发出的请求同价）。每次重算会依赖「文件此刻开着吗、改过没有」，同一条旁问问第二句时首问就变了。
- **大小**：`planExcerpt()` 的预算是 `EXCERPT_TOKENS = 2000`（≈ 一段 120 行的窗口），整份能放下才给整份；存盘上限 `EXCERPT_MAX_CHARS = 12000`（`sessionSchema` 校验，超了或类型不对就丢掉 `excerpt`，线程其余部分照常）。一条旁问多花几 KB，换来的是确定性和不读盘。
- **旧了就旧了**：和引文一样，摘录是「当时那一份」。文件后来改了，旁问仍按当时的原文回答；模型手上有工具，可以自己 `read` 现在的内容（摘录里带着路径）。这是刻意和 `retry` 的快照规则对齐。

### 3.3 会话格式：升到 3，读时容忍

- `SESSION_SCHEMA = 3`。读仍然是版本无关的（`normalizeSession()` 不看版本号），所以 1、2、3 的文件都能读；写的时候一场会话自然升到 3，没被保存过的旧文件永远保持旧结构。
- `anchorFrom()` 的读取规则：
  - `kind: 'node'` 不变；
  - `kind: 'doc'` 的 `locator` 仍按字段逐个校验；`doc` 用 `normalizeDocRef()`，**缺失时回落到会话自己的 `session.doc`**（阶段 2 的文件会话就是这样写的）；两者都没有 → 丢弃锚点（线程留下，`quote` 还在，父线程整个继承，标记与文件摘录都没有）；
  - `after`：字符串 → 就是它；`null` → `null`；没有这个字段 → 缺省（旧文件）。
- `storedSession()` 写 `schema: 3`，锚点原样写（`anchorFrom` 读得回来），镜像 `forkFromNodeId` 保持今天的规则：消息锚点写那个 id，文件锚点写 `null`。`doc` 存在就照写（旧会话要用它取工具根）。
- 索引 `INDEX_VERSION` 不动（2）：条目字段没变，`sessionIndex.ts` 仍然只读 `doc`。

**旧的文件会话（磁盘上已经存在的）**：

| 决定 | 理由 |
|---|---|
| 仍然出现在左栏，标题是文件名，**不带** `file` 图标 | 隐藏会让读者昨天的历史无从进入；`sessions/index.json` 里也没有第二处能找到它 |
| 点开是**一场对话**（`view` 不再由 `session.doc` 决定），同时**顺手打开它那份文件**（`openSession()` 里 `if (session.doc) void openFile(session.doc)`） | 读者当初就在读那份文件；打开文件后，它那些旧旁问的段落立刻以 `--aside-wash` 出现在原文里，点一下就在右栏接着问。读不出来就停在对话（右栏照常） |
| 它的旁问照常读、照常可发；首问仍带引文和文档旁注，但**不再带整份文件**（系统提示词里那一段没有了） | 系统提示词必须对所有请求保持同一份；为旧会话留第二条正文通道，等于把文档会话换个名字留下来 |
| 它的工具根、路径可点都还靠 `session.doc`（`sessionProjectId()` 保留 doc 分支） | 一行都不改就能用 |
| 它下次保存时，每个 doc 锚点补写 `doc`（来自 `session.doc`） | 惰性升级，没有批量迁移 |

### 3.4 会话函数的增删

| 函数 | 变化 |
|---|---|
| `forkDocThread(session, parentThreadId, anchor: {doc, locator, after}, presetId, quote?, excerpt?)` | 签名改成收一个完整的文件锚点；`addFork()` 多带 `excerpt` |
| `walk()` | 分叉点算三种情况（消息锚点 / 文件锚点的 `after` / 无锚点或 `after` 缺省）；首问的 `file` 从**那条线程**的 `excerpt` 取（和 `quote`、`note` 同一处），不再从 `ContextOptions` 传 |
| `withQuote(content, quote, note, file?)` | 第三段由「正文第 N–M 行」换成 `excerptText(file)`：`文件：src/a.ts` / `第 12–131 行：` / 正文。顺序：旁注 → 文件 → 引文 → 问题 |
| `entryCost()` | 用 `withQuote('', quote, note, excerpt)` 计价，摘录因此进了 `contextSize()`（统计行的圆环和裁剪看到同一份量） |
| `docAnchorOf(session, threadId)` | 返回整个锚点（`{doc, locator}`），不只是 locator |
| `asidesForDoc(session, doc)` | 按 `docKey(anchor.doc) === docKey(doc)` 过滤：一份文件上的标记只画它自己的旁问；旁问里再开的分支仍归到最近的 doc 锚点那份文件 |
| `createDocumentSession` / `blankDocumentSession` / `wholeAside` / `docComposerThreadId` / `docAsideRows` | 删 |
| `threadOutline()` | 加 `last` / `guides`；根标签一律 `主对话`（`session.doc` 只保留「根行不标空分支」这一条旧规则） |
| `threadLabel()` | 无消息时先取 `quote` 的第一行 |

### 3.5 最近打开的文件

不再从会话里推（新流程不产生文件会话）。`src/renderer/src/recentFiles.ts`（纯函数 + 一个注入的存储对象，测试用 `Map`）：

```ts
export function recentOf(store: KeyValue, projectId: string): string[]        // 新的在前
export function rememberFile(store: KeyValue, projectId: string, path: string): void  // 去重、最多 8 条
```

落地在 `localStorage` 的 `study:recent-files`（`{ [projectId]: string[] }`）。它是界面状态（读者去过哪），不是对话数据，所以不进会话文件、不进 IPC。`docRef.ts` 的 `recentDocs()` 与 `docSessionMeta()` 删掉。

---

## 四、上下文接线

### 4.1 系统提示词逐字节不变

主对话和它的所有分支共享同一段「系统提示 + 主对话历史」。文件**不进** `system`，所以：

- `ChatRequest.document` 删除；`systemPromptFor({root, prompts})` 不再有 `document`；
- `DocumentSection` / `documentSectionText()` / `planDocumentContext()`（整篇 / 提纲 / 标题三种 mode）删除；
- `promptReserve({root, prompts})` 只算系统提示 + 工具 schema；
- `agent.ts` 的 `system` 只由 `root` / `prompts` 决定；`readOnly` 与「只读旁问」的拒绝分支删除，`toolSchemas()` 不再收 `readOnly`（`mutates()` 留着，审批还在用它）。

同一场对话里任何两条线程（主对话、消息分支、文件旁问）的系统提示词都是同一串字节——`tests/session.test.mjs` 已有的断言换成新的组合继续钉。

### 4.2 文件进首问

`src/renderer/src/documentContext.ts` 只剩两件事：请求的固定成本（`requestPlan`）和摘录的计划（`planExcerpt`）。

```ts
export const EXCERPT_TOKENS = 2000   // 一段窗口的价格上限（≈ WINDOW_TOKENS）
export const WINDOW_LINES = 120      // 锚点前后最多这么多行
export const EXCERPT_MAX_CHARS = 12000

/** 一条文件旁问首问里带的那段原文；放不下就只带锚点附近的一窗。 */
export function planExcerpt(input: {
  title: string     // normalizeDocPath(doc.path)
  text: string      // 打开着的那份文件的文本（解码、LF 归一之后）
  locator: DocLocator
}): DocumentExcerpt | undefined
```

规则（依次）：

1. 文本为空 → `undefined`（空文件里没有可选的文字，这条只在重放旧线程时命中）；
2. 整份（含 `文件：…` 那一行）`estimateTokens ≤ EXCERPT_TOKENS` → `mode: 'whole'`，`text` 就是全文；
3. `locator.kind !== 'text'`（整篇，只可能来自旧数据）→ `undefined`；
4. 否则复用现有的 `windowAround()`：锚点前后 `WINDOW_LINES / 2` 行，附近有标题就吸附到标题边界，总价不超过 `WINDOW_TOKENS`；`text` 再硬截到 `EXCERPT_MAX_CHARS`；`mode: 'lines'` + `fromLine` / `toLine`。

`withQuote()` 拼出来的首问（`excerptText()` 在 `src/shared/docExcerpt.ts`，和类型、校验放在一起）：

```
（这是一条文件旁问：读者在文件里划出了这一段来问你。）

文件：src/main/turn.ts
第 120–239 行：
<窗口文本>

针对这段：
> <引文>

<读者的问题>
```

- `DOC_ASIDE_PROMPT` 的第一句改成上面那句（原文是「读者正在读上面给出的正文」——正文已经不在上面了，而且旧会话里可能只有引文、没有文件块）。其余各条不动。
- `ContextOptions.documentWindow` 删除；`documentNote` 保留（旁注仍按锚点种类选）。
- `excerpt` 缺省只出现在旧线程上（那时只有旁注和引文，句子仍然成立）；新建旁问时 `forkDoc()` 已经确认快照就绪，摘录一定在。
- 引文仍是 `thread.quote`，摘录是 `thread.excerpt`，两者都只挂在**那条线程的首个提问**上，`walk()` 从线程行读，不从调用方读。

### 4.3 一次发送里的一个计划

`requestPlan({ root, prompts })` 返回 `{ base, reserve, options }`（`reserve === base`，没有正文段了）。`admit()` 的附件闸门、`streamInto()` 的请求、`StatsLine` 的圆环三处继续调它，`contextMessages(..., reserve, options)` 仍由它给。摘录在 `entryCost()` 里计，所以：

- 统计行的圆环 = 系统提示 + 工具 + 历史（含首问的摘录与引文），和真正发出的请求同一个量；
- 不再需要「发送那一刻的快照」：请求只由会话本决定，闸门与请求之间没有第二次读盘，也就没有两次计划漂开的风险；
- `StatsLine` 不再订阅 `openDoc`（它以前要拿快照算预算），少一次整栏重渲染。

### 4.4 发送闸门

`documentBlocker()`（`文件还在读` / `文件不在了，换个文件再问` / 文件错误）删除：旁问的首问带着摘录，文件的当前状态不影响能不能发。`Composer` 的 `docLoading` 禁用逻辑与 `onSend` / `onFocus` 一起删除。留下的闸门只有 `sendBlocker()` 与附件能力检查。

### 4.5 工具

文件旁问用的是这场会话的工具（项目根来自 `sessionProjectId(session)`，普通对话就是 `session.projectId`）：`ls` / `read` / `grep` / `find` / `write` / `edit`，写入仍要读者点允许。旁问继承了主对话的历史，历史里可能已经有写入的审批记录，所以工具集必须和主对话完全一致；只读的旧规则会让同一条历史在不同线程里解释不同。

---

## 五、接口

### 5.1 IPC（只新增一个）

| 频道 | 入参 | 返回 |
|---|---|---|
| `doc:index` | `{ projectId }` | `{ files: string[]; capped: boolean }` |

- `src/main/docRead.ts` 新增 `indexProjectFiles(root)`：复用 `fileWalk.ts` 的 `walkFiles({ root, from: root, maxFiles: MAX_FILES })`（`MAX_FILES` 从 `tools.ts` 导出），`onFile` 收集相对路径；`capped` 来自 `walkFiles()` 的 summary。忽略规则因此和 `find` / `grep` 一字不差：`SKIP_DIRS`、`.` 开头、符号链接不跟、目录名排序后深度优先。
- `projectRootOf()` 的边界与错误照旧（`项目文件夹不在了` / `当前文件夹不在项目列表里`）。
- preload 加 `indexDocFiles(request)`；`Api` 加一行；`DocIndex` 放进 `src/shared/types.ts`。
- `doc:read` / `doc:list` / `doc:probe` / `doc:watch` / `doc:changed` 不变。

### 5.2 store

```ts
export type View = { kind: 'conversation' } | { kind: 'file'; doc: DocRef }

interface Store {
  // 删：viewStack、asidesOpen、openDocument、openProject、back、pinSession、askAside、setAsidesOpen
  view: View
  /** 中栏那份文件的快照；不在文件视图时为 null。 */ openDoc: OpenDoc | null
  /** 左栏弹出层：哪个项目、停在哪个目录（'' 是根）；null 是关着。 */ browser: { projectId: string; path: string } | null
  /** 弹出层正在显示的那一个目录（数据，和 browser 分开：进出目录时浏览器不会闪空）。 */ openDir: OpenDir | null
  /** 有文件开着时右栏的对话是否显示。 */ convoOpen: boolean
  /** ⌘P 开着。 */ quickOpen: boolean
  /** 左栏展开（从 store 走，路径点开目录时能把左栏叫出来）。 */ railOpen: boolean
}
```

| 动作 | 做什么 |
|---|---|
| `openFile(doc, file?)` | 先 `canOpenProjectFile(get().session, doc.projectId)`（仅 `kind: 'file'`）；不匹配静默返回。同一份文件已经开着就直接返回；否则规范化路径 → 压快照（loading 或给定的 file）→ `view: {kind:'file', doc}`、`convoOpen = window.innerWidth >= 1040`、`browser: null`、`quickOpen: false`；**不动** `session`、`focusThreadId`、`stream`；`readFile()` 读到新内容时 `rememberFile()`；没给 `file` 就 `ensureDoc()` |
| `closeFile()` | `view: {kind:'conversation'}`、`openDoc: null`；`focusThreadId` 保留。这是读者明确关掉文件，同时忘掉这个项目记住的最后文件 |
| `syncProjectFile(projectId)` | 换会话后按 `fileAfterSwitch()` 决定中栏：同项目 → 保持；离开项目 → 关闭；进入项目 → 恢复该项目记住的最后文件（`study:last-files`，读不到就静默关闭）；`browser` 同一项目保留，否则关闭 |
| `ensureDoc(doc)` / `reloadDoc()` | 沿用今天的 `readFile()`（`reading` 去重、`readSeq` 代次、`missing` / `error` 判定） |
| `forkDoc(doc, locator, quote)` | 见 5.3；放在 `threads.ts` 和 `fork()` 一起 |
| `openProjectPath(projectId, path)` | 先 `canOpenProjectFile(get().session, projectId)`；不匹配静默返回。probe：`dir` → `openBrowser()`；`file` → 读 → `openFile()`；`missing` → `文件不在了`；错误照旧 `notifyError` |
| `openBrowser(projectId, path)` / `closeBrowser()` / `enterBrowserDir(path)` | 弹出层；`openBrowser` 先 `canOpenProjectFile(get().session, projectId)`，不匹配静默返回；打开时顺带 `railOpen = true` 与 `ensureDir()` |
| `ensureDir(projectId, path)` | 不变（今天的实现直接用） |
| `openQuickOpen()` / `closeQuickOpen()` / `setConvoOpen(open)` / `setRailOpen(open)` | 开关；`setRailOpen()` 同时写 `localStorage`（今天的 `study-rail` 键搬进 store） |
| `setView` | 删（没有第二种 view 要单独设） |

`openSession()` / `newSession()`：先设 `session`、`focusThreadId: null`、`quickOpen: false`，再调 `syncProjectFile(sessionProjectId(session) ?? projectId)`；`view` / `openDoc` / `browser` 由它按项目决定，不再无条件清空（不再碰 `viewStack` / `asidesOpen`）。`openSession()` 末尾 `if (session.doc) void get().openFile(session.doc)`（3.3）。旧文件会话的项目来自 `session.doc`，所以这条 `openFile()` 仍通过守卫。`removeProject()`：删掉 `pageGone` 分支，加「开着的文件/弹出层属于这个项目就关掉」，并 `forgetLastFile()`。

### 5.3 开一条文件旁问

```ts
forkDoc(doc, locator, quote) {
  const { session, settings, openDoc, view, focusThreadId, convoOpen } = get()
  if (!session || !settings) return
  // 没有正文可带就不开旁问：选择区画在渲染出来的正文上，所以快照不在的
  // 那一瞬（重读开始、文件刚被删）读者本来也选不到东西。
  if (!openDoc || openDoc.key !== docKey(doc) || openDoc.status !== 'ready' || !openDoc.file) return
  // 父线程是右栏此刻显示的那一条：显示主对话就挂主对话，显示旁问就挂旁问。
  // 右栏收起时屏幕上没有线程，回到主对话。
  const shown =
    rightPane({
      view,
      focusThreadId,
      mainThreadId: session.mainThreadId,
      convoOpen
    })?.threadId ?? session.mainThreadId
  const parent = session.threads[shown]
  const anchor = {
    doc,
    locator,
    after: parent?.nodeIds.at(-1) ?? null
  }
  const excerpt = planExcerpt({
    title: normalizeDocPath(doc.path),
    text: openDoc.file.text,
    locator
  })
  const { session: next, threadId } = tree.forkDocThread(
    session,
    shown,
    anchor,
    settings.branchPresetId,
    quote,
    excerpt
  )
  // 新旁问成为右栏的焦点；它的父线程仍留在面包屑的上一层。
  set({ session: next, focusThreadId: threadId, convoOpen: true })
  void persist(next)
}
```

- 引文仍是 `locator.kind === 'text' ? locator.text : undefined`（和 `locator` 同一份截断文本）。
- 预设用 `branchPresetId`（这条线程还没有自己的选择；和今天的 `forkDoc` 一样）。
- 不新建会话、不改 `title`（`appendNode()` 的标题逻辑照旧：主对话已经起过名）。

---

## 六、界面要点（`docs/design.md` 逐条对照）

- **只用现有 token**：新增一个布局变量 `--rail-w: 220px`（`.rail { flex: 0 0 var(--rail-w) }`，弹出层定位用它）；不新增颜色、字号、圆角、阴影。树的连线用 `--rule-2`（弹出层边框已经在用），标记用 `--aside-wash`，行号 `--ink-3` + `--fs-2xs`。
- **靠底色与阴影分层**：弹出层与 ⌘P 用 `--paper-raise` + `--shadow-pop` / `--shadow-sheet`，不加深色描边；页眉与正文之间用 `.page-head::after` 的渐变，不加分隔线。
- **朱色只属于旁问**：文件里的标记、旁问头部的文件行（`原文已改动` 用危险色）、`⑂` 的计数——和今天的清单一致，没有新增用途。
- **屏幕上允许出现的字**（全部是标签 / 数据 / 状态 / 错误，没有一句解释）：

  | 位置 | 文案 |
  |---|---|
  | 页眉 | 文件名、目录、`GB18030`、`已截断`、`文件不在了`、`对话`、`复制`、`已复制` |
  | 右栏 | `主对话`、`追问…`、`问点什么…`、`继承 N 条`、`原文已改动`、线程标签 |
  | 弹出层 | 项目名、`最近`、`搜索文件`、`300 / 1234`、`项目文件夹不在了` |
  | ⌘P | `搜索文件`、文件名 + 目录 |
  | 旁问按钮（选区） | `旁问` |

  空目录、空搜索、没有旁问的文件：什么都不写。
- **一屏一个焦点**：文件开着时最显眼的是正文；右栏是同一张纸上的旁栏色。
- **图标**：全部来自 `icons.ts`（`file`、`folder`、`chevron-left`、`search`、`copy`、`close`、`chat`、`branch-tree`、`panel`、`fork`），没有新增图标。

---

## 七、文件改动

### 新增

| 文件 | 内容 |
|---|---|
| `src/shared/docExcerpt.ts` | `DocumentExcerpt`、`EXCERPT_MAX_CHARS`、`normalizeExcerpt()`、`excerptText()` |
| `src/renderer/src/documentContext.ts`（重写） | `planExcerpt()`、`requestPlan()`（只剩固定成本与旁注）、`WINDOW_LINES` / `WINDOW_TOKENS` / `EXCERPT_TOKENS` |
| `src/renderer/src/FileView.tsx` | 页眉、纸面、`SourceCode` / `DocMarkdown`、标记点击、选区 `旁问`、watch / reload / 滚动记忆、Esc 关文件 |
| `src/renderer/src/rightPane.ts` | `rightPane()`（纯函数） |
| `src/renderer/src/projectFile.ts` | `fileAfterSwitch()`（纯函数）与每个项目最后打开的文件（`study:last-files`，注入存储，纯）：同项目保留、离开关闭、回来恢复 |
| `src/renderer/src/fileBrowser.ts` | `filterEntries()`、`joinPath()`、`parentOf()`、`crumbsOf()`、`rankFiles()`（纯函数） |
| `src/renderer/src/recentFiles.ts` | 最近打开的文件（注入存储，纯） |
| `src/renderer/src/RailBrowser.tsx` | 弹出层（portal + fixed） |
| `src/renderer/src/QuickOpen.tsx` | ⌘P 面板 + 全局快捷键 |
| `src/renderer/src/store/file.ts` | `openFile` / `closeFile` / `syncProjectFile` / `ensureDoc` / `reloadDoc`（从今天的 `store/doc.ts` 移出 `openDocument` 之后的读文件部分） |
| `src/renderer/src/store/browse.ts` | `openProjectPath` / `openBrowser` / `closeBrowser` / `enterBrowserDir` / `ensureDir` / `openQuickOpen` / `closeQuickOpen` |
| `tests/docExcerpt.test.mjs`、`tests/fileBrowser.test.mjs`、`tests/recentFiles.test.mjs`、`tests/rightPane.test.mjs`、`tests/projectFile.test.mjs` | 见第八节 |

### 修改

| 文件 | 改动 |
|---|---|
| `src/shared/types.ts` | `Anchor` 加 `doc` / `after`；`Thread.excerpt`；`DocIndex`；删 `ChatRequest.document`；`Api.indexDocFiles` |
| `src/shared/sessionSchema.ts` | `SESSION_SCHEMA = 3`；锚点读写的 `doc` / `after`；`excerpt` 校验 |
| `src/shared/docRef.ts` | 删 `docSessionMeta()` / `recentDocs()`；加 `canOpenProjectFile(session, projectId)` |
| `src/shared/prompts.ts` | 删 `DocumentSection` / `documentSectionText()`、`systemPromptFor` 的 `document`；`DOC_ASIDE_PROMPT` 首句改写 |
| `src/shared/toolSchemas.ts` | `toolSchemas()` 去掉 `readOnly`；`mutates` 保留 |
| `src/main/agent.ts` | 删 `readOnly` / 只读拒绝 / `document`；`toolSchemas()` 无参 |
| `src/main/tools.ts` | 导出 `MAX_FILES` |
| `src/main/docRead.ts` | 加 `indexProjectFiles()` |
| `src/main/index.ts` | `doc:index` handle |
| `src/preload/index.ts` | `indexDocFiles` |
| `src/renderer/src/session.ts` | `forkDocThread` / `addFork` / `walk` / `inheritedIds()` / `withQuote` / `entryCost` / `docAnchorOf` / `asidesForDoc` / `threadLabel` / `threadOutline`；删 `createDocumentSession`、`blankDocumentSession`、`wholeAside`、`docComposerThreadId`、`docAsideRows` |
| `src/renderer/src/docSource.ts` | `docMarkers(session, doc, text)`：按 `docKey` 过滤；缓存多一层 `docKey` |
| `src/renderer/src/Margin.tsx` | `rightPane()` 决定内容；主对话层；文件开着时头部的项目 `+`；删 `DocAsideList`（不再订阅 `openDoc` / `docMarkers`）；`✕` 分层语义；`branch-quote` 上方的文件行；树的连线标记 |
| `src/renderer/src/SourceCode.tsx` | `.doc-line-row` + `.doc-ln` 结构（行号在 `[data-src]` 外）；去掉 `code` 外框与 `code-bar`；横向滚动容器 |
| `src/renderer/src/DocMarkdown.tsx` | 外层类名 `prose file-sheet`（其余不动） |
| `src/renderer/src/Conversation.tsx` | 删 `body` / `onSend` / `onFocus`（文件视图不再借这个壳） |
| `src/renderer/src/Composer.tsx` | 删 `onSend` / `onFocus` / `docLoading` |
| `src/renderer/src/presets.ts` | `usesMainPreset(threadId, mainThreadId)`；`resolvePreset` 不再看 `session.doc` |
| `src/renderer/src/App.tsx` | 两种视图；`FileView` + `QuickOpen` + `RailBrowser`；`railOpen` 从 store 来 |
| `src/renderer/src/Rail.tsx` | 当前对话所属项目的名字打开弹出层，其他项目名只展开/收起（文件夹图标只是字形）；删 `session.doc` 的 `file` 图标与 `openProject`；删「对话」分组以外不变 |
| `src/renderer/src/store/types.ts` | `View` 两种；store 字段与动作（5.2） |
| `src/renderer/src/store/index.ts` | 新 slice、初始状态 |
| `src/renderer/src/store/stream.ts` | 删 `documentSource()` / `documentBlocker()` / `askAside()` / 快照参数；`admit` / `writeTurn` / `send` / `retry` 瘦身 |
| `src/renderer/src/store/sessions.ts` | 换会话后 `syncProjectFile()`（同项目保留、离开关闭、回来恢复）、旧文档会话顺手开文件 |
| `src/renderer/src/store/persist.ts` | 删 `blankDocumentSession()` 跳过与 `force` |
| `src/renderer/src/store/projects.ts` | 删 `viewFor` / `pageGone`；关掉被移除项目的文件与弹出层，并 `forgetLastFile()` |
| `src/renderer/src/StatsLine.tsx` | `requestPlan` 不再带快照，不再订阅 `openDoc` |
| `src/renderer/src/Notebook.tsx` | 删 `pinSession()` 调用 |
| `src/renderer/src/styles.css` | 新增 `.file-head` / `.file-sheet` / `.doc-line-row` / `.doc-ln` / `.doc-scroll` / `.tree-*` / `.margin-new` / `.browser-*` / `.quick-*` / `--rail-w`；保留并复用 `.doc-row*` / `.doc-list` / `.doc-label` / `.doc-missing`（原项目页那几个）；删 `.doc-page` / `.doc-recent` / `.doc-crumbs` / `.doc-count` / `.aside-list*` / `.doc-head-path` / `.doc-meta` / `.doc-back` / `.doc-asides` / `.rail-file` |

### 删除

| 文件 | 原因 |
|---|---|
| `src/renderer/src/ProjectView.tsx` | 项目页不存在了（浏览走弹出层） |
| `src/renderer/src/DocumentView.tsx` | 由 `FileView.tsx` 取代（不再是会话的一种视图） |
| `src/renderer/src/view.ts`、`src/renderer/src/store/view.ts` | `viewFor` / `viewStack` / `pushView` / `popView` / `backStep` / `setView` 全部没有调用方 |
| `src/renderer/src/store/doc.ts` | 拆成 `store/file.ts` + `store/browse.ts` |
| `tests/view.test.mjs` | 测的东西删了 |

---

## 八、实施顺序

每一步之后 `pnpm -s typecheck` 与 `pnpm -s test` 都要过；「验收」里另列手工看一眼的东西。

1. **数据与锚点**：`Anchor.doc` / `after`、`Thread.excerpt`、`src/shared/docExcerpt.ts`、`SESSION_SCHEMA = 3` 与读时容忍、`session.ts` 的继承与首问、`forkDocThread` 新签名、`asidesForDoc` / `docAnchorOf` / `threadLabel` / `threadOutline` 的字段，删文档会话的四个函数与它们的测试。验收：`session` / `sessionSchema` 测试；手工：无（还没有界面）。
2. **上下文**：`planExcerpt`、`requestPlan` / `promptReserve`、`systemPromptFor` 去 `document`、`agent.ts` 去 `readOnly`、`toolSchemas()` 去参、`DOC_ASIDE_PROMPT` 首句、`store/stream.ts` 去快照与 `documentSource`、`StatsLine` 瘦身。验收：`docExcerpt` / `docContext` / `prompts` / `session`（首问字节）测试；手工：改一句主对话的系统提示来源后，主对话与旁问的 system 仍然相同（DevTools 里比一次）。
3. **中栏**：`View` 两种、`store/file.ts`、`FileView` + 页眉 + 纸面 + 代码行号 + 标记 + 选区 `旁问` + watch / reload / 滚动 / Esc；`App` 的 switch；删 `DocumentView` / `ProjectView` / `view.ts` / `store/view.ts` / `viewStack` / `asidesOpen`；`panes.test.mjs` 改。验收：整套测试；手工：打开一份 README、一份千行 TS、一份 GBK 的 txt、一个空文件、一份 300 KB 的 md（`已截断`）、一个二进制（停在原处一句错误）；在每种里划选，`span[data-src]` 的值与源文件对得上；代码长行横向滚动时行号不动。
4. **右栏**：`rightPane()`、`Margin` 的主对话层与文件行、`✕` 分层、标记点击、`forkDoc`、`Composer` / `Conversation` 去参、`presets` 去 `hasDoc`。验收：`rightPane` / `presets` 测试；手工：文件开着时右栏是主对话；划一段 → `旁问` → 右栏是它、原文出现朱色浅底；输入框连问两句都在同一条旁问里；`⑂` 里跳另一条、`✕` 回主对话、再 `✕` 收起、页眉 `对话` 叫回来；`✕` 关文件后右栏回到「没有焦点就收起」。
5. **浏览**：`doc:index`、preload、`Api`、`fileBrowser.ts`、`recentFiles.ts`、`RailBrowser`、`QuickOpen`、`railOpen` 进 store、`openProjectPath` 的目录分支。验收：`fileBrowser` / `recentFiles` 测试；手工：当前项目的行打开弹出层、其他项目行只展开/收起、进两级目录再返回、搜索过滤、最近列表；⌘P 在项目对话里有结果、在没有项目的对话里不响应、项目文件夹移走后一句 `项目文件夹不在了`；路径点开目录会展开左栏并停在那一层。
6. **树连线**：`threadOutline` 的 `last` / `guides`、`ThreadTree` 的标记与 CSS。验收：`session` 测试的两条新断言；手工：深三层、多兄弟、孤儿线程，两个主题各看一眼；当前线程仍高亮。
7. **旧会话与收尾**：`openSession` 顺手开文件、`persist` 去 `force`、`Notebook` 去 `pinSession`、`projects.ts` 清理、删掉不再用的 CSS 与测试；`docs/vision.md` 的布局一节、`docs/architecture.md` 的「正文与锚点」、`docs/plan/stage-2-files.md` 顶部标注由本文取代（lead 写）。验收：全套测试；手工：打开一场旧的文件会话，文件自动打开、旧旁问的段落有浅底、点一条能在右栏接着问。

---

## 九、测试

| 文件 | 测什么 |
|---|---|
| `tests/session.test.mjs`（改） | `walk`：文件锚点的 `after` 把父线程截在那条消息上；`after: null` 什么都不继承；没有 `after` 的旧锚点整个继承；首问带旁注 + `文件：…` + 引文，第二轮逐字节不变；`entryCost` / `contextSize` 把摘录算进去；`forkDocThread` 存 `doc` / `locator` / `after` / `excerpt`；`docAnchorOf` 给整个锚点；`asidesForDoc(session, doc)` 只给那份文件的旁问（含其内分支），另一份文件的不进来；`threadLabel` 先取引文；`threadOutline` 的 `last` / `guides`（兄弟、末位、深层、孤儿）、根标签 `主对话`；同一场对话里主对话与旁问的系统提示词逐字节相同 |
| `tests/sessionSchema.test.mjs`（改） | 阶段 2 的 doc 锚点缺 `doc` 时从 `session.doc` 补齐；两者都没有就丢锚点；`after` 的三种取值；写 `schema: 3`、文件锚点的镜像仍是 `null`；`excerpt` 校验（超长 / 类型错就丢，线程其余不动）；普通对话往返 |
| `tests/docExcerpt.test.mjs`（新） | `planExcerpt`：整份放得下给 `whole`；放不下给窗口（行数、标题吸附、token 上限）；整篇锚点只可能 `whole`；空文件 `undefined`；`text` 不超过 `EXCERPT_MAX_CHARS`；`excerptText()` 的字节（路径行、行号行、正文）；`normalizeExcerpt` 的接受与拒绝 |
| `tests/docContext.test.mjs`（改） | `requestPlan` 只由 `root` / `prompts` 决定，`reserve === promptReserve()`；旁注随锚点种类不同；`planDocumentContext` 的用例删除（改到 `docExcerpt`） |
| `tests/prompts.test.mjs`（改） | `systemPromptFor` 不再接受 `document`，同一 `root` / `prompts` 的输出逐字节固定；`DOC_ASIDE_PROMPT` 的新首句 |
| `tests/docSource.test.mjs`（改） | `docMarkers(session, doc, text)`：只解那份文件的旁问；旁问里的分支共用同一条位置；缓存按 `(threads, docKey, hash)`，换文件重新算 |
| `tests/fileBrowser.test.mjs`（新） | `filterEntries`：大小写不敏感、目录前文件后保持、空词全给；`parentOf` / `joinPath` / `crumbsOf`（根、深层）；`rankFiles`：子序列匹配、连续与路径分隔的加分、大小写、排序稳定、上限、无匹配返回 `[]` |
| `tests/recentFiles.test.mjs`（新） | 最近：新的在前、去重、上限 8、按项目分开、没记录给 `[]` |
| `tests/projectFile.test.mjs`（新） | `fileAfterSwitch()`：同项目保留；离开关闭；回到项目恢复；换项目恢复该项目的文件；项目或文件没了不恢复；弹出层同项目保留、否则关闭。`lastFileOf()` / `rememberLastFile()` / `forgetLastFile()` 的存取与坏数据 |
| `tests/rightPane.test.mjs`（新） | 四种组合（焦点 / 文件 + `convoOpen` / 文件 + 关 / 对话 + 无焦点）与 `layer` |
| `tests/presets.test.mjs`（改） | `usesMainPreset(threadId, mainThreadId)` 两种；`resolvePreset` 不再看 `session.doc` |
| `tests/panes.test.mjs`（改） | `App` 对 `file` 渲染 `FileView`；`FileView` **不** import `Conversation` / `Composer` / `Thread`（反向钉子：中栏只有文件）；`Margin` 通过 `rightPane()` 决定内容；`Rail.tsx` 不再有 `session.doc && <Icon name="file"`；文件视图的滚动容器仍是 `pane-scroll` + `page-scroll`；`SourceCode.tsx` 里 `data-src` 不在行号所在的那层（`.doc-ln` 在 `.doc-line` 外） |
| `tests/tools.test.mjs`（改） | `toolSchemas()` 无参、八个工具全给；`mutates()` 不变 |
| `tests/view.test.mjs`（删） | `viewFor` / `viewStack` 不存在了 |

`tests/docRead.test.mjs` 再加一条 `indexProjectFiles()`：跳过 `node_modules` 与 `.` 开头、不跟符号链接、按 `MAX_FILES` 截断并给 `capped`、相对路径用 `/`。

---

## 十、风险与待定

**风险**

1. **旧文件会话的旁问质量下降**：不再带整份文件，只有引文（+ 文档旁注）。它的第二轮起本来就只有引文，所以真正的损失是「首问那一次没看到全文」。要补的话得给旧会话留第二条正文通道，代价是系统提示词不再唯一——本阶段不做。
2. **摘录在创建时就冻住**：文件后来改了，旁问仍按当时的原文回答。这是刻意的（和 `retry` 的快照规则一致），但读者可能以为模型看到的是现在的文件；缓解是模型手上有 `read`，摘录里也带着路径。引文本来就是这个行为。
3. **行号与 `data-src` 的结构约束**：行号必须在 `[data-src]` 元素之外，否则每一行都退化成整行快照，选区偏移全错。由 `panes.test.mjs` 的源码钉子和 `docSource` 的现有测试共同守住；改动 `SourceCode` 的 DOM 时先看这两处。
4. **旁问可以用 `write` / `edit`**：这是「工具就是这场会话的工具」的代价。写入仍要审批，文件视图的 watcher 会把改动读回来，正在读的读者会看到正文跳一下。可接受，但要记住旁问不再是「只读的阅读桌」。
5. **`after` 指向的消息不在了**（手改过的文件）：按今天的规则退回「整个继承父线程」。前缀会变，缓存失效一次，不致命。
6. **⌘P 的索引成本**：4000 条、深度优先、目录内 `localeCompare` 排序，几十毫秒；每次打开都重新走一遍，不缓存，保证看到的是磁盘现状。超大仓库只给前 4000 条。
7. **右栏宽度与窄窗口**：文件开着时右栏默认开着（宽度 ≥ 1040），窄窗口默认收起、页眉给一个 `对话`。读者不点它就不会看到对话——这是刻意的（先读文件），但也是新界面上最容易漏掉的一步。
8. **Esc 的所有权**：设置、确认框、⌘P、弹出层、`⑂` 树、笔记卡、输入框都会先认领 Esc；关文件的那一条必须最后判，否则读者在输入框里按 Esc 会丢掉阅读位置。
9. **删掉 `viewStack` 之后没有「上一份文件」**：从回答里连点两个路径，第一份文件只能从 ⌘P 或弹出层再找回来（位置还在 `scrollMemory` 里）。这是用户定下的取舍。
10. **`session.doc` 的双重身份**：它现在是「旧文件会话的出身」，还负责工具根与路径可点。别在新的地方用它判断「现在在看文件」——那由 `view.kind === 'file'` 说了算。
11. **`excerpt` 让会话文件变大**：每条文件旁问多几 KB（上限 12 000 字符）。一场对话几十条旁问就是几百 KB，比整份文件进会话小得多，但值得在设置 → 存储里看得见。
12. **旁问的首问可能被裁掉**：`keptEntries()` 从最旧的消息丢，首问带着摘录和引文，长旁问会把它裁走——和今天的引文完全同样的行为，不新增机制。

**待定**

1. `⌘P` 要不要也列目录：本阶段只列文件，目录走弹出层。
2. 代码文件的页眉要不要显示语言（`ts`）：现在只有路径与扩展名，先不加。
3. 深度超过 8 的树把最后几级合成一格，够不够：真遇到深树再说。

---

## 十一、产品问题：已定（2026-11-28）

六条都已由产品点头，下面是定下来的答案；文档其余各节按这一节读。

| # | 问题 | 决定 |
|---|---|---|
| 1 | 打开文件时，右栏是否保留读者正在看的那条旁问？ | **保留。** 打开文件只换中栏，右栏的焦点不动；焦点只由读者自己的动作（面包屑、`⑂` 树、标记、`旁问`）改变。 |
| 2 | 选中一段时，新旁问挂在主对话下，还是挂在当前聚焦的那条旁问下？ | **挂在右栏此刻显示的那条线程下（2026-11-28 改）。** 右栏显示主对话就挂在主对话下，显示某条旁问就挂在那条旁问下；`after` 取那条线程在创建那一刻的最后一条消息（还没有消息就是 `null`）。右栏收起、没有线程在屏幕上时回到主对话。 |
| 3 | 文件里的朱色浅底只画本场对话的旁问，还是也画别的对话问过的段落？ | **只画本场对话。** `docMarkers()` 只读当前 `session`。 |
| 4 | 旧的文件会话还出现在左栏吗？ | **出。** 标题是文件名，打开时顺手打开它那份文件；它作为普通对话照常可读、可问。 |
| 5 | 弹出层的搜索只过滤当前目录，还是递归？ | **只过滤当前目录。** 递归搜索是 ⌘P 的事。 |
| 6 | 窄窗口（< 1040）打开文件时，右栏默认收起、页眉给一个 `对话`，还是右栏照开、把正文挤窄？ | **默认收起。** 页眉的 `对话` 把右栏叫回来；读者点 `旁问` 时也会打开。 |

第 2 条推翻了原来的建议（原为「固定挂在主对话下」）。读者正读着一条旁问，从它的回答或它引的原文里再划一段来问，新的问题是那一条的延续；`after` 仍把上下文截在创建那一刻，所以它看得到父旁问的历史，也看得到父旁问当时看到的主对话，而看不见之后主对话又说了什么。面包屑因此可能读成 `主对话 › 旁问 › 旁问`，`⑂` 树里它也在父旁问那一层的下面。

同一批定下的实现参数：

- `EXCERPT_TOKENS = 2000`、`EXCERPT_MAX_CHARS = 12000`；
- 弹出层宽 `320px`、「最近」最多 6 条；
- 系统提示词里的正文段（`ChatRequest.document` / `DocumentSection` / `documentSource()`）与只读的文档旁问工具集（`readOnly`）一次性全部删掉，本阶段不保留任何第二条正文通道。

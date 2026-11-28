# 第二阶段：读项目文件（技术设计）

> 已被 [`stage-2-revision.md`](stage-2-revision.md) 修订：文件改为在中栏读，对话留在右栏。与本文冲突处以后者为准；本文保留作当时的设计记录。

已按本文实施；方向随后被修订版取代。2026-11-28 定范围。

第一阶段把正文从「主线程的消息列表」推广成会话可以挂的东西，代码就位、界面没变。第二阶段只做一件正文：**项目里的文本文件**。范围按 `docs/vision.md` 四：点开只读，选中一段在旁边问，问完回到原处。文件列表是正文栏里的一页，不是侧栏里的树。

这一阶段不写新的存储格式：`DocRef`、`Session.doc`、`docKey`、`Thread.anchor`、`resolveAnchor`、`planDocumentContext`、`documentSource()` 的接缝都是第一阶段留好的。第二阶段把它们接上界面和 IPC，再补选区到偏移这一段第一阶段明确留给本阶段的东西。

明确不做：侧栏文件树、一条「全文」主线、编辑文件、PDF、论文库、翻译、写作。整篇的问题进右栏的一条旁问（第三节第 1 条），二进制与图片只给状态字（2.3、第三节第 3 条）。

---

## 一、范围

| 做 | 不做 |
|---|---|
| 工具行的文件名、回答里的路径、项目页的文件名都能点开 | 侧栏里展开文件树 |
| 点左栏的项目名，正文栏打开文件列表（子目录、最近打开） | 文件列表做成第四栏或弹出层 |
| Markdown 与代码只读渲染；公式、表格、围栏图示照旧 | 任何写回、保存、另存 |
| 选中一段 → 右栏一条旁问；正文里用 `--aside-wash` 标出问过的区间 | 一份文档一场「全文」主线（整篇的问题只作为一条旁问，见第三节第 1 条） |
| 底部的输入框：整篇的问题都接在同一场旁问里（见第三节第 1 条） | PDF、图片、二进制文件进正文（见 2.3 与第三节第 3 条） |
| 返回上一次所在的对话 / 文件 / 文件列表 | 多个文件同时打开（标签页） |

### 阶段一留下的与还缺的

第一阶段已经把数据结构和请求拼装做完，第二阶段接的是界面、IPC 和一段映射：

| 已经有（阶段一，代码里在） | 位置 |
|---|---|
| `DocRef`、`normalizeDocRef()`、`docKey()`、`docLabel()`、`sessionProjectId()`、`docSessionMeta()` | `src/shared/docRef.ts` |
| `Session.doc`、`SessionMeta.doc`，索引带 `doc`、`INDEX_VERSION = 2` | `src/shared/types.ts`、`src/main/sessionIndex.ts` |
| `Thread.anchor`、`forkDocThread()`、`asidesForDoc()`、`threadLabel()` | `src/renderer/src/session.ts` |
| `buildTextLocator()`、`clampSelection()`、`resolveAnchor()` | `src/renderer/src/anchor.ts` |
| `planDocumentContext()`、`systemPromptFor({ document })`、`ChatRequest.document`、`promptReserve({ document })` | `documentContext.ts`、`prompts.ts`、`session.ts` |
| 文档请求的只读工具（`req.document` → `toolSchemas({ readOnly })`） | `src/main/agent.ts` |
| `view`、`viewFor()`、`ConversationView`、`App` 里的 switch | `store/view.ts`、`view.ts`、`App.tsx` |
| `documentSource()` 的空实现（返回 `undefined`） | `store/stream.ts` |

| 还缺（第二阶段补） | 不补会怎样 |
|---|---|
| `doc:read` / `doc:list` / `doc:probe` / `doc:watch` | 读不到文件，文件列表无从渲染 |
| `openDocument()` / `createDocumentSession()` / `openProject()` / `back()` | 没有打开的入口 |
| `documentSource()` 的返回值 | 每个请求都不带正文，旁问不知道在问什么 |
| `persist()` 的 `doc` 空会话跳过 | 在文档里切一次预设就多一场空会话文件 |
| `pinSession()`（写笔记前落盘） | 笔记的 `sessionId` 指向一场不存在的会话 |
| `StatsLine` 的正文 reserve、三处根目录改 `sessionProjectId()` | 圆环少算；文件会话没有工具根、没有项目沙箱段 |
| `Composer.onSend` / `onFocus`、`usesMainPreset()` | 底部输入框开不出旁问，根线程用错预设 |
| `askAside()`（找 / 建整篇旁问）、`wholeAside()` / `docComposerThreadId()`、`forkDoc()`、右栏的「本文的旁问」 | 选中一段、问整篇都没有反应 |
| 选区 → 偏移的映射与标记 | 锚点只能拿到整篇，`--aside-wash` 画不出来 |

---

## 二、场景与决定

### 2.1 打开

| 入口 | 怎么认出路径 | 打开什么 |
|---|---|---|
| 工具折叠里的 `read` / `ls` / `grep` / `find` / `write` / `edit` 行 | `node.wire` 里与 `ToolCall.id` 同 id 的 `WireToolCall.args`（JSON），取 `path`；没有 `wire` 的旧节点只认 `read` / `ls` 的整串 `args` | 文件 → 文档；目录 → 该项目页的那个目录 |
| 回答正文里的路径 | `findPathMentions()`（纯函数）在文本节点上找候选，点击时用 `doc:probe` 确认存在 | 同上 |
| 回答里的相对 Markdown 链接与行内代码 `` `src/a.ts` `` | 链接的 href / 代码的文本本身 | 同上 |
| 项目页的文件行 | 列表本来就是真实目录项 | 同上 |
| 左栏项目名 | — | 项目页（根目录） |
| 左栏项目下的文件会话 | `SessionMeta.doc` | 那个文件的文档 |

几处细节：

- **`ToolCall.args` 不是路径的来源。** 它是 `agent.ts` 的 `describeArgs()` 拼给人看的一行：`read` 是 `String(args.path ?? '.')`，`grep` 是 `pattern · path · glob`，用 ` · ` 拆是不安全的（文件名里可以有 ` · `）。`ToolCall.id` 就是 `WireToolCall.id`（`agent.ts` 用 `call.id` 建 `row`），所以从 `node.wire` 按 id 取原始 JSON 是确定性的。`find` 的 `pattern` 是 glob，不是路径，只认它的 `path`（目录）。
- **旧节点的退化。** `node.wire` 缺字段（阶段一之前的会话）时只给 `read` / `ls` 加可点：这两个工具的 `args` 整串就是路径，其余一律不点。宁可少一个入口，不猜。
- **目录 vs 文件由主进程说了算。** 点击统一走 `doc:probe`（收一个数组，今天每次只放一条；留数组是为了一次问一批时不必再加频道），它返回这一条是 `file` / `dir` / 不存在。渲染时不做 `stat`，所以一个工具行、一段正文都不为「这里能不能点」付 IPC。同一条路径点第二次仍然是先 probe：结果只在一瞬间用，不做缓存。
- **正文里的路径怎么算候选**（`findPathMentions(text)`，纯函数）：

  | 规则 | 例 |
  |---|---|
  | 按空白和标点切（ASCII 与全角都算）；不跨行 | `见 src/main/store.ts，它…` → `src/main/store.ts` |
  | 去掉结尾的 `.` `,` `;` `:` `)` 等标点 | `（src/a.ts）` → `src/a.ts` |
  | 去掉开头的 `./` | `./a.md` → `a.md` |
  | 最后一段有扩展名（`.` 后 1–8 位、以字母开头），或以 `/` 结尾 | `README.md`、`store.ts`、`docs/` 算；`src/main`、`and/or`、`24/7` 不算 |
  | 拒绝：含 `://`、以 `/` 或 `~` 开头、含 `\`、含 `*` / `?`、有 `..` 段、超过 200 字符 | `https://x/a.ts`、`a/**/*.ts`、`/etc/hosts` 都不算 |
  | 数字开头的扩展名不算 | `3.14`、`v1.2.3` 不是路径；`index.html` 是 |
  | 结尾的 `/` 表示目录 | `docs/` 打开目录页 |
  | 一个文本节点最多取 40 条 | 防止一段日志变成 300 个链接 |

  插件只在正文的文本节点上跑：`pre`、`math-node`、已经有 `<a>` 的子树、以及围栏图示里的文字都不找路径（不嵌套链接，也不把代码里的 `a.b` 变成链接）。

- **存在性在点击时确认，不在渲染时。** 这是本阶段唯一一处刻意放松「只给存在的路径加链接」：渲染时确认要给每条回答做一次 IPC，拿到结果还要让那一条消息重排；一条路径判错的代价是点开时收到一句 `文件不在了`，而渲染时确认的代价是每条回答一次往返。`doc:probe` 拒绝项目外的路径（`只接受项目内的相对路径`），所以一个误判的 `foo.bar` 只会得到 `文件不在了`，不会打开任何东西。
- **没有项目的对话什么都不点。** 根目录来自 `sessionProjectId(session)`（`src/shared/docRef.ts`）；`App` 把它放进一个 `ProjectPaths` 上下文，为空时 `docPaths` 插件、`Link`、工具行都不接。文档视图本身也只在项目里存在。
- **同一份文件只开一场会话**：`docKey(doc)` 在 `sessions: SessionMeta[]` 里查（`docSessionMeta()`），找到就 `openSession(id)`，找不到就 `createDocumentSession(doc)`（纯函数，摆在 `createSession()` 旁边：根线程空、`doc` 就位、`title = docLabel(doc)`、`named: true`）。已经在看同一份文件时不再重开（`docKey(view.doc) === docKey(doc)` 就只改焦点），避免把刚读到的快照和滚动位置扔掉。
- **打开文件会停掉正在流的回答**：`openSession()` 已经有 `if (get().stream) get().stop()`，`openDocument()` 照做。不这么做，`flushDelta()` 会往新会话里写旧请求的增量（它读 `get().session`）。
- **返回**：`viewStack: Array<{ view: View; sessionId?: string }>`（不落盘，最多 20 条）。`openDocument()` / `openProject()` 在离开当前视图前压一条；`back()` 弹一条：对话 → `openSession(sessionId)`，文档 → 按 `docKey` 找回那场会话再打开，项目页 → `setView({ kind: 'project', … })`。从右栏或左栏直接 `openSession()` / `newSession()` 清空栈——那是新目的地，不是往回走。栈空时文档视图回到这份文件所在的文件夹页面（`openProject(projectId, dirname)`，根目录文件回到项目根）；对话与项目页不画 `返回`（项目页从左栏或面包屑走），所以 `返回` 永远不是点不动的按钮。

### 2.2 项目页

`View` 加第三种取值：

```ts
export type View =
  | { kind: 'conversation' }
  | { kind: 'document'; doc: DocRef }
  | { kind: 'project'; projectId: string; path: string } // path 相对项目根，'' 是根
```

页面内容，从上到下：

1. 项目名（页眉，和对话标题同一个 `.page-title`）。
2. `最近`：本项目里 `SessionMeta.doc` 的文件，按 `docKey` 去重取最新一场，按 `updatedAt` 倒序，最多 5 条。点一条就是 `openDocument()`。纯函数 `recentDocs(sessions, projectId, limit)` 放进 `src/shared/docRef.ts`，和 `docSessionMeta()` 挨着。
3. 路径面包屑：`项目名 › src › main`，每一段可点，回到那一层。
4. 目录项：目录在前、文件在后，各自 `localeCompare`（和 `ls` 工具的排序一致）。

| 情况 | 决定 |
|---|---|
| 隐藏项 | 不列。`SKIP_DIRS`（`.git`、`node_modules`、`dist`、`build`、`.next`、`.venv`、`__pycache__`）与所有以 `.` 开头的名字都不出现，和 `fileWalk.ts` 的默认一致；`find --hidden` 那种开关本阶段不做，确实要读的 `.env` 从工具行或正文路径进去 |
| 符号链接 | 不列（`walkFiles` 也不跟）。真要打开一个项目内的链接，从正文路径或工具行走（那里由 `existingInside()` 的 `realpath` 决定） |
| 大目录 | 一次最多 300 项（`tools.ts` 的 `MAX_ENTRIES`），到顶时写 `300 / 1234`（已显示 / 总数，过滤后的）。`doc:list` 自己 `readdir` 一次，不递归 |
| 空目录 | 空页，只有面包屑（原则 4） |
| 项目文件夹不在磁盘上 | 页面只写一句 `项目文件夹不在了`；移除项目由左栏那个已有的删除按钮负责，这一页不新增动作 |
| 子目录进出 | 面包屑向上；点目录项向下；滚动位置不跨目录保留（每次换目录回到顶部） |
| 最近列表里的文件已经不在了 | 照常列出（它是一场会话的入口）；点开得到 `文件不在了` |

`doc:list` 返回 `{ path, entries: Array<{ name; kind: 'dir' | 'file' }>, total }`：`total` 是**过滤后**的条目数（隐藏项不算），`entries` 截到 300，界面用 `entries.length / total` 决定要不要写那一行数。

### 2.3 渲染

按扩展名分三种，不看内容猜：

| 类型 | 判断 | 怎么渲染 |
|---|---|---|
| Markdown | `.md`、`.markdown`、`.mdx` | `DocMarkdown`：和 `MarkdownView` 同一条插件链（公式、表格、围栏图示、`sanitizeFigures`），多两步 `sourceSpans` 与 `asideMarks`（2.4） |
| 代码与纯文本 | `decodeBytes()` 能解码，其余全部 | `SourceCode`：一行一个 `<span class="doc-line" data-src="起:止">`，`--mono`，长行横向滚动。语言按扩展名查表（`ts` / `tsx` / `js` / `jsx` / `py` / `rs` / `go` / `java` / `c` / `h` / `cpp` / `cc` / `cs` / `rb` / `php` / `swift` / `kt` / `scala` / `sql` / `sh` / `bash` / `zsh` / `json` / `yaml` / `yml` / `toml` / `ini` / `css` / `scss` / `html` / `xml` / `vue` / `svelte` / `csv` / `log` / `diff` / `patch`），查不到按 `text` 上色 |
| 非文本 | `decodeBytes()` 返回 `null`（含 NUL 或解码不了） | 不打开：`doc:read` 抛 `这不是文本文件：{path}`，界面只有这一句错误。**不建会话**——没有文本就没有位置可锚，整篇旁问也只剩一句标题。`openProjectPath()` 先读、读通了才换视图，所以点一个二进制文件停在原处，不会闪一下空文档页 |

几条具体决定：

- **默认不走 Markdown。** 只有 `.md` / `.markdown` / `.mdx` 进 Markdown 管道。`.txt`、`.log`、`.env`、`.csv` 按纯文本逐行显示：这些内容里的 `#`、`-`、`|` 会被 Markdown 变成标题、列表和表格，读到的就不再是原文了；逐行显示同时保住精确的偏移。
- **整文件代码不套 `CodeBlock` 的正文，但保留它的外框与颜色。** 外框（`.code` / `.code-bar` / 复制）与懒高亮照用；正文不能走 `codeToHtml`，因为它会重写 DOM（`<span class="line">` 包一层，再拆 token），文本节点的偏移就没了。改用同包的 `codeToTokensWithThemes(code, { lang, themes: { light, dark } })`：它按行给出 `{ content, variants }`，我们自己在带 `data-src` 的行 `<span>` 里拼 token span。行文本与源文件逐字相同（已实测，空白保留），偏移仍然有效，颜色也还在。超过 120 000 字符的文件不上色（只渲染逐行纯文本），避免一次 shiki 把窗口卡住；上色沿用 `CodeBlock` 已有的 IntersectionObserver：块进入视口前一屏才开始。
- **围栏代码块在 Markdown 文档里是整块一个位置。** `CodeBlock` 的 DOM 由 shiki 拥有，逐行标偏移要动组件内部；本阶段接受「在围栏里选中一段 → 定位到整块围栏」：`code` 元素带 `data-src`（围栏正文的区间），`selection` 两端各自快照到它。整文件代码不经过这里（走 `SourceCode`，逐行精确）。
- **相对图片链接不显示。** 已实测：`sanitizeFigures()` 把 `img` 当未知包裹节点丢掉（`DROPPED_TAGS` 里也有 SVG 的 `image`），今天的回答里图片就是不显示的。第二阶段不加图片读取的 IPC（那要把项目文件读成 data URL，是另一件事），所以 README 里的截图仍然缺一块，见第八节。
- **相对链接在有项目时保留。** `sanitizeFigures({ allowRelativeLinks: true })` 多一个开关：`linkHrefIsAllowed()`（`figureHtml.ts`）现在把 `src/a.ts` 这类 href 剥掉（`Link` 收到空 href，点了什么都不发生）。有项目根时（对话与文档）保留 href，`Link` 把没有 scheme 的 href 交给同一个 `openProjectPath()`；主进程的 `doc:probe` 再确认它在项目里。没有项目的对话行为与今天一致（剥掉）。
- **非 UTF-8**：`readProjectFile()` 用 `textEncoding.ts` 的 `decodeBytes()`，页眉显示编码名（`GB18030` / `UTF-16 LE`）；`utf-8` 不显示（和 `read` 工具一致）。
- **240 000 字符上限**（阶段一已定 8）：`text` 只保留前缀，`truncated: true`，**不**在文本里追加 `…（已截断）`——那段字会变成正文的一部分，还会进系统提示词。页眉与统计行各给一个 `已截断`；右栏的引文和旁问照常。
- **空文件**：正文区是空的（原则 4），底部的输入框还在，整篇旁问照常可发。`decodeBytes()` 对空 Buffer 返回 `{ text: '', encoding: 'utf-8' }`，不是错误。

### 2.4 选区到偏移（这一阶段唯一真正难的一段）

`buildTextLocator()` 要的是**文件文本里的偏移**，读者选中的是**渲染后的 Markdown**。两者之间隔着 Markdown 语法（`**`、`` ` ``、`#`、表格竖线、链接地址）和渲染期改写（shiki、KaTeX、图示围栏、`normalizeMath`）。第一阶段没做这段映射，只留了纯函数。

**位置从哪来。** 已实测 `remark-rehype` 把 mdast 的 `position` 带到 hast，`rehype-raw` 之后再走一遍也仍然带：

```
一段 **粗** 文字 [链接](https://x) 和 `code`。
p [6-43]
  TEXT [6-9] "一段 "        ← 文本节点自带精确区间
  strong [9-14]
    TEXT [11-12] "粗"        ← 不含 **
  a [18-33]
    TEXT [19-21] "链接"
  code [36-42]
    TEXT [36-42] "code"      ← 含反引号，长度对不上
```

所以规则是「**文本节点自带的位置，切片和值逐字相同才算精确**」：

| 渲染出来的东西 | 源区间 | 精确？ |
|---|---|---|
| 普通文本节点 | 自己的 `position` | 切片等于值 → 精确；否则快照到最近带位置的祖先 |
| 行内代码 | `code` 元素（含反引号） | 快照（整个代码片段） |
| 行内 / 独立公式 | `math-node` 的源区间（`$…$` / `$$…$$`） | 快照（整个公式） |
| 围栏代码 | `code` 元素的围栏正文区间 | 快照（整块） |
| 图示围栏 | `figure` 的整段围栏区间 | 快照（整块） |
| 表格单元格里的文字 | 文本节点自己的位置 | 精确 |
| 整文件代码 | 行的 `<span>` | 精确（行内按 `textContent` 逐字算） |

`sanitizeFigures()` 只改 `properties` 与 `children`、`displayMath()` 只加 class，`position` 都原样带过；会丢位置的只有 `rehypeMath()` 新建的 `mathNode` 和 `figureFence()` 新建的 `div.figure`，两处都要补。

**三个新步骤都放在 `markdownSource.ts`，由 `markdownPlugins.ts` 组装。** 文档的插件顺序是 `rehypeRaw → sanitizeFigures → figureFence → displayMath → rehypeMath → docPaths → sourceSpans → asideMarks`：`sourceSpans` 必须在公式与围栏都建立完之后才能看见它们（也才能给它们标位置），也要在 `docPaths` 之后（路径已经变成链接、行内代码已经包进 `<a>`），`asideMarks` 又必须看到 `sourceSpans` 写下的 `data-src`。回答那条链只在有项目时多一个 `docPaths`（`MarkdownBody` 从 `ProjectPaths` 上下文里读 projectId，不用逐层传 prop），`sourceSpans` / `asideMarks` 只有文档有。

1. `sourceSpans({ source, edits })`：给每个元素写 `data-src="起:止"`（`position` 换算到源文本坐标，见下）；文本节点里切片与值逐字相同的，替换成 `<span class="src" data-src="…">值</span>`；`pre` 与 `math-node` 的子树不包 span（`CodeBlock` 的 `pre` 组件要求 `children[0]` 是 `code` 元素、再把文本当字符串读，包一层就破坏它）。`rehypeMath()` 现在新建 `mathNode` 时丢掉 `position`、`figureFence()` 新建 `div.figure` 时也丢掉，两处都要把 `node.position` 抄过去——这是第一件要改的既有代码。
2. `asideMarks({ ranges })`：把解析后的区间按 `data-src` 切开文本节点，包 `<mark class="aside-mark" data-aside="t1 t2">`；命中「快照」类元素（公式、围栏、整块代码）时不给它加 `mark`（`mark` 套块级元素不合法），改成给那个元素加 `data-aside`，CSS 用同一份 `--aside-wash` 打底。两段区间重叠时先合并。

**`normalizeMath()` 会改长度**（`\[…\]` → `\n$$\n…\n$$\n`，`\(…\)` → `$…$`），所以文档模式用的是它的映射版本：

```ts
// mathRender.ts
export interface SourceEdits {
  /** 归一化文本里的偏移 → 源文本偏移；落在替换段内部时钳到段首（起点）或段尾（终点）。 */
  toSource(offset: number, edge: 'start' | 'end'): number
}
export function normalizeMathMapped(source: string): { text: string; edits: SourceEdits }
```

`normalizeMath()` 保持不动（回答仍然用它，字节不变）；`normalizeMathMapped()` 只给文档用，`edits` 是一张替换段的表（每段记归一化坐标、源坐标、删掉与插入的长度），`toSource()` 线性/二分扫一遍。公式通常只有几处，代价可以忽略。

**选区 → 偏移**，纯函数在 `src/renderer/src/docSource.ts`：

```ts
export interface SourceSpan { value: string; start: number; end: number }
/** 选区一端：第几个 span、span 内第几个字符。 */
export interface Boundary { index: number; offset: number }

export function resolveSelection(
  spans: readonly SourceSpan[],
  from: Boundary,
  to: Boundary
): { start: number; end: number } | null
```

规则：精确 span 直接 `start + offset`；非精确 span 起点取 `span.start`、终点取 `span.end`（快照整段）；端点落在没有位置的节点上（`rehype-raw` 插进来的换行）时，向上找最近的 span；两端排序、`end <= start` 时返回 `null`（`buildTextLocator()` 本来就把空选区变成 `whole`）。DOM 侧的胶水单独放在 `docSelection.ts`：`spansFromDom(root)` 按文档顺序把 `span[data-src]` 读成 `SourceSpan[]`，再把 `Range` 的两端换成 `Boundary`；`selection.ts` 的 `watchSelection()` 改成从命中的节点往上找已注册的根（现在固定找 `[data-msg]`），这样消息和文件正文共用一套监听，`PickedPassage` 多带一个 `range: Range`（克隆过的），文件正文在 mouseup 那一刻就把偏移算好。

**反向：把解析后的区间画回正文。** `resolveAnchor(locator, { text, hash })` 对每条旁问给出 `{ state, range }`（`lost` 没有 range）。`DocumentView` 把 `asidesForDoc(session)` 逐条解析、合并，得到 `ranges: Array<{ start; end; threadIds; newest }>`，交给 `asideMarks`。区间一变就重排整篇（文档不流，重排只在加旁问、重新读文件、切文件时发生）。

**选到渲染期才有的内容时**（公式里的字符、图示里的字、围栏代码）：

- 起点在公式里 → 取公式的 `$…$` 起点；终点在公式里 → 取公式结尾。选区跨「正文 + 公式」时两端各自快照，`locator.text` 会带上 `$` 或反引号——这是对的，`resolveAnchor()` 是在**源文本**里搜 `locator.text`，带标记的那一串才找得到。
- 右栏的引文用 `MarkdownView` 渲染，带标记的引文会再排成公式 / 代码，读者看到的仍然是他选中的那一段。
- 两端都落在没有位置的内容里（图示里选中一片 SVG）→ 快照到整个围栏，引文就是整段围栏（超过 `SELECTION_MAX = 4000` 时按 `clampSelection()` 截断）。

### 2.5 文档旁问与右栏

- **右栏还是 `Margin`。** `view.kind === 'document'` 且 `focusThreadId === null` 时不再返回 `null`，改为画「本文的旁问」（前提是 `asidesOpen`，见 2.7）：`asidesForDoc(session)` 里 `parentThreadId === mainThreadId` 的那些（嵌套分支仍由右上角 `⑂ n` 的树展示）。一行是 `threadLabel()`（第一条提问的前 28 字）、行号（`L42` 或 `L42–45`，整篇的不写）和状态字（`原文已改动`）。点一行 `focus(threadId)`；有 `range` 的顺带把正文里对应的 `<mark data-aside>` 滚进视野。`focus(null)`（面包屑、关闭钮）回到这份列表；列表自己的关闭钮把 `asidesOpen` 置 false，点标记、点「旁问 n」、新开一条旁问都把它置 true。
- **标记**：`--aside-wash` 打底，不加边框、不加图标、不写字（原则 3）。点一下 `focus()` 最新那条；一段被多条覆盖时合并成一个 `<mark>`，`data-aside` 带全部 id，取 `createdAt` 最新的那条。区间与状态由同一个纯函数 `docMarkers(session, { text, hash })`（`docSource.ts`，按 `session.threads` 与 `hash` 做 WeakMap memo）算出：返回 `Array<{ thread, state, range? }>`，`DocumentView` 拿它喂 `asideMarks`，`Margin` 拿它写行号与 `原文已改动`——两处不各算一遍。
- **锚点状态**：`exact` 不写；`moved` 不写（位置本来就是算出来的）；`lost` 写 `原文已改动`，不画标记，旁问照常可读可发。列表里不单独分组（阶段一待定 6 的答案：不分，一条状态字够）。
- **面包屑第一格**：文档会话显示 `docLabel(doc)`（文件名去掉扩展名），点它 `focus(null)` 回到列表。`threadOutline()` 的根行同样换成 `docLabel(doc)`，并且根行不显示「空分支」小圆点（文档会话的根线程永远没有消息）。
- **选中一段** → 浮出 `旁问` 按钮（复用 `.fork-pick`，朱色，图标 `fork`）→ `forkDoc(locator, quote)`：`forkDocThread()` 建线程、`focus(threadId)`、`persist()`。之后读者在右栏的输入框里问，走今天的 `send(threadId, …)`。
- **底部输入框：整篇的问题只有一条线程。** `wholeAside(session)`（`session.ts` 的纯函数）找 `parentThreadId === mainThreadId`、`anchor.kind === 'doc'`、`locator.kind === 'whole'` 的那条旁问，多条（旧数据）取 `createdAt` 最新的；没有就由 `askAside()` 在第一次提问时建一条。底部输入框绑定到这条线程：

  ```ts
  /** 底部输入框的线程：有整篇旁问就是它，没有就是根线程。 */
  export function docComposerThreadId(session: Session): string
  ```

  - 还没有它：输入框的预设 / 思考落在根线程上（`usesMainPreset(..., hasDoc)` 为假，默认取 `branchPresetId`）；`askAside()` 建线程时把根线程此刻的 `presetId` 与 `thinking` 抄过去，读者在第一次提问前选的预设不会丢。
  - 已经有了：输入框的预设 / 思考就是这条旁问自己的（`setPreset()` / `setThinking()` 作用在它身上），`StatsLine` 报的也是它的窗口与轮数。
  - 点一下底部输入框（获得焦点）而这条旁问已经在时，`focus(wholeAsideId)` 并把 `asidesOpen` 置真：右栏换成它，读者接着上文问，也看得见正在流回来的回答；还没有它就保持列表，第一次发送之后才建并聚焦。点别处、点列表里另一条都不改这个绑定。
  - 它是一条普通旁问：出现在「本文的旁问」里（按 `locator.start` 排最后），没有标记（`whole` 没有区间），`documentSource()` 给它的 `anchor` 是 `{ kind: 'whole' }`（大纲模式下没有窗口，只有引文）。

  `Composer` 加两个可选的入口：`onSend?: (text, attachments) => Promise<boolean>`（默认还是 `send(threadId, …)`）与 `onFocus?: () => void`（只在正文输入框获得焦点时触发，预设 / 思考 / 附件的控件不算）；文档视图传 `askAside` 和上面那条聚焦，占位文字仍是 `问点什么…`。`Conversation` 的 `body` 模式不再渲染 `JumpRail`：它的 `threadId` 现在是整篇旁问，会有轮次，跳转栏不该出现在正文旁边（那是右栏的事）。
- **闸门与写入分开。** `send()` 里的 `sendBlocker()` + 附件能力抽成 `admit(threadId, text, attachments)`（只判断、不写节点），把「追加提问与空回答节点、`persist()`、`streamInto()`」抽成 `writeTurn(threadId, text, attachments)`；`send()` = 两者相接。`askAside()` = 以 `docComposerThreadId()` 过 `admit()` → 没有整篇旁问就 `forkDocThread()` 建一条（抄根线程的 `presetId` / `thinking`）并 `focus()` → `writeTurn()`。被拒的发送不会留下一条空旁问（阶段一第六节已经点过这个坑），也没有第二次闸门要重跑。
- **新会话要出现在左栏。** `writeTurn()` 第一次 `persist()` 成功之后，如果 `sessions` 里还没有这场会话就刷新一次 `listSessions()`（和 `nameSession()` 收尾那一步一样）。文件会话是 `named: true`，没有命名请求顺带刷新；漏了这一步，文件已经落到磁盘上，左栏和项目页的「最近」却都还看不到它。
- **只读工具**：文档会话的每一条请求都带 `document`，`agent.ts` 的 `readOnly = req.document !== undefined` 已经让 `toolSchemas({ readOnly })` 只发 `ls` / `read` / `grep` / `find`，模型点名 `write` / `edit` 时返回「只读旁问」。不需要新代码。
- **默认预设**：文档会话的根线程不是「主对话」。`presets.ts` 增加 `usesMainPreset(threadId, mainThreadId, hasDoc)`，`resolvePreset()` 与 `Composer` 都调它（`Composer` 不订阅整个会话，多订阅一个 `Boolean(session?.doc)`），于是根线程（整篇旁问还没建时）走 `branchPresetId`、整篇旁问与划选出来的旁问各走自己创建时的预设，只有普通对话的主线程走 `mainPresetId`。`forkDocThread()` 的 `presetId` 由调用方给：`forkDoc()` 用 `branchPresetId`，`askAside()` 用根线程那一刻的值。这是第一阶段设计里列了、代码里还没落的一处。

### 2.6 改动与生命周期

| 情况 | 决定 |
|---|---|
| 文件在外部被改 | 窗口重新获得焦点时重读；同时主进程对**文件所在目录**下一个 `fs.watch`（不是文件本身：编辑器常用「写临时文件再改名」，监视文件会断），250ms 合并，推送 `doc:changed`。重读替换 `openDoc.text/hash`，标记按新文本重定位 |
| 正在发的那一轮用的快照 | 请求里那份 `ChatRequest.document` 是发送时拷贝出去的，重读不动它。读者看到的正文会变，问题仍针对他按下发送时读到的那一段；下一轮用新快照 |
| 文件被删 / 改名 | 重读得到 `missing`：页眉写 `文件不在了`，正文区空；右栏的旁问照常可读（引文在），`resolveAnchor()` 全部 `lost`（`原文已改动`）；发送被拒（见第五节第 8 条） |
| 项目被移除 | 现有级联就够：`SessionMeta.projectId` 是派生的（`sessionIndex.ts` 的 `sessionProjectId()`），`project:remove` 删掉这些会话，渲染层 `removeProject()` 看到当前会话被删就 `openFirst()` / `newSession()`。`openDoc` 与 `viewStack` 跟着清空 |
| 空会话落盘 | `persist()` 增加一条：`doc` 存在、没有消息、且根线程之外没有线程时跳过（判定抽成纯函数 `blankDocumentSession()`，放进 `session.ts`，有测试）。阶段一写的是「`nodes` 为空就跳过」，那样划出一段又切走会把这条**空旁问**丢掉，所以条件收窄成「一条旁问都没有」 |
| 在文档里写笔记 | 笔记的 `sessionId` 不能指向一个没落盘的会话。`persist()` 因此加一个 `force` 出口 `pinSession()`；`Notebook` 的 `writeNote` 先 `await pinSession()` 再 `saveNote()`（笔记写入本来就走一个串行队列） |
| 回到上一处 | 见 2.1 的 `viewStack`。对话的滚动位置由 `scrollMemory.ts` 记住（模块级 `Map`，键 `sessionId:threadId`，文档键 `docKey`）；只有记下的位置会恢复：在中间就恢复并停掉跟随，贴底就照旧贴底。没有记录的对话/线程按今天的样子打开（不滚动，跟不跟随由它打开时离尾部多远决定），文件从开头打开 |
| 底部草稿 | `Composer` 的文本草稿目前是组件 state，切换视图就没了。把文本草稿提到一个模块级 `Map`（键 `sessionId:threadId`），切回来时还在；附件托盘不跨视图保留（它的分类是异步的，跨会话复活反而危险） |

### 2.7 布局

- **阅读宽度**：正文用 `--col`（设置 → 阅读），和对话、标题左边缘对齐。代码行不折行：`white-space: pre` + 横向滚动（`.code-body` 已经这样做），不套 `overflow-wrap: anywhere`。
- **窄窗口**：`asidesOpen` 是唯一的开关。打开一份文件时它的初值由宽度决定——`window.innerWidth >= 1040` 且有旁问就是开着的，否则关着；之后由读者的动作决定：关掉按钮置 false，点标记、点「旁问 n」、新开一条旁问、点底部输入框（已有整篇旁问时）都置 true。列表在 `asidesOpen` 时出现，文档页眉上的 `旁问 3`（标签 + 数据，只在有条目时出现）随时可以打开它——不新增第四栏，也不做抽屉。
- **代码长行**：横向滚动在块内，滚动条照旧不显示（原则：滚动条由跳转栏表示；代码块没有跳转栏，横向滚动靠触控板，可接受）。
- **页眉**：左边是相对路径（`--mono`，数据），右边是 `返回`、`旁问 n`、编码（非 UTF-8 才显示）、`已截断`（截断才显示）。全是标签 / 数据 / 状态，没有一句解释。
- **左栏**：项目下的文件会话行在标题前多一个 `file` 图标（`icons.ts` 里已有的那个，`--icon-sm`、`--ink-3`，和对话行同高）。没落过盘的会话行不出现（见 2.6 的空会话规则），所以点开一个文件但不问，左栏没有任何痕迹；点一行 `openSession()` 就进文档视图。
- **空与缺失**：空文件正文区空着；`文件不在了` / `项目文件夹不在了` / `不是文本文件：…` 是状态与错误，各一句，不带建议句。
- **不新增颜色与字号**：`--aside-wash` 已经在了；`.doc-path` 静止时和正文完全一样（不改色、不加下划线、不加底色），只在 `:hover` 时出现一条 `--hair` 的细下划线，不换成墨绿；行号用 `--ink-3` + `--fs-2xs`。改完在真实窗口里看一眼（`design.md` 九）。

---

## 三、已定（2026-11-28）

四条产品口径由用户在这一天定下：

1. **底部有输入框；整篇的问题只有一条线程。** 第一次提问时建一条 `{ kind: 'whole' }` 的旁问，之后每句话都追加到它上面（旧数据里有多条 `whole` 旁问时取 `createdAt` 最新的那条接着问，其余的照常可读）。它不是「全文」主线，就是一条普通旁问：右栏显示它、`asidesForDoc()` 把它排在最后、面包屑点得进去。一份文档的整篇问题本来就该接着上文问，不必每句各开一条孤立的线程。
2. **文件会话出现在左栏该项目的对话列表里**，行首一个 `file` 图标和普通对话区分。只有落过盘的会话才出现——没问过的文件本来就没有会话文件。点一行进文档视图。
3. **非文本文件只给状态字 `不是文本文件`**：不打开、不建会话，也不给「用其他应用打开」的动作。没有文本就没有位置可锚，PDF 留给候选。
4. **正文里的路径平时和正文一样**：不改颜色、不加下划线；悬停时出现一条 `--hair` 的细下划线，不换成墨绿（原则 6，一行里五六个带颜色的路径会把正文读碎）。

技术口径（同一天定）：Markdown 与纯文本按扩展名分流；围栏代码整块定位；整文件代码逐行定位并按行上色（上限 120 000 字符）；正文路径点击时确认存在；有项目时保留相对链接；文件监视用目录 + 窗口焦点；空旁问的落盘条件；笔记写入前先落盘。

---

## 四、数据与接口

### 类型

`DocFile` / `DocEntry` / `DocListing` / `DocProbe` 要过 IPC，放进 `src/shared/types.ts`；`View` 与 `ViewEntry` 只活在渲染层，留在 `src/renderer/src/store/types.ts`（`view.ts`、`App.tsx` 已经从这里取）。

```ts
// src/renderer/src/store/types.ts
export type View =
  | { kind: 'conversation' }
  | { kind: 'document'; doc: DocRef }
  | { kind: 'project'; projectId: string; path: string } // '' = 项目根

/** 返回用的一步；`sessionId` 只在对话视图里有。 */
export interface ViewEntry { view: View; sessionId?: string }

// src/shared/types.ts
/** 一次读文件的结果；偏移与哈希都针对 text（已解码、已统一换行）。 */
export interface DocFile {
  text: string
  encoding: TextEncoding   // 从 src/main/textEncoding.ts 提到 src/shared/
  hash: string             // 解码后文本的 SHA-256
  bytes: number            // 磁盘上的字节数
  truncated: boolean       // 超过 240 000 个字符
}

export interface DocEntry { name: string; kind: 'dir' | 'file' }
export interface DocListing { path: string; entries: DocEntry[]; total: number }
export interface DocProbe { path: string; kind: 'file' | 'dir' | 'missing' }
```

`TextEncoding` 与 `ENCODING_LABEL` 现在只存在于 `src/main/textEncoding.ts`，渲染层要拿来显示 `GB18030`。把这两个搬到 `src/shared/textEncoding.ts`（纯数据 + 类型），main 的那个文件 re-export 一份，`tests/encoding.test.mjs` 的导入路径不用改。

### 主进程（`src/main/docRead.ts`，不 import Electron，可测）

```ts
/** 项目 id → 已 realpath 的根；项目不在列表里或文件夹不在了就抛中文错误。 */
export async function projectRootOf(projects: readonly Project[], projectId: string): Promise<string>
export async function readProjectFile(root: string, path: string): Promise<DocFile>
export async function listProjectDir(root: string, path: string): Promise<DocListing>
export async function probeProjectPaths(root: string, paths: readonly string[]): Promise<DocProbe[]>
```

- 边界与 `tools.ts` 同一套：`resolveInside()` 拒绝对路径与 `..`，`existingInside()` 走 `realpath` 再确认仍在根内（**这两个现在都是私有，要导出**；`MAX_BYTES` 也要导出）。`probe` 捕获这两个函数的错误并返回 `missing`——它只回答「能不能点」，不负责报错。
- 解码与换行：`decodeBytes()` → `text.replace(/\r\n/g, '\n')`（`decodeBytes()` 不统一换行，不补这一步 locator 的偏移和行号就对不上）。解码不了就抛 `这不是文本文件：{path}`。
- 截断：`truncated = text.length > MAX_BYTES`，`text = text.slice(0, MAX_BYTES)`。**不加** `…（已截断）`。先 `stat`，超过 2 MB 直接抛 `文件太大，换个小一点的`（和 `read` 工具同一个上限，避免为 20 MB 的文件解码一遍）。
- 哈希：`sha256Hex(Buffer.from(text, 'utf8'))`（`src/main/hashing.ts`）。
- `listProjectDir`：`readdir(withFileTypes)`，过滤 `SKIP_DIRS` 与 `.` 开头，目录在前，`localeCompare`，`total` 是过滤后的条目数，`entries` 截到 300。

IPC（`src/main/index.ts` + `src/preload/index.ts` + `Api`）：

| 频道 | 入参 | 返回 |
|---|---|---|
| `doc:read` | `{ projectId, path }` | `DocFile` |
| `doc:list` | `{ projectId, path }` | `DocListing` |
| `doc:probe` | `{ projectId, paths: string[] }`（最多 64 条） | `DocProbe[]`，按入参顺序 |
| `doc:watch` | `{ projectId, path } \| null` | —（`null` 表示不再看任何文件） |
| `doc:changed`（推送） | `{ projectId, path }` | `onDocChanged(listener)`，和 `onChatEvent` 一样只留一个订阅者 |

四个频道都用 `listProjects()` 取根（不信任渲染层传来的绝对路径），和 `chat:start` 的 `trustedProjectRoot()` 同一个思路。`doc:watch` 由 `DocumentView` 在打开 / 换文件时调用，离开时传 `null`；主进程只持有一个 watcher（`fs.watch(dirname)`，按文件名过滤，250ms 合并），`webContents` 销毁时关掉。

### 渲染层（`src/renderer/src/store/doc.ts`，新的 slice）

```ts
interface DocState {
  /** 当前打开的那份文件的快照；不在文档视图时为 null。 */
  openDoc: {
    doc: DocRef
    key: string              // docKey(doc)
    status: 'loading' | 'ready' | 'missing' | 'error'
    file?: DocFile           // status === 'ready'
    error?: string
  } | null
  /** 项目页当前那一个目录。 */
  openDir: {
    projectId: string
    path: string
    status: 'loading' | 'ready' | 'error'
    entries?: DocEntry[]
    total?: number
    error?: string
  } | null
  viewStack: ViewEntry[]
  asidesOpen: boolean        // 右栏的「本文的旁问」开着；关闭按钮置 false
}
```

动作：

| 动作 | 做什么 |
|---|---|
| `openDocument(doc, file?)` | 压栈 → 找会话（`docSessionMeta`）/ 新建（`createDocumentSession`）→ `set({ session, view, focusThreadId: null })` → `updateSettings({ activeSessionId })` → 按 2.7 的规则初始化 `asidesOpen`；`file` 是 `openProjectPath()` 已经读到的快照，直接放进 `openDoc`（`ensureDoc()` 不重复读）；同一份文件已打开时只改焦点 |
| `openProject(projectId, path = '')` | 压栈 → `setView({ kind: 'project', projectId, path })`；会话不动 |
| `openProjectPath(projectId, path)` | `doc:probe` 一条 → `dir` 走 `openProject`；`file` 先 `doc:read`，读通才 `openDocument(doc, file)`（不闪空页），读不通（二进制）就停在原处给一句错误；`missing` 给提示 `文件不在了` |
| `back()` | 弹栈：对话 → `openSession(sessionId)`；文档 → `openDocument(doc)`；项目 → `openProject(projectId, path)` |
| `ensureDoc(doc)` | 快照不是这份文件就 `doc:read`（并 `doc:watch`）；相同 key 时不重复读 |
| `ensureDir(projectId, path)` | 与 `openDir` 的键不同就 `doc:list`；`ProjectView` 在挂载 / 路径变化时调 |
| `reloadDoc()` | 强制重读当前文件 |
| `forkDoc(locator, quote)` | `forkDocThread()` + `focus()` + `persist()`；`asidesOpen = true` |
| `askAside(text, attachments)` | 见 2.5：以 `docComposerThreadId()` 过 `admit()` → 没有整篇旁问就 `forkDocThread()` 建一条（抄根线程的 `presetId` / `thinking`）并 `focus()` → `writeTurn()` 追加到它身上 |
| `pinSession()` | `persist(session, true, { force: true })` |
| `setAsidesOpen(open)` | 右栏列表开关 |

`openSession()` / `newSession()` 里各加一句：清空 `openDoc`、`asidesOpen`、`viewStack`（`newSession`）或按 `session.doc` 重设（`openSession` 的 `viewFor()` 已经在做视图，快照交给 `DocumentView` 的 `ensureDoc()`）。

### 文件

| 文件 | 改动 |
|---|---|
| `src/main/docRead.ts`（新） | 读文件、列目录、probe；无 Electron |
| `src/main/tools.ts` | 导出 `MAX_BYTES`、`existingInside`（`resolveInside` 已导出） |
| `src/main/index.ts` | 四个 handle（`doc:read` / `doc:list` / `doc:probe` / `doc:watch`）+ 一个推送 + watcher 生命周期 |
| `src/preload/index.ts` | `readDoc` / `listDocDir` / `probeDocPaths` / `watchDoc` / `onDocChanged` |
| `src/shared/types.ts` | `DocFile`、`DocEntry`、`DocListing`、`DocProbe`，`Api` 五个方法 |
| `src/shared/docRef.ts` | 导出 `normalizeDocPath()`（`docKey` 里那段私有逻辑），新增 `recentDocs()` |
| `src/shared/textEncoding.ts`（新） | `TextEncoding` + `ENCODING_LABEL`；main 的 `textEncoding.ts` re-export |
| `src/renderer/src/store/doc.ts`（新） | 上面那份 state 与动作；接进 `store/index.ts` 与 `store/types.ts` |
| `src/renderer/src/store/stream.ts` | `documentSource()` 填上；根目录改 `sessionProjectId()`；发送时把快照串下去（第五节）；`send()` 拆成 `admit()` + `writeTurn()`，新增 `askAside()` 与第一次落盘后的会话列表刷新 |
| `src/renderer/src/store/persist.ts` | `doc` 空会话跳过 + `force` |
| `src/renderer/src/store/sessions.ts` | `openSession` 清 `openDoc` / `viewStack` |
| `src/renderer/src/projectFiles.ts`（新，纯） | `findPathMentions()`、`toolPaths()`、`markdownFile()` / `codeLang()` 的扩展名表 |
| `src/renderer/src/docSource.ts`（新，纯） | `SourceSpan`、`Boundary`、`resolveSelection()`、`mergeRanges()`、`splitByRanges()`、`docMarkers()` |
| `src/renderer/src/docSelection.ts`（新，DOM） | `spansFromDom()`、`boundaryOf()`、`watchSelection` 的接线 |
| `src/renderer/src/markdownSource.ts`（新） | `docPaths()`、`sourceSpans()`、`asideMarks()` 三个 rehype 步骤 |
| `src/renderer/src/DocMarkdown.tsx` / `SourceCode.tsx`（新） | 两种渲染；`SourceCode` 用 `codeToTokensWithThemes` |
| `src/renderer/src/DocumentView.tsx`（新） | 页眉、正文、返回、`旁问 n`、`ensureDoc` / `reloadDoc` / watch / 滚回；底部输入框绑 `docComposerThreadId()`，`onFocus` 聚焦整篇旁问 |
| `src/renderer/src/ProjectView.tsx`（新） | 项目页：最近、面包屑、目录项 |
| `src/renderer/src/App.tsx` | `view` 三支；`ProjectPaths` 上下文 |
| `src/renderer/src/Conversation.tsx` | 可选的 `body`（文档正文替掉 `<Thread>`，同时不渲染 `JumpRail`）；`Composer.onSend` / `onFocus` 透传 |
| `src/renderer/src/Composer.tsx` | `onSend?`、`onFocus?`；预设判断走 `usesMainPreset()` |
| `src/renderer/src/presets.ts` | `usesMainPreset()` |
| `src/renderer/src/Margin.tsx` | 文档模式：`focusThreadId === null` 时画列表；关闭按钮置 `asidesOpen = false` |
| `src/renderer/src/Rail.tsx` | 带 `doc` 的会话行加 `file` 图标；项目名改导航，chevron 保留折叠 |
| `src/renderer/src/Thread.tsx` | 滚动记忆 |
| `src/renderer/src/mathRender.ts` | `normalizeMathMapped()`；`rehypeMath()` 保住 `position` |
| `src/renderer/src/figureFence.ts` | 新的 `div.figure` 抄一份 `node.position` |
| `src/renderer/src/richText.ts` | `sanitizeFigures({ allowRelativeLinks })` |
| `src/renderer/src/Markdown.tsx` | `Link` 认 `ProjectPaths`；`MarkdownBody` 读同一个上下文并接受文档插件；`MathNode` 透出 `data-src`（连同 memo 的比较项） |
| `src/renderer/src/session.ts` | `createDocumentSession()`、`docAnchorOf()`、`blankDocumentSession()`、`wholeAside()`、`docComposerThreadId()`；`threadOutline()` 的根标签 |
| `src/renderer/src/view.ts` | `pushView()` / `popView()`（纯函数，最多 20 条）；`viewFor()` 不动 |
| `src/renderer/src/composerDraft.ts`（新，纯） | 文本草稿的模块级 `Map`（键 `sessionId:threadId`），切视图不丢 |
| `src/renderer/src/scrollMemory.ts`（新，纯） | `remember()` / `recall()` / `restoreTop()` |
| `src/renderer/src/styles.css` | `.doc-path`、`.doc-line`、`.doc-code`、`.aside-mark`、`.doc-head`、`.doc-list`、`.aside-list` 等，只用现有 token |

---

## 五、上下文接线

第一阶段留的接缝只有一处要填，其余是把根目录和快照串对。

1. **`documentSource()` 填上**（`store/stream.ts`）。返回当前会话那份文件的快照与这条线程的正文锚点：

   ```ts
   interface OpenDocument { title: string; text: string; anchor?: DocLocator }
   // title = normalizeDocPath(doc.path)（相对路径，模型才知道是哪一份）；
   //         docLabel() 是给会话标题和面包屑的，不带扩展名，这里不用。
   // text  = openDoc.file.text（key 必须与 session.doc 一致）
   // anchor = docAnchorOf(session, threadId)：线程链上最后一个 { kind: 'doc' } 的 locator
   ```

   快照的 key 与 `session.doc` 不一致（切换中途、重读中）就返回 `undefined`，`send` 那边另有闸门（见 3），不会静默发出一份不带正文的请求。

2. **根目录改成派生的**。`streamInto()` 和 `requestAttachments()` 现在都用 `session.projectId`（`store/stream.ts` 里两处），`StatsLine` 也是（`StatsLine.tsx` 的 `root`）。文件会话没有 `session.projectId`，三处都改成 `sessionProjectId(session)`。不改的话文件会话会退化成「没有工具、没有项目沙箱段」，模型看不到它读的文件所在的项目。

3. **快照在发送那一刻定住**。`send()` / `askAside()` 先抓一份 `openDoc.file`，再 `await ensureModelMeta()`（可能几秒），之后 `requestAttachments()` 与 `streamInto()` 都用这一份，而不是各自再读 store。不这么做，两次计划（`requestPlan`）可能读到不同版本的正文，附件闸门和真正发出的请求就会对不上（阶段一第五节已经点过这个风险，`documentSource()` 还是 stub 时它不显现）。`streamInto(threadId, nodeId, snapshot)` 多一个参数。

4. **同一份 reserve / 窗口给 `StatsLine`**。把 `store/stream.ts` 里的 `requestContext()` 抽成纯函数（`documentContext.ts` 的 `requestPlan({ session, threadId, root, prompts, limit, snapshot })` → `{ base, reserve, options, document }`），`streamInto`、`requestAttachments`、`StatsLine` 三处都调它。`StatsLine` 还要把 `documentWindow` 一起交给 `contextSize()`——现在它只传 `{ note }`，整篇 + 窗口模式下圆环会少算首问附上的那 120 行。这份计划用 `useMemo` 按 `[root, prompts, doc.key, doc.hash, limit, threadId]` 缓存：一次 240 000 字符的 `split('\n')` + 估算不能每帧跑。`usedRef` 的比较条件里加上计划的 key。
5. **`StatsLine` 的截断状态**：`openDoc.file?.truncated` 为真时多一组 `已截断`（`--fs-2xs` 的浅墨色，不占新行）。
6. **`promptReserve()` 不用改**：`document` 已经在里面（`session.ts`）。`agent.ts` 用 `req.document` 拼 system、决定只读工具，也不用改。
7. **`RequestContext` 的 `document` 只在 `plan` 存在时给**：`built.document` 的 `...(built.document ? { document } : {})` 已经在 `streamInto()` 里，保持。
8. **发送闸门**：`sendBlocker()` 不管文档；`admit()`（`send` 与 `askAside` 共用）在写节点前判断——
   - `openDoc.status === 'loading'`：拒绝（提示 `文件还在读`），输入框的发送按钮同时 `disabled`；
   - `status === 'missing'`：拒绝（`文件不在了，换个文件再问`）；
   - `status === 'error'`：拒绝并带上原文（`describeError()`）。
   这三句都是「发生了什么、怎么办」，不是解释句。
9. **整篇旁问的线程与预设**：`askAside()` 用 `docComposerThreadId()`（有整篇旁问就是它，没有就是根线程）过 `admit()`；新建时抄根线程的 `presetId` / `thinking`，之后预设与思考都读那条线程自己的。`StatsLine` 与真正发出的请求因此看的是同一条线程（和 4 是同一个计划函数）。

---

## 六、测试

| 文件 | 测什么 |
|---|---|
| `tests/docRead.test.mjs`（新） | `readProjectFile`：UTF-8 / GB18030 / UTF-16 解码；CRLF 归一；`hash` 是解码后文本的 SHA-256；超过 240 000 字符截断且文本里没有 `…（已截断）`；空文件；二进制抛 `这不是文本文件`；`../` 与指向项目外的符号链接被拒；超过 2 MB 拒绝；`listProjectDir` 目录在前、跳过 `node_modules` 与 `.` 开头、300 上限、`total`；`probeProjectPaths` 的 file / dir / missing / 越界当 missing |
| `tests/docPaths.test.mjs`（新） | `findPathMentions`：`src/a.ts`、`./a.md`、反引号里的路径、标点收尾、中文紧贴；`e.g.`、`3.14`、`v1.2.3`、`https://x/a.ts`、`a/**/*.ts`、`/etc/hosts` 不算；一条 40 上限；`toolPaths`：从 `wire` 取 `read`/`ls`/`grep`/`find` 的 `path` 与文件/目录，旧节点（无 `wire`）只认 `read`/`ls` 的整串；扩展名表 |
| `tests/docSource.test.mjs`（新） | 精确 span 的偏移；非精确 span 快照到整段；两端各在精确 / 快照 span；端点落在无位置节点上时上溯；`end <= start` 返回 null；`mergeRanges` 合并重叠、最新一条胜出、整篇不进区间；`splitByRanges` 在区间起止处切开、跨多个区间；`docMarkers`：同一份会话同一份正文不重算（同一个数组引用）、换正文后重新定位 |
| `tests/markdownSource.test.mjs`（新） | 渲染一段小文档：可映射文本节点都包成 `span[data-src]` 且 `source.slice(start, end) === 值`；`pre > code` 的子节点仍是字符串（`CodeBlock` 不被破坏）；公式与围栏图示带 `position`；`aside-mark` 按解析后的区间切开文本，`data-aside` 指向最新一条；有项目时（回答与文档）保留相对 `href`，没有项目时仍剥掉；`img` 仍然不出现 |
| `tests/session.test.mjs`（扩） | `createDocumentSession()` 的形状（`title = docLabel`、`named`、根线程空、`doc` 就位）；`docAnchorOf()` 取链上最后一个正文锚点、根线程给 undefined；`blankDocumentSession()`：空根线程算空，多一条空旁问就不算，普通对话永远不算；`wholeAside()`：只认 `whole`、多条取 `createdAt` 最新、不认 `text` 锚点与旁问里的分支；`docComposerThreadId()`：有整篇旁问给它的 id，没有给根线程；`threadOutline()` 根行用文件名、文档会话的根不标 empty |
| `tests/docRef.test.mjs`（扩） | `recentDocs()`：同 `docKey` 取最新、按 `updatedAt` 倒序、只取本项目、上限 5；`normalizeDocPath` 与 `docKey` 一致 |
| `tests/docContext.test.mjs`（扩） | `requestPlan()`：有快照时 `reserve` 含正文段且 `options.documentWindow` 与 `planDocumentContext()` 一致；没有快照时与今天逐字节相同；`StatsLine` 与 `streamInto` 用同一个 reserve |
| `tests/presets.test.mjs`（扩） | `usesMainPreset(threadId, mainThreadId, hasDoc)` 四种组合 |
| `tests/scrollMemory.test.mjs`（新） | `restoreTop()`：记下的位置贴底 → 跟随；记下的位置在中间 → 恢复且不跟随；超出范围钳制；没有记录时 `recallScroll()` 给 `undefined`，调用方不滚动、按原样打开 |
| `tests/composerDraft.test.mjs`（新） | 草稿表：同一个键取回、发送后清空、不同会话 / 线程不串 |
| `tests/view.test.mjs`（扩） | `viewFor()` 不变；`viewStack` 的压 / 弹（纯函数 `pushView()` / `popView()`，最多 20 条） |
| `tests/panes.test.mjs`（改） | `DocumentView` 和另外两个面板一样只能通过 `<Conversation>` 渲染；`App` 对 `project` 视图渲染 `ProjectView`；`Rail.tsx` 对带 `doc` 的会话渲染 `<Icon name="file"`（和 `Conversation` 的约束一样是源码钉子） |

`tests/panes.test.mjs` 的第三条（`.pane-scroll` 只有一个类名）继续守：文档视图的正文放在 `Conversation` 的滚动容器里，不另起一个。

---

## 七、实施顺序

每一步之后 `pnpm -s typecheck` 与 `pnpm -s test` 都要过；「验收」里另列要手工看一眼的东西。

1. **主进程读文件**：`TextEncoding` / `ENCODING_LABEL` 搬进 shared 并 re-export；导出 `MAX_BYTES` 与 `existingInside`；新 `src/main/docRead.ts`（`projectRootOf` / `readProjectFile` / `listProjectDir` / `probeProjectPaths`）；四个 handle + 一个推送；preload 与 `Api` 类型。验收：`tests/docRead.test.mjs`；手工：在 DevTools 里调 `window.api.readDoc(...)` 读一份 GB18030 文件与一份二进制，页面的部分在第 4 步之后再看。
2. **会话与路径**：`normalizeDocPath()` 导出；`createDocumentSession()`、`docAnchorOf()`、`blankDocumentSession()`、`wholeAside()`、`docComposerThreadId()`、`threadOutline()` 的根标签；`persist()` 的跳过规则与 `force`；`pinSession()` 接进 `Notebook`；`recentDocs()`；`view` 第三种取值、`viewStack` 纯函数、`openDocument` / `openProject` / `openProjectPath` / `back` / `ensureDoc` / `ensureDir`。验收：`session` / `docRef` / `view` 的测试；手工：点左栏项目名不再展开列表，打开一个文件再返回，会话文件只在第一条旁问之后才出现在磁盘上；在文档里写一条笔记，`sessions/` 里那场会话同时在。
3. **项目页与左栏**：`ProjectView`、左栏项目名改导航（chevron 保留折叠）、文件会话行加 `file` 图标、`App` 的第三支。验收：`panes` 测试；手工：空目录、大目录（`300 / 1234`）、子目录进出、最近列表、文件夹被移走后刷新得到 `项目文件夹不在了`；打开一个文件但不提问，左栏不出现它的行，提问之后才出现，行首是 `file` 图标。
4. **正文渲染**：`SourceCode`（逐行 + `codeToTokensWithThemes`，120 000 上限）、`DocMarkdown`（`normalizeMathMapped` + `sourceSpans` + `asideMarks`）、扩展名表、页眉的编码 / `已截断` / `返回`、`DocumentView` 走 `<Conversation>` 的 `body`。验收：`markdownSource.test.mjs`；手工：打开一份 README、一份千行 TS、一份 GBK 的 txt、一个空文件、一份 300 KB 的 md（`已截断`），在每种里划选，看 `span[data-src]` 的值与源文件对得上（可以先在 DevTools 里比一段）。
5. **选区与旁问**：`docSource.ts` / `docSelection.ts`、`selection.ts` 上溯注册根、`旁问` chip（`forkDoc`）、`admit()` / `writeTurn()` 拆分、`askAside`（找 / 建整篇旁问、抄预设、聚焦）、`Composer.onSend` / `onFocus`、`docComposerThreadId()` 绑定、`usesMainPreset`、右栏的「本文的旁问」与关闭 / 重开、`aside-mark` 点击、第一次落盘后刷新会话列表。验收：`docSource` / `session` / `presets` 测试；手工：Markdown 里跨粗体、跨行内代码、跨公式各划一次，看右栏引文是否含 `**` / 反引号 / `$`；加三条旁问后三处都被朱色浅底标出，点标记切换右栏；`原文已改动` 在改文件之后出现；在底部连问两句，右栏只有一条整篇旁问、第二句接在它后面；第二句之前改一次输入框的预设，第二句仍用新预设；点开右栏另一条旁问再点底部输入框，右栏切回整篇旁问；左栏此时出现该文件的会话行。
6. **上下文接线**：`documentSource()`、`requestPlan()`、快照串到 `requestAttachments` / `streamInto`、根目录三处改 `sessionProjectId()`、`StatsLine` 的 reserve 与 `已截断`。验收：`docContext` 测试；手工：在文档里发一句，页眉圆环从六七成起，统计行和右栏的窗口都对得上；把文件改一行再看圆环是否变；确认模型收到的是正文而不是文件路径（问一句「这篇开头是什么」）。
7. **路径入口**：`docPaths` 插件（文本节点 + 行内代码 + 相对链接）、`Link` 读 `ProjectPaths`、工具行可点、`openProjectPath` 的 probe。验收：`docPaths` 测试；手工：在一场项目对话里让模型 `read` 一个文件，点那一行打开；回答里写一个存在的路径、一个不存在的、一个 `https://` 链接，只有第一个打开、第二个给 `文件不在了`、第三个交给浏览器；路径在静止时和正文一模一样，悬停才出现一条细下划线（两个主题各看一眼）。
8. **生命周期**：窗口焦点重读、`doc:watch` / `doc:changed`、删除 / 改名 / 项目移除、`scrollMemory`、`composerDraft`、返回。验收：`scrollMemory` / `composerDraft` 测试；手工：在外部编辑器改文件再切回窗口，正文与标记都更新；删掉文件得到 `文件不在了`；移除项目后回到列表；对话翻到中间再进文件再返回，位置还在；输入一半再切走再回来，草稿还在。
9. **收尾**：`docs/architecture.md` 增一节「项目文件」（lead 写）；`docs/vision.md` 已按 2026-11-28 的决定改过；截图看一眼（`design.md` 九）。验收：typecheck + 全量 test + 手工启动一次。

---

## 八、风险与待定

**风险**

1. **重排成本**。加一条旁问就要重排整篇：240 000 字符的 Markdown 一次解析在百毫秒级，而这一步发生在读者点完「旁问」的瞬间。靠 `DocMarkdown` 的 memo 只在（正文、区间、scope）变化时重排；若实测卡，退路是把 `asideMarks` 改成只在可视区块上跑，代价是首屏外的标记要等滚动。
2. **每个文本节点包一层 span** 让 DOM 节点数翻倍。它是精确偏移的来源，也是这一阶段唯一不能省的结构。若长文档首屏明显变慢，退路是只给块级元素标位置、块内再用「渲染文本 → 源文本」的二次搜索，精度会掉，代码要更多。
3. **代码颜色是异步到的**：`codeToTokensWithThemes` 回来后 token span 会替换行内文本，行文本不变所以偏移不受影响；但要确认 shiki 不折叠空白（`content` 里保留原字符，已实测）。上色失败的退路是只有纯文本，不影响读和问。
4. **`fs.watch` 不可靠**：编辑器保存、原子替换、网络盘都可能让 watcher 静默失效；所以还有窗口焦点这一条兜底。watcher 泄漏是真实风险，`webContents` 销毁时必须关。
5. **240 000 字符截断**：后半篇看不到，问整篇时模型也看不到。阶段一已定不做分块读，这里只有一个 `已截断` 状态字。
6. **重读就是换缓存前缀**。同一份文件上所有旁问共享 system 里的正文段；文件一改，这段就变，供应商的 prompt 缓存全部失效，下一次从零开始。这是阶段一已定 7 的代价，不是实现问题。
7. **正文里的相对图片不显示**（`sanitizeFigures()` 丢掉 `img`，已实测）。README 的截图会缺一块；补它要一个「把项目图片读成 data URL」的接口，属于另一件事。
8. **路径误判**只有点击时才被否定：`foo.bar` 这种词会被当成路径，点开得到 `文件不在了`。规则里已经排掉数字扩展名、URL、glob，剩下的误判是「像文件名但不是」，可接受。
9. **一次发送里的两次计划**（附件闸门 + 真正请求）现在靠「同一个快照 + 同一个纯函数」保证一致；以后若有人在这条路上再读一次 store，就会重新漂开。第 6 步的测试要钉住这一点。
10. **`session.projectId` 的旧假设**：`streamInto`、`requestAttachments`、`StatsLine` 三处今天读的是 `session.projectId`，文件会话那里是空的。这是本阶段最容易漏、且现象最像「模型变笨了」的一处。
11. **整篇旁问会越问越长**：一份文档只有一条整篇线程，后面的问题接着前面的历史；预算不够时按 `keptEntries()` 丢最旧的消息（和普通分支一样）。这是「一条线程」的代价，换来的是问整篇时不必重复交代背景。
12. **左栏与项目页的「最近」靠 `sessions` 刷新**：文件会话是 `named: true`，没有命名请求顺带刷新；`writeTurn()` 第一次落盘后漏了那次 `listSessions()`，文件就在磁盘上、两处却都看不到它。

**待定**

1. 代码上色的上限 120 000 字符；真实项目里 3000 行的文件要不要上色，看实测。
2. 项目页一次 300 项够不够；`ls` 工具也是 300，先一致。
3. `已截断` 放两处（页眉 + 统计行）会不会重复；先按阶段一已定 8 做，觉得吵就去掉统计行那一个。
4. 右栏宽度在文档模式下的默认值：沿用 `localStorage` 的 `marginWidth`，还是文档模式给一个更宽的默认（代码行多）。先沿用。
5. 工具行里 `grep` / `find` 的输出（`path:line:text`、文件清单）要不要也可点：本阶段只点参数里的 `path`，输出里再解析一遍是另一件事。
6. `mdx` 按 Markdown 渲染（不支持 JSX）：项目里的 `.mdx` 会显示成带花括号的文本。要不要单独一档，等真遇到再说。

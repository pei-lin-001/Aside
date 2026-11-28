# 架构

## 目录

```
src/main/       Electron 主进程
  index.ts      窗口、IPC、请求取消、项目根目录二次校验
  agent.ts      ReAct 工具循环、写前审批、轮次上限（24）
  turn.ts       纯工具循环辅助：结果预算、工具调用 id、停止时的一轮
  approvals.ts  写前审批的等待与停止（从 index.ts 拆出，可脱离 Electron 测试）
  providers.ts  五种协议的请求与流、用量映射、断线重试
  protocol.ts   请求体拼装：五种协议与六种思考写法
  streamParsers.ts  NDJSON / SSE 增量解析
  store.ts      设置、项目、会话、笔记和 key 的持久化
  sessionIndex.ts  会话列表索引：按 mtime / size 增量重解析，带用量与附件 id
  atomicJson.ts 原子 JSON 写入、排队删除与损坏文件报错
  attachmentStore.ts  附件的分类、内容寻址写入、按 id 读取、打开与 GC
  models.ts     模型能力解析、模型列表、Ollama Cloud 额度
  modelCapabilityCache.ts  能力的内存去重、刷新与磁盘缓存
  openaiCapability.ts      OpenAI 兼容端点的档位探测与校验报错里的档位表
  secretRecord.ts  key 的加密记录与绑定校验
  tools.ts      项目内的文件工具、写前预览与安全边界
  fileWalk.ts   项目内遍历：忽略目录、隐藏目录、符号链接与文件数上限
  grepCore.ts   一次内容搜索的全部逻辑（worker 与测试共用）
  grepRunner.ts 在 worker 线程里跑 grep：10 秒期限、停止、部分结果
  grepWorker.ts 搜索 worker 的入口（?modulePath 单独打包，随 asar 解包）
  glob.ts       find 的无依赖 glob 匹配
  textEncoding.ts  按内容识别 UTF-8 / UTF-16 / GB18030，并按原编码写回
src/preload/    contextBridge，只暴露 src/shared/types.ts 里的 Api
src/renderer/src/  React 界面
  App.tsx       外壳：左栏、按 view 切换主栏、分支栏、笔记、设置
  ConversationView.tsx  主栏：页眉 + Conversation
  Conversation.tsx  一个面板的全部骨架：头 + 滚动区 + 输入框
  Thread.tsx    消息列表与滚动跟随
  Composer.tsx  输入框、附件托盘、预设与思考选择、发送 / 停止
  attachmentView.tsx  附件托盘与查看层：缩略图、文件小条、整图查看
  StatsLine.tsx 输入框下面的统计行
  Message.tsx   一条消息、工具行、复制 / 重试 / 开分支
  Margin.tsx    右侧分支面板：继承条、面包屑、分支树、拖拽宽度
  JumpRail.tsx  右侧跳转栏
  Notebook.tsx  笔记面板
  Markdown.tsx  流式 Markdown、公式、代码高亮、图示接入
  session.ts    纯函数：会话树、上下文继承、裁剪、token 估算
  anchor.ts     正文锚点：选区 → locator，按当前正文重新定位
  documentContext.ts  正文进请求的预算：全文、提纲 + 窗口、一行标题
  view.ts       会话 → 中栏显示什么
  store/        zustand：状态 + 流式增量按帧合并，一份职责一个 slice
    index.ts    初始 state、slice 组合、对外导出（`./store` 解析到这里）
    sessions / stream / threads / settings / models / projects / boot / persist / notice / view
  figure*.ts    图示解析、样式作用域、运行时
  richText.ts   正文与内联 SVG 的白名单
  usageStats.ts 用量页的纯统计
src/shared/     共用类型和纯规则
  types.ts      Api、Session、Thread、Anchor、DocRef、MessageNode、Note 等
  docRef.ts     正文的键、标题、所属项目，「一份正文一场会话」
  sessionSchema.ts  会话文件版本、读时映射、写时镜像
  prompts.ts    一套系统提示词与三处可改写文本
  providerConfig.ts  地址规范化、认证头、思考写法
  reading.ts    阅读字体与字号 / 行距 / 栏宽的缺省值
  usageRecords.ts    会话里的用量记录展开
  notes.ts      笔记的纯规则（可见范围、引文、排序）
  toolSchemas.ts    文件工具的 schema（主进程发送、界面估价共用）
  attachments.ts    附件的分类、上限、能力判断、文本展开与 GC 规则
  tokens.ts     token 估算与工具 schema 开销
tests/          Node 内置测试（含 127.0.0.1 模拟服务）
```

`src/main/` 里 `agent.ts` 和 `store.ts` 直接 import Electron，测试不能加载；能测的纯逻辑都拆在别的模块里。

## 一个面板，两个声音

主对话列和右侧分支面板不是两套界面，都通过 `Conversation` 渲染。传进去的只有头（页眉 / 面包屑）、`prefix`（引文 + 继承条，仅分支）和输入框占位文字。滚动区、输入框、空状态、工具行折叠、复制 / 重试按钮全在共用代码里。

两条机械约束由 `tests/panes.test.mjs` 钉住：

- `ConversationView.tsx` 和 `Margin.tsx` 只能通过 `<Conversation>` 渲染，不许自己组合 `<Thread>` / `<Composer>`；`App.tsx` 通过 `<ConversationView>` 渲染主栏，自己不碰 `<Conversation>`；
- 滚动容器只有一个类名 `.pane-scroll`（`Thread.tsx` 的 `SCROLLER`），加第三个面板时不会静默失去滚动跟随。

空对话在两个面板里都是空的：只有输入框，没有示例问题、占位标题或产品说明。

## 会话是一棵树

一个 `Session` 包含 `nodes` 和 `threads`，`threads` 是一棵树。主线程没有 `parentThreadId`；每条分支记住：

- `parentThreadId`：从哪条线程分出来；
- `anchor`：从哪儿长出来。`{ kind: 'node', nodeId }` 是一条消息，`{ kind: 'doc', locator }` 是正文里的一处（或整篇），见「正文与锚点」；
- `quote?`：开分支时选中的那段话，只在界面上显示，拼请求时也作为引文带上；
- `nodeIds`：这条线程自己的消息；
- `presetId?` / `thinking?`：这条线程临时选用的预设与思考档位。

### 上下文继承

取上下文时沿着线程链往上走，每条祖先线程只取到「下一层分叉点的那个节点（含）」，再拼上自己的消息：

```
主对话   u1 a1 u2 a2
            └─⑂ 分支 1:  anchor = { kind: 'node', nodeId: a1 }
                                      →  上下文 = u1 a1 + 分支 1 自己的消息
                  └─⑂ 分支 2:  从分支 1 的某节点 fork
                                      →  上下文 = u1 a1 + 分支 1 到分叉点 + 分支 2 自己的
```

实现是 `session.ts` 的 `walk()`。继承来的这一段和主对话自己的请求逐字节相同（系统提示词也一样），所以分支的第一条提问之前就是一个现成的缓存前缀。

分支自己的话（`BRANCH_PROMPT`）不放在系统提示词里：它作为一段括号旁注，加在这条分支第一条提问的前面，排在继承的全部历史之后；如果有引文，再接「针对这段：> …」。旁注不存进节点，只在拼请求时加，所以界面里看到的还是读者自己打的字。它只在首问出现一次，此后每轮原样重放，分支自己的缓存前缀也稳定。正文旁问用同一个位置的 `DOC_ASIDE_PROMPT`：每条线程按自己的锚点选旁注，消息锚点用分支旁注，正文锚点用正文旁注。

空内容的节点（被停止、报错的回答）不回放给模型；但如果一轮里已经有工具结果，会保留有 `wire` 的部分。丢掉一条失败回答后，可能会出现两条连续的用户消息，供应商会拒绝（DeepSeek 的推理模型直接 400），所以在拼接时补一条合成的「（这一轮没有回答。）」。这条不计入界面历史，但按实际发送的字节计入 `contextSize()`。

### 裁剪与预算

`上下文` 是预设的 token 上限：留空或 0 表示按模型公布的上下文长度；本机 Ollama 再封顶 32k（`OLLAMA_CTX_CAP`），因为模型自报 128k 也不代表本机显存放得下。模型没公布长度、又不是本机地址时没有上限，页眉只显示消息数。

超出预算时从最旧的消息开始整条丢弃，最新一条永远保留，不做摘要。裁剪点不是每轮往前挪一条：那样每轮前缀都变，供应商的缓存永远命中不了。`keptEntries()` 按整段历史重放，越界后把裁剪点向前推到剩余预算的 60%（`TRIM_TARGET`），于是裁剪点大约每增长 40% 移动一次，两次移动之间前缀完全一致；裁剪点落在一条用户消息上，请求仍以用户消息开头。

`contextMessages()` 和 `contextSize()` 用同一套计算；页眉的「已用 / 上限」也用它。`promptReserve()` 先扣掉系统提示词的成本（带正文时含正文段），有项目根时再扣工具 schema（`TOOL_SCHEMA_TOKENS = 520`，实测 JSON 大小）。没有有效上限时不显示 `used / 0`。

### 命名

对话不单独配命名模型：主对话第一次答完，用设置里「分支与命名所用」那个预设（`branchPresetId`，默认「速答」）发一次非流式短请求拿标题（25 秒超时，取首行、去引号标点、截 24 字）。命名一次就记 `session.named = true` 落盘，失败不重试；在它返回之前，首条提问的前 40 字充当标题（`appendNode`）。

## 提示词

`src/shared/prompts.ts` 放在 shared，因为渲染层也要读默认文本。系统提示词只有一套拼法，主对话和分支发的是同一串字节：供应商按前缀缓存，分支继承的正好是主对话那一大段历史，system prompt 一变整段缓存就作废。带正文的会话在中间多一段正文，同一篇文档上所有旁问的 system 仍然逐字节相同（见「正文与锚点」）。

顺序是：

1. `MAIN_PROMPT`（角色 + 怎么讲，读者可改写）；
2. `PLAIN_RULES`（说人话：默认读者聪明但不是行家、术语第一次出现就解释、先具体例子后一般结论、一句一事、公式前说要算什么、不写「显然」）；
3. 文档会话才有的正文段（`documentSectionText()`：全文、提纲或一行标题）；
4. 有项目根时的沙箱与工具段；
5. `FIGURE_RULES`（什么时候画、怎么放、能用什么，读者可改写）。

主对话和分支共用同一份 `PLAIN_RULES` 与图示契约，分开写一定会漂。`systemPromptFor({ root, prompts, document })` 是唯一拼装点；`promptReserve()` 和主进程的 `runTurn` 用它，渲染层估预算、主进程拼真正发出的 system 消息。正文段由渲染层计划好，随 `ChatRequest.document` 带下来。

注入点在 `runTurn`：`history = [system, ...req.messages]`，之后每一轮工具调用都往同一个 `history` 里 push，所以 system 始终是第一条，位置稳定。OpenAI 兼容和 Ollama 放在 `messages[0]`；Anthropic 不接受 `role=system` 的消息，由 `anthropicMessages()` 过滤掉，放在顶层 `system`；OpenAI Responses 放在顶层 `instructions`；Gemini 放在 `systemInstruction`。

设置 → 指令里可以改写三段：主对话、分支、图示。改写只替换那一段，`PLAIN_RULES`、项目沙箱这些共享规矩不开放改写——共享的规矩是契约，不是性格。空白覆盖等于内置（`slot()` 里 `trim() || fallback`），所以删光文本框不会删掉规矩；编辑框显示的是此刻真正发给模型的文本，点「恢复内置」是把这个键删掉。

## 正文与锚点

第一阶段把「正文」从「主线程的消息列表」推广成会话可以挂的东西，界面没有变：没有 `doc` 的会话就是今天的对话，带 `doc` 的会话是第二阶段的文档会话。第一阶段只把数据、请求拼装和迁移铺好。

### 正文的来源

`Session.doc?: DocRef` 说明这场会话问的是哪份正文。`DocRef` 有三种，只有 `file` 有代码路径：

```ts
export type DocRef =
  | { kind: 'file'; projectId: string; path: string } // 相对项目根，/ 分隔
  | { kind: 'paper'; paperId: string }
  | { kind: 'draft'; draftId: string }
```

`src/shared/docRef.ts` 是两栏共用的一小套规则：`normalizeDocRef()` 校验从磁盘读回来的值，坏值丢弃；`docKey()` 给出「一份正文一场会话」的查找键（`file:<projectId>:<path>`，只合并 `//`、去掉开头的 `./` 和结尾的 `/`，不折大小写、不做 Unicode 归一化）；`docLabel()` 从路径取标题（文件名去掉扩展名）；`sessionProjectId()` 给出会话所属的项目（文件正文看 `doc.projectId`，普通对话看 `session.projectId`），`sessionIndex.ts` 用它填条目，第二阶段取工具根目录也用它；`docSessionMeta()` 在多场会话指向同一份正文时取 `updatedAt` 最新的那场，不合并、不迁移。`SessionMeta.doc` 跟着条目写进 `sessions/index.json`，`indexEntry()`、`cleanEntry()`、`sessionMeta()` 三处一起带，`INDEX_VERSION` 因此升到 2，旧索引整份重建一次。`paper` / `draft` 现在只有类型和这几条规则，没有代码会创建它们。

### 线程的锚点

`Thread.anchor?: Anchor` 取代了 `forkFromNodeId`，同时回答「从哪儿长出来」和「继承到哪儿」：

- `{ kind: 'node', nodeId }`：从某条消息分出来，父线程继承到这条消息（含）；
- `{ kind: 'doc', locator }`：从正文里的一处（或整篇）分出来，父线程全部继承——锚点不是消息。

`DocLocator` 现在有两种：`{ kind: 'whole' }` 问整篇，`{ kind: 'text', start, end, lineStart, lineEnd, text, before, after, docHash }` 指一段。偏移是解码、统一换行（CRLF → LF）之后的 UTF-16 码元，行号从 1 开始；`before` / `after` 各最多 48 个字符，`text` 截到 4000（再长是整节，不是「这一段」）。第三、四阶段还会加 `page` 和结构化 markdown 的 kind，`resolveAnchor()` 认不出的 `kind` 一律当 `lost`。

`walk()` 的分叉点只读 `anchor`：消息锚点把父线程截在那条消息上，正文锚点不截。每条线程按自己的锚点选首问的旁注（消息锚点用 `BRANCH_PROMPT`，正文锚点用 `DOC_ASIDE_PROMPT`），文档旁问里再开的分支仍然拿分支旁注。`threadsForkedAt()` 也只认 `anchor.kind === 'node'`；`threadOutline()` / `threadLabel()` 只看 `parentThreadId` 和 `nodeIds`，没有改。`forkDocThread()` 和 `forkThread()` 摆在一起，是正文旁问的建线程入口，今天只有测试调用。

### 读时映射，写时镜像

`Session.schema` 升到 2（`SESSION_SCHEMA`，和设置自己的 `SCHEMA = 4` 是两套数），磁盘上的旧文件不批量升级，三件事分工：

- **读**：`loadSession()` 在交给界面之前过 `normalizeSession()`（`src/shared/sessionSchema.ts`）。有合法的 `anchor` 就用它，没有就从 `forkFromNodeId` 映射成 `{ kind: 'node', nodeId }`，映射完把 `forkFromNodeId` 从内存对象里删掉；`doc` 过 `normalizeDocRef()`，坏值丢弃；缺 `schema` 当 1。节点原样带过，`parts` / `processMs` / `timing` / `wire` / `usage` 一个都不碰。
- **写**：`saveSession()` 写出之前过 `storedSession()`，写 `schema: 2` 和每个线程的 `anchor`，再按 `anchor` 派生一份 `forkFromNodeId` 镜像（正文锚点写 `null`），装回旧版本还能找到消息分叉点；镜像只在写时派生、读时忽略，两者不会不一致。非法 `doc` 直接抛错，不静默丢掉。`data:export` 也走 `storedSession()`，导出的文件和磁盘上的新格式同形。
- **磁盘**：不改文件，除非它本来就要被保存。一场会话在第一次保存时自然升级，只读不改的会话永远保持旧结构，两种都能读。索引不走 `normalizeSession()`，它在 `sessionIndex.ts` 的 `reconcile()` 里自己解析文件、只取列表要用的字段，所以一个坏锚点不会连累列表。

### 从选区到位置

`src/renderer/src/anchor.ts` 是两个纯函数，今天只有测试调用，第二阶段把 DOM 选区接进来：

- `buildTextLocator({ text, start, end, docHash })` 把一次选区变成 `DocLocator`：算行号、取前后各 48 个字符、把过长的选区截到 4000 字符。`thread.quote` 和 `locator.text` 用同一份截断后的文本，右栏的引文和重新定位要搜的文本从写入那一刻起就一致。空选区或越界选区返回 `{ kind: 'whole' }`。
- `resolveAnchor(locator, { text, hash })` 返回 `exact` / `moved` / `lost`，规则按「越确定越先」：`whole` 是 `exact`；`docHash` 没变是 `exact`；原偏移处的切片仍是原文是 `exact`；否则全文找 `locator.text`，用去掉空白差异的 `before` / `after` 筛掉重复出现，筛到一处、几处（或一处不剩但原句还在全文里）都取离原 `start` 最近的一处，给 `moved`；原句全篇不出现才是 `lost`。结果不写回：同一个 locator 在同一份正文上每次算出同样的结果，一次错的启发式不该被固化。

### 正文进请求

正文不进 `messages`，进系统提示词。`systemPromptFor({ root, prompts, document })` 在 `PLAIN_RULES` 之后、项目沙箱之前插入 `documentSectionText(document)`。`DocumentSection` 只有 `title` / `text` / `mode` 三样，`mode` 是 `whole`（全文）、`outline`（markdown 标题行，没有标题时取每 100 行的第一行）或 `title`（窗口连一行正文都放不下，只剩标题一句）。

`planDocumentContext()`（`src/renderer/src/documentContext.ts`）按预算挑一种：先扣掉系统提示词的成本，正文最多占剩下的 `DOC_SHARE = 0.6`；没有窗口时按 `DOC_WHOLE_MAX = 48000` 封顶；整篇放不下就换成提纲，并给正文锚点配一段 `WINDOW_LINES = 120` / `WINDOW_TOKENS = 2000` 的窗口，随首问发出；连 `DOC_MIN_TOKENS = 200` 都放不下就只剩标题，引文照发。正文段只由文本、标题、mode 和预算决定，不由锚点决定：同一篇文档上两个不同锚点得到逐字节相同的 `section`，引文、窗口、线程 id、时间都不进系统提示词。这就是同一篇文档上所有旁问共享的那段缓存前缀，也是分支继承历史能命中缓存的同一个道理。

`ChatRequest.document` 把渲染层计划好的这段交给主进程，`runTurn()` 转给同一个 `systemPromptFor()`。正文不在主进程读：第三、四阶段的正文不是文件，而且渲染层本来就要有这份文本才能显示和定位。`promptReserve({ document })` 把这段算进固定成本，裁剪先给正文让路；`requestContext()` 让附件闸门和真正发出的请求用同一份 reserve、旁注和窗口。

### 工具

文档旁问只读：`runTurn()` 在项目根下按 `req.document` 是否存在调用 `toolSchemas({ readOnly })`，只发 `ls` / `read` / `grep` / `find`。模型从记忆里点名 `write` / `edit` 时 `mutates()` 会把它拦下，不开审批，直接返回「只读旁问」。根目录和普通项目对话完全一样，工具只在项目里。正文是打开时读到的快照，外部改动不会在请求中途进来。

### 中栏与 view

`view` 是 store 的一份状态，`{ kind: 'conversation' } | { kind: 'document', doc: DocRef }`，不落盘。`viewFor(session)`（`src/renderer/src/view.ts`）由 `openSession()` 调用：会话有 `doc` 就是文档，`newSession()` 回到对话。`App.tsx` 只留一个 switch：`ConversationView`（页眉 + `<Conversation>`）或第二阶段的 `DocumentView`；`Notebook` / `Margin` 留在外壳里，两个视图共用。第一阶段没有创建文档会话的入口，所以 `document` 这一支还是空的中栏，`tests/panes.test.mjs` 钉的是 `ConversationView.tsx` 和 `Margin.tsx` 走 `<Conversation>`、`App.tsx` 走 `<ConversationView>`。

### 第二阶段的接缝

`documentSource()`（`src/renderer/src/store/stream.ts`）今天返回 `undefined`，所以没有请求会带上正文。第二阶段让它返回打开着的正文快照和这条线程的正文锚点，`requestContext()` 就会开始计划正文段。`StatsLine` 也还只算不含正文的 `promptReserve()`，圆环没把正文算进去；第二阶段给它同一份 `document`，圆环和裁剪才是同一个量。

其余部分已经就位但没有界面入口：`Session.doc` 没有创建方，`forkDocThread()`、`asidesForDoc()`、`docKey()` / `docSessionMeta()`、`buildTextLocator()` / `resolveAnchor()` 只有测试调用。`DocumentView`、`askAside()`、`doc:read` 都还没有实现。

## 附件

输入框的回形针（原生多选对话框，IPC）、粘贴和拖到输入框或对话区都能加附件。渲染层先处理图片（长边 ≤ 2048、无透明转 JPEG q≈0.85、有透明留 PNG，单张 ≤ 5 MB），再把字节交给主进程；主进程按内容分类：图片、PDF，以及能用 `textEncoding.ts` 解码的文本（UTF-8 / UTF-16 / GB18030，含 NUL 即不是文本）。docx、xlsx 这类二进制在加入时就被拒绝，不会留在托盘里。

存储是内容寻址的：`userData/attachments/<sha256>.<ext>`，原子写入、相同内容只写一次；文本按解码后的 UTF-8 存一份，这样文件小条用系统应用打开时不会乱码。用户节点只存 `attachments?: AttachmentRef[]`（id、kind、name、mime、size、图片的 width/height、文本的 tokens），会话 JSON 里永远没有字节。旧的会话文件没有这个字段，照旧读取；导出全部也只带引用。

拼请求时主进程按 id 读一次字节，`protocol.ts` 按协议展开：

| 协议 | 图片 | PDF | 文本文件 |
|---|---|---|---|
| `openai` | `image_url` 数据 URL | 不支持，拒绝 | 拼进用户文本 |
| `anthropic` | base64 `image` 块 | base64 `document` 块 | 拼进文本块 |
| `ollama` | 消息的 `images: [base64]` | 不支持，拒绝 | 拼进 content |
| `openai-responses` | `input_image` | `input_file` 的 `file_data` 数据 URL | 拼进 `input_text` |
| `google` | `inlineData` | `inlineData` 的 `application/pdf` | 同 text part |

文本文件展开成 `<file name="…">…</file>` 块，排在读者打的问题前面，顺序固定；同一段历史和同样的文件总得到逐字节相同的请求，供应商的前缀缓存不会因为附件而失效。PDF 只在有原生文档块的协议上发送，chat/completions 和 Ollama 会直接拒绝；Command Code 的任何协议都不收 PDF 文件块。附件总字节超过 20 MB 时也拒绝发送，免得 Command Code 的 32 MiB 请求上限变成 413。

能力：目录为每个静态模型带了 `input`（`['text']` / `['text','image']`；pi 的数据，Command Code 按家族推断），`catalogModelMeta()` 把它翻译成 `ModelMeta.vision`；Ollama 的 `/api/show` 的 `capabilities` 里有 `vision` 时也记进同一个能力缓存（和上下文窗口、思考档位一起落盘）。自定义供应商和目录里没有、探测也没给出 `vision` 的模型不带 `vision`，一律放行、由服务端回答。当前预设已知不接受图片时，两个输入框里的缩略图降到低透明度，发送和重试都会先被拦下并说明；PDF 的规则按协议判断，切换预设时立即检查托盘里的附件。

上下文成本：图片按 `宽 × 高 / 750` 估算并封顶 1600，PDF 按体积保守折算（约每 80 KB 一页、每页 2000，封顶 32000），文本用加入时存下的 `tokens`（`tokens.ts` 的估法）。`messageTokens()` 和渲染层的 `contextSize()` 都加上这部分，所以裁剪和上下文圆环看到的是实际会发出去的量。分支继承的是节点，附件也随节点自动继承；重试保留附件；标题生成只看文字。

删除会话、清空全部对话和移除项目之后，主进程做一次 GC：列出所有会话引用到的 id，删掉附件目录里不再被引用的文件。还没进入任何会话文件的草稿附件会保留（本次运行内按 id 记住）；写入会话文件之后，这个保护就解除。设置 → 用量和设置 → 数据里的附件体积也来自同一次目录统计。

## 供应商与协议

一个预设 = 供应商 + 模型 + 温度 + 上下文上限 + 思考档位。供应商是连接信息（协议、地址、key、思考声明）。

### 供应商目录

新增供应商从一份内置目录里选，不再手填地址。`src/shared/providerCatalogData.ts` 是数据，`src/shared/providerCatalog.ts` 只做查表。数据照抄 `@earendil-works/pi-ai` 1.6.0（MIT）的 `providers/<id>.js`（端点、认证、协议）和 `providers/data/<id>.json`（模型、上下文窗口、输出上限、思考档位）；Command Code 一条除外，它有自己的快照（`providerCatalogCommandCode.ts`）。运行时不 import pi，也不读它用的环境变量。

- 一条目录项 = `id`、显示名、分组（国内 / 国际 / 聚合与网关 / 本地）、`kind`、`baseURL`、认证方式、思考格式，以及模型清单。`baseURL` 只写到应用自己接路径的那一层：OpenAI 兼容接 `chat/completions`，Anthropic 接 `messages`，Responses 接 `responses`，Gemini 接 `models/<id>:streamGenerateContent`，所以 Anthropic 的地址一定以 `/v1` 结尾。
- 地址可以是模板：Azure 的 `https://<resource>.openai.azure.com/openai/v1` 带一个只有读者知道的占位符（`needsAddress`）。新增流程把它原样填进地址框，`normalizeProviderBaseURL()` 见到 `<…>` 就拒绝保存，换掉之后才写盘。Azure 的模型 id 就是部署名，所以那一条还带 `freeModel`：模型清单只是建议，输入框始终可以自己填。地址形状照 pi 的 azure-openai-config.js：Azure 域名下只写了主机、`/openai` 甚至 `/openai/v1/responses` 时，请求前都补成 `/openai/v1`（`azureV1Base()`），其他域名不动。
- 供应商记住自己来自哪一条（`Provider.catalogId`）。查表时再核对一次 `kind`：读者把协议改掉之后，目录对它不再发言，全部回落到手填字段。`catalogId` 只允许 `[a-z0-9-]`，坏值读取时丢弃而不是报错；没有这个字段的旧设置读回来也不会多出字段。
- 模型清单和思考档位一次到位。`modelCatalog()` 直接返回目录里的模型（Ollama 自己发 `/api/tags`；Command Code 还会合并线上列表，见下）；`modelMeta()` 先查目录，命中就返回上下文窗口与档位，不发请求、不探测、不写能力缓存，也不需要 key。目录里没有的模型走「声明 → 目录里同 id 的模型（仅自定义供应商，且它的档位方言能被当前协议发出去：OpenAI 兼容、Responses、Gemini）→ 探测 → 服务端」。
- 请求方言也按模型取（`requestThinkingFormat()`）。pi 的模型数据里，同一家供应商下的模型可以写不同字段：moonshotai 的 Kimi K2.6 发 `thinking:{type}`，Kimi K3 发 `reasoning_effort`。自定义供应商仍然只认自己声明的 `thinking.format`。模型级的协议覆盖会改变这条判断：覆盖到 Anthropic 时没有档位，覆盖到 Gemini / Ollama 时用那一种方言的默认写法，不再沿用条目的 `format`。
- 目录记下三处会直接 400 的差异：模型拒绝 `temperature`（`noTemperature`，Claude 5.x 等）；输出上限比 `ANSWER_TOKENS` 小的模型（Anthropic 协议因此 `max_tokens = min(8192, 上限)`）；助手工具调用必须带回本轮思考的模型（`reasoningEcho`，Moonshot 的 Kimi K3 以及 Fireworks / OpenRouter 上的部分模型），这一条和 DeepSeek 方言一样走 `reasoning_content`。
- 认证方式默认按协议（Anthropic 用 `x-api-key`，Gemini 用 `x-goog-api-key`，其余 Bearer），目录可以覆盖：MiniMax 与 Vercel AI Gateway 说 Anthropic 协议，但要 Bearer；Azure 用 `api-key`。头按供应商自己的 `kind` 选，不按模型级覆盖后的协议：一把 key 只有一种送法，Command Code 的 Claude 模型虽然走 `/messages`，key 仍然是 Bearer。
- 「自定义」是唯一的例外：手填表单和以前一样，`catalogId` 为空。

模型可以自己声明协议（`CatalogModel.kind`）：一个地址后面可以挂两种方言，key 只有一把。Command Code 就是这样，Claude 只在 `/messages` 上回答，其余走 `/chat/completions`。`requestKind(provider, model)` 是唯一的解析点，请求地址、温度钳制、`max_tokens`、思考格式、上下文封顶和能力探测都读它；认证头不读它，仍按供应商自己的 `kind` 与条目决定。供应商自己的 `kind` 不变，所以 key 仍然只绑在 `kind + 地址` 上，切换模型不会要求重新保存。读者改了供应商的协议后，`catalogEntry()` 不再命中，模型级的覆盖也一起失效，回落到手填字段。数据在 `providerCatalogCommandCode.ts`，`providerCatalogData.ts` 只引入这一条。

快照会和线上列表合并（`CatalogProvider.liveModels`）：Command Code 的 `/models` 公开且会加新模型，设置页第一次打开时取一次（4 秒超时，比其余列表请求短，因为快照已经够渲染），快照里已有的 id 保留目录记下的怪癖，新 id 只补名字和窗口；取不到、超时或格式不对都静默退回快照，不显示「取不到模型列表」。快照之后才出现的 `claude-*` 按 `kindByPrefix` 仍走 `/messages`。

两个请求细节也跟着条目走：`zdr` 表示端点接受 `x-cmd-zdr: 1`，设置里才出现「零数据保留」开关，打开后每个请求都带上它；状态码的文案不归目录管，所有供应商走同一套 `describeError()`。

加一条目录项：在 `providerCatalogData.ts` 里加一个对象，`format` 取 `ThinkingFormat` 里的值；模型至少要有 `id`、`context`、`maxOutput`。能思考的模型写 `levels`（原样写进请求的字符串，`[]` 表示不能思考，省略表示这个方言没有开关），和供应商方言不同的模型写 `format`，拒绝温度的写 `noTemperature`，要求回传思考的写 `reasoningEcho`，只在另一种协议上回答的写 `kind`，地址要读者填的写 `needsAddress`，模型 id 是读者自己的写 `freeModel`。`tests/providerCatalog.test.mjs` 检查 id 唯一、地址规范、窗口和输出上限为正；条目级的 `kindByPrefix` / `liveModels` / `zdr` 见上。

渲染层首屏不加载整份目录：输入框只需要判断协议和思考方言的几个事实（条目的 `kind` / `format` / `kindByPrefix` / `auth` / `freeModel`，以及每个模型有没有 `levels`、有没有模型级的 `kind` / `format` 覆盖）。这些事实由 `scripts/gen-catalog-index.mjs` 从 `providerCatalogData.ts` 投影成两份生成文件：`providerCatalogIndexData.ts` 给 `providerCatalogIndex.ts` 用（`providerConfig.ts` 也读它，所以主进程只多这一小份），`providerCatalogModelData.ts` 给 `providerCatalogBorrow.ts` 用（只有 `ThinkSelect` 需要「这个 id 能不能借档位」的同步答案）。名字、地址、窗口、档位本身和完整模型清单仍留在 `providerCatalog.ts` / `providerCatalogData.ts`，跟设置弹层一起按需加载。改完目录数据要运行 `node scripts/gen-catalog-index.mjs`；`tests/providerCatalogIndex.test.mjs` 会按目录重算两份投影，过期就失败，并逐个条目、模型和协议核对投影上的查表结果与完整目录一致。

### 五种协议

| kind | 端点 | 流格式 | 思考 |
|---|---|---|---|
| `openai` | `{base}/chat/completions` | SSE | 按 `requestThinkingFormat()` 发，见下 |
| `openai-responses` | `{base}/responses`（Azure 先补成 `/openai/v1`） | SSE | `reasoning: {effort, summary:"auto"}` + `include:["reasoning.encrypted_content"]` |
| `anthropic` | `{base}/messages` | SSE | 不发（要 `{type, budget_tokens}`，暂不支持） |
| `google` | `{base}/models/{model}:streamGenerateContent?alt=sse` | SSE | `generationConfig.thinkingConfig`：2.5 发 `thinkingBudget`，3 以上发 `thinkingLevel` |
| `ollama` | `{base}/api/chat` | NDJSON | `think` 字段；`message.thinking` / `message.content` 分流 |

`buildProtocolBody` 只在 OpenAI 兼容分支按 `format` 选择字段形状；Responses / Gemini / Anthropic / Ollama 的字段由协议本身决定，但 `format: 'none'` 对每一种协议都表示「不发思考」。（DeepSeek / Qwen / OpenRouter 这些差异都落在 OpenAI 兼容里。）请求用哪一套协议由 `requestKind(provider, model)` 决定（模型级覆盖见上）；目录里的怪癖仍按供应商自己的 `kind`（`providerKind`）查，所以覆盖到另一套协议的模型照样拿得到「拒绝温度」「输出上限」这些记录。温度对 Anthropic 钳到 1，其余钳到 2；回答上限 `ANSWER_TOKENS = 8192`。

Responses 没有 `messages`：历史展开成 `input` item。`system` 进顶层 `instructions`；用户消息是 `input_text`，助手正文是 `output_text`；助手工具调用是 `function_call`（参数是 JSON 字符串），结果是 `function_call_output`，两者靠 `call_id` 配对；工具声明是扁平的 `{type:"function", name, description, parameters}`。`store:false`，每轮整段重放。`''` 表示交给模型默认，不发 `reasoning`；`false` 发 `effort:"none"`。pi 把系统提示词放进一条 `developer` item，这里改用 `instructions`：本应用只有一条开头就固定的 system，而 `developer` 角色不是所有非推理模型都接受。

Responses 的推理默认不落地：`reasoningItem`（带 `encrypted_content` 的 item 原文）只放在这一轮的工具循环里，下一轮请求原样重放，`storedWire()` 在写进 `node.wire` 之前把它去掉。它加密给某一个供应商和模型，而 wire 会被回放到读者之后选的任何协议；工具循环之外本来也不需要它。

Gemini 没有工具调用 id：解析时合成 `call_<位置>_<名字>`。Gemini 3 及以上要求 `functionCall.id` 与 `functionResponse.id` 都带上这个 id（`geminiNeedsCallIds()`），2.5 及更早则完全不发，避免多一个服务端不认的字段。平行工具结果合并进同一条 `user` 消息。

Gemini 3 的 `functionCall` 带 `thoughtSignature`，下一次请求必须原样带回，否则 400。签名存在 `WireToolCall.signature` 上（连同发它的 `signatureModel`），回放时只有同一个模型才带回去——签名和 Responses 的加密推理一样，只对产生它的模型有效。文字部分的签名没有保存：它影响的是推理链的连续性，不是请求能否成立。

Mistral 走它自己的 OpenAI 兼容端点（`https://api.mistral.ai/v1`），不移植 conversations 协议。会 400 的差异只有一条，但在 chat/completions 上同样成立：工具调用 id 必须是 9 位字母数字，所以在拼请求时按确定性哈希重写调用与结果（`mistralCallId()`），同一场对话里重放得到同一个 id。它的思考走 `reasoning_effort`；pi 对没有档位表的推理模型发 `prompt_mode:"reasoning"`，目录里的 Mistral 模型都有档位表，所以没有移植这一条。

### 思考档位

档位不内置，按这个顺序拿：目录条目的模型数据 → **供应商声明的 `thinking.levels`** → 目录里同 id 的模型 → Ollama `/api/show` → 探测 → 无控件。OpenAI 兼容供应商声明了档位就直接显示，一个请求都不发；Ollama 即使声明了档位，仍会取一次 `/api/show` 拿上下文窗口。

自定义供应商还有一个不用请求的来源：模型 id 在目录里精确存在时，直接用目录那一份（`gpt-6.1-terra`，或去掉一层厂名前缀的 `openai/gpt-6.1-terra`）。只看 id：大小写不同、带日期后缀或名字相近的模型都不算命中，不做模糊匹配，也不按名字猜家族。同一个 id 出现在多个条目里时，官方条目（国内 / 国际）优先于聚合与网关，再按目录顺序——`gpt-*` 用 OpenAI 的数据，`deepseek-*` 用 DeepSeek 的。只借 chat/completions 用得上的部分：`reasoning_effort` 认识的档位、上下文窗口、输入模态；条目的 `format` / `kind` 不跟着过来，自定义供应商仍用自己的思考写法，目录命中的结果也不进能力缓存。

| format | 写进请求的样子 |
|---|---|
| `reasoning_effort` | `reasoning_effort: "high"`（Responses 协议写成 `reasoning:{effort}`） |
| `deepseek` | `thinking: {type:"enabled"}` + `reasoning_effort` |
| `qwen` | `enable_thinking: true` + `reasoning_effort` |
| `openrouter` | `reasoning: {effort:"high"}` |
| `think` | `think: "high"`（Ollama 方言） |
| `google` | `generationConfig.thinkingConfig`，不是 chat/completions 的字段 |
| `none` | 什么都不发 |

`thinkingFormatOf()` 在 `shared/providerConfig.ts`，缺省按 kind 推：ollama → think、anthropic → none、google → google、openai 与 openai-responses → reasoning_effort。Anthropic 协议里没有可查询的档位，`thinkingFormatOf()` 永远返回 `none`，不显示控件也不发字段。

Google 的档位是唯一的例外：目录里存的是语义名（`minimal` / `low` / `medium` / `high`，以及表示关的 `false`），请求时按模型转换成 `thinkingLevel`（大写等级）或 `thinkingBudget`（pi 的预算表：2.5-pro 128/2048/8192/32768，2.5-flash 与 flash-lite 另有一套；表里没有的模型发 `-1`，即让模型自己决定）。档位模型关不掉思考时 `false` 落到 MINIMAL，和 pi 一样。`maxOutputTokens` 在答案的 8192 之上再加思考预算（也按模型自己的上限封顶），否则思考会把回答挤掉。

档位原样使用声明或探测到的值（`"true"` / `"false"` 转成布尔，其余转字符串）；留空表示交给模型默认。`false` 一律表示关闭：`deepseek` 发 `thinking:{type:"disabled"}`，`qwen` / `openrouter` 什么都不发——不会被翻译成「开启」。

### 能力从哪来

- **目录**：内置目录里的供应商按模型给档位，见上一节。
- **目录里的模型 id**：自定义供应商的模型 id 在目录里精确存在时，直接用那一份档位、窗口和输入模态，不发请求、不需要 key，也不写能力缓存。同一个 id 有多个条目时，官方条目优先于聚合与网关，再按目录顺序。
- **声明**：设置里每个自定义供应商有一行思考声明，写进 `provider.thinking`。OpenAI 兼容那一行是「思考格式 + 档位」；Responses 与 Gemini 的写法由协议固定，所以只有档位。目录里的供应商没有这一行：方言由目录决定，档位来自模型数据。
- **Ollama**：`POST {baseURL}/api/show` 带 `{model}`，取 `thinking.values`、`thinking.default`，同时取 `model_info["<arch>.context_length"]`（arch 前缀因模型而异，按后缀匹配）。只返回 `context_length` 时，更新上下文窗口但保留之前确认过的思考档位。
- **OpenAI 兼容**：`/models` 不公布思考能力；用一次 `reasoning_effort: "__probe__"` 的短请求读取服务端拒绝信息里给出的合法值。只有写法是 `reasoning_effort` 或 `deepseek` 才探测——别的写法下服务端拒绝的是另一个字段名，探出来的「不支持」是错的。
- **Responses / Gemini**：也不探测。Responses 的探测请求得打到 `chat/completions`，Gemini 的档位在 `thinkingConfig` 里，都没有可读的拒绝文案；档位只来自目录或读者声明。
- **Anthropic**：不探测，也不显示档位。

`values: [false]` 表示该模型不能思考：主进程把它整理成空档位列表，界面不会出现具体等级（只剩「默认」）；没有 metadata 时才完全不显示档位，也不发 `think`。探测返回 HTTP 200 只说明请求被接受，不能证明服务应用或支持了 `reasoning_effort`，这种情况报告「无法确认」；5xx、429、超时和网络错误同样只是「无法确认」——中转常把上游的 400 藏在 503 后面，所以状态码本身不能当「不支持」。这些结果都不写缓存，界面给重试；手动刷新时保留已有成功档位。

### 能力缓存

拿到了明确档位（非空 `values`）后，按 `供应商 id + 协议 + 规范化地址 + 模型 + key 摘要` 的 SHA-256 作用域写入 `model-capabilities.json`，下次启动直接读取，不再重复探测。文件里只有作用域哈希和 metadata，不含接口地址、模型名或 key。

- 只有非空 `values` 会跨启动保存；临时失败、无法解析的响应、明确「无思考能力」和只在本次进程有效的 `null` 都不落盘。目录命中的结果也不进缓存：它不花请求，也不该占磁盘。Ollama 只返回 `contextLength` 时是部分成功：合并新的窗口信息并保留旧档位；没有旧档位时只把窗口用于本次进程。
- 服务端明确表示完全不支持 `reasoning_effort` 时返回「无思考档位」，只在本次运行内缓存这个确定结果；错误提到该参数但没有列出可解析的档位时视为不确定，不缓存。手动刷新成功并返回明确的「无档位」时，才删掉磁盘上的旧记录。
- HTTP 200、5xx、429、超时、网络错误、认证错误和无法解析的校验错误都属于不确定结果，都不写缓存；刷新失败不会删除上次成功档位，只显示可重试错误。设置里的思考控件旁有「重新读取」按钮，会绕过内存和磁盘缓存重新探测。自定义供应商的模型在目录里精确命中时根本没有这次探测，所以旧的失败 / 空记录也不会被读到。
- 同一请求在途时去重。改供应商名字或预设名不会让缓存失效；`id` / `kind` / `baseURL` 变化或 key 更新才清对应供应商的能力、模型列表和额度缓存。
- 预设里切换供应商会清空 `model` 和 `thinking`；切换模型会清空 `thinking`；新预设的 `thinking` 为空。线程切换预设时清掉该线程的显式思考覆盖，让新预设自己的默认值生效。
- 模型列表取不到时，字段下面会出现一行「取不到模型列表 · 重试」，而不是悄悄退化成输入框让人猜；还没保存 key 时提示的是「先在供应商里保存 Key」。缓存是可选数据，损坏或不可写时退化为本次重新探测，不影响设置和对话。

模型目录与上下文窗口不内置（目录里的供应商除外），其余只认服务端或用户声明的值；OpenAI / Anthropic 的 `/models` 不公布窗口，只能靠预设手填。目录里的供应商自带清单和窗口，不探测也不需要 key；Command Code 的清单还会和线上列表合并一次（见上）。Gemini 的 `/models` 回的是 `models/<id>` 加 `displayName`，列清单时去掉前缀；Azure 的模型 id 是部署名，目录里的清单只是建议。

### 地址、凭据与流错误

接口地址先 trim，并去掉路径末尾的 `/`；只接受 `http://` 和 `https://`，不允许用户名 / 密码、query 或 hash，也不允许没替换的 `<…>` 模板（Azure 的资源名）。应用不强制非 loopback 地址使用 HTTPS：RFC1918、link-local、局域网 hostname 和公网 hostname 的 HTTP 地址都合法，设置界面对非规范 loopback 的 HTTP 显示「API key 与对话内容会明文经过网络」的警告。`localhost`、`127.0.0.1`、`[::1]` 是三个明确的 loopback host；`localhost.` 等其他写法不会自动视为本机。

新保存的 API key 只经系统 `safeStorage` 加密后写入 `secrets.json`，明文不落盘；在支持文件权限的平台以 `0600` 创建。记录绑定 `kind + 规范化 baseURL`；改协议或地址后旧 key 会被标为不可用，必须重新保存。读取 key 状态是纯读取，不会清理或迁移记录；只有用户显式移除 key 或删除供应商时才删除对应记录。

旧版本保存的裸 `safeStorage` 密文会在第一次实际请求时兼容读取：密文保持不变，只补充当前绑定并原子写回。旧版没有历史地址信息，所以第一次只能绑定读取时的当前地址；迁移完成后若再修改协议或地址，仍需重新保存。旧版 `plain:` 回退格式会在系统安全存储可用时重新加密；安全存储不可用时保持原记录并明确提示。`null`、空字符串、缺字段、version 不匹配或无法解密的记录也会原样保留，但不会发送。

Anthropic 使用 `x-api-key`，Gemini 使用 `x-goog-api-key`，Azure OpenAI 使用 `api-key`，OpenAI 兼容、Responses 与 Ollama 使用 `Authorization: Bearer`（目录里的 MiniMax 与 Vercel AI Gateway 说 Anthropic 协议，但要 Bearer）；没有 key 时请求不带认证头，由自托管服务决定是否允许，云服务通常会返回 401。模型能力、模型列表和 Ollama Cloud 额度请求都有 12 秒超时；目录里公开列表的那一次合并用 4 秒，因为快照已经够填满下拉。

网页打开请求只在协议为 `http:` 或 `https:` 时交给系统浏览器，其他协议直接拒绝。

### 流与重试

SSE 支持 CRLF、一个事件内多行 `data:`、跨 chunk 的 UTF-8 和最后一个没有尾随空行的事件。NDJSON 按行增量解析，损坏行会带上行号报错，非对象 JSON 也会拒绝。解析器不会吞掉回调里抛出的协议错误。

- 连接在尚未收到任何字节时遇到 `UND_ERR_SOCKET`，换新连接重试一次；已经输出内容后断流直接报错，避免重复回答。错误框会带上原因（`terminated（UND_ERR_SOCKET）`）。
- 400 且报错点名 `reasoning_effort` / `reasoning` / `enable_thinking` / `thinking` / `stream_options` 任一字段时，删掉这些字段重试一次（删 `reasoning` 时连同 `include` 一起去掉）；Anthropic 的请求若被拒 `cache_control`，退回纯文本、去掉断点再试一次；Gemini 的请求若被拒 `thinkingConfig` / `thinkingBudget` / `thinkingLevel` / `includeThoughts`，从 `generationConfig` 里去掉 `thinkingConfig` 再试。
- OpenAI 兼容请求带 `stream_options.include_usage`，没有它流里不会报告 token；服务端不认识这个字段时按上面那条重试。
- Responses 的流必须以 `response.completed` / `response.incomplete` / `response.failed` 收尾；没等到就报「结束事件之前中断」，`failed` 带错误码与原因，`incomplete` 除 `max_output_tokens` 外都当错误。工具参数在 `output_item.done` 之后必须是合法 JSON，断流切半的参数不会被当成空参数执行。
- 状态码不按供应商写文案：非 2xx 一律抛出 `{供应商} {状态码}: {原始信息}`，显示前由 `describeError()` 按状态、信封里的 `code` / `type` 和正文统一翻译。
- Gemini 的 `finishReason` 只认 `STOP` / `MAX_TOKENS` / `CONTINUATION`，安全拦截、参数错误等直接报出原因；流结束时没有 `finishReason` 按正常结束处理（中转可能省略）。
- 并行工具调用按槽位累积；带新 id 的调用另起一槽，缺 id / index 的续片接回上一槽，不会并成非法 JSON，也不会把一段参数拆成两个调用。工具调用 id 会加上请求、轮次和位置，整场对话内唯一：Ollama 每轮每次请求都用同一个 id，换预设重放到 Anthropic 时不会出现重复的 `tool_use` id。Mistral 和 Responses 各自在拼请求时再改写一次（9 位字母数字 / 64 位安全字符），调用与结果始终成对。

### Ollama 接口

| 接口 | 用途 | 落在哪 |
|---|---|---|
| `POST /api/chat` | 对话，NDJSON 流，`think` 原样透传 | 主流程 |
| `POST /api/show` | `thinking.values`、`context_length` | 思考档位与上下文上限 |
| `GET /api/tags` | 模型清单 | 模型下拉 |
| `GET /api/balance` | 额度余额（`included` / 旧版 `session`+`weekly` / `purchased`） | 设置·供应商行 |
| `GET /api/usage?range=24h` | 24 小时请求数、花费 | 同上 |

`balance` / `usage` 限流 10 次/分钟，所以只在打开设置时取一次，不轮询；非 `ollama` 供应商直接返回 `null`，不显示这一行。

其余接口（`/api/generate`、`/api/embed`、`/v1/systemone`、web search/fetch、`pull`/`push`/`create`/`copy`/`delete`/`ps`）是推理模式与模型管理，聊天客户端用不上，没有实现。

Ollama Cloud 就是 `kind: 'ollama'` + `baseURL: https://ollama.com` + Bearer key，与本机 `http://localhost:11434` 同一套代码。

## 用量与缓存

**token 数来自供应商，不估算。** `Usage = {input?, output?, cached?, cacheWrite?}`，四个字段各自独立：供应商没说的字段就是没有，界面显示 `—`，不拿一个像样的数字顶上。

| 协议 | 输入 / 输出从哪来 | 缓存命中 / 写入 |
|---|---|---|
| OpenAI 兼容 | 请求带 `stream_options.include_usage`，最后一个 chunk 的 `usage` | `prompt_tokens_details.cached_tokens` |
| OpenAI Responses | `response.completed.response.usage` 的 `input_tokens` / `output_tokens`（`input_tokens` 本来就含缓存） | `input_tokens_details.cached_tokens` / `cache_write_tokens` |
| Anthropic | `message_start.usage.input_tokens`、`message_delta.usage.output_tokens`；输入把 fresh + read + write 合起来 | `cache_read_input_tokens` / `cache_creation_input_tokens` |
| Gemini | `usageMetadata` 的 `promptTokenCount` / `candidatesTokenCount` + `thoughtsTokenCount`（思考也算输出） | `cachedContentTokenCount` |
| Ollama | 终止对象的 `prompt_eval_count` / `eval_count` | `prompt_eval_cached_count`（服务端报告时） |

`streamChat` 返回 `{calls, usage}`；每一轮结束就发一条 `usage` 事件（调用了工具的轮次也算钱），渲染层把它加到当前节点上。**会话总额是推导出来的**（遍历节点求和），不是累加的——重试会替换节点的 usage，累加会把上一轮永久算进去。

每条回答把首个 token 到达和完成的时间存进 `timing`；tok/s 用供应商报告的 `output` 除以这段时长，工具循环会拉低它（暂停生成的时间也算在内）。流式期间显示的是按已出现字符估算的实时值，窗口不足 500ms 时不显示，免得一个抖动读出 75 tok/s。

缓存分成三类，只有第三类是真的省钱：

1. **进程内**：`modelMeta` / 模型列表 / 账号信息的 Map，加上 in-flight 去重（同一个模型不会并发探测两次）；`nodeCosts` 是 WeakMap，节点不可变所以成本只算一次；`MarkdownView` 是 memo，流式时不会重新解析整段历史。
2. **磁盘**：`model-capabilities.json`，键是「地址 + 模型」的哈希，不含明文。设置里的用量页能看到条数与体积，可清空。
3. **供应商侧的 prompt 缓存**：应用不做请求缓存，每轮把完整上下文整段重发。前缀不变时由供应商自己命中——OpenAI、DeepSeek 是自动的；Anthropic 必须显式打断点。

Anthropic 的请求打两个断点：`system` 块（提示词和排在它前面的工具 schema，每轮相同）和消息历史的最后一个块。工具循环每轮重发整段历史，第二个断点省下的是大部分。若中转拒绝 `cache_control`，去掉断点后重试一次。

Ollama 请求带 `keep_alive: '10m'`：默认空闲五分钟就卸载模型，一个 20GB 的模型在对话中途重载比一直驻留贵得多。`num_ctx` 只由预设、模型和地址决定，不随消息变化，否则模型会在请求之间反复重载。

## 项目与文件工具

项目根目录加入时先做 `realpath`，聊天请求还会再次确认它仍在 `projects.json` 中；模型只能看到这个根目录内的文件。现有工具是 `ls`、`read`、`grep`、`find`、`write`、`edit`，没有 `bash`。文档旁问只发前四个（`toolSchemas({ readOnly })`），`write` / `edit` 不进 schema，见「正文与锚点」。schema 在 `src/shared/toolSchemas.ts`：主进程据此发送，界面用同一份算出工具块占多少 token（`src/shared/tokens.ts`），不再维护手写常数。

- `ls` 列目录；`read` 按行号和 `offset` / `limit` 读取文本；`grep` 用大小写不敏感正则搜索内容；`find` 按 glob 找文件名 / 路径。`grep` 与 `find` 共用 `fileWalk.ts`：跳过 `.git`、`node_modules` 和常见构建目录，不跟符号链接，并限制访问文件数与结果数，到上限时在结果里说明不完整。`grep` 默认不进隐藏目录，还跳过二进制和超过 1MB 的文件；`find` 默认连隐藏文件也跳过，`hidden` 打开两者。
- `find` 的匹配无依赖（`glob.ts`）：`*` 只在同一段内，`**` 跨目录（`**/` 也可以为零层），`?` 一个字符，其余按字面量；大小写不敏感。不含 `/` 的模式匹配任意层级的文件名，含 `/` 的按项目根相对路径匹配。结果排序后以根目录相对路径返回。
- `grep` 的遍历和正则不在主线程：`grepRunner.ts` 把参数交给 `grepWorker.ts`（electron-vite 的 `?modulePath` 打成自包含文件，测试里直接跑 `.ts`），10 秒期限或停止信号都会 `terminate()` worker，并保留已经找到的命中。打包后 `out/` 在 `app.asar` 里，node 的 Worker 读不了 asar，所以 `electron-builder.yml` 的 `asarUnpack` 只解出 `out/main/chunks/grepWorker-*.js`，`workerFile()` 把路径改到 `app.asar.unpacked`；worker 起不来时搜索返回工具错误，不会退回主线程跑正则。`(a+)+$` 这类灾难性正则因此卡不住界面；结果末尾会说明是超时、被停止还是到了上限，并建议缩小 `path` / `glob`。
- 工具结果按 token 预算裁剪（`turn.ts`），不是固定字符数：单条最多约 12k tokens，一轮共享约 24k tokens；先扣掉窗口里已经用掉的上下文，并给下一条回答留位置，再按本轮剩余结果数平分，最低保底 400 tokens。裁剪后的文本同时进本轮历史和落盘 `wire`，末尾说明被截断、原结果多大、怎么接着取（`offset/limit` 或更窄的条件）。一轮里几个大结果不会把窗口挤爆。
- `write` 可创建父目录并整文件覆盖，`edit` 只替换唯一原文；两者都需要用户批准。覆盖已有文件保留它的权限位。`edit` 按 LF 比较原文，写回时把插入行的行尾改成文件自己的行尾，未碰到的字节不变（CRLF 文件不会因为模型看不见 `\r` 而改不动）。
- 文本编码按内容识别（`textEncoding.ts`）：UTF-8（含 BOM）、带 BOM 的 UTF-16 LE/BE，以及能按 GB18030 完整解码且不含 NUL 的 GBK/GB18030 文本；含 NUL 或解码不了的是「这不是文本文件」。`read` 在 header 标出非 UTF-8 的编码，`grep`、审批 diff 和 `edit` 都用解码后的文字。写回沿用文件原来的编码（新文件一律 UTF-8），覆盖 GBK 笔记不会悄悄变成 UTF-8。GBK 的反向表在第一次需要时按两字节区解码生成（约 10ms）；四字节 GB18030 字符能读，写回时明确报错，不猜映射。`edit` 还会做无损往返检查：同一字符有别的字节写法、或文件不是规范编码时拒绝修改，要求先转 UTF-8 或整体 `write`。
- 写前审批行展示统一 diff 预览，并生成覆盖完整规范化路径、是否存在、编码、完整修改前内容和完整修改后内容的 SHA-256 fingerprint；批准后执行前会重新预览并比对。审批期间目标被修改、创建或删除时取消写入，要求重新读取。16k 预览截断不影响 fingerprint。
- 停止一轮时，已经产生结果的调用连同结果留在 `wire` 里（正在跑的 `grep` 被停止时返回已找到的那部分），模型下次知道文件已经改了；没有结果的调用不写进去，免得留下没有结果的 `tool_use`。界面上仍在 `pending` / `running` 的行由 `settleStoppedTools()` 收尾成「已停止，没有执行。」/「已停止，结果没有返回。」；停止后主进程补发的最终行仍会覆盖到该节点上。已经点了批准但停止先到的写不会执行，停止后才到的审批行也不会留下两个按不动的按钮。
- 参数按 schema 校验：`read.path`、`grep.pattern`、`find.pattern`，以及 `write` 的 `path/content`、`edit` 的 `path/old/new` 都必须是字符串。缺失的 `content` / `new` 会报参数错误，不会被当成空串或字符串 `"undefined"` 写入。
- 文件路径统一相对项目根目录解析，绝对路径、`..` 越界和 Windows 盘符绝对路径都会被拒绝；指向项目外的符号链接也会被拒绝。本机没有 shell 注入面。
- 单次读取 / 预览 / 修改有大小上限（读取约 240KB，写入约 2MB），写入不留临时文件。

## 报错与提示

所有供应商共用一套报错规则，没有按目录 id 或供应商名写的分支；所有错误在显示前都经过 `src/shared/errors.ts` 的 `describeError()`：剥掉 Electron 的 IPC 包装和 `Error:` 前缀，解开 OpenAI / Anthropic / Gemini / Ollama 的错误信封，按 HTTP 状态、Node / undici / fs 的 code 和信封里的 `code` / `type` 归成一句话（`model_not_found` / `unsupported_model` → 没有模型，`insufficient_quota` / `upgrade_required` / `billing_*` / `payment_required` → 额度不足，400 / 422 没有专门说法时是「拒绝了请求」；`{供应商} 拒绝了 Key`、`额度不足`、`没有模型 {model}`、`地址不对`、`限流了`、`暂时不可用`、`响应超时`、`连不上`、`上下文超出上限`、`拒绝了这条内容`、`找不到文件`、`没有权限读取`），原始文本放进 `detail`。401 / 403 和 404 地址错误带一个 `去设置` 动作，直接打开对应供应商那一行；供应商已删除时退回设置页。我们自己写的中文错误原样通过。提示的寿命、`详情` 和位置见 [`design.md`](design.md) 六；答案错误内联在那一轮消息里，不弹全局提示。

## 设置与偏好

设置不是一张长列表，是六页（`Settings.tsx` 只负责外壳和当前页，右侧独立滚动）。六页在 `settings/Sheet.tsx`，单独一个 chunk，外壳挂载后空闲时预取，第一次打开通常已经就绪：

| 页 | 内容 |
|---|---|
| 模型预设 | 预设（模型、温度、上下文预算、思考档位）、默认主对话 / 分支预设 |
| 供应商 | 从目录新增或手填、地址、key、协议、自填供应商的思考格式与档位、key 状态、Ollama Cloud 额度 |
| 指令 | 三段可改写的提示词：主对话、分支、图示 |
| 阅读 | 字体、字号、行距、栏宽，下方是同一套排版管道的实时预览 |
| 用量 | 按范围的总输入 / 输出、缓存命中、回答次数与每日图表、本对话的缓存命中率、按模型统计、能力缓存与会话文件 |
| 数据 | 数据目录与「在 Finder 中显示」、导出全部对话、清空全部对话、版本 |

设置项分两类落点：

- **模型相关的留在预设里**，不进全局默认。同一件事只有一个地方能改，否则两处必然打架。
- **其余都进 `settings.preferences`**，每个字段可选，缺省就是内置默认值，所以旧 profile 不需要迁移代码，只是读起来像默认。

阅读四项是 `--read`、`--reader-scale`、`--reader-leading`、`--col` 几个 CSS 变量，由 `App.tsx` 写进 `:root`，两个面板同时生效，不需要重渲染散文。主进程读取时做范围钳制（字号 0.85–1.25、行距 1.5–2.1、栏宽 560–880、字体必须是已知的一项），手改坏的文件不会把正文变成 2px。分支面板的字号是 `calc(14.7px * var(--reader-scale))`，行高在 `--reader-leading` 上加 0.07。

页面里没有卡片：一个 section 是「小标题 + 一组行」，行之间一条 hairline；每个设置项是左边一行字、右边一个控件，代价或说明作为第二行灰字。输入框是无边框的填充块。设置面板高度固定，切换分页时外框不动。预设是两行：上行是名字、供应商、模型和删除，下行是温度、上下文、思考这些带小标签的行内字段；七列挤一行时思考控件的刷新按钮会溢出到删除按钮那一格——这不是样式问题，是放不下。完整规则见 [`design.md`](design.md)。

**深色主题没有做**：读起来不是加一组变量，KaTeX、shiki、图示里允许的 `style`、`#` / `data:` 图片都要逐个过对比度，工作量接近其余所有设置之和。阅读页因此没有留一个死控件。

## 界面与渲染

### 流式 Markdown

渲染侧：`remark-gfm` + `remark-math` + `rehype-katex` + shiki。流式输出边到边排：delta 每帧合并后就地重排 Markdown，公式、表格、列表都是长出来的；代价是每帧重新解析，所以 shiki 高亮在流式期间退化成纯 `<pre>`（`live` 开关），写完才上色。

`MarkdownView` 是 `memo`，已完成的回答不重解析。`Markdown.tsx` 的插件顺序是：`rehypeRaw` → `sanitizeFigures` → `figureFence` → `displayMath` → `rehypeMath`。顺序有意义：先让模型写的 HTML 成为节点，再过滤，再把图示围栏换成 DOM，最后 KaTeX 才能看到图示里创建的公式节点。

模型爱写 `\[...\]` / `\(...\)`，而 `remark-math` 只认 `$` / `$$`，所以 `normalizeMath()` 先把这两种定界符换算过去——只改围栏代码段和行内代码之外的部分。`displayMath.ts` 在 KaTeX 之前扶正独立公式：一段里只有一个公式就是独立公式；句中用 `$$` 写的公式按源码位置识别，原地按独立公式排。`latex` / `tex` / `math` / `katex` / `amsmath` 围栏也走 KaTeX。

KaTeX 的 `trust` 只放行 `\htmlData` 和 `\htmlClass`——这两个命令让正文、公式和图示共享 `data-link` 与色调 class；`\href`、`\url`、`\includegraphics` 都不放行。

### 滚动

滚动跟随由尺寸变化驱动，不是每次渲染后滚一下：Markdown、KaTeX、高亮代码、图示都是在 React 画完之后才把高度撑开的，所以在 effect 里滚一次总是差一截。`Thread` 给内容和滚动容器各挂一个 `ResizeObserver`，只要内容长高就补一次；是否补由滚动事件决定（阈值 96px，往上翻就停，翻回底部恢复）。

两个例外：刚发出问题时强制贴底（发送是一个动作，不是漂移的滚动）；新消息流开始时不重新测量，以免拽走正在读历史的视角。思考区有自己的 40vh 滚动条，跟着自己的 `stick` 走，主滚动区够不到它。

### 分支面板

`Margin.tsx` 负责右侧面板：

- 宽度可拖拽（330–800，按窗口宽度钳制），存在 `localStorage`；
- 顶部是面包屑（从主对话到当前分支）和 `⑂ n` 分支树按钮；
- 分支树是整棵树的深度优先列表（按分叉时间排序、当前条目高亮、空分支带一个小圆点、右侧是消息数），点一行就跳过去，上下方向键移动，Esc 关闭，打开时焦点落在当前分支上；
- 引文在顶部（4 行截断），继承条可以展开看继承来的消息；
- 关闭按钮把 `focusThreadId` 置空。

选择一段回答里的文字后，选区末尾会浮出 `⑂ 分支`；点它就是从这个节点开一条分支，选中的那段话作为出处留在面板顶部。每条回答右侧的 `⑂` 按钮是整条开分支的快捷方式。引用来自回答的 DOM（包括图里的文字），所以划选图示文字和划选正文没有区别。

### 跳转栏与统计行

`JumpRail` 在主栏和分支栏都有，锚在 `.pane-frame` 上，不随消息滚动。每一轮对话对应一道短横，悬停或聚焦时出现卡片显示这一轮的问题，当前所在的一轮颜色加深；少于两轮时不显示。跳转只滚动面板自己的 `.pane-scroll`，窗口不动。

`StatsLine` 在输入框下方居中，分三组：本线程的轮数与 tok/s、整场对话的 token 与缓存命中、本线程的上下文圆环和百分比。哪一组没有数据就不显示；行高固定，内容变化时输入框不上下跳。

### 其他行为

- 答案靠左、提问靠右成一枚圆角气泡（最大宽度 78%）；每条消息下面有复制按钮（复制原始 Markdown），最后一条回答在没有后代分支时还有重试按钮。用户气泡上的复制按钮只在 hover 或聚焦时出现。重试会清空该节点的正文、思考、工具记录和 `wire`，原地重发，不追加新的提问节点；发送上下文排除目标节点和它在同线程中的后代。已有分支的答案隐藏重试，避免悄悄改变分支继承点。两个按钮等回答流完才出现。
- 标题、正文、输入框共用 `--col` 一个宽度，三条左边缘必须重合。
- 一次工具来回折叠成一行（`64 次调用 列目录 ×38 · 读取 ×19 · 搜索 ×7 2 失败`），点开才是逐个调用；等待审批的那一条永远单独一行，允许 / 拒绝两个按钮只在那一行。
- 左栏收起按钮在栏头（`旁问` 右边），收起后同一个方框图标落到页面左上角，再点展开。收起用 `margin-left` 滑出，不是 `display:none`，正文区跟着平滑变宽；`visibility` 延迟到动画结束，配合 `inert` 把按钮移出 Tab 序。
- 删除确认是应用自己的对话框（`Confirm.tsx`，`role="alertdialog"`），不是系统 `confirm()`：标题写删什么、副标题写代价，Esc 或点遮罩取消，焦点落在对话框本身（Enter 不会误删），z-index 在设置面板之上。
- `.page-head` / `.margin-head` 是 macOS 拖拽区；设置面板的遮罩显式 `-webkit-app-region: no-drag`，否则表头的关闭按钮会落进拖拽区被系统吃掉，只有全屏才点得动。

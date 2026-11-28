# 第一阶段：正文与旁问（技术设计）

已实施，2026-11-28。

旁问要从「一场带分支的对话」长成「一个在旁边问的读写台」：中栏放的是**正文**，右栏永远是旁问。对话只是正文的一种，后面还有项目文件、论文 PDF、译文、草稿。

第一阶段只做骨架。发布之后，界面和今天一样：左栏、中栏的对话、右栏的分支、输入框都不动。改的是三样在界面底下、第二阶段再动就要返工的东西：

1. 会话可选挂一份正文（`DocRef`），线程的锚点从「某条消息」推广成「消息或正文里的一处」；
2. 中栏渲染由 `view` 决定，`App` 与主栏拆开，第二阶段只加一个 `DocumentView`；
3. 拼请求多一段「正文」，且这段是同一篇文档上所有旁问共享的前缀。

另外把 `store.ts`（1181 行）拆成按职责分的模块。这件事本来就要做，放在第一阶段做，后面五步才不会继续往一个文件里堆。

不在第一阶段里：文件树、`DocumentView`、`doc:read`、pdf.js、翻译、论文库、写作、中栏多标签。

---

## 一、现在的模型

一个 `Session` 是 `nodes`（`id → MessageNode`）加 `threads`（一棵树）。`threads` 的根是 `mainThreadId`，它没有 `parentThreadId`；每条分支记三件事：`parentThreadId`（从哪条线程分出来）、`forkFromNodeId`（从那条线程的哪条消息分出来）、`quote?`（开分支时选中的那段话，右栏顶部显示、拼请求时也作为引文带上）。

继承在 `src/renderer/src/session.ts` 的 `walk()`：沿线程链往上走，每条祖先线程只取到「下一层分叉点的那个节点（含）」，再拼上自己的消息。裁剪在 `keptEntries()`：超出预算时从最旧的消息整条丢，裁到预算的 60%（`TRIM_TARGET`），并把裁剪点落在用户消息上。`contextMessages()` 和 `contextSize()` 用同一个 `keptEntries()`，`promptReserve()` 先把系统提示词和工具 schema 的成本扣掉。

一条回答在界面上分成「回答」和折起来的过程（`answerParts.ts` 的 `partitionAnswer()`），过程里带着已经落盘的 `parts` / `processMs` / `timing`。这些字段和锚点无关，但第四节的读时映射与写回必须原样带过它们。

开分支只有一处入口：`Message.tsx` 里划选（`selection.ts` 只给出文字和坐标，没有偏移）→ `.fork-pick` → `store.fork(threadId, node.id, quote)` → `forkThread()`。右栏 `Margin.tsx` 用 `threadChain()` 画面包屑、`inheritedNodes()` 画继承条、`threadOutline()` 画分支树。界面上「正文」就是主线程的消息列表，`App.tsx` 直接把 `session.mainThreadId` 交给 `<Conversation>`。所有请求的 system 都来自 `systemPromptFor({ root, prompts })`（`src/shared/prompts.ts` 是唯一的拼装点，`MAIN_PROMPT + PLAIN_RULES + [项目沙箱] + FIGURE_RULES`），主对话和分支逐字节相同——这是分支继承那段历史能命中供应商缓存的前提。

| 今天 | 第一阶段之后 |
|---|---|
| `Session` 只有主线程 + 分支线程 | 可选挂 `doc?: DocRef`；没有 `doc` 就是今天的对话 |
| `Thread.forkFromNodeId` 指向一条消息 | `Thread.anchor`：消息锚点或正文锚点 |
| `Thread.quote` 只用于分支，右栏显示 | 不变；正文锚点也用它，内容是选中的那段正文 |
| 分支继承 = 父线程到分叉点为止 | 不变；正文锚点的子线程继承父线程**全部**（锚点不是消息） |
| 正文 = 主线程的消息 | 正文是文档时不进消息，进系统提示词 |

---

## 二、DocRef：正文的来源

```ts
// src/shared/types.ts
export type DocRef =
  | { kind: 'file'; projectId: string; path: string }   // 相对项目根，/ 分隔
  | { kind: 'paper'; paperId: string }                  // 第五阶段
  | { kind: 'draft'; draftId: string }                  // 第六阶段

export interface Session {
  // …
  /** 这场会话是「关于哪一份正文」的旁问；没有就是一场普通对话。 */
  doc?: DocRef
  /** 会话文件的结构版本，见第四节。 */
  schema?: number
}
```

`paper` / `draft` 现在只有类型，没有代码路径会创建它们；`normalizeDocRef()` 认得它们并原样保留，这样第二、三、五阶段不需要再动 `DocRef`。

### 一份正文一场会话

一个 `DocRef` 只对应一场会话。查找键是 `docKey()`：

```ts
// src/shared/docRef.ts
export function docKey(doc: DocRef): string
// file：`file:<projectId>:<path>`，path 去掉开头的 ./、合并 //、不留结尾 /
// paper：`paper:<paperId>`；draft：`draft:<draftId>`
```

不做大小写折叠（macOS 上也有区分大小写的卷），不做 Unicode 归一化（路径是读者给的原文）。`docKey`、`normalizeDocRef`、`docLabel`、`sessionProjectId`、`docSessionMeta` 都放在 `src/shared/docRef.ts`，渲染层和主进程共用；`createDocumentSession()` 和 `createSession()` 摆在一起（`src/renderer/src/session.ts`）。

**懒落盘**：打开一份文档不等于建会话文件。第二阶段的样子是：

- `Rail` 的「项目」段（那段本来就能折叠，状态记在 `study-rail-projects`）里点一个文件 → `openDocument(doc)`：先按 `docKey()` 在 `sessions: SessionMeta[]` 里找已落盘的那场，找到就 `openSession(id)`；找不到就 `createDocumentSession(doc)` 建一场**只在内存里**的会话（`nodes` 为空，`title`、`named`、`doc` 已经就位）。
- 第一次旁问 → `askAside()` 先把提问节点写进会话，再 `persist()`；这时才出现会话文件。`persist()` 现在是按会话 400ms 去抖，所以文件最多晚 400ms；`streamInto()` 在 done / error 时会 `persist(next, true)` 立刻再写一次。
- `persist()` 里加一条：`doc` 存在且 `nodes` 为空就跳过。否则在文档视图里改一下预设就会凭空多出一场空会话。`newSession()` / `openDocument()` 调 `updateSettings({ activeSessionId })` 的那一步照旧，只是重启后这个 id 没有文件：`startupCandidates()` 把 remembered id 排第一、`openFirst()` 加载失败就退到列表里下一场（`store.ts` 的 `boot()`）。
- 同一份文档第二次打开时直接 `openSession(id)`，右栏的旁问原样回来。

文档视图因此**总是**有一场会话可用：`Composer` 需要 `threadId` 才能读预设、附件能力、统计行，没有会话的文档视图会逼着这几个组件再开一个入口。内存里那一场和落盘的一场在行为上没有区别，唯一的区别是重启会不会回来——没有提问过的文档不值得回来。

`SessionMeta` 因此多一个 `doc?: DocRef`。这个 meta 今天不是从文件里现读的：`listSessions()` 取 `sessions/index.json` 里的一行（`sessionIndex().load()` 会先 readdir + stat，按 mtime / size 只重解析变过的文件），所以 `doc` 要在 `sessionIndex.ts` 的三个地方都带上——`indexEntry()`（`saveSession()` 之后用手里的会话写条目）、`cleanEntry()`（读回 `index.json` 时校验，坏 `doc` 丢弃）、`sessionMeta()`（给 `session:list` 的那一行）。列表本来就在内存里，查重不需要读盘。两场会话指向同一份文档（手抄的文件、旧版本的 bug）时取 `updatedAt` 最新的那场，不合并、不迁移。

### 文档会话的形状

文档视图里没有主线对话，但 `mainThreadId` 仍然存在，它是**正文本身**，永远没有消息、永远不渲染：

```
主线程（文档，nodeIds 为空）
  ├─ 旁问 A（anchor.kind = 'doc'，指向第 42–45 行）
  │     └─ 追问 A1（anchor.kind = 'node'，指向 A 的某条回答）
  └─ 旁问 B（anchor.kind = 'doc'，locator.kind = 'whole'）
```

这样 `threadChain()`、`threadOutline()`、`walk()` 一行都不用改形状：根线程贡献零条消息，旁问之间互不相干，旁问里再开的分支还是老规矩。

会话的 `title` 建的时候就是 `docLabel(doc)`（文件名去掉扩展名），并直接写 `named: true`：文件名比第一条提问更适合当标题，也不值得为它花一次命名请求。

### 文件被移动、删除、项目被移除

| 情况 | 正文区 | 旁问 | 发送 |
|---|---|---|---|
| 文件内容改了 | 显示打开时读到的内容 | 锚点按第三节重新定位 | 用打开时的正文（与显示一致） |
| 文件被删 / 改名 / 移出项目 | 「文件不在了」 | 照常可读，引文还在 | 拒绝，提示文件已经不在 |
| 项目被移除 | — | 会话随项目一起删（现有级联） | — |
| 文件编码变了（GBK → UTF-8） | 正常 | `docHash` 是对**解码后的文本**算的，编码变了也不影响 | 正常 |

项目级联不需要新代码：`SessionMeta.projectId` 改成派生的（见第八节），`project:remove` 里那句 `meta.projectId === id` 就对文件会话同样成立。

路径是相对项目根的，所以「移动」表现为路径解析不到，不做模糊匹配、不猜新位置。第二阶段可以给「重新指定」入口，第一阶段只把它当「不在」。

```ts
/** 项目从哪来：普通项目对话看 projectId，文件正文看 doc.projectId。 */
export function sessionProjectId(
  session: Pick<Session, 'projectId' | 'doc'>
): string | undefined
```

不把 `doc.projectId` 抄一份到 `session.projectId`：两个字段会各自过期，而项目是正文的属性，不是对话的属性。用到的地方只有三处——`streamInto()` 取工具根目录、`StatsLine` 取同样的根、`saveSession()` 写进索引条目的 `projectId`（`indexEntry()` 里调一次）。

---

## 三、锚点

### 类型

```ts
export type Anchor =
  | { kind: 'node'; nodeId: string }
  | { kind: 'doc'; locator: DocLocator }

export interface Thread {
  id: string
  parentThreadId: string | null
  /** 从哪儿长出来的；根线程没有。取代今天的 forkFromNodeId。 */
  anchor?: Anchor
  quote?: string
  nodeIds: string[]
  presetId?: string
  thinking?: string
  createdAt: number
}
```

`doc` 锚点的正文位置：

```ts
export type DocLocator =
  /** 问整篇：没有位置，也没有标记。 */
  | { kind: 'whole' }
  | {
      kind: 'text'
      /** 解码、统一换行（CRLF → LF）之后的文本里的偏移，单位是 UTF-16 码元。 */
      start: number
      end: number
      /** 1 开始的行号，用来取大纲、取窗口、界面显示。 */
      lineStart: number
      lineEnd: number
      /** 选中的原文，重新定位时拿它去搜。 */
      text: string
      /** 前后各最多 48 个字符，用来在重复出现的同一句话里挑对那一处。 */
      before: string
      after: string
      /** 取偏移时那份文本的 SHA-256；没变就不用搜。 */
      docHash: string
    }
```

第三阶段加 `{ kind: 'page'; page: number; … }`（pdf.js 文本层），第四阶段加结构化 markdown 的版本；`resolveAnchor()` 按 `kind` 分派，认不出的 `kind` 一律返回 `lost`（和 `catalogId` 坏值丢弃同一个思路）。

### quote 与 locator.text

一段话存了两份：`thread.quote` 和 `locator.text`。它们职责不同，写入之后再不改动，所以不会漂：`quote` 是右栏顶部的引文、也是拼进首问的那段（文件没了也还在），`locator.text` 只用来在正文里找位置。`locator` 必须能独立工作——第三、四阶段的 locator 各自带着自己的文本，重新定位的函数只认 locator。

### 从选区到锚点

第一阶段提供一个纯函数（还没有 DOM 调用方，第二阶段把选区映射成偏移）：

```ts
// src/renderer/src/anchor.ts
export function buildTextLocator(input: {
  /** 全文（已统一换行）。 */
  text: string
  start: number
  end: number
  docHash: string
}): DocLocator
```

它算行号、取前后各 48 个字符，并把选中的文本截到 4000 字符（再长就不是「这一段」了，是整节）。`thread.quote` 和 `locator.text` 都取截断后的这份文本，同一个来源，所以从写入那一刻起就一致。`store.fork()` 的签名不变，内部把 `nodeId` 包成 `{ kind: 'node', nodeId }`；正文旁问走新动作 `forkDocThread()`，不动今天 `tests/*.mjs` 里已有的 `forkThread()` 调用。

读分叉点的地方只有一个：`threadsForkedAt()` 把 `session.threads` 扫成 `forkFromNodeId → Thread[]` 的索引，并按 `createdAt` 排序（缓存键就是 `session.threads` 这个不可变对象）。改成 `thread.anchor?.kind === 'node'` 之后缓存语义不变；`threadOutline()` / `threadLabel()` 不读分叉点（只看 `parentThreadId` 和 `nodeIds`），不用动。

### 文件改过之后重新定位

```ts
export type AnchorState = 'exact' | 'moved' | 'lost'
export interface ResolvedAnchor {
  state: AnchorState
  /** 在**当前**正文里的位置，用来画标记；lost 时没有。 */
  range?: { start: number; end: number }
}

export function resolveAnchor(
  locator: DocLocator,
  doc: { text: string; hash: string }
): ResolvedAnchor
```

顺序都是确定的，没有随机、没有时间：

1. `whole` → `exact`，没有 range。
2. `docHash === doc.hash` → `exact`，range 就是原偏移（没改过，不用搜）。
3. 原偏移处 `text.slice(start, end) === locator.text` → `exact`（改了别处，这一处没动）。
4. 全文找 `locator.text` 的所有出现；用 `before` / `after`（去掉空白差异后比后缀、前缀）筛，只剩一处 → `moved`。
5. 筛完还有多处 → 取离原 `start` 最近的一处 → `moved`。
6. 筛完一处不剩、但原句全文还在（周围的句子被重写了）→ 退回全部出现，仍取离原 `start` 最近的一处 → `moved`；原句在全文中根本不出现 → `lost`。

`lost` 时不画标记、不丢线程：右栏照常列出这条旁问，顶部显示它的引文，并给一个状态字（`原文已改动`）——按 `design.md` 的原则 3，状态行可以写，解释句不行。发出去的请求里仍然带引文，模型照样能回答「这句话是什么意思」，只是不知道它在全文的哪儿。

**定位结果不写回。** 重新定位是「locator + 当前正文」的纯函数，结果只活在这次打开里。写回会让每次打开都可能改一次会话文件，一次错的启发式还会被固化；而且同一个 locator 在同样的正文上每次算出同样的结果，本来就不需要记住。

---

## 四、迁移

**选择：读时映射 + 版本号 + 写回时派生镜像，不做一次性升级。**

三件事一起做，但只有第一件是迁移：

1. `loadSession()` 出来之前过一遍 `normalizeSession()`（纯函数，`src/shared/sessionSchema.ts`）：
   - `thread.anchor` 存在且合法 → 用它；否则退回 `forkFromNodeId`，映射成 `{ kind: 'node', nodeId }`；
   - 映射完把 `forkFromNodeId` 从内存对象里删掉（内存里只有一个来源）；
   - `session.doc` 过 `normalizeDocRef()`，坏值丢弃（不让一个坏字段挡住整个会话）；
   - `schema` 缺省当 1；
   - **节点原样带过**：`nodes` 只按 id 校验，不重建。`parts`、`processMs`（过程折叠的用时）、`timing`、`wire`、`usage` 一个都不能丢——`normalizeSession()` 碰的只有 `schema` / `doc` / `threads[].anchor` 这三处。
2. `saveSession()` 写出之前过一遍 `storedSession()`：写 `schema: SESSION_SCHEMA`（= **2**，和设置的 `SCHEMA = 4` 是两套数，互不相干），每个线程写 `anchor`，并把 `forkFromNodeId` 按 `anchor` 派生一份（`anchor.kind === 'node' ? anchor.nodeId : null`）。写完之后 `saveSession()` 照旧调 `sessionIndex().saved(session)`：索引条目用手里这份会话算，不再重读文件。
3. 磁盘上**不改**任何文件，除非它本来就要被保存。唯一已知的例外是笔记迁移的那次扫描（`migrateNotes()` → `sweepSessionNotes()`）：它会重写带旧 `notes` 字段的会话文件，但不写 `schema` / `anchor`，走的是自己的读写而不是 `saveSession()`。

### 为什么不是一次性升级

- 映射是完备的：旧字段能完整描述一个消息锚点，没有「需要人判断」的情况。一次性扫盘要重写每个会话，换来的功能和读时映射一模一样。
- 每个文件在它第一次被保存时自然升级，成本摊在真正打开的那些会话上；只读不改的会话永远保持旧结构，也永远能读。
- 没有中间状态：一个文件要么整份是旧结构，要么整份是新结构，两种都能读，崩在中间也不会留下半份。设置的 `getSettings()` 也是这个做法（`schema` + 需要时才写回）。

### 为什么留 `forkFromNodeId` 镜像

旧版本的代码靠 `forkFromNodeId` 才知道分叉点。镜像让它继续能读新文件；正文旁问在旧版本里会读成「没有分叉点」，退化成「继承父线程全部」，不损坏任何消息。镜像只在写的时候由 `anchor` 派生，所以两者不可能不一致；`normalizeSession()` 见到 `anchor` 就忽略镜像。

代价是磁盘上多一个字段。接受：一个字段换「装回旧版本还能打开」，值。

### 边界

- `normalizeSession()` 的严格程度和今天的 `saveSession()` 一样：不是对象、没有 `nodes` / `threads` 才返回 `null`。单个线程、单个锚点坏了只丢那一个，不让整场会话读不出来。注意今天 `loadSession()` 没有任何校验（`openSession()` 一进来就 `settleStoppedTools(stored)`，`nodes` 缺了会直接抛），所以这里是加强，不是改变既有行为。
- `saveSession()` 拒绝非法的 `doc`（抛错）。渲染层走 `persist()` → `reportError(error, { what: '保存对话' })` → `describeError()`：自己写的中文错误原样显示（`errors.ts` 里中文文本直接通过），其他错误归成「保存对话失败…」。静默丢掉 `doc` 会把一场文档会话变成一场旁问指向空的对话。
- `usageHistory()` 不经过规范化：它读的是 `sessions/index.json` 里每条的 `usageRecords`（`entryUsage()`），索引自己解析文件（`sessionIndex.reconcile()`），与 `loadSession()` 是两条路。索引只取 id / title / updatedAt / projectId / usage / attachmentIds / doc，不校验锚点，所以一个坏锚点不会连累列表。

---

## 五、文档旁问的上下文

### 请求的形状

```
system = MAIN_PROMPT + PLAIN_RULES + 正文段 + [项目沙箱段] + FIGURE_RULES
messages = [旁问首问（旁注 + [附近正文] + 引文 + 读者的问题）] + 这条线程自己的消息
```

正文**不放进 messages**。理由有三条：

- 协议要求第一条是用户消息；正文作为用户消息插进去，读者真正的问题就变成连续第二条用户消息，得再造一个「（这一轮没有回答。）」那样的合成回答来隔开。
- 今天主对话和分支的系统提示词逐字节相同，是分支能命中缓存的原因。正文进 system 之后，同一篇文档上所有旁问的 system 仍然逐字节相同——这就是要的共享前缀。
- Anthropic 本来就在 system 块上打了缓存断点（`protocol.ts` 的 `buildProtocolBody` 把整段 system 放顶层），每篇文档换一次 system 只让缓存换一条，不会让每轮都失效。

`systemPromptFor()` 加一个可选的 `document`：

```ts
export interface DocumentSection {
  title: string
  /** 全文、大纲，或 title 模式下为 ''。 */
  text: string
  /** 三种写法：整篇、提纲、只有标题一行。 */
  mode: 'whole' | 'outline' | 'title'
}

export function systemPromptFor(input: {
  root?: string
  prompts?: PromptOverrides
  document?: DocumentSection
}): string
```

正文段排在 `PLAIN_RULES` 之后、项目沙箱之前：先说材料，再说在哪儿动手，最后是图示契约（图示契约留在末尾，因为它是任务相关度最高的那段）。三种写法只差开头那句（第三种只有这一句，没有正文）：

```
（以下是读者正在读的正文：{title}）
{text}

（正文太长，这里只有提纲；与问题相关的那一段会随问题附上。）
（读者正在读的正文：{title}。这个模型的窗口放不下全文，只有引文会随问题附上。）
```

`ChatRequest` 加同名字段 `document?: DocumentSection`，由渲染层拼好后交给主进程；`runTurn()` 把它转给 `systemPromptFor()`。正文不在主进程读：第三、四阶段的正文不是文件，而且渲染层本来就得有这份文本才能显示和定位。

### 首问里的三样东西

旁注、附近的正文、引文都挂在**首问**上，不进 system。这样同一条线程后续每轮的字节完全不变，线程自己的前缀也稳定。

- 旁注：今天的 `BRANCH_PROMPT` 说的是「读者已经读过主回答，从里面挑出一句话」，文档旁问里没有主回答，这句话是错的。新增 `DOC_ASIDE_PROMPT`，和 `BRANCH_PROMPT` 同一个形状（一段括号旁注，不是第二个系统提示词）。它不进 `DEFAULT_PROMPTS`（那个对象正好只有 `main` / `branch` / `figure` 三个槽位，`satisfies Required<PromptOverrides>`），也不进设置页的指令页；要不要多一个槽位见第十节。读取方式和 `branchNote()` 一样，加一个 `docAsideNote()`：现在是 `contextMessages()` 缺省用 `branchNote()`，改成按线程选之后两个函数各读一个常量。
- 附近的正文：只有大纲模式才有，形如 `正文第 412–448 行：` 加一段原文。
- 引文：复用今天的 `withQuote()`，`针对这段：> …`。

旁注按**线程自己**的锚点选，不再按请求选：`walk()` 里每条祖先线程的首问都用它自己那一种旁注。同一条线程重放时字节不变（这一点今天也成立），而且文档旁问 → 里面再开的分支这种混合链不会再给文档旁问套上一句分支旁注。`ContextOptions` 因此从一个 `note` 变成 `{ note?, documentNote?, documentWindow? }`，现有 `{ note: '…' }` 的测试调用不受影响。

### 预算：整篇还是提纲

```ts
// src/renderer/src/documentContext.ts
export interface DocumentPlan {
  /** 进系统提示词的那一段；不会缺席，窗口再小也有一行标题。 */
  section: DocumentSection
  /** 只有大纲模式：锚点附近的一段正文，随首问发出。 */
  window?: { text: string; fromLine: number; toLine: number }
  /** section 会占的 token，用来 reserve，不用再估一次。 */
  tokens: number
}

export function planDocumentContext(input: {
  title: string
  text: string
  anchor?: DocLocator
  /** 不含正文的系统提示词成本，即今天的 promptReserve()。 */
  base: number
  /** 预设的窗口；0 表示这个模型没有公布的窗口。 */
  limit: number
}): DocumentPlan
```

常量都放在同一个文件里：

| 常量 | 值 | 为什么 |
|---|---|---|
| `DOC_SHARE` | 0.6 | 正文最多占掉「窗口减去系统提示词」的六成，剩下的留给旁问自己的对话 |
| `DOC_WHOLE_MAX` | 48000 | 预设没填、模型也没公布窗口时的安全上限；再多是几百页，问不出好东西，还可能 413 |
| `OUTLINE_MAX_LINES` | 200 | markdown 标题行数；再长的提纲没人看，也白占前缀 |
| `WINDOW_LINES` | 120 | 大纲模式下锚点上下各 60 行 |
| `WINDOW_TOKENS` | 2000 | 和行数取小，长行不会把窗口撑爆 |
| `DOC_MIN_TOKENS` | 200 | 连这个都放不下就只留一行标题，正文段为空 |

判断很简单：`available = limit > 0 ? limit - base : DOC_WHOLE_MAX`，`docAllow = available * DOC_SHARE`；整篇放得下就整篇，放不下就提纲 + 窗口；连 `DOC_MIN_TOKENS` 都放不下时就只有一行标题（`mode: 'title'`），引文照发。提纲取 markdown 标题（`^#{1,6} `），没有标题的文本取每 100 行的第一行非空内容，形如 `L412 # 3.2 梯度下降`。窗口从锚点所在行往两边扩到 `WINDOW_LINES` 或 `WINDOW_TOKENS`，再对齐到最近的标题边界（有的话）。问整篇的旁问没有锚点，就只有提纲。

### 前缀稳定性的三条规矩

1. 系统提示词里**只有**与文档、项目、读者改写有关的东西；引文、窗口、线程 id、时间一概不进。
2. `DocumentSection` 只由（正文文本、标题、mode）决定，不由锚点决定。同一篇文档上的两个旁问，系统提示词逐字节相同；两个阶段切换（整篇 ↔ 大纲）只发生在窗口或预设变化时，那是换了一条缓存，不是每条都换。
3. 每条线程自己的旁注、窗口、引文只出现在首问里，后续轮次原样重放。

### 与现有机制的交互

- **裁剪**：`promptReserve()` 把正文段算进固定成本，`keptEntries()` 照旧按 `limit - reserve` 裁消息。也就是说正文先占，旁问让路：一篇 30k token 的论文放进 32k 窗口，旁问只剩两三千 token，旧的会被裁掉。这是有意的——正文才是这场会话的主角。
- **没有窗口**（`limit === 0`）：按 `DOC_WHOLE_MAX` 封顶，不触发裁剪，`contextSize()` 没有分母，圆环照旧不显示。
- **附件**：不动。附件挂在用户消息上，`attachmentsTokens()` 早已计进 `nodeCost()`；第三阶段的框选截图就是首问上的一个图片附件，现有的 `attachmentGate()` / `attachmentRefusal()` 原样判断。但 `store.ts` 里还有一处会重新走一遍上下文：`requestAttachments()`（send / retry 的附件闸门）自己算 `promptReserve()` + `contextMessages()`，只为了知道「哪些附件真的会被发出去」。加了正文段之后这两个参数必须和 `streamInto()` 逐字一致（同样的 `root` / `prompts` / `document` / `documentNote` / `documentWindow`），否则「被裁掉的附件不拦」这个判断会漂。
- **工具沙箱**：`sessionProjectId(session)` 给出根目录，文件正文仍在项目里。按已定 4，文档会话只发读工具（`ls` / `read` / `grep` / `find`），`write` / `edit` 不进 schema，模型点名要写也会被拒。注意正文是**请求时**的快照：模型在一轮里 `write` 了这份文件，这一轮的正文不会变，下一次旁问才读到新内容。
- **统计行**：`StatsLine` 的 `promptReserve()` 也加上 `document`，`contextSize()` 因此把正文算进去，圆环从一开始就显示六七成。这是实话：供应商就是这么算的。
- **提示词函数**：`promptReserve(input: { root?, prompts? })` 跟着多一个 `document?`（它的 `base` 就是 `estimateTokens(systemPromptFor(...)) + TOOL_SCHEMA_TOKENS`）；主进程 `runTurn()` 拼 system 时直接用 `req.document`，不再多传一层。

---

## 六、视图路由与右栏

### view

```ts
export type View = { kind: 'conversation' } | { kind: 'document'; doc: DocRef }
```

放在 store 的 `view` 状态里，默认 `{ kind: 'conversation' }`，不落盘。`view` 和当前会话保持一致：`openSession()` 打开一场带 `doc` 的会话就把它设成 document，`newSession()` 设回 conversation。启动路径因此不需要额外判断：记住的会话如果是一场文档会话，中栏直接就是文档。左栏点文件 → `openDocument(doc)`（第二节），点一场对话 → `openSession(id)`。

### App 与主栏拆开

```
App.tsx            外壳：Rail、main、Margin、Notebook、Settings、ConfirmHost、NoticeBar、HoverNames、阅读变量、左栏折叠
ConversationView.tsx  主栏：页眉 + <Conversation>（今天 App 里那一段原样搬过来）
DocumentView.tsx      第二阶段新增
```

`Settings` 今天只是一个外壳（`open` 与当前页两个 state），六个页面在 `settings/Sheet.tsx`，是 `lazy()` 加空闲时 `requestIdleCallback` 预取的单独 chunk。拆主栏不碰它；第一阶段如果改了设置里的东西（例如多一个提示词槽位），改的是那个 chunk。

`App.tsx` 里只留一个 switch：

```tsx
<main className="page">
  {view.kind === 'conversation' ? <ConversationView /> : <DocumentView doc={view.doc} />}
  <Notebook />
</main>
<Margin />
```

`Notebook` 和 `Margin` 留在 `App`：两个视图共用，放在视图里面迟早有一个会漏掉。`blank`（新对话不显示标题）跟着页眉一起搬进 `ConversationView`。

`tests/panes.test.mjs` 现在钉的是 `App.tsx` / `Margin.tsx` 必须通过 `<Conversation>` 渲染。拆分之后这条改成钉 `ConversationView.tsx` 和 `Margin.tsx`，并加一句「`App.tsx` 通过 `<ConversationView>` 渲染主栏」。

### 右栏的文档模式

右栏还是 `Margin`，两种会话只差三处：

- 面包屑的第一格：对话是「主对话」，文档是文件名（`docLabel()`）；点它 `focus(null)`。
- `focusThreadId === null` 时：对话照旧整栏收起（返回 `null`）；文档会话不收起，改成显示「本文的旁问」——`asidesForDoc()` 按锚点在正文里的位置排序，点一行 `focus(threadId)`。带嵌套的分支仍由右上角 `⑂ n` 那棵树展示。
- 继承条：文档旁问的 `inheritedNodes()` 是空的（根线程没有消息），所以不出现。取而代之的是引文，加上锚点状态（`原文已改动`）。

分支树（`⑂ n`）、面包屑、`Conversation` / `Thread` / `Message` 全部复用；`threadOutline()` 只改一处：根行的标签用 `docLabel()`。

```ts
// src/renderer/src/session.ts
/** 这份文档的旁问；有位置的按在正文里的位置排，问整篇的排最后。嵌套分支也在里面。 */
export function asidesForDoc(session: Session): Thread[]
```

### 被追问过的标记

`design.md` 已经把「正文里被追问过的那段话用 `--aside-wash` 打底」写进朱色的使用范围。实现规则（第二阶段）：

- 只标 `locator.kind === 'text'` 且 `state !== 'lost'` 的区间；`whole` 没有区间，不标。
- 多个区间重叠时先合并成若干段，再包 `<mark class="aside-mark">`；底色 `var(--aside-wash)`，不加边框、不加图标、不显示任何说明文字（原则 3）。
- 点一下就 `focus(threadId)`；一段被多条旁问覆盖时取最新那条。
- 只画锚点那一段，不画窗口、不画整节。

### 底部输入框

文档视图没有主线对话：底部输入框里问的每一句都变成右栏的一条旁问。

```ts
// store/stream.ts
askAside(input: {
  anchor: Anchor // 一定是 doc 锚点
  quote?: string
  text: string
  attachments?: AttachmentRef[]
}): Promise<boolean>
```

里面三件事：确保这场文档会话（内存里新建的那场就是这时第一次落盘）→ 用 `branchPresetId` 建一条带该锚点的线程 → 追加提问和空回答节点，然后走今天的 `streamInto()`。和 `fork()` + `send()` 是同一条路，只是分两步合成一个动作。

两处今天已有的约束要对上：`send()` 在流式期间直接返回 `false`（`if (!session || !settings || stream || …)`），所以 `askAside()` 要先看 `stream`，不能先建线程再交给 `send()`——否则一次被拒的发送会留下一条空旁问。同样，附件能力闸门（`ensureModelMeta()` → `attachmentRefusal()`）在 `send()` 里是在写节点之前做的，走 `send()` 就自动继承。

- 有选区 → `askAside({ anchor: doc 锚点, quote })`；
- 没有选区（问整篇）→ `askAside({ anchor: { kind: 'doc', locator: { kind: 'whole' } } })`；
- 在某条旁问里继续问 → 右栏的输入框，走今天的 `send(threadId, …)`，不产生新锚点。

`Composer` 现在是直接调 `store.send(threadId, …)` 的。给它加一个可选的 `onSend?: (text, attachments) => Promise<boolean>`，默认就是那个调用；文档视图传 `askAside`，其余一行不改。根线程的默认预设也要改成 `branchPresetId`（每条旁问都是分支）：今天这个判断在 `src/renderer/src/presets.ts` 的 `presetFor(thread, isMain, settings)` 里，`resolvePreset()` 只是把 `threadId === session.mainThreadId` 当 `isMain` 传进去；`Composer` 自己也算同一个布尔（`threadId === mainThreadId`）。所以文档会话要把这个布尔改成「是主线程，且会话没有挂正文」。这个判断只写一份：`presets.ts` 新增纯函数 `usesMainPreset(threadId, mainThreadId, hasDoc)`，`resolvePreset()` 和 `Composer` 都调它，不各自拼布尔，免得两处漂开（`resolvePreset()` 能直接看 `session.doc`；`Composer` 不订阅整个 session，要多订阅一个 `Boolean(session?.doc)`，布尔不变就不重渲染）。`tests/presets.test.mjs` 补它的四种组合。这两处是第二阶段在 `Composer` / `presets.ts` 上仅有的改动。

---

## 七、store.ts 的拆分

`src/renderer/src/store.ts` 现在 1181 行，一个 `create<Store>()`。拆成目录，模块名不动导入路径：`from './store'` 会解析到 `store/index.ts`，所有组件的 import 一行都不用改（今天 17 个组件都是 `from './store'`）。

下面这张表按今天的 `store.ts` 逐项归位。纯函数不搬进 `store/`：`presetFor` / `resolvePreset` / `resolveThinking` 已经在 `src/renderer/src/presets.ts`，并且有 `tests/presets.test.mjs`；只把 `sendBlocker()` 并进同一个文件，不另建 `store/resolve.ts`。

| 文件 | 内容（今天的位置） | 约 |
|---|---|---|
| `store/index.ts` | `create<Store>()`、初始 state、把每个 slice 接起来、对外再导出；把 `set` 交给 `notice.ts` 一次（`reportError()` 不能 import `useChat`，会绕成循环） | 60 |
| `store/types.ts` | `ChatStream`、`Store`（28 个动作的签名 + 18 个 state 字段）、`View`、slice 类型；领域类型仍在 `src/shared/types.ts` | 110 |
| `store/persist.ts` | `persist()`、`enqueueSessionSave()`、`sessionSaveTimers` / `sessionSaveQueue`、`deletedSessions`、按会话的 400ms 去抖 | 40 |
| `store/notice.ts` | `textNotice()`、`rawErrorText()`、`reportError()`，加四个动作 `notify` / `notifyError` / `runNoticeAction` / `dismissNotice` | 45 |
| `store/boot.ts` | `boot()`、`ready` / `bootError`、chat 事件订阅（含 `settling` 的收尾、`flushDelta()` 落尾）、`openFirst()`；`startupCandidates()` 排好的 id 列表就是它的输入 | 150 |
| `store/sessions.ts` | `session` / `focusThreadId` 两个 state，`newSession` / `openSession` / `removeSession` / `nameSession` / `focus` | 100 |
| `store/stream.ts` | `stream` state，`send` / `retry` / `stop` / `approveTool` / `streamInto` / `requestAttachments`（附件闸门）；`deltaBuffer` / `deltaFrame` / `proseAfterTool` / `flushDelta()` / `queueDelta()` / `appendPart()` / `settling` | 360 |
| `store/threads.ts` | `fork` / `setPreset` / `setThinking` | 45 |
| `store/settings.ts` | `settings` / `settingsTarget` / `keyStatus` / `settingsOpen`，`updateSettings` / `setSettingsOpen` / `openProviderSettings`、`emptySettings`、350ms 设置去抖 | 90 |
| `store/models.ts` | `modelMeta` / `modelMetaError` / `catalogs` / `catalogError` / `accounts` / `cacheVersion`，`ensureModelMeta` / `refreshModelMeta` / `ensureCatalog` / `refreshCatalog` / `ensureAccount` / `invalidateProvider`、`providerRevisions` / `providerSignature` / 三个 pending map | 180 |
| `store/projects.ts` | `projects`、`addProject` / `removeProject` | 40 |
| `store/view.ts` | `view` / `setView` | 15 |

两处不能丢的细节：`requestAttachments()` 必须和 `streamInto()` 同住 `stream.ts`（两者必须用同一份 reserve / note / document）；`settling` 写在 `stream.ts`、读在 `boot.ts` 的事件回调里，单向 import，不另立一份真值。

三条规矩：

1. **slice 之间只通过 `get()` 调动作**，不直接读别的 slice 的 `set`。跨 slice 的组合（`boot`、`send` → `nameSession`）都靠 `get()`。
2. **模块级的可变状态跟着它的使用者走**：`deltaBuffer` / `deltaFrame` / `settling` 进 `stream.ts`，保存队列进 `persist.ts`，能力探测的 pending map 和 `providerRevisions` 进 `models.ts`，设置去抖进 `settings.ts`。一个 slice 文件不持有另一个 slice 的定时器。
3. **纯逻辑不许 import zustand**。`presets.ts` 已经做到了（`tests/presets.test.mjs` 直接 import `presetFor` / `resolvePreset` / `resolveThinking`），`sendBlocker()` 也并进去，补三条断言——今天它埋在 `store.ts` 里，虽然 `export` 了但一行测试都没有。

拆的时候只搬不改：第一阶段结束前，`store.ts` 的行为差异应当只有 `view` 和 `doc` 两处。

---

## 八、IPC 与主进程

**第一阶段没有新频道。** 改动都在已有的读写路径上：

| 位置 | 改动 |
|---|---|
| `src/main/store.ts` `loadSession()` | 返回 `normalizeSession(stored)`，仍然先 `migrateNotes()`、仍然删掉旧的 `notes` 字段（`delete stored.notes`） |
| `src/main/store.ts` `saveSession()` | 写 `storedSession(session)`：`schema: 2`、每个线程的 `anchor` 与派生的 `forkFromNodeId`；非法 `doc` 抛错；写完仍然调 `sessionIndex().saved(session)` |
| `src/main/index.ts` `data:export` | 每场会话写出前过 `storedSession()`，和磁盘格式一致 |
| `src/main/sessionIndex.ts` `indexEntry()` / `cleanEntry()` / `sessionMeta()` | 条目带 `doc`（写入时原样带，读回时过 `normalizeDocRef()` 校验，坏值丢弃），`projectId` 改成 `sessionProjectId(session)` 派生；三个函数都要改，只改 `listSessions()` 没用 |
| `src/main/sessionIndex.ts` `INDEX_VERSION` | 1 升到 2。条目只靠 mtime / size 判断是否重解析，旧索引里的行永远不会自己长出 `doc`；换版本号就是一次全量重建，代价是启动时多一遍解析 |
| `src/main/store.ts` 笔记 | 已经搬到 `notesStore.ts`（无 Electron，可测）＋ `migrationMarker.ts`；`notes:list` / `notes:search` 先跑一次 `migrateNotes()`，`notes:get` 只读正文，`notes:save` / `notes:delete` 单个文件，界面拿到的是 `NoteSummary`。第一阶段不改这五个频道 |
| `src/main/index.ts` `project:remove` | 不用改；它按 `meta.projectId` 删，派生之后文件会话跟着项目一起走 |
| `src/shared/types.ts` `SessionMeta` | 加 `doc?: DocRef` |
| `src/preload/index.ts` | 不改 |

`loadSession()` 和索引是两条路：索引在自己的 `reconcile()` 里直接解析文件，不经过 `normalizeSession()`。这是有意的（一个坏锚点不该连累整个列表），但两边的字段清单得对齐：加 `doc` 就是三处一起加。

`session:clear`、`data:export`、`app:info`、`usage:history` 都不会被这套改动弄坏：前两个读的是会话本身，后两个读的是索引条目（`sessionStorage()` / `entryUsage()`），本来就不解析会话文件。`data:export` 逐场调 `loadSession()`，拿到的是规范化之后的对象（有 `anchor`，没有 `forkFromNodeId` 镜像）；写进导出文件之前同样过一遍 `storedSession()`，导出的每场会话和磁盘上的新格式逐字节同形，旧版本也能读出分叉点。

**第二阶段唯一的预留**：IPC 频道 `doc:read`（主进程 `readProjectFile()`）。

```ts
readProjectFile(input: { projectId: string; path: string }): Promise<{
  text: string        // 解码并统一换行（CRLF → LF）之后
  encoding: TextEncoding
  hash: string        // 解码后文本的 SHA-256
  bytes: number
  truncated: boolean  // 超过 240_000 个字符，和 read 工具同一个上限
}>
```

主进程按 `projectId` 从 `listProjects()` 取根（不信任渲染层传来的绝对路径），拼路径、`realpath`、确认仍在根内——和 `tools.ts` 同一套边界；用 `textEncoding.ts` 的 `decodeBytes()` 解码，哈希用 `hashing.ts` 的 `sha256Hex()`。两个现成的细节：`decodeBytes()` 不统一换行，`text.replace(/\r\n/g, '\n')` 这一步要写在 `readProjectFile()` 里（否则 locator 的偏移和行号对不上）；上限 `MAX_BYTES = 240_000` 今天是 `tools.ts` 里的私有常量，要复用得导出（`clip()` 是按 `text.length` 算的字符数，不是字节）。第一阶段不实现，只在文档里定形状。

---

## 九、测试与实施顺序

### 要加的测试

| 文件 | 测什么 |
|---|---|
| `tests/sessionSchema.test.mjs`（新） | 旧文件（无 `schema`，只有 `forkFromNodeId` + `quote`）映射成 `{ kind: 'node' }`，`contextMessages()` 与映射前逐字节相同；新文件读进来不变；两者都没有时不算根线程出错；坏锚点退回 `forkFromNodeId`；`doc` 坏值丢弃；`storedSession()` 写 `schema: 2`、写 `anchor`、派生出 `forkFromNodeId`（文档锚点写 `null`）；**节点原样往返**：带 `parts` / `processMs` / `timing` / `wire` 的旧回答过一遍两个函数后逐字段相等（`processMs: 0` 不能被当成缺失） |
| `tests/docRef.test.mjs`（新） | `docKey` 归一化（`./a//b.md` 与 `a/b.md` 同键，大小写不折）；三种 `kind`；`sessionProjectId`；`docSessionMeta` 取最新一场；`asidesForDoc` |
| `tests/anchor.test.mjs`（新） | `buildTextLocator` 的偏移、行号、前后文、4000 字截断；未改动 → `exact`；上方插入行 → `moved`；同一句话出现两次 → 靠 `before`/`after` 选对；原文被删 → `lost` 且不抛；认不出的 `kind` → `lost`；CRLF 文本 |
| `tests/docContext.test.mjs`（新） | 整篇放得下 → 全文、`outline` 不带、无 `window`；放不下 → 标题大纲 + 锚点窗口；两个不同锚点得到逐字节相同的 `section`；没有标题时退回块首；`promptReserve` 加正文后变大、不加时与今天相等 |
| `tests/session.test.mjs`（扩） | 文档会话：根线程零消息、旁问的上下文只有自己的消息；同一篇文档两条旁问的公共前缀相同；文档旁问里再开的分支继承父线程全部；`threadOutline` 的根标签；文档旁问的首问带的是文档旁注而不是分支旁注 |
| `tests/sessionIndex.test.mjs`（扩） | `indexEntry()` / `sessionMeta()` 带出 `doc`；`readIndexFile()` 丢掉坏 `doc` 但保留其余字段；`projectId` 由 `sessionProjectId()` 派生；`INDEX_VERSION` 不对的旧索引整份丢弃，重建后 `doc` 从会话文件里回来 |
| `tests/prompts.test.mjs`（扩） | 正文段的三种写法与位置；**没有 `document` 时 `systemPromptFor()` 与今天逐字节相同**（回归钉子）；`DOC_ASIDE_PROMPT` 不进 `DEFAULT_PROMPTS` |
| `tests/panes.test.mjs`（改） | 拆开之后钉 `ConversationView.tsx` 与 `Margin.tsx` 走 `<Conversation>`；`App.tsx` 走 `<ConversationView>` |
| `tests/presets.test.mjs`（扩） | 并进来的 `sendBlocker`：预设被删、供应商被删、没有预设；`resolvePreset` 的回退 |

### 八步

每一步之后 `pnpm -s typecheck` 和 `pnpm -s test` 都要过；「验收」里另外列出要手工看一眼的东西。

1. **拆 store**（纯搬移，第七节那张表）。纯逻辑只搬一处：`sendBlocker()` 从 `store.ts` 进 `presets.ts`，`tests/presets.test.mjs` 补断言；`resolvePreset` / `resolveThinking` 已经在那个文件里，不动。验收：起窗口，开一场对话、发一条、开一条分支、重试一次、切一次预设、开设置改一个值再关掉，行为和拆之前一样；一条带过程折叠的回答重开之后「用时」还在。
2. **拆 `ConversationView`，加 `view`**。`view` 由 `openSession()` 按 `session.doc` 设定，阶段一里没有文档会话，所以只有 `conversation` 一个取值；文档分支先渲染空的中栏。`Settings` 的外壳 / `Sheet` 懒加载不动，`App` 里剩下的 `HoverNames`、`ConfirmHost`、`NoticeBar` 照旧。验收：`panes.test.mjs` 改完通过，界面无变化。
3. **会话结构**：`SESSION_SCHEMA`、`normalizeSession` / `storedSession`、`Thread.anchor`（读时映射、写时镜像）、`Session.doc`（此时还没有写入方）、`data:export` 走 `storedSession()`。验收：`sessionSchema.test.mjs`；手动打开一场旧会话发一句话，看磁盘上多了 `schema: 2` 和 `anchor`、而 `parts` / `processMs` 一个字段没少；只打开不发，文件字节不变。
4. **读者改读锚点**：`walk()` 用 `thread.anchor`，`threadsForkedAt()` 跟上（`threadOutline()` / `threadLabel()` 不读分叉点，不用动），`forkThread()` 内部包锚点、新增 `forkDocThread()`，`ContextOptions` 加 `documentNote`。验收：`session.test.mjs` 全绿；另加一条对比测试，用旧算法拼出的消息与新算法逐字节相同。
5. **DocRef 工具**：`docKey` / `normalizeDocRef` / `sessionProjectId` / `docSessionMeta` / `asidesForDoc`，`SessionMeta.doc`，`sessionIndex.ts` 的 `indexEntry()` / `cleanEntry()` / `sessionMeta()` 带上 `doc`、`projectId` 改成派生，`INDEX_VERSION` 升到 2。验收：`docRef.test.mjs`；删掉一个项目时它会话里的文件正文会话一起消失；旧索引启动一次就被重建。
6. **锚点模块**：`buildTextLocator` / `resolveAnchor`。验收：`anchor.test.mjs`。
7. **文档上下文**：`DOC_ASIDE_PROMPT` / `docAsideNote()`、`systemPromptFor({ document })`、`promptReserve({ document })`、`walk()` 按线程选旁注、`planDocumentContext`、`ChatRequest.document`、`runTurn()` 透传；`requestAttachments()` 与 `streamInto()` 用同一份参数。验收：`docContext.test.mjs`；`prompts.test.mjs` 里「不带正文时逐字节相同」这条过。
8. **收尾**：`docs/architecture.md` 增一节「正文与锚点」（lead 写）、`docs/README.md` 挂链接（lead 写）。验收：typecheck + 全量 test + 手工启动一次。

### 第一阶段结束时哪些代码还没有调用方

说清楚，免得读代码时以为是死代码：

| 代码 | 阶段一的调用方 |
|---|---|
| `normalizeSession` / `storedSession` | `loadSession` / `saveSession`（活路径） |
| `thread.anchor` | `walk` / `threadsForkedAt`（活路径）；`threadOutline` / `threadLabel` 不读分叉点 |
| `Session.doc`、`SessionMeta.doc` | 类型、读写和索引条目，没有创建方 |
| `docKey` / `docSessionMeta` / `asidesForDoc` | 只有测试 |
| `buildTextLocator` / `resolveAnchor` | 只有测试（第二阶段：文档视图） |
| `planDocumentContext` / 正文段 / `ChatRequest.document` | 只有测试（第二阶段：`streamInto()` 一行接入） |
| `DOC_ASIDE_PROMPT` / `docAsideNote()` | `walk()` 按锚点选它的那条路（阶段一没有文档线程，所以只有测试走得到） |
| `view` / `ConversationView` | `App`；`openSession` 会按 `session.doc` 设它，阶段一没有文档会话，所以只有 `conversation` 一个取值 |

---

## 十、风险与待定

**风险**

1. 拆 store 会和别的未提交改动撞车。它是纯搬移，建议单独一步完成、单独看一眼 diff，不和结构改动混在一起。
2. 系统提示词从「全局一份」变成「每篇文档一份」。同一篇文档上的所有旁问共享缓存；换一篇文档就是换一条缓存。这是这条路的代价，没有更好的选择——正文本身就是那个共享前缀。
3. 圆环会显示得比现在高：一篇大文档一打开就六七成。要么接受（它确实是会发出去的量），要么把正文从圆环里拿掉（那裁剪就不诚实了）。见下面第 3 个问题。
4. 正文是请求时的快照。模型自己 `write` 了这份文档，这一轮的正文不会变；外部编辑器改了文件，也要重新打开才看得到。第二阶段要不要在窗口获得焦点时重读，是个单独的决定。
5. `doc:read` 的上限会截断大文件（`MAX_BYTES`，按解码后的字符数算，240k）。截断之后的偏移仍然有效（前缀没变），但「问整篇」看不到后半篇——要么提示一句，要么允许按块读。
6. `sessions/index.json` 是派生数据，但它的条目只按 mtime / size 判断是否重解析：给条目加字段（`doc`）而不换 `INDEX_VERSION`，旧行会一直缺这个字段，直到文件本身变了。第一阶段换一次版本号，以后加字段记得同样处理。

**待定**

1. **正文长度的两个数**：`DOC_SHARE = 0.6`、`DOC_WHOLE_MAX = 48000`。前者决定一篇大论文还能留多少给旁问，后者决定没有窗口的模型最多收到多少正文。
2. **文档旁注要不要变成第四个可改写槽位**（设置 → 指令多一行）。第一阶段写死；设置页今天是懒加载的 `settings/Sheet.tsx`，指令页只列 `main` / `branch` / `figure` 三个槽位、`DEFAULT_PROMPTS` 也只有这三个键，所以多一个槽位是第二阶段在 `settings/Instruction.tsx` 上的界面工作。
3. **正文要不要算进统计行的圆环**。算，裁剪和圆环看到的是同一个量；不算，圆环好看但会低估。
4. **文档会话要不要限制工具**。现在文件正文在项目里，`write` / `edit` 照旧可用（和项目对话一致）。阅读台是不是该只给读工具，由 lead 定。
5. **文件移动后的「重新指定」**：第一阶段一律当「不在」。要不要在第二阶段给一个「重新关联」的入口，取决于真实使用里文件被移动得有多频繁。
6. **`lost` 的旁问怎么办**：现在只是不画标记、照常可读可发。要不要在右栏列表里单独一组「原文已改动」，也是第二阶段的界面决定。

**已定（2026-11-28）**

1. 两个数先用 `DOC_SHARE = 0.6`、`DOC_WHOLE_MAX = 48000`，第二阶段用真实文档再调。
2. 文档旁注第一阶段写死，不加设置项。
3. 正文算进统计行的圆环：圆环和裁剪看同一个量，宁可显示得高，不低估。
4. 文档会话只给读工具（列目录、读取、搜索、查找），不给 `write` / `edit`：阅读台首先是给人读的（`docs/vision.md` 二）。要改文件，回到项目对话里改。
5. 文件移动后第一阶段一律当「不在」；「重新关联」等真实使用里遇到再做。
6. `lost` 的旁问第一阶段只显示状态字；右栏是否单独分组放到第二阶段。
7. 风险 4（正文是快照）：第二阶段文件视图做「窗口重新获得焦点或文件变化时重读」，第一阶段不处理。
8. 风险 5（240KB 截断）：截断时右栏和统计行给出状态字 `已截断`，不做分块读。

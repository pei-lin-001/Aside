# 性能账：先量，再改

2026-12-02。范围：写作编辑器的长文稿、200 条消息的会话与流式输出、切换、冷启动。
每一次数字都来自 `e2e/perf/measure.mjs`——真实 Electron 主进程 + 真实渲染器 +
`e2e/harness.mjs` 的隐藏窗口与假模型，不是合成基准，也不是估算。

复现：

```sh
pnpm exec electron-vite build --outDir out-e2e-perf            # 出货构建（oxc 压缩）
ASIDE_E2E_OUT=out-e2e-perf node e2e/perf/measure.mjs --label=after

# profile 里的函数名：同一份源码，不压缩
pnpm exec electron-vite build -c e2e/perf/vite.config.ts --outDir out-e2e-perf-src
ASIDE_E2E_OUT=out-e2e-perf-src node e2e/perf/measure.mjs --label=after-src
```

JSON 落在 `/tmp/aside-e2e/perf/measure-<label>.json`，profile 汇总在
`/tmp/aside-e2e/perf/profiles-<label>/summary.json`。

---

## 一、量什么，怎么量

固定夹具（`e2e/perf/fixtures.mjs`，定种子、定字数）：

| 夹具 | 内容 |
|---|---|
| 短稿 2 万字 | 24 个标题、目录节点、6 个行内公式、4 个独立公式、2 张表、3 条引用、40 处建议 |
| 长稿 6 万字 | 32 个标题、目录节点、同上的公式/表/引用、60 处建议、274 个段落 |
| 长会话 200 条 | 100 问 100 答，每个回答含标题、长段落、行内与独立公式、代码块、表格、`html` 图示；另有一条分支 |
| 短会话 2 条 | 切换的对照 |

指标定义（都在页面内测，驱动侧的往返不计时）：

- **打开**：真实指针按下（`pointerdown` 捕获里打时间戳，点击走 Playwright 的命中测试）→
  可用状态（编辑器拿到焦点 / 消息条数到位），再等两帧确认已绘制。报「ms」与「paint」。
- **每键延迟**：`keydown` → 下一个 `requestAnimationFrame` 回调里的 `performance.now()`。
  中文按键经 CDP `Input.dispatchKeyEvent` 逐字发送（带 `text`，和真实键盘同一条路径；
  Playwright 的 `keyboard.type` 对 CJK 走 `insertText`，根本不产生 `keydown`）。
- **长任务**：`PerformanceObserver({entryTypes:['longtask']})`，报条数 / 最坏 / 合计。
- **帧**：`requestAnimationFrame` 间隔的 p50/p95/max/mean。
- **流式**：假模型 500 个 chunk、`delay: 3ms`、约 3 600 字（≈2 000 token），
  从按下回车到 `.caret` 消失。
- **重渲染次数**：`store/perfRender.ts` 的 `countRender()`，只有
  `e2e/perf/measure.mjs` 装上了 `window.__asidePerf` 才计数，生产环境是一次属性读取。
- **CPU profile**：CDP `Profiler`，200 µs 采样，按 self time 聚合到函数。

噪声：这台机器上还有别的 worker 在构建/跑 e2e——收尾时 10 核机器的 load average 是
**17.99 / 17.04 / 15.38**。**before 是一次运行，after 是四次**，表里给区间；
判定一次运行被抢占的判据是「出现几百毫秒的长任务，但同一场景的帧时间仍是 8–10 ms」，
以及同一份构建前后两次运行相差数百毫秒。`measure.mjs` 把 `loadavg` 写进 JSON 的
`environment.load`，以后的数字可以对照。另外 harness 用 `--disable-gpu` 启动，
绘制走软件光栅：**滚动类**的数字比读者的真实机器悲观。

---

## 二、基线（before）

| 场景 | 数字 |
|---|---|
| 冷启动（进程 → 可点） | 668 ms（渲染器 262 ms） |
| 打开 2 万字 | 185 ms |
| 打开 6 万字 | 262 ms |
| 2 万字连续输入 200 字 | p50 10.5 / p95 12.7 / max 18.1 ms |
| 6 万字连续输入 200 字 | **p50 15.5 / p95 18.5 / max 27.1 ms** |
| 6 万字滚动 40 次 | 长任务 1 条 · 73 ms |
| 自动保存（末键 → 已保存） | 801 ms · 长任务 1 条 · 91 ms |
| 快照写 6 万字 | 72 ms · 长任务 0 |
| 选中 → 浮层出现 | 17 ms |
| 打开 200 条会话 | 276 ms |
| 200 条会话滚动 40 次 | 长任务 1 条 · 103 ms，帧 max 108 ms |
| 流式 2 000 token | 帧 p50 8.3 / p95 10.1 / max 16.7，长任务 0 |
| 流式期间渲染次数 | `thread` 211 · 流式消息 207 · 其余消息 3 |
| 左栏切会话 | 23 ms / 切回大对话 147 ms |
| 开分支栏 / 关分支栏 | 17 ms / 762 ms |
| 从对话打开文稿 | 416 ms |
| 文稿 → 列表 / 列表 → 对话 | 26 ms / 5 ms |

### profile 热点（before，不压缩构建）

`writing.type.60k`（200 次按键，self time）：

| ms | 函数 | 归因 |
|---|---|---|
| 468.8 | `getClientRects` | ProseMirror 每次按键量文本块边界；每次选区变化还把整份装饰重算一遍，DOM 反复失效 |
| 118.4 | `fit` | 格式栏自己量宽度（`formatBar.ts`） |
| 99.4 | `commitBeforeMutationEffects` | React 提交 |
| 98.0 | `querySelectorAll` | 各处的整表查询 |
| 90.3 | `signatureOf` | 每次按键把整份文稿 `JSON.stringify` 再做两遍 FNV |
| 72.9 | `propagateContextChanges` | React 上下文传播 |
| 62.9 | `questionBefore` | 每条消息的 store 选择器，线性 `indexOf` |
| 51.0 | `card` | 审阅列表每键重建卡片 |
| 44.3 | `replaceChildren` | 同上，以及目录整表重绘 |

`convo.stream`：

| ms | 函数 | 归因 |
|---|---|---|
| 121.9 | `measureDocumentScroll` | `motion` 的帧循环（与本次改动无关） |
| 121.2 | `querySelectorAll` | `JumpRail` 每帧量 200 条消息、`Thread` 每帧量所有消息顶部 |
| 48.2 | `querySelector` | 同上 |
| 40.8 | `questionBefore` | 200 条消息 × 每帧 × 线性扫描 |
| 40.4 | `getBoundingClientRect` | 上面的量测 |
| 31.7 | `selectedRange` | `selection.ts` 在滚动时读选区（`toString()` 强制排版） |

---

## 三、改了什么，换来了什么

### 1. 每次输入只重算「会和输入一起变的东西」

**证据**：`writing.type.60k` 的 profile 里 `card` 51 ms + `replaceChildren` 44 ms 是审阅列表与目录
每键整表重建；`refresh()` 在每次事务（包括只移动光标）都跑一遍
`pendingSuggestions`（全文走一遍）、`review.render`、`renderBib`。
`decorationsPlugin` 更狠：`tr.selectionSet` 也触发整份装饰重算——而装饰里没有任何一个
依赖选区。`getClientRects` 468 ms 的大头就是这条链上的重复量测。

**改动**：

- `src/renderer/src/writing/editor/decorations.ts:266` — 装饰只在 `docChanged` 或显式 `refresh` 时重建。
- `src/renderer/src/writing/editor/decorations.ts:399` — 目录节点视图先算一份签名，标题没变就不碰 DOM。
- `src/renderer/src/writing/editor/index.ts:178`、`:304` — `refresh(derived)`：选区事务只更新格式栏、
  编号、气泡；审阅列表与参考文献只在文字变了时重算，审阅列表再加一道签名比较。
- `src/renderer/src/writing/editor/commands.ts:225`、`:237` — `pendingSuggestions(doc)` 按文档节点缓存
  （`WeakMap`，节点不可变），一次事务只走一遍。

**结果**：6 万字每键 p50 15.5 → 12.0–12.8 ms，p95 18.5 → 13.5–15.0 ms，max 27.1 → 19.4–27.5 ms。
profile 里 `card`、`replaceChildren` 消失，`getClientRects` 468.8 → 146.6 ms。

### 2. 每条消息的 `questionBefore` 不再线性扫会话

**证据**：它是 store 选择器，zustand 在**每次 set** 时对每个订阅组件调用一次——
200 条消息 × 每个流式帧 = 40 000 次 `indexOf`。profile 里它在输入时 63 ms、流式时 41 ms。

**改动**：`src/renderer/src/session.ts:917`、`:934` — 每个会话对象建一张 `nodeId → 提问` 的表
（`WeakMap`，会话不可变，随会话一起回收），语义与原线性扫描一致（只记录「不在线程首位」的节点）。

**结果**：`questionBefore` 从两份 profile 的前十名里消失；流式期间 `thread` 组件的重渲染次数不变
（211–255），但每帧的选择器开销没了。

### 3. 跟随时不再逐帧量所有消息的位置

**证据**：贴底跟随时，每帧落地新字 → `scroll` 事件 → `rememberScroll(spotFrom(messageTops(...)))`，
`messageTops` 对 200 条消息各取一次 `getBoundingClientRect()`。这就是 profile 里的
`querySelectorAll` 121 ms + `getBoundingClientRect` 40 ms。

**改动**：`src/renderer/src/Thread.tsx:156` — 跟随时只记 `{ top, atBottom: true }`。
锚点只用于「回到非底部的旧位置」，而那种情况本来就不会跟着尾巴跑。

**结果**：200 条会话滚动长任务 103 ms → 0（4 次里 3 次为 0；另一次 730 ms 与同一次运行里
其他场景不变的低帧时间矛盾，判为外部抢占）。流式帧 p95 10.1 ms 不变，长任务 0。

### 4. 保存状态不再每次按键都写一次 store

**证据**：`Autosave.change` 每敲一个字都 `onState({state:'saving'})`，而界面上早就是「保存中」。
每次都是一次 zustand `set`，窗口里每个订阅者（包括旁边对话里 200 条消息的选择器）都被问一遍。

**改动**：`src/renderer/src/writing/autosave.ts:67` — `announce()`：同一种状态只播报一次。

**结果**：未单独测（这条改动在 profile 对比之后才加，没有 before/after 的隔离数字）；
它计入第四节的 after 数字。

### 5. 仪表（保留）

`src/renderer/src/store/perfRender.ts:25` 的 `countRender()` 加在 `Thread.tsx`、
`Message.tsx`、`Markdown.tsx`。没有 `window.__asidePerf` 时它只是一次属性读取，保留是为了让
「流式时谁在重渲染」以后还能被量出来。

---

## 四、修后（after，四次运行的区间）

| 场景 | before | after |
|---|---|---|
| 冷启动（进程 → 可点） | 668 ms | 701–791 ms（渲染器 264–289，before 262） |
| 打开 2 万字 | 185 ms | 82–186 ms |
| 打开 6 万字 | 262 ms | 254–265 ms |
| 2 万字输入 p50 / p95 / max | 10.5 / 12.7 / 18.1 | 8.6–8.9 / 9.9–10.9 / 19.8–25.7 |
| **6 万字输入 p50 / p95 / max** | 15.5 / 18.5 / 27.1 | **12.0–12.8 / 13.5–15.0 / 19.4–27.5** |
| 6 万字滚动长任务 | 1 × 73 ms | 2/4 次为 0；另两次 1 × 82、2 × 89 ms |
| 自动保存长任务 | 1 × 91 ms | 1/4 次为 0；另三次 58 / 76 / 94 ms |
| 快照写 6 万字 | 72 ms | 52–78 ms，长任务 0 |
| 选中浮层 | 17 ms | 16–19 ms |
| 打开 200 条会话 | 276 ms | 274–287 ms |
| 200 条会话滚动长任务 | 1 × 103 ms | 3/4 次为 0 |
| 流式帧 p50 / p95 / mean | 8.3 / 10.1 / 8.4 | 8.2–8.3 / 10.1 / 8.3–8.4 |
| 流式长任务 | 0 | 0 |
| 流式期间渲染次数 | thread 211 · 流式消息 207 | thread 212–255 · 流式消息 208–251 |
| 左栏切会话 / 切回 | 23 / 147 ms | 20–24 / 143–157 ms |
| 开 / 关分支栏 | 17 / 762 ms | 11–19 / 761–769 ms |
| 从对话打开文稿 | 416 ms | 400–460 ms |
| 文稿 → 列表 / 列表 → 对话 | 26 / 5 ms | 21–34 / 6–19 ms |

目标对账：

| 目标 | 结果 |
|---|---|
| 6 万字每键 p95 < 16 ms | **13.5–15.0 ms** ✓ |
| 6 万字每键 max < 50 ms | **19.4–27.5 ms** ✓ |
| 6 万字打开 < 800 ms | **254–265 ms** ✓ |
| 200 条会话流式无 > 50 ms 长任务 | **0** ✓ |
| 流式平均帧 < 16 ms | **8.3–8.4 ms** ✓ |
| 切会话 < 200 ms | **20–24 ms**（切回 200 条 143–157 ms）✓ |
| 自动保存/快照不在渲染进程造成 > 50 ms 长任务 | 快照 **0**；自动保存**部分未达**，见下 |

---

## 五、没做的，和没修好的

### 1. 自动保存窗口里偶发的 58–94 ms 长任务（未修好）

4 次 after 运行里 3 次出现一条 58–94 ms 的长任务，位置在「末键 → 已保存」窗口内。定向探针
（同一份 6 万字、同样先滚动 40 次再敲一个字，`/tmp` 里的一次性脚本）跑不出长任务，
那 800 ms 窗口的 profile 里 JS 只有 2 ms，其余全是 `(program)`（浏览器自己的排版/绘制）。
同一次运行的其他场景数字正常。结论：**不是保存路径的 JS**，但也没有定论是软件光栅、
GC 还是外部抢占——所以按「未修好」记，不按「已修复」记。
（before 的那一次运行里是 91 ms。）

### 2. 6 万字滚动偶发 82–89 ms 长任务（没动）

滚动一张 48 000 px 高的纸，每次都重新光栅化新露出的部分；harness 用 `--disable-gpu`，
绘制全在软件里。真实的修法是给纸面的顶层块 `content-visibility: auto`，那要动
`editor.css`（不在我这条线里），而且会改变「打印/选中/查找」的排版时机，需要单独评审。

### 3. `signatureOf` 仍是每键一次（留给调用点）

profile 里 90–101 ms / 200 键（≈0.5 ms/键）：`ManuscriptView` 的 `onChange` 每次按键
`doc.toJSON()`，再 `signatureOf(document)` 里 `JSON.stringify` + 两遍 FNV。签名只在**发问**时
才被读（判断「这一版是否已经给过模型」），可以挪到发问那一刻算。改它要动
`src/renderer/src/ManuscriptView.tsx` 里 `setManuscriptLive({ ..., signature: signatureOf(document) })`
这一行 + `writing/manuscriptAsk.ts` 的类型——不在我的 owns 里，留给负责人决定。

### 4. 格式栏的 `fit()` 每键量宽度（别人的文件）

profile 里 118–140 ms / 200 键。它在 `formatBar.ts` 里，由尺寸变化驱动，
每次 `setState` 切换 class 都可能触发一次整栏量宽。不在我的 owns 里。

### 5. 关分支栏 762 ms（是退场动画，不是卡）

`.margin` 的退场要等动画结束节点才卸载，测量口径是「按下 → 节点消失」，所以读到 762 ms。
帧时间正常、没有长任务。若判为太长，改的是动效时长（`styles.css` / `Margin.tsx`），不属于性能修复。

### 6. 流式时 `Thread` 仍每帧重渲染（212–255 次）

`Thread` 订阅整个 `session`，每个 delta 都是新对象。真正重渲染的只有流式那一条消息
（`message.page` 3 次、`message.page.live` 208 次，`memo` 挡住了其余 199 条），
帧时间 8.3 ms / 长任务 0，已经达标；把 `Thread` 拆成「nodeIds + 流式节点」两路订阅是下一步
的收益，但会改 `Thread`/`Message` 的 props 形状，收益小于风险，本轮不做。

### 7. `selection.ts` 滚动时读选区（≈27 ms / 200 帧）

`hide('dismiss')` 在没有浮层可关的时候也会 `selectedRange()`（`toString()` 强制排版）。
一处 `if (!showing) return` 就能省掉，文件不在我的 owns 里，记在这里。

---

## 六、口径说明

- 「before」列是 `--label=before` 的单次运行；「after」是四次运行的区间（取每次运行的值，
  不取平均——这台机器上有别人在跑构建）。
- 打开耗时含 IPC 读取、`PMNode.fromJSON`、首次排版、React 提交与两帧确认；
  不含 Playwright 的往返（时间戳打在页面内的 `pointerdown` 上）。
- 每键延迟是「按键被处理完、显示它的那一帧开始排版」的时间，不含之后的绘制；
  浏览器自己的 Event Timing（输入 → 下一次绘制）在同一批运行里是 p50 24 ms / p95 48–64 ms，
  两者不矛盾：Event Timing 计到绘制结束，并且按 8 ms 量化。
- 会话滚动是向上滚（从底部往回读），文稿滚动是向下滚；`scrolled` 字段记录实际滚动距离，
  滚不动的一轮会直接报错，不会留下一条「很快」的假数据。

---

## 七、第二轮：用户日常跑的那条路

第一轮的达标数字是真的，但它量的不是用户每天打开的东西。两处偏差：

1. **构建**：用户日常是 `electron-vite dev`，即 React 开发构建；第一轮的每个数字都来自
   出货构建。React 的开发版有双调用、开发期检查、不压缩的 jsx 运行时。
2. **会话形状**：夹具是 200 条小消息；用户自己的会话是**少而大**——只读统计
   `~/Library/Application Support/study-chat/sessions`（25 个会话、5.3 MB、154 节点，
   其中 77 条回答；**没有**读或复制正文，下面的都是长度与计数）：

   | 项 | 值 |
   |---|---|
   | 最大的会话 | 64 节点 / 1.9 MB；另一个 10 节点 / 762 KB |
   | 回答正文 `content` | p50 4 100 / p90 9 900 / max 14 500 字符 |
   | 思考 `reasoning` | **p50 15 400 / p90 61 900 / max 87 900 字符**（正文的 4–6 倍） |
   | `parts`（JSON 字符数） | p50 18.6K / p90 72K / max 107K；条数 p50 2 / max 53 |
   | `wire`（JSON 字符数） | p50 4K / p90 33K / max 252K |
   | 77 条回答里含 | 行内公式 57 · 独立公式 47 · 代码块 55 · 表格 26 · 标题 46 · 列表 31 |
   | 图片 / 内联 base64 | 0 / 0 |

   第一轮的 200 条会话每条回答约 1.5 KB，最大的问题（大回答的解析、思考块的体量、
   切进切出的总字数）根本没被覆盖。

### 7.1 新夹具（`e2e/perf/fixtures.mjs`）

`dailyConversation({ nodes })`，定种子：

| 夹具 | 节点 | 文件 | 回答正文 | 思考 | 形状 |
|---|---|---|---|---|---|
| `conv-daily` | 64 | 2 243 KB | 2–9 K 字符 | 正文的 4–6 倍 | 行内公式 74% · 独立公式 61% · 代码 71% · 标题 60% · 列表 40% · 表格 34%；每条 1–3 个工具调用（`parts` + `wire`） |
| `conv-daily10` | 10 | 743 KB | 6.5–10 K 字符 | 正文的 7–11 倍 | 同上 |

`measure.mjs` 新增：`daily.open.64` / `daily.open.10`（打开）、`daily.scroll.64` /
`daily.scroll.10`（40 次滚轮）、`daily.stream`（往里流一条 5.5 K 字的回答）、
`daily.reason`（先流 30 K 字思考、再流回答，共 600 个 chunk）、`daily.fold`
（展开一条回答的「过程」）、`daily.branch-on` / `daily.branch-off`、`switch.from-daily`。
每个都带 CDP profile。

### 7.2 开发构建怎么量

`electron-vite build --mode development` **不够**：electron-vite 在 build 时把
`process.env.NODE_ENV` 钉死在 production，`--mode` 只改 `import.meta.env.MODE`，
产物与出货构建**逐字节相同**（同样的内容哈希 `index-BZZyalnq.js`、2 447 736 字节）。
React 的开发版是 `process.env.NODE_ENV` 选的，所以要用一份显式 define 的配置：

```sh
pnpm exec electron-vite build -c e2e/perf/vite.dev.config.ts --outDir out-e2e-perf-dev
ASIDE_E2E_OUT=out-e2e-perf-dev node e2e/perf/measure.mjs --label=dev
```

产物里 React 是开发版（`getComponentNameFromFiber` 出现 45 次、`jsxDEV` 10 次，没有
`Minified React error`），体积 5.58 MB（出货 2.33 MB），并且**不压缩**——`pnpm dev`
的 dev server 不打包、按模块加载，只会比它更慢，不会更快。

### 7.3 两种构建并列（同一台机器，前后各一次，load 9.9 / 8.5）

| 场景 | 出货构建 | 开发构建 | 慢 |
|---|---|---|---|
| 冷启动（进程 → 可点） | 964 ms | 1 032 ms | +7% |
| 打开 6 万字 | 252 ms | **429 ms** | **+70%** |
| 6 万字每键 p50 / p95 | 12.0 / 14.4 ms | **18.6 / 21.1 ms** | **+55% / +47%** |
| 打开 200 条会话 | 273 ms | **433 ms** | **+59%** |
| 200 条会话流式帧 p95 | 10.0 ms | 17.5 ms | +75% |
| 打开 64 节点 / 2.2 MB | 151 ms | 203 ms | +35% |
| 打开 10 节点 / 743 KB | 62 ms | 95 ms | +52% |
| 展开一条回答的「过程」 | 65 ms | 80 ms | +23% |
| 切回 200 条会话 | 155 ms | **275 ms** | **+77%** |
| 从 64 节点切回 200 条 | 149 ms | **273 ms** | **+83%** |
| 打开文稿（从对话） | 419 ms | 552 ms | +32% |
| 流一条 5.5 K 字回答（帧 p50/p95） | 8.3 / 10.1 | 8.3 / 10.3 | 0 |
| 流 30 K 字思考（帧 p50/p95） | 8.3 / 10.1 | 8.3 / 10.1 | 0 |
| 关分支栏 | **255 ms** | 259 ms | 0 |

**慢在哪**：开发构建的 profile 前十（`daily.open.64`、`writing.type.60k`、`convo.open.200`）里
新增的是 `exports.jsx` 66–385 ms、`exports.jsxs`、`getComponentNameFromType`、`setProp`、
`propagateContextChanges`——全是 React 开发运行时（`jsxDEV` 每次 createElement 都要拼
一个调用栈字符串、开发期校验、context 传播不做 bailout）。**没有任何一个是应用自己的函数**；
应用侧的 profile 前十两轮一致。已经挂载好的组件流式更新时不走这些路径，所以
「流式」在两种构建里一样快：**开发构建贵在挂载/切换，不贵在流式**。

### 7.4 这一轮改了什么

#### 1. 关分支栏 762 ms → 252–259 ms（两种构建都是）

**证据**：`daily.branch-off` 在浏览器里采样（40 ms 一档，探针脚本）：`.margin` 的退场
动画的 `activeDuration` 是 **650 ms**，节点在 795 ms 消失。而 `motion.ts` 给面板写的退场
是 `panelOut = 0.24 s` 的 tween。

**原因**：`Presence.tsx` 只把**入场**的 transition 交给元素，`exit` 用的是同一个
`transition`——于是退场跑的是入场的 **spring**（`visualDuration 0.36`），
`getComputedTiming().activeDuration` 恰好 650 ms，spring 收敛后才卸载。
`presenceSpec()` 里早就有 `exitTransition`，只有 `Presence` 没用它（`presence()` 助手用对了）。

**改动**：`src/renderer/src/Presence.tsx:145` — `exit={{ ...styleOf(spec.exit), transition: transitionOf(spec.exitTransition) }}`。

**结果**：`daily.branch-off` 760.4 → **252.3 / 253.1 / 255.1 ms**（出货，三次）、
763.4 → **257.3 / 259 ms**（开发）；`switch.branch-off`（200 条会话）762.8 → **254.7 / 255.8 ms**。
与 `--motion-panel-out` 的 0.24 s 一致。

#### 2. `Thread` 的落点纠正：整表 walk → 一条锚点

**证据**：关右栏那一段的 profile 里 `getBoundingClientRect` 343.6 ms（出货）/ 441 ms（开发）。
但把计数器打进 `messageTops()` 数了一下：**这条路上一次 walk 都没有**——贴着底部时
`onScroll` 走的是「只记 atBottom」的分支，`settle` 也因为 `follow.stick` 直接返回。
那段 rect 是宽度动画 + Motion 每帧读回来的量，与线程无关；这条我一开始归错了，
是计数纠正了它。

真正走 walk 的是「切回一个停在中间的会话」：在 64 条消息的会话里切走再切回，
`messageTops()` 被调了 **112 次**（纠正循环 111 帧、每帧 64 个 rect，约 7 200 次 rect），
滚动时每个 scroll 事件一次。

**改动**：
- `src/renderer/src/Thread.tsx:56` — 新增 `messageTop()`：纠正只需要自己的锚点，一个 rect。
- `Thread.tsx:139` — `settle` 每帧只量锚点；连续 `SETTLE_QUIET = 10` 帧没有要纠正的就停
  （原来是跑满 120 帧）。
- `Thread.tsx:179` — `onScroll` 的整表 walk 合并到每帧最多一次（`requestAnimationFrame`），
  贴底时取消待执行的那次。

**结果**（同一段探针，两种构建各跑一遍，计数来自页面内的计数器）：

| | 改前 | 改后 |
|---|---|---|
| 切回 64 条会话：`messageTops()` 调用 | 112（≈7 200 次 rect） | **1** |
| 切回 64 条会话：纠正帧数 | 111 | **10** |
| 中途滚动 40 帧：`messageTops()` 调用 | 40 | 40（本来就是一帧一次） |
| 切回那一次的墙钟 | 1 105 ms | 1 106 ms |

墙钟没有变化——切回的开销在挂载与绘制，不在 rect。保留它的理由是**上界**：一帧最多
走一遍整表，且不再跑满 120 帧；这一条按「没有可测收益，但去掉了成倍的重复读取」记。

#### 3. `selection.ts`：没有浮层时不读选区

**证据**：第一轮 profile 里 `selectedRange` 31.7 ms / 200 帧（`convo.scroll`），
`hide('dismiss')` 在**没有浮层可关**时也会 `selectedRange()` → `toString()` 强制排版。

**改动**：`src/renderer/src/selection.ts:122` — `hide()` 先判 `if (!showing) return`，
再算被 dismiss 的那段文字。`pickHidden` 的 generation 只在真有浮层要关时才推进；
调度中的 show 在同一个函数里已经先取消了。

**结果**：`convo.stream` / `convo.scroll` 的 profile 里 `selectedRange` 不再出现。

### 7.5 量过、但没改的（不是问题）

- **Markdown / 公式 / 代码高亮的重复计算**：已经在上一轮之后做掉了，这一轮验证：
  流式按块切分（`markdownBlocks.ts` 只解析还在长的那一块，`LiveMarkdown`），
  KaTeX 按公式文本缓存（`mathRender.ts:217`），Shiki 只在块接近视口时高亮、流式中
  150 ms 节流（`Markdown.tsx:65`）。数字：`daily.stream` 帧 p50/p95 **8.3 / 9.9–10.3**、
  长任务 0，`markdown.live` 每帧只重渲染 1 次（`daily.reason` 里 600 chunk / 163–182 次）。
- **思考块在折叠时不解析**：`ProcessFold` 的 body 是 `open && …` 才挂载
  （`Message.tsx:581`），closed 状态下没有 markdown 解析、没有 KaTeX。证据：打开一条
  64 节点会话的 profile 里前十没有 remark/KaTeX 函数；展开一条（30 K 字思考 + 工具行）
  65–80 ms。
- **`parts` / `wire` 不在渲染路径上被序列化**：全仓 `JSON.stringify` 只出现在
  `figureKit` / `projectFile` / `recentFiles` / `scrollMemory`（localStorage），渲染路径里
  只有 `toolPaths(node)` 这个 `useMemo` 读一次 `wire`。
- **长消息整条布局 / `content-visibility`**：已有 `.thread-long`（`SKIP_MIN_NODES = 11`，
  `Thread.tsx:252`），且 10 节点 / 743 KB 那个会话**不**跳过：打开 62–76 ms、
  滚动 40 次长任务 0、帧 p95 10.0–10.2（两种构建都一样）。没有按体积再加阈值——
  在这份数据上加它换不到可测的收益，只会改变滚动条的估算高度。

### 7.6 没修好的 / 留给负责人

- **开发构建的挂载成本（+35%…+83%）**：来源是 React 开发运行时的 `jsxDEV`、开发期校验和
  不压缩的模块，不是应用代码。能改的只有「用户跑哪个构建」（见下），这要负责人定，
  我没有动 `package.json`。
- **`writing.select.60k` 在两次出货运行里分别是 16.4 ms 与 3.1 ms**：同一份构建、同一段
  代码，差别来自浮层出现的那一帧是否被绘制节拍合并。没有结论。
- **`e2e/motion-rail.e2e.mjs`「减少动态效果：新增的对话只是出现，不升起」现在会失败**：
  它用一个空的会话 + 点「新对话」，等列表多一行；而「同一范围已有空对话时直接切回、
  不新建」是后来的规则（`e2e/walk-fixes.e2e.mjs` 第 8 条正是在测它）。两条断言互相
  矛盾，失败与这一轮的改动无关（改前改后同样是 1 行），该改的是那条 motion 测试。
- **`e2e/motion-thread.e2e.mjs` 第 3 条（切回会话的淡入）偶发失败**：失败点是
  `切换时 .thread-in 上跑着淡入（null）`——测试的 MutationObserver 在样式结算之前读了
  `getAnimations()`（它自己的注释里就写着这是一次和时间赛跑）。把这一轮的 `Presence`
  改动整个退回去重跑，4/4 全失败，所以不是这一轮引入的；单独跑 3/4–2/3 通过。
- **自动保存窗口偶发 58–94 ms 长任务**（第一轮遗留）：第二轮 6 次运行里没有出现，
  仍未定论。

### 7.7 建议（由负责人决定，我没有改 `package.json`）

用户日常读写时用**出货构建**，把 dev server 留给改界面：

```sh
pnpm build && pnpm start        # 或 pnpm exec electron-vite preview
```

按 7.3 的表：打字 p95 21.1 → 14.4 ms、打开 6 万字 429 → 252 ms、切回大对话 275 → 155 ms、
打开 200 条会话 433 → 273 ms。开发构建唯一不可替代的是热更新；如果希望两者兼得，
可以再给一条「开发 React 关闭、HMR 保留」的脚本（React 的 dev/prod 由
`process.env.NODE_ENV` 决定，dev server 下也可用 define 切），但这会改变开发期的
错误提示，属于产品取舍，等负责人定。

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

### 2. 6 万字滚动偶发 82–89 ms 长任务（第三轮已量，结论是不加 `content-visibility`）

滚动一张 48 000 px 高的纸，每次都重新光栅化新露出的部分；harness 用 `--disable-gpu`，
绘制全在软件里。给纸面的顶层块加 `content-visibility: auto` 之后**没有可测收益**，
而且打字会被打乱——见第八节。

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

---

## 八、第三轮：纸面块能否按视口推迟排版（结论：不加）

2026-12-02。问题：一张 6 万字的纸约 48 000 px 高，滚动时浏览器每次都重新绘制新露出的
部分（`五、2` 里「没动」的那一条）。`content-visibility` 已经是长对话的答案
（`styles.css` 的 `.thread-long`），这一轮试着把它搬到纸面的顶层块上。

### 8.1 量到了什么

同一个临时构建（出货构建 + 运行时注入一条样式，源码里没有它），同一份 6 万字夹具
（`manuscriptDocument({ chars: 60000, sections: 32, suggestions: 60 })`），同一次运行里
交替开关，每次 pass 之前回到纸顶再滚 40 次滚轮（36 000 px）。`/tmp` 里的一次性脚本，
数字落在 `/tmp/aside-e2e/perf/cv-scroll.json`；运行前 load average 19.5 / 14.8 / 13.4。

| | 帧 p50 | 帧 p95 | 帧 max | 长任务 | scrollHeight |
|---|---|---|---|---|---|
| 关（现状） | 8.3 | 9.6 / 9.7 | 10.2 / 10.3 | 0 / 0 | 48 227 |
| 开 | 8.3 | 9.5 / 9.7 | 16.7 / 58.1 | 0 / 1 × 65 ms | 48 178 |

`--disable-gpu` 下的软件光栅本来就没有把滚动顶到帧预算上（p50 已经是 8.3 ms，
一帧的 60 Hz 节拍），所以这一层**换不到可测的收益**；两次「开」的 pass 里还多出一次
65 ms 长任务和一次 58 ms 的慢帧，而「关」的两次都是 0。`scrollHeight` 差 49 px
（0.1%），是 `contain-intrinsic-size` 的估算与真实高度之差。

### 8.2 为什么最终没有加

不是收益问题，是正确性问题。**在目录旁边新建一个小节并输入文字，文字会被打乱**：
`writing-structure.e2e.mjs` 的「目录：只能有一处…」在 CV 打开时稳定失败——输入
「新的小节」得到「的小节新」，每敲一个字光标回到段首。去掉这一条规则，同一个测试
8/8 通过。

原因在 ProseMirror 读取 DOM 的方式：它用 `DOMObserver` 读光标周围的 DOM 来判断
「刚才输入了什么」。被 `content-visibility` 跳过的块没有盒子，观察器读到的是空，
于是每次按键都当成一次整块替换，插入位置按估算盒子算，字就前后颠倒了。试过让
「光标所在的块永远 `visible`」：加 class 会被同一个观察器当成结构变更，每键重建该块，
比不加更糟。真正可行的做法要在 ProseMirror 层给被跳过的块一个可信的盒子（或给
`content-visibility` 配 `contain-intrinsic-size` 的逐块真实值），不在这一轮的范围内。

因此：**源码里保留规则的位置和注释，但规则本身注释掉**（`editor.css` 的
`.we-prose > *`）。`editor.css` 的注释、这一节和 `seek.e2e.mjs` 是同一个结论的三个
落点。

### 8.3 同一轮里留下的东西

`content-visibility` 试出来一个问题：**跳转不能不先量目标**。原来
`index.ts` 的 `seek` 是「设选区 → `scrollIntoView`」，ProseMirror 用
`coordsAtPos` 算落点；被跳过的块那里只有估算盒子，于是选区对了、位置停在 0。现在
所有跳转走同一个函数（`scrollToBlock`）：

1. 用 `domAtPos` 找到目标所在的顶层块；
2. 逐帧读它的真实盒子，按「块中心 = 视口中心」写 `scrollTop`（这一步同时强制布局）；
3. 到位后才设选区与焦点。

即使这一轮没有启用 `content-visibility`，这个顺序也是对的：它把「先量后滚」从
ProseMirror 的实现细节里拿出来，成为编辑器的规则。目录条目点击、审阅列表的「定位」、
改写操作带的「定位」、引文（`seek`）与 ⌘↓ 都走它；`e2e/perf/seek.e2e.mjs` 在
241 块以上的长文稿上逐个按下并断言目标在视口内。

`contain-intrinsic-size` 的估算高度也没有白留：它写在被注释掉的那条规则上，
`docs/plan/performance.md` 这一节记录了它的取值（`auto 10em`）和实测差值（49 px），
下一次有人接手时不必从头再试。

### 8.4 这一轮没有把数字弄坏

`e2e/perf/measure.mjs` 完整跑一遍（不压缩源码构建 `out-e2e-perf-src`，为了 profile
里有函数名；`--label=seek-after`，运行前 load 16.1 / 12.7 / 12.6，JSON 在
`/tmp/aside-e2e/perf/measure-seek-after.json`）：

| 场景 | 上一轮 after | 这一轮 |
|---|---|---|
| 打开 6 万字 | 254–265 ms | 254.5 ms（paint 278.7） |
| 6 万字每键 p50 / p95 / max | 12.0–12.8 / 13.5–15.0 / 19.4–27.5 | 11.3 / 13.0 / 17.2 |
| 6 万字滚动 40 次 | 2/4 次为 0，另两次 1 × 82、2 × 89 ms | 长任务 0，帧 p95 9.7 |
| 自动保存（末键 → 已保存） | 58–94 ms 长任务（3/4 次） | 801.8 ms，长任务 0 |
| 快照写 6 万字 | 52–78 ms | 54.7 ms，长任务 0 |
| 选中 → 浮层 | 16–19 ms | 17.5 ms |

跳转改成「先量后滚」没有给打字或滚动加可测成本：`writing.type.60k` 的 profile 前十里
没有新增项，`getClientRects` 229 ms / 200 键（上一轮 146.6，波动来自同一台机器上的
其他负载）。

---

## 九、「保存中」一直不消失：是截图时机，不是保存泄漏

**现象**：`ASIDE_REFERENCE_SHOTS=1` 跑 `e2e/writing-references.e2e.mjs`，1280 宽的四张
图（参考文献浮层、候选、引用页码、导出菜单）头部都是转圈 +「保存中」；同一轮的 900 宽
图是状态点。

**先量**。另起一个临时探针（量完已删，回归断言在 `e2e/perf/save-idle.e2e.mjs`）复现同一场景：
两行文稿、从论文库引用 `PAPER_BARE`，然后按原脚本的节奏截四张 1280 图。探针在页面里
记录 `.manuscript-save` 的状态时间线，每 8 ms 比较一次
`__asideWritingEditor.getManuscript().doc` 的对象身份（`docChanged` 一次 = `onChange`
一次），并在测试进程里 `fs.watch` 文稿目录数 `document.json` 的写入：

| 时刻（从探针复位算起） | 值 |
|---|---|
| 93 ms | 头部进入 `saving` |
| 105 ms | `onChange` 一次（引用标插进正文），整个场景里唯一一次文档变更 |
| 331 / 455 / 572 ms | 参考文献浮层 / 候选 / 引用页码三张图的像素，距那次变更 226 / 350 / 467 ms，都在 `saving` |
| 905 ms | 头部回到 `idle`；`document.json` 一次写入在 908 ms（800 ms 去抖之后，校验、写盘、快照只用了几毫秒） |
| 839 ms | 导出菜单那张图的像素，距那次变更 734 ms，仍在 `saving`；约 70 ms 后翻成「已保存」 |
| 之后静止 4 s | 文档再变 0 次，`document.json` 再写 0 次 |

四张 1280 图的实际文件时间也落在同一秒（13:10:44），900 宽的两张在 13:10:45 —— 截图
全部发生在去抖窗口里。这不是「一直不消失」，而是「截得太早」：从唯一一次文档变更到
导出菜单那张图只有约 0.8 s，正好是防抖的 800 ms。900 宽的时候窗口已过，所以是状态点。

**「只看不改」的操作确实没有改文档**：另起窗口，分别只做「点参考文献条目打开浮层 →
Esc」「点引用标 → Esc」「只移动光标」「打开导出菜单 → Esc」，每组静止 3 s：`onChange`
0 次、`document.json` 0 次、头部始终 `idle`。不含引用的普通文稿打一个字：814 ms 后
回到 `已保存`，一次写入，之后静止无变化。`Autosave` 的去重（`announce`）没有吞掉
`idle`；`save` 每次都 resolve。

**结论**：不改产品代码。截图脚本的 `shot()` 在 13:21 已由 refs worker 加上「等到不是
`is-saving`」再看像素（`e2e/writing-references.e2e.mjs:683-689`，注释里写的也是这个
800 ms 窗口）；13:22 重跑时四张 1280 图的头部都是「已保存」了。这一节不改那个文件。

**留下的东西**：`e2e/perf/save-idle.e2e.mjs` 把这个不变量钉住：上述每种操作之后 2 s 内
`.manuscript-save` 不再是 `is-saving` 且读出「已保存」；随后静止 2 s 内状态不再翻转、
文档对象不再变化、`document.json` 最多写一次。以后真有装饰、选区或浮层在持续触发
`onChange`，这条会直接失败，不会再被「看起来只是截图时机」遮住。

## 十、工具栏「点不开、没有 hover、按住会拖窗口」：拖动区，不是性能

**现象**（用户报告，macOS 真实窗口、无原生标题栏）：文稿编辑器工具栏那一排
（`正文 ▾ B I x² x₂ <> …`）按钮悬停底色时有时无，没有底色时也点不开；按住按钮会拖动
整个窗口。同时「整体有卡顿感」。

**先量，再猜。** 在长稿（`manuscriptDocument({chars: 60_000})`）里按真实鼠标轨迹量了
按钮本身：

| 量的是什么 | 结果 |
|---|---|
| 按下 → 按钮视觉状态改变（`:active` / `is-active`，`performance.now()` + rAF） | 6.1 ms |
| 12 次连续 `click()` 的 `dispatchTransaction` 本身 | 0.1–0.6 ms / 次 |
| 同样 12 次点击期间的 `longtask` | 0 条 |
| `:hover` 的 transition | `background 0.1s linear`（token `--motion-instant`），与其它按钮一致 |
| `mouseenter` 里的 JS | 无：`HoverNames` 是 500 ms 延时的全局 `pointerover` 委托，按钮自己不挂监听 |

也就是说**渲染器里没有慢的东西**：点击一旦到达页面，反馈在一帧内。卡顿感来自点击根本
没有到达页面那一半时间。这是拖动区，不是性能问题。

**根因**：`-webkit-app-region` 是继承属性，`.page-head`（`styles.css` 的 macOS 拖动区一
节，约 437 行）是 `drag`，它下面 24px 的渐隐带 `styles.css:1059 .page-head::after`
（`height: 24px; top: 100%`）因此也是 `drag`。渐隐带从 y=74 伸到 y=98，而编辑器工具栏
`.we-bar` 在 y=74..116、按钮在 y=82..108：**每个按钮的上 16px 落在拖动区里**。同一高度
还有工具栏自己的 8px 上内边距和按钮之间的缝。

Chromium 的可拖动区域是一次**按绘制顺序的加减**：加所有计算为 `drag` 的盒子，减所有
`no-drag` 的盒子。工具栏的容器在 `editor.css` 里没有写 `no-drag`，而它的祖先也不在拖动
区里，所以它「盖在」拖动区上并不构成减法的一部分 —— 视觉上工具栏在最上面，命中测试却
仍然选中下面的渐隐带。系统把按下当成拖窗口：页面收不到 `mousedown`、`mousemove`、
`:hover` 和 click，于是没有底色、点不开，按住则拖走窗口。

**为什么现有 e2e 全过**：Playwright 的 `click()` 走 CDP 合成事件，不经过窗口管理器的
命中测试；`document.elementFromPoint` 与 `el.matches(':hover')` 问的是样式引擎，
也照样回答工具栏。三种都测不出「系统层面这个点不是页面的」。上一版
`e2e/dragRegions.e2e.mjs` 只遍历「计算为 drag 的元素里有没有控件」，而这次出问题的是
**祖先的伪元素**，不是任一控件自身，所以它也空过。

**换一种测法**：让**窗口自己**回答，而不是让页面回答。

- Electron 在 `ELECTRON_DEBUG_DRAGGABLE_REGIONS=1`（输出本身还要
  `ELECTRON_ENABLE_LOGGING=1`）下，每次重算都往 stderr 打一行
  `hit-test region computed in 21.0 us: 17 rect(s)` —— 这是窗口管理真正会用的那个区域
  的矩形数。
- 在待测点画一个 **1×1** 的 `no-drag` 方块：点若在拖动区内，方块切出一个洞，矩形数变
  多；点若不在，数不变。有方块与无方块各量一次，「多」就是「在拖动区内」，与该页原本
  有多少矩形、样式表已经减掉了多少都无关。
- 方块必须是 1×1：8×8 的方块在以元素边缘内 1px 的点为中心时会伸到元素外面，把旁边
  那条真的拖动区也盖住，于是**每一个**控件都被判成「在拖动区里」。这是本轮踩到的坑。
- 判定按左右两半二分：一页干净只花两次重算；不干净才继续二分，直到能点名是哪个按钮。
- 每个控件取 3×3（中心、四角、四边中点），另取工具栏自身的盒子与按钮之间的缝；坐标
  **向内**取整（盒子的左/上边可能落在半像素上，四舍五入会取到盒子外那一像素，也就是
  旁边的拖动区）。
- 另一半守卫：页头顶部 `padding` 的空白点必须**仍在**拖动区内。只测「控件不在拖动区」
  的话，把拖动区整个删掉也会通过。

**修法**（`styles.css`，负责人改的）：`[data-platform='darwin']` 下 `.page-head` /
`.margin-head` / `.rail-mac` 的 `::before` / `::after` 一律 `no-drag`。于是渐隐带不再
吃工具栏，页头空白的拖动区照旧。另一条等效路径是给工具栏容器 `.we-bar`（连同它开在
`body` 上的弹出层）显式 `no-drag` —— 这条在 `editor.css` 里，本轮没有动，因为伪元素的
那条更根本：任何从页头伸出去的东西都不该继续拖窗口。

**回归**：`e2e/dragRegions.e2e.mjs` 的第二条用例，七页（对话 / 文稿列表 / 文稿编辑 /
文稿编辑吸顶 / 文件 / 论文库 / 笔记）逐控件采样，见下表；`ASIDE_DRAG_NEGATIVE=1` 跑同一
条用例会先注入「渐隐带恢复 `drag`」，用来证明这条守卫**会失败** —— 它报的正是用户描述
的现象：每个工具栏按钮的 y=82 一排在拖动区内。

| 页面 | 控件 | 采样像素 | 在拖动区 |
|---|---|---|---|
| 对话 | 18 | 162 | 0 |
| 文稿列表 | 17 | 153 | 0 |
| 文稿编辑 | 36 | 324 | 0 |
| 文稿编辑（吸顶） | 36 | 324 | 0 |
| 文件 | 23 | 207 | 0 |
| 论文库 | 15 | 135 | 0 |
| 笔记 | 19 | 171 | 0 |

注（2026-12-03 重测）：每个控件九点（四角内缩 1px、四边中点、中心），一个像素一个探测点；
测试断言去重后的像素 ≥ 控件数 × 5，防止采样再塌成左上角一点（此前的表就是塌缩时量的）。
「在拖动区」按控件去重计数。反向自证：`ASIDE_DRAG_NEGATIVE=1`（渐隐带 + 工具条两半）与
`ASIDE_DRAG_NEGATIVE=edge`（只让「加粗」的右半边可拖）都必须变红并点名注入的控件。

**结构修正（2026-12-02）**：这两条规则只是止血，问题本身是「容器整个 drag，再给里面的控件开
`no-drag` 口子」这个做法：`app-region` 会继承、会盖住子元素、伪元素与溢出都算，视觉上盖在
拖动区上面的兄弟元素也挡不住它 —— 继承、伪元素、溢出、z 序每一样都能让它再出一次事。

现在唯一能拖窗口的是 `DragStrip`（`src/renderer/src/DragStrip.tsx`）：一个**没有子元素**、
绝对定位在各个顶部空白条里的空 `div`，`-webkit-app-region: drag`，高度只到标题行上方：

| 放在哪里 | 位置与尺寸 |
|---|---|
| `Rail.tsx` 的 `.rail-mac` | 左栏顶部红绿灯一带，整栏宽 × 32px（`padding-top` 的高度，按钮从 32px 起） |
| 每个 `.page-head`（对话 / 文稿列表 / 论文库 / 文件 / 文稿编辑） | 整页宽 × 36px；页头内边距是 40px，但「分支栏」钮从 38px 起，所以停在 36px |
| `Margin.tsx` 的两个 `.margin-head`（分支列表 / 分支对话） | 整栏宽 × 14px，即页头自己的上内边距 |

旧的三条容器 `drag` 规则、`::before/::after` 的 `no-drag` 补丁、以及逐个头部的控件白名单全
部删掉；只剩一条兜底：`[data-platform='darwin'] :is(button, a[href], input, …, [contenteditable])`
是 `no-drag`，新控件不用再登记。

**兜底规则里唯一被排除的是编辑器正文**（`[contenteditable='true']:not(.ProseMirror)`）。
`no-drag` 的盒子是从拖动区里**减掉**的，与绘制顺序无关；正文比窗口高得多，滚下去之后它的
盒子顶边在页头之上，于是整条顶部空白一起被减掉 —— 滚动着读文稿时窗口就拖不动了。工具条
自己在 `editor.css` 里声明 `no-drag`，正文不在任何拖动面之下。

`e2e/dragRegions.e2e.mjs` 的第二条用例把这件事钉住：七页逐控件采样（拖动区计数），加一条
**静态断言** —— 除 `.drag-strip` 外，文档里任何元素（含 `::before` / `::after`）都不能算出
`app-region: drag`；每个 `.drag-strip` 没有子元素，且与所有可交互元素的盒子不相交。

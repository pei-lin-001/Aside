# 动效盘点（现状事实）

2026-11-30。只记录现状，不含方案。范围：`src/renderer/src` 全部组件 + `styles.css`，
外加 `experiments/style-tiles/tiles.js` 的弹簧求解与四个演示。

规范对照物：[design-system.md](design-system.md) 第二节「动效」——有目的才动、短而准、
可打断、高频操作少动、减少动态效果时退化为淡入淡出；以及 [design.md](../design.md) 第五节
「缓动用 `--ease`，时长用 `--fast`(0.14s) 和 `--slow`(0.24s)，只做颜色、阴影、透明度和位移，
不做弹跳」。

---

## 一、基础设施

### 1.1 依赖

| 项 | 事实 |
|---|---|
| `package.json` 里的动效库 | `"motion": "^14.14.0"`，在 `dependencies`（运行时依赖），已安装进 `node_modules` |
| 产品代码里有没有用它 | **没有**。`grep -rn "from 'motion\|motion/react\|framer-motion" src/` 零命中；`src/**` 里没有任何 `motion` 导入 |
| `framer-motion` | 不是直接依赖，只是 `motion@14.14.0` 的传递依赖（`pnpm-lock.yaml:1386`） |
| 数字动画库（Number Flow） | 没有 |
| 是否已用 React Aria / Base UI | 没有（浮层、dismiss、焦点都是自己写的：`dismiss.ts`、`transient.ts`） |

### 1.2 动效变量（唯一的一组，`styles.css:128-132`）

```css
/* motion */
--ease: cubic-bezier(0.32, 0.72, 0, 1);
--fast: 0.14s;
--slow: 0.24s;
```

只有这三个。没有「页面级/浮层级/退场级」的分档，没有弹簧参数，没有 `--dur-*`。
`tests/` 里没有对动效变量做校验（`tests/themeContrast*` 只管颜色）。

### 1.3 全部时长与缓动（`styles.css` 内，按声明统计共 112 条 `transition`/`animation`）

| 值 | 出现次数 | 用在哪 |
|---|---|---|
| `var(--fast)` = 0.14s | 132 处（属性级） | 几乎所有悬停/状态过渡 |
| `var(--slow)` = 0.24s | 14 处 | 左栏滑出、展开按钮、`jump-mark`、过程步骤、`note-panel` 开关、`margin-in` |
| `0.12s` | 8 处 | `pop-in`：`fork-pick`、`pick-acts`、`select-pop`、`confirm`、`note-format-row`、`note-format-palette`、`browser`、`quick` |
| `0.24s`（字面量，非 `--slow`） | 1 处 | `.figure-widget` 的 `opacity`（`styles.css:4966`） |
| `0.18s` | 1 处 | `notice-in`（`styles.css:4056`） |
| `0.26s` | 1 处 | `step-in`，图示翻页（`styles.css:4678`） |
| `0.8s` | 3 处 | `jump-wash-layer` 淡出、`pdf-jump-wash` 淡出、`spinner-turn` 转圈 |
| `0.9s` | 1 处 | `spin`，思考档位重新读取（`styles.css:3158`） |
| `1s` | 1 处 | `blink`，流式光标（`steps(1)`） |
| `1.4s` | 1 处 | `process-pulse`，过程头部脉冲点 |
| `0s` | 6 处 | `visibility` 的延迟与即时切换（左栏折叠、`note-panel` 折叠），故意不占时长 |

- **写出来的形式：11 种**（`var(--fast)`、`var(--slow)`、0.12s、0.18s、0.24s、0.26s、0.8s、0.9s、1s、1.4s、0s）。
- **去重后的时长值：10 种**（0.14s 与 0.24s 各有「令牌」和「字面量」两种写法并存）。
- JS 里另有硬编码时长：`jumpWash.ts` 的 1200ms 保持 + 800ms 淡出（合计 2000ms）、
  `Message.tsx:326` 读不到 `--slow` 时回退的 240ms、`Message.tsx` 复制反馈的 1400ms
  （那是状态持续时间，不是过渡）。

| 缓动 | 出现次数 | 说明 |
|---|---|---|
| `var(--ease)` = `cubic-bezier(0.32, 0.72, 0, 1)` | 156 处（属性级） | 唯一的一条曲线；偏「快出缓停」 |
| `linear` | 8 处 | 转圈、jump-wash 淡出 |
| `steps(1)` | 1 处 | 光标闪烁 |

- **缓动种类：3 种，实际只有一条贝塞尔。** 没有第二种曲线，也没有弹簧。
- 有一处会跑掉：`Message.tsx:329` 用 `style.getPropertyValue('--ease') || 'ease-out'`，
  读不到就落到 `ease-out`（第四种曲线的可能来源）。

### 1.4 全部 `@keyframes`（12 个）

| 名字 | 行号 | 内容 | 时长 / 缓动 | 减少动态下 |
|---|---|---|---|---|
| `name-tip-in` | 449 | `opacity: 0 → 1` | `var(--fast)` / `--ease` | 全局 0.01ms |
| `unfold` | 554 | `opacity 0→1` + `translateX(-4px)→0` | `var(--slow)` / `--ease` | 全局 0.01ms |
| `jump-mark` | 980 | `background: --jump-wash → transparent` | `var(--slow)` / `--ease`，只播 1 次 | 专用块（988-994）：`animation:none` + 静态底色 + `background` 过渡 |
| `blink` | 2127 | `50% { opacity: 0 }` | `1s` / `steps(1)` / infinite | 全局 0.01ms + 1 次 |
| `process-pulse` | 2263 | `50% { opacity: .25 }` | `1.4s` / `--ease` / infinite | 全局 0.01ms + 1 次 |
| `process-step-in` | 2318 | `opacity: 0 → 1`（`backwards`） | `var(--slow)` / `--ease` | 全局 0.01ms |
| `spinner-turn` | 2800 | `rotate(1turn)` | `0.8s` / `linear` / infinite | 专用块（2807）：`animation:none` |
| `spin` | 3161 | `rotate(360deg)` | `0.9s` / `linear` / infinite | 全局 0.01ms + 1 次 |
| `pop-in` | 3349 | `opacity 0→1` + `translateY(-2px)→0` | `0.12s` / `--ease` | 全局 0.01ms |
| `margin-in` | 3461 | `opacity 0→1` + `translateX(14px)→0` | `var(--slow)` / `--ease` | 全局 0.01ms |
| `notice-in` | 4142 | `translate(-50%,-6px)→(-50%,0)` + 淡入 | `0.18s` / `--ease` | 全局 0.01ms |
| `step-in` | 4948 | `opacity 0→1` + `translate: 0 4px → 0` | `0.26s` / `--ease` | 专用块（4955）：`animation:none` |

观察到的重复：`pop-in` / `margin-in` / `unfold` / `notice-in` / `step-in` 是同一个「淡入 + 小幅位移」，
却给了 5 个关键帧、4 种时长（0.12 / 0.18 / 0.24 / 0.26s）和 5 种位移（-2px、-4px、-6px、4px、14px）；
`spinner-turn`(0.8s) 与 `spin`(0.9s) 是两个转速不同的转圈。

### 1.5 「减少动态效果」现在的表现

| 位置 | 做法 |
|---|---|
| `styles.css:4149-4157` | **全局兜底**：`*` 的 `animation-duration` 与 `transition-duration` 一律 `0.01ms !important`，`animation-iteration-count: 1 !important`。效果是「全部瞬时完成」，不是「退化为淡入淡出」 |
| `styles.css:988` | `.msg.is-jump`：关掉 keyframes，改成静态底色 + `background` 过渡 |
| `styles.css:2570` | `.jump-wash-layer`：`transition: none` |
| `styles.css:2807` | `.spinner-arc`：`animation: none`（弧线静止） |
| `styles.css:4955` | 图示 `[data-current]`：`animation: none` |
| `styles.css:5004` | 正文 SVG 里的 `<animate>` / `<animateTransform>`：`display: none` |
| `styles.css:6594` | `.note-format` 行与色板：`animation: none`；色点不放大 |
| `styles.css:7324` | `.pdf-jump-wash`：`transition: none` |
| `styles.css:7330` | 格式浮层再声明一次 |
| `JumpRail.tsx:24` | `matchMedia` 判 reduce → 滚动的 `behavior` 从 `smooth` 换成 `auto` |
| `jumpWash.ts:23` | reduce 时 `{ hold: 2000, fade: 0 }`（静止 2 秒后移除） |
| `Message.tsx:384` | reduce 时过程预览不滑动、不变高度，直接落位 |
| `PdfView.tsx:558` | reduce 时 wash 不做淡出 |
| `store/threads.ts:216` | reduce 时 `scrollIntoView` 用 `auto` |
| **未覆盖** | `Markdown.tsx:270` 正文锚点链接的 `scrollIntoView({ behavior: 'smooth' })` 没读 reduce；`FileView`、`RailBrowser`、`QuickOpen` 的 `block:'nearest'` 滚动本身是瞬时的，不受影响 |

要点：现在的 reduce 语义是「全部瞬变」，**不是**规范要求的「淡入淡出」。所以位移、缩放、高度这几种过渡在
reduce 下不是变慢，而是直接消失；`jump-wash` 是唯一一处改成「静止保持」的。

---

## 二、逐条清单

字段说明：**动效**列以 `无` 开头的即「屏幕上变化了，但没有任何过渡或关键帧」；行号均指
`src/renderer/src/styles.css`（另有标注的除外）。频率：高＝每次操作/每帧都会触发，中＝一次会话里数次，
低＝偶尔。

### 2.1 全局

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 1 | 主题切换（外观 / 跟随系统） | 点击分页里的分段按钮，或系统主题变化 | 整页所有颜色令牌换值 | 无专门动效；**副作用**：88 条 `transition` 声明里有 66 条带 `background`/`color`，它们会各自动 0.14s 变色；而纸面（`body`、`.page`、`.rail`、`.margin` 的 `background`）没有过渡，于是「底色瞬切、控件渐切」 | 不适用（不是出现/消失） | 全局 0.01ms，颜色直接换 | 低 |
| 2 | 启动：`正在打开笔记…` → 界面 | 数据到达（boot 完成） | 整窗替换 | 无 | 无（直接卸载） | 同左 | 低 |
| 3 | 窗口尺寸变化 / 输入框变高 | resize、流式、打字 | 中栏重排、笔记启动按钮跟着 `bottom` 走、`.stats-line` 重排 | 无（布局直改）；启动按钮的 `bottom` 没有 transition | 不适用 | 同左 | 高 |
| 4 | 悬停名字提示（`HoverNames`） | 悬停/聚焦 500ms 后（`HoverNames.tsx:22` DELAY=500） | 控件旁出现一小条墨色名字 | `animation: name-tip-in var(--fast) var(--ease)`，0.14s，只有 `opacity 0→1`（446 / 449） | **无**：指针移开、Esc、滚动、失焦、按下时 `setTip(null)` 直接卸载 | 全局 0.01ms（等于瞬现） | 高 |

### 2.2 左栏（`Rail.tsx`）

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 5 | 收起 / 展开左栏 | 点 `rail-fold`、或页面左上的 `rail-unfold`、或在设置里以外的地方 | 整列 220px 向左滑出并淡出（`margin-left: -220px` + `opacity: 0` + `visibility: hidden` + `pointer-events: none`），中栏同时变宽 | `transition: margin-left var(--slow) var(--ease), opacity var(--fast) var(--ease), visibility 0s linear`（488）；折叠态把 `visibility` 的延迟推到 `var(--slow)`（498-499） | **有**（`visibility` 延迟 0.24s 后才摘掉可交互性） | 全局把时长压到 0.01ms，滑动变瞬移；`visibility` 的**延迟**不被覆盖，仍等 0.24s | 中 |
| 6 | 折叠后左上角的展开按钮出现 | 状态变化（`!rail`） | 页面左上角出现一个 26px 按钮 | `animation: unfold var(--slow) var(--ease)`，0.24s，淡入 + `translateX(-4px)→0`（541 / 554） | **无**（React 卸载即消失，没有反向） | 全局 0.01ms | 中 |
| 7 | 顶部按钮悬停（收起 / 新对话 / 打开文件夹 / 设置） | 悬停 | 底色 `--fill-hover`、墨色加深一档 | `transition: background/color var(--fast) var(--ease)`（519、586、746、854、872） | 不适用 | 全局 0.01ms | 高 |
| 8 | 对话行悬停 + 行内删除按钮浮现 | 悬停 / 键盘聚焦 | 行底色上一档；右侧垃圾桶从透明变实 | 行：`transition: background var(--fast)`（772，`opacity` 0→1 同时过渡，`--fast`，831） | 不适用 | 全局 0.01ms | 高 |
| 9 | 「对话」分组折叠 / 展开 | 点 `rail-label-toggle` | 整组对话行一起出现 / 消失；箭头转 180° | **只有箭头动**：`.rail-chevron { transition: transform var(--fast) }` + `[aria-expanded='true']` 转 180°（623-626）；行本身 `chatsOpen && ...` 直接挂载/卸载，**没有高度、位移或淡入** | **无**（行直接消失，下方内容瞬移） | 箭头 0.01ms；行本来瞬变 | 中 |
| 10 | 「项目」分组折叠 / 展开（含每个项目） | 点 `rail-label-toggle`、项目名（非当前项目的）、行尾箭头 | 同上，箭头 `is-open` 时转 180° | 同 #9（623） | **无** | 同上 | 中 |
| 11 | 项目行悬停 + 行内「新对话 / 移除」按钮浮现 | 悬停 | 行底色上一档；两个按钮从透明变实 | **行背景瞬变**：`.rail-project-row:hover { background: var(--fill-hover) }` 没有 transition（654-656），而同栏的 `.rail-item` 有（772）；两个按钮本身有过渡，因为它们在 DOM 里同时戴着 `.rail-del`，从那里继承了 `opacity` 的 0.14s（820-831、5013-5020） | 不适用 | 全局 0.01ms | 高 |
| 12 | 切换当前对话（点另一行） | 点击 | 高亮底色从一行跳到另一行；中栏整块换内容 | 底色 `transition: background var(--fast)`（772）；中栏换内容**无任何过渡** | 不适用 | 0.01ms | 高 |
| 13 | 新建对话 | 点 `＋`（或项目行的 `＋`） | 列表顶部插入一行，中栏清空 | **无**（行直接插入，其余行瞬移） | 无 | 同左 | 中 |
| 14 | 删除对话 | 点垃圾桶（非空对话先弹确认框） | 一行消失，下面的行瞬移上移 | **无** | 无 | 同左 | 中 |
| 15 | 行内「正在生成」转圈出现 / 消失 | 数据（run 开始/结束）；折叠的项目行也会戴一个 | 标题右下角 / 项目行里多一个 12px 环 | `animation: spinner-turn 0.8s linear infinite`（2797）；轨道 `.spinner-track` 静止 | **无**（run 结束即卸载） | `animation: none`，只剩静止的弧（2807） | 高（流式全程可见） |

### 2.3 左栏文件浮层（`RailBrowser.tsx` → `.browser`）

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 16 | 打开 / 关闭项目文件浮层 | 点项目名（同一按钮再点关闭）、按 Esc、点别处 | 左栏右侧弹出 320px 面板（`place()` 算出 top） | `animation: pop-in 0.12s var(--ease)`：淡入 + `translateY(-2px)→0`（6820-6837） | **无**（关闭即卸载，没有反向；同一入口两次点击会出现「有入场、无退场」的不对称） | 全局 0.01ms | 中 |
| 17 | 行悬停 / 键盘高亮 | 悬停、↑↓ | 一行底色 `--fill-hover` | `transition: background var(--fast)`（6765，`.doc-row`） | 不适用 | 0.01ms | 高 |
| 18 | 进入子目录 / 返回上级 / 输入搜索词 | 点击、Backspace、输入 | 列表整块换内容（行数、行文字全变） | **无**（没有 crossfade，也没有横向位移；按下 `:active` 才有 `--fill-active`，也带 0.14s） | 不适用 | 同左 | 高 |
| 19 | 窗口 resize 时浮层跟随 | resize | 面板重算 `top`，位置瞬变 | **无** | 不适用 | 同左 | 低 |

### 2.4 中栏（`Conversation.tsx` / `Thread.tsx` / `Message.tsx` / `JumpRail.tsx`）

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 20 | 切换对话 | 点左栏另一行 | 标题、整条 thread、composer、stats 全换 | **无**（没有淡入、没有位移；scroll 位置由 `useLayoutEffect` 在首帧前排好，所以不会看到「先顶部再跳」） | 不适用 | 同左 | 高 |
| 21 | 页面标题出现 / 消失 | 数据（`blank` 由真变假） | 标题行出现，正文区域高度变化 | **无** | 无 | 同左 | 中 |
| 22 | 新消息出现（自己发送 / 模型回答节点挂载） | 发送、流式首帧 | 列表底部插入一个问题气泡 / 一条答案 | **无**（没有淡入、没有从下往上） | 无 | 同左 | 高 |
| 23 | 流式输出 | 每个 token | 文字在一段里增长；末尾光标闪烁 | 只有光标：`animation: blink 1s steps(1) infinite`（2123 / 2127）。文字本身**无**逐字、无淡入；`.caret` 是 2px 竖条，`--accent` 色 | 光标随 `streaming` 结束卸载，无退场 | 全局 0.01ms + 1 次 → 光标静止但可见 | 高（每帧） |
| 24 | 流式时尾部跟随 / 停流后高度重估 | ResizeObserver 回调、`content-visibility` 换真实高度 | 滚动位置逐帧贴底；长对话里滚过屏幕的消息被 `content-visibility: auto` 跳过、回来时用估计高度替代真实高度再纠正 | 滚动是 `scroller.scrollTop = scroller.scrollHeight` 直接赋值（`Thread.tsx` `pin`），**无平滑**；恢复位置后最多 120 帧（`SETTLE_FRAMES`）逐帧纠正 | 不适用 | 同左（本来就无动效） | 高 |
| 25 | 思考过程展开 / 收起 | 点 `think-toggle`，或 `live` 状态自己变（思考中展开、回答开始折叠） | `.think-body` 出现 / 消失，正文区域高度跳变；箭头从 −90° 转到 0° | 箭头 `transition: transform var(--fast)`（2159）；正文**无**高度或淡入 | **无**（正文直接卸载，下方内容瞬移；箭头也没有反向，只是过渡回一个旋转值） | 箭头 0.01ms；正文本来瞬变 | 高（每个回答一次以上） |
| 26 | 过程折叠展开 / 收起 | 点 `process-toggle` | `.process-body` 展开（可含多段思考、工具行、叙述），高度一次跳到位；箭头旋转 | 箭头 `transition: transform var(--fast)`（2212）；body **无** | **无** | 箭头 0.01ms | 高 |
| 27 | 过程预览三行：新步骤滚入、旧步骤滚出 | 数据（每个工具调用/思考段） | 三行窗口里最新一行从底部滚入，最旧一行上移淡出后被移除，窗口高度随之变化 | **唯一一处 JS 驱动的 WAAPI**（`Message.tsx:321-397`）：`track.animate(translateY(offset→0))` + `frame.animate(height)`，duration 读 `--slow`（0.24s）、easing 读 `--ease`；CSS 侧：`.process-steps` 的 `grid-template-rows: 0fr↔1fr` 过渡（2271-2278，`var(--fast)`）、`.process-step` 的 `opacity` 过渡（`var(--slow)`，2304）+ 入场 `animation: process-step-in var(--slow) backwards`（2306 / 2318） | **有**：滚出的行留在 DOM 里（`is-leaving`），`opacity → 0` 过渡完再移除；被新一步打断的滑动从当前位置续上（`getAnimations().cancel()` 后重新起） | `matchMedia` 读到 reduce → 不滑动、不变高度，直接 `settle()`（`Message.tsx:384`）；CSS 的过渡被全局 0.01ms 覆盖 | 高（流式时几秒一行） |
| 28 | 过程头部的脉冲点 | 流式 | 一个 5px 圆点呼吸 | `animation: process-pulse 1.4s var(--ease) infinite`（2242 / 2263） | 无（随 `live` 一起卸载） | 全局 0.01ms + 1 次 → 静止 | 高（流式全程） |
| 29 | 单个工具行展开 / 收起 | 点行 | `.tool-out`（输出 / 差异预览）出现或消失 | **无** | 无 | 同左 | 中 |
| 30 | 工具行右侧状态字（执行中 / 完成 / 失败）显隐 | 悬停该行 | `opacity 0 → 0.9` | `transition: opacity var(--fast)`（1245） | 不适用 | 0.01ms | 高 |
| 31 | 工具运行组（一次 ReAct 的多次调用）展开 | 点 `tool-run-head` | `.tool-run-list` 整块出现 | **无**（头部只有 `background` 的悬停过渡，1140-1155 里没有 transition） | 无 | 同左 | 中 |
| 32 | 代码块复制反馈 | 点 `.code-copy` | 图标 `copy` → `check`，`aria-label`/tooltip 变「已复制」，1.4s 后换回 | **无过渡**（图标是同一按钮的 children 被替换）；按钮本身只有 hover 的 `background/color` 0.14s（2385-2397） | 无（1.4s 后由 `setTimeout` 换回，也是瞬变） | 同左 | 高 |
| 33 | 分支 chip（`ForkChips`）出现 | 数据（多了一条分支） | 回答下面多一行朱色描边 chip | **无**（`.fork-list` 直接挂载；chip 本身只有 hover 的 `border-color/color/background` 0.14s，1767-1782） | 无 | 同左 | 中 |
| 34 | 选中一段回答后的「分支 / 存入笔记」双按钮 | 选中文字（`selection.ts`） | 选区末端浮出一行两个 chip（`position: fixed`） | `animation: pop-in 0.12s var(--ease)`（`fork-pick` 1422、`pick-acts` 1439） | **无**（`releasePick()` + `setPicked(null)` 直接卸载） | 全局 0.01ms | 高 |
| 35 | 回答下方动作行（复制 / 存笔记 / 重试 / 分支）悬停显隐 | 悬停该消息、键盘进入 | 一组图标从透明变实；分支图标从 0.45 到 0.9 并转朱色 | `.msg-ask .msg-acts` 的 `opacity` 过渡（1125）、`.fork-glyph` 的 `opacity/color` 过渡（1744），均 `var(--fast)` | 不适用 | 0.01ms | 高 |
| 36 | 跳转强调：从笔记链接跳到某条回答 | 点笔记里的链接（`store/threads.ts:222`） | 那条消息整块铺 `--jump-wash` 底色，然后消失；同时 `scrollIntoView({behavior:'smooth'})` 居中 | `animation: jump-mark var(--slow) var(--ease) 1`（977-983）——底色淡出只用 **0.24s**，而类名是 **2s**（`timing.total`）后才移除，即底色在 0.24s 内就没了、之后 1.76s 无视觉；滚动用浏览器原生平滑 | 有（keyframes 播完即透明；类名稍后摘掉） | `animation: none` + 静态 `--jump-wash` + `background` 过渡（988-994），滚动 `auto` | 中 |
| 37 | 跳转栏 tick 的当前条 | 滚动 | 一条 2px 短线变成 16px 宽、颜色加深 | `transition: width/background var(--fast)`（4215-4230） | 不适用 | 0.01ms | 高（滚动中） |
| 38 | 跳转栏悬停 / 聚焦卡片 | 悬停 tick 或 Tab 到它 | 右侧浮出 250px 卡片（标题 + 3 行摘要） | **无**（`.jump-card` 4240-4262 没有 animation） | **无** | 同左 | 中 |
| 39 | 点跳转栏跳到某一轮 | 点击 | 滚动到那一轮；离线时还会逐帧修正落点 | `scroller.scrollTo({behavior: 'smooth'})`（`JumpRail.tsx:154`）；修正时短距离再 `smooth`（≤3 次），长距离直接赋值（196-198） | 不适用 | `behavior: 'auto'` | 中 |
| 40 | 正文内锚点链接（`href="#id"`） | 点击 | 滚到图上某个 id | `scrollIntoView({ behavior: 'smooth', block: 'center' })`（`Markdown.tsx:270`） | 不适用 | **未读 reduce**（本清单里唯一一处漏判的平滑滚动） | 低 |
| 41 | 空对话 / 新对话首帧 | 数据（thread 为空） | 什么都不渲染（只有 composer） | 无 | 不适用 | 同左 | 中 |

> 补充事实：中栏**没有**「滚动到底」按钮（全仓库 grep 无此控件）；滚动条全局隐藏（`styles.css:344-350`）。

### 2.5 右栏（`Margin.tsx`）

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 42 | 打开分支面板 / 从文件页打开对话层 | 选中文字开分支、点 `fork-chip`、点文件里的批注、点页眉「对话」 | 右侧出现一列（默认 430px，`flex: 0 0 auto`），中栏同时被挤窄 | `animation: margin-in var(--slow) var(--ease)`，0.24s，淡入 + `translateX(14px)→0`（3450-3466）。**宽度本身不是动画的**：面板一次占位，中栏瞬移 | **无**（关闭时整列卸载） | 全局 0.01ms | 中 |
| 43 | 关闭分支面板 / 关闭对话层 | 点 ✕（`focus(null)` 或 `setConvoOpen(false)`） | 整列消失，中栏瞬间变宽 | **无** | 无 | 同左 | 中 |
| 44 | 拖动栏宽（`.margin-grip`） | pointerdown + move | 面板宽跟随指针，中栏重排；grip 的 2px 线变强调色 | 宽度直写（`setWidth`），**无 transition**；grip 的 `::after` `background` 过渡 0.14s（3483-3494） | 不适用 | 同左 | 高（拖动中） |
| 45 | 分支列表浮层（`.thread-tree`）开关 | 点 `tree-btn`（徽标数字变朱色）、点别处、Esc | 面板头部下方浮出列表（含缩进辅助线） | **无**（`styles.css:4325-4338` 没有 animation；对照：其它浮层都有 `pop-in`） | **无** | 同左 | 中 |
| 46 | 分支列表行悬停 / 当前行 | 悬停、↑↓ | 底色 `--fill-hover` / `--margin-raise` | **无 transition**（4375-4400）→ 瞬变 | 不适用 | 同左 | 高 |
| 47 | 分支列表行内删除按钮浮现 | 悬停 / 聚焦 | 垃圾桶从透明变实 | `transition: opacity/background var(--fast)`（4348-4362） | 不适用 | 0.01ms | 高 |
| 48 | 面包屑切换层级 | 点上一层 crumb | 面板整块换内容：面包屑、引用、继承条、thread | **无**（`button.crumb:hover` 连 transition 都没有，3549-3553） | 不适用 | 同左 | 中 |
| 49 | 分支切换 | 点 `fork-chip`、列表行、面包屑 | 面板里换一条 thread（同宽同位，内容全换） | **无** | 不适用 | 同左 | 高 |
| 50 | 「继承 N 条」展开 / 收起 | 点 `inherit-bar` | `.inherit-list` 出现 / 消失 | **无**（条本身只有 `border-color/color` 的 hover 过渡 0.14s，3619-3633） | **无** | 同左 | 中 |
| 51 | 分支的原文行（路径 + 行号 + 「原文已改动」）出现 | 数据 / 切换分支 | 引用块上方多一行 mono 小字 | **无**；hover 变墨色有 `transition: color var(--fast)`（1703-1718） | 无 | 0.01ms | 低 |

### 2.6 选择浮层（分支 / 引用 / 存入笔记）

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 52 | 在文件里选中一段文字 → 「引用」chip | 选中（`FileView` `watchSelection`） | 选区末端浮出一个朱色 `引用` chip | `animation: pop-in 0.12s var(--ease)`（复用 `.fork-pick`，1422） | **无**（`setPick(null)` 直接卸载） | 全局 0.01ms | 中 |
| 53 | chip 位置跟随选区变化 | 连续选中不同位置 | chip 换 `left/top` | **无**（`style` 直写，没有过渡，所以会跳） | 不适用 | 同左 | 中 |

### 2.7 输入框（`Composer.tsx` / `Select.tsx` / `ThinkSelect.tsx` / `attachmentView.tsx`）

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 54 | 模型 / 思考等级 / 权限模式下拉打开 | 点 chip、↓ | trigger 得到强调色描边（`field` 变体）+ 3px ring，箭头转 180°；浮层出现在按钮下方（或上方翻转） | trigger：`border-color/box-shadow` 0.14s（3294-3310）；箭头 `transform` 0.14s（3324）；`.select-pop`：`animation: pop-in 0.12s`（3333-3347）。**注意浮层锚点是用 JS 算好的 left/top/bottom，入场动画只有 −2px 位移，没有从按钮展开的 origin 缩放** | 见 #55 | 全局 0.01ms | 高 |
| 55 | 下拉关闭（选中、点别处、Esc、滚动出去） | 同上 | 浮层消失 | **无**（直接卸载） | 无 | 同左 | 高 |
| 56 | 下拉内键盘 / 悬停移动高亮行 | ↑↓、`pointerenter` | 一行变成 `--accent-wash` 底 + 强调墨色，右侧勾选标记出现 | **无 transition**（`.select-option`，3371-3415）→ 瞬变 | 不适用 | 同左 | 高 |
| 57 | 下拉筛选输入 | 输入 | 行增减 | **无** | 不适用 | 同左 | 高 |
| 58 | 附件加入（拖入 / 粘贴 / 回形针） | 拖放、⌘V、点回形针 | `.attach-tray` 出现在文字上方，每项一个 56px 方块 / 条；未读的戴转圈，读完后同一节点换成缩略图或文件名 | **无入场**（tray 直接挂载）；读取中的 Spinner 用 `spinner-turn 0.8s` | 见 #60 | 同左 | 中 |
| 59 | 附件读取完成：占位换成真身 | 数据（`prepareFile` 完成） | 同一格里内容替换（转圈 → 缩略图） | **无**（key 不变，节点复用，只有 children 换） | 不适用 | 同左 | 中 |
| 60 | 附件移除 | 点角上 `×` | 那一项消失，后面的项瞬移补位 | **无** | 无 | 同左 | 中 |
| 61 | 附件被当前模型拒收（muted） | 数据（`attachmentGate`） | 那一项降到 `opacity: 0.42` | **无 transition**（2898-2900） | 不适用 | 同左 | 低 |
| 62 | 拖放高亮 | 拖文件经过输入框 / 对话区 | `.composer-box` 底色深一档、投影加重；`.pane-frame` 加一层 2.5% 墨色 | `transition: box-shadow/background var(--fast)`（2625-2636）；`.pane-frame` 的 `background` 0.14s（4165-4173） | 不适用（拖出即复原，同一过渡反向） | 0.01ms | 高（拖动中） |
| 63 | 发送按钮 ↔ 停止按钮 | 流式开始 / 结束 | `.send`（实心强调色圆盘）换成 `.send-stop`（危险色 wash），是两个不同元素；文本为空或附件未读完时禁用，圆盘变成 15% 强调色淡盘 | **无**（DOM 替换，没有形变/颜色过渡；`.send` 只有 hover/active 的 `background` 0.14s，3179-3213） | 无 | 同左 | 高 |
| 64 | 输入框随内容增高 | 打字换行、恢复草稿、发送后清空 | `textarea` 高度一次跳到 `min(scrollHeight, 220px)` | **无**（`Composer.tsx` `grow()` 直写 `style.height`） | 不适用 | 同左 | 高 |
| 65 | 输入框聚焦 | 聚焦 | 外面那层 `.composer-box` 投影加深 | `transition: box-shadow/background var(--fast)`（2625） | 不适用 | 0.01ms | 高 |
| 66 | 引用卡加入 / 移除（`.quote-tray`） | 从文件引用、点 `×` | 输入框上方多一张 / 少一张卡 | **无**（加入时直接插入，删除时直接卸载；卡本身只有 hover 底色的 0.14s，1527-1535） | **无** | 0.01ms（仅 hover 底色） | 中 |
| 67 | 引用卡展开 / 收起 | 点卡片 | `.quote-body` 出现，单行摘要消失，卡片高度跳变 | **无**（`is-open` 只改 `margin-bottom`，1574-1576） | **无** | 同左 | 中 |
| 68 | 引用卡上路径 hover | 悬停路径 | 变强调墨色 + 下划线 | **无 transition**（1613-1618） | 不适用 | 同左 | 低 |
| 69 | 图片预览（`AttachmentViewer`）打开 / 关闭 | 点缩略图、点背景、Esc | 整窗一层 88% 纸色 + 居中大图 + 关闭 / 上一张 / 下一张圆钮 | **无**（`.attach-viewer` 3001-3012 没有 animation） | **无** | 同左 | 中 |
| 70 | 预览里 ←/→ 换张 | 按方向键、点箭头、点图片 | `<img>` 的 `src` 换 → 旧图消失，新图从空白到绘制完成 | **无**（没有 crossfade） | 无 | 同左 | 中 |
| 71 | 输入框下的统计行（`StatsLine`） | 流式时每 250ms（`LIVE_TICK_MS`） | 数字变、上下文圆环的 `strokeDasharray` 变 | **无**（SVG 属性直写，`styles.css` 里 `.stats-*` 没有任何 transition） | 不适用 | 同左 | 高（流式全程） |

### 2.8 笔记（`Notebook.tsx` / `NoteEditor.tsx` / `NoteFormatBar.tsx`）

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 72 | 笔记启动按钮的开 / 关状态 | 打开 / 收起面板 | 按钮墨色加深、投影加深 | `transition: color/box-shadow var(--fast)`（5840-5869） | 不适用 | 0.01ms | 高 |
| 73 | 拖动启动按钮 | 按住拖动 | 按钮跟着指针走；按住时投影换成 `--shadow-pop` | 位置直写（`style.left/top`），**无过渡**；`.is-dragging` 明确 `transition: none`（5865） | 不适用 | 同左 | 中 |
| 74 | 笔记面板打开 / 收起 | 点启动按钮、⌘J | 面板从**右下角**（`transform-origin: 100% 100%`）淡入并 `translateY(8px) scale(0.96) → 无变换` | `transition: opacity var(--slow) var(--ease), transform var(--slow) var(--ease), visibility 0s linear var(--slow)`（5871-5892）；打开态 `visibility` 延迟 0（5894-5901） | **有**：面板一直挂载（笔记内容不丢），收起时反向过渡 0.24s，`visibility` 延迟 0.24s 后隐藏 | 全局把时长压到 0.01ms（瞬现/瞬隐）；`visibility` 的延迟不被覆盖 | 中 |
| 75 | 拖动面板 / 八边缩放 | 拖标题栏、拖 8 个边角 | 面板 `left/top/width/height` 跟指针；按住时投影收紧 | 几何直写，**无过渡**；`.is-dragging` 的 `box-shadow` 过渡 0.14s（5903-5912） | 不适用 | 同左 | 中 |
| 76 | 面板里「列表 ↔ 编辑」切换 | 点一行、点返回 | `.note-list` 与编辑器互换 | **无** | 不适用 | 同左 | 中 |
| 77 | 笔记范围切换（本对话 / 全部） | 点分段 | 选中项底色 `--fill-active`、字重 500 | `transition: background/color var(--fast)`（6024-6037） | 不适用 | 0.01ms | 中 |
| 78 | 笔记列表行悬停 | 悬停 | 行底色上一档 | `transition: background var(--fast)`（6142-6155） | 不适用 | 0.01ms | 高 |
| 79 | 笔记搜索过滤 | 输入 | 行增减 | **无** | 不适用 | 同左 | 高 |
| 80 | 自动保存失败提示出现 / 消失 | 数据 | 面板底部浮出一条危险色提示（绝对定位，正文不动） | **无**（6226-6246） | **无** | 同左 | 低 |
| 81 | 格式浮层出现 | 在笔记里选中文字 | 选区旁浮出高亮 / 字色按钮行 | `animation: pop-in 0.12s var(--ease)`（`note-format-row`，6554-6573） | **无** | 专用块（6594）：`animation: none` | 高 |
| 82 | 格式浮层里色板展开 / 收起 | 点「更多颜色」 | 按钮行下方（或上方）多一块 4px 圆点面板，位置由 `formatPlacement.ts` 算 | `animation: pop-in 0.12s`（6575-6589） | **无** | 同块：`animation: none` | 中 |
| 83 | 色点悬停 | 悬停 | 圆点放大到 1.12 倍；当前颜色保持一圈墨环 | `transition: box-shadow/transform var(--fast)`（6682-6694） | 不适用 | 专用块：`transform: none` | 高 |
| 84 | 应用高亮 / 文字色 | 点色点 | 编辑器里的选区被包上 mark | **无**（CodeMirror 重绘） | 不适用 | 同左 | 中 |

### 2.9 文件查看（`FileView.tsx` / `PdfView.tsx` / `ImageView.tsx`）

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 85 | 打开文件 | 点路径、点浮层行、点引用 | 中栏从对话换成文件页（页眉两行 + 一张纸） | **无**（`.page-head`/`.file-sheet` 都没有动画，整块替换） | 不适用 | 同左 | 高 |
| 86 | 关闭文件 | 点 ✕、Esc | 换回对话或空页 | **无** | 无 | 同左 | 高 |
| 87 | 切换文件（页眉 ←/→、⌘[ ⌘]、触控板左右滑） | 点击 / 快捷键 / swipe | 页眉的文字、纸张内容全换；没有可退可进时按钮只是变暗（`opacity .35`） | **无**（内容替换没有过渡；按钮 hover 的 `background/color` 0.14s，7023-7037） | 不适用 | 0.01ms（仅按钮） | 高 |
| 88 | 内容读取中 → 就绪 | 数据（`ensureDoc`） | 空白 → 纸张出现 | **无**（没有骨架屏，也没有淡入） | 不适用 | 同左 | 中 |
| 89 | 文本 / 代码里跳到引用片段 | 点引用卡、从笔记跳转 | 目标段落铺 `--jump-wash`，约 1.2s 后淡出，同时滚动居中 | 两层：CSS Custom Highlight 给了无过渡的底色；淡出走一个绝对定位 overlay，`transition: opacity 0.8s linear`（2551-2574）。时长由 `jumpWash.ts` 的 `jumpTiming()` 定：hold 1200ms + fade 800ms | **有**（overlay 淡出后移除） | `jumpTiming` 返回 `{hold:2000, fade:0}` → 静止 2 秒后直接移除；CSS `transition: none` | 中 |
| 90 | PDF 页跳转 same wash | 点 PDF 里的引用 | 页面上盖一层 `--jump-wash`（整页或若干矩形），淡出 | `.pdf-jump-wash` 的 `transition: opacity 0.8s linear`（7300-7318）；时长同样取自 `jumpTiming()` | **有** | `transition: none` | 中 |
| 91 | PDF 翻页 | 滚动、点页码输入框输页号 | 栈直接滚到目标页 | **无**（`view.scrollTop = ...` 直接赋值，`PdfView.tsx:443-460`） | 不适用 | 同左 | 高 |
| 92 | PDF / 图片缩放 | `＋`/`−`、⌘= / ⌘- / ⌘0、捏合（ctrl+wheel） | 页宽 = fit × zoom 重排，滚动位置按锚点保持 | **无过渡**：PDF 捏合时用 `element.style.transform = scale()` **逐事件跟手**，松手 `PINCH_SETTLE` 后清掉 transform 并提交新宽度（从缩放后的视觉尺寸瞬间变成重排后的真实宽度，中间没有过渡）；图片没有 transform 预览，直接逐事件改宽度。`.pdf-page`/`.file-image` 无 transition | 不适用 | 同左（本来就没有过渡） | 高 |
| 93 | 页码文字 ↔ 页码输入框 | 点页码 | 文本换成 `<input>`，宽度变化 | **无** | 无 | 同左 | 中 |
| 94 | 文件缺失 / 读取失败 | 数据 | 纸张位置出现一行危险色文字 | **无** | 不适用 | 同左 | 低 |

### 2.10 设置（`Settings.tsx` / `settings/**`）

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 95 | 打开设置 | 点左下「设置」、「配置模型」、「设置档位」等 | 全屏 scrim（30% 暗）+ 900×700 面板 | **无**（`.scrim` 与 `.sheet` 都没有 animation；首次打开时懒加载 chunk 未到，`Suspense fallback={null}` 什么都不显示） | 见 #96 | 同左 | 中 |
| 96 | 关闭设置 | ✕、点背景、Esc | 面板消失 | **无** | 无（直接卸载） | 同左 | 中 |
| 97 | 设置分页切换 | 点左导航 | 右栏内容整块替换（`key={page}` 强制重建），滚动位置回顶 | **无**（没有淡入、没有位移） | 不适用 | 同左 | 高 |
| 98 | 导航项高亮 | 悬停 / 当前页 | 底色 `--fill-hover` / `--fill-active` | `transition: background/color var(--fast)`（3735-3781） | 不适用 | 0.01ms | 高 |
| 99 | 折叠项（`Fold`）展开 / 收起 | 点 `fold-head` | `fold-body` 出现 / 消失；箭头转 180° | 只有箭头：`transition: transform var(--fast)`（5175-5182）；body **无** | **无** | 箭头 0.01ms | 中 |
| 100 | 开关（`Switch`） | 点击 | 轨道底色变强调色，圆钮平移 16px | `background` 0.14s（5307-5317）+ `transform` 0.14s（5317-5330） | 不适用（反向同过渡） | 0.01ms | 高 |
| 101 | 分段选择（外观 / 字体） | 点击 | 选中项底色 `--fill-active` + 字重 500 | `transition: background/color var(--fast)`（3860-3879）；**没有滑动指示块**，选中态是瞬切 | 不适用 | 0.01ms | 高 |
| 102 | 用量统计范围切换 | 点 `range-btn` | 按钮底色变，下面整页图表数据全换 | 按钮 0.14s（5485-5500）；图表**无**任何过渡 | 不适用 | 0.01ms | 中 |
| 103 | 图表 tooltip（`chart-tip`） | 悬停 / 移动指针 | 卡片出现，位置随指针 `left/top` 直写 | **无**（5649-5666 没有 animation/transition） | **无** | 同左 | 高 |
| 104 | 条形图填充（`hbar-fill`） | 数据 | `width` 按比例设置 | **无 transition**（5744-5749） | 不适用 | 同左 | 低 |
| 105 | 从输入框跳到某个 provider 行 | 点「设置档位」 | 设置打开 → 该折叠项展开 → `scrollIntoView({block:'center'})`（`Providers.tsx:70`） | **无平滑**（默认 `auto`，瞬时跳），展开本身也没有高度动画 | 不适用 | 同左 | 低 |
| 106 | 字号 / 行距 / 栏宽改变 | 点下拉 | 正文全部按新度量重排（`--reader-scale`、`--reader-leading`、`--col` 变量直改） | **无**（字号、行高、栏宽都没有过渡，正文瞬变） | 不适用 | 同左 | 低 |

### 2.11 对话框

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 107 | 确认框（`Confirm`）出现 | `askConfirm()`：删对话、删项目、删分支、清空数据 | 全屏 scrim + 380px 卡片 | `animation: pop-in 0.12s var(--ease)`（5030-5040）；scrim 本身**无** | **无**（`settle()` 后直接卸载） | 全局 0.01ms | 中 |
| 108 | 快速打开（⌘P）打开 / 关闭 | 快捷键、Esc、点背景 | 顶部 12vh 处一层 scrim + 560px 面板；行高亮随 ↑↓ 变 | `.quick` 的 `animation: pop-in 0.12s`（6904-6917）；scrim **无**；`.quick-row` 无 transition（6929-6941） | **无** | 全局 0.01ms | 中 |

### 2.12 提示与错误

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 109 | Notice 出现 | 数据（`notify()`） | 窗口顶部居中一行纸面（错误用危险 wash） | `animation: notice-in 0.18s var(--ease)`，淡入 + `translate(-50%,-6px)→(-50%,0)`（4034-4058 / 4142） | 见 #110 | 全局 0.01ms | 高 |
| 110 | Notice 消失（自动到点、点击、Esc、✕） | 定时器（state 2500ms / error 6000ms / 带动作 12000ms）、点击 | 一行消失 | **无退场动画**（`dismissNotice` 清 state 即卸载）；入场动画与 2.5s 的生命周期长度不匹配 | 无 | 同左 | 高 |
| 111 | Notice 详情展开 / 收起 | 点「详情」 | 多出一块可复制的 mono 文本 | **无** | 无 | 同左 | 中 |
| 112 | 错误块出现（`msg-error`、`doc-error`、`file-error`、`note-error`、`boot-failed`） | 数据 | 危险 wash 的一块提示插入版面 | **无**（都是直接插入，`opacity` 都不给） | 无 | 同左 | 中 |
| 113 | 复制反馈（`CopyTextButton`、文件页眉「复制」） | 点击 | 文字 / 图标变「已复制」，1.4s 后换回 | **无过渡**（同一个按钮换 label 与 icon） | 无 | 同左 | 中 |

### 2.13 图与图示

| # | 交互 | 触发 | 屏幕变化 | 现有动效 | 退场 | 减少动态 | 频率 |
|---|---|---|---|---|---|---|---|
| 114 | 图示 `steps` 翻页 | 点箭头 | 同一格里的内容换一步（所有步叠在同一个 grid cell，容器高度取最高一步，所以按钮不跳） | `animation: step-in 0.26s var(--ease)`，`opacity 0→1` + `translate: 0 4px → 0`（4678 / 4948） | **无**（旧步是 `visibility: hidden`，瞬隐） | 专用块（4955）：`animation: none` | 中 |
| 115 | 交互图示 iframe 就绪 | 数据（frame 报到自己的高度） | 从 `opacity: 0` 变成 1（此前是 150px 的空白框） | `transition: opacity 0.24s var(--ease)`（4961-4968），**时长是字面量 0.24s，不走 `--slow` 令牌** | **无**（卸载即消失） | 全局 0.01ms | 中 |
| 116 | 图示里模型写的 SMIL 动画 | 自动播放 | 图形自己在动 | 模型自己写的 `<animate>`/`<animateTransform>`，本仓库不管 | 不适用 | `display: none`（5004） | 低 |
| 117 | 正文 `data-link` 联动高亮（一段话和它的图同时点亮） | 悬停 / 聚焦其中之一 | 文字铺底 wash、SVG 描边加粗 | `transition: background/stroke-width var(--fast)`（1975） | 不适用（悬停结束即反向） | 0.01ms | 高 |

---

## 三、按类汇总

一行算一个交互。判定口径：

- 「有动效」= 该交互的屏幕变化上挂了 `transition`、`@keyframes` 或 JS 动画；
- 「完全没有动效」= 屏幕确实变了，但没有任何过渡（瞬变）；
- 「有出场没退场」= 出现时有过渡或关键帧，消失时元素直接卸载（或状态直接换回）。

| 区域 | 条目 | 有动效 | 完全没有动效 |
|---|---|---|---|
| 全局 | 4 | 1 | 3 |
| 左栏 | 11 | 9 | 2 |
| 左栏文件浮层 | 4 | 2 | 2 |
| 中栏 | 22 | 13 | 9 |
| 右栏 | 10 | 3 | 7 |
| 选择浮层 | 2 | 1 | 1 |
| 输入框 | 18 | 3 | 15 |
| 笔记 | 13 | 9 | 4 |
| 文件查看 | 10 | 2 | 8 |
| 设置 | 12 | 5 | 7 |
| 对话框 | 2 | 2 | 0 |
| 提示与错误 | 5 | 1 | 4 |
| 图与图示 | 4 | 4 | 0 |
| **合计** | **117** | **55** | **62** |

**完全没有动效的 62 条**（瞬变）：
#1 #2 #3 · #13 #14 · #18 #19 · #20 #21 #22 #29 #31 #32 #33 #38 #41 ·
#43 #45 #46 #48 #49 #50 #51 · #53 · #55 #56 #57 #58 #59 #60 #61 #63 #64 #66 #67 #68 #69 #70 #71 ·
#76 #79 #80 #84 · #85 #86 #87 #88 #91 #92 #93 #94 · #95 #96 #97 #103 #104 #105 #106 ·
#110 #111 #112 #113

**「有出场没退场」的 13 条**（入场有过渡/关键帧，消失直接卸载）：
#4 悬停名字 `name-tip-in`／#6 展开按钮 `unfold`／#16 文件浮层 `pop-in`／#34 选区双 chip `pop-in`／
#42 分支面板 `margin-in`／#52 引用 chip `pop-in`／#81 格式浮层 `pop-in`／#82 色板 `pop-in`／
#107 确认框 `pop-in`／#108 快速打开 `pop-in`／#109 Notice `notice-in`（消失见 #110）／
#114 图示翻页 `step-in`（旧步 `visibility:hidden` 瞬隐）／#115 图示 iframe 淡入。

（#25 思考正文、#45 分支列表、#69 图片预览这类「内容出现本身就没过渡」的不算在内，它们已在「完全没有动效」里。）

**有退场动画的只有 6 条**：#5 左栏收起（反向过渡 + `visibility` 延迟）、#27 过程预览滚出的行、
#36 `.msg.is-jump`（关键帧播完即透明）、#74 笔记面板收起（反向过渡）、#89 文本 jump-wash 淡出、#90 PDF jump-wash 淡出。

---

## 四、`experiments/style-tiles` 的弹簧求解与四个演示

文件：`experiments/style-tiles/tiles.js`（714 行）、`tiles.css`、`index.html`。**不参与产品构建**
（`electron.vite.config.ts` 只打包 `src/renderer`），是独立打开的静态页。

### 4.1 弹簧求解（`tiles.js:25-64`）

```js
function springProgress(visualDuration, bounce, samples = 64) {
  const zeta = 1 - Math.min(Math.max(bounce, 0), 0.5)   // bounce 0 → 临界阻尼，0.5 → 弹
  const omega = (2 * Math.PI) / visualDuration
  const span = visualDuration * (bounce > 0 ? 1.6 : 1.15)  // 弹的要多留出过冲的时间
  // 每个采样点解齐次方程：
  //   临界阻尼 x = (1 + ωt) e^(-ωt)
  //   欠阻尼   x = e^(-ζωt) (cos ωd t + (ζω/ωd) sin ωd t)
  // 进度 p = 1 - x；最后一个点强制置 1（否则停在 0.998，元素停在那儿会「抽一下」）
  return { points, duration: span }
}
```

| 函数 | 作用 |
|---|---|
| `springProgress(vd, bounce, samples=64)` | 闭式解阻尼振子 → `{t, p}` 采样点数组，`p` 从 0 到 1（含过冲） |
| `linearEasing(vd, bounce)` | 40 个采样点 → CSS `linear(0 0%, … 1 100%)` 字符串。**这是把弹簧塞进普通 CSS `transition`/`animation` 的唯一手段**，不需要 JS 逐帧 |
| `springFrames(vd, bounce, from, to)` | 同一组采样点 → WAAPI keyframes（每个 offset 带 `transform`/`opacity` 等插值值） |
| `PRESETS`（`tiles.js:74-78`） | `smooth {0.4, 0}`、`snappy {0.28, 0.15}`、`bouncy {0.36, 0.3}`，与文档里 SwiftUI 的三个预设一一对应 |

预设落到 CSS 变量的方式（`applyState()`，`tiles.js:104-118`）：

```js
--dur-fast = visualDuration * 0.45   // smooth: 0.18s
--dur-med  = visualDuration * 0.7    // smooth: 0.28s
--dur-slow = visualDuration          // smooth: 0.40s
--ease-out = --spring = linearEasing(visualDuration, bounce)
// 减少动态：三个时长全部 = 150ms，缓动 = ease-out
```

对照产品：产品的 `--fast/--slow` 是 0.14s/0.24s，样张的 smooth 是 0.18/0.28/0.40s——**样张整体更慢**；
样张有三档时长和一个弹簧变量，产品只有两档和一条贝塞尔。

### 4.2 四个演示的实现

| 演示 | DOM | 做法 | 减少动态 |
|---|---|---|---|
| **浮层**（`playPop`，`tiles.js:318-340`） | `.pop`（`transform-origin: 18% 0`） | 两段串联：① `opacity 0→1`，时长 `vd*0.7`，缓动 = `linearEasing()`（弹簧曲线作用在透明度上）② `springFrames` 出 `scale 0.94→1` 与 `opacity 0.4→1`，WAAPI `fill: both`，结束后 `cancel()`。**先淡入再形变**，不是同时 | 清掉 transform，只 `fade(0→1) 150ms` |
| **标签**（`selectTab`，`tiles.js:342-369`） | `.mini-tabs` 里一个绝对定位的 `.mini-pill` | 读旧 tab 与新 tab 的 `getBoundingClientRect()`，算 `dx`，把 pill 的 `width` 设成新 tab 宽，用 `springFrames` 把 `translateX(0→dx)` 播一遍（`duration: vd*1000`, `easing: linear`），`finished` 后把 `transform` 落成静态值；同时把 `.mini-pane` 从 `opacity 0.35→1` 淡入（`vd*500`） | 直接 `translateX(dx)`，pane 一次 150ms 淡入 |
| **列表增删**（`playList`，`tiles.js:377-428`） | `.mini-list`（`overflow: hidden`、行高 28px、`will-change: height, opacity`） | ① 删：最后一行 `height h→0` + `opacity 1→0` + `translateY(0→-4px)`，`fill: both`，`finished` 后 `remove()` 再 `cancel()` ② 增：新行先 `height 0 / opacity 0` 追加进去，再播 `height 0→28` + `opacity 0→1`，结束后把内联高度清空。**邻居的行是被 height 动画顶下去的**，没有单独的布局动画 | 只做「一行淡出 → 追加 → 一行淡入」，不碰 height，邻居不动 |
| **分支展开**（`playBranch`，`tiles.js:439-461`） | `.branch-card`（`transform-origin: 12% 0`） | 先量出 `full` 高度并写成固定值，然后播 `height 0→full` + `opacity 0→1` + `translateY(-6px)→0` + `scale(0.98)→1`，一条 `linearEasing` 曲线同时管四个属性 | 清掉 height/opacity 后只 `fade` 150ms |

`animate()`（`tiles.js:306-311`）的收尾约定值得注意：`fill: 'both'` + `finished.finally(() => anim.cancel())`，
即**动画只是「从旧状态到新状态」的临时覆盖**，播完必须由内联样式 / DOM 接住，否则会弹回。

### 4.3 能不能直接搬进产品（只陈述事实）

| 项 | 事实 |
|---|---|
| 依赖 | `springProgress`、`linearEasing`、`springFrames` 都是**纯函数**，只依赖 `Math`，不碰 DOM、不 import 任何包。可以直接复制进 `src/renderer/src/`（比如 `motion.ts`）并加一个 `tests/` 单测 |
| 用到的浏览器能力 | `Element.animate()`（WAAPI）、CSS `linear()` 缓动。两者在 Electron 45 的 Chromium 里都可用；`linear()` 需要较新版本，退路是 WAAPI keyframes |
| 演示代码的耦合 | `playPop`/`selectTab`/`playList`/`playBranch` 都直接 `document.querySelector` 找样张的类名（`.pop`、`.mini-pill`、`.mini-list`、`.branch-card`），并且各自手动管理「先量尺寸 → 播 → 落静态值 → cancel」的收尾。搬到产品要么抽成 `useSpringIn/useFlip/useCollapse` 之类的 hook，要么逐处重写 |
| 与规范的缺口 | 样张的减少动态是「150ms 淡入淡出」（`applyState` 里统一改成 `ease-out` 150ms），符合规范的说法；产品的全局兜底是「0.01ms 全部瞬时」，两者语义不同 |
| 时长匹配 | 样张 smooth 的 0.40s 比产品的 `--slow`(0.24s) 慢 1.7 倍；`snappy` 的 0.28s 接近产品 `--slow`；`bouncy` 带 0.3 的 bounce，而 design.md 明确写了「不做弹跳」——搬之前要先改规范那一条或换 `bounce: 0` |
| 已有产品内的先例 | `Message.tsx` 的过程预览已经在用同一套手法（WAAPI `element.animate()` + 读 CSS 变量当 duration/easing + `getAnimations().cancel()` 处理打断），但它手写的 easing 是 `--ease`，不是弹簧 |

---

## 五、其它事实（写方案时容易踩到的）

1. **`pop-in` 用在 8 个地方，全部「有入场无退场」**：文件浮层、下拉、确认框、快速打开、格式浮层、色板、选区双 chip、引用 chip。
2. **同一个「出现」有 4 种不同规格**：`pop-in` 0.12s（浮层）、`margin-in` 0.24s / 14px（右栏）、`unfold` 0.24s / −4px（展开按钮）、`notice-in` 0.18s / −6px（提示）。
3. **同一条「跳转强调」有两套时长**：文本/PDF wash 是 1.2s 保持 + 0.8s 淡出（`jumpTiming`），`.msg.is-jump` 是 0.24s 一次播完 + 2s 后摘类名。两者视觉不同步。
4. **两个转速不同的转圈**：`spinner-turn` 0.8s（附件、rail、分支列表）与 `spin` 0.9s（思考档位刷新）。
5. **两处「行悬停变色」不一致**：`.rail-item` 的 `background` 有 0.14s 过渡（772），`.rail-project-row` 的没有（654-656），两行是一种视觉语言。
6. **`.figure-widget` 的 0.24s 是字面量**，与 `--slow` 同值但没走令牌；`--slow` 改了就它不跟。
7. **面板宽度类变化全都没有过渡**：右栏栏宽（拖动）、笔记面板（拖动/缩放）、输入框高度、CodeMirror 高度、PDF 页宽（缩放）。
8. **滚动只有 3 处是平滑的**：跳转栏（`behavior: smooth`，读 reduce）、笔记链接跳回答（读 reduce）、正文锚点链接（**不读** reduce）。跟随流式输出、切换对话、文件翻页、PDF 跳页都是 `scrollTop` 直写。
9. **`prefers-reduced-motion` 的产品语义是「全部瞬时」**，而 `design-system.md` 写的是「退化为淡入淡出」——现状与规范不一致；唯一例外是把 wash 改成静止保持 2 秒。
10. **「可打断」只有两种机制，且不是统一设计**：一是 CSS 双向过渡（`.rail` 折叠、`note-panel` 开关、`switch`、`select-chevron` 等），它们天然从当前位置续上；二是两处手写 token 机制（`Message.tsx` 过程预览的 `getAnimations().cancel()`、`JumpRail.tsx` 的 `landing` 令牌 + `settle` 打新就作废）。其余关键帧动画（`pop-in`、`notice-in`、`margin-in`、`unfold`、`step-in`）都只管「入场一次」，没有中途改变目标的语义。

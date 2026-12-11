# 样张 v4 · 原生玻璃

12-11 用户在 v3 三套样张里定了「乙 · 原生」。这一版用确定下来的成熟素材，把原生方向重新做完整。用户点名要用 Liquid Glass UI、Hugeicons，还要兼顾动效、性能和界面上的实际内容。

## 用户的原话要点

- **玻璃。** 喜欢液态玻璃 / 毛玻璃，控件照 https://liquidglass.onemorethink.dev/ 做。v3 原生的控件和图标太丑。
- **结构。** 窗口背后是一整块透明的毛玻璃「基板」，各栏是铺在基板上、彼此隔开的「润色的盘」，靠这个出立体感。
- **苹果的理念。** 尽量精简；重要的内容重要地显示；全局布局合理统一。工作台方案正是因为信息又多又杂、找不到重点被否掉的。
- **平衡。** 动效、性能、内容三者要兼顾，玻璃不能喧宾夺主，也不能卡。

## 素材，全部用现成的

| 层 | 用什么 | 位置 |
|---|---|---|
| 控件 | Liquid Glass UI（bilalgursen/liquid-glass @81a9f3a，MIT，React + WebGL2）。原样复制，**不许改其中任何文件** | `src/components/liquid-glass/`；用法规范见 `vendor/liquid-glass-skill/`（SKILL.md、references/components.md、references/layout.md） |
| 控件行为 | `@ui-sdk/react` 0.1.0-beta.13（组件库依赖） | 已装 |
| 图标 | Hugeicons 免费版，`@hugeicons/react` + `@hugeicons/core-free-icons`，Stroke Rounded，6,000 多个，MIT | 已装；只用这一套 |
| 字体 | 系统字体：`-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif`；等宽 `ui-monospace, "SF Mono", Menlo` | 不打包字体 |
| 配色 | Apple 系统色和标签色（HIG Color），数值写进 tokens | 见下 |
| 布局动效 | `motion` 14.14，只动 transform 和 opacity | 已装 |
| 公式 | KaTeX 0.19.1 | 已装 |

## 三层结构

```
┌ 基板：整窗毛玻璃 ────────────────────────────────────────────┐
│ ● ● ●  温度与缩放                     (玻璃控件)  (玻璃控件)   │ ← 标题行在基板上，52px
│ ┌ 侧栏盘 ┐ ┌ 主盘（最实、最亮） ─────────┐ ┌ 检视盘 ──────┐ │
│ │        │ │                              │ │              │ │
│ │        │ │      正文（阅读面）           │ │  分支/笔记   │ │
│ │        │ │                              │ │              │ │
│ │        │ │   ( 浮在正文上的玻璃输入框 )   │ │              │ │
│ └────────┘ └──────────────────────────────┘ └──────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 1. 基板
- **在浏览器里**：窗口外面是一张柔和的 macOS 风格壁纸（浅色和深色各一张，用 CSS 渐变画，不用图片）。窗口本身显示同一张壁纸的预模糊版本，再叠一层基板色：
  - 浅色 `rgba(246,246,248,.55)`，深色 `rgba(28,28,30,.55)`。
  - 整页只有这一处可以出现 `backdrop-filter`，最好一处都没有：壁纸直接画成模糊的就行。
- **在 Electron 里**（`?base=native`）：壁纸、基板色和窗口圆角全部透明，由 `run.mjs` 打开的窗口用 `vibrancy: 'under-window'` 和 `visualEffectState: 'active'` 提供真毛玻璃。
  - 这台机器是 macOS 15，所以用 NSVisualEffectView，不碰 macOS 26 才有的 NSGlassEffectView。
- 窗口圆角 26，窗口与外层留 40px，用来露出壁纸。

### 2. 盘
- 三块盘：侧栏盘 240 宽，主盘自适应，检视盘 340 宽（可收起）。
- 盘与盘、盘与窗口边缘都隔 8px。按同心圆角：盘的圆角 = 26 − 8 = 18。
- 盘下沿到窗口底 8px；盘上沿接在 52px 的标题行下面。
- **轻重**（重要内容重要显示）：
  - 主盘最实、最亮：浅色 `rgba(255,255,255,.94)`，深色 `rgba(36,36,40,.94)`。
  - 侧栏盘和检视盘更通透：浅色 `rgba(255,255,255,.55)`，深色 `rgba(52,52,58,.5)`。
- **边缘**：
  - 0.5px 细线，浅色 `rgba(0,0,0,.07)`，深色 `rgba(255,255,255,.08)`；
  - 顶部内高光 `inset 0 1px 0`，浅色 `rgba(255,255,255,.7)`，深色 `rgba(255,255,255,.06)`；
  - 投影 `0 1px 2px rgba(0,0,0,.05), 0 8px 24px rgba(0,0,0,.06)`，深色阴影加深一倍。
- 盘就是普通的 div。**盘本身不用玻璃组件，也不用 `backdrop-filter`。**

### 3. 玻璃控件，只放在三类地方
1. **标题行**：浮在基板上，背后有壁纸可以折射，用透明玻璃。
   - 左侧：红绿灯、对话标题和一个次要信息（`5 轮`）。
   - 右侧：一组 `GlassButtonGroup`（新建、检视盘开关），加一个 `GlassTabs`（分支 · 笔记）。
   - 图标按钮 40px 高，两个玻璃之间至少 8px。
2. **浮在正文上的输入框**：主盘底部，正文从它下面滚过。用透明玻璃（`GlassInput` 或 `GlassCard` 加组件库的按钮），发送按钮用带强调色的玻璃（`material="tinted"`）。
3. **弹出物和设置控件**：
   - 菜单：`GlassMenu`、`GlassDropdownMenu`；
   - 浮层：`GlassPopover`；
   - 下拉选择：`GlassSelect`；
   - 对话框：`GlassDialog`，设置窗也用它；
   - 搜索：`GlassSearch`；
   - 设置里的开关、勾选、滑块、分段：`Switch`、`Checkbox`、`RangeSlider`、`GlassTabs`。
- **不用玻璃的地方**：侧栏列表、消息、表格、代码块、分支卡、笔记卡、设置的行。这些用普通文字和普通面板，选中态用强调色 12% 的底色。
- 组件库自己的规则照办：放在平的盘上、背后没有东西可折射时，用 `material="tinted"` 加盘的底色，不要放一颗灰胶囊；一行内控件同高（40 或 48）；按钮间距至少 8px。

## 配色（Apple HIG 系统色）

| 用途 | 浅色 | 深色 |
|---|---|---|
| 强调色 systemBlue | `#007AFF` | `#0A84FF` |
| label | `rgba(0,0,0,.85)` | `rgba(255,255,255,.85)` |
| secondaryLabel | `rgba(60,60,67,.6)` | `rgba(235,235,245,.6)` |
| tertiaryLabel | `rgba(60,60,67,.3)` | `rgba(235,235,245,.3)` |
| 分隔线 | `rgba(60,60,67,.12)` | `rgba(255,255,255,.1)` |
| 危险 systemRed | `#FF3B30` | `#FF453A` |
| 成功 systemGreen | `#34C759` | `#30D158` |
| 警示 systemOrange | `#FF9500` | `#FF9F0A` |
| 荧光标记 | `rgba(255,214,10,.35)` | `rgba(255,214,10,.28)` |

不再有别的颜色。图表用强调色加灰阶的不同明度。

## 文字

| 用途 | 规格 |
|---|---|
| UI | 13px / 1.45 |
| 侧栏 | 13px；分组标题 11px，600，tertiary |
| 标题行的对话名 | 15px，600 |
| 阅读正文（主盘） | 15px / 1.7，栏宽 680 |
| 小节标题 | 15px，600 |
| 元数据 | 11–12px，tertiary |
| 代码 | 12.5px 等宽 |

只用 400、500、600 三种字重。

## 动效

- **控件**：动效全部用组件库自带的（按下回弹、菜单从按钮里长出、分段的玻璃透镜滑动），不另加。
- **布局**：用 `motion` 弹簧，`type:'spring', duration:.38, bounce:.12`。
  - 检视盘开合：主盘用 `layout` 做变换，检视盘 `x` 加 `opacity`，不直接动 width。
  - 设置窗打开：用 `GlassDialog` 自带的。
  - 流式生成：只有末尾的光标闪烁，速率 1Hz。
- **切屏不做动画。** 同一时刻在动的玻璃不超过 3 块。
- `prefers-reduced-motion`：组件库会自己降级；布局动画改成 150ms 的淡入淡出。

## 性能预算（拍图脚本要自动测并写进 `perf.json`）

1. **静止**：页面稳定 1 秒后的 2 秒里，WebGL 的 draw 调用数为 0。在 `WebGL2RenderingContext.prototype` 的 `drawArrays` 和 `drawElements` 上计数。
2. **WebGL 上下文**：每屏不超过 2 个。组件库有两个共享渲染器：玻璃引擎一个；Switch、Checkbox、RangeSlider 的 controls runtime 一个，所有这类控件共用它的一块画布。
3. **`backdrop-filter`**：全页计算样式里非 none 的元素不超过 1 个。
4. **长任务**：打开菜单、切换分段、滚动正文 1 秒，这三个动作里都没有超过 50ms 的长任务（用 PerformanceObserver 的 longtask）。
5. **玻璃数量**：每屏同时挂载的玻璃（`[data-glass-host]`）不超过 14 个。
6. **体积**：`dist/index.html` 的大小写进 perf.json，只记录。

拍图用隐藏窗口，`show:false`，并且关掉 `backgroundThrottling`。不要在用户屏幕上开窗口。

## 屏幕与内容

屏幕跟 v3 一样，共 11 屏，每屏都有浅色和深色：

| 编号 | 屏 |
|---|---|
| 01 | 空状态 |
| 02 | 主对话 |
| 03 | 分支 |
| 04 | 生成中 |
| 05a | 预设菜单 |
| 05b | 右键菜单 |
| 06 | notes.md |
| 07 | PDF |
| 08 | 笔记 |
| 09 | 设置六页 |
| 10 | ⌘K 搜索 |
| 11 | 控件总表 |

另拍动效中段帧。

- 文字和数据全部来自 `experiments/style-v3/content.md`，不许增删功能。
- v3 原生 README 里「验收修改」那 13 条全部继承：
  - 统计只留输入框里的上下文圆环；
  - 版本 0.1.3；
  - 只有 MinerU key 显示「已保存」；
  - 笔记浮层挂在「笔记」按钮下面；
  - 选区工具条规则统一；
  - 当前文件在侧栏高亮；
  - PDF 用竖向框图，补 3.2.2；
  - 右键菜单出现在鼠标点；
  - 空状态输入框在 40% 高度，下方放 3 个最近对话；
  - 设置窗高度合适。
- 界面上不写任何说明句子，只有标签、数据、状态和错误。

## 地址参数

- `?screen=1..11|5b|名字`
- `theme=light|dark`
- `page=presets|providers|instructions|reading|usage|data`
- `base=native`
- `rm=1`（减少动态效果）
- `bar=0`（隐藏控制条，按 ⌘\ 也可以切换）

## 产物

`experiments/style-v4/native-glass/`：

| 路径 | 内容 |
|---|---|
| `src/` | 代码 |
| `dist/index.html` | 单文件，双击就能打开 |
| `run.mjs` | 用 Electron 带真 vibrancy 打开 |
| `shoot.mjs` | 拍图并测性能 |
| `shots/` | 截图 |
| `perf.json` | 性能结果 |
| `README.md` | 说明 |

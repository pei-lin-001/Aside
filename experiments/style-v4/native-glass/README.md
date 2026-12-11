# 旁问 · 样张 v4 · 原生玻璃

第一阶段：整窗玻璃骨架、02 主对话、03 分支、真实 vibrancy 运行器、隐藏窗口拍图与性能测量。
规格见 `../../../docs/plan/style-v4-native-glass.md`，内容全部取自 `../../style-v3/content.md`。

## 命令

在 `experiments/style-v4/native-glass/` 下：

```sh
npm run -s typecheck                              # tsc
npm run -s build                                  # dist/index.html（单文件）
../../../node_modules/.bin/electron run.mjs       # 真实毛玻璃预览（由用户自己跑）
perl -e 'alarm 600; exec @ARGV' \
  ../../../node_modules/.bin/electron shoot.mjs   # 隐藏窗口拍图 + 性能，约 2 分钟

node --check shoot.mjs && node --check run.mjs    # 改完两个 .mjs 先做这一步
```

`run.mjs` 会开一个窗口，**不要在验收前由 worker 运行**。`shoot.mjs` 的窗口是 `show:false`，不会出现在屏幕上。
Electron 主进程脚本有语法错误时不会自己退出，还会挂一个错误对话框；所以改完先 `node --check`。

拍图脚本在 worker 的沙箱里需要 `--no-sandbox --disable-gpu-sandbox` 和 `/tmp` 下的 Chromium profile
（见 `shoot.mjs` 顶部）。这两个开关只属于拍图运行器，`run.mjs` 用正常的沙箱。

## 产物

| 路径 | 内容 |
|---|---|
| `src/` | 界面、tokens、内容 |
| `dist/index.html` | 单文件，双击可开（浏览器基板） |
| `shots/2-light.png` `shots/2-dark.png` | 02 主对话 |
| `shots/3-light.png` `shots/3-dark.png` | 03 分支 |
| `shots/motion-inspector.png` | 检视盘展开约 150 ms 的中段帧 |
| `shots/motion-lens.png` | 分段透镜滑动中的帧（见「已知限制」） |
| `shots/overview.png` | 四张截图拼成的总览 |
| `perf.json` | 六条预算的逐屏结果 + 两条仪表自证 |

截图窗口 1520×980，页面内是 40 px 壁纸留白包围的 1440×900 窗口；Retina 下 PNG 是 3040×1960。
截图统一带 `bar=0`，控制条留给真人试用（见参数表）。

## 地址参数

| 参数 | 值 | 作用 |
|---|---|---|
| `screen` | `2`、`3`、或屏幕的 `name` | 选屏；缺省 `2` |
| `theme` | `light` / `dark` | 主题；缺省跟随系统 |
| `page` | `presets` / `providers` / `instructions` / `reading` / `usage` / `data` | 设置子页，第一阶段只透传 |
| `base` | `native` | 不画壁纸/留白/圆角/红绿灯，基板透明，标题行让位给系统红绿灯 |
| `rm` | `1` | 减少动态效果：检视盘改为 150 ms 淡入淡出，主盘不做 layout 弹簧 |
| `bar` | `0` | 隐藏控制条；运行时 ⌘\ 也可以切换 |

## 结构约定（第二阶段从这里接）

### `src/tokens.css`

所有颜色、圆角、间距、字号、动效时长都在这里，`:root` 与 `[data-theme='dark']` 各一份。
`<html data-theme>` 由 `main.tsx` 写；Tailwind 的 `dark:` variant 已在 `styles.css` 里对齐到这个属性。
`[data-base='native']` 只改基板：`--substrate: transparent`、去掉窗口阴影。

- 颜色：`--accent`、`--label/-secondary/-tertiary`、`--separator`、`--danger/-success/-warning`、
  `--marker`、`--selection`、`--on-accent`、三颗红绿灯。
- 盘：`--plate-main-bg`（.94）、`--plate-side-bg`（.55 / 深色 .5）、`--plate-border`、
  `--plate-highlight`、`--plate-shadow`。
- 尺寸：`--radius-window: 26`、`--radius-plate: 18`、`--radius-composer: 22`、`--sidebar-width: 240`、
  `--inspector-width: 340`、`--title-row-height: 52`、8 px 的 `--plate-gap`。
- 字：UI 13 / 阅读 15/1.7 / 元数据 11 / 代码 12.5，栏宽 680，三档字重 400/500/600。

不要在组件里写新的颜色值。组件库需要 `bg-*` 或 `text-neutral-*` 的少数地方（tinted 玻璃的底色、
玻璃上的文字）例外，因为颜色要由组件自己的引擎读。

### `src/content.ts`

`content.md` 的全部内容都在这里，包括第一阶段的 02/03 用不到的设置、PDF、笔记、搜索：
`app`、`conversations`、`projects`、`currentConversation`、`earlierRound`、`currentRound`、
`selectionActions`、`branches`、`branchDetail`、`generation`、`presets`、`composer`、`contextMenu`、
`notesFile`、`paper`、`notes`、`search`、`settings`。文本里可以用 `$math$`、`**strong**`、
`` `code` ``、`[link](#)` 四种行内标记，由 `shell/RichText.tsx` 解析。

### `src/shell/`

| 组件 | 参数 | 责任 |
|---|---|---|
| `Window` | `{ native, children }` | 壁纸、基板、窗口圆角；native 时全部交给系统 |
| `TitleRow` | `{ title, meta, native, tab, onTabChange, inspectorOpen, onToggleInspector, onNewConversation }` | 52 px 标题行、红绿灯、右侧玻璃组与「分支 · 笔记」分段 |
| `Sidebar` | `{ selectedConversation, selectedFile? }` | 240 px 侧盘，对话/项目/设置，选中态强调色 12% |
| `Plate` | `{ weight: 'main' \| 'side', className, children }` | 通用盘；一个 div，**不是**玻璃，不用 backdrop-filter |
| `Inspector` | `{ open, heading, count?, reducedMotion, children }` | 340 px 检视盘、开合动画；内容由屏幕给 |
| `Composer` | `{ placeholder, preset, thinking, context, shortcut, onPresetClick, onSend }` | 浮在正文上的玻璃输入框 |
| `Message` | `<Message role="user"\|"assistant">` | 问答版式；另导出 `MessageMeta`、`BranchEntry`、`StreamingCursor` |
| `MainConversation` | `{ selection?, markSource?, showMeta?, showBranchEntry?, branchesOpen?, onBranchEntry? }` | 02/03 共用的主对话阅读面 |
| `ControlBar` | `{ screens, currentId, onSelectScreen, theme, onThemeChange, visible }` | 样张控制条；隐藏时**不渲染**（隐藏的 host 永远等不到 glass-ready） |
| `RichText` | `{ text }` | 行内公式（KaTeX）、粗体、行内代码、链接 |

每个屏幕用这些组件拼装，状态归屏幕自己（当前对话、检视盘开合、分段值）。
App 只拥有：主题、当前屏、控制条显隐、URL。

### `src/screens/`

- 每个文件默认导出一个 React 组件和一个 `meta = { id, name, title }`；注册表按文件名排序，`01`、`02` … `10` 不会乱。
- `main.tsx` 用 `import.meta.glob('./screens/*.tsx', { eager: true })` 自动注册，没有总表。
  加一屏只要新建文件；拍图脚本也会从页面的 `window.__screens` 读到它。
- 屏幕收到的 props：`{ native, theme, page, reducedMotion, barVisible, screens, onSelectScreen, onThemeChange, registerMotion }`。
- 屏幕通过 `registerMotion({ openInspector, closeInspector, slideTab })` 把动效入口交给页面，
  页面再挂到 `window.__motion` 给 `shoot.mjs` 用。第二阶段的新屏最好也提供同名入口。
- 换屏不做动画；换主题只改 `<html data-theme>`；控制条显隐不触发重新挂载。

### 布局约定，别在第二阶段破坏

- 盘的宽度/间距/圆角来自 tokens：240 + 自适应 + 340，8 px 间隔，底边 8 px，圆角 18。
- 主盘 `plate--main-body` 是唯一 `flex: 1` 的盘；检视盘与侧栏固定宽。
- 阅读面 `.reading-scroll` 自己滚，`.reading` 是 680 栏宽；输入框绝对定位在盘底，正文从下面滚过。
- 不要给盘加 `backdrop-filter`；玻璃只放三类地方（标题行、浮在正文上的输入框、弹出物/设置控件）。
- 组件库 `src/components/liquid-glass/` 原样复制，**一个字节都不改**；定制走 props / `className` / `--glass-tint`。
- 图标只用 `@hugeicons/react` + `@hugeicons/core-free-icons`；先 grep `node_modules/@hugeicons/core-free-icons/dist/types` 再用。

## 02 与 03 的内容

- **02 主对话**：侧栏盘 + 主盘 + 检视盘。主盘里第 1 轮只留答句的末句，第 5 轮是完整问答：
  链接、两段正文、行内 KaTeX、小标题、三行表格、Python 代码块、带选区工具条的末句、当前轮元数据、
  分支入口。底部玻璃输入框：预设「主思考」、思考档位「默认」、附件、上下文 18% 圆环、⌘↩、强调色发送。
  检视盘里两条分支（一条继承 10 条消息 · 2 轮，一条空分支）。
- **03 分支**：检视盘切到第一条分支的详情：来源句引用、继承 10 条消息、两轮问答，第 2 轮末字带 1 Hz
  流式光标和「思考中 · 3.1s」过程行，底部追问输入框。主盘里对应的来源句带荧光轻标记。
  「笔记」分段在 03 也接上了三条笔记，避免分段控件是死的。

## 组件库与图标

用到的 Liquid Glass 组件（从 `@/components/liquid-glass` 或 `.../glass-input` 导入）：

- `GlassButton`（发送、追问发送）
- `GlassButtonGroup` / `GlassButtonGroupItem` / `GlassButtonGroupSeparator`（标题行两组、输入框设置组、选区工具条、主题切换）
- `GlassTabs`（分支 · 笔记；内部 `GlassLens`）
- `GlassCard`（浮在正文上的输入框底板）
- `GlassInput`（检视盘底部追问）

没有改组件库文件。用到的 Hugeicons（Stroke Rounded，免费版）：

`Add01Icon`、`ArrowUp02Icon`、`Attachment01Icon`、`ChevronDownIcon`、`Copy01Icon`、`File01Icon`、
`Folder01Icon`、`GitBranchIcon`、`HighlighterIcon`、`Moon02Icon`、`NoteEditIcon`、`Settings01Icon`、
`SidebarRightIcon`、`Sun03Icon`。

## 自查结论（逐张看过 shots/ 下 7 张图）

1. **三层一眼可辨：是。**
   外层是 CSS 渐变壁纸（浅色冷蓝/粉，深色墨蓝/紫），窗口内是同一张壁纸的柔化版本叠
   `rgba(246,246,248,.55)` / `rgba(28,28,30,.55)` 基板；三块盘铺在基板上（实测 x 间隔 8 px、
   圆角 18、标题行 52、盘底距窗口 8）；玻璃只出现在标题行、输入框（主盘与检视盘）和选区工具条。
2. **主盘是视觉重心：是。** 1440×900 页面里主盘 828×840、纯白 .94、栏宽 680 的正文；
   侧盘 240、检视盘 340，浅色 .55、深色 .5。对比度顺序是 主盘 > 检视盘 ≈ 侧栏 > 基板。
3. **玻璃没有变成「灰胶囊」：基本成立。**
   标题行的按钮组是 `material="clear"`，压在壁纸上，能看到折射和 0.5 px 边缘光；分段是组件库的
   滑动透镜；输入框是 `GlassCard`（clear，tint .74、blur 8），正文从它下面滚过；设置组/选区工具条
   是 tinted，但底色调成 `bg-white/85 / dark:bg-white/15`，深色下不再出现一排白胶囊。
   需要承认的一点：截图那一刻，输入框背后刚好是正文结束后的空白，clear 玻璃没有可折射的文字，
   主要靠边缘高光和投影读成玻璃；开始滚动后文字会从它下面经过。
4. **深色下盘的边界看得见：是。** 深色主盘 `rgba(36,36,40,.94)`、侧盘 `rgba(52,52,58,.5)`，
   叠在 `rgba(28,28,30,.55)` 基板和深色壁纸上，`0.08` 白细线 + `0.06` 顶部内高光把三块盘的边界
   分开；`2-dark.png`、`3-dark.png` 里侧栏、主盘、检视盘三条竖缝都清楚。
5. **没有重复信息：是。** 标题行「5 轮」只出现一次；回答元数据只在 02 的当前轮（03 的焦点在分支，
   所以主盘不重复元数据）；02 的检视盘标题不再重复「2 条」；分支数量只在主盘分支入口出现一次，
   03 的「1 / 2」是位置而不是数量；上下文只保留输入框里的 18% 圆环。
6. **没有文字/公式被输入框或工具条盖住：是。** 实测（CSS px，02）：选区工具条 639.9–671.9，
   元数据 679.9–695.3，分支入口 707.3–739.3，玻璃输入框 827.5–916，盘底 932；正文最后一段
   631.9 结束。03：分支入口 643.9–675.9，追问输入框 867.5–932，流式光标和过程行在 355–396。
   第 1 轮不截半个词：只渲染它的最后一句（「重复和套路化不是模型变笨，而是随机性被拿走了。」）。

## 性能（`perf.json`，脚本自测，全绿）

| 预算 | 限 | 02 浅/深 | 03 浅/深 |
|---|---|---|---|
| 静止 2 s 内 WebGL draw 调用 | 0 | 0 / 0 | 0 / 0 |
| WebGL 上下文 | 1 | 1 / 1 | 1 / 1 |
| 全页 backdrop-filter（非 none） | ≤ 1 | 0 / 0 | 0 / 0 |
| 三个动作里的最长任务 | ≤ 50 ms | 0 / 0 | 0 / 0 |
| `[data-glass-host]` 数量 | ≤ 14 | 6 / 6 | 7 / 7 |
| `dist/index.html` | 只记录 | 2,395,370 B | — |

三个动作：切分段（代替第二阶段的预设菜单）、再切分段、把 `[data-reading]` 滚动 1 s
（02 最大可滚 287 px，实际滚 260 px；03 最大 224 px）。为了证明仪表不是一直报 0：

- 故意在页面里跑 90 ms 忙循环，longtask 观测到 90 ms；
- 分段透镜切换期间 draw 计数从 0 涨到 315（本轮）。

两条自证都写在 `perf.json` 的 `controls` 里。控制条显示时（`bar=1`）玻璃是 8 块，仍在 14 以内；
实测控制条 621–899 px，标题 120–194、右侧控件 1238–1464，三者不重叠。`rm=1` 实测
`<html data-motion="reduced">`，检视盘 `opacity:1 / transform:none`（只有 150 ms 淡入淡出），
主盘不做 layout 弹簧。玻璃就绪的判定是
`[data-glass-host][data-glass-ready]`，`GlassTabs` 的外层由组件库直接画 canvas、从不写
`data-glass-ready`，所以对含 canvas 的 host 也视为就绪（截图里分段透镜确实是渲染出来的）。

## 这一阶段没接线的入口

新建对话、设置、预设菜单（05a）、右键菜单（05b）、其余 9 屏按计划在第二阶段。
它们在这一阶段只保留按钮位置和玻璃样子：点 `+`、设置、抽屉里的预设项不会有后续界面。
分支列表第一条可以点进 03；标题行的检视盘开关、分支 · 笔记、⌘\、控制条切屏/切主题都是真的。

## 设计取舍与已知限制

- 选区工具条放在选区**下方**（正文和元数据之间留了 40 px），苹果的选区条常在上方，但这里上方
  紧挨代码块，放下面才能保证不挡内容。已量过，与元数据留 8 px。
- 检视盘标题行只写「分支/笔记」和位置，不重复分段控件；分段的唯一位置是标题行（规格 §3.1）。
- 03 没有加返回按钮：返回就是标题行的分段/检视盘开关或控制条切回 02，避免出现第三个导航。
- 输入框圆角 22，内边距 8；盘的圆角 18、窗口 26 保持同心。
- `rm=1` 只接管本项目的布局动效（检视盘、主盘）；组件库的动效仍按操作系统的
  `prefers-reduced-motion` 自己降级，样例参数不会伪造系统设置。
- 03 截图里的流式光标停在亮的一半：拍图时先等到一次「灭 → 亮」边沿再暂停动画；隐藏窗口的第一帧可能还是旧帧，所以先抓一张丢弃、再抓正式图。应用里仍是 1 Hz。
- `motion-lens.png` 的快门有约 100 ms 的抓帧延迟，透镜已经接近「笔记」一端，但仍是滑动中
  （「分支」已失去白底、透镜放大并压着未选中的文字）；不能保证停在一半像素。
  `motion-inspector.png` 的重开流程是先关 650 ms 再开 160 ms，检视盘单独入场，不会出现两块盘叠着。
- `run.mjs` 没有运行（运行会开窗），只做了 `node --check`；`base=native` 的真 vibrancy 效果
  还需要用户亲手跑一次确认。浏览器 `base` 下的基板、盘、玻璃已由截图验收。
- 截图窗口 1520×980，因 Retina 输出 3040×1960；`perf.json` 的体积是 `dist/index.html` 的字节数。
- 第三方代码只有组件库（MIT，`src/components/liquid-glass/SOURCE`）与 Hugeicons（MIT），没有
  引入 GPL/AGPL/CPAL 代码，也没有新增依赖。

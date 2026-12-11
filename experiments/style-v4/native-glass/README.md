# 旁问 · 样张 v4 · 原生玻璃

第一阶段：整窗玻璃骨架、02 主对话、03 分支、真实 vibrancy 运行器、隐藏窗口拍图与性能测量。
规格见 `../../../docs/plan/style-v4-native-glass.md`，内容全部取自 `../../style-v3/content.md`。

## 命令

在 `experiments/style-v4/native-glass/` 下：

```sh
npm run -s typecheck                              # tsc
npm run -s build                                  # dist/index.html（单文件）
../../../node_modules/.bin/electron run.mjs       # 真实毛玻璃预览（由用户自己跑）
ONLY=2,3 perl -e 'alarm 600; exec @ARGV' \
  ../../../node_modules/.bin/electron shoot.mjs   # 只拍 2、3；去掉 ONLY 拍全部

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
| `shots/motion-<name>.png` | 每屏 `meta.motions` 声明的动效帧（如 `motion-2-inspector-open.png`） |
| `shots/overview.png` | `shots/` 里全部屏的截图拼成的总览 |
| `perf.json` | 六条预算的逐屏结果 + 两条仪表自证；按屏合并，`ONLY` 不会删别的屏 |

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
| `TitleRow` | `{ title, subtitle?, meta?, controls?, trailing?, native, tab, onTabChange, inspectorOpen, onToggleInspector, onNewConversation }` | 52 px 标题行；`subtitle` 是标题后的次要信息（`meta` 是旧名）；`controls:'none'` 隐藏右侧默认控件；`trailing` 放屏幕自定义内容 |
| `Sidebar` | `{ selectedConversation, selectedFile?, contextRow? }` | 240 px 侧盘；`contextRow` 是右键那一行，强调色 1 px 描边 + 淡底，和选中态区分 |
| `Plate` | `{ weight: 'main' \| 'side', className, children }` | 通用盘；一个 div，**不是**玻璃，不用 backdrop-filter |
| `Inspector` | `{ open, heading, count?, reducedMotion, children }` | 340 px 检视盘、开合动画；内容由屏幕给 |
| `Composer` | `{ placeholder, preset, thinking, context, shortcut, onPresetClick, onSend, generating?, onStop?, presetSlot?, compact? }` | 唯一的玻璃输入面；`generating` 把发送换成 StopIcon；`presetSlot` 替换默认预设按钮；`compact` 是检视盘追问版 |
| `Message` | `<Message role="user"\|"assistant">` | 问答版式；另导出 `MessageMeta`、`BranchEntry`、`StreamingCursor` |
| `MainConversation` | `{ selection?, markSource?, noteMark?, showMeta?, showBranchEntry?, branchesOpen?, onBranchEntry? }` | 02/03 共用的主对话阅读面；`noteMark` 把末句变成荧光标记且不渲染选区工具条 |
| `ControlBar` | `{ screens, currentId, onSelectScreen, theme, onThemeChange, visible }` | 样张控制条；隐藏时**不渲染**（隐藏的 host 永远等不到 glass-ready） |
| `RichText` | `{ text }` | 行内公式（KaTeX）、粗体、行内代码、链接 |

每个屏幕用这些组件拼装，状态归屏幕自己（当前对话、检视盘开合、分段值）。
App 只拥有：主题、当前屏、控制条显隐、URL。

### `src/screens/`

- 每个文件默认导出一个 React 组件和一个 `meta = { id, name, title }`；注册表按文件名排序，`01`、`02` … `10` 不会乱。
- `main.tsx` 用 `import.meta.glob('./screens/*.tsx', { eager: true })` 自动注册，没有总表。
  加一屏只要新建文件；拍图脚本也会从页面的 `window.__screens` 读到它。
- 屏幕收到的 props：`{ native, theme, page, reducedMotion, barVisible, screens, onSelectScreen, onThemeChange, registerMotion }`。
- **动效契约。** `meta.motions?: { name: string; delayMs: number }[]`，`name` 全局唯一、带屏号前缀
  （如 `5a-preset-open`）。屏幕用 `registerMotion({ [name]: fn })` 注册；`main.tsx` 把
  `window.__motion` 做成通用转发（它当前就是这一屏注册的对象），`window.__motion[name]()` 调同名函数。
  shoot 在静止状态载入后调用它、等 `delayMs`、拍 `shots/motion-<name>.png`。02/03 现在是
  `2-inspector-open`（620 ms）、`2-tab-slide`（90 ms）、`3-inspector-open`（620 ms）、`3-tab-slide`（90 ms）。
- **`ONLY`。** `ONLY=4,5a electron shoot.mjs` 只拍这些 id/name 的屏和它们的 motions；`perf.json`
  只更新本次拍到的 `${id}[-page]-${theme}` 键，其他屏的结果原样保留。`pass` 和退出码只算本次
  `ONLY` 的键（`lastRun` 记下本次拍了哪些）；别的 worker 暂时是红的键列在 `lastRun.preservedFailures`，
  不阻塞本次，全量运行才算全部。多人同时跑会按最后写入合并，各自的键不会互相删掉。
  `shots/overview.png` 每次都用 `shots/` 里现有的全部 `<key>-<light|dark>.png`（排除 motion）重拼。
- **页面分页。** `meta.pages?: string[]`（设置屏用）。有 pages 的屏逐页拍
  `shots/<id>-<page>-<theme>.png`，地址带 `&page=`，perf 键也带 page；动效帧用第一页。
- **shell props 只加可选参数**，不许改名或删除；并行 worker 正在用这些组件。
- **Composer 给菜单留的入口。** 导出 `ComposerTextButton` 和 `composerTextButtonClassName`；预设菜单用
  `presetSlot={<GlassMenuTrigger asChild><ComposerTextButton>主思考</ComposerTextButton></GlassMenuTrigger>}`
  就能保持同样的文字按钮样式。默认预设、思考档位、附件都是普通文字按钮（无底色，悬停淡底），
  输入框是唯一的玻璃面，发送/停止是强调色 tinted 玻璃；上下文圆环和 ⌘↩ 紧挨发送。
- **TitleRow 的两种右侧。** `controls="conversation"`（默认）是新建、检视盘、分支 · 笔记；
  `controls="none"` 只剩 `trailing`。`subtitle` 传标题后的次要信息（如 06 的「Transformer 精读」）。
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
  输入框里预设/思考/附件是普通文字按钮，上下文圆环和 ⌘↩ 紧挨 tinted 发送按钮。检视盘里两条分支
  （一条继承 10 条消息 · 2 轮，一条空分支）。
- **03 分支**：检视盘切到第一条分支的详情：来源句引用、继承 10 条消息、两轮问答，第 2 轮末字带 1 Hz
  流式光标和「思考中 · 3.1s」过程行，底部追问输入框。主盘里对应的来源句带荧光轻标记。
  「笔记」分段在 03 也接上了三条笔记，避免分段控件是死的。追问用同一个 `Composer` 的紧凑版，
  发送按钮在框内。检视盘头部的返回箭头回到分支列表。

## 组件库与图标

用到的 Liquid Glass 组件（从 `@/components/liquid-glass` 或 `.../glass-input` 导入）：

- `GlassButton`（发送、追问发送）
- `GlassButtonGroup` / `GlassButtonGroupItem` / `GlassButtonGroupSeparator`（标题行两组、输入框设置组、选区工具条、主题切换）
- `GlassTabs`（分支 · 笔记；内部 `GlassLens`）
- `GlassCard`（浮在正文上的输入框底板；主盘和检视盘共用一个 `Composer`）
- `ComposerTextButton` / `composerTextButtonClassName`（Composer 导出的普通文字按钮，供预设菜单复用）

没有改组件库文件。用到的 Hugeicons（Stroke Rounded，免费版）：

`Add01Icon`、`ArrowUp02Icon`、`Attachment01Icon`、`ChevronDownIcon`、`Copy01Icon`、`File01Icon`、
`Folder01Icon`、`GitBranchIcon`、`HighlighterIcon`、`Moon02Icon`、`NoteEditIcon`、`Settings01Icon`、
`SidebarRightIcon`、`Sun03Icon`、`StopIcon`（生成中的停止按钮）。

## 自查结论（02/03 静帧逐张看过；动效帧为同一机制）

1. **三层一眼可辨：是。**
   外层是 CSS 大色块壁纸（浅色蓝/青/桃，深色海军蓝/靛/梅），窗口内是同一张壁纸的柔化版本叠
   `rgba(246,246,248,.34)` / `rgba(18,18,26,.38)` 基板；三块盘铺在基板上（实测 x 间隔 8 px、
   圆角 18、标题行 52、盘底距窗口 8）；玻璃只出现在标题行、输入框（主盘与检视盘）和选区工具条。
2. **主盘是视觉重心：是。** 1440×900 页面里主盘 828×840、纯白 .94、栏宽 680 的正文；
   侧盘 240、检视盘 340，浅深都 .62。对比度顺序是 主盘 > 检视盘 ≈ 侧栏 > 基板。
3. **玻璃没有变成「灰胶囊」：基本成立。**
   标题行的按钮组是 `material="clear"`，压在壁纸上，能看到折射和 0.5 px 边缘光；分段是组件库的
   滑动透镜；输入框是唯一的玻璃面（`GlassCard`，clear，tint .74、blur 8），里面的预设/思考/附件
   是普通文字按钮，发送/停止是强调色 tinted 玻璃，深色下 GlassCard 的亮描边已去掉；选区工具条仍是
   tinted，深色下用暗底。
   需要承认的一点：截图那一刻，输入框背后刚好是正文结束后的空白，clear 玻璃没有可折射的文字，
   主要靠边缘高光和投影读成玻璃；开始滚动后文字会从它下面经过。
4. **深色下盘的边界看得见：是。** 深色主盘 `rgba(36,36,40,.94)`、侧盘 `rgba(52,52,58,.62)`，
   叠在 `rgba(18,18,26,.38)` 基板和深色壁纸上，`0.10` 白细线 + `0.07` 顶部内高光、加深的投影
   把三块盘的边界分开；`2-dark.png`、`3-dark.png` 里侧栏、主盘、检视盘三条竖缝都清楚。
5. **没有重复信息：是。** 标题行「5 轮」只出现一次；回答元数据只在 02 的当前轮（03 的焦点在分支，
   所以主盘不重复元数据）；02 的检视盘标题不再重复「2 条」；分支数量只在主盘分支入口出现一次，
   03 的「1 / 2」是位置而不是数量；上下文只保留输入框里的 18% 圆环。
6. **没有文字/公式被输入框或工具条盖住：是。** 实测（CSS px，02）：选区工具条 639.9–671.9，
   元数据 679.9–695.3，分支胶囊 707.3–735.3，玻璃输入框 827.5–916，盘底 932；正文最后一段
   631.9 结束。03：分支胶囊 643.9–671.9，追问输入框在检视盘底部（紧凑版，发送在框内），流式光标和过程行在 355–396。
   第 1 轮不截半个词：只渲染它的最后一句（「重复和套路化不是模型变笨，而是随机性被拿走了。」）。

### 本轮六条视觉（逐张看过 02/03 浅深四张）

1. **壁纸/基板/侧盘。** 浅色蓝、青、桃三块大渐变，深色海军蓝、靛、梅；基板降到 `.34 / .38`；
   侧栏盘与检视盘 `.62`，细线 `.09 / .10`，投影加深；盘与基板一眼分开。
2. **来源句标记。** 03 主盘的来源句改用 `--source-mark`（强调色 14%）；黄色 `.marker-text` 只留给笔记荧光。
3. **回答下分支入口。** 两个普通小胶囊，内容为来源句截断 + 「2 轮」/「空」，无 chevron、无玻璃。
4. **02 检视盘列表。** 没有选中态、没有引号；来源句最多两行，下面一行 tertiary 元数据（继承 x 条 · n 轮 / 空分支）。
5. **03 检视盘头部。** 左侧返回箭头 + 「分支 1/2」，来源句引用保留；返回进入分支列表，点第一条回到详情。
6. **侧栏项目行。** 一律「展开箭头 + 文件夹」，Transformer 精读与推理优化一致；对话行没有图标。

### 后续两处

7. **深色标题行动作组。** 保持 `material="clear"`，只在深色下给 `.title-actions` 设
   `--glass-tint: #5a5a64`。原来的深色 clear 玻璃取黑色，成了近黑胶囊；现在和分段控件同为
   半透明深灰（实测组内 59,57,77，选中分段 64,64,64），浅色没有规则、未动。
8. **附件图标。** `Composer` 的附件从默认 24 改成 `size={16}`，与「主思考」「默认」同一视觉高度。

## 性能（`perf.json`；02/03 全绿，其他屏的键按并联进度保留）

| 预算 | 限 | 02 浅/深 | 03 浅/深 |
|---|---|---|---|
| 静止 2 s 内 WebGL draw 调用 | 0 | 0 / 0 | 0 / 0 |
| WebGL 上下文 | 1 | 1 / 1 | 1 / 1 |
| 全页 backdrop-filter（非 none） | ≤ 1 | 0 / 0 | 0 / 0 |
| 三个动作里的最长任务 | ≤ 50 ms | 0 / 0 | 0 / 0 |
| `[data-glass-host]` 数量 | ≤ 14 | 5 / 5 | 6 / 6 |
| `dist/index.html` | 只记录 | 见 `perf.json`（并联屏增加后会变） | — |

三个动作：切分段（代替第二阶段的预设菜单）、再切分段、把 `[data-reading]` 滚动 1 s
（02 最大可滚 287 px，实际滚 260 px；03 最大 224 px）。为了证明仪表不是一直报 0：

- 故意在页面里跑 90 ms 忙循环，longtask 观测到 90 ms；
- 分段透镜切换期间 draw 计数从 0 涨到数百（`controls.draw`）。

两条自证都写在 `perf.json` 的 `controls` 里。控制条显示时（`bar=1`）玻璃是 7 块，仍在 14 以内；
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
- 动效帧：`2-tab-slide` / `3-tab-slide` 的快门有约 100 ms 的抓帧延迟，透镜接近「笔记」一端，
  但仍是滑动中；`2-inspector-open` / `3-inspector-open` 的 handler 先关 450 ms 再开，
  `delayMs` 620，检视盘单独入场，不会出现两块盘叠着。
- `run.mjs` 没有运行（运行会开窗），只做了 `node --check`；`base=native` 的真 vibrancy 效果
  还需要用户亲手跑一次确认。浏览器 `base` 下的基板、盘、玻璃已由截图验收。
- 截图窗口 1520×980，因 Retina 输出 3040×1960；`perf.json` 的体积是 `dist/index.html` 的字节数。
- 第三方代码只有组件库（MIT，`src/components/liquid-glass/SOURCE`）与 Hugeicons（MIT），没有
  引入 GPL/AGPL/CPAL 代码，也没有新增依赖。

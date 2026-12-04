# 界面资产

旁问的界面资产总表：每一样东西在哪、从哪来、用什么许可、现在定没定。做界面前先看这里；每一轮改了界面资产，都要同一轮更新这份表。

> 状态说明：**在用**＝产品里正在用；**候选**＝在样张页里比较，还没进产品；**待定**＝需要用户选。

## 一、规范文档

| 文档 | 内容 |
|---|---|
| [design.md](design.md) | 现行设计规则：纸面层次、一行文字、读者自己写的话等 |
| [plan/design-system.md](plan/design-system.md) | 设计体系：对齐 Apple HIG、借用的资源、保证统一的机制、设计方向 |
| [plan/layout.md](plan/layout.md) | 布局骨架：四个区域、尺寸、窄窗口行为、标签页与并排、左栏按类型组织、新功能放在哪 |
| [plan/motion.md](plan/motion.md) | 动效方案：手感、变量、动效清单、实现方式 |
| [plan/motion-audit.md](plan/motion-audit.md) | 动效盘点：117 处界面变化的现状 |
| [plan/icons.md](plan/icons.md) | 自绘图标的盘点与迁移记录 |
| [figures.md](figures.md) | 回答里的图示（figure）规范 |

## 二、设计方向与配色

| 项 | 状态 | 说明 |
|---|---|---|
| 方向 | 已定：**C** | 中性外框、浮起的纸面、宋体正文。2026-11-30 定 |
| 配色 | 已定：**松烟 · 米白淡**，已换进产品 | 2026-11-30 定，同日换进 `styles.css`。米白底（C=0.004），强调色深墨绿，分支标记灰蓝；立体感靠三层表面（桌面 `--paper` 之外的 `--margin` 外框与浮起的纸面）的明度和阴影。色值取自样张页 `palettes.css` 的 `pine` / `cream=1` |
| 现行颜色 | 在用：松烟 | `src/renderer/src/styles.css` 的 `:root` 和深色块。浅色：纸 `#fcfbfa`、浮起 `#ffffff`、外框 `#f4f2ef`、墨 `#1a1d1c`、松烟墨绿 `#304f46`、旁问灰蓝 `#4d667f`、阴影底色 `#0f1816`；深色：纸 `#1c1c1b`、浮起 `#262524`、外框 `#141413`、墨 `#eaeeed`、松烟 `#a8c5bc`、旁问 `#bacfe4`、阴影 `#000000`。与样张角色的对应见下表 |
| 笔记标记色 | 在用 | 马克笔 `--mark-yellow/green/blue/pink/purple`；字色 `--fg-red/orange/green/blue/purple/gray`。浅色和深色各一套，对比度测试守着；马克笔按新纸面重新校准过 |
| 对比度 | 在用 | `tests/themeContrast.test.mjs`；样张页的 `check.mjs` 做全组合审查 |

**产品变量 ← 松烟样张角色**（`palettes.css` 的 `pine` / `cream=1`）：

| 产品变量 | 样张角色 | 浅色 | 深色 |
|---|---|---|---|
| `--paper` | `--sheet` | `#fcfbfa` | `#1c1c1b` |
| `--paper-raise` | `--rail-raise` 再亮一档（浮起的面板、输入框） | `#ffffff` | `#262524` |
| `--margin` | `--rail` / `--aside-bg`（侧栏、分支栏） | `#f4f2ef` | `#141413` |
| `--margin-raise` | `--bubble`（选中行、提问气泡） | `#ebe9e6` | `#21201f` |
| `--fill-field` | 无对应样张角色：由 `--ink` 9% 混出（输入框自己的底色） | `color-mix(in srgb, #1a1d1c 9%, transparent)` | `color-mix(in srgb, #eaeeed 9%, transparent)` |
| `--ink` / `--ink-2` / `--ink-3` / `--ink-think` | `--ink` / `--ink-2` / `--ink-3` | `#1a1d1c` / `#4c504f` / `#5e6261` / `#5e6261` | `#eaeeed` / `#b4b8b7` / `#959897` / `#959897` |
| `--accent` / `--accent-ink` / `--accent-wash` | `--accent` / `--accent-ink` / `--accent-wash` | `#304f46` / `#25443c` / `#e1e8e6` | `#a8c5bc` / `#bad1ca` / `#1d2825` |
| `--aside` / `--aside-ink` / `--aside-wash` | `--aside` / `--aside-ink` / `--aside-wash` | `#4d667f` / `#415972` / `#e8edf1` | `#bacfe4` / `#c9d8e7` / `#262f38` |
| `--rule` / `--rule-2` | `--rule` 及再深一档 | `#dfdedb` / `#cac9c6` | `#2f2e2c` / `#474643` |
| `--shade` | `--shade` | `#0f1816` | `#000000` |
| `--tone-1..5` | 样张只给一张纸，五色按同一纸面重新定 | 赭褐 `#6b4a38`、赭黄 `#7d600f`、苔绿 `#4f6a1f`、靛蓝 `#3f4f9e`、梅紫 `#7d4a78` | 各自提亮 |
| `--series-cached/write/fresh` | 同上 | `#6d7d24` / `#3f4f9e` / `#8a3a5e` | `#90a13c` / `#7f9ae0` / `#c46f92` |
| `--pdf-paper` | 文档自己的白纸（两主题同值） | `#ffffff` | `#ffffff` |
| `--desk-1/2/3` | 样张的桌面渐变 | 未进产品 | 未进产品 |

三层立体感：样张把米白的深浅做成 `--canvas`（桌面）、`--rail`（外框）、`--sheet`（纸面）三级。产品里不需要窗口外面那层桌面渐变（窗口本身就是整屏），所以保留两级明度：外框（`--margin`）比纸面（`--paper`）深，浮起的东西（`--paper-raise`）比纸面亮，纸面在中间浮着。

分区说明：

- **外框**：侧栏、分支栏、页面头部、页脚——`--margin`。实底，不用半透明材质。
- **纸面**：对话正文所在的面、文件纸面、PDF 页——`--paper` / `--paper-raise`。

## 三、字体

| 用途 | 字体 | 来源与许可 | 状态 |
|---|---|---|---|
| 界面 | 系统字体（macOS 上是 SF，中文落苹方） | 系统自带，不打包 | 在用；2026-11-30 定为系统字体，Inter 已从 `package.json`、`fonts.css` 和锁文件里撤掉 |
| 正文（宋体） | 思源宋体 Noto Serif SC | `@fontsource/noto-serif-sc`，OFL | 在用；方向 C 的正文字体 |
| 正文（黑体） | 思源黑体 Noto Sans SC | `@fontsource/noto-sans-sc`，OFL | 在用（阅读设置可选） |
| 正文（楷体） | 霞鹜文楷 屏幕版 | `lxgw-wenkai-screen-webfont`，OFL，按需加载（`webfonts.ts`） | 在用（阅读设置可选） |
| 等宽 | SF Mono，回退到 JetBrains Mono、Menlo | 系统自带 | 在用 |

声明在 `src/renderer/src/fonts.css`（只用 woff2），字体栈变量是 `--ui`、`--read`、`--stack-*`、`--mono`。`--ui` 是 `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, 'PingFang SC', …`：界面用读者机器上已有的那套字，不下载。

## 四、图标

| 项 | 状态 | 说明 |
|---|---|---|
| 自绘图标 | 在用 | `src/renderer/src/icons/icons.ts`（46 个）和 `Icon.tsx`：24 格，描边 1.6，圆头。三档尺寸 `--icon-sm/md/lg` = 16/18/22px |
| Lucide | 候选 | ISC。样张页 `experiments/style-tiles/icons/lucide/` |
| Phosphor thin / light / regular | 候选 | MIT。`icons/phosphor-*/` |
| Tabler outline | 候选 | MIT。`icons/tabler/` |
| 对照表 | 候选 | `experiments/style-tiles/icons-map.json` 记录每个名字在各库里的对应图标；页面上的「图标」视图有对照表和实际界面效果 |
| 图标库选择 | 已定：**继续用自绘** | 2026-11-30 定。保持圆润风格，加立体感；做法先在样张页比较。Lucide / Phosphor / Tabler 的对照留作参考 |
| SF Symbols | 不用 | 许可只允许在 Apple 平台的原生应用里用 |
| 应用图标 | 在用 | `build/icon.svg`、`build/icon.png` |

完整的库只放在 `experiments/style-tiles/vendor/`，不提交；用到的 SVG 连同 LICENSE 复制到 `icons/<库>/`，这部分提交。

## 五、动效

| 项 | 位置 | 说明 |
|---|---|---|
| 手感 | — | 只用 smooth，弹簧 bounce = 0。用户在样张页上认可了这一档 |
| 弹簧求解和预设 | `src/renderer/src/motion.ts` | quick、pop、layout、panel、content 五组预设；Motion 用的 transition；`prefersReducedMotion()` |
| CSS 变量 | `styles.css` 的 `:root`（由 `pnpm motion:tokens` 生成） | `--motion-instant/quick/pop-in/pop-out/layout/panel-in/panel-out/content/wash-hold/wash-fade/spin/pulse/blink`，`--ease-spring-quick/pop/layout/panel`，`--ease-out/in` |
| 关键帧 | `styles.css` | `pop`（浮层）、`panel-right`（右栏）、`rise`（新内容）、`spin`（转圈）、`jump-mark`、`blink`、`process-pulse` |
| 退场组件 | `src/renderer/src/Presence.tsx` | 包了一层 Motion 的 AnimatePresence；变体有 pop、panel、rise、collapse、fade；开启「减少动态效果」时自动只剩 fade |
| 常驻展开收起 | `Presence.tsx` 的 `presence(kind, open, …)` | 摊到 `motion.*` 上，供不卸载、只切换开关的面板用（右栏、左栏）；`data-state` 交给 CSS |
| 列表行 | `src/renderer/src/Row.tsx` | 一行列表：入场是 CSS 的 `.row-in`（0fr → 1fr），退场是 Motion 的 collapse；`axis="x"` 用于横向托盘；`layout` 让相邻行用 layout 弹簧让位（左栏对话、项目组） |
| 列表容器 | `src/renderer/src/PresenceList.tsx` | 只做两件事：`AnimatePresence initial={false}` 留住退场中的行；`useListSettled()` 告诉行「这是一次恢复还是一次到场」，启动时恢复的几十行不各演一遍入场 |
| 非入场非退场的手感 | `src/renderer/src/pop.ts` | `useHeld`（退场期间留住已被清空的位置或文字）、`useSwap`（就地换字，新旧两词交叉淡化）、`exitMs`（退场时长，含减少动态效果时的取值） |
| 图标互换 | `src/renderer/src/SwapIcon.tsx` | 复制→对勾、发送→停止这类原地换字形：两个图标同框，只换不透明度，按钮尺寸和热区不动 |
| 选择后的浮层 | `src/renderer/src/PickChip.tsx` | 选区旁的「分支 / 存入笔记 / 引用」：外层落在选区末端、量过之后把盒子留在所属纸面内（右沿 ≤ 纸右沿 − 8px，放不下就往左让，永不跨纸的边沿），内层 `pop` 变体从选区长出、缩回选区 |
| 动效库 | `motion` 14.14，MIT | 用于退场和布局动画 |
| 统一性测试 | `tests/motionTokens.test.mjs`、`tests/motion.test.mjs`、`tests/pop.test.mjs` | 写死时长或曲线就失败；例外写在测试里，并注明原因 |
| 截图工具 | `e2e/motionShots.mjs`、`e2e/motionOverlayShots.mjs`、`e2e/motionAreaShots.mjs` | 分别对应基础层、浮层、左栏/笔记/设置：截入场中途、终态、退场中途，以及开启「减少动态效果」时的同一组帧 |
| 行为测试 | `e2e/motion-thread.e2e.mjs`、`e2e/motion-overlays.e2e.mjs`、`e2e/motion-rail.e2e.mjs` | 连点五次不留残影、右栏让位后中栏确实变宽、退场中节点还在、文件还原与淡入同帧、减少动态效果下只有不透明度在变 |

两条实现约束，改的时候容易踩：

- **嵌套的 `Presence` 不会播内层退场。** Motion 在父节点离场时原样留住子节点，于是内层永远收不到「关闭」。外层用 `fade` 负责退场，内层改用 CSS 入场（`.pop-in`、`.panel-in`、`.rise`）——确认框、快速打开、设置面板、格式浮层都是这么做的。
- **面板让位靠负 margin。** 右栏这类会挤压相邻栏的面板，`presence` 在入场时把宽度写成负 `margin-right` 再收到 0，相邻栏因此全程跟着走，而不是结束一瞬间跳一下。`.shell` 用 `overflow: clip` 而不是 `hidden`：`hidden` 仍是滚动容器，焦点落进浮层时会把整窗横向推开几像素。

## 六、形状、尺寸、层次

| 变量 | 值 |
|---|---|
| 圆角 `--r-xs/sm/md/lg/xl` | 4 / 6 / 10 / 14 / 22px（嵌套时按同心规则取：内圆角 = 外圆角 − 间距） |
| 阴影 `--shadow-1/pop/sheet`、`--scrim` | 由 `--shade` 派生；纸面层次靠 `--shadow-sheet` |
| 控件高度 `--ctl/ctl-sm/ctl-xs` | 30 / 26 / 20px |
| 字号 `--fs-2xs..lg` | 12–16px；正文 `--fs-read` 随阅读缩放 |
| 布局 | `--rail-w` 220px；笔记启动钮 `--note-dock-*`（`--note-slot` 是它在中栏右侧占的槽，`--note-slot-edge` 是列窄于中栏时两侧让出的宽度；对话的标题 / 正文列 / 输入框、文稿的页眉 / 工具栏 / 纸面都从它算，纸和列因此保持居中，右侧永远留出这条槽） |

## 七、共用组件

| 组件 | 用途 |
|---|---|
| `Icon` | 所有图标 |
| `Spinner` | 进行中的转圈 |
| `Select`、`ThinkSelect` | 模型、思考、权限三个选择器 |
| `Confirm` | 二次确认 |
| `Notice`、`ErrorNote` | 短暂提示和错误 |
| `QuickOpen` | 快速打开 |
| `HoverNames` | 悬停名字提示 |
| `NoteFormatBar` | 笔记格式浮层（马克笔、字色） |
| `InlineText`（`inlineRender.tsx`） | 标题和预览里的单行文字与公式 |
| `Presence`、`presence()` | 退场；常驻面板的展开收起 |
| `Row`、`PresenceList` | 列表行的入场与退场；容器留住退场中的行 |
| `SwapIcon` | 原地换图标（复制 → 对勾） |
| `DragStrip`（`DragStrip.tsx`） | 唯一能拖窗口的东西：没有子元素、绝对定位在每个页头顶部那条空白里的空条（`-webkit-app-region: drag`）。容器一律不拖 —— 拖窗区会继承、会盖住自己的子元素，一个渐隐带就吃掉过整排工具栏按钮（performance.md §十） |
| `PickChip` | 选区旁的操作浮层 |
| `MarkdownView`、`Figure` | 回答和笔记的同一套渲染 |
| `Row` 的左栏入口行（`.rail-entry`） | 论文库、文稿两个去处：图标 + 名字 + 右侧计数（`--fs-2xs`，`tabular-nums`）；中栏当前所在的这一处用 `is-here`（`--margin-raise`）实心抬起，是左栏唯一的一处实心底色 |
| `LibraryView`（`LibraryView.tsx`） | 中栏的论文库：标题 + 篇数 + 导入，项目筛选行，一张浮起的纸上一行一篇；行内是题名 / `作者 · 年份` / 所属项目 / 状态；失败行带重试，删除走 `Confirm` |
| `papersList.ts` | 论文库的纯逻辑：排序、筛选、状态文字、按事件更新列表；`tests/papersList.test.mjs` 守着。`byline` 在这里把作者读时清洗（`cleanAuthorLines`），磁盘上的行不改 |
| `shared/paper.ts` 的 `cleanAuthorName` / `cleanAuthorLines` | MinerU 从 PDF 抠出来的作者行带着机构上标（`Yunliang Qi<sup>a,1</sup>`）：去掉 `<sup>/<sub>` 及其内容、其余标签、脚注记号（`*` `†` `‡` `§` `¶` `#` 与 U+2217 `∗`）、粘在名字上的机构编号、两端标点与多余空白。`byline`、引用选择器、`paperToReference`（进参考文献表的作者）、`parseAuthorLines` 都用它；幂等，读时清洗，磁盘上的作者行不改写。`tests/paperAuthors.test.mjs` 守着 |
| `ManuscriptsView`（`ManuscriptsView.tsx`） | 中栏的文稿列表：标题 + 篇数 + 新建文稿，项目筛选行（复用论文库那套），一张浮起的纸上一行一篇；行内是题名 / `项目 · 字数 · 相对时间`；行的更多菜单是 在访达中显示 和 删除 |
| `ManuscriptView`（`ManuscriptView.tsx`） | 中栏的一份文稿：页眉一行（回列表、标题、`已保存`/`保存中`/`保存失败` + `重试`、右栏收起时的 `对话`、`导出`），下面整块交给编辑器（编辑器自带纸面与工具条）；缺失、版本不认识、读不了三种状态各是一张纸 |
| `writing/ReferencePicker.tsx` | 「引用文献」浮层：搜索框 + 论文库行（`paperToReference`），底部 `从 .bib / .ris 导入` |
| `writing/exportMenu.ts` | 导出菜单的四项（Word / PDF / LaTeX / Markdown）与扩展名，一处定义 |
| `manuscriptList.ts` | 文稿列表的列文字：`1 234 字`、`项目 · 字数 · 时间` 一行 |
| `writing/HistoryPanel.tsx` | `历史` 挂出的版本列表，和选一行之后换上来的只读比较页（`返回` / `恢复此版本`） |
| `writing/historyGroups.ts` | 历史面板的纯逻辑：按读者自己的日子分组、相邻版的字数差、时间与原因的文字（`tests/writing/historyGroups.test.mjs`） |
| `main/writing/importDocx.ts` | 导入 `.docx` 的纯逻辑：后缀检查、落盘的名字、读不完就不留文件夹（`tests/writing/importDocx.test.mjs`） |
| `shared/writing/manuscripts.ts`、`writing/autosave.ts` | 文稿的纯逻辑：命名去重、标题、字数、排序筛选（`tests/manuscripts.test.mjs`），以及 800ms 去抖的保存（`tests/autosave.test.mjs`） |
| `settings/Instruction.tsx` | 指令页的三个提示词槽位（主对话、分支、图示）：一行标题（名字 + 一颗状态标签 + token 数 + 一颗按钮）加一个与文字同高的 `textarea`；标签是 `内置` / `已修改` / `有新的内置版本`，按钮随之是 `恢复内置` / `改用内置` |
| `shared/prompts.ts` 的 `hasNewerBuiltin()`、`settledOverrides()` | 槽位状态的纯逻辑：保存时给每个覆盖值记下当时内置文本的短哈希（`Preferences.promptBasis`），之后内置换版也能判准；`tests/prompts.test.mjs` 守着新写的、旧设置没有字段的、内置换版三种情况 |

## 七之二、左栏与论文库（2026-12-01）

左栏顶层从「栏分组」变成「去处」：`论文库`、`文稿` 两行在 `旁问` 之下，名字右侧是篇数；项目、对话两个分组仍在下面，折叠、重命名、删除、拖出文件等原有行为不变。设置仍在底部，键位 `⌘,` 写在行尾，页面里也真的接了这颗键。

`笔记` 在左栏没有入口：笔记只从右下角的启动钮打开（`⌘J`），`e2e/dragRegions.e2e.mjs` 断言左栏没有这一行。

论文库占据中栏，和打开一个文件同一个位置：选一个对话就回到对话，再点 `论文库` 回到列表，列表的筛选和滚动都还在。行的状态是流水线自己给的：解析 / 整理 / 翻译带阶段和计数，完成不显示状态，失败显示原因并可重试；已完成但有段落欠账的显示 `N 段未译 · N 段待译`。点一行打开原 PDF（`aside://paper/<id>/source.pdf`，支持 Range），文件头显示论文题目而不是 id。题名这一栏在 MinerU 给出标题之前用导入时的文件名（`meta.fileName`，导入那一刻存下的 `basename`）：排在解析中的行显示 `开题报告.pdf`，不是内容哈希。

截图（浅 / 深）：`/tmp/aside-e2e/shots/rail/` 下的 `rail-*.png`、`library-*.png`、`library-empty-*.png`、`library-filter-*.png`、`notes-panel-*.png`，由 `e2e/railShots.mjs` 生成。

## 七之三、文稿（2026-12-01）

左栏第三行是 `文稿`，和 `论文库` 同样的入口行（图标 + 名字 + 篇数）。中栏的文稿列表沿用论文库那张纸的说法：抬头一行标题、篇数、`新建文稿`，同一行项目筛选，下面一行一篇。一行说清一份文稿是什么：题名（`title` 节点的文字，空则文件夹名），第二行是 `项目 · N 字 · 相对时间`；纸的高度跟着行数走，一篇不留一张空纸，底部给笔记小圆钮留出的空间放在滚动容器上而不是纸上。行的元信息在不悬停时贴齐纸的右边；悬停时它向左让出「更多」的位置（位移 32px，是 transform，不改行宽），菜单里是 `在访达中显示` 和 `删除`。

一份文稿的视图：页眉只有一行——回列表的箭头、标题、保存状态、`导出`；页眉、工具条和纸面共用同一条左右边，在中栏里居中（`writing/pageLayout.ts` 的 A4 宽度、2.5cm 页边距和 16cm 行宽，测试守着它与导出版 `layout.ts` 一致）。窄栏时先缩页边距：纸面宽度是「A4 宽，或栏宽减两倍留白」里的较小者，页边距从 2.5cm 按剩余空间收到 24px，之后行宽才跟着变窄，页眉的文字内边距用同一个 `--sheet-pad`，所以头和纸上仍是同一条边。保存状态是三种字（`已保存`、`保存中` 带转圈、`保存失败` + 红色 `重试`），不是一个浮出的提示。`导出` 点开是四项菜单，菜单以右边缘对齐导出按钮，右边界不超出页眉；导出进行中按钮变成 `导出中`，不可重复按。正文和它的工具条属于编辑器（`writing/editor/editor.css` 的 `.we-*`），这一层不给纸面加样式：工具条和页眉是同一块 chrome：底色是页面的 `--paper`，工具条那一行用 `box-shadow` + `clip-path` 出血到整栏宽，看不到左右边，下沿留一条 24px 同色带（带上的 `::after` 渐隐只画在工具条自己的盒子里，不越过窗格：出血只是绘制、不是盒子，滚动区的 `scrollWidth` 与 `clientWidth` 相等，没有横向可滚动量把整栏推走）；控件仍对齐纸上的文字列。它在编辑器滚动区里吸顶，按钮间距 4px、分组用细线分隔，悬停半秒在按钮**下方**出现名字和快捷键（`data-name`，走 `HoverNames`；页头和工具条里的提示 `preferBelow`，不盖住标题）。审阅按钮的计数徽标中心落在图标框右上角，带一圈纸色描边与笔画隔开。工具条始终只有一行：放不下的分组从右往左整组收进最右边三点图标的「更多」，菜单是 `--shadow-pop` 的纸面，每项是图标加名字（带快捷键的再带快捷键）；`ResizeObserver` 在绘制前量好，宽度变化不闪。表格工具条是上下文，不是一组动作：它排在最后才被收起。纸面按 A4 的比例排，打开文稿即聚焦，光标停在正文开头。编辑器里的公式面板优先放在公式下方，下方不够就翻到上方，并且不盖住光标所在的那一行（`floating.ts` 的 `avoid`）。

`引用文献` 浮层是 `--shadow-pop` 的纸面，上面一个搜索框，下面论文库的行（题名 + 作者年份），底部是 `从 .bib / .ris 导入`；导入的行带着 CSL id 附在同一个列表下面。

新增的界面资源：`aside://manuscript` 自定义协议（读文稿 `assets/`），`ManuscriptsView.tsx`、`ManuscriptView.tsx`、`writing/ReferencePicker.tsx`、`writing/exportMenu.ts`、`manuscriptList.ts`，样式在 `styles.css` 的「文稿」一节（`.manuscript-*`、`.reference-*`）。新增一个图标：工具条溢出的「更多」用 `more`（三点，`icons.ts`）。其余沿用：文稿入口用 `book`，新建用 `plus`，导出菜单的 `export`，引用用 `cite`，删除用 `trash`，列表行的更多用 `chevron`。

截图（浅 / 深）：`/tmp/aside-e2e/shots/writing/` 下的 `manuscripts-*.png`、`manuscript-*.png`、`export-menu-*.png`、`reference-picker-*.png`，由 `e2e/writingShots.mjs` 生成。

## 七之四、导入 Word 与版本历史（2026-12-02）

列表页眉的 `新建文稿` 右边多了 `导入 Word`，用的是同一颗按钮的说法；把 `.docx` 拖到列表那张纸上也是同一条路（拖进来时纸的边缘亮起，别的后缀不接）。导入在纸上占一行，和文稿行同高：转圈 + 文件名，右边是它要落进的项目；失败的那一行把原因写成第二行（`--danger`，一行省略号），`×` 不悬停也常在，关掉这一行就回到原来的列表——错误留在读者正看着的地方，不弹提示。导入中列表不空：纸按「有这一行」的高度排，读者离开再回来，导入照常完成，不把人拉回文稿页。

一份文稿的页眉里，`历史` 在 `导出` 左边，图标是 `restore`（回转箭头）。它挂出的面板是 `--shadow-pop` 的纸面、右边缘对齐按钮、`useDismiss`：一天一组（`今天` / `昨天` / `12 月 1 日`），一行是 `时间 原因 字数 增减`——`原因` 只说读者自己造成的那些（`手动`、`恢复前`、`导入`、`改写前`、`导出`），自动快照不写；`增减` 是相对下一行的字数差，最旧的一行是 `—`。选一行换上只读的比较页：同一条页眉下多一行 `返回 · 今天 15:40 恢复前 · 恢复此版本`，纸面几何和编辑器同一套（`writing/pageLayout.ts`），正文按块的增删和词级的增删两级标：新增是 `--accent-wash` 加一条下划，删除是 `--danger-wash` 加贯穿线，整段增删在行首多一条 2px 的色边。比较页替换纸面而不卸载编辑器，`返回` 回到原处（光标、撤销栈都在），`Esc` 是同一个动作。 各行同一套列：`.history-days` 定列，`.history-day` 与 `.history-row` 都是 `subgrid`，数字列 `tabular-nums` 且不折行，列宽按最宽项（评审 U7）。

新增的界面资源：`ManuscriptsView` 的导入行与拖放，`ManuscriptView` 的 `历史` 按钮，`writing/HistoryPanel.tsx`（版本列表与只读比较），`writing/historyGroups.ts`（按读者自己的日子分组、字数增减、时间与原因的文字，`tests/writing/historyGroups.test.mjs` 守着），`manuscript-import-button`、`.manuscript-importing*`、`.history-*` 的样式在 `styles.css`。图标沿用 `restore`（`历史`）、`book`（`导入 Word` 和导入行）、`close`（关掉失败的那一行）。

截图（浅 / 深）：`/tmp/aside-e2e/shots/io/` 下的 `manuscripts-import-*.png`、`manuscripts-importing-*.png`、`manuscripts-import-error-*.png`、`history-panel-*.png`、`history-compare-*.png`。

## 七之四、写作界面打磨（2026-12-02）

这一轮只动写作相关的那几块：一份文稿的页眉、工具条、纸面与目录，选区的 `改写` / `问` 与改写的每个状态，版本比较页，文稿列表的导入行，输入框的三个选择器与未配置模型的状态，设置里「未填 Key」。规则按 Apple HIG 与 `design.md`：同心圆角、网格间距、只动 `motion.md` 清单里的动效、只用现有令牌（没有新增变量）。

- **一条左边缘**：工具条、页眉、操作带、比较页页眉和纸上的正文共用同一条左右边。实现上不用 `--sheet-pad` 直接当 `padding`——这个令牌里的 `100%` 会按元素的包含块（中栏）算，而纸面按自己的宽度算，两者差一条滚动条的宽度；工具条、操作带和比较页页眉改成从自己的宽度重写同一条 `clamp()`（`editor.css` 的 `.we-bar`，`styles.css` 的 `.we-actions`、`.history-compare-bar`）。工具条右侧的 12px 只算宽度预算：控件是从左排满的，右边从不贴字。
- **页眉窄宽**：`.manuscript-head` 是容器查询的容器；≤620px 时 `历史` / `导出` 只剩图标（`aria-label` + `title` 带着名字），`已保存` 收成一个 6px 的点（`title` 与无障碍名保留），标题最小 56px，不再被挤成 0 宽。页眉、工具条、纸面都加进 `min-width: 0` 的链条，纸面另有 `max-width: 100%`：宽表格在纸内横向滚，纸不再被撑出栏外。
- **目录**：从灰底卡片改成纸排——无底色、无圆角，宋体、与正文同一套行距，标题行 `目录` 用小号黑体 `--ink-3`；选中时只加一层 `--accent-wash`。
- **样式菜单**：在标题行时行上的标签仍是 `标题`；文稿标题这一项只在它能生效时出现（在标题行上它以行上的标签表示，不再作为一项菜单）。
- **`更多`菜单**：每一段前面有分组名 `样式 / 格式 / 结构 / 插入 / 审阅 / 表格`（同一类只出现一次）；工具条从 4px 间距收到 2px，分组分隔线两侧各收 1px，窄栏时最后那组不再无谓地折进菜单；折起的组要回行上时需要多 16px 的余量（`FOLD_SLACK`），徽标或禁用态不会让一个控件在行上与菜单之间反复跳。
- **浮层**：工具条的三套浮层（样式、更多、审阅、引用）入场从按钮的位置长出来（`--origin-x/y`），`--motion-pop-in` + 弹簧；面板仍是 `--paper-raise` + `--shadow-pop` + `--r-md`。
- **选区与改写操作带**：`改写` / `问` 是纸面 chip（不再是实底朱红；`问` 带引号图标）。点 `改写` 之后，请求行与它的每个状态（`改写中 取消`、`N 处建议 定位`、`改写失败 重试`）都在页眉与工具条之间的**操作带**里（`.we-actions`），不再浮在选段上：任何宽度下都不盖住一行字。操作带占用编辑器视口的高度，编辑器在同一个 `ResizeObserver` 回调里按同样的像素补偿 `scrollTop`（`scroll-behavior` 让开一帧），所以被选中的那一段在打开、关闭时都不动（e2e 断言 ≤2px）。窄栏时预设一行、输入框另占一行。
- **建议样式**：插入的下划线从 1px/45% 加到 1.5px/55%：纸上的 12pt 汉字下面，1px 的线读成了作者自己画的下划线。
- **比较页**：标题用编辑器的 `.manuscript-title`（宋体 20pt/700 居中），章节编号来自 `numberDocument`（`data-number`，`摘要` 这类 `numbered:false` 的不带），目录按新的纸排样式渲染，整页淡入 0.16s；页眉与正文同一列，`恢复此版本` 与 `导出` 同一右沿。块间距不再有比较页自己的一套（原先把段、标题、列表压到 `0 0 0.55em`）：`.history-prose` 上的那组覆盖删掉，段 `0.55em`、标题 `1.5em`、列表 `0.5em` / 项 `0.2em` 全部来自 `.we-prose` 的同一套规则（e2e 在编辑器与比较页各量一次，差 ≤0.5px）。
- **文稿列表**：`导入 Word` 降一级（`btn-quiet` + `file-plus`，最小宽 114px，转圈时不跳）；导入中那一行左侧 2px 的 `--accent` 竖边、文件名后 `正在读取`；失败那一行换成 `--danger` 竖边，重试/关闭仍在原处；拖放时纸的边缘亮起一层 `--accent` 40% 的环并把阴影加深一档（原来只深一档底色，等于看不出）；同一标题出现两次时，行的末段从相对时间换成 `HH:mm`（`duplicateTitles` / `rowStamp`，`tests/manuscriptList.test.mjs`）。
- **输入框**：没有可用的模型时不再拿一块「未配置模型 / 去设置」顶掉发送盘——发送位置没有可按的东西，状态和它的门放在输入框下面那一行（`.stats-line.composer-unready`，与用量行互斥）；选择器放不下名称时只剩图标，绝不截成单字：`Composer` 量 `.composer-picks` 带名称时的自然宽度（隐藏副本、`width: max-content`），大于输入框脚部剩余宽度（脚宽减回形针、发送盘和两处 column-gap）时写 `data-narrow="true"`，没有固定阈值；窄态按钮 26×26、`--r-sm`，只留 `.select-icon`（预设 `sliders`、思考 `think`、权限 `settings`），名称在 `data-name`（`HoverNames`）和 `aria-label` 里，没有原生 `title`（评审 U5，2026-12-02）。
- **设置**：「未填 Key」的点由空心改实心 `--ink-3`（实心＝有状态，空心＝没有），三个状态都在行的第一行基线上，离 `›` 12px。

新增与改动的界面资源：`writing/ManuscriptActions.tsx` 的操作带（`.we-actions`、`.write-acts`），编辑器工具条的 `.we-menu-group` 与 `--origin-x/y`，`manuscriptList.ts` 的 `duplicateTitles` / `clockTime` / `rowStamp`，`Select.tsx` 的 `initial`，`setting` 页的 `.key-state`。没有新增令牌，也没有新增图标（沿用 `file-plus`、`quote`）。

截图（浅 / 深，900 / 1280 / 1728）：改前在 `/tmp/aside-e2e/shots/ui/before/`，改后在 `/tmp/aside-e2e/shots/ui/after/`，同一组名字一一对应：`ui-manuscript*`、`ui-manuscript-900/1728-*`、`ui-more-menu-*`、`ui-style-menu-*`、`ui-export-pending-*`、`ui-selection-*`、`ui-rewrite-bar*`、`ui-rewrite-running-*`、`ui-rewrite-failed*`、`ui-suggestions-*`、`ui-history*`、`ui-list*`、`ui-list-drop-*`、`ui-importing-*`、`ui-import-error*`、`ui-composer*`、`ui-settings-key*`，由 `e2e/writingShots.mjs` 生成（`ASIDE_SHOTS_DIR` 指定目录）。几何与状态的断言在 `e2e/ui-polish.e2e.mjs`（真实点击；工具条/页眉/正文同一条边、操作带与选段的行交集为 0、选段位移 ≤2px、比较页的标题块与编号与块间距、文稿列表三处的左沿、导入失败行的竖边与拖放环、三处建议数同源、未配置模型的统计行、同名两行用时刻区分）。

验收（同一天二轮）改了五处：

- **改写要求输入框**：原来没有写 `border`，浅色下露出 UA 的字段边框，叠上聚焦的 1px 内环就成了双线深框。现在静止 `1px solid var(--hair)`、聚焦只把这条线换成 `--accent`（`outline: none`，无内阴影），深浅两色是同一条 1px 线。
- **建议数一处说法**：导出菜单底部的 `1 条建议未处理` 改成与操作带一致的 `1 处建议`；`先审阅` 从下划线链接改成 `btn-quiet`（20px 高、菜单的 4px 步长），不再是第五种按钮形态。
- **文稿列表一条左沿**：页眉行与筛选行的内边从 32/28px 收到卡片行自己的 16px，`文稿`、第一个筛选词、第一行的标题在 900 / 1280 / 1728 三个宽度上都落在纸面左沿 +16（e2e 断言 ≤1px）。
- **`改写中` 的转圈**：状态行里重新放进 `Spinner`（`aria-hidden`，文字是名字），截图脚本的三个 `screenshot` 都加了 `animations: 'allow'`——Playwright 默认 `disabled` 会把无限循环动画按到初始帧，静态的环看起来像没在转。
- **比较页的块间距**：见上面「比较页」一条。

两处依赖已经接上：编辑器句柄的 `pendingSuggestionCount()` / `openReview()`（导出菜单的 `先审阅` 现在打开工具条的审阅面板，三处建议数读同一个函数）和主进程 `package.ts` 的短文案（`不是有效的 Word 文档`）。`Margin.tsx` 的默认宽度从 360 改成 430 之后，1280 宽时工具条最后一组会折进 `更多`；右侧面板的入场动画让中栏在头两百毫秒内变窄，折叠在这段时间里发生一次、不回落。e2e 的 `barAction` 先等中栏宽度与各组折叠状态连续两帧不变再读、再点（栏宽停在 21cm 上限期间不动，不能当稳定信号）。这一轮把工具条的组间距从 4px 收到 2px、分隔线两侧各收 1px，让同一宽度下最后一组仍留在行上；面板宽度本身不在这份资产里。

## 七之五、参考文献（2026-12-02 第三轮）

参考文献列表的每一条都能编辑：条目末尾是缺字段标签 `缺 期刊 · 页码`（`--ink-3`、`--fs-2xs`，只在编辑器里，导出不带），整行悬停 `--fill-hover`、`--r-sm`，`data-id` 写文献 id。

文献编辑浮层从条目长出，`Presence kind="pop"`、`--paper-raise`、`--shadow-pop`、`--r-md`，放在 `styles.css` 的 `.reference-edit*`。每一行共用同一个两列网格：标签列 64px 右对齐（`--ink-3`），输入列从同一条左边线起。`DOI` 也占标签列，输入后跟 `查找`（DOI 为空时多一个 `按标题查找`），右边线与下面字段的右边线重合；候选行紧贴顶行之下。字段是 `类型`（用现有 `Select`）、`作者`（一行一个）、`题名`、随类型变的 `期刊 / 会议录 / 出版者 / 学校 / 网站`、`出版地`（只在专著和学位论文显示）、`年 卷 期 页码`（`年` 占标签列，其后的输入在输入列里排成一条，窄了才在输入列内折成两行）、`URL` 独占一行。输入框沿用 ui-polish 的字段规则：静止 1px `--hair`，聚焦换 `--accent`，无 outline、无内阴影（`.rewrite-input` 同一条）。字段区滚到底时最后一行不贴边（底部留一个行距的内边距）。候选块、错误行、底部预览与按钮行都从浮层内边距起。底部是实时 GB/T 预览和 `取消` / `完成`，整块可滚，头和底不滚。

引用页码浮层 `.citation-sheet` 是一个两层的小 popup：`页码` 输入、该条的一行打印文本（截断）、`编辑文献`。它和文献浮层都不新增颜色、图标或令牌；高亮用 `--accent-wash` 的 1.2 秒淡出。

导出菜单底部沿用 `.manuscript-export-state`：有不全文献时多一行 `N 条文献不全` + `查看`（`btn-quiet`）。

新增的界面资源：`writing/references/ReferenceSheet.tsx`、`CitationSheet.tsx`、`referenceFields.ts`（表单 ↔ CSL 的纯逻辑）、`referenceFill.ts`（自动补全的手工修改守卫），`editor/bibliography.ts` 的缺字段标签与 `data-id`，`styles.css` 的 `.reference-edit*` / `.citation-sheet*` / `.we-bib-missing`；主进程 `writing/references/{lookup,ipc}.ts`，假服务 `e2e/fakeDoi.mjs`。没有新增图标。

截图（浅 / 深，1280 与 900）：`/tmp/aside-e2e/shots/refs/` 下的 `reference-edit-*`、`reference-candidates-*`、`citation-sheet-*`、`export-missing-*`，由 `ASIDE_REFERENCE_SHOTS=1` 时的 `e2e/writing-references.e2e.mjs` 生成。场景在同一个文件（自动补全、自动补全与手改的先后、缺字段标签与按标题查找、Crossref 排序与预印本、Esc / ⌘Enter、引用页码与 ⌘Z 与 .docx、404 / 500 / 断网、取消与换文稿、导出菜单的查看、900 宽不裁）。

## 七之六、列表行与两处页眉（2026-12-02 第四轮）

这一轮只动列表行与两处页眉的形状和排布，不改信息层级：

- **同心圆角**：悬停 / 选中的填色必须是它在的那张纸自己的圆角——要么整张纸变色，要么填色四边等距内缩、圆角 = 纸的圆角 − 内缩。`.library-sheet` 原来 `padding: 8px 0`，行填色上下露出纸的白色圆角、左右又顶到纸边；现在纸四边都是 `--sheet-gutter`（4px），行 `padding: 4px 12px`、`border-radius: calc(var(--r-md) - 4px)`，填色四边都离纸边 4px。行的字仍在 16px 上（4 + 12），和页眉、第一行对齐同一条线。`.note-row` 的圆角改成 `--r-lg - 8px`（笔记纸 14px、列表内距 8px）；`.reference-row` 一样。菜单一族（`.library-menu-row`、`.history-row`、`.select-option`）统一成 `--r-md - 4px`——本来就对，这次写成一个式子并注明是同一条规则。
- **行的右端一个槽位**：原来论文库把状态写在行里、操作绝对定位压在行右端，宽一点的状态（`1 段未译`）必然被按钮盖住。现在 `.library-tail` 是一个 grid 单元格，静止时放状态（`.library-tail-idle`），悬停 / `:focus-within` 时状态 `opacity: 0`、操作（`.library-row-acts`）`opacity: 1`，同一个位置交叉淡入淡出（`--motion-instant`），单元格宽度取两者较宽的一个，所以三颗按钮的失败行也不会压到字。操作在不显示时 `pointer-events: none`，不会接到看不见的点击；失败导入行用 `data-acts="shown"` 常显它的 `×`（清掉失败行的唯一入口），不再靠 `translateX(-32px)` 把项目名挪开。侧栏的对话 / 项目行同一个规则。文稿列表行的 `HSISR · 7 字 · 2 分钟前` 与 `更多` 是同一个槽位的两半，与论文库一致。标题 / 作者行 `min-width: 0` 加省略号，窗口再窄也只截字，不挤右端。
- **页眉的一对按钮**：`新建文稿`（`btn-secondary`）与 `导入 Word` 身高 30、内边距都是 `0 12px`、`--r-sm`、1px `--rule` 边、图标与字 6px、基线相同，两者间距 8px（`.library-head-row` 的 `gap` 从 12 收到 8，`文稿` 与篇数之间的距离改由 `.library-count` 的 `margin-right: 4px` 给，所以「一对按钮」和「标题 + 数据」读成两步而不是三步）。两边只有底色不同：`新建文稿` 是 `--fill-hover` 的主动作底，`导入 Word` 静止时不着色、悬停 `--fill-hover`（见 §七之七）。
- **筛选行的光学对齐**：`.library-filter` 的 `padding-inline` 从 16 收到 8，`全部 / HSISR` 的字与 `文稿`、行标题同一条 384px，选中块的灰底向左出血 8px 到页边（内容对齐、填色出血）。笔记面板的 `本对话 / 全部` 本来就是这一形状，没改。

截图（浅 / 深，1280）：`/tmp/aside-e2e/shots/lists/`，命名 `<页>-<状态>-<before|after>-<theme>.png`，由 `e2e/listShots.mjs` 生成（`ASIDE_SHOT_PASS` 区分改动前后，`ASIDE_SHOTS_DIR` 指定目录）。场景：论文库静止 / 悬停 / 所属项目菜单、文稿列表静止 / 悬停 / 页眉 / 页眉悬停、文稿页眉、导出菜单、笔记列表、侧栏对话与项目、引用文献浮层、选择器菜单。同一脚本在控制台打印每处「行 ← 纸」的盒子与圆角，改动前后可以直接对照（论文库行：`radius 0px` → `6px`，四周内缩 0 → 4px）。

## 七之七、评审 U10/U11/U15/U16（2026-12-02 第五轮）

`docs/plan/ui-review-2026-12-02.md` 的四条，改的都是同一类事：一处灰色要能读出它是什么，一排按钮要读成一排，左栏要只有一个「当前」。

- **输入框自己的底色（U10）**：新增 `--fill-field`（`--ink` 9%，浅深两套都由墨色混出），只用在笔记面板的搜索框（`.note-search input`）。它原来用 `--paper`，在笔记纸（`--paper-raise`）上是一块比纸还暗的洞，和悬停行（`--fill-hover`，墨 5.5%）只差一点点，读成一片连续的灰。现在搜索框 9%、悬停行 5.5%、纸 0，三级各差一档。其他输入框这一轮不动：`.rewrite-input`、`.reference-edit-input` 仍是 `--fill-hover` + 1px `--hair` 的字段规则。
- **筛选项按字等距（U11）**：`.library-filter` 的 8px 出血本来是对的（选中块的灰底向左出血到页边，字仍在 384px 那条线上），错的只是判据——量底色盒子会把出血算成间距。现在断言量的是每一项**文字盒**的左沿与右沿：论文库与文稿的 `全部 / HSISR / 综述` 相邻字间距都是 18 / 18px，笔记面板的 `本对话 / 全部` 是 16px，都等距。样式没改。
- **页头动作同一形状（U15）**：`导入 Word` 原来只有 `btn-quiet` 的字，`新建文稿` 有底有边，同一排读成一个按钮加一个链接。现在 `.manuscript-import-button` 补上 `1px solid var(--rule)`，两边高 30、圆角 `--r-sm`、内边距 `0 12px`、边框 1px 全部相同，只有底色不同（主动作 `--fill-hover`，次动作静止无色、悬停 `--fill-hover`）。论文库的 `导入` 本来就穿 `btn-secondary`，与这一对同一套尺寸；断言把三者放在一起量。
- **左栏只有一处实心（U16）**：拆成两个类。`is-active` 保持原义「右栏正在用的对话」（`writing.e2e`、`harness.switchTo`、`projectFile` 等都依赖它），但只加粗文字（`--ink`、500），不再填底。新增 `is-here` 是左栏唯一的实心底色（`--margin-raise`），属于中栏正在显示的东西：论文库、文稿列表、文稿页（这三个是入口行），以及中栏开着的那场对话（文件页也算，因为文件属于它的对话）。所以论文库页左栏只有 `论文库` 一处实心，文件页只有那场对话一处，文稿页只有 `文稿` 一处。

断言在 `e2e/ui-review.e2e.mjs`（真实点击与计算样式）：`笔记面板：搜索框与悬停行不是同一种灰，筛选项文字等距`、`论文库与文稿：筛选项文字等距，选中底色只向外出血`、`页头动作按钮：同一种形状、高度、内边距与边框`、`左栏：只有一处实心选中，属于中栏当前显示的东西`，以及负责人这一轮加的一条 `中栏滚动容器与中栏同宽`（给笔记钮让位的 padding 只能在滚动容器里面，容器本身与中栏左右沿对齐；对话、文件、论文库、文稿页各量一次，对话另在开分支栏时量一次）。

截图：`/tmp/aside-e2e/shots/tour/` 的 `08-notes-list-*`（搜索框）、`09/10-manuscripts-*`（页头一对按钮）、`01/02-library-*`、`27/28-*-empty-*` 与 `/tmp/aside-e2e/shots/lists/` 的同名 `-after-` 对，均由 `e2e/uiTour.mjs`（`ASIDE_TOUR_ONLY=library,notes,manuscripts,empty`）与 `e2e/listShots.mjs` 生成。

## 七之八、写作表格（2026-12-04）

工具条的「表格」（今天收在「插入」菜单的第一组里，也仍可自己在工具条上占一行）不再固定插一张 3×3，这一轮是表格自己的三处界面：

- **尺寸选择器**（`.we-table-picker`，`data-landmark="popover"`）：8×8 的方格，每格 15px、间距 2px、2px 圆角、边 `--rule`；悬停到第 r 行第 c 列时，前 r 行前 c 列填 `--accent-wash`、边 `--accent` 50%，紧挨指针那一行一列 75%；网格下方只有一行数字 `r × c`（`--ink-3`、`--fs-2xs`、tabular-nums、居中）。面板是 `--paper-raise` + `--shadow-pop` + `--r-md`，内距 8/8/6，与浮层一族同一个盒。位置交给 `editor/floating.ts`：挂在打开它的那个控件下方（左沿对齐、间距 6px）——「表格」自己一行时是那一行，它在「插入」菜单里时是那个「插入」按钮，因为菜单会在按下之后关掉；下方放不下翻到上方，不越过工具条的上沿和窗格；两个控件都不在屏幕上（折进 `更多`、工具条还没排版）时挂在光标那一行。`e2e/writing-table.e2e.mjs` 量了左沿与控件相等（±2px）、上沿在控件下沿之下 6px（±2px）。键盘：方向键移格、Enter 插入、Esc 关闭；按下格子在 `mousedown` 上生效，编辑器选区不动。
- **列宽拖柄**（`.we-table-grip`，`data-landmark="we-table-col-grip"`）：每一格右沿一条 11px 宽的透明条，跨在列边界上（`transform: translateX(50%)`），`cursor: col-resize`；悬停时中间一条 2px 的 `--accent` 竖线（55%）。它落在单元格内部，所以拖动本身仍由 prosemirror-tables 做：拖动中那一列有 2px `--accent`（65%）的 `.column-resize-handle`，被拖的格子加 5% 强调色底（`column-resize-dragging`）。松开后，这一帧画出来的**每一列**宽度（px，取整）写进各单元格的 `colwidth`，合并格写成它跨过的各列宽度数组——从此这张表不随窗格宽度变化，Word 里也是这样；没拖过的表照旧由浏览器按内容排。写之前总宽超过纸上文字列时，各列先按测量宽度等比收回（`widths.ts` 的 `clampColumnWidths`）。纸面按适应宽度缩放时（`nav/zoom.ts` 把纸面画成 `transform: scale()`，版式不动），拖动中的指针位移按这个比例折算成版式 px，所以列的边仍然跟着指针走，写进 `colwidth` 的也是版式 px。这一笔与拖动本身是同一个撤销步：一次 ⌘Z 把列宽和 `colwidth` 一起收回。
- **表格边上的两个「+」**（`.we-table-add`，`data-landmark="we-table-add"`）：光标进入表格右沿或下沿 26px 内时出现一个 20px 圆钮，`--paper-raise` 底、`--rule-2` 1px 描边、`--shadow-pop`、`--ink-2` 的 `+`，悬停换成 `--accent-wash` 底 / `--accent-ink`；右下角两者都够近时取更近的一边。它浮在编辑器自己的一层（`.we-table-add-layer`，`position: absolute; inset: 0; pointer-events: none`，按钮自己 `auto`），因为表格块的横向滚动会裁掉伸出表格的东西；层在工具条的 3 之下，所以「+」滚到工具条底下时让位。
- **三线表与编辑态网格**（`table/table.css`，覆盖 `editor.css` 的同名规则）：表顶、表底 1.5px `--ink`，表头下 1px `--ink`，没有竖线；编辑时每格再画 1px 虚线（`--ink` 13%）的网格、空单元格保持一行高（`min-height: 1.45em`），所以空表也看得出几行几列。这些线只在屏幕上：导出读文档，纸上是三线。
- **整行整列**：表格左沿或上沿 9px 内按下，选中整行 / 整列（prosemirror-tables 的单元格选区，选中格的淡色底是 `editor.css` 既有的 `.selectedCell::after`）。这要求单元格是定位祖先，`.we-prose th, .we-prose td` 加了 `position: relative`。

新增的界面资源：`writing/editor/table/` 的 `index.ts`（挂接）、`grid.ts`（选择器的算术）、`paste.ts`（剪贴板表格）、`widths.ts`（列宽上限）、`edits.ts`（末尾加行/加列、插入后光标在 A1）、`picker.ts`（选择器）、`chrome.ts`（拖柄、两个「+」、边缘选择、带 `data-landmark` 的 `TableView` 子类）、`menus.ts`（右键九项）、`table.css`。地标：`we-table`（每个表格）、`we-table-col-grip`、`we-table-add`，选择器复用 `popover`。没有新增颜色、令牌或图标；列宽以 `colwidth`（CSS px）进文档，导出时换算成 twips（`export/plan.ts`）。测试：`tests/writingTable.test.mjs`、`e2e/writing-table.e2e.mjs`（真实指针）。

截图（浅 / 深，1280）：`/tmp/aside-e2e/shots/` 的 `table-picker-*`（6×4 高亮与数字）、`table-filled-*`（有内容的三线表）、`table-empty-*`（空表与网格）、`table-drag-*`（拖列宽中）、`table-add-*`（下沿的「+」），由 `e2e/writing-table.e2e.mjs` 的截图场景生成。

## 七之九、写作逐页分页（2026-12-04）

一页一页地看（`docs/plan/writing-native.md` 三「视图」）：正文仍是一份连续文档，分页由视图装饰画出，纸由纸壳层画出。界面是四样：一张张分开的纸、每页的页码、页间的缝，以及一条分页符。

- **每页一张纸**（`.pg-sheet`，`data-landmark="we-page"`，`pagination/pagination.css`）：正文仍是一份连续文档，纸却是分页画出来的——文字栏（`.we-page`，加 `is-paged`）只剩宽度、内距和行宽，自己不画纸；它下面一层 `.pg-sheets`（`position: absolute; inset: 0; z-index: -1; pointer-events: none`）按分页结果排着每页一块圆角纸壳：`--paper-raise` 底、`--r-md` 圆角、`--shadow-sheet` 阴影，与文件、PDF 的纸面同一套语言（`docs/design.md` §纸面）。页与页之间露出桌面（`--paper`），宽度是 `pageLayout.ts` 的 `PAGE_GAP_PX`（32px，经 `--sheet-gap` 落到 CSS）：页间空白是屏幕上的东西，导出的纸上没有。纸壳的高度和位置由 `pagination/sheets.ts` 算：一块 widget 的底边正好是下一页正文的起点，所以每张纸都是整页高，末页也是整页（`.pg-tail` 把栏补到最后一张纸的底边，纸下面留给桌面的 96px 是面板自己的内距）。纸永远是印刷的 A4，不随窗格变（`.we-page { --paper-w: var(--sheet-w) }`；原来的 `min(100cqw, …)` 已去掉）：宽 210mm、页高 A4 的比例、左右各 2.5cm 印刷边距，所以行宽恒为 16cm，断行和断页与导出的纸一致，窗口宽度不影响页数（`e2e/writing-pagination.e2e.mjs` 的「纸永远是 A4」量 1700/1280/900 三档与右栏开关四种情况：宽高比 297/210 ±1%、页数与断点文档位置完全相同）。窗格比纸窄时**不裁纸**：`.we-scroll` 明确写 `overflow-x: auto`，滚轮横滚或滚动条都能把纸的右沿滚到窗格右沿（同一场景的「纸不被裁」量左栏手展开、右栏拉宽、150% 缩放三种挤法下纸的两沿都滚得到）；纸在能容下它的窗格里由 `margin-inline: auto` 居中，容不下时贴着窗格内容起点（`.we-sheet` 的 `justify-content: safe center`，避免溢出时左侧滚不过去）。窄窗的适配由导航组的「适合宽度」自动缩放接手，落地后窄窗不再出现横向滚动。 分页的测量一律在**版式 px** 里做：屏幕上量到的盒子除以纸的缩放（`rect.width / offsetWidth`，与图片组的 `pageScale` 同一思路），页高、页边距、缝隙也从 CSS 声明读而不是从绘制盒子读，所以 67%、100%、150% 下断点的文档位置逐个相同（`e2e/writing-pagination.e2e.mjs` 的「纸永远是 A4」在同一条里量三档缩放与四档窗口宽度，`breaks()` 全等）。`geometrySignature` 里也不再含缩放——缩放不是「纸变了」，不该触发一次分页重排。
- **页码**（`.pg-num`，纸壳里的一个 `span`）：每张纸底部居中、页下边距里，`--fs-2xs` + `--ink-3`、tabular-nums；`user-select: none`，在正文之外，所以选不中、改不到，也进不了文档。页码数字随分页重排，1、2、3…
- **缝**（`.pg-break`，`pagination/pagination.css`）：每个分页处一个装饰 widget，高度由插件按实测的行盒算出来（内容区剩下的那截 + 页的下边距 + 缝 + 下一页的上边距）。它只占高度，不画东西：缝是两张纸壳之间露出的桌面。widget 不接收指针、不参与选区，光标一次越过。页数、页距、纸的张数与不劈行的几何由 `e2e/writing-pagination.e2e.mjs` 量（缝里 `elementFromPoint` 命中的不是纸、每张纸的矩形互不重叠且等宽、页码连续）。
- **表格跨页**（`.pg-table-break`、`.pg-table-head`，`pagination/pagination.css`）：表格在行与行之间断开，不再整块推页。一行的内容永不拆开；单行比一页还高时它溢出（允许，页格往下走若干页，`breaks.ts` 的算术有单测）。断点处的 widget 是**这张表自己的两行**：上面一行 `tr.pg-break.pg-table-break`（`display: table-row`，跨满全部列、无边框无内距，高度就是这一页剩下的那截；`measure.ts` 的 `breakTail` 把下面那一行也算进「它推下去多少」），下面一行是表头的 DOM 克隆 `tr.pg-table-head`——同一张表里的一行，所以列宽天然对齐。克隆上沿的 1.5px `--ink` 粗线用 `box-shadow: inset` 画，下沿沿用表头自己的 1px 实线：都是绘制、不占布局，所以克隆与原表头一样高，下一页的版心顶不会被它挤偏。克隆 `contenteditable="false"`、`user-select: none`、`pointer-events: none`、`aria-hidden`：不可编辑、不可选中、不挡指针，也不在文档里（`document.json` 的行数不变）。表题（`table_caption`）与表格首行同页：表格块只在行间断开，第一行正文永远不单独起一页。`e2e/writing-pagination.e2e.mjs` 的「表格跨页」量：每处表头克隆都在下一页的版心顶、与原表头同字、不可编辑不可选中，表题与首行同页，在第二页的单元格里打字落在按下的那个单元格，文档里的 61 行（60 行 + 表头）一行不变。
- **分页符**（`.we-prose .page-break`，schema 的 `page_break` 节点）：一条 1px `--hair` 虚线加一行 `--ink-3`、9pt 的「分页符」标签，最小高度 2.2em，所以它是看得见、点得到的一块；选中时虚线与标签换成 `--accent`。它是状态标签，不是解释文字。节点本身没有内容，导出由各自的导出器写成换页（Word `w:br type=page`、Typst `pagebreak()`、LaTeX `\newpage`）。

新增的界面资源：`writing/editor/pagination/`（`index.ts` 挂接与插件、`breaks.ts` 断点算术、`sheets.ts` 纸壳排版算术、`geometry.ts` 纸面几何、`measure.ts` 行盒测量、`pagination.css`），`pageLayout.ts` 的 `PAGE_GAP_PX`、`--sheet-gap` 与 `--sheet-h`（页面自己的高度，纸面比例的同一个数）。没有新增颜色或图标；圆角、阴影、字号都沿用既有令牌（`--r-md`、`--shadow-sheet`、`--fs-2xs`）。

截图：`/tmp/aside-e2e/shots/page-seam-light.png` 与 `page-seam-dark.png`（两页交界，浅色与深色）、`page-narrow-900.png`（900 宽的窄窗）、`page-overview.png`（缩到 27% 的整页三张）、`page-selection.png`（跨页的选区）、`page-math-seam.png`（行内公式所在段落跨页）、`page-break-node.png`（分页符）、`page-after-typing.png`（第二页打十行之后）、`table-break-light.png` / `table-break-seam-light.png` / `table-break-dark.png`（表格跨页处）、`pagination-zoom-67.png` / `pagination-zoom-150.png`（缩放下的同一处跨页），由 `e2e/writing-pagination.e2e.mjs` 生成。

## 七之十、写作工具条（2026-12-04）

工具条改成分组的一行，分成左右两段（`writing/editor/formatBar.ts` → `createFormatBar`）：左段是格式，`样式 | 加粗 斜体 上标 下标 | 对齐菜单 + 首行缩进 | 缩进 ± | 列表 / 引文 | 插入菜单`，后面跟着 `更多`（只在有分组折进去时出现）；右段只有 `建议模式 / 审阅`。原来各占一颗按钮的九种插入收进「插入」菜单，行上只留一个加号。两段之间至少留 8px，左段贴纸的左边内缩、右段贴右边内缩，与页眉行同一组数字（七之十四）。

- **样式**（`.we-bar-style-button`）：按钮上写的是光标所在块的样式（`正文` / `标题 1–3`，标题行上写 `标题`），宽度固定，所以在正文与标题 3 之间来回时不会推挤右边的按钮。菜单（`.we-menu-style`）是四个级别、`文稿标题`（只在光标落在第一块时出现）、`编号`（只在标题上出现，勾选项，按下不关菜单）。
- **加粗 / 斜体 / 上标 / 下标**：前两个永远在行上；上下标是同一组的尾，先从右边折走。
- **对齐菜单**（`.we-bar-align`）：一颗按钮，图标就是光标所在块的对齐方式；菜单里是 `两端对齐 / 左对齐 / 居中 / 右对齐`（`data-align`，勾选态是 `aria-checked` + `is-checked`），分隔线下面是 `首行缩进`（`data-indent-first`，勾选项）。图片、表格、公式这类对象块上，`两端对齐` 与 `首行缩进` 不出现：它们没有段落对齐这回事。
- **缩进 ±**：一步两个汉字宽，段落与标题里可用；到 0 或 4 那一端按钮画成不可用，而不是按下没反应。
- **列表 / 引文**：`无序列表`、`有序列表`、`引文块` 三颗一组。
- **插入菜单**（`.we-bar-insert`，加号图标；菜单 `.we-menu-insert`，`data-landmark="popover"`，挂在 `body` 上，右边缘对齐按钮、往下长，放不下翻到上方）：九行，顺序是 `图片 / 表格 / 公式 / 行内公式 / 脚注`，一条分隔线，然后 `引用文献 / 交叉引用 / 目录 / 分页符`——前五种往文字里放东西，后四种指向别处。每一行带稳定钩子 `data-insert="<action>"`（`image / table / formula / formula-inline / footnote / cite / cross-ref / toc / page-break`），因为菜单行可见的文字是它的名字，两行可能共用一个词（`公式` 与 `行内公式`）。不可用的行是 `button.disabled`，不另设类名：标题行上 `脚注 / 引用文献 / 交叉引用 / 公式`（标题里只放字，不放对象，与编辑器 `INLINE_ACTIONS` 同一条规则）；没有文献库时 `引用文献`（`canCite`）；文档里已经有一个目录时 `目录`（`hasToc`）。
- **建议模式 / 审阅**：两颗开关，在右段（`.we-bar-right`，`margin-left: auto`），右沿就是纸的右沿减 `--we-band-pad`；`审阅` 的计数徽标与另外两处建议数同源，0 条时按钮不可用。它们是模式开关不是格式操作，也永远不折：一个只能从「更多」里点到的模式，读者不会知道它开着。

收起：一行永远不换行，右段永远在行上，左段放不下的分组从右往左整组进 `更多`，走的顺序是 `列表 → 缩进 → 上下标 → 表格 → 对齐 → 插入`（`nav/fold.ts` 的 `FOLD_ORDER`，插入最后才走）。`更多`（`.we-menu-more`）把折起来的分组摊平成原名行，前面有分组名 `样式 / 格式 / 对齐 / 缩进 / 插入 / 表格`；插入菜单折进去时是九行同名的行，不是一层子菜单——菜单不能再开菜单。

地标：工具条本身是 `data-landmark="toolbar"`；四个浮层（样式、对齐、插入、更多）都是 `data-landmark="popover"`，各自是 `.we-menu-style`、`.we-menu-align`、`.we-menu-insert`、`.we-menu-more`。审阅面板是 `.we-menu-review`（`role="dialog"`），没有地标。

调试与场景：`pnpm dbg goto "<地方>" --state overlay:referencePicker` 走的是读者的两步——开 `插入`，点 `[data-insert="cite"]`（`src/renderer/src/debug/goto.ts` 的 `insertRow`；`插入` 折进 `更多` 时改成那里的同名行）。光标停在标题行时先点一下正文第一段，因为行内插入在标题行上是禁用的。e2e 取插入项一律按 `[data-insert="<action>"]`，不再按 `aria-label` 找一颗工具条按钮。分组与折叠的几何在 `e2e/writing-nav.e2e.mjs`（1280 与 900 下插入 / 对齐 / 建议模式都在行上，插入菜单收着全部九行），插入行的行为在 `e2e/writing-structure.e2e.mjs`、`e2e/writing-io.e2e.mjs`、`e2e/writing-references.e2e.mjs`（三个文件属其他组，这一轮没有动）。

## 七之十一、文稿纸面缩放（2026-12-04）

文稿的纸面可以缩放，和 PDF / 图片阅读器同一套：档位 `0.5 / 0.67 / 0.8 / 1 / 1.25 / 1.5 / 2 / 3 / 4`，`⌘=` / `⌘-` / `⌘0`，触控板捏合（`wheel` + `ctrlKey`，以指针为中心），以及页头的 `− 100% +` 控件（`data-landmark="we-zoom"`，`styles.css` 的 `.file-zoom` 那一套，与文件页头同形）。档位、捏合比例和锚点算术复用 `src/renderer/src/zoom.ts`，不改它。

- **画大，不重排**：缩放是 `transform: scale()` 加在 `.we-sheet` 上（`writing/editor/nav/zoom.ts`），外面套一层 `.we-zoom` 盒子，宽高写成缩放后的尺寸。纸面的布局宽度、字号和文字列都不变，所以分页断点、光标落点（`posAtCoords`）、拖选范围在 150% / 67% 下都和不缩放时一样；只是画得更大或更小。100% 时没有 transform。
- **两档状态：适应宽度 / 一个数**：纸宽是 A4（210mm，分页组定的，导出器印的也是这一页），窄窗格放不下整张纸，所以默认状态是 `auto` —— 整列（纸 + 两侧桌面）按 `min(1, 窗格 ÷ 列宽)` 画到窗格里。`⌘=` / `⌘-` / 页头 `+` `−` / 捏合都把它变成一个数，此后不再跟窗格走；`⌘0` 回到 `auto`。从 `auto` 按 `⌘=` 是「屏幕上的下一档」（适应在 70% 时按一档到 80%，不是 125%）。用 `scrollMemory.ts` 的 `rememberZoom` / `recallZoom` 按文稿记；`auto` 不记（下次打开还是适应它当时的窗格）。
- **三条带共用纸的左右边**：页眉行（`styles.css` 的 `.manuscript-head-row`）、工具条（`.we-bar`，覆盖写在本组 `nav/nav.css`）、选择行（`.we-actions`）的宽都是纸在屏幕上的实际宽度，不是窗格的宽度。三个数由缩放写成自定义属性：`--we-paper`（纸画出来的宽 = 794 × 生效缩放）、`--we-pad`（纸画出来的内边距）、`--we-desk`（纸两侧剩下的桌面宽，页眉用它让出笔的竖条）。实测 1280 / 900 / 右栏开关 / 最窄窗格五档下三条边与纸的差都 ≤ 0.01px，滚动区 `scrollWidth == clientWidth`（不横向滚、不裁）。工具条又在这条外沿之内统一内缩 `--we-band-pad`（12px，屏幕 px，不随纸缩），页眉行读同一个变量（见七之十四）。
- **数值缩放超出窗格时**：三条带加 `max-width: 100%`，所以纸画到 150% 时带子停在窗格内、控件不会跑到窗口外；纸本身仍按 `--we-paper` 向右溢出并可横向滚到，工具条用 `left: 0` 贴住窗格不随纸滑走。`auto` 下纸永远在窗格里，这条不会生效。
- **页头的百分比**：`auto` 时是适应出来的值，用控件自己的 `--ink-3`；变成数之后（`data-mode="number"`）深一档到 `--ink-2`，不再加字解释状态。
- **居中与横向滚动**：`.we-zoom` 的 `margin-inline: auto`。缩小时盒子比窗格窄，纸面居中；放大超过窗格时 auto 边距归零，纸面左沿停在能被滚到的位置，多出来的宽度向右溢出，滚动区出现横向滚动。工具条是纸面的带，横向滚动时用 `left: 0` 贴在窗格上，不随纸滑走。
- **锚点**：捏合以指针为中心；`⌘=` / `⌘-` / 页头按钮以光标那一行为锚（光标不在视口里时用窗格上方），缩放后调整 `scrollTop/scrollLeft`，把同一个文档点留在原来的屏幕位置。这次滚动用 `auto` 写，不走 `scroll-behavior: smooth`，否则连按两档时第二档会从上一档还在滑动的中间值算起。
- **记住**：每篇文稿自己一档，存在 `scrollMemory.ts` 现有的视图偏好里（`rememberZoom` / `recallZoom`，key 是 `manuscript:<projectId>:<folder>`），和文件阅读器一样只记在这个窗口。编辑器重建（恢复版本、关掉再打开）后还是那一档。
- **`data-zoom`**：编辑器根 `.we` 上写着当前因子（`1`、`1.5`、`0.67`），供按 client px 做手势算术的组读（图片组的缩放手柄）。

调试与场景：`e2e/writing-nav.e2e.mjs` 三组——「缩放：⌘= 两次…」一档一档走档位、页头百分比、150% 下的横向滚动、块位置不变、⌘0 回适应、重开记住；「缩放 150%：真实点击…」150% / 67% 下真实鼠标点字（光标落在该字旁）、拖选、67% 居中、捏合放大且变成数；「适应宽度」1280 / 900 / 1000 / 右栏开关 / 最窄窗格下三条带与纸共边、纸按 A4×缩放画、不裁不横滚、⌘= 之后不跟窗格、⌘0 回适应。截图 `/tmp/aside-e2e/shots/fit-{1280,1280-convo,900,900-convo,900-convo-number}.png`（浅色）、`nav-zoom-{67,150}-{light,dark}.png`。

## 七之十二、文稿大纲（2026-12-04）

长文稿没有大纲与跳转（`docs/plan/writing-friction.md` 第 10 条：261 块的文稿只能滚）。这一项补的是三件事：一眼看到章节树、点一下到那一节、知道自己在哪一节。

- **位置由纸决定，不由大纲决定**：纸面是 A4，永远优先。大纲只站在纸面左侧的空白里——那个空白 ≥ 216px 时，200px 的树才常驻（`outlineRoom`：宽 = `min(200, 空白 − 16)`）；空白不够时（1280、右栏开着、900 都算），常驻形态不出现，纸面一格不让。这条是负责人 12-04 定的：读者看的是纸，纸面大小优先于大纲常驻。
- **状态机**（`nav/outline.ts`）：存储状态是读者自己的开关 `outlinePinned`（`localStorage`，默认关，跨稿共用）。空白够且开关开 → 常驻；空白够而开关关 → 什么都不画。空白不够 → 永不自动出现，页头按钮只开一个一次性浮层，浮层不改开关。从宽变窄时常驻的大纲直接隐藏、开关保持原值，再变宽时它自己回来。没有标题的文稿没有树、浮层也自动收起，页头按钮画成禁用（位置不变，不写提示句）。
- **页头开关**（`.manuscript-outline`，样式在 `nav/outline.css`，`aria-label="大纲"`，`toc` 图标，`aria-pressed` 表示树是不是开着）。图标按钮不带原生 `title`：悬停名走 `data-name`（`HoverNames.tsx`，审计的 `name` 检查），和页头其他图标按钮同一套。
- **树**（`[data-landmark="we-outline"]`，每行 `we-outline-row`，`nav/outlinePanel.ts` 画、`nav/outline.css` 上样式）：文稿标题下的标题 1–3，按文档顺序；编号用 `numberDocument` 那一次遍历，所以和纸面印的编号逐字相同（不编号的 摘要 / 参考文献 没有号，后面的编号不跳）。缩进表示层级（1 级 8px、2 级 20px、3 级 32px），编号一列右对齐 2.6em（1.1 与 1.10 不会把文字挤右一个字符），文字一行、超出用省略号、完整标题在悬停名里。当前节是阅读线（窗格顶 + 96px）之上最后一个标题，用 `coordsAtPos` 实测（分页装饰和缩放都算在内），落在 `.is-active` 行上并带 `aria-current="location"`；树比窗格高时，当前节滚进视野，用 `block: 'nearest'` 只在不完整可见时动。
- **点一行**：`coordsAtPos` 量出标题在屏幕上的位置，把它的顶边滚到阅读线以上 12px（`READING_LEAD`，这样标题明确地是「当前节」，不会因为一两个像素而翻面），滚动用 `auto` 写，不走纸面的 `scroll-behavior: smooth`；然后把光标放到标题文本末尾（`TextSelection.near(doc.resolve(end), -1)`），读者可以接着写。浮层形态下点条目还会收起浮层。
- **浮层形态**（`data-mode="overlay"`）：同一棵树，`position: fixed`，宽 200，左沿 = 窗格左沿 + 8，上沿在工具条之下，`--paper-raise` 底 + `--shadow-pop`，有意盖住纸面左侧（纸面页边距约 65px，200px 的浮层必然压到正文，这是设计决定的）。点条目、点外面、按 Esc 都收起；窗口变宽到空白足够时也收起，之后由开关决定常驻与否。
- **常驻形态**（`data-mode="resident"`）：透明底，站在窗格自己的纸色上，不画表面、不画阴影；行高 26px、`--r-sm` 圆角、悬停 `--fill-hover`。矩形上永不与纸面相交：空白 ≥ 216 时宽 ≤ 空白 − 16。

地标：`we-outline`（region）、`we-outline-row`（row），都在 `src/shared/debug.ts` 的 `LANDMARKS` 里。

调试：`pnpm dbg goto 「manuscript:<文稿>」 --state overlay:outline` 点页头的「大纲」按钮，等 `[data-landmark="we-outline"]`——常驻与浮层两种形态都算到达（判据是树在不在，不是 `data-mode`）。没有标题的文稿（种子里的「未命名文稿」「实验记录」）按钮是禁用的，`goto` 直接报这个事实；导览把这一格记成 unreachable 并写明原因。导览格是 `matrix.mjs` 的 `PLACE_STATES.manuscript.overlays`（`overlay-outline`），它按地标对账（`LANDMARK_OVERLAYS`），因为常驻形态在静止时就在屏幕上，不写进 `snapshot.overlays`。

调试与场景：`e2e/writing-nav.e2e.mjs` 两组——「长文的树与标题数相同，点第 4 章跳过去并把光标放在标题末尾」（1900 宽：树行数 = 标题数、编号与纸面 `data-number` 一致、同级的行共左沿与编号右沿、右沿 ≤ 纸面左沿、上沿在工具条下、真实点击第 4 章后该标题落在视口上部四分之一内、光标在标题末尾、亮着的行是点的行、滚动 2600px 后高亮跟着走、离开再回来开关记得）；「1280 下不占位，点开关是浮层，点条目、点外面、Esc 都收起」（宽度 200、左沿 = 窗格 + 8、不压右栏与工具条、点条目跳转并收起、点纸面收起、Esc 收起、变宽自动收起且不改开关、再回来常驻的大纲跟着开关回来）。截图 `/tmp/aside-e2e/shots/nav-outline-resident-{light,dark}.png`（1900 常驻，当前节在第 4 章）、`nav-outline-overlay-{light,dark}.png`（1280 浮层打开）。

## 七之十三、写作右键菜单（2026-12-04）

正文上按右键，菜单在指针处出现（`writing/editor/nav/contextMenu.ts`；行与位置的算术在 `nav/menu.ts`）。盒子就是工具条各菜单的那一只：`.we-menu` + `--paper-raise` / `--shadow-pop` / `--r-md`，`position: fixed` 挂在 `body` 上，地标 `data-landmark="we-context-menu"`；`.we-menu-context` 只加最小宽度（176px），高亮是 `.we-menu-item.is-active`（与悬停同一个底色），不可用的行 `button.disabled` + `--ink-3`。

- **组与分隔线**：先 `剪切 ⌘X / 复制 ⌘C / 粘贴 ⌘V / 粘贴为纯文本 ⇧⌘V`，之后是 `ctx.contextMenuAt(pos, target)` 返回的各组（图片、表格、列表……），组间一条分隔线。空组整组消失，也不留它前面的线；没有选区时 `剪切` / `复制` 不可用。选区是**非空的文本选区**（`TextSelection`）时末组是 `改写`（id `selection-rewrite`，前面一条分隔线），调 `ctx.selectionAction('rewrite')`，打开与浮钮「改写」同一个请求行；没有选区、或者选中的是一个节点（图片、表格这种 `NodeSelection`）时这一组不出——`改写` 要的是一段文字，节点没有可改写的段落，而 `剪切` / `复制` 仍然可用（它们要的就是这个节点）。
- **位置**：指针右下、间距 2px、距窗格边 8px；下方放不下翻到上方，右边放不下向左收，不越过滚动窗格（`placeMenuAt`；`e2e/writing-nav.e2e.mjs` 量了贴底翻上与四边不出界）。
- **键盘**：面板自己拿焦点，↑/↓ 在可用行之间走（跳过不可用的行，首尾相接），Enter 执行，Esc / Tab 关闭并把焦点交回正文；外面按下、滚动、窗口失焦、改窗口大小也关闭（交回焦点只在前两种键盘关闭时做）。
- **右键的落点**：按在选区外先把光标放到点击处；按在图片上选中 figure（`NodeSelection`），图片组的行由此而来。
- **粘贴**：`复制` / `剪切` 用 `document.execCommand('copy'/'cut')`，走 ProseMirror 自己的 copy/cut。`粘贴` 不能用 `execCommand('paste')`（这个渲染器返回 false），改为 `navigator.clipboard.read()` 读出的 text/html、text/plain 装进 `DataTransfer`，在 `view.dom` 上派发一个**应用合成的** `ClipboardEvent('paste')`，进入文本组同一个 `transformPastedHTML` / `handlePaste`；图片作为 `File` 交给同一条路。`粘贴为纯文本` 用 `readText()` + 文本组的 `plainTextTransaction`。剪贴板为空或读取被拒时该行什么都不写，不弹错。

截图：`/tmp/aside-e2e/shots/nav-menu-body-{light,dark}.png`、`nav-menu-selection-{light,dark}.png`（`ASIDE_NAV_SHOTS=1`）。测试：`tests/writing/writingNavMenu.test.mjs`（组装、禁用、空组、翻转与收边），`e2e/writing-nav.e2e.mjs`（真实右键、↓ Enter 把选区复制进系统剪贴板、无选区时没有「改写」、有选区时末组「改写」打开请求行、图片/表格组、贴底翻转、滚动关闭、菜单粘贴与 ⌘V 的产出对比、纯文本粘贴）。

## 七之十四、页眉与底栏对齐（2026-12-04）

纸面上下的两条带（页眉行、工具条）与底部一行（字数 + 笔记浮钮）改成一组几何：两条带同一水平内缩，页眉两端与工具条两段对齐，底部一行整行落在纸内。

- **`--we-band-pad`（12px）**：两条带共用的水平内边距，写在 `nav/nav.css` 的 `.we-bar` 上，页眉行读同一个变量（`styles.css` 的 `.manuscript-head-row` 写 `padding-inline: var(--we-band-pad, 12px)`）。是屏幕 px 的界面间距，不随纸缩放；两条带的外沿仍是纸的左右沿。
- **工具条两段**（`.we-bar-left` / `.we-bar-right`）：左段是格式组加 `更多`，右段只有 `建议模式 / 审阅`（`margin-left: auto`，`padding-left: 8px`）。右段永不折叠。`更多` 现在站在左段末尾（原来在整行末尾）。
- **量到的边**（`e2e/writing.e2e.mjs` 的「共边」场景，1900 / 1280+右栏 / 900+右栏 / 900 无右栏）：页眉第一个控件左沿 = 工具条左段第一个控件左沿，页眉最后一个控件右沿 = 工具条右段右沿，两个都 ≤ 1px；且都内缩于纸的左右沿（是内缩，不是外沿重合）。实测 1280+右栏：纸 294.2–845.8，页眉 306.2 / 833.8，工具条 306.2 / 833.8；900+右栏：纸 76.4–623.6，页眉 88.4 / 611.6，工具条 88.4 / 611.6；1900：纸 563.2–1356.9，页眉 575.2 / 1344.8，工具条 575.2 / 1344.8。
- **页头图标按钮同一个形态**：`.manuscript-back`、缩放 `−`/`+`、大纲、历史、导出都是 28×28、`--r-sm` 圆角，静止无底色无边框，悬停 `--fill-hover`，打开或按下用 `--fill-active`（大纲的 `aria-pressed`、历史与导出的 `aria-expanded`）；不可用 0.4 透明度。`历史` / `导出` 在任何宽度下都只有图标，名字走 `data-name` 悬停名（不再有原生 `title`），`.manuscript-act-label` 一律不显示——原来 620px 以上会显示「历史」「导出」两个字并把按钮画成带底色的胶囊。
- **标题占满剩余宽度**：`.manuscript-head-title` 是 `flex: 1 1 auto; min-width: 4em`，页眉里唯一有弹性的东西，所以 1900 宽时标题不再在还有空位时被截断，只有真放不下才出省略号。
- **页眉窄时按顺序收起**：容器是页眉行自己（`.manuscript-head-row` 的 `container-type: inline-size`，行被截到纸 ∩ 可视区多宽就按多宽收）。行宽 ≤ 455px 时「已保存」文字收成圆点（状态名走悬停名，「保存失败」与「重试」不收）；≤ 400px 时收起缩放的 `−` `+`，百分比留着；最后标题缩到省略号、至少 4 个字。返回、大纲、历史、导出永远不收。
- **底部一行**：字数（`.we-word-count`）与笔记浮钮（`.note-dock`）同一条线。字数右沿 = 浮钮左沿 − 8px，浮钮右沿 = 纸的右沿（±1），浮钮的脚是页面底边、与字数中线对齐；底部这一行不越出纸的左右沿。两个位置都从 `--we-paper-inset`（纸右沿到滚动区右沿的距离，`nav/zoom.ts` 写到 `.page` 上）算出来，`--note-slot` 不再是这一行的依据。
- **只改写作页**：浮钮的定位规则是 `.page:has(> .manuscript-body) .note-dock:not(.is-free)`，其它页面（对话、文件、文献库）仍用 `--note-dock-inset` 的竖条；浮钮被拖成自由位置（`.is-free`）时不受这条影响，仍由 `placeLauncher` 放在窗口边缘。

- **几何变量与纸同帧**：`--we-zoom` / `--we-paper` / `--we-pad` / `--we-desk` 由 `nav/zoom.ts` 的 `paint()` 同步写到 `.manuscript-head`，不经 React；`bands()` 在每次重绘后摆一次，栏宽过渡中由 `followAnimations()` 跟着中栏和侧栏的动画逐帧重摆（不看无限动画，最多 1 秒）。纸被隐藏时 `releaseBands()` 交回样式表布局。

调试与场景：页面几何规格的唯一出处是 `e2e/writing-page.e2e.mjs`（四种窗口、最窄、数值缩放、比较页、比较页 × 最窄、切栏后两帧）；`e2e/writing.e2e.mjs` 的「文稿页眉、工具条、纸面共用一条边」在三档宽度和四次视图切换后逐项断言上面这些边、页头四个按钮的 28×28 / 无底色 / 无边框、以及底部一行的 8px 间距与中线；`pnpm dbg run -` 用 `geom`/`eval` 量同一组数字。截图 `/tmp/aside-e2e/shots/polish-{1900,1280-convo,900-convo,900}-{light,dark}.png`（四种宽度 × 浅/深）、`polish-hover-history-light.png`（悬停）、`polish-outline-pressed-light.png`（大纲按下 + 浮层）。

## 七之十五、历史比较同纸（2026-12-04）

比较页是同一张纸的另一种读法（`docs/design.md`「历史比较」）。

- **同一张 A4、同一个缩放**：`HistoryCompare`（`writing/HistoryPanel.tsx`）的纸外包 `.we-zoom`，由 `nav/zoom.ts` 的 `attachCompareSheet` 按文稿的缩放通道画（适应宽度或读者选的倍数，⌘= / ⌘− / ⌘0 与页眉的 `−` `+` 在比较页里同样生效）。版式宽与 `pageLayout.ts` 的 A4 常量核对，差 > 1px 时警告一次。
- **比较条代替工具条**：`.history-compare-bar` 的宽读 `--we-band-w`，内缩 `--we-band-pad`；「返回」左沿、「恢复此版本」右沿 = 纸 ∩ 可视区的沿内缩 12px。页眉行跟着比较页的纸走。
- **滚动框与桌面同编辑态**：`.history-compare` 用与 `.manuscript-mount` 相同的负外边距抵消 `--note-slot-edge`，`.we-scroll` 横跨整个中栏；背景 `--paper`，纸两侧不出面板边。笔记浮钮右沿 = 比较页纸右沿。
- **「返回」进来不画焦点环**：打开时 `focus({ focusVisible: false })`，键盘 Tab 进来仍画。

截图：`/tmp/aside-e2e/shots/compare-{900,1280-dark,900-zoomed,900-dark,narrowest}.png`。

## 七之十六、脚注写在句子里（2026-12-04）

- **脚注**（`.we-prose .footnote-node`，节点视图 `footnoteNodeView`，`decorations.ts`）：标记号是 `::before` 画的上标；正文是节点自己的内容（`span.footnote-body`，`0.82em`、`line-height 1.45`、`--ink-2`），写在句子里，不弹窗。
- **光标所在那条带淡底**（`color-mix(in srgb, var(--ink) 5%, transparent)`）：选择器 `.footnote-node.is-caret`，类由装饰给（`caretFootnote()`，只在光标进出脚注时重建）；焦点在编辑器根上，`:focus-within` 不会命中。悬停同样的底。
- **空脚注有自己的光标盒**：`.footnote-body p:has(> br.ProseMirror-trailingBreak:only-child)` 为 `inline-block; min-width: 1ch; height: 0.3lh; padding-top: 0.7lh; margin-top: -0.7lh`，并隐藏那个 `br`。零宽盒里 Chromium 画不出光标，第一个字（含输入法）会落进标记前那句话；这组数让插入空脚注不撑行，光标比正文矮一截。
- **插入不吃选区**：有选区时脚注落在选区末尾，选中的字保留（同 Word）。

截图：`/tmp/aside-e2e/shots/footnote-typing.png`。

## 八、样张与截图

| 项 | 位置 |
|---|---|
| 设计方向样张页 | `experiments/style-tiles/index.html`：方向、配色、米白深浅、主题、界面字体、材质、弹性、减少动态效果、图标视图 |
| 配色生成 | `experiments/style-tiles/palettes.mjs` 生成 `palettes.css` |
| 样张自查 | `node experiments/style-tiles/check.mjs`：截图写到 `shots/`（不提交），附对比度 CSV |

## 九、待定事项（等用户选）

1. 自绘图标加立体感的具体做法（样张页比较后定）。

已定并已换进产品（2026-11-30）：配色松烟 · 米白淡；界面字体用系统字体（Inter 撤掉）；侧栏和工具栏实底，不用半透明材质。图标选择的结论继续用自绘，立体感做法待定。

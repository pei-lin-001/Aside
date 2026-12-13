# 界面资产

旁问的界面资产总表：每一样东西在哪、从哪来、用什么许可、现在定没定。做界面前先看这里；每一轮改了界面资产，都要同一轮更新这份表。

> 状态说明：**在用**＝产品里正在用；**候选**＝在样张页里比较，还没进产品；**待定**＝需要用户选。

## 一、规范文档

| 文档 | 内容 |
|---|---|
| [design.md](design.md) | 现行设计规则：纸面层次、一行文字、读者自己写的话等 |
| [plan/design-system.md](plan/design-system.md) | 设计体系：对齐 Apple HIG、借用的资源、保证统一的机制、设计方向 |
| [plan/motion.md](plan/motion.md) | 动效方案：手感、变量、动效清单、实现方式 |
| [plan/motion-audit.md](plan/motion-audit.md) | 动效盘点：117 处界面变化的现状 |
| [plan/icons.md](plan/icons.md) | 自绘图标的盘点与迁移记录 |
| [figures.md](figures.md) | 回答里的图示（figure）规范 |

## 二、设计方向与配色

| 项 | 状态 | 说明 |
|---|---|---|
| 方向 | 已定：**C** | 中性外框、浮起的纸面、宋体正文。2026-11-30 定 |
| 配色 | **待定** | 要求：以米白为底，冷静克制，立体感靠三层表面（桌面、外框、纸面）的深浅和阴影来体现。候选是样张页上的五套：墨、石板、松烟、黛蓝、钢青，外加「米白深浅」三档。之前的冷灰六套与暖纸方向 A 都已否决 |
| 现行颜色 | 在用（旧） | `src/renderer/src/styles.css` 里 `:root` 和深色块的颜色变量还是方向 A 的暖纸配色：`--paper`、`--ink*`、`--accent*`（墨绿）、`--aside*`（朱色）、`--rule*`、`--tone-1..5`、`--series-*`。配色定下后整体替换 |
| 笔记标记色 | 在用 | 马克笔 `--mark-yellow/green/blue/pink/purple`；字色 `--fg-red/orange/green/blue/purple/gray`。浅色和深色各一套，对比度测试守着 |
| 对比度 | 在用 | `tests/themeContrast.test.mjs`；样张页的 `check.mjs` 做全组合审查 |

## 三、字体

| 用途 | 字体 | 来源与许可 | 状态 |
|---|---|---|---|
| 界面 | Inter Variable（中文落到系统字体） | `@fontsource-variable/inter`，OFL | 在用；与系统 SF 二选一，**待定** |
| 正文（宋体） | 思源宋体 Noto Serif SC | `@fontsource/noto-serif-sc`，OFL | 在用；方向 C 的正文字体 |
| 正文（黑体） | 思源黑体 Noto Sans SC | `@fontsource/noto-sans-sc`，OFL | 在用（阅读设置可选） |
| 正文（楷体） | 霞鹜文楷 屏幕版 | `lxgw-wenkai-screen-webfont`，OFL，按需加载（`webfonts.ts`） | 在用（阅读设置可选） |
| 等宽 | SF Mono，回退到 JetBrains Mono、Menlo | 系统自带 | 在用 |

声明在 `src/renderer/src/fonts.css`（只用 woff2），字体栈变量是 `--ui`、`--read`、`--stack-*`、`--mono`。

## 四、图标

| 项 | 状态 | 说明 |
|---|---|---|
| 自绘图标 | 在用 | `src/renderer/src/icons/icons.ts`（71 个）和 `Icon.tsx`：24 格，描边 1.6，圆头。三档尺寸 `--icon-sm/md/lg` = 16/18/22px。文稿的 23 个字形在文件末尾（格式、块、表格结构、脚注、引文、目录、审阅）；其余界面沿用已有名字，不重复画。 |
| Lucide | 候选 | ISC。样张页 `experiments/style-tiles/icons/lucide/` |
| Phosphor thin / light / regular | 候选 | MIT。`icons/phosphor-*/` |
| Tabler outline | 候选 | MIT。`icons/tabler/` |
| 对照表 | 候选 | `experiments/style-tiles/icons-map.json` 记录每个名字在各库里的对应图标；页面上的「图标」视图有对照表和实际界面效果 |
| 图标库选择 | **待定** | 用户在样张页上选；选定后换掉 `icons.ts` 的内容，`<Icon name>` 的用法不变 |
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
| 退场组件 | `src/renderer/src/Presence.tsx` | 包了一层 Motion 的 AnimatePresence；变体有 pop、panel、rise、collapse、fade；每个退场帧都带 `pointer-events: none`，离场的遮罩和菜单不再吞下一次点击；开启「减少动态效果」时自动只剩 fade |
| 列表行 | `src/renderer/src/Row.tsx` | 一行列表：入场是 CSS 的 `.row-in`（0fr → 1fr），退场是 Motion 的 collapse；`axis="x"` 用于横向托盘；`layout` 让相邻行用 layout 弹簧让位（左栏对话、项目组） |
| 回答版本切换 | `styles.css` 的 `.version-swap` / `version-in` | 换版本时内容只做一次 `--motion-content` 的淡入；`calm` 规则把它变成同一时长的不透明度过渡 |
| 列表容器 | `src/renderer/src/PresenceList.tsx` | 只做两件事：`AnimatePresence initial={false}` 留住退场中的行；`useListSettled()` 告诉行「这是一次恢复还是一次到场」，启动时恢复的几十行不各演一遍入场 |
| 非入场非退场的手感 | `src/renderer/src/pop.ts` | `useHeld`（退场期间留住已被清空的位置或文字）、`useSwap`（就地换字，新旧两词交叉淡化）、`exitMs`（退场时长，含减少动态效果时的取值） |
| 图标互换 | `src/renderer/src/SwapIcon.tsx` | 复制→对勾、发送→停止这类原地换字形：两个图标同框，只换不透明度，按钮尺寸和热区不动 |
| 对话行尾槽 | `styles.css` 的 `.rail-slot` / `.rail-slot-mark` / `.rail-slot-item` | 更多、转圈、图钉同一格：槽宽固定，换的是不透明度（`--motion-instant` / `--ease-out`）。生成结束是转圈与图钉的交叉淡化，悬停进出从当前值反向，行高和标题省略点都不动。项目标题行用同一规则：`.rail-project-slot` 固定放下转圈、「+」和「更多」，项目名不让位 |
| 选择后的浮层 | `src/renderer/src/PickChip.tsx` | 选区旁的「分支 / 存入笔记 / 引用」：外层定位不动，内层 `pop` 变体从选区长出、缩回选区 |
| 空对话的句子（`EmptyLine.tsx` + `emptyLines.ts`） | 输入框外框上方 20px、内缩 4px 的一行：每字 70–130ms（`，。？！、` 后多停 200ms），停 3800ms（光标 1.06s steps(1) 闪），回删每字 34ms，空 420ms 后换下一句；随机起句、顺序轮换。纯时间线在 `emptyLines.ts`（`tests/emptyLines.test.mjs`），组件只管一个计时器；`document.hidden` 时停表，卸载/切对话清掉。输入框里打字不暂停也不重置。减少动态效果：整句淡入 400ms、停 5s、淡出 300ms，无光标 |
| 空对话句子的退场（幽灵） | `styles.css` 的 `.empty-line.is-leaving` | 发出第一条消息时留在原位，160ms 内淡出并上移 8px（`--ease-in`），全程 `pointer-events: none`；calm 下只剩淡出 |
| 首条问题的飞行（`sendFlight.ts` + `Message.tsx`） | 一次性记录（threadId、textarea 的 rect、时刻，1s 未取即作废），首条用户消息挂载时消费：`.ask-text` 从字的位置飞到自己位置，气泡底色由透明淡入，320ms，`--ease-spring-layout` 的曲线（`linearEasing(SPRING.layout)`）；飞行期间气泡 `pointer-events: none`，不让它吞掉穿过页面的一次按压。calm 下 160ms 淡入 |
| 动效库 | `motion` 14.14，MIT | 用于退场和布局动画 |
| 统一性测试 | `tests/motionTokens.test.mjs`、`tests/motion.test.mjs`、`tests/pop.test.mjs` | 写死时长或曲线就失败；例外写在测试里，并注明原因 |
| 截图工具 | `e2e/motionShots.mjs`、`e2e/motionOverlayShots.mjs`、`e2e/motionAreaShots.mjs` | 分别对应基础层、浮层、左栏/笔记/设置：截入场中途、终态、退场中途，以及开启「减少动态效果」时的同一组帧 |
| 行为测试 | `e2e/motion-thread.e2e.mjs`、`e2e/motion-overlays.e2e.mjs`、`e2e/motion-rail.e2e.mjs` | 连点五次不留残影、右栏让位后中栏确实变宽、退场中节点还在、文件还原与淡入同帧、减少动态效果下只有不透明度在变 |

两条实现约束，改的时候容易踩：

- **嵌套的 `Presence` 不会播内层退场。** Motion 在父节点离场时原样留住子节点，于是内层永远收不到「关闭」。外层用 `fade` 负责退场，内层改用 CSS 入场（`.pop-in`、`.panel-in`、`.rise`）——确认框、快速打开、设置面板、格式浮层都是这么做的。
- **面板让位靠负 margin。** 右栏这类会挤压相邻栏的面板，`<Presence gutter>` 在入场时把宽度写成负 `margin-right` 再收到 0，相邻栏因此全程跟着走，而不是结束一瞬间跳一下。左栏和笔记面板是常驻节点，由各自的 CSS 过渡管开合；没有 `presence()` 助手，也没有 `data-state`。`.shell` 用 `overflow: clip` 而不是 `hidden`：`hidden` 仍是滚动容器，焦点落进浮层时会把整窗横向推开几像素。

## 六、形状、尺寸、层次

| 变量 | 值 |
|---|---|
| 圆角 `--r-xs/sm/md/lg/xl` | 4 / 6 / 10 / 14 / 22px（嵌套时按同心规则取：内圆角 = 外圆角 − 间距） |
| 阴影 `--shadow-1/pop/sheet`、`--scrim` | 由 `--shade` 派生；纸面层次靠 `--shadow-sheet` |
| 控件高度 `--ctl/ctl-sm/ctl-xs` | 30 / 26 / 20px |
| 字号 `--fs-2xs..lg` | 12–16px；正文 `--fs-read` 随阅读缩放 |
| 焦点环 `--ring-width` / `--ring-offset` | 2 / 2px；只有 `:focus-visible` 画，组件不写自己的偏移；文本输入保留点击即有的边框与光圈 |
| 布局 | `--rail-w` 220px；`--band-h` 50px（三栏共用的顶栏，macOS 红绿灯所在的一行）；`--head-fade` 24px（顶栏下、输入框上的同一段渐隐）；`--note-lane`（输入框右侧给笔记笔钮让出的车道）；笔记启动钮 `--note-dock-*` |
| 圆角（输入框） | 主栏与分支栏同一个 `--r-xl`（22） |
| 窗口外框 `--lights-end` | macOS 上 78px（`src/shared/windowChrome.ts`：红绿灯 x 16、宽 54，再空 8），主进程放红绿灯用同一组数；顶栏里靠左的控件（左栏收起后的展开钮）从这里开始。`e2e/uiLayout` 的 chrome 用例量红绿灯下面没有控件 |

## 七、共用组件

| 组件 | 用途 |
|---|---|
| `Icon` | 所有图标 |
| 权限图标 | `shield`：输入框底栏收窄时权限选择只留这一颗字形，名称在 `title` 与菜单里 |
| `Spinner` | 进行中的转圈 |
| `Select`、`ThinkSelect` | 模型、思考、权限三个选择器；弹层按 `.select-frame` 量出的定位框摆放，祖先有 transform（空对话抬起的输入框）也贴着按钮 |
| `Confirm` | 二次确认 |
| `Notice`、`ErrorNote` | 短暂提示和错误。带动作的提示多一个 `notice-action` 按钮：`撤销` 用于删除对话/分支，状态档停留 8 秒，同一时刻只有最近一次删除可撤销。提示条落在页头之下、中栏水平居中，永远单行；引用的长标题按一行截断，完整标题在 `title`；条本身 `pointer-events: none`，只有按钮和「详情」接收事件 |
| `QuickOpen` | 快速打开 |
| `SearchOverlay` | ⌘K 搜索对话：复用 `QuickOpen` 的面板、搜索框与行（`.quick-*`），多一行摘要和命中底色 |
| `HoverNames` | 悬停名字提示：`data-phase` 走与浮层同一组透明度 token，退场用 `--motion-pop-out` |
| `NoteFormatBar` | 笔记格式浮层（马克笔、字色） |
| `InlineText`（`inlineRender.tsx`） | 标题和预览里的单行文字与公式；`wrap` 给页面标题：可以换两行，不加省略号 |
| 对话行（`Rail.tsx`） | 一行一场对话，高度 `--ctl`；行尾一个槽放更多 / 转圈 / 图钉，标题单行省略；嵌套行保留缩进。项目标题行同高，尾槽放「+」/「更多」/ 转圈，折叠箭头在槽外 |
| `Presence` | 退场；浮层、面板和列表行的开合 |
| `Row`、`PresenceList` | 列表行的入场与退场；容器留住退场中的行 |
| 对话行菜单（`Rail.tsx` 的 `MenuPanel` / `RowMenu`） | 左栏对话行的 `role="menu"`：分支树同款表面（`--paper-raise`、`--shadow-pop`、`pop`），portal 到 `body`，触发钮/右键定位，`↑↓` 行走；`移到项目` 的子菜单是同一个 `MenuPanel`，贴父项右侧、越界时翻到左侧并夹在窗口内 |
| 项目行菜单（`Rail.tsx` 的 `ProjectMenu`） | 项目组标题行的「更多」：`项目指令`（深链到设置 · 指令里该项目的编辑框并聚焦）、`移除项目`；复用 `MenuPanel` |
| 文稿行（`ManuscriptsView.tsx`） | 一行一篇文稿：标题、项目、字数、时间；行尾「更多」开菜单（重命名、在 Finder 中显示、删除）。重命名就地换成 `.library-rename-input`，Enter 提交、Esc 取消、空名不收；写入的是正文的标题节点 |
| 项目指令编辑（`settings/Instruction.tsx` 的 `ProjectPrompts`） | 指令页每个项目一段，与内置指令同款卡片与 token 计数；`已设置` 徽标、`清除` |
| 上下文截断线（`Thread.tsx` 的 `.thread-trim`） | 下一次请求带不进的最早位置：细虚线加 `以上 N 条未带入`；分支栏继承条写作 `继承 N 条 · M 条未带入`。计算与请求同一条路径（`contextTrim.ts`） |
| `useFocusTrap`（`focusTrap.ts`） | 设置面板、确认框、⌘K 搜索、⌘P 快速打开里 Tab / ⇧Tab 循环，不落到背后的界面 |
| 重试标签（`Message.tsx` 的 `LiveLabel`） | 回答还没出字时自动重试，「思考中」与「重试 n/2」用 `useSwap` 交叉淡化 |
| 栏宽手柄（左右共用） | `.margin-grip`（右栏左沿）与 `.rail-grip`（左栏右沿）：同一个 11px 热区、2px `--accent` 悬停线、`col-resize`；左栏 200–400px、双击回 220，右栏拖动同款手感。两者共用 `styles.css` 里同一条 `.margin-grip, .rail-grip` 规则 |
| `SwapIcon` | 原地换图标（复制 → 对勾） |
| 代码块头 | `.code-bar`：语言名、换行开关（`wrap` 图标，`aria-pressed`，与文件页代码视图共用一个偏好 `preferences.codeWrap`）、复制 |
| 设置对话框（`Settings.tsx`、`settings/Sheet.tsx`） | 左侧导航是一整列 `--margin`，从对话框顶到底、与对话框同心圆角、无分隔线；内容顶部显示当前分页名（分页不再重复自己的标题），关闭钮在右上角；分页淡入并先恢复各自的滚动位置 |
| 设置表单行（`settings/Fold.tsx` 的 `Field`） | 所有设置项同一种行：标签在左、控件在右；下拉框和分段控件共用 `--set-control-w`（320px）一列，长输入从标签右侧延伸到行尾，按钮在行内最右 |
| `Segmented`（`settings/Segmented.tsx`） | 分段选择（外观、正文字体、用量统计范围）：每项等宽，选中底只用 `translateX` 滑动，`--motion-quick` 弹簧；减少动态效果时直接到位。做法参考 ibelick/motion-primitives 的 `animated-background`（MIT），未引入其代码 |
| `PickChip` | 选区旁的操作浮层 |
| 文件页眉的阅读位置（`FileView` 的 `.file-meta`） | 文字文件的 `0–100%` 阅读进度（`tabular-nums`）；PDF 的页码与缩放；有目录时多一个「目录」钮 |
| 文件目录浮层（`FileView` 的 `.file-toc`） | 从页眉的「目录」钮长出的 `pop` 浮层：`--paper-raise`、`--shadow-pop`、`--r-lg`；行高 `--ctl-sm`、`--r-sm`，当前节 `--fill-active`；PDF outline 按深度缩进，Markdown 取 h1–h3 |
| PDF 文字层（`PdfView` 的 `.pdf-text-layer`） | 盖在 canvas 上的透明文字，选段、复制、查找和「引用」都读它；定位规则借自 pdf.js viewer（Apache-2.0），只给接近视野的页建层，缩放或换宽时重建 |
| `MarkdownView`、`Figure` | 回答和笔记的同一套渲染 |
| `WIDGET_BASE`（`figureWidget.ts`） | ```widget 围栏在沙箱 iframe 里的基础样式：次要文字按钮（`--fill-hover` 底、`--ctl-sm` 高、`--r-sm` 圆角、`--ring-*` 焦点环、按下 0.97、与正文同一基线）、控件与文字的 6px 间距（行首控件由 `WIDGET_LEAD_CODE` 标 `data-lead`，不缩进）、单选/复选、滑块（左右 8px）、行内 `code`、`tabular-nums`；颜色与动效全部由页面按 `WIDGET_TOKEN_NAMES` 传入，主题翻转走 `themechange`，不重建 iframe |

## 八、样张与截图

| 项 | 位置 |
|---|---|
| 设计方向样张页 | `experiments/style-tiles/index.html`：方向、配色、米白深浅、主题、界面字体、材质、弹性、减少动态效果、图标视图 |
| 配色生成 | `experiments/style-tiles/palettes.mjs` 生成 `palettes.css` |
| 样张自查 | `node experiments/style-tiles/check.mjs`：截图写到 `shots/`（不提交），附对比度 CSV |

## 九、待定事项（等用户选）

1. 配色：米白五套里的哪一套，以及米白深浅取哪一档。
2. 图标库：Lucide、Phosphor（哪种粗细）、Tabler，还是继续用自绘。
3. 界面字体：Inter，还是系统 SF。
4. 半透明材质：侧栏和工具栏用不用。

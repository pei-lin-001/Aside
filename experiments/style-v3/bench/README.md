# 丙 · 工作台 — 设计样张

## 设计理念

旁问是一个**研究工作台**，不是文档，也不是系统应用。屏幕是一张深色桌面，上面并排放着几块工作面板：左边是对话与分支的索引，中间是当前疑问的主线，右边可以再开一列分支，底部是一条持续报告模型、上下文、缓存和速度的状态栏。面板之间留 6px 缝，每块面板靠顶边 1px 内高光和一圈几乎看不见的边浮起来，不靠厚阴影。整个界面只有一种彩色——电光蓝紫——它只出现在焦点、选区、正在发生的事和分支节点上；其余由三层灰、字重、等宽数字和密度说话。目标是让做研究的人不用离开键盘：⌘K 是入口，列表行、菜单、输入框都带着键帽提示，所有回答的元数据都在单行等宽字里。

## 十屏

| # | 名称 | 截图（深 / 浅） |
|---|---|---|
| 01 | 空白启动 | `shots/start-dark.png` · `shots/start-light.png` |
| 02 | 主对话 · 选区工具条 | `shots/main-dark.png` · `shots/main-light.png` |
| 03 | 分支展开 · 并排列 | `shots/branch-dark.png` · `shots/branch-light.png` |
| 04 | 生成中 | `shots/generating-dark.png` · `shots/generating-light.png` |
| 05a | 预设菜单 | `shots/menu-preset-dark.png` · `shots/menu-preset-light.png` |
| 05b | 左栏右键菜单 | `shots/menu-side-dark.png` · `shots/menu-side-light.png` |
| 06 | 项目文件 notes.md | `shots/file-dark.png` · `shots/file-light.png` |
| 07 | PDF 论文 | `shots/pdf-dark.png` · `shots/pdf-light.png` |
| 08 | 笔记 | `shots/notes-dark.png` · `shots/notes-light.png` |
| 09 | 设置（六页 + 快捷键） | `shots/settings-*-dark.png` · `shots/settings-*-light.png` |
| 10 | ⌘K 命令面板 | `shots/palette-dark.png` · `shots/palette-light.png` |
| 11 | 控件一览（不计入十屏） | `shots/controls-dark.png` · `shots/controls-light.png` |

设置分页：`presets`、`providers`、`instruction`、`reading`、`usage`、`data`、`keys`，深浅各一张，共 14 张。总览：`shots/overview.png`。共 44 张 PNG（36 张十屏与设置 + 6 张动效中段 + 总览 + 减动效）。动效中段：`shots/anim-{branch,preset,page,send,selection,palette}-mid.png`；减少动态效果：`shots/branch-rm-dark.png`。

## 色板

### 深色（默认）

| 角色 | 值 | 用途 |
|---|---|---|
| canvas | `#08090B` | 桌面，面板之间的缝 |
| panel | `#0E0F12` | 左栏、分支栏、检查器 |
| panel-2 | `#14151A` | 主对话面板 |
| raise | `#1A1C22` | 页签、选中行、输入框 |
| raise-2 | `#21242B` | 悬停 |
| popover | `#1E2027` | 菜单、命令面板 |
| hairline | `#262830` | 面板边 |
| hairline-soft | `#1C1E24` | 行分隔 |
| line-strong | `#353942` | 输入框、弹出层边 |
| top highlight | `rgba(255,255,255,.055)` | 每块面板顶边 1px 内高光 |
| ink | `#E9EAEF` | 正文、标题 |
| ink-2 | `#A4A7B2` | 次要文字、列表 |
| ink-3 | `#7B7F8B` | 弱文字、元数据 |
| ink-4 | `#656974` | 禁用、极弱提示 |
| accent | `#6E7BFF` | 焦点、选区、分支节点、正在发生 |
| accent-fill | `#5A67F2` | 主按钮、发送 |
| accent-text | `#99A2FF` | 深底上的强调文字 |
| danger | `#FF7B7B` | 错误、删除 |
| ok | `#5AD19A` | 已连接 |
| warn | `#E3B268` | 有新版、已修改 |

### 浅色

| 角色 | 值 |
|---|---|
| canvas | `#ECEEF1` |
| panel | `#F7F8FA` |
| panel-2 | `#FFFFFF` |
| raise | `#F3F4F7` |
| raise-2 | `#E9EBEF` |
| popover | `#FFFFFF` |
| hairline | `#E1E4E9` |
| ink / ink-2 / ink-3 / ink-4 | `#17191E` / `#565B67` / `#767B87` / `#8E939E` |
| accent / accent-fill / accent-text | `#4E5AD8` / `#4B57D8` / `#3F4BC4` |
| danger / ok / warn | `#B93C3C` / `#187A50` / `#875A12` |

图表只用强调色的三档明度加中性灰：缓存读 = accent、缓存写 = accent 42%、新输入 = ink-4；缓存命中率用 ink 折线。PDF 纸面在深色主题里仍是纸色（`#F6F5F1`），因为纸是读者正在看的对象，不是界面。

## 字号与字体

界面字体：`-apple-system`（SF Pro）/ PingFang SC；正文同栈；等宽 `ui-monospace`（SF Mono）；PDF 用 Times / Noto Serif SC；设置里的「思源黑体」样例用随项目安装的 Noto Sans SC。项目里没有 `@fontsource-variable/inter`，因此没有引用 Inter。

| Token | 字号 / 行高 | 用途 |
|---|---|---|
| fs-9 | 9 / 1.3 | 元数据、时间、状态、键帽 |
| fs-10 | 10 / 1.4 | 分组标题、分支树、菜单元信息 |
| fs-11 | 11 / 1.45 | 侧栏文件、表格、按钮 |
| fs-12 | 12 / 1.5 | 列表行、菜单项、输入框 |
| fs-13 | 13 / 1.45 | 界面默认、笔记正文 |
| fs-14 | 14 / 1.66 | 回答正文、提问 |
| fs-15 | 15 / 1.4 | 页面标题、命令面板输入 |
| fs-18 | 18 / 1.3 | 设置页标题、笔记引文 |
| fs-20 | 20 / 1.2 | 设置统计数字 |
| fs-24 | 24 / 1.1 | 命令面板/空态备用 |

字重只用 400 / 500 / 600。数字一律 `font-variant-numeric: tabular-nums`。

## 间距、形状、密度

- 4px 网格；常用 4 / 6 / 8 / 12 / 16 / 20 / 24 / 32。
- 面板间距 6；窗口外边距 8；面板圆角 10；控件高 28；行高 28–30；键帽 18；设置行 42。
- 控件圆角 6，键帽 4，面板 10，弹出层 8。
- 三层灰：canvas → panel → panel-2，选中/悬停再加 raise；每层只提亮一点。
- 焦点：1px accent 外环 + 1px offset；弹层 1px line-strong + `0 14px 36px` 窄阴影。

## 动效

| 动效 | 时长 | 曲线 | 做法 |
|---|---|---|---|
| 打开预设菜单 | 180ms | cubic-bezier(.2,.8,.2,1) | 弹层底面从触发按钮的左下角 `scale(.42,.12)` 长出，内容延迟淡入；`transform-origin: left bottom` |
| 分支列展开 | 180ms | 同上 | 分支面板从右 `translateX(56px)` + 淡入；主线列同时让位 |
| 设置分页切换 | 160ms | 同上 | 内容 `translateX(8px)` + 淡入 |
| 发送 → 生成中 | 160ms | 同上 | 新轮次 `translateY(8px)` + 淡入；发送位由停止按钮接管 |
| 选区工具条 | 160ms | 同上 | `scale(.9)` → 1 + 淡入，锚在选区上方，预留 30px 行动区，不压正文 |
| ⌘K 命令面板 | 160ms | 同上 | `scale(.98)` → 1 + 淡入，原点在顶部中央 |
| 数字滚动 | 180ms | 同上 | 两行数字轨道 `translateY(0 → -1em)` |
| 悬停变色 | 120ms | 同上 | 只改底色/字色 |

按 `review-animations` 的标准自查：没有 `ease-in`、`scale(0)`、`transition: all`，没有动画 width/height/top/left；弹层原点在触发点，命令面板从 0.98 开始，所有 UI 动效 ≤ 200ms；高频的悬停只改颜色。唯一的取舍是设置分页切换是键盘动作，仍保留 160ms 的淡入位移——方案明确要求演示这个动作。

`?rm=1` 或系统 `prefers-reduced-motion` 下：CSS 的脉冲/光标停止，WAAPI 动画只保留 opacity，位移和缩放去掉；`shots/branch-rm-dark.png` 是这条路径的截图。动效只动 transform 和 opacity；弹出层从触发点长出，没有从 `scale(0)` 开始。

## 交互与状态

- 发送按钮在空输入时是 accent-soft 的禁用态，有内容时是 accent-fill 实心；生成中变为 danger-soft 的停止方块。
- 设置里同时能看到：已修改（warn）、有新的内置版本（warn + 查看差异）、Key 不可用（danger + error bar）、禁用、焦点（名称/Key 输入）、开启/关闭 toggle。设置即改即存，不显示保存状态。
- 控件一览页逐项展示默认、悬停、按下、焦点、禁用；菜单展示默认、悬停、选中、危险；列表展示默认、悬停、选中、禁用。
- 所有弹出层贴着触发点：预设菜单距触发按钮 7px，右键菜单从行底 4px 展开，子菜单对齐「移到项目」，选区工具条贴着选区上方、预留 30px 行动区。

## 取舍（对着方案）

- **四个方向里只做了一个**：按要求只做丙 · 工作台，没有触碰其他方向的文件。
- **没有用 Inter**：项目里没有 `@fontsource-variable/inter`，改用系统 SF Pro + PingFang；这反而更像 macOS 上的专业工具。
- **启动屏右侧加了「工作区」检查器**：方案说「新对话只有输入框」。中间面板仍然只有输入框；右栏放项目文件、最近、笔记，是为了避免 1440×900 下左中右严重失衡。若严格按「只有输入框」，可以删掉右栏。
- **05 菜单拆成两张**：预设菜单和左栏右键菜单分别截图（`menu-preset`、`menu-side`），因为两者的锚点完全不同。
- **空分支不单独占一整列**：B2「不改变注意力的排序」在分支列顶做成空 tab，并在最右加一条 42px 的分支条（B1/B2/＋）。方案要求并排多列，但一个 300px 的空列会变成半空区域；这样既能看到多列能力，又不留空。
- **笔记改成「列表 + 编辑器」**：方案说「笔记卡片或面板」，三条笔记都在左列表里，选中的第一条在右侧打开，带荧光黄；这比三张短卡片更能展示来源和工作台密度。
- **PDF 纸面在深色下保持浅色**：纸是阅读对象，不是界面面板；这也让 07 屏有一个明确的视觉焦点。右栏对话保持深色。
- **图表没有引入第二套分类色**：缓存读/写、新输入用强调色的三档加中性灰，命中率用 ink 折线；保持「一个强调色」。
- **设置是聚焦的整块面板**：1180×820，左侧带搜索的 7 项导航（六页 + 快捷键），右侧紧凑行，底部固定操作条；背后的工作台和顶栏保留但压暗。这是 Linear 式设置弹层，而不是把工位整块换掉；如果「整窗」要按字面理解，去掉 scrim、把面板铺满 workspace 即可，布局不用改。
- **控件一览是第 11 屏**：不计入十屏，单独展示全套状态。
- **分支条**：最右侧 42px 竖条是 B1/B2 的折叠入口形状，B2 表示空分支；静态样张里没有接点击。

## 图标与素材来源

- 图标全部内联自 **Lucide**（ISC License），24×24 viewBox，`stroke-width: 1.5`，`currentColor`。来源：`aside-refs/icons/lucide/package/icons/*.svg`。映射：`fork → git-fork`、`tree → git-branch`、`note → notebook-pen`、`pdf → file` 等；没有自绘图标。
- 弹层变形、数字滚动、文字/背景动效的思路参考 **ibelick/motion-primitives**（MIT License）的 morphing-popover、sliding-number、text-morph、animated-background；实现为本项目原生 CSS/WAAPI，没有拷贝其 React 组件。
- 视觉参考：Linear、Raycast、Warp、Superhuman、Cursor 的设计分析（`aside-refs/design/...`）；层次、灰阶、边框高光、控件密度参考 Linear/Raycast，强调色不使用它们的品牌色。
- 字体：系统 SF Pro / PingFang SC；Noto Sans SC、Noto Serif SC、KaTeX 均来自项目 `node_modules`，未联网下载。

## 运行

在 `.worktrees/style-v3` 下：

```bash
./node_modules/.bin/electron experiments/style-v3/bench/shoot.mjs
```

截图脚本用隐藏窗口（`show: false`），从不显示到屏幕，写完自动退出；截图在 `bench/shots/`。直接打开 `index.html` 也可以看任意屏：

```
?screen=main&theme=dark
?screen=settings&page=usage&theme=light
?screen=branch&theme=light&rm=1
```

`screen` 接受 1–11 或名字（`start`、`main`、`branch`、`generating`、`menu-preset`、`menu-side`、`file`、`pdf`、`notes`、`settings`、`palette`、`controls`）。控制条可以切屏、切主题、播放动效；按 `H` 隐藏，截图时自动隐藏。

## 检查

`shoot.mjs` 每次运行会检查：

- 正文 / 次要 / 弱文字在 panel-2、panel、raise、popover 上的对比度，阈值 4.5 / 4.5 / 3（当前全部通过，最低为浅色弱文字 on raise 3.85:1）；
- 页面无横向溢出，面板和弹层不越界；
- 被截断的行有 `text-overflow: ellipsis`；
- 每个动效的中段帧确实处于起始与结束之间。

## 已知问题

- 设置「模型预设」的第三项「精读」在截图里是折叠行；展开后需要滚动才能看全表单。
- 启动屏中间仍然很空；这是「新对话只有输入框」的直接结果，用极淡的 24px 点阵把空画布做成桌面，没有加解释文字。
- 分支条（42px）只展示 B1/B2 和新建，没有接真实点击或拖动排序；分支列顶的 grip 图标表示可拖动，但这是静态样张。

## 验收修改（12-11）

按验收意见逐条改完，`shoot.mjs` 重拍 44 张，对比度、横向溢出、截断省略号、动效中段帧全部通过。逐条如下。

1. **删掉产品里没有的功能。**
   - 顶栏的「已同步」、工作区检查器的「同步」分组、右上角头像「研」：`start-*`、`main-*` 等所有屏。
   - 笔记里的标签行、左列表的 `#` 标签分组、「添加标签」、工作区检查器的「标签」分组、左栏「已标记」：`notes-*`、`start-*`。
   - 笔记编辑区的「修订」历史：`notes-*`。
   - 笔记检查器里的「快捷键」分组：随第 7 条删掉整个检查器。
   - 设置导航里的「更新记录」：`settings-*-*`。
   - PDF 右栏的「翻译 · 中文」块、「关联」「选中」分组：`pdf-*`。
   - 删除后的空位重新排版：工作区检查器只剩三组后，把「最近」扩到 10 条、「笔记」改成三张带引文的卡片（`start-*`）；分支检查器的「继承」扩到 5 条并保留「查看全部继承消息」（`main-*`）；PDF 右栏把选中句展开为完整段落，并在第一轮后补一条与选中段落直接相关的追问，把删掉三块后的空白填上（`pdf-*`）；笔记屏让编辑区占满整行，正文按 680px 栏宽居中（`notes-*`）。

2. **版本号**：所有 `v1.4.0` 改成 `v0.1.3`，设置「数据 · 关于」里的 `1.4.0` 同步改成 `0.1.3`。每屏底部状态栏右端、`settings-data-*`。

3. **统计只留两处**：每条回答的元数据行（模型 · 用时 · token · tok/s · 缓存）和底部状态栏（模型、上下文进度条与百分比、本轮 token、缓存、tok/s、分支）。删掉标题旁的 `78.4k / 200k`、输入框里的 39% 圆环与百分比、输入框下的「5 轮 · 28 tok/s · 78.4k / 200k」、分支列底部的「3.1s · 28 tok/s」、分支检查器的「上下文」「效率」两组、生成中检查器的「上下文」组，以及生成中状态的「本轮」「缓存」两行。状态栏里的上下文进度条保留。主对话、分支列、PDF/文件右栏和两个检查器都按同一规则处理。

4. **保存状态全部删掉**：设置右上角、左下角、状态栏的「已保存 · 刚刚」，预设折叠行和指令编辑器里的「已保存」，笔记工具栏、笔记副栏、文件页眉与文件信息里的「已保存 / 自动保存」都删了；设置即改即存。保留「完成 Esc」「恢复默认」，以及 MinerU key 后面的「已保存」状态（`settings-reading-*`）。

5. **预设菜单左对齐**：名称一行、供应商 · 模型一行，两行左沿与图标对齐；快捷键靠右，勾选标记在快捷键左边（`menu-preset-*`）。右键菜单也从居中改回左对齐（`menu-side-*`）。

6. **PDF Figure 2 重画**：改为竖向 SVG，Q、K 从上方汇入 MatMul，向下依次 Scale → Mask (opt.) → SoftMax → MatMul，V 从左侧箭头汇入最后的 MatMul；细线、箭头、灰度（`pdf-*`）。

7. **笔记屏去检查器**：去掉右侧 inspector，编辑区占满剩余宽度；荧光笔色板只保留编辑区工具条上一份；「来源」引用块、「相关笔记」「原文」保留；标签和修订随第 1 条删除（`notes-*`）。

8. **启动屏工作区只留三组**：项目文件、最近、笔记；「近 7 天」趋势和「模型」分组删除（`start-*`）。

改完用 grep 检查：`app.js`、`index.html`、`style.css` 里没有 `v1.4.0`、`已同步`、`标签`、`已标记`。README 本节的这些词只出现在这份修改说明里。

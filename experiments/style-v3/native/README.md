# 旁问 · 乙 · 原生

一个 macOS 26 式的样张：不是给「读论文的应用」套一层灰色皮肤，而是把整个界面当成系统的一部分来做——玻璃浮在桌面上，工具栏是胶囊，检查器从右侧滑入，设置就是系统设置。

**设计理念（一段话）**：桌面是底，窗口是浮起来的一层，内容才是实体。侧栏、工具栏胶囊、弹出层、设置侧栏都用同一种带模糊和饱和度提升的玻璃，玻璃后面能看见壁纸的色块；文字和控件不靠边框分区，靠底色深浅、圆角和一层很轻的阴影。所有尺寸照 HIG 的 macOS 数值，所有状态按系统控件的做法（悬停加填充、按下更深、键盘焦点一圈强调色、禁用只降透明度），强调色跟着系统走。于是它看起来不是「网页在做 Mac」，而是「Mac 上的一个应用」。

## 运行

```bash
# 在 .worktrees/style-v3 下
./node_modules/.bin/electron experiments/style-v3/native/shoot.mjs
```

会写 `shots/`：十屏浅/深、设置六页浅/深、两张紫色强调色、六个动效中段帧、一张减少动态效果的中段帧和 `overview.png`。隐藏窗口，`show: false`，不动真实用户数据。

直接看某一屏（浏览器打开 `index.html` 即可，没有构建）：

```
index.html?screen=3&theme=dark&page=用量&accent=purple
index.html?screen=settings&page=阅读&theme=light
index.html?screen=conversation&rm=1
index.html?screen=controls
```

`screen` 取 `1`–`11` 或 `empty / conversation / branch / streaming / menu-preset / menu-context / file / pdf / notes / settings / search / controls`；`5b` 是右键菜单。`theme=light|dark`，`accent=blue|purple`，`page` 取六个设置分页（也接受 `presets / providers / instructions / reading / usage / data`），`rm=1` 模拟减少动态效果，`bar=0` 隐藏控制条。控制条也可以按 `⌘\` 收起。

公式走 `../../../node_modules/katex/dist/`（有就用；脚本里做了无 KaTeX 时的降级）。字体全是 `-apple-system` / SF Pro + 苹方，等宽 `ui-monospace` / SF Mono。

## 色板

系统色直接取 macOS 的 system colors；中性色取 windowBackground / controlBackground / separator 的相对关系，而不是另调一套灰。

### 浅色

| 角色 | token | 值 | 用途 |
|---|---|---|---|
| 窗口底 / 缝隙 | `--window` | `#dfe3e9` | 面板之间露出的桌面采样 |
| 正文面 | `--surface` | `#ffffff` | 内容栏 |
| 次面 | `--surface-2` | `#f5f5f7` | 分组内的表头、预览底、文件桌 |
| 分组框 | `--card` | `#ffffff` | 设置卡片、白纸 |
| 玻璃 | `--glass` | `rgba(247,248,251,.58)` + blur 46 saturate 180% | 侧栏、检查器、工具栏胶囊 |
| 主文字 | `--label` | `#1d1d1f` | 正文、标签（on surface 16.8:1） |
| 次要文字 | `--label-2` | `#6b6b70` | 元数据（5.3:1） |
| 弱文字 | `--label-3` | `#86868b` | 时间、计数、辅助状态（3.6:1） |
| 强调 | `--accent` | systemBlue `#007aff` | 选中、主按钮、链接图形 |
| 链接文字 | `--accent-ink` | `#0066cc` | 正文里的链接（5.6:1） |
| 强调浅底 | `--accent-wash` | `rgba(0,122,255,.10)` | 提问气泡、选中底 |
| 细线 | `--hair` / `--hair-2` | `rgba(0,0,0,.10)` / `.06` | 行分隔、缩进分隔线 |
| 危险 | `--danger` | systemRed `#d70015` | 删除、错误 |
| 成功 | `--ok` | systemGreen `#248a3d` | 已连接、已保存 |

紫色强调色把 `--accent` 换成 systemPurple `#af52de`、`--accent-ink` 用 `#9a3bc8`，其余 token 不动。

### 深色

| 角色 | token | 值 |
|---|---|---|
| 窗口底 | `--window` | `#131316` |
| 正文面 | `--surface` | `#1c1c1e` |
| 次面 | `--surface-2` | `#242426` |
| 分组框 | `--card` | `#2c2c2e` |
| 玻璃 | `--glass` | `rgba(30,32,36,.55)` + blur 46 |
| 主文字 | `--label` | `#f5f5f7`（15.6:1） |
| 次要文字 | `--label-2` | `#a9a9ae`（7.3:1） |
| 弱文字 | `--label-3` | `#8e8e93`（5.2:1） |
| 强调 | `--accent` | systemBlue dark `#0a84ff` |
| 链接文字 | `--accent-ink` | `#409cff` |
| 危险 | `--danger` | `#ff6961` |
| 成功 | `--ok` | `#30d158` |

分类色（sidebar tile、供应商 mark）：systemBlue `#007aff`、systemPurple `#af52de`、systemOrange `#ff9500`、systemGreen `#34c759`、systemTeal `#30b0c7`、systemGray `#8e8e93`。图表用 systemGreen / indigo `#5e5ce6` / systemOrange，命中率线用 systemPink `#ff375f`；两个主题各提一次亮度，不靠色相单独表意（图例和表格都写了名字）。

## 文字样式

| 样式 | 字号 / 行高 / 字重 | 用在哪 |
|---|---|---|
| largeTitle | 26 / 32 / 700，-0.022em | 空对话以外的文档大标题（样例里只在控件页作 specimen） |
| title1 | 22 / 28 / 600 | 用量统计数字、PDF 标题（衬线另算） |
| title2 | 17 / 22 / 600 | 设置页标题 |
| title3 | 15 / 20 / 600 | 工具栏标题、回答内小标题 |
| body | 14 / 1.64 / 400 | 回答正文 |
| callout | 12 / 1.5 / 400 | 次要说明、幻灯片式元数据 |
| subhead | 12 / 1.45 / 500 | 菜单、控件、分支卡 |
| footnote | 11 / 1.4 / 400 | 时间、状态、统计行（tabular-nums） |
| caption2 | 10.5 / 1.3 / 400 | 设置里的弱状态 |
| mono | 12 / 1.62 | 代码、路径、模型名 |

侧栏行 13 / 28、工具栏 15、设置行标签 13、控件文字 12、菜单行 28。所有会变的数字加 `font-variant-numeric: tabular-nums`。

## 间距与尺寸

- 窗口 1360×820，浮在 1440×900 壁纸上，外边距 40；窗口圆角 16，面板圆角 12。
- 侧栏 232 宽，内缩 8；工具栏 52 高；检查器 292 宽，顶在工具栏下 60。
- 侧栏行 28；常规控件 28、小控件 22；菜单行 28；设置行 38。
- 分组框圆角 10；控件圆角 6；玻璃胶囊 999。
- 主对话正文列 640（栏宽）；设置面板 1120×620，设置侧栏 236。
- 间距网格 4：4 / 8 / 12 / 16 / 20 / 24 / 32。
- 纸张：文件页 620 宽、内边距 30×36；PDF 页 640×730。

## 动效

统一曲线 `cubic-bezier(.32,.72,0,1)`（快速起步、长尾减速、无回弹）。进快出更快；全部只动 `transform` 和 `opacity`。

| 动效 | 触发 | 时长 | 曲线 | 做法 |
|---|---|---|---|---|
| 打开分支 | 工具栏检查器 / 开分支 | 320ms | 系统弹簧曲线 | 检查器从右侧 `translateX(292px) → 0`，同时轻微淡入；内容保持不动，玻璃盖在内容边上 |
| 预设菜单 | 点输入框的「主思考」 | 280ms | 系统弹簧曲线 | 从箭头处 `scale(.9) → 1`，`transform-origin` 设为箭头位置 |
| 切换设置分页 | 点设置侧栏 | 280ms | 系统弹簧曲线 | 内容 `opacity .2 → 1`，`translateY(-6px) → 0` |
| 发送 → 生成中 | 发送 / 停止 | 240ms | 系统弹簧曲线 | 发送按钮与停止按钮交叉淡入，过程行 `translateY(2px)` 淡入 |
| 选区工具条 | 选中文字 | 260ms | 系统弹簧曲线 | 贴在选区旁 `scale(.88) → 1`：02 在选区上方、箭头朝下，07 在选区下方、箭头朝上 |
| 命令面板 | ⌘K | 320ms | 系统弹簧曲线 | `scale(.94) → 1`，`translateY(-5px) → 0`，顶部中心为原点 |
| 设置面板本身 | 打开设置 | 340ms | 系统弹簧曲线 | 从工具栏下方 `translateY(-14px)` 落下（sheet 的既有例外） |

`?rm=1` 或系统「减少动态效果」时，上述位移与缩放全部取消，只保留 180ms 淡入；转圈和光标仍然保留（状态指示）。中段帧的冻结由 `window.__native.playMotion(name, 0.24)` 暂停 `animation` 并给负 `animation-delay` 得到，`shoot.mjs` 用几何值确认它确实在两端之间。

## 十个界面

每一屏先定「最显眼的是什么」，其余退到它后面：

1. **空白启动**（`screen=1`）——最显眼的是输入框；新对话没有标题、没有示例问题，左栏不选中任何一条。
2. **主对话**（`2`）——最显眼的是正在读的那段回答；提问是右对齐的系统蓝浅底气泡，表格是圆角交替行，代码块带语言和复制，公式用 KaTeX；末尾两条分支 chip，选中句子上浮出「开分支 / 存入笔记」。
3. **分支展开**（`3`）——最显眼的是检查器里正在生成的追问；检查器含「分支 · 笔记」分段、两条分支、来源引用、继承计数、过程行和底部追问框；主线的来源句用强调色标出。
4. **生成中**（`4`）——最显眼的是过程行和流式光标；发送变停止，上一轮保留为上下文。
5. **菜单与弹出层**（`5a` / `5b`）——最显眼的是菜单本身。预设菜单贴着输入框的预设按钮、箭头朝下；左栏右键菜单在光标行右侧、带子菜单、删除为危险色。两张分别截。
6. **项目文件**（`6`）——最显眼的是 notes.md 这张纸；工具栏是面包屑 + 文件状态，右侧主对话，不叠检查器。
7. **PDF 论文**（`7`）——最显眼的是论文页；两栏正文、标题作者摘要、示意图，选中一句后在列上方浮出工具条（那里是空白，不盖正文），右侧主对话。
8. **笔记**（`8`）——最显眼的是笔记卡；三条笔记，一条带黄色荧光标记，来源和日期是数据，卡片右下角是「3 条 · 已保存」。
9. **设置**（`9`，六个分页）——最显眼的是当前分页的分组框。模型预设（默认 + 三个预设 + 展开字段）、供应商（已连接 / 错误 / 高级 / 能力缓存）、指令（内置 / 已修改 / 有新版本 / 项目）、阅读（外观 / 字体 / 字号 / 行距 / 栏宽 / 预览 / 论文 key）、用量（范围、四个统计、30 天堆叠柱 + 命中率折线、按模型表）、数据（路径、会话、附件、日志、存储条、危险、关于）。
10. **搜索 / 命令面板**（`10`）——最显眼的是搜索框和选中的结果；⌘K 面板在窗口上方居中，结果按对话 / 项目文件 / 命令分组，命中词高亮。

第 11 屏 **控件一览**（`controls`）不在十屏内：按钮、选择、输入、行、状态、工具栏、菜单、尺寸、排版的默认 / 悬停 / 按下 / 焦点 / 禁用都排在一起，方便逐项检查。

## 对照方案和 HIG 的取舍

- **设置用 sheet，不用独立窗口。** 方案里要求「设置 sheet 从工具栏下方落下」，HIG 的 Settings scene 更常见的是一个独立窗口。这里选了 sheet：1120×620、顶部圆角、侧栏带搜索和六个彩色分类。代价是它遮住了主窗口，不能像系统设置那样单独摆放。
- **检查器从工具栏下方开始**，不占标题栏那一行；这样工具栏胶囊永远是完整的，检查器滑入时也不会和窗口按钮抢位置。HIG 的 inspector 通常也是工具栏之下的面板。
- **侧栏的彩色方块给「分类」而不是每一条对话。** 系统设置里每一行都是一个设置类别，所以有方块；邮件侧栏的对话是纯文本。这里把彩色方块给「对话 / 项目 / 设置」三个类别，以及设置侧栏的六页，避免 20 个彩色方块把侧栏变成糖果盘，同时保留「像系统设置」的识别点。
- **主按钮用系统强调色实心，危险操作用浅红底 + 红字**，不把删除做成大块实心红；错误行（OpenRouter）用浅红渐变 + 文字状态，不靠颜色单独表意。
- **弹出层一律带箭头并用箭头定位 `transform-origin`**（预设、选区、右键菜单、子菜单）；设置是 sheet 所以没有箭头。命令面板没有触发按钮，它从窗口顶部中心出现。
- **图标用 Phosphor regular（MIT）而不是手绘或 SF Symbols 原件**。Phosphor 的圆头线条最接近 SF Symbols 的 regular 字重；彩色方块里用 fill 变体。SF Symbols 本身不能随样张分发。
- **回答正文 14px**（方案要求），而 HIG 的 macOS body 是 13px；13 留给界面控件、侧栏行和设置标签。这样做是为了让中文长段落在 640 栏宽里仍然舒服。
- **修身的中性色**：没有用 macOS 的纯 `#ECECEC`，而是从壁纸采样出冷灰；深色用 `#131316`，不是纯黑。玻璃的 tint 和饱和度都写死在 token 里，深浅各一套。
- **动效只出现在「需要解释空间关系」的地方**：检查器、弹出层、设置分页、发送变停止、选区工具条、命令面板。悬停和按下只变色或 1px 位移，不做动画；键盘快捷键不重复播动画。
- **图表不做交互**：用量页是渲染出来的 SVG 柱 + 折线，图例、轴标签、模型表齐全，但没有 tooltip / 悬停读数——样张的验收看的是版面，不是数据探索。
- **命令面板的动效是有意保留的例外**：按 `review-animations` 的规则，键盘触发的面板不该有动画；方案把它列为要演示的动效，所以保留 320ms 的缩放淡入。要严格守技能规则，删掉 `.m-palette` 这一条即可。
- **侧栏的悬停 / 选中只靠填充和字重**，不换图标、不加缩进动画；按下只深一档，符合「高频操作不动」。

## 素材与许可

- 图标：[Phosphor Icons](https://phosphoricons.com) v2，**MIT**，© Phosphor Icons。取自 `~/Dev/aside-refs/icons/phosphor/package/assets/{regular,fill}`，按名内联进 `app.js` 的 `I` / `IF` 两个表；没有使用图标字体或外部请求。
- 公式排版：KaTeX（MIT），从工程自身的 `node_modules/katex/dist/` 加载。
- 动效思路：锚点 origin、`scale(.9–.94)` + opacity 的入场方式参考 [ibelick/motion-primitives](https://github.com/ibelick/motion-primitives) 的 `morphing-popover`、`transition-panel`（MIT）；这里是原生 CSS keyframes，不是 React 实现。
- 设计参考：`refs/apple.DESIGN.md`、HIG（Sidebars / Toolbars / Popovers / Sheets / Lists and tables）、`~/Dev/aside-refs/design/VoltAgent_awesome-design-md/design-md/arc/DESIGN.md`（玻璃、内缩侧栏、单色 chrome 的克制做法）、`ui-design-patterns` 与 `web-design-guidelines`。
- 壁纸和 PDF 示意图是 CSS / 内联 SVG 画的，没有图片文件，也没有网络请求。

## 自检

跑过：

```
./node_modules/.bin/electron experiments/style-v3/native/shoot.mjs
```

结果：44 张，通过对比度（正文 ≥4.5、次要 ≥4.5、弱 ≥3，浅深各 9 对）、无横向溢出、所有截断文字带省略号、几何（侧栏 232 / 行 28 / 工具栏 52 / 分组圆角 10 / 控件 28）、六个动效中段帧、减少动态效果只淡入。`motion-branch-mid-reduced.png` 是 `rm=1` 的检查帧。

另外跑了 `node --check app.js shoot.mjs` 和 `./node_modules/.bin/tsc --noEmit`（exit 0）。`pnpm -s typecheck` 在 worktree 里会先触发 `pnpm install`，被 `ERR_PNPM_UNSAFE_MODULES_DIR` 挡住（worktree 的 `node_modules` 指向主仓库），所以直接用本地 tsc。

### 我自己看出来、还没解决的问题

1. **选区工具条靠留白让位。** 主对话在代码块下留了 48px，工具条浮在选区上方；PDF 的选区在右栏首段，工具条改到选区下方，靠该段 44px 的下边距留白。两处都不压正文；换成别的内容密度，需要重新量这段留白。
2. **设置面板统一 1120×620（用量页刚好放下），较短的数据 / 阅读页底部仍有约 40–80px 留白。** 这是固定高度换来的自然留白，没有逐页变高。
3. **紫色强调色下白字主按钮的对比度约 4.1:1**，低于小字 4.5。系统紫本身如此（Apple 也这么用），自动审计只覆盖正文 / 次要 / 弱三档文字 token，没有覆盖「白字在强调色上」。若要守死 AA，需要把浅色紫压深到 `#a544d0` 左右，会离 systemPurple 远一点。
4. **设置是 sheet 而不是独立 Settings 窗口**，见上面的取舍。
5. **这是静态样张，不是可操作控件。** 输入框、开关、弹出按钮用 `div/button` 画出状态，没有真实输入、键盘导航和表单语义；悬停 / 按下 / 焦点的差异在控件一览页里以类名展示，真实指针交互只能在浏览器里试。
6. **所有截图是 1440×900 固定画布**，没有做窄窗、窗口缩放和多显示器；样张只交这个尺寸。
7. **PDF 的图是示意图**（灰色圆角框 + 连线），不是论文原图；正文英文段落除摘要和选中句外是按论文语气补的占位段落。
8. **用量数据是固定的示例序列**（30 天堆叠值 + 命中率），不是从 `usageStats` 算出来的；柱、线、图例和模型表的关系是对的，但数字对不上真实会话。
9. 截图脚本以 2× 设备像素抓取后再缩到 1440×900（`capture()` 里做了尺寸修正）；如果换一台没有 Retina 的机器，`nativeImage` 的原始尺寸会不同，脚本仍会缩到目标尺寸。

截图路径在 `shots/`：

- 十屏：`01-empty-{light,dark}.png`、`02-conversation-{light,dark}.png`、`03-branch-{light,dark}.png`、`04-streaming-{light,dark}.png`、`05a-preset-menu-{light,dark}.png`、`05b-context-menu-{light,dark}.png`、`06-file-{light,dark}.png`、`07-paper-{light,dark}.png`、`08-notes-{light,dark}.png`、`10-search-{light,dark}.png`
- 设置：`09-settings-{presets,providers,instructions,reading,usage,data}-{light,dark}.png`
- 紫色：`12-conversation-purple-{light,dark}.png`
- 控件：`11-controls-{light,dark}.png`
- 动效中段：`motion-{branch,preset,settings-page,streaming,selection,palette}-mid.png`、`motion-branch-mid-reduced.png`
- 总览：`overview.png`（43 张，4 列）

## 验收修改（12-11 第二轮）

逐条对应验收意见，截图都在 `shots/`。

1. **会话统计去重。** 输入框上方的整行统计（`5 轮 · 28 tok/s · 1,284 token · 缓存 81% · 18%`）从 02 / 03 / 04 / 05a / 05b / 08 / 10 全部删除；上下文占用只剩输入框底栏右侧、`⌘↩` 左边的小圆环加百分比（18%、21%、14% 按屏）。截图：`02-conversation-*`、`03-branch-*`、`04-streaming-*`、`05a-preset-menu-*`、`05b-context-menu-*`、`08-notes-*`、`10-search-*`。
2. **版本号。** 数据页「关于」改成 0.1.3；设置左栏底部的「旁问 1.2.0 · 关于」整块删除，关于只在数据页的「关于」分组。截图：`09-settings-data-*`。
3. **保存提示。** 设置每页右上角的绿色「已保存」徽章、阅读页底部的「已保存 · 12月10日 21:14」、供应商页底部的「零数据保留 · 关闭 · 12月10日 21:14」全部删除；只保留 MinerU key 后面的「已保存」。截图：全部 `09-settings-*`、`09-settings-reading-*`。
4. **笔记 popover。** 笔记卡从右下角移到工具栏「笔记」按钮正下方：右边缘对齐窗口右内边距（20px），顶部朝上的箭头对准按钮中心，`transform-origin` 在同一位置，弹出 280ms。截图：`08-notes-*`。
5. **选区工具条统一。** 02 和 07 用同一个 `selectionPopover()` 和同一套箭头规则：02 浮在选区上方、箭头朝下；07 后来改到选区下方、箭头朝上（见 #11）。两处都落在预留留白里，不压正文。截图：`02-conversation-*`、`07-paper-*`。
6. **当前文件。** 06 / 07 的左栏不再高亮任何对话，改为高亮 `notes.md` / `attention.pdf`（强调色实心、白色文件图标）；06 右侧主对话换成 notes.md 的对话：引用「缩放因子能不能学出来？」以及一问一答，不再出现 attention.pdf 的引用条。截图：`06-file-*`、`07-paper-*`。
7. **PDF 版式与框图。** 节标题 3.2.1 移到左栏正文顶端，两栏正文紧接摘要；框图按原论文重画成竖向流程 Q、K → MatMul → Scale → Mask (opt.) → SoftMax → MatMul ← V → 输出，细线、箭头、灰度，图下保留图注；框图下补 3.2.2（见 #12）。截图：`07-paper-*`。
8. **右键菜单落点。** 菜单左上角落在被右键那一行的鼠标点（窗口内 x≈200、行中心 y≈151），不再悬在行上方；菜单和子菜单按 macOS 菜单的做法不带箭头。截图：`05b-context-menu-*`。
9. **空状态。** 输入框上移到内容区约 40% 高度；下方加一排三个最近对话胶囊（左栏前三个标题），复用工具栏胶囊的玻璃样式，没有任何说明文字或问候语。截图：`01-empty-*`。
10. **设置面板高度。** 面板从 700 收到 620（用量页刚好放下），不再固定留一大截空白；数据页行高加到 46、预设页保留 38 的行高，两页底部留白随之收窄。没有做逐页变高动画。截图：全部 `09-settings-*`，重点 `09-settings-usage-*`、`09-settings-data-*`、`09-settings-presets-*`。

动效中段帧（`motion-*-mid.png`）与 `motion-branch-mid-reduced.png` 也已用改后的组件重拍。

11. **07 选区工具条改到下方。** 07 的选中句在右栏首段，上方只有正文，工具条仍会压到摘要末行。现在工具条落在选中段下方、箭头朝上，段落后留 44px（`.pdf-cols p.pdf-sel-p`）承接工具条，下接的正文从工具条下方开始。截图中 "through an attention mechanism" 与 "The two most..." 都不再被盖住。截图：`07-paper-*`。
12. **07 补 3.2.2 Multi-Head Attention。** 框图下新增节标题、两段两栏正文、两行 KaTeX 公式（MultiHead 与单头 Attention），正文补到 h = 8，最后一行落在页面下内边距上方约 30px，不再有半页空白。同时把图高从 218 收到 210、图前距和 3.2.2 间距收窄，保证内容不溢出纸张。截图：`07-paper-*`。
13. **08 笔记卡尾部与箭头。** 底部只留「3 条」，去掉「· 已保存」；朝上箭头的描边由固定的黑色改为从 `--label` 派生的 `color-mix(... 44%, transparent)` 加 1px 阴影，浅色是灰线、深色是亮灰线，两种主题下都能看见。截图：`08-notes-light.png`、`08-notes-dark.png`。

# 图标盘点（第一轮）

这一轮只做资产：一套自己的图标、一张可以审阅的样张、这份盘点。界面不动，`Icons.tsx` 里的 20 个旧图标也暂时保留；第二轮按这张表逐一替换。

盘点范围是 `src/renderer/src` 里所有可点的控件、被当作图标用的字形，以及 `Icons.tsx` 的现状。图表、正文里的 SVG 和 `build/icon.svg` 不算界面图标，只在最后说明边界。

## 现状

- `Icons.tsx` 有 **20** 个导出（任务说明里的 18 个，加上 `ArrowLeftIcon`、`EditIcon`）：描边 1.4–1.9，尺寸 11–16，大部分组件自己写死 `width`/`height`，没有统一的网格和线宽。
- 没有用组件、直接当图标用的字符：`×`（删除/关闭）、`＋`（新建/添加）、`↩`（继承）、`›`（面包屑分隔）、`✓`（下拉选中）。其中 `×` 和 `＋` 出现最多；旧的 `⑂` 已经只留在 `Icons.tsx` 的注释里。
- 下拉框、思考档位、图示步骤各自内联了 10–12px 的 chevron，共 4 处不同画法；`styles.css` 里还有一个给图示下拉框用的 data URI chevron。
- 统计行的圆环、用量图表、跳转栏的刻度是图形，不是图标；它们不进入图标集。

## 怎么读这张表

- **模式**只有三种：
  - **只用图标**：通用动作，图标本身没有歧义；必须保留 `aria-label`，并在悬停时给一个短名字（延迟出现，不用浏览器 `title` 的即时气泡）。
  - **图标 + 文字**：名词本身重要，或者图标是我们的签名图形、单独看不够确定；设置分页、栏分组、工具行、文件块都属于这一类。
  - **只用文字**：图标说不清，或者文字本身就是内容：预设名、字体名、`允许`/`拒绝`、范围、状态、面包屑、确认框。
- 计数按“控件模式”算：六项设置导航算一组，三个外观选项算一组，每一类工具行算一种；同类重复的输入框和下拉框不逐个计数。下拉框的 chevron 是控件的一部分，不单独算一个控件。
- 位置写的是盘点时控件的起点；同一模式在别处重复时用“同类”注明。别的改动可能让行号移动，第二轮以控件和文字为准，不以行号为准。

## 清单

### 外壳与左栏

| 位置 | 现在 | 提议 | 模式 | 说明 |
|---|---|---|---|---|
| `App.tsx:58` | 文字「重试」 | `retry` | 图标 + 文字 | 打开失败后的恢复动作，文字说明对象，图标帮助扫读。 |
| `App.tsx:81` | `PanelIcon`（16） | `panel` | 只用图标 | 展开对话列表；已有 `aria-label`。 |
| `App.tsx:104` | 整条通知可点，文字 | — | 只用文字 | 整条通知就是关闭目标，再加一个 `×` 只会多一个焦点。 |
| `Rail.tsx:48` | `×`（删除对话） | `trash` | 只用图标 | 悬停才出现的行内动作；`aria-label` 已有，确认框负责说清代价。 |
| `Rail.tsx:106` | `PanelIcon open`（16） | `panel` | 只用图标 | 收起对话列表；开合状态第二轮用按钮的 `aria-expanded`，不靠填充。 |
| `Rail.tsx:115` | `＋`（新对话） | `plus` | 只用图标 | 目前只有 `title`，第二轮补 `aria-label` 和延迟名字。 |
| `Rail.tsx:123` | `ChevronIcon` + 「对话」 | `chat` + 文字 + `chevron` | 图标 + 文字 | 栏分组；chevron 表示折叠，旋转由按钮状态控制。 |
| `Rail.tsx:140` | 文字「项目」 | `folder` + 文字 | 图标 + 文字 | 栏分组，图标补上“项目”这个名词的类别。 |
| `Rail.tsx:142` | `chevron` + `FolderIcon` + 项目名 | `chevron` + `folder` + 文字 | 图标 + 文字 | 一行里两个图标各司其职：chevron 是开合，folder 是项目。 |
| `Rail.tsx:152` | `＋`（项目内新对话） | `plus` | 只用图标 | 悬停行内动作。 |
| `Rail.tsx:160` | `×`（移除项目） | `trash` | 只用图标 | 会删除项目里的对话，确认框已说明文件夹不动。 |
| `Rail.tsx:174` | `＋ 打开文件夹` | `folder-plus` + 文字 | 图标 + 文字 | 名词重要；`folder-plus` 比单独的 `plus` 更准确。 |
| `Rail.tsx:181` | `GearIcon` + 「设置」 | `settings` + 文字 | 图标 + 文字 | 左栏底部的导航项，文字不该省。 |
| `Rail.tsx:186` | 文字「还没有对话」 | — | —（空状态） | 不是控件，只为完整列出。 |

### 分支栏

| 位置 | 现在 | 提议 | 模式 | 说明 |
|---|---|---|---|---|
| `Margin.tsx:144` | 文字面包屑 + `›` | — | 只用文字 | 分支名是内容；`›` 是标点，不换成图标，避免一行里出现三种符号。 |
| `Margin.tsx:166` | `ForkIcon`（13）+ 分支数 | `branch-tree` + 数字 | 图标 + 文字 | 这个按钮打开的是分支树，不是开分支；换成 `branch-tree`。 |
| `Margin.tsx:177` | `×`（关闭分支栏） | `close` | 只用图标 | 已有 `aria-label`。 |
| `Margin.tsx:196` | `↩` + 「继承 N 条」+ 展开/收起 | `inherit` + 文字 | 图标 + 文字 | 数量是数据，`展开/收起` 是状态词；图标只说明“继承”这个类别。 |
| `Margin.tsx:116` | 圆点 + 分支名 + 数字 | — | 只用文字 | 分支树的行；圆点是空分支的数据标记，不是可点图标。 |
| `Margin.tsx:77` | 无 | — | 无图标 | 拖拽调宽的手柄保持不可见。 |

### 消息、过程与工具

| 位置 | 现在 | 提议 | 模式 | 说明 |
|---|---|---|---|---|
| `Message.tsx:41` | 10px 内联 chevron + 「思考」+ 字数 | `chevron`（14）+ 文字 | 图标 + 文字 | chevron 是开合状态，`思考` 和字数是内容。 |
| `Message.tsx:105` / `115` | 文字「允许」「拒绝」 | — | 只用文字 | 审批是明确的决定；加图标会替读者做判断。 |
| `Message.tsx:75` | 工具名 + 参数 + 状态 | `folder` / `file` / `search` / `find` / `file-plus` / `edit` + 文字 | 图标 + 文字 | 六种工具各一个图标：列目录、读取、搜索、查找、写入、修改；状态仍是文字。 |
| `Message.tsx:191` | 「N 次调用」+ 摘要 + 失败数 | `process` + 文字 | 图标 + 文字 | 一次折叠的调用组；`process` 标记“这是过程”。 |
| `Message.tsx:246` | 10px 内联 chevron + 「过程 · …」 | `process` + `chevron` + 文字 | 图标 + 文字 | 图标说明类别，chevron 说明开合；两个都不省。 |
| `Message.tsx:438` | `CopyIcon` / `CheckIcon` | `copy` / `check` | 只用图标 | 复制成功时换成 `check`，保留 `aria-label`；延迟名字写「复制」/「已复制」。 |
| `Message.tsx:449` | `RetryIcon` | `retry` | 只用图标 | 重试。 |
| `Message.tsx:464` | `ForkIcon`（13）+ 分支名 | `fork` + 文字 | 图标 + 文字 | 分支名是内容；`fork` 是签名图形，不单独承担语义。 |
| `Message.tsx:481` | `ForkIcon`（12）+ 「分支」 | `fork` + 文字 | 图标 + 文字 | 划选后的浮动动作；保留「分支」这个词。 |
| `Message.tsx:498` | `ForkIcon`（16） | `fork` | 只用图标 | 回答边上的常驻入口，悬停出现；已有 `aria-label`。 |
| `Message.tsx:429` | 流式光标 | — | 无图标 | 状态，不是控件。 |

### 输入框与附件

| 位置 | 现在 | 提议 | 模式 | 说明 |
|---|---|---|---|---|
| `Composer.tsx:244` | `PaperclipIcon` | `attach` | 只用图标 | 添加附件；已有 `title`/`aria-label`。 |
| `Composer.tsx:270` | `ThinkIcon` + 档位下拉 | `think` + 文字 | 图标 + 文字 | 图标说明“思考”，档位是数据；单独一个灯泡说不清档位。 |
| `Composer.tsx:280` | 文字「配置模型」 | — | 只用文字 | 兜底动作，没有预设时才出现；不需要图标。 |
| `Composer.tsx:286` | `StopIcon` | `stop` | 只用图标 | 停止生成；圆形的危险浅底由样式负责。 |
| `Composer.tsx:296` | `SendIcon` | `send` | 只用图标 | 发送；已有 `aria-label`。 |
| `attachmentView.tsx:209` / `244` | `CloseIcon`（11） | `close` | 只用图标 | 去掉附件；`aria-label` 带文件名。 |
| `attachmentView.tsx:231` | `FileIcon` + 文件名 + 体积 | `file` + 文字 | 图标 + 文字 | 文件块；图标只说类别，名字和体积是内容。 |
| `attachmentView.tsx:305` | `CloseIcon`（11） | `close` | 只用图标 | 整图查看层的关闭。 |

### 笔记

| 位置 | 现在 | 提议 | 模式 | 说明 |
|---|---|---|---|---|
| `Notebook.tsx:635` | 「本对话」「全部」 | — | 只用文字 | 范围名是内容。 |
| `Notebook.tsx:662` | `PlusIcon` | `plus` | 只用图标 | 新建笔记；已有 `aria-label`。 |
| `Notebook.tsx:672` | `ChevronIcon` | `chevron` | 只用图标 | 收起笔记卡。 |
| `Notebook.tsx:691` | 搜索框（无图标） | `search`（14，装饰） | 只用文字 | 输入框保留占位「搜索」和 `aria-label`；左侧加一个不参与焦点的小放大镜。 |
| `Notebook.tsx:721` | 标题 + 时间 + 预览 + 来源 | — | 只用文字 | 笔记行。 |
| `Notebook.tsx:747` | `ArrowLeftIcon` | `arrow-left` | 只用图标 | 返回列表。 |
| `Notebook.tsx:770` | `TrashIcon` | `trash` | 只用图标 | 删除笔记；确认框负责说清。 |
| `Notebook.tsx:779` | `ChevronIcon` | `chevron` | 只用图标 | 收起编辑器。 |
| `Notebook.tsx:792` | 「编辑」「预览」 | — | 只用文字 | 视图切换。 |
| `Notebook.tsx:844` | `EditIcon`（15） | `note` | 只用图标 | 笔记本入口。现在用铅笔，换成签名 `note` 更像“一张纸”，也和编辑动作区分开。 |

### 设置

| 位置 | 现在 | 提议 | 模式 | 说明 |
|---|---|---|---|---|
| `Settings.tsx:57` | `×`（关闭设置） | `close` | 只用图标 | 已有 `aria-label`。 |
| `Settings.tsx:65` | 六项纯文字导航 | `sliders` / `server` / `quote` / `book` / `chart` / `database` + 文字 | 图标 + 文字 | 模型预设、供应商、指令、阅读、用量、数据。分页名是名词，不能只剩图标。 |
| `settings/Fold.tsx:23` | `ChevronIcon` + 摘要 | `chevron` + 文字 | 图标 + 文字 | 预设和供应商的折叠行；chevron 是状态，摘要是内容。 |
| `settings/Data.tsx:51` | 文字「在 Finder 中显示」 | `external` + 文字 | 图标 + 文字 | 打开系统位置。 |
| `settings/Data.tsx:64` | 文字「导出全部」 | `export` + 文字 | 图标 + 文字 | 导出是写出磁盘。 |
| `settings/Data.tsx:91` | 文字「清空」 | `trash` + 文字 | 图标 + 文字 | 危险动作；图标用危险色，文字保留。 |
| `settings/Presets.tsx:195` | 文字「删除预设」 | `trash` + 文字 | 图标 + 文字 | 同上。 |
| `settings/Presets.tsx:207` | `＋ 添加预设` | `plus` + 文字 | 图标 + 文字 | 新建。 |
| `settings/Providers.tsx:282` | 文字「保存」/「更新」 | — | 只用文字 | Key 字段自带语境；加图标反而多一个符号。 |
| `settings/Providers.tsx:290` | 文字「移除 Key」 | — | 只用文字 | 明确的动词 + 名词；不需要图标。 |
| `settings/Providers.tsx:362` | 文字「删除供应商」 | `trash` + 文字 | 图标 + 文字 | 危险动作。 |
| `settings/Providers.tsx:381` | 搜索框（无图标） | `search`（14，装饰） | 只用文字 | 同笔记搜索。 |
| `settings/Providers.tsx:387` | 文字「取消」 | — | 只用文字 | 取消。 |
| `settings/Providers.tsx:397` | 供应商模板（名称 + 地址） | — | 只用文字 | 模板名和地址是内容。 |
| `settings/Providers.tsx:419` | `＋ 添加供应商` | `plus` + 文字 | 图标 + 文字 | 新建。 |
| `settings/Reading.tsx:65` | 三个纯文字外观选项 | `monitor` / `sun` / `moon` + 文字 | 图标 + 文字 | 跟随系统、浅色、深色；窄栏时可以退成只用图标，但 `aria-label` 必须留。 |
| `settings/Reading.tsx:77` | 四个字体名 | — | 只用文字 | 字体名就是样本，不能换成图标。 |
| `settings/Reading.tsx:108` / `119` / `130` | 字号、行距、栏宽下拉 | — | 只用文字 | 数值和档位名是内容；下拉箭头是控件 chrome。 |
| `settings/Instruction.tsx:91` | 文字「恢复内置」 | `restore` + 文字 | 图标 + 文字 | 回到内置文本。 |
| `settings/Usage.tsx:308` | 文字「清除」 | `trash` + 文字 | 图标 + 文字 | 清本地能力缓存；不用危险色，因为不删对话和笔记。 |
| `settings/charts/ChartTable.tsx:16` | 「查看表格」`<summary>` | — | 只用文字 | 原生 details 的三角是控件 chrome；换成图标会多一个要维护的状态。 |

### 菜单、下拉和图示

| 位置 | 现在 | 提议 | 模式 | 说明 |
|---|---|---|---|---|
| `Select.tsx:161` | 内联 10px chevron | `chevron`（14） | 只用图标（装饰） | 下拉触发器的箭头；它不单独承担语义，点击区域是整个按钮。 |
| `Select.tsx:228` | 字符 `✓` | `check`（14） | 只用图标（装饰） | 选中行的勾；行本身有 `aria-selected`。 |
| `JumpRail.tsx:116` | 短横刻度 | — | 无图标 | 刻度是图形；每轮的问题在悬停卡片里。 |
| `figureFence.ts:172` | 12px 内联 chevron | `chevron-left` / `chevron-right` | 只用图标 | 图示步骤的上一步/下一步。图示在 iframe 里，读不到 `Icon.tsx`；第二轮要么内联同一组 path，要么保留图示自己的 12px 语法。 |
| `figureCss` / `--select-chevron` | data URI 10px chevron | `chevron` | 只用图标（装饰） | 图示里的下拉框读不到变量；第二轮换成内联 SVG 后可以统一。 |
| `styles.css` | 无图标 | — | — | 第二轮才加 `--icon-sm/md/lg`；这一轮只写进 `docs/design.md`。 |

### 其余控件

| 位置 | 现在 | 提议 | 模式 | 说明 |
|---|---|---|---|---|
| `Markdown.tsx:107` | 文字「复制」/「已复制」 | `copy` / `check` | 只用图标 | 代码块的复制；语言名留在左边，图标只承担动作。 |
| `ThinkSelect.tsx:81` | `RetryIcon` | `retry` | 只用图标 | 重新读取思考档位；`aria-label` 已有。 |
| `ThinkSelect.tsx:104` / `ModelField.tsx:59` | 文字「读取…失败 · 重试」 | — | 只用文字 | 错误句已经说了发生了什么、怎么办，再加图标会重复。 |
| `Confirm.tsx:103` / `106` | 文字「取消」/「删除」 | — | 只用文字 | 确认框里的两个决定；图标会替读者做判断。 |
| `Usage.tsx:141` | 三个范围文字按钮 | — | 只用文字 | 7 天、30 天、全部是时间范围，图标说不清。 |
| `Notebook.tsx:760` / `827` | 标题、正文输入 | — | 只用文字 | 输入框本身是内容，不需要图标。 |
| `Providers.tsx` / `Presets.tsx` / `Instruction.tsx` 的输入框与文本域 | 无图标 | — | 只用文字 | 名称、地址、Key、温度、上限、提示词都是文字内容。 |
| `Providers.tsx:302` | 开关（零数据保留） | — | 无图标 | 开关是控件 chrome；用 `role="switch"` 和 `aria-checked`，不换成勾/叉。 |

### 旧图标对照

| `Icons.tsx` | 新名字 | 备注 |
|---|---|---|
| `PanelIcon` | `panel` | 不再用填充表示开合。 |
| `ForkIcon` | `fork` | 从“箭头分叉”改成“一页字，其中一行引到侧卡”。 |
| `CopyIcon` | `copy` | 同构。 |
| `CheckIcon` | `check` | 同构。 |
| `RetryIcon` | `retry` | 同构。 |
| `GearIcon` | `settings` | 重画成六齿、厚齿、大轴的齿轮；14px 也能读出是齿轮。 |
| `FolderIcon` | `folder` | 同构。 |
| `GaugeIcon` | `gauge` | 从半圆改成整圆表盘，避免 14px 像笑脸。 |
| `DatabaseIcon` | `database` | 同构，略微加宽。 |
| `SendIcon` | `send` | 同构。 |
| `StopIcon` | `stop` | 仍是唯一的实心方块。 |
| `ThinkIcon` | `think` | 保留灯泡（应用一直这样表示思考），只按同一支笔重画。 |
| `ChevronIcon` | `chevron` | 旋转由 CSS 负责。 |
| `PaperclipIcon` | `attach` | 同构。 |
| `FileIcon` | `file` | 同构。 |
| `CloseIcon` | `close` | 同构。 |
| `PlusIcon` | `plus` | 同构。 |
| `ArrowLeftIcon` | `arrow-left` | 同构。 |
| `EditIcon` | `edit` | 铅笔保留给“修改”；笔记本入口改用 `note`。 |
| `TrashIcon` | `trash` | 同构。 |

## 场景

- **深色模式**：图标只读 `currentColor`，不写死纸色或墨色。浅色纸上的 1.6 在深色纸上会因为“亮线在暗底上膨胀”显得略重；这是正常的，不因此给深色单独加粗。
- **1x 清晰度**：主笔画落在整格/半格上，16px 是默认尺寸（1.6 × 16/24 ≈ 1.07px），14px 用于密集行（≈0.93px）。14 和 16 不可能同时和像素网格完全对齐；`icons-sheet@1x.png` 是这条规则的检查面。需要更清楚时优先换 16，不靠加粗。
- **窄栏**：`图标 + 文字` 在窄栏里先隐藏文字，保留图标和 `aria-label`；删除、导出这类只有一个入口的动作不隐藏文字。不要为窄栏出第二套尺寸。
- **焦点环**：图标不画自己的焦点环；焦点环由按钮的 `:focus-visible` 包住整个点击区域。图标颜色跟着按钮状态走。
- **加载/执行中**：不给图标加旋转动画。过程用现有的 `process-dot` 或状态词表示“执行中”；`retry` 在请求中禁用并降透明度，不换成另一个图标。
- **Windows 强制颜色**：只用内联 SVG + `currentColor`，除停止方块和小圆点外不填充，强制颜色可以整体重着色；不要用背景图当图标，也不要用颜色单独承载状态。select 的 data URI chevron 是已知例外，第二轮换成内联 SVG。
- **禁用**：同一个图标降透明度（约 0.4–0.5），不画第二套“禁用图标”。
- **减少动态**：chevron 的旋转走 `--fast`，`prefers-reduced-motion` 下直接切换。
- **状态切换**：`copy` → `check`、`chevron` 旋转、`stop` 出现，都是同一个按钮内的状态，不改变点击区域和焦点位置。

## 计数

按上面的计数规则（同类控件算一种，下拉箭头算控件的一部分）：

- **只用图标**：25 个控件。含删除 3、关闭 3、附件移除 2、新建/发送/停止/附件 6、面板开合 2、笔记列表/返回/收起/入口 4、复制 2、重试 1、刷新 1、开分支 1。
- **图标 + 文字**：28 个控件模式。含六项设置导航、三个外观选项、两个栏分组、工具/过程行、分支付件、文件/附件块、数据动作、删除/添加、设置入口、继承条、思考档位、恢复内置、清缓存、打开文件夹、打开系统位置。
- **只用文字**：21 个控件模式。含审批与确认框按钮、笔记视图与范围、字体选项、阅读数值下拉、用量范围、错误重试、搜索框、Key 动作、面包屑、分支树行、笔记行、配置模型、取消模板、表格摘要、通知关闭、文本输入模式。
- **装饰性图标**（不算控件）：5 个：2 个搜索框前的小放大镜、`Select` 的 chevron、选项的 `check`、图示下拉的 data URI chevron。
- **图示自己的控件**：2 个（上一步/下一步），在 iframe 里，第二轮单独处理。
- **无图标控件**：跳转栏刻度、分支栏拖拽手柄、笔记卡的四边/四角、零数据保留开关、原生 details 三角；它们保持图形或原生 chrome。

## 边界

- `build/icon.svg` 是应用图标，不进入 24px 图标集；它的“正文一行 + 短线 + 侧卡”是签名图标的来源（`think` 保留灯泡，是例外）。
- 正文里的 KaTeX、Shiki 高亮、图示 SVG 和 chart 图形不是界面图标。
- `docs/design.md` 的「图标」一节定义规则；这份文档只负责盘点和第二轮替换清单。第二轮替换时以 `icons.ts` 的名字为准，不再新增同义图标。

# 09 设置 / 11 控件总表 · 自查

## 产物

- `shots/9-{presets,providers,instructions,reading,usage,data}-{light,dark}.png`（12 张）
- `shots/11-{light,dark}.png`（2 张）
- `shots/motion-9-page-switch.png`、`shots/motion-9-sheet-rise.png`
- `perf.json`（ONLY=9,11）

分页和动效都按约定声明在屏幕的 `meta` 里：

```ts
meta.pages = ['presets','providers','instructions','reading','usage','data']
meta.motions = [
  { name: '9-page-switch', delayMs: 80 },
  { name: '9-sheet-rise', delayMs: 120 },
]
```

屏幕从 `ScreenProps.page` 读当前页，切换分页时写回 `?page=`；不认识的页回退 `presets`。
`9-page-switch` 在 presets 与 instructions 之间切页，内容层 160ms、只动 opacity 和 translateY；
`9-sheet-rise` 先用 `data-instant` 把面板复位到底部、下一帧打开，380ms 升起到位，120ms 拍中段帧。
设置窗首次挂载也用 `data-instant`，否则隐藏窗口的第一次绘制会抓到面板升到一半的静止图。

`motion-9-sheet-rise.png` 是有效的中段帧（面板半透明、约 12px 偏下）。`motion-9-page-switch.png`
里仍然是上一帧的 presets 内容：隐藏窗口的第一次 `capturePage` 返回的是 React 更新前的画面；
用 `executeJavaScript` 在同一 80ms 时间点读 DOM，标题和选中导航已经是“指令”，页面动画在 160ms
内完成。这是拍图器的首帧抓取限制，不是页面切换没有发生。

## 组件与图标

Liquid Glass 组件：
`GlassButton`、`GlassButtonGroup` / `GlassButtonGroupItem` / `GlassButtonGroupSeparator`、
`GlassTabs`、`GlassSelect`、`GlassInput`、`GlassSearch`、`Switch`、`Checkbox`、`RangeSlider`。

Hugeicons：
`SlidersHorizontalIcon`、`ServerStack01Icon`、`QuoteDownIcon`、`Book02Icon`、`ChartColumnIcon`、
`Database01Icon`、`Cancel01Icon`、`Add01Icon`、`FolderOpenIcon`、`Download01Icon`、`Delete02Icon`、
`Copy01Icon`、`GitBranchIcon`、`NoteEditIcon`、`ChevronDownIcon`、`Message01Icon`。

## 逐项自查

### 对齐

- 设置内容区左沿 524、右沿 1204（CSS px）。行标签左沿 526，行值/控件右沿 1202；224px 宽的
  GlassSelect 触发按钮右沿也是 1202。标签全部落在左沿、值全部落在右沿，没有浮在中间。
- 导航 208px，选中态为强调色 12% 底；内容区 940 − 208 = 732，行宽一致。
- 11 的两列左沿 724/1934（截图 CSS 坐标），两列控件名都在控件下方，不压下一行。

### 空白

- 设置窗高度随页内容自适应（实测 604–763px），没有为了统一高度留下大片空白；相邻分页切换时
  高度直接跳变，没有高度动画。
- 11 的两列用 space-between 把三组内容撑满盘高，底部只剩约 40–80px 边距；中间留白是分组间距，
  不是内容缺块。
- reading 内容区 `scrollHeight 728` / `clientHeight 698`，多出的 30px 是 GlassInput 玻璃画布的
  视觉溢出和下边距，最后一行（翻译模型）完整可见，没有被裁切。

### 灰胶囊

- 没有给值/状态套灰底胶囊：状态是纯文字 + 6px 圆点，路径是等宽字，按钮是文字按钮或玻璃按钮。
- GlassTabs 的轨道是组件库自己的分段底，不是额外的灰胶囊；选中态是白色透镜。
- GlassSelect 放在平的设置盘上，触发按钮是组件自己的深/浅色玻璃，不是灰 pill。
- 设置盘把 `--plate-main-bg` 叠了两层（`.settings-sheet` 的 background-color + background-image），
  否则 .94 的单层会让 02 的正文像文字透出来；这是有意为之，颜色仍来自 token。
- 11 的“悬停”样例有一块 hover 底色，那是悬停态本身，不是值胶囊。

### 深色可读性

- 六页深色逐张看过：label 白 85%、secondary 60%、tertiary 30% 的层级都在；行分隔线 0.5px 可见。
- 选择器触发按钮、输入框、分段在深色下是深玻璃，不是白胶囊；强调色用 `--accent` 深色值 #0A84FF。
- 状态色只在文字/圆点上：已连接绿、Key 不可用红、已修改蓝、有新的内置版本橙、MinerU 已保存绿。
- 图表在深色下：柱为强调色 + 强调色 55% + label 24% 灰阶，折线用 label 白色并带盘色描边，
  没有用第二套彩色。

### 图表

- 30 根柱，堆叠顺序自下而上：缓存读（accent）、缓存写（accent 55%）、新输入（label 24% 灰阶）。
- 日数据是固定样本，合计 2,410,000 输入 token，缓存读合计 1,958,690，命中率 81.27%，
  与顶部 2.41M / 81% 一致；折线用同一份每日命中率，末点标 81%。
- 纵轴 0 / 50K / 100K / 150K，右轴 0% / 50% / 100%，折线画在柱子上并带盘色 halo，跨柱可读。
- 按模型表 61 / 32 / 7，横向占比条与百分比右对齐；图表不依赖颜色单独表意，图例和表都写了名字。

### 说明句子

- 可见界面文字只有标签、数据、状态、错误：章节名、行名、数值、已连接 / Key 不可用 / 已修改 /
  有新的内置版本 / 已保存、按钮词。
- `grep` 过 09、11 和 settings 目录里带中文标点的字符串；只剩两处：UsageChart 的 `aria-label`
  （无障碍描述，不显示）和 `instruction.state.split('，')`（把 content.md 的“内置，约 780 token”
  拆成状态与 token 数），没有显示整句说明。
- 只有 MinerU key 后面出现“已保存”；其他任何地方没有保存徽章。

## 内容覆盖

- presets：默认三项（主对话 / 分支与命名 / 权限模式）、三条预设的 provider / model / 温度 / 思考 /
  上下文、添加预设、温度 RangeSlider、思考 GlassTabs、上下文按模型。
- providers：Anthropic 已连接 3 个模型、DeepSeek 已连接 2 个、OpenRouter Key 不可用；零数据保留 Switch；
  添加供应商。
- instructions：主对话 内置约 780 token、分支 已修改约 212 token、命名 内置、翻译 有新的内置版本。
- reading：外观 GlassTabs 三选一、字体 GlassSelect、字号 / 行距 / 栏宽、正文预览（公式 + 行内代码）、
  MinerU key 已保存、供应商、翻译模型。
- usage：范围 GlassTabs、四个数字、30 天堆叠柱 + 命中率折线、按模型表。
- data：数据位置、会话 / 附件 / 模型能力缓存三项统计、打开文件夹 / 导出全部 / 清除缓存、
  删除全部数据（危险）、版本 0.1.3。
- 09 没有硬塞 Checkbox：content.md 的设置数据里没有自然的勾选项，Checkbox 的常态 / 选中 / 禁用
  在 11 展示；Switch 和 RangeSlider 在 09 有真实位置（零数据保留、温度）。

## 设计取舍

- 设置窗用「大盘 + 压暗」而不是 GlassDialog：六页的内容量和大窗尺寸更适合普通盘，也把玻璃预算留给
  行内控件；盘用 `--plate-main-bg` 叠两层，避免 02 正文透出来。
- 09 的背景 02 保留标题行（只有分段一块玻璃）、侧栏、正文和分支盘；移除了背景输入框和标题行的
  按钮组，给设置页的玻璃留出预算，它们被设置窗挡住也看不到。
- 09 没有自然的 Checkbox 对象，Checkbox 的常态 / 选中 / 禁用放在 11；Switch 与 RangeSlider 在
  09 有真实位置（零数据保留、温度）。
- 每日 30 天数据是固定样本，合计与页面顶部 2.41M / 81% 对齐；content.md 只给了汇总，没有逐日值。

## 性能（ONLY=9,11，`perf.json`）

| 键 | 玻璃数 | WebGL ctx | 静止 draw | 长任务 | 结果 |
|---|---|---|---|---|---|
| 9-presets light/dark | 5 | 2 | 0 / 0 | 0 / 0 | 过 |
| 9-providers light/dark | 1 | 2 | 0 / 0 | 0 / 0 | 过 |
| 9-instructions light/dark | 1 | 1 | 0 / 0 | 0 / 0 | 过 |
| 9-reading light/dark | 6 | 1 | 0 / 0 | 0 / 0 | 过 |
| 9-usage light/dark | 2 | 1 | 0 / 0 | 0 / 0 | 过 |
| 9-data light/dark | 1 | 1 | 0 / 0 | 0 / 0 | 过 |
| 11 light | 11 | 2 | 2（~1s 间隔） | 0 | **未过** |
| 11 dark | 11 | 2 | 2（~1s 间隔） | 0 | **未过** |

`backdrop-filter` 全为 0；dist/index.html 2,815,327 B（只记录）。控制条隐藏时（bar=0）没有挂载。

### 未解决：11 的静止 draw

- 11 的两张图在静止窗口里各记录 2 次 draw，间隔约 1000ms（最终 `idleDrawAtMs`：light `[668,1674]`，dark `[676,1688]`）。
- 9 的六页在同样条件下全是 0；09 有同样的 GlassSelect / GlassInput / GlassTabs，说明不是这几个组件
  单独在画。
- 二分过：去掉 GlassSearch → 11-dark 仍有 2；去掉 GlassButtonGroup → 仍有 2；去掉禁用
  Select/Input → 仍有 2；去掉整个“开关与滑块”（Switch/Checkbox/RangeSlider）→ 仍有 2；只剩
  GlassTabs + GlassSelect + GlassInput（3 块玻璃）时 11-dark 仍为 2。把 11 改成 09 式的 sheet + scrim
  也仍是 2。
- `QUIET_MAX_MS=20000` 的最终结果：11-light 能静（0 draw），11-dark 仍然每 ~1000ms 一次，
  `idleDrawAtMs` 约 `[800, 1810]`，20s 也不停。把 11 改成 09 式 sheet + scrim 也仍是 2。
- 结论：11 这个整页在 dark 下有一个和具体组件无关的 1Hz 重绘；9 的六页在同样条件下全是 0。已按负责人
  要求作为「已知问题」交付，没有继续改 shoot 的计时。

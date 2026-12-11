# 旁问样张 v4 · 原生玻璃 · 对话类五屏自查（conv）

范围：`01-empty`、`04-streaming`、`05a-preset-menu`、`05b-context-menu`、`08-notes`，每屏浅色与深色，以及各自的中段帧。
工程目录：`experiments/style-v4/native-glass/`。未改 `src/shell/`、`src/components/liquid-glass/`、`main.tsx`、`tokens.css`、`content.ts`、`shoot.mjs`。

## 文件

- `src/screens/01-empty.tsx`
- `src/screens/04-streaming.tsx`
- `src/screens/05a-preset-menu.tsx`
- `src/screens/05b-context-menu.tsx`
- `src/screens/08-notes.tsx`
- `src/screens/conv/conv.css`（这几屏自己的布局与动效）
- `src/screens/conv/GlassMenuPanel.tsx`（GlassCard 菜单面 + MenuContent 定位）
- `src/screens/conv/PresetMenu.tsx`（预设菜单的触发器与展开）

## 检查与结果

```sh
npm run -s typecheck                       # 通过
npm run -s build                           # 通过
node --check shoot.mjs                     # 通过
ONLY=1,4,5a,5b,8 perl -e 'alarm 500; exec @ARGV' ../../../node_modules/.bin/electron shoot.mjs
# PASS，10 个浅/深色键全部 pass
```

`perf.json` 里这五屏的结果（浅/深一致）：

| 屏 | 静止 draw | WebGL 上下文 | backdrop-filter | 玻璃数 | 最长长任务 |
|---|---|---|---|---|---|
| 01 | 0 / 0 | 1 / 1 | 0 / 0 | 4 / 4 | 0 ms |
| 04 | 0 / 0 | 1 / 1 | 0 / 0 | 4 / 4 | 0 ms |
| 05a | 0 / 0 | 1 / 1 | 0 / 0 | 5 / 5 | 0 ms |
| 05b | 0 / 0 | 1 / 1 | 0 / 0 | 6 / 6 | 0 ms |
| 08 | 0 / 0 | 1 / 1 | 0 / 0 | 4 / 4 | 0 ms |

截图：`shots/{1,4,5a,5b,8}-{light,dark}.png`，动效帧
`motion-1-enter.png`、`motion-4-stream-append.png`、`motion-5a-preset-open.png`、
`motion-5b-submenu-open.png`、`motion-8-tab-notes.png`。

## 逐项自查

### 05a 预设菜单 · 从触发按钮长出、对齐

- 结构：`GlassMenuPanel` 挂在 `document.body`，`side="top" align="start"`，`transform-origin: bottom left`，所以从「主思考」文字按钮的左下角向上长。菜单项左侧与触发文字的左沿对齐（卡片 `p-1.5` 的 6 px 内边距，菜单卡左沿 379、文字左沿 385）。
- 实测（浅色，CSS px）：菜单卡 `x=379 y=638 w=176 h=221`；输入框控件行在 867，菜单底 859，间距 8 px，没有压住「主思考 / 默认 / 附件」这一行；发送按钮仍可见。
- 菜单展开中段帧 `motion-5a-preset-open.png`：卡片从触发角缩放并淡入（transform/opacity，`150 ms`），帧里字略小、卡片半透明，能看到生长方向。
- 主思考打勾（`GlassMenuCheckboxItem checked`），其余项无勾；分隔线在「数学」和「自定义…」之间。

### 05b 右键菜单 · 鼠标点、子菜单、临时高亮

- 静态点：由 `Sidebar` 里「为什么除以 √d_k」这一行的 rect 量出 `left + 48, bottom − 4`；菜单用 `MenuContent` 的 `anchor={{x, y}}` 打开，`side="bottom" align="start"`，卡片的左上角就在鼠标点。真实右键时（`contextmenu` 监听）用 `event.clientX/Y` 更新同一个点，并同步 `contextRow`。
- 临时高亮：`contextRow="为什么除以 √d_k"`，`data-context` 使用 `--row-context` 底 + 1 px `--accent` 内描边（glass 在 shell 里提供的样式），截图里可见。
- 子菜单：`GlassMenuSub` + `GlassMenuSubContent`（组件库自带的 GlassCard 与 fade/scale），位置在「移到项目」右侧 8 px；中段帧 `motion-5b-submenu-open.png` 在延迟 200 ms 处拍到，子菜单玻璃与两个字正在出现。
- 菜单面是 `GlassCard`，不是 GlassPopup 的页面快照；原因见「已知取舍」。

### 内容遮挡

- 05a：菜单打开时盖住正文末段和元数据（菜单本来就浮在内容上）；没有盖住输入框的控件行，预设、默认、附件、圆环、回车提示和发送都可用。
- 05b：主菜单在侧栏上，子菜单向右伸到主盘；被盖住的是同一段正文的显示区域，菜单关闭即恢复。临时高亮行不被菜单盖住（菜单从该行下方开始）。
- 08：三条笔记在检视盘上半部，底部「3 条」在底边；没有笔记被输入框或底栏截断。主盘末句「不改变注意力的排序」的黄荧光标记完整可见。
- 04：过程行、流式答案在上方，输入框在盘底；答案不被输入框遮挡。01：输入框在约 40% 高度（CSS：盘高 840，输入框中心 412，减去盘顶 75 得 337，正好 40.1%），下面一排最近对话与输入框留 20 px。

### 深色可读

- 五屏的深色截图逐张看过：标题、正文、菜单项、笔记来源、危险色「删除」都能读；05a 菜单在深色下接近黑玻璃，白字对比清楚；05b 子菜单的玻璃更透，但白字仍在 `--plate-main-bg` 的深色上。
- 08 的黄色荧光在深色下是暗金底，末句黑字仍可读（`--marker` 深色 0.28 透明度）。

### 灰胶囊 / 重复信息

- 没有灰胶囊：01 的三个最近对话是普通面板胶囊（`--row-hover` 底 + 分隔线），不是玻璃；标题行、输入框、弹出物是组件库玻璃；列表、笔记、正文都是普通面板。
- 05a 菜单、05b 菜单与子菜单是 GlassCard 玻璃面，有边缘光/高光，不是一排白胶囊。
- 重复信息：08 的「3 条」只在检视盘底部出现一次，标题行不再写数量，也没有「已保存」；04 的「5 轮」只在标题行；01 没有问候语和说明文字；05a 的「主思考」在触发器和当前项各出现一次，是菜单的选中状态，不是重复统计。

### 动效

| 屏 | 名称 | 内容 |
|---|---|---|
| 01 | `1-enter` | 输入框与最近对话整体淡入 + 8 px 上移，中段帧可见 |
| 04 | `4-stream-append` | 从约 55% 的答案开始逐字追加，末尾 1 Hz 光标；中段帧停在「标准差」后 |
| 05a | `5a-preset-open` | 菜单从触发角缩放/淡入到一半 |
| 05b | `5b-submenu-open` | 子菜单从「移到项目」右侧展开到一半 |
| 08 | `8-tab-notes` | 检视盘先回到分支列表，再让笔记面板淡入/右移进入 |

08 的中段帧：隐藏窗口的抓帧比 `capturePage` 调用晚约 100–150 ms，所以 `motion-8-tab-notes.png` 落在动画接近完成的位置，而不是正中间。用计算样式采样验证了动画本身：调用后约 160 / 220 / 280 ms 时笔记面板 opacity 为 0.16 / 0.63 / 0.86，随后到 1；分支面板同时在 0.1 s 内退场。帧文件名与 `meta.motions` 都在，动作本身正确。

## 已知取舍（请负责人过目）

1. **05a/05b 的菜单面用 GlassCard，而不是 GlassPopup 的生长面。** GlassPopup 的菜单面会在开合结束后再对页面做一次快照重绘，静止 2 s 的 draw 计数因此是 1–3（`5a-dark`、`5b-light` 都复现），过不了「静止 0 次 draw」预算。现在的菜单仍是玻璃：`GlassCard {...SURFACE_CARD}` 加 `tint .82 / blur 16`。05a 的开合是 `transform + opacity` 的 150 ms starting-style 过渡，从触发的角上长；05b 的主菜单静止入场（这一屏的动效是子菜单），子菜单继续用组件库自带的 `GlassMenuSubContent`（它有自己的 fade/scale，且不会在静止后再绘）。如果负责人更看重组件库原生的生长面，这一屏需要组件库侧把开合后的快照重绘压到 1 s 内。
2. **05a/05b 的菜单卡面比正文亮。** 菜单卡是 `data-glass-skip` 的 GlassCard，背后是可折射的页面；浅色下正文从玻璃下面透出一点，深色下几乎不透。这样做是为了让菜单是玻璃而不是不透明白板；若要求「菜单完全不透字」，需要改成 tinted 玻璃或不透明面板。
3. **01 的输入框在空白盘上仍然偏淡。** 这与 02/03 的 clear 玻璃输入框在正文结束后同样偏淡是同一个已知现象（第一阶段 README 已记录），不是这一屏新引入的；空状态没有正文可折射，主要靠边缘和投影读成玻璃。

## 组件与图标

直接使用的组件库组件：

- `GlassMenuPanel`（`MenuContent` + `GlassCard` + `data-glass-skip`）
- `Menu` / `MenuTrigger` / `MenuContent`（`@ui-sdk/react/menu`，组件库依赖）
- `GlassMenuItem`、`GlassMenuCheckboxItem`、`GlassMenuSeparator`
- `GlassMenuSub`、`GlassMenuSubTrigger`、`GlassMenuSubContent`
- 经 shell 使用的：`GlassButton`（发送/停止）、`GlassCard`（输入框）、`GlassButtonGroup`/`GlassButtonGroupItem`/`GlassButtonGroupSeparator`（标题行、输入框控件组）、`GlassTabs`（分支·笔记）、`GlassInput`（03 的追问，未在这五屏新增）、`GlassLayer`（经 GlassCard）

Hugeicons（Stroke Rounded，免费版，均已在 `node_modules/@hugeicons/core-free-icons/dist/types` 存在）：

- 经标题行：`Add01Icon`、`SidebarRightIcon`
- 经侧栏：`Settings01Icon`、`ChevronDownIcon`、`Folder01Icon`、`File01Icon`
- 经输入框：`ArrowUp02Icon`、`StopIcon`、`Attachment01Icon`
- 菜单本身没有用图标；子菜单箭头由组件库自己的 SVG 画出。

没有新增依赖，没有改组件库文件；菜单/子菜单的箭头和勾是组件库内置 SVG，不属于 Hugeicons。

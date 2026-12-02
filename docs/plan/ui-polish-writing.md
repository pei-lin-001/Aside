# 写作界面打磨（规格 · 待确认）

这几天的写作界面（文稿视图、改写、历史、导入、输入框）按 HIG 的标准逐面对过了：几何、圆角、间距、浮层语法、动效、深浅两套、文案。
本文是**规格**，确认后按第 8.4 节的顺序改代码。

- 现状截图：`/tmp/aside-e2e/shots/ui/before/`，由 `e2e/writingShots.mjs` 生成（`ASIDE_SHOTS_DIR` 指定目录）。宽度 900 / 1280 / 1728，浅色 / 深色各一套；另有 `.png` 之外的 `*-crop-*`（局部特写）。
- 度量：`ASIDE_MEASURE=1 node e2e/writingShots.mjs` 打的 `LIST / MANUSCRIPT / CHIPS / REWRITE / TOOLBAR / HISTORY / COMPARE`，下文引用的坐标都来自它（1280×900，左栏 220）。
- 对照：`docs/design.md`（设计语言）、`docs/plan/design-system.md`（HIG 对齐）、`docs/plan/motion.md`（动效变量与清单）、`docs/plan/layout.md`。

---

## 1. 共用规则

这一节定下来，各面只管引用。

### 1.1 一条左边缘（几何）

现在纸上同时有 **四条左边缘**（外加两条右沿），1280 下纸面 246–894，文字列 270–870：

| 元素 | 左边缘 | 与文字列差 |
|---|---|---|
| 纸面 `.we-page` | 246 | −24（纸的外沿） |
| 正文 `.we-prose` / 页眉文字（`--sheet-pad` 内边） | **270** | 0 |
| 页眉的按钮右沿 `.manuscript-export` | 870 | 0（右） |
| 工具条第一个控件 `.we-bar-style-button` | **258** | **−12** |
| 比较页页眉 `.history-compare-bar` 的 `返回` | **246** | **−24** |
| 比较页的 `恢复此版本` 右沿 | **894** | **+24** |

**规则**：纸面上一切“属于这一页”的东西，左右内边一律是 `--sheet-pad`（宽栏 2.5cm、窄栏收到 24px）。即：

- 工具条 `.we-bar`：`padding-inline: var(--sheet-pad)`（现为 12px）。它在 `.we-scroll` 里 sticky，和纸同宽，本来就该共用同一条边。
- 比较页页眉 `.history-compare-bar`：加 `padding-inline: var(--sheet-pad)`，与 `.manuscript-head-row` 完全同一套（同一个 `sheetStyle()`）。
- 纸面、工具条、页眉的**外沿**仍然对齐（246 / 894），改的只是内边。

验收（e2e）：`.we-bar .we-bar-button:first-child`、`.manuscript-head-title`、`.we-prose` 的左边缘相差 ≤ 1px；`.history-compare-bar .history-back` 的左边缘 == `.we-prose` 的左边缘，`.history-restore` 的右边缘 == `.manuscript-export` 的右边缘。

### 1.2 圆角与同心

| 东西 | 现在 | 目标 | 依据 |
|---|---|---|---|
| 纸面 `.we-page` | `--r-xs` 4 | **`--r-md` 10** | design.md §五「纸面四角 `--r-md`」；列表那张纸 `.library-sheet` 也是 10 |
| 工具条底角 `.we-bar` | `0 0 6 6` | **`0 0 10 10`** | 与它下面那张纸同一形状 |
| 浮层（菜单、面板、改写条） | 10 | `--r-md` 10 | 已有浮层语法 |
| 浮层内的一行（`.library-menu-row` / `.we-menu-item`） | 6 | `--r-sm` 6 | 同心：10 − 4(内边) = 6 ✓ |
| 浮层内的输入块 `.rewrite-input` | 6 | `--r-sm` 6（内边 5 → 5，取 6 可） | 同上 |
| 纸面上的控件（按钮、chips） | 6 | `--r-sm` 6 | 控件不是表面 |
| 输入框 `.composer-box` | 22 | 22 | design.md「输入框用 22」 |

**规则**：同心只对**嵌套的表面**成立（浮层 → 行、纸面 → 页内面板）；控件保持 `--r-sm`，不为了凑公式变成方角。禁止“内圆角大于外圆角”（工具条 6 长在纸面 4 上就是这一条的病）。

### 1.3 浮层语法（一样东西只有一种说法）

应用其实已经有一套（`.we-menu` / `.library-menu` / `.history-panel` / `.reference-sheet`）：`--paper-raise` + `--shadow-pop` + `--r-md` + 4–6px 内边 + 行高 `--ctl-sm` + 行圆角 `--r-sm`，靠 `Presence kind="pop"` 从锚点长出（`--origin-x/y` 对准按钮的角）。写作界面里**不合群**的四处：

| 位置 | 现在 | 改成 |
|---|---|---|
| `.rewrite-bar`（styles.css:9185） | 手写阴影 `0 10px 28px @20%`、无锚点 origin、r-md | `box-shadow: var(--shadow-pop)`；`--origin-x: 100%`（选区右沿）；入场 `pop` 0.22s / 退场 0.14s |
| `.fork-pick`（1702）、`.rewrite-state`（9248）、`.rewrite-run`（9236） | 各写一份 `0 6px 18px @18–22%` | 统一 `var(--shadow-pop)`；它们都是浮层，不是纸面上的按钮 |
| `.we-menu`（editor.css:232） | `hidden` 直接切换，**没有入场也没有退场** | 走 `pop`：见 1.6 |
| `.toc-atom`（editor.css:727） | `background: var(--hair)` 的灰卡片 | 不是浮层：取消底色与圆角，见 §2.2 |

`--shadow-pop` 在深色主题已经加重（`--shade: #000` + 不透明度），换上去深色自动成立，不新增值。

### 1.4 按钮形态（四档，不许裸文字当按钮）

| 档 | 长什么样 | 用在哪 |
|---|---|---|
| 主操作 `btn-primary` | 实心 accent | 一屏只有一个（写作界面里没有） |
| 次操作 `btn-secondary` | `--fill-hover` 底 + 1px `--rule` + r-sm + 高 30 | 文稿页眉的 `历史` / `导出`、列表的 `新建文稿`、比较页的 `恢复此版本` |
| 安静动作 `btn-quiet` / `.write-act` | 无底、字 ink-2、悬停 `--fill-hover` 底 + r-sm | 改写条的 presets（**现在是裸文字**）、`定位` |
| 图标动作 | 26px 方形、r-sm、悬停 `--fill-hover` | 工具条、`×`、`‹` |

改写请求行现在是“裸文字 + 一个带双圈描边的输入”，和任何一档都对不上：四个 preset 没有按钮的形，鼠标移上去也没有反馈。改成 `btn-quiet` 这一档（高 `--ctl-sm`、r-sm、悬停 `--fill-hover`），彼此间隔 2px，整行就是“四个胶囊 + 一个输入块”。

**输入框聚焦**：`.rewrite-input` 现在吃全局 `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px }`（styles.css:374），在浅色里是一个深绿双圈（截图 `ui-rewrite-bar-crop-light.png`），与 design.md「聚焦只加深阴影，不画框」相反。改成：

```css
.rewrite-input:focus-visible { outline: none; background: var(--paper-raise); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 45%, transparent); }
```

即一块纸色输入块 + 一条 1px 的 accent 内线（不是外框、不是 2px、不带 offset）。全局的 `:focus-visible` 不动（它管的是按钮和链接）。

### 1.5 状态行（一个状态只有一种样子）

现在同一个“改写结果”有三种画法：

- `改写中` = `.rewrite-run`（paper-raise 底的按钮，可点=取消）
- `N 处建议` = `.rewrite-state`（paper-raise 底、12px 字、**看起来像字不像按钮**，点它是“关掉”）
- 失败 = `.rewrite-state.is-failed` 的纯文字 + 旁边一个实心 `重试`

**规则**：一个状态 = 一个浮层里的**一行**：左边状态字（`--fs-2xs`、`--ink-2`；错误 `--danger`），右边最多一个动作（`btn-quiet`）。数字在前、单位在后（`3 处建议`），状态字后面不跟句子。整行只有一层表面（`--shadow-pop`），不是“字 + 按钮 + 各自的阴影”。

具体落在 §3.3。列表的导入失败行用同一条：一行文件名，第二行**只写状态/错误**，不写解释（§5.3）。

### 1.6 动效（只走清单里的 A / C / D / E / F）

| 变化 | 类 | 变量 / 时长 | 现在 |
|---|---|---|---|
| 菜单（样式 / 更多 / 审阅）、导出、历史面板、改写条、chips | A 浮层 | 入场 `--motion-pop-in` 0.22s 弹簧、退场 `--motion-pop-out` 0.14s `--ease-in`，origin 对准锚点 | 菜单**没有**；导出/历史/改写条/chips 有 |
| 改写状态行出现 / 消失 | C 行 | 高度 + 淡入 `--motion-layout` 0.3s；退场先淡出再收高 | 无（直接换字） |
| 工具条操作带展开 / 收起 | D 展开 | 高度 `--motion-layout`，内容 `--motion-content` 0.16s 淡入 | 不存在（新增） |
| 比较页换上 / 返回 | E 内容 | 新内容 `--motion-content` 0.16s 淡入（复用 `content-in` 关键帧，同 `.thread-in`） | 无 |
| 悬停、选中、按压 | F | `--motion-instant` 0.1s 变色；按压缩到 `scale(0.97)`（已有 `press`） | presets 无悬停反馈 |
| 输入框不可发送 → 可发送 | E/F | `未配置模型` 行淡出、发送盘淡入 `--motion-content` | 直接换 |

`prefers-reduced-motion` 已经由 styles.css 末尾那段统一处理（保留不透明度），新增的动效不要自己判断。

不给：导入行的转圈（`--motion-spin` 0.8s，已有）、建议的出现（编辑器自己的事务，不动）。

### 1.7 文案

只允许标签 / 数据 / 状态 / 错误。这一轮要删的三处：

| 现在 | 改成 | 理由 |
|---|---|---|
| 导入失败第二行：`无法读取这个 .docx 文件：它不是有效的 Word 文档（可能是 .doc 改的后缀，或已损坏）。` | `无法读取 .docx · 另存为 .docx 再试` | 解释 + 猜测；错误只写“发生了什么 + 怎么办”。文案在 `src/main/writing/import/docx/package.ts:20`（**不在我 owns**，见 §9） |
| 改写失败：`E2E 暂时不可用，稍后再试` | `改写失败`（动作是旁边的 `重试`） | 供应商原文进屏幕；`describeError` 的 `text` 应该在详情里，不在状态行 |
| 导出菜单底部：`1 条建议未处理` | `1 处建议` + `先审阅`（`btn-quiet`，打开审阅菜单） | 现在像第五个格式；它是文件的状态，动作是去处理 |

`未配置模型` 留下（状态），`去设置` 留下（动作），`已保存` / `保存中` / `保存失败` 留下。

### 1.8 深色

这一轮**不新增颜色**。所有改动用的都是已有角色：纸 `--paper-raise`、外框 `--margin`、浮层阴影 `--shadow-pop`（深色下由 `--shade:#000` 自动加重）、状态 `--ink-3` / `--danger` / `--accent-wash`。逐张深色图确认的三点，改的时候盯住：

1. 浮层靠明度和阴影分层，不靠描边——`--shadow-pop` 换上去后深色里要仍能看出边界（`.rewrite-bar` 现在深色几乎和纸同色，就是手写阴影太浅）。
2. 纸面与工具条：工具条 `--paper`、纸 `--paper-raise`，深色里工具条比纸暗一级（截图 `ui-manuscript-dark.png` 成立，保留）。
3. 建议的增删色在深色下对比：`--accent-wash` / `--danger-wash` 不动。

---

## 2. 文稿视图

### 2.1 标题占位（`manuscript-new-*.png`）

- 现状：`.manuscript-title:has(> br…)::before { content:'标题'; opacity:.55; color:var(--ink-3) }`（editor.css:525）。20pt 的灰字在 55% 叠加上约 2.2:1，读起来像页面坏了，而不像“这里要写标题”。
- 对照：design.md §一「空页面就是空的」——占位是**标签**，不是主张；标签要能读。
- 目标：去掉 `opacity: .55`（`--ink-3` 本身已是 5.9:1），字号跟着标题走，不改位置。占位文字保持 `标题`。
- 文件：`writing/editor/editor.css`。

### 2.2 目录块（`ui-manuscript-*.png`）

- 现状：`.toc-atom` 是 `background: var(--hair)`（墨色 6%）的圆角卡片（r-md），`目录` 用 `--stack-sans` 10.5pt、`--ink-3`，条目 `--ink-3`、11pt，编号列与文字混排。
  → 读起来是代码块/提示卡，不是一份文稿的目录；和纸上的宋体正文、带编号的标题不是一个东西。
- 对照：design.md §一「界面是一张纸，不是一堆框」；浮层才用表面和阴影，纸上的东西靠排版分层。
- 目标：
  - 去掉底色与圆角（`background: none; padding: 0; border-radius: 0`），整块按正文的缩进排（左缩进 2em，与段落首行对齐）。
  - `目录` 一行：`--stack-sans`、10.5pt、`--ink-3`、字距 0.04em（一个标签，不是标题）。
  - 条目：`--stack-serif`、11pt、`--ink-2`；编号用 `font-variant-numeric: tabular-nums`，编号与文字之间 1em，层级缩进 1.4em（现状 OK）。
  - 条目行高 1.6；块与上下文的距离用 `.we-prose > * + *` 的 0.55em 加 0.4em（合计约 15px，落在 4px 网格）。
- 文件：`writing/editor/editor.css`（只动样式；TOC 的 DOM 在 `editor/index.ts` 的 `tocNodeView`，不属于我，见 §9）。

### 2.3 标题与编号（`ui-manuscript-*.png`、`ui-style-menu-*.png`）

- 现状：正文里标题是 `--stack-sans` 700、16pt / 14pt / 12.5pt，编号由 `data-number` 的 `::before` 画（`content: attr(data-number) '\00a0\00a0'`），**正确**。
  问题在两个地方：
  1. 光标在文稿标题上时，工具条的样式按钮说 `标题`，菜单里却勾着 **`正文`**（`ui-style-menu-title-light.png`）——两处对同一行给了不同答案。
  2. 样式菜单是 `hidden` 直切，出现和消失都没有动效（§1.6 未覆盖它）；菜单本身没有 `--origin`，从自己的中心长出。
- 对照：motion.md 类 A；design.md §六「图标说不清时只用文字」——这里的问题是**说法不一致**，不是图标。
- 目标：
  - 菜单在“光标在标题行”时，`文稿标题` 一行排在最前并打勾（`.is-checked`），`正文` 不再打勾；按钮文字与勾选永远一致。`文稿标题` 的可用条件不变（文档还没有 title 节点时是“升格”动作，有 title 时是“当前样式”）。
  - 菜单入场/退场走 `pop`（0.22 / 0.14），`--origin-x` = 样式按钮中心 − 菜单左沿、`--origin-y: 0`。
  - 菜单的内边 4px、行高 `--ctl-sm`、行圆角 `--r-sm`、`--shadow-pop` 保持不变（已是浮层语法）。
- 文件：`writing/editor/formatBar.ts`（菜单项与打勾、origin）、`writing/editor/editor.css`（入场/退场）。

### 2.4 工具条与「更多」（`ui-manuscript-*.png`、`ui-more-menu-*.png`）

- 现状（度量，900 宽、纸面 314）：工具条带宽 314、内边 12，可见分组 `标题1`（250–334）、`B I x² x₂ <>`（342–481）、`更多`（489–515）；再窄就折进 `更多`。折行逻辑本身**没有 bug**（`fit()` 用 ResizeObserver，折之前先量）。
- 问题：
  1. 内边 12 ≠ 纸面文字内边（§1.1）；
  2. `更多` 菜单 14 项一列，没有分组标题，只有 4 条 hairline；
  3. 菜单无动效（§1.6）。
- 目标：
  - 内边改 `--sheet-pad`；按钮之间的分隔线（`.we-bar-group + .we-bar-group` 的 1px `--hair`）保留，8px 内距保留。
  - `更多` 菜单加分组标题（`--fs-2xs`、`--ink-3`、行高 `--ctl-xs`）：`插入` / `结构` / `审阅`，标题不出现在可点行里，键盘上下键跳过。
  - 菜单入场退场走 `pop`，`--origin` 对准 `更多` 按钮的左上角。
- 文件：`writing/editor/editor.css`、`writing/editor/formatBar.ts`。

### 2.5 文稿页眉（`ui-manuscript-900-*.png`）

- 现状（900 宽）：页眉里 **文稿标题整个消失**——`‹` + `已保存` + `历史` + `导出` 之后标题宽度为 0。度量：页眉内容宽 314 − 2×24 = 266，四个东西固定 26+12+64+76+76+36(gaps) = 290 > 266。标题是这一行唯一的内容，却第一个被挤掉。
- 对照：design.md §六「页面标题区：只放标题」；HIG「布局按重要性」。
- 目标（两步，都是已有语法）：
  1. **窄栏（容器 < 560px）**：`历史` / `导出` 只留图标（26×26，aria-label 不变，`data-name` 保留悬停名），`已保存` 收成一个 7px 圆点（同 `.key-dot` 的说法，状态文字进 `aria-label`）。省出 76 + 76 + 34 ≈ 186px，标题拿到 ≥ 120px。
  2. **极窄（容器 < 420px）**：`已保存` 的点也去掉（保存失败时仍显示 `保存失败 · 重试`，因为那是错误，不是状态）。
  - 用 `@container` 挂在 `.manuscript-head` 上（`container-type: inline-size`），不用媒体查询：分支栏开合比窗口更常变。
  - 高度不动（30px），字不换行，标题 `text-overflow: ellipsis` 保留。
- 文件：`ManuscriptView.tsx`（给 `已保存` 加 `aria-label`、给两个按钮加 class 让样式能在窄栏收字）、`styles.css`。

### 2.6 纸面随列宽（走查 walk2：`05i-900-editor.png`）

- 现状：900 宽、右栏开着时，中栏只有 350px：纸面 314（度量 `.we-page` 238–552），页眉同样的宽，标题宽 **0**。
  walk2 还拍到过另一种结局：列已缩到 ~330，纸面仍是 1280 时的 ~648（`05i-900-editor.png`），多出来的部分被 `.shell` 的 `overflow: clip` 裁掉，滚不到。两者是同一个病的两种表现：**中栏没有 `min-width: 0`**，纸面的 21cm 成为 `.page` 的最小内容宽，列就缩不下去（或者缩下去了、纸面却仍按自己宽度画）。
- 目标（CSS 与 `ManuscriptView` 内，不改 `pageLayout.ts`）：
  - 一条链上的每个 flex 项都允许收缩：`.page`、`.manuscript-body`、`.manuscript-mount`、`.we`、`.we-scroll`、`.we-sheet` 加 `min-width: 0`；`.we-page` 加 `max-width: 100%`。保证“列多窄，纸就多窄，纸面不超列”。
  - 宽块自己滚：`.we-prose [data-table-block] { overflow-x: auto }`（表格、公式块各自成立），并复用答案里 `.table-wrap` 同一条**边缘渐隐**（左右各 12px，`--paper-raise` 到透明）告诉读者右边还有内容——不加滚动条。
  - 页眉的标题：`flex: 1 1 auto; min-width: 56px`（现为 `flex:1; min-width:0`，被兄弟撑光），**任何宽度下不得为 0**。
  - 侧边距 24 是 `pageLayout.ts` 的地板，不改；若要 16px，需要你改那一行（§9）。
- 文件：`writing/editor/editor.css`、`styles.css`、`ManuscriptView.tsx`。

### 2.7 导出菜单里的建议数（`ui-export-pending-*.png`）

- 现状：四项格式之后一条 hairline，下面是 `1 条建议未处理`（`--fs-2xs`、`--ink-3`、`padding: 7px 8px 0`）。它是文件的状态，却排在“第五个格式”的位置，既不像数据也不像动作。
- 目标：改成**一行状态 + 一个动作**：`1 处建议`（左，`--fs-2xs`，`--ink-2`）+ `先审阅`（右，`btn-quiet`，点它关掉菜单打开审阅列表）。数量与 `.we-bar-badge` 同源（`pendingSuggestions`），两处一致。
- 文件：`ManuscriptView.tsx`（`ExportMenu`）、`styles.css`。打开审阅菜单要调编辑器的 `formatBar.openReview`（`editor/index.ts` 不在我 owns，见 §9）——若不能调，则这一行只读（`1 处建议`），不加动作，且把它改成菜单的**脚注状态**（`--margin` 底、`--r-sm`、与菜单同宽），不再用 hairline 分隔。

---

## 3. 选区：改写 / 问，以及改写的每个状态

### 3.1 现状

| 图 | 问题 |
|---|---|
| `ui-selection-*.png` | `改写`（accent 实心）与 `问`（aside 实心）并排，两块实心色一起压在选中段落的下一行上：选区 bottom 740，chips 746–771，正压住下一行（740–764）的字。两个实心按钮也违反“一屏只有一个最显眼”。 |
| `ui-rewrite-bar-*.png` | 请求行 413×36 浮在选区上方（y 671–707），**盖住上一行**：1280 下压住同一段的第二行；900 下整条压住标题 `1 研究背景与意义`。横向也没贴纸面：1280 下 165–578，越过纸的左沿 246 伸进桌面 81px；900 下越过纸的右沿，走查在更窄窗口里直接落在左栏（`barLeft` 只夹到窗口的 `16px`，不知道纸在哪）。 |
| `ui-rewrite-bar-crop-*.png` | 输入块外圈是 2px accent + 2px offset 的双圈（§1.4）。presets 是裸文字，无悬停形。 |
| `ui-rewrite-running-*.png` | `改写中` 只有 12px 字、纸色底，浮在段落中间，像一句没头的话。 |
| `ui-rewrite-failed-*.png` | 失败 = 纸色文字块 + 实心 `重试`，两块各自带阴影；文字块盖住段落一行。 |
| `ui-suggestions-crop-*.png` | `1 处建议` 是 12px 字浮在段落上方，没有图标、没有归属、点它只是关掉——看不出能不能点。 |

### 3.2 目标：两条规则

**(a) 一次性的选择只留一个动作组**（不新增表面）

- chips 改为**一个**纸色胶囊组（`.write-acts`）：`--paper-raise`、`--r-md`、`--shadow-pop`、内边 2px；里面两个 `btn-quiet`（`改写` / `问`），`问` 的图标用 `quote`（signature），不再用实心 aside 色。aside 只保留“已经开出去的旁问”标记（design.md §三）。
- 位置：贴在选区的**下方 8px**；如果下方会压到下一行（下一行的 top − 选区 bottom < 33px），就贴到**选区上方 8px**，并在“会压到上一行”时把整个组平移进右侧页边（`left = 文字列右沿 + 8`）——页边宽度 `--sheet-pad` 在宽栏 ≥ 88px，放得下 93×25 的组。
  - 这一条是**几何**决定，不改交互：chips 仍然跟着选区，按 Esc 仍然收掉。
- 动效：`pop` 0.22/0.14，`--origin-x` = 选区右沿 − 组左沿。

**(b) 会停留的输入与状态，放到工具条下面的一条操作带里**

- 新增 `.we-actions`：位于 `.we-bar` 与纸面之间（`.we-scroll` 内、`.we-bar` 之后、`.we-sheet` 之前），宽 = 纸宽，`padding-inline: var(--sheet-pad)`，高 `--ctl` + 上下 8px = 46px，底 `--paper`（与工具条同一条带），下沿 `--hair` 一条 1px。
- 它出现时纸面**下移 46px**（`--motion-layout` 0.3s 高度过渡），不是盖在字上。**这一点是不盖字的唯一稳定解**：任何浮在段落里的行，在行距 24px 的正文上都会压到上一行或下一行。
- 带里放三样：左＝上下文标签（`改写 · 42 字` / `问 · 42 字`，`--fs-2xs`、`--ink-3`）；中＝presets + 输入；右＝状态 + 动作（见下）。宽度不够时先收上下文标签，再让四个 preset 里只留 `润色` `精简` 两个 + 一个 `…`（同一套折叠逻辑）。

> **需要你选**：见 §9 决定 1。若你更想让请求行留在选区旁边，我会把 (b) 换成“只在页边宽 ≥ 88px 时贴页边，否则仍用操作带”，代码量与现在相当，但不保证 900 宽下不压字。

### 3.3 状态

状态行放在操作带右侧（同一个高度），**一个表面、一行、最多一个动作**：

| 状态 | 左 | 右 | 动效 |
|---|---|---|---|
| 改写中 | `改写中` + `--motion-spin` 转圈（12px） | `取消`（btn-quiet） | 行出现/消失 C 类 |
| 成功 | `3 处建议` | `定位`（把第一条建议滚到视野中间，`--motion-instant` 高亮 1.2s，复用 jump wash） | 4 秒后自行淡出（现状的 4s 保留），`定位` 或 Esc 立刻收起 |
| 失败 | `改写失败`（`--danger`） | `重试` | 停留，直到重试或 Esc |

数字与单位之间空一格，不跟句子。`3 处建议` 的 3 用 `tabular-nums`。

**计数同源（走查 walk2 实测：芯片说 `4 处建议`，审阅菜单说 `0 条建议`）。** 芯片用的是 `editor.land(steps)` 的返回值（“创建了几步”），审阅徽标用的是 `pendingSuggestions(doc).length`；一步可能被合并进已有建议，两个数就分叉。需要编辑器 api 提供一个只读计数，三处界面读同一个值（接口请求见 §9）：

```ts
// api.ts（接口变更，需负责人落手）
/** 文档里还挂着的建议数 —— 审阅徽标、改写芯片、导出菜单共用的那一个数。 */
pendingSuggestionCount(): number
```

`land()` 的返回值保留给内部用，**不再进界面**。若 perf 正在重写建议逻辑，这个函数就是 `pendingSuggestions(view.state.doc).length` 的透传，一个文件一行。

文件：`writing/ManuscriptActions.tsx`、`styles.css`、`writing/editor/editor.css`（操作带与工具条同一条几何）。

### 3.4 建议的插入 / 删除样式

- 现状：插入 = `--accent-wash` 底 + 下划 1px（45% accent）；删除 = `--danger-wash` 底 + `line-through`；整段增删多一条 2px 左色边（`.history-block-*` 同一套）。
- 评价：这一套**成立**，与深色也成立（两张图都看过）。只补两处：
  1. 下划与贯穿线在深色里都偏细（1px @ 45%），改 `text-decoration-thickness: 1.5px` 并给删除线 `text-decoration-color: color-mix(in srgb, var(--danger) 70%, transparent)`；
  2. `.history-ins` / `.suggestion-insert` 的字色不改（保持 `--ink`），避免“建议=另一种正文”。
- 文件：`styles.css`、`writing/editor/editor.css`（两处同名规则保持一致）。

---

## 4. 版本历史与比较页

### 4.1 历史面板（`ui-history-*.png`）

- 现状：`--r-md`、`--shadow-pop`、`padding: 6px`、右沿对齐 `历史` 按钮（782 = 782 ✓）、gap 4px ✓。`今天` 作分组标题（10px），行是 `09:07 210 字 —`。
- 问题：分组标题用 `--fs-2xs`（10px，design.md 的最小值）且 `padding: 6px 8px 2px`，与行内的 12px 字只差 2px，读起来像第三行的数据；`增减` 列（`—` / `+12` / `−8`）在最后，与字数之间没有固定列宽，两行不会对齐。
- 目标：
  - 分组标题：`--fs-2xs` 不变但 `font-weight: 600`、`letter-spacing: .04em`、`padding: 8px 8px 4px`（落 4px 网格），颜色 `--ink-3`。
  - 行的列宽：时间 5 个字符固定（`font-variant-numeric: tabular-nums`），`字数` 右对齐，`增减` 固定 40px 右对齐，行内 gap 8 → 12。
  - `增减` 的颜色只留方向：`+` 用 `--accent-ink`，`−` 用 `--ink-2`，`—` 用 `--ink-3`（现状把 `+` 用 accent 是对的，`−` 用了 `--ink-2`，保留）。
  - 面板内边 6 → 4（与菜单一致），行的左右内边 8 → 8（不变）。
  - 行悬停 `--fill-hover`（已有）；`focus-visible` 同款（已有）。
- 文件：`styles.css`（`.history-*`）、`writing/historyGroups.ts`（时间文字不用改）。

### 4.2 比较页（`ui-history-compare-*.png`、`ui-history-compare-bar-*.png`）

- 现状（度量，1280）：
  - 页眉 `.history-compare-bar`：246–894，`返回` 在 246（纸的外沿），`恢复此版本` 右沿 894；而纸上的文字 270–870，页眉的 `导出` 右沿 870。**左右各多出 24px**。原因：它只用了纸宽（`min(calc(100% - 2*page-pad), --sheet-w)`），没有 `--sheet-pad` 内边。
  - 文稿标题被当成正文段落：`.history-prose > *` 第一块是 `<p>`，字体 `Noto Serif SC` 16px/400（编辑器里是 `--stack-sans` 20pt/700 居中）。
  - 章节标题**没有编号**：`摘要` 是 `<h2>`、21.33px/700（与编辑器一致），但没有 `data-number`；编辑器里同一份文档显示 `1 研究背景与意义`。
  - 整页替换没有任何过渡（E 类应有 0.16s 淡入）。
- 目标：
  1. 页眉：加 `padding-inline: var(--sheet-pad)`，`返回` 与正文左沿同一条线，`恢复此版本` 与 `导出` 同一右沿。`返回` 用 `btn-quiet` + `chevron-left`（与 `‹ 文稿` 同一个说法），高度 26；中间 `今天 09:18` + 原因（`--ink-3`）基线对齐。
  2. 标题块：用编辑器的**同一个类**渲染 —— `<h1 class="manuscript-title">`（`--stack-sans` 20pt/700 居中、`margin: .2em 0 1.4em`），而不是 `<p>`（现在 16px/400 宋体，所以显得小，walk2 `04d-compare.png`）。**空标题不渲染**（`title` 节点在但 `textContent.trim()` 为空时整块跳过），否则比较页会多一行居中空白。
  3. 标题编号：用 `src/shared/writing/schema/numbering.ts` 的 `numberDocument(doc, { headingNumbering })` 一次算出，把 `data-number` 写到每个 `heading` 上（`numbered === false` 或空数字时不写），CSS 复用 `.we-prose h2[data-number]::before`。编号是装饰，不进 diff 文本。
  4. TOC：用编辑器同一套 `.toc-atom` 标记（或直接 `null` 跳过，如果这一页不放目录的话——**需要你选**，见 §9 决定 3）。默认：按 §2.2 的新样式渲染（无底、纸排）。
  5. 增删两级样式沿用（§3.4 的两处加粗）；整段增删的 2px 左色边保留。
  6. 入场：`.history-compare` 加 `animation: content-in var(--motion-content) var(--ease-out)`（复用 `.thread-in` 的关键帧）；返回时编辑器直接回来，不反向播。
- 文件：`writing/HistoryPanel.tsx`（标题/编号/TOC/入场）、`styles.css`（`.history-compare*`、`.history-prose`）。**不需要改 schema / numbering 模块**（`numberDocument` 已是导出的纯函数）。

---

## 5. 文稿列表：导入与拖放

### 5.1 `导入 Word` 按钮（`ui-list-*.png`）

- 现状：`新建文稿` 与 `导入 Word` 都是 `btn-secondary`（30px、1px rule 边、r-sm），并排等价；图标一个是 `plus`，一个是 `book`（`book` 在本应用里已经是“文稿”本身）。
- 目标：
  - `导入 Word` 降一级：`btn-quiet`（无底、`--ink-2`、悬停 `--fill-hover`），图标由 `book`（本应用里 `book` 已经就是“文稿”本身）换成 `file-plus`（带进来的一个文件）。按钮名字保留 `导入 Word`。
  - `新建文稿` 保持 `btn-secondary`（这一页唯一的主操作）。
  - 两颗按钮底部对齐（`.library-head-row` 的 `align-items: flex-end` 不动），高度都 30。
  - 导入进行中：图标位置换成 `Spinner`（已有），文字不变；`disabled` 全应用统一为 `opacity: .4`（现在只有图标按钮有这个，`.btn` 没有）。**转圈时按钮宽度不跳**：`导入 Word` 给 `min-width: 114px`（现宽）。
- 文件：`ManuscriptsView.tsx`、`styles.css`。不需要改 `icons.ts`（`file-plus` 已存在）。

### 5.2 导入中行（`ui-importing-*.png`）

- 现状：`Spinner` + 文件名 + 右侧项目名；行高 44，与文稿行同高。转圈直径 12，文件名沿用列表题名那个类（`.library-paper-title`）。
- 问题：转圈与文件名之间 8px，但文件名用正文字体（宋体），和列表里其它标题一致 ✓；真正的毛病是**没有任何进度/位置感**（一行在顶部，别的行不移动），以及转圈尺寸比行内文字小得多。
- 目标：行高、字体不动；转圈用 `--icon-sm` 16 对齐基线；文件名右侧加 `--ink-3` 的 `正在读取`（状态词，12px，tabular-nums 留位），行左缘加 2px `--accent-wash` 竖条（“这一行在处理”，与建议的整段增删同一个记号语言）。竖条出现/消失 `--motion-instant`。
- 文件：`ManuscriptsView.tsx`、`styles.css`。

### 5.3 导入失败行（`ui-import-error-*.png`、`ui-import-error-row-*.png`）

- 现状：第一行 `book broken.docx`，第二行一整句解释（§1.7），`×` 在最右、与项目名同一行。
- 目标：
  - 第二行只写错误：`无法读取 .docx · 另存为 .docx 再试`（`--danger`，`--fs-2xs`，一行省略）。主进程的文案要同步改短（§9）。
  - `×` 保留在不悬浮也可见的位置（现状成立），热区 26×26（现状 `.library-act`），`aria-label="关闭"`。
  - 行的左竖条换成 `--danger`（失败），与导入中的 accent 竖条同一个记号。
  - 行入场 `Row` 已有；失败时**不重播入场**（只换色），避免行跳。
- 文件：`ManuscriptsView.tsx`（`importRowText` 的展示）、`styles.css`；错误原文在 `src/main/.../package.ts`（不在我 owns）。

### 5.4 同一个文件导入两次：两行一模一样（walk2：`02d-second-import.png`、`02e-two-rows.png`）

- 现状：行上显示的是**文档标题**，两份同名草稿就是两行 `NOBLE · 712 字 · 刚刚`，无法区分哪一份是刚导入的（导入时文件夹名会自动加后缀，但那个名字不上屏）。
- 对照：design.md §七「数字状态要具体」；HIG：列表行必须能区分彼此。
- 目标（两层，第一层不依赖别人）：
  1. **列表行**（`ManuscriptsView.tsx`）：同一屏里标题相同的行，第二行的最后一段从相对时间（`刚刚`）换成**绝对时间** `HH:mm`（`--ink-3`，tabular-nums）。数据现成（`row.updatedAt`），不改主进程。
  2. **导入本身**（主进程，不在我 owns）：同名标题的第二份加序号 `开题报告 (2)`，与 macOS 副本的命名一致。没有它，第 1 层也能区分（时间不同）。
- 文件：`ManuscriptsView.tsx`、`manuscriptList.ts`（§9 决定 4）。

### 5.5 拖放落点（`ui-list-drop-*.png`）

- 现状：`is-dropping` 时 `.library-sheet` 的底色是 `color-mix(ink 3%, paper-raise)`——两张图对比**看不出差别**，等于没有落点提示。
- 目标（不画虚线框，design.md §六 附件的说法）：
  - 纸的边缘：`box-shadow: var(--shadow-sheet), 0 0 0 1px color-mix(in srgb, var(--accent) 40%, transparent)`，同时纸的底色抬到 `--paper`→`--paper-raise` 之间（`color-mix(ink 2%, paper-raise)` 保留）+ 阴影加深一档（`0 22px 48px -22px @32%`，与 `.composer-box.is-dropping` 同一组数）。
  - 整块出现/消失 `--motion-instant`（颜色和阴影，不断言）。
  - 同时给 `.page-scroll` 加 `outline: 2px dashed`？不。保持“亮边 + 抬阴影”。
- 文件：`styles.css`（`.library-scroll.is-dropping`）。

---

## 6. 输入框与设置

### 6.1 「未配置模型 / 去设置」（`ui-composer-unready-*.png`）

- 现状：发送盘消失，换成 `未配置模型`（`--ink-3`、12px）+ `去设置`（`btn-secondary`、带边框）——一行里两种语法，而且发送盘的位置被一块更宽的东西替掉，下一次布局会跳（现在靠 `.composer-unready` 的 `flex: 0 0 auto` 撑住，视觉上仍跳）。
- 目标（保持盘的位置，把状态放到它该在的一行）：
  - 发送盘**保留**，`disabled`（现有的浅 accent 底）。
  - 状态 + 门放在输入框**下面那一行**（就是统计行 `StatsLine` 的位置）：`未配置模型 · 去设置`，居中，`--fs-2xs`，状态 `--ink-3`，`去设置` 是 `btn-quiet`（下划线或悬停底，不用边框）。
  - 出现/消失：`--motion-content` 淡入淡出，不推动任何东西（统计行本来有 `min-height: 16px`）。
  - 统计行与这条状态互斥：没有模型时没有用量可显示。
- 文件：`Composer.tsx`、`styles.css`（`.composer-unready*` 改成统计行位置的一套）。

### 6.2 窄宽度下的三个选择器（`ui-composer-narrow-*.png`、`ui-composer-narrow-picks-*.png`）

- 现状：`@container (max-width: 400px)` 里三个 pick 只剩图标：`sliders`（模型）、`think`（思考）、`settings`（权限），26px 圆钮，与回形针并排，`gap: 2px`。
- 问题：
  1. 三个图标语义不可辨（`sliders` 在应用里没有别处用，`settings` 与左下角 `设置` 同形不同义）；
  2. 没有分组，四个 26px 圆点连成一串；
  3. 悬停名字靠 `title`，第一次用的人不知道哪一个是模型。
- 目标（图标说不清时用文字，`icons.ts` 里没有 `model` / `lock`）：
  - 窄栏（`@container (max-width: 400px)`）里，三个 pick **各自只显示一个汉字**，26×26、`--r-sm`（与工具条按钮同一形状，不是圆）：
    - 模型：预设名的首字（`主思考`→`主`，`速答`→`速`）
    - 思考：档位首字（`默认`→`默`、`高`/`中`/`低`、`关`）
    - 权限：`只读`→`只`、`询问`→`询`、`工作区可改`→`工`、`完全权限`→`完`
  - 宽栏保持现状（图标 + 文字 + chevron），窄栏不显示图标：26px 装不下 18px 图标加一个字。
  - 三个按钮之间 `gap: 2px`；回形针与它们之间 4px；悬停底 `--fill-hover`、`--r-sm`。
  - 悬停名改用应用已有的 `HoverNames`（`data-name`），不用 `title`——`title` 在 Electron 里是系统提示，和别的控件不是一套。
- 文件：`Composer.tsx`、`Select.tsx` / `ThinkSelect.tsx`（窄栏的 `value` 显示）、`styles.css`。不需要改 `icons.ts`。

### 6.3 设置里的「未填 Key」（`ui-settings-key-*.png`）

- 现状：`○ 未填 Key`，空心 7px 点 + `--ink-2` 12px，排在行右侧、垂直居中，离行尾的 `›` 8px。三个状态共用一套：`未填 Key`（空心）/ `已保存`（实心 accent）/ `需重新保存`（实心 danger）。
- 问题：只有“未填”需要动作，却画得最弱（空心）；它和 `›` 挤在一起，读起来像“这一行可以展开”的注释。
- 目标：
  - `未填 Key`：点改实心 `--ink-3`（实心=有状态，空心=没有），字 `--ink-2`；与 `›` 之间 12px。
  - `需重新保存`：保持 danger（它是错误）。
  - `已保存`：保持 accent 实心，但字号与另两个一致。
  - 三者在行的**第一行基线**对齐（现在垂直居中在行高中间，标题在上、地址在下，读起来像跟着地址）。
- 文件：`settings/Providers.tsx`（`key-state` 的位置）、`styles.css`（`.key-state`）。

---

## 7. 令牌

**不需要新变量。** 全部用现有：`--r-xs/sm/md/lg`、`--shadow-1/pop/sheet`、`--ctl/ctl-sm/ctl-xs`、`--fs-2xs/xs/sm`、`--motion-instant/quick/layout/pop-in/pop-out/content`、`--paper(-raise)`、`--margin(-raise)`、`--fill-hover/active`、`--hair`、`--ink/2/3`、`--accent(-ink/-wash)`、`--aside-ink`、`--danger(-wash)`。

需要**新增类**（不是令牌）：`.we-actions`（工具条下的操作带）、`.write-acts`（选择动作组）。

如果 §2.4 的分组标题需要一个新的行高，用 `--ctl-xs` 20，不加变量。

---

## 8. 改动文件与验证

### 8.1 文件（全部在 owns 内，除末尾列出的几行）

| 文件 | 改什么 |
|---|---|
| `src/renderer/src/styles.css` | 1.1–1.6 的共用规则；`.rewrite-*`、`.fork-pick`、`.history-*`、`.manuscript-*`（页眉窄栏）、`.library-scroll.is-dropping`、`.key-state`、`.composer-unready*` |
| `src/renderer/src/writing/editor/editor.css` | 纸面圆角、工具条内边与圆角、菜单入场退场、`.toc-atom`、标题占位、建议线宽、`.we-actions` |
| `src/renderer/src/writing/editor/formatBar.ts` | 样式菜单打勾与「文稿标题」、菜单 origin、`更多` 分组标题、操作带的挂载点 |
| `src/renderer/src/writing/ManuscriptActions.tsx` | 选择动作组、请求行/状态移到操作带、失败文案 |
| `src/renderer/src/writing/HistoryPanel.tsx` | 比较页标题/编号/TOC、页眉内边、入场 |
| `src/renderer/src/ManuscriptView.tsx` | 页眉窄栏的按钮/状态、导出菜单的状态行 |
| `src/renderer/src/ManuscriptsView.tsx` | 导入按钮档位、导入行状态、失败行文案 |
| `src/renderer/src/Composer.tsx` | 未配置模型的位置、窄栏三个选择器 |
| `src/renderer/src/Select.tsx`、`ThinkSelect.tsx` | 窄栏的“首字”显示 |
| `src/renderer/src/settings/Providers.tsx` | `未填 Key` 的位置 |
| `src/renderer/src/manuscriptList.ts` | 同名两行改用 `HH:mm`（§5.4）——**需加进我的 owns** |
| `e2e/writingShots.mjs` | 已加的场景（见 §8.2）保持；`e2e/ui-polish.e2e.mjs` 新建 |

**不在我 owns、需要你落一行**：
- `src/main/writing/import/docx/package.ts:20` —— 失败文案改短（§1.7）。
- `src/renderer/src/writing/editor/api.ts` —— 加 `pendingSuggestionCount(): number`（§3.3），实现一行；需与 perf 协调。
- `src/main/writing/importDocx.ts` —— 同名标题的第二份加 `(2)`（§5.4，可选：列表层已能区分）。
- `src/renderer/src/writing/editor/index.ts` —— 若 §2.7 的 `先审阅` 要接进导出菜单，需要暴露 `openReview()`；否则按“只读状态”处理。
- `src/renderer/src/writing/editor/index.ts` 的 `tocNodeView` —— 若 §2.2 只靠 CSS 做不到（例如要改 `目录` 标签的文字），需要一行。
- `src/renderer/src/writing/pageLayout.ts` 的 `MIN_SIDE_MARGIN_PX` —— 若窄栏要 16px 地板（§2.6）；不改也行，24 已是地板。
- `src/renderer/src/Margin.tsx` 的宽度 clamp —— walk2 的“纸张被裁”，根子在 900 宽时右栏仍要 330（`FILE_RESERVE`）。归 perf；我只保证纸面不超过列、标题不消失。

### 8.2 截图

`e2e/writingShots.mjs` 现在多出的场景（before/after 共用，`ASIDE_SHOTS_DIR` 分目录）：
`ui-list[-900|-1728]`、`ui-list-drop`、`ui-importing`、`ui-import-error(-row)`、`ui-manuscript[-900|-1728]`、`ui-style-menu(-crop|-title|-notitle)`、`ui-more-menu`、`ui-selection(-crop)`、`ui-rewrite-bar(-crop|-900)`、`ui-rewrite-running`、`ui-rewrite-failed(-crop)`、`ui-suggestions(-crop)`、`ui-export-pending`、`ui-history`、`ui-history-compare(-bar)`、`ui-composer(-picks)`、`ui-composer-narrow(-picks)`、`ui-composer-unready(-row)`、`ui-settings`、`ui-settings-key(-crop)`，浅/深各一套。

修完重拍 `after/`，与 `before/` 一一对照；`docs/ui-assets.md` 同轮更新。

### 8.3 新的 e2e（`e2e/ui-polish.e2e.mjs`）

真实点击、几何断言（全部用 `getBoundingClientRect`，容差 1px）：

1. 工具条第一个控件、页眉文字、`.we-prose` 左沿相同；比较页 `返回` 与正文左沿相同、`恢复此版本` 与 `导出` 右沿相同。
2. 比较页第一个块是 `.manuscript-title`；`研究背景与意义` 的 `data-number` 为 `1`，`摘要` 没有；空标题的文稿在比较页不出现标题块。
3. 改写请求行（或操作带）**不覆盖任何文字**：取段落所有行的 `getClientRects()`，与带/组的矩形求交，面积必须为 0。
4. 选择动作组与请求行的圆角 == `--r-md`，`box-shadow` 含 `--shadow-pop` 的色值；入场首帧 `scale < 1`（`--origin` 生效）。
5. 900 宽：页眉标题宽 ≥ 56px 且 `历史`/`导出` 是图标形态；纸面右沿 ≤ 列右沿（纸面不被裁）。
6. 导入失败行：第二行的 `textContent` 长度 ≤ 20 且不含 `。`/`（`；`×` 可点且行消失。
7. 拖放：`dragover` 后 `.library-sheet` 的 `box-shadow` 多一层 accent 色，`dragleave` 后还原。
8. 未配置模型：发送盘仍在（`disabled`），状态行与 `.stats-line` 同一行，`去设置` 打开设置。
9. 建议数同源：改写落建议后，芯片里的数字 == 审阅徽标 == 导出菜单里的数字（都读 `pendingSuggestionCount()`）。
10. 同一标题两行：第二行末段是 `\d{2}:\d{2}`，两行文字不同。

再跑：`writing`、`writing-io`、`writing-structure`、`writing-aside`、`writing-import`、`writing-history`、`walk-fixes`，`ASIDE_E2E_OUT=out-e2e-ui`。

### 8.4 顺序

1. 共用规则（styles.css 的浮层/按钮/状态/动效）——不动结构。
2. 文稿视图（2.1–2.7）。
3. 列表与导入（5）。
4. 比较页与历史（4）。
5. 改写（3）——最后做，因为它改了结构。
6. 输入框与设置（6）。
7. 截图、`ui-assets.md`、`ui-polish.e2e.mjs`。

---

## 9. 需要你确认的五件事

1. **改写请求行与状态的位置**：放到工具条下的操作带，纸面下移（推荐，任何宽度都不压字）；还是留在选区旁、只在页边够宽时贴页边（不保证 900 宽下不压字，也不保证不进左栏）？
2. **文稿页眉在窄栏**：`历史`/`导出` 收成图标 + `已保存` 收成圆点（推荐）；还是保留文字、让标题更早省略（900 下标题现在是 0）？
3. **比较页是否显示目录**：按新样式渲染目录（推荐）；还是比较页不显示目录块（增删已由两级 diff 表达）？
4. **`manuscriptList.ts` 加进我的 owns**？（§5.4 的“同名两行用 `HH:mm` 区分”是那里的纯函数；不加我就写在 `ManuscriptsView.tsx` 里，测试会弱一点。）
5. **`pendingSuggestionCount()` 加进 `api.ts`**（§3.3）：接口变更，需你协调 perf；实现一行，`pendingSuggestions(view.state.doc).length`。没有它，芯片只能继续用 `land()` 的返回值，和审阅徽标还是会分叉。

另外两处需要你落手（不在我 owns）：`package.ts:20` 的失败文案、以及导出菜单 `先审阅` 是否需要 `editor/index.ts` 暴露 `openReview()`。

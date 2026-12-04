# 写作页手感审计 · 复测（第 0.5 步，实测记录）

> 对应 [writing-friction.md](writing-friction.md) 的 20 条。只记录事实，本轮不改任何代码。原始审计在 12-04 早上；各组修完后分两轮复测（第一轮 17 条、本轮补齐），用来决定 12-05 修什么、12-06 能不能转去做 AI 功能。

## 怎么做、到什么程度

- 构建：`electron-vite build --outDir out-e2e-retest`，经 e2e harness 启动隐藏窗口（`ASIDE_E2E_OUT=out-e2e-retest`）。
- 输入：`page.keyboard` / `page.mouse` 按页面上量出的矩形中心点击与拖动；中文用 `page.keyboard.type`（浏览器 insertText 通道）。
- 判据：编辑器句柄 `window.__asideWritingEditor.getManuscript().doc`（文档事实）+ 该时刻的 DOM 读数（手柄/菜单行/浮层类名、矩形）。
- 替身（与原审计相同）：图片走「带文件的 `ClipboardEvent`」派发；输入法走 CDP 的 `Input.imeSetComposition` + `Input.insertText`；⇧⌘V 用页面里 `navigator.clipboard.writeText` 放真剪贴板后按真键。
- 截图：harness 的 `app.screenshot(name)`，落在 `/tmp/aside-e2e/shots/`（不随仓库提交）。
- 探针脚本：`/tmp/retest/probe2.mjs`、`/tmp/retest/probe3.mjs`、`/tmp/retest/probe4.mjs`（一次性，未进仓库）。

## 逐条

| # | 任务 | 现状（实测：按了什么、结果） | 变化 | 严重度 | 截图 |
|---|---|---|---|---|---|
| 1 | 列表 Tab / ⇧Tab | 打 `- 第一项`、回车、`第二项`、`第三项` 得三项列表；光标在第二项按 Tab：文档变了并出现嵌套 `bullet_list`；再按 ⇧Tab：又变。 | **已修** | 无 | — |
| 2 | 图片：粘贴、缩放、居中、图题、换位 | 粘贴 480×200 的 fixture → 文档插入 figure；点图片 `ProseMirror-selectednode` true、四角手柄 4 个可见、顶部浮条打开。屏幕宽 334 px（纸面按适应宽度缩放，scale ≈ 0.695）。 | **已修**（手柄/浮条/选中；缩放手柄与换位在 `e2e/writing-image.e2e.mjs` 里逐项通过） | 无 | — |
| 3 | 表格：行列选择、插入后光标、拖列宽、悬停「+」加行、删列、合并 | 插入菜单 → 表格：**出现 3×3 起步的网格选择器**（`.we-table-picker`，64 个格子，跟随指针的标签「1 × 1」）；点 3 行 4 列 → 文档得到 `table_block`，页面 3 行 4 列、有 `colgroup`；**插入后打字「A1」落在第一格**（文档的 table_block 里含 A1，没有落到表后段落）。拖第一列右边界向左 60 px：列宽 **170 → 110**。点第一格后按「删一列」：4 列 → **3 列**。选两格后按「合并单元格」：出现 `colspan="2"`，首行 2 格。悬停表格边缘找「+」：`[data-landmark="we-table-add"]` 仍是 `hidden`，这次没有把它点出来（**未确认**加行按钮的手感），加行改用工具条「加一行」也未测到。 | **已修**（行列选择、光标入格、拖列宽、删列、合并）；悬停「+」未确认 | 小（加行入口未确认） | retest-03-picker.png / retest-03-inserted.png / retest-03-column.png / retest-03-merge.png |
| 4 | 粘贴 HTML、⇧⌘V、右键「粘贴为纯文本」 | 派发 `text/html` paste：加粗保留、**居中保留**（`text-align:center` 1 处）、**颜色仍丢**（0 处）。真剪贴板放「剪贴板纯文本」后按 ⇧⌘V：**文字进了文档**（`gained: true`）。右键菜单里有「粘贴为纯文本」，点它文档发生变化（`pastedByMenu: true`）。 | **已修**（⇧⌘V 与菜单行）；HTML 粘贴的颜色仍丢 | 小（颜色） | retest-04-plain.png / retest-04-shiftv.png |
| 5 | `$…$`、公式面板、改公式、交叉引用 | 打「质能方程 $E=mc^2$ 就这样」：**`$…$` 变成了行内公式**（文档里出现 `math_inline`，`$E=mc^2$` 不再作为文字）。插入 → 公式：**面板出现**（`.we-math`，含「公式 / 独立 / 预览 / 完成」和聚焦的 `.we-math-field`）；打 `x^2` 后按「完成」→ 文档出现 `math_display`、latex 为 `x^2`。交叉引用：插入菜单里有「交叉引用」这一行（菜单行列表里可见），但本次没有再往里走、未确认能否引用到刚插的公式。 | **已修**（`$…$` 规则、公式面板、提交公式）；交叉引用未确认 | 小 | retest-05-dollars.png / retest-05-formula-panel.png / retest-05-crossref.png |
| 6 | 查找替换（⌘F、⌥⌘F）与字数 | ⌘F：查找输入框出现并被聚焦。⌥⌘F：**同一个面板里出现「查找 / 替换为」两个输入框和「替换 / 全部替换」按钮**，焦点在「查找」；输入「第一段」读到「1/1」。 | **已修** | 无 | retest-06-replace.png |
| 7 | 选一句能做什么、右键菜单 | 键盘扩选 6 个字：浮钮给出「改写 问」；正文右键：菜单出现，行是 `剪切 / 复制 / 粘贴 / 粘贴为纯文本 / 改写`。 | **已修** | 无 | retest-07-rightclick.png（上一轮，已产出） |
| 8 | 撤销五步／重做；接受 AI 建议后撤销 | **未测**：探针脚本用了 `NodeList.at`，这个 Chromium 不支持，报错（不是产品现象）。「接受 AI 建议后撤销」按任务说明跳过（需要真实模型请求或带建议标记的种子）。 | 未测 | 未定 | — |
| 9 | 输入法在表格单元格、列表首项退格 | 表格单元格里用 CDP 输入法通道输入「中文」：**落在单元格里**（文档含「中文」）。列表第一项行首按 Backspace：文档变了（该列表只剩 2 项，出现普通段落）——**与审计相同：首项被抬出列表**。 | 输入法 **已修**；列表首项退格 **仍在** | 别扭（首项退格） | retest-09-ime.png / retest-09-list-backspace.png |
| 10 | 长文：跳章、整节挪动 | 6 章文稿：大纲 `.we-outline-row` 6 行；点第一行页面滚到第 1 章（`scrollTop 0`，在顶部即正确）；⌘F 有查找 UI。整节拖动未测。 | **已修**（大纲/跳转） | 无（已测部分） | retest-10-long.png（上一轮） |
| 11 | 脚注：插入、编辑、删除 | 插入 → 脚注，紧接着打「脚注的内容」：文档的 `footnote` 节点里是**一个空段落**，而「脚注的内容」出现在**正文**里（`inBody: true`）。 | **仍在**（与审计同一现象：插入后打的字不进脚注） | 阻断 | retest-11-footnote.png |
| 12 | 引用文献：从库插入、DOI、删标记、撤销 | 插入 → 引用文献：**选择器打开了**（`.reference-sheet`「引用文献—从 .bib / .ris 导入」，行：从 .bib / .ris 导入 / 本对话 / 全部）。种子里没有文献条目，所以「从库里插一条」这一步没走通（没有可点的条目）。 | **已修（入口打开了）**；插入条目未测 | 未定 | retest-12-cite.png |
| 13 | ⇧↓、⌥⇧←→、⌘A、双击/三击 | 段首 ⇧↓：有选区（不是原来的 `null`）。三击一段 29 字的正文段落：**选中整段**（读回选区 = 该段全文）。 | **已修** | 无 | retest-13-triple2.png |
| 14 | 带图片和表格的整块复制 | 文档里 1 张图 + 1 张表；从第一段向下扩选 9 次 ⇧↓ → ⌘C → 点回第一段 → ⌘V：**表格数 1 → 2（表格被复制）**，图片数仍是 1（图片没有跟着复制）。选区读数 `selection()` 为 null（跨块的 NodeSelection），没能确认选区是否覆盖到图片。 | **部分修**：表格能复制，图片不跟随；选区边界未确认 | 别扭 | retest-14-copy.png |
| 15 | 标题：菜单、`# `、⌥⌘1–3 | 样式菜单打开：`正文⌥⌘0 / 标题 1⌥⌘1 / 标题 2⌥⌘2 / 标题 3⌥⌘3 / 文稿标题 / 编号`，后面接着对齐项。普通段落上按 ⌥⌘2：块变为 `heading:2`。 | **已修** | 无 | retest-15-style.png / retest-15-heading2.png |
| 16 | 拖选文字后拖到别处 | 两种拖法各试一次：同段内（拖选 4 字后按住选区拖 200 px）——文档前后完全一致；跨段（拖到另一段）——同样完全一致（`changed: false` 两次）。 | **仍在** | 阻断 | retest-16-same.png / retest-16-across.png |
| 17 | 删除图片（选中 / 后一段退格） | 点图片：`ProseMirror-selectednode` true、4 个手柄可见；按 Backspace：图片节点被删掉（数量 1 → 0）。 | **已修** | 无 | retest-17-picture.png（上一轮） |
| 18 | 导出 Word 读回表格 | 文档里 2 张表 + 1 张图，导出 Word：写出 15 KB 的 `.docx`；`word/document.xml` 里 **`<w:tbl>` 2 个**（与文档里的 2 张表一致）、`<w:drawing>` 1 个。 | **已修** | 无 | retest-18-export.png |
| 19 | 1280 / 900 宽、浅 / 深色 | 1280 与 900、浅色与深色四种组合：工具条 `scrollWidth == clientWidth`（无横向溢出）、14 个可见按钮**没有一个越出工具条矩形**、两两不重叠；**「插入」加号在 1280 和 900 都在行上可见**，「更多」都不出现（说明没有折起）。 | **已修** | 无 | retest-19-1280-light.png / retest-19-900-light.png / retest-19-1280-dark.png / retest-19-900-dark.png |
| 20 | 历史：比较、恢复 | 打一段 → 等自动保存（快照 1）→ 再打「第三版片段。」→ 历史面板 1 行版本 → 点行：**比较视图打开** → 「恢复此版本」：**文档变了**（晚于快照的那段被收回）。版本列表只有 1 行是 3 分钟节流所致。 | **已修** | 无 | retest-20-history.png / retest-20-compare.png / retest-20-restored.png（上一轮，已产出） |

## 仍阻断

- **第 11 条 脚注内容打不进去**：插入脚注后打的字落进正文，脚注节点仍是空段落。
- **第 16 条 拖放移动文字**：同段内、跨段两种拖法都不改变文档。

## 仍别扭（不阻断）

- **第 9 条 列表首项行首退格**：把首项抬出列表（Word 是先去格式或不动）。
- **第 14 条 带图表整块复制**：表格被复制，图片不跟随。
- **第 4 条 HTML 粘贴丢颜色**（加粗、居中已保留）。
- **第 3 条**：悬停表格边缘的「+」加行按钮这次没点出来（`we-table-add` 仍 hidden），加行入口的手感未确认。

## 未测到的条目与原因

- **第 8 条（五次撤销 / 重做）**：探针脚本自身错误（`NodeList.at` 在这个 Chromium 不存在），未重跑；「接受 AI 建议后撤销」按任务说明跳过（需要真实模型请求）。
- **第 5 条的交叉引用**：插入菜单里有「交叉引用」一行，但没有继续往里走，能否引用到公式未确认。
- **第 3 条的「+」加行**、**第 12 条的「从库插一条」**（种子无文献）、**第 10 条的整节拖动**、**第 14 条的选区边界**：见上表对应行的说明。

## 复跑方法

```sh
cd "$(git rev-parse --show-toplevel)"
pnpm -s exec electron-vite build --outDir out-e2e-retest
ASIDE_E2E_OUT=out-e2e-retest node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON /tmp/retest/probe2.mjs
ASIDE_E2E_OUT=out-e2e-retest node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON /tmp/retest/probe3.mjs
ASIDE_E2E_OUT=out-e2e-retest node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON /tmp/retest/probe4.mjs
```

跑完 `pgrep -fal out-e2e-retest` 为空（已确认没有残留进程）。

## 截图清单（`/tmp/aside-e2e/shots/`）

retest-03-picker.png, retest-03-inserted.png, retest-03-column.png, retest-03-merge.png,
retest-04-plain.png, retest-04-shiftv.png,
retest-05-dollars.png, retest-05-formula-panel.png, retest-05-crossref.png,
retest-06-replace.png,
retest-09-ime.png, retest-09-list-backspace.png,
retest-11-footnote.png, retest-12-cite.png,
retest-13-triple.png, retest-13-triple2.png,
retest-14-copy.png, retest-15-style.png, retest-15-heading2.png,
retest-16-same.png, retest-16-across.png,
retest-18-export.png,
retest-19-1280-light.png, retest-19-900-light.png, retest-19-1280-dark.png, retest-19-900-dark.png
（第 1、2、7、10、17、20 条是上一轮测的，那轮截图因为用了 `page.screenshot({path})` 全部没写出来，所以这几条**没有**对应文件；本轮没有重拍它们。）

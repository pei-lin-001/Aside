# 表格审计（只读）

一行总览：今天的「删最后一行/列 → 删整表」修得对（1×1、1×2、2×1、列表项内、唯一块、撤销都实测过），但表格还有 3 类硬伤：**表后/表前的 Backspace、Delete 一次就能把整张表换成别的东西**（数据丢失）、**指向被删表的交叉引用让文稿存不下去**、**光标在合并格里删行/删列会连带删掉该格覆盖的所有行/列**；其余是与 Word 不一致但不丢数据的边界行为，以及宽度上限、嵌套表、表头重复这几个没人管的分支。

方法：`/tmp/aside-audit-table/` 里的一次性探针，全部走真实 schema + 真实命令 + 编辑器同一组插件（`tableEditing()`、`history()`、`trailingParagraphPlugin`），不开窗口。每条结论前都先断言了前置状态（光标在哪个格、表是什么形状、选区覆盖什么），再报告结果。

- `lib.mjs` 探针脚手架（state、按键、`CellSelection`、表形状打印）
- `p1-insert.mjs` 插入位置与光标
- `p2-edges.mjs`、`p3-edges2.mjs` 表前后的 Backspace / Delete
- `p4-delete.mjs` 首行/末行/唯一行/整行整列删除
- `p5-merged-widths.mjs`、`p6-merged.mjs` 合并格、拆分、列宽
- `p7-tab-caption.mjs` Tab/撤销、表题、单元格内插对象
- `p8-last.mjs` 删除文档里唯一一张表
- `p9-why-title.mjs` 上面那条的成因
- `p10-lastchecks.mjs` 跨块选区插表、1×1 表 Tab、⇧Tab
- `p11-nested.mjs` 嵌套表与宽度上限
- `p12-coldel.mjs` 已声明列宽的表删列后剩余列宽

运行方式：`node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON /tmp/aside-audit-table/pN-*.mjs`（工作目录 `Study-Chat`）。

## 发现

证据级别：**实测**（探针 + 关键输出）/ **读码**（文件:行）/ **推断**。
严重度：A 丢数据 / 卡死 / 文档损坏 / 静默失败；B 与 Word 不一致但可绕过；C 小瑕疵。
难度：S 几行 / M 半天内 / L 需设计。

| # | 场景（Word 里会怎样） | 本编辑器实际 | 证据级别与出处 | 严重度 | 难度 |
|---|---|---|---|---|---|
| 1 | 光标在表后空段开头按 Backspace（Word：什么都不发生，表不能并进段落） | `baseKeymap` 把整张 `table_block` 选成 `NodeSelection`；**下一次按键直接替换掉整张表**，且新块是 `title`（h1）。实测：`{layer:baseKeymap, sel:NodeSelection, selectedNode:table_block}` → 输入 `x` → `0:title[x]@0 1:paragraph[after]` | 实测 `p3-edges2.mjs` A；`commands.ts:786`（`table_block` 的 `selectable` 未设 false，`NodeSelection.isSelectable` 为真），`index.ts:211`（`base()` 在 keymap 链里） | A | S |
| 2 | 光标在表前段落末尾按 Delete（Word：同样什么都不发生） | 同 #1：整张表被选中，下一次按键把它换成 `title` 块。实测 `0:paragraph[before] 1:title[x]@8`，表消失 | 实测 `p3-edges2.mjs` B | A | S |
| 3 | 删掉一张被 `cross_ref` 引用的表（Word：引用变成「错误！未找到引用源」，文稿照常保存） | 编辑区渲染 `??`（这条本身是有意的），但 `validateManuscript` 把悬空引用算成 **error**，保存路径因此抛错，文稿**存不下去**：「文稿有 1 处错误，先修好再保存：cross_ref points at missing id "t1"」。读者看不到这条错误，也没有界面能修 | 读码 `schema/json.ts:201`、`main/writing/store.ts:345`、`schema/numbering.ts:199`；删除命令 `commands.ts:786` | A | M |
| 4 | 光标在一个纵向合并（`rowspan` 2）的格子里执行「删除行」（Word：删掉光标所在那一行，合并格缩成一行） | 删掉**该格覆盖的所有行**，格里的文字和那几行其他格的内容一起消失。实测 3×2、`00` 与 `10` 纵向合并：删行后 `["20\|1\|1 21\|1\|1"]`（3 行 → 1 行，`0010`、`11` 丢失） | 实测 `p6-merged.mjs` A | A | M |
| 5 | 光标在一个横向合并（`colspan` 2）的格子里执行「删除列」（Word：删掉光标所在那一列，合并格缩成一列） | 删掉**该格覆盖的两列**，合并格内容与另一列的 `10`/`11` 一起消失。实测 2×3、`00`+`01` 横向合并：删列后 `["02\|1\|1","12\|1\|1"]`（3 列 → 1 列） | 实测 `p6-merged.mjs` B | A | M |
| 6 | 删掉文档里唯一的一张表（Word：留下一个空段落） | 剩下的是 `title`（`<h1>` 稿件标题），不是段落。`deleteTableBlock` 里 `if (tr.doc.childCount === 0) insert(paragraph)`（`commands.ts:802`）是**死分支**：PM 按内容匹配 `title? block+` 自动补了一个空 `title`，所以 childCount 从来不为 0。实测 doc JSON：`content:[{type:"title"}]` | 实测 `p8-last.mjs`、`p9-why-title.mjs` | B | S |
| 7 | 光标在单元格里插入公式 / 图片 / 表（Word：放进这个单元格） | 对象落到**整张表后面**的文档级位置，光标也随之出了表格。`objectPosition` 用 `$from.after(1)`，在单元格里 `depth≥1` 就跑到 `table_block` 之后。实测：`0:paragraph 1:table_block@8 2:math_display@42 3:paragraph` | 实测 `p1-insert.mjs` P1.4、`p7-tab-caption.mjs` F；读码 `commands.ts:553`、`table/edits.ts:123` | B | S |
| 8 | 光标在列表项里插表（Word：表进列表项，或在光标处拆开段落） | 表被放到**整个列表之后**，列表项不动。实测：`0:bullet_list 1:table_block@24 2:paragraph` | 实测 `p1-insert.mjs` P1.3b；同一原因 `table/edits.ts:123` | B | M |
| 9 | 已拖过列宽的表格上「右侧插入列」（Word：新列按同比例分配，表仍在版心内） | 新格的 `colwidth` 是 `null`，于是 `tableColumnWidths` 返回 null、`capTableWidths` 从此跳过这张表（直到读者再拖一次列宽，`declareWidths` 才把所有列重新声明一遍）：3×200px 变 4 列后总宽 800px 在 500px 的版心里横向滚动，且 `appendTransaction` 每次都判它「不该管」。实测 `colwidths:["200","200","200","null", …]`、`capTableWidths(500) → null` | 实测 `p5-merged-widths.mjs` E；读码 `table/widths.ts:119`、`:266` | B | S |
| 10 | 表题里按 Backspace / Delete 到边界（Word：表题只是一段普通段落，可以被删掉、可以和上一段合并） | `table_caption` 在 `table_block` 里且 `table_block` isolating，两个 keymap 都不认领（`handled:false`），按键交给 Chromium 的默认编辑——`title` 那条 `titleEdge` 补丁就是为同一类事故加的。后果需真窗口，这里只确认「没人接」 | 实测 `p7-tab-caption.mjs` C（`Delete` 在表题末尾、`Backspace` 在表题里都是 false）；读码 `keymap.ts:257-258` 无表题分支、`schema/schema.ts:415` | B | S |
| 11 | 删掉表题（Word：选中这一行删掉即可） | 表题节点删不掉：清空文字后 `table_caption` 仍在（`table_block: 'table_caption table'` 要求必须在），只留下 `editor.css:768` 的 `margin: 0 0 .4em`。也构造不出只覆盖表题的选区（`TextSelection.create(blockPos+1, blockPos+2)` 报「endpoint not pointing into a node with inline content」），只能连表一起删 | 实测 `p7-tab-caption.mjs` C；读码 `schema/schema.ts:415`、`editor/editor.css:768` | C | M |
| 12 | 选中几段文字后插入表格（Word：表放在选区处，选区剩下的一截文字在表**下面**） | 表插在选区起点所在那一段**后面**，剩下的文字留在表**上面**，顺序与 Word 相反。实测：选区 `"ne/tw"` → `0:paragraph[o\|wo] 1:table_block` | 实测 `p10-lastchecks.mjs` A；读码 `table/edits.ts:123`（`$from.after(1)`） | B | S |
| 13 | 单元格里嵌套表格（Word 支持；粘贴一张复制来的表进格子就是这条路） | schema 允许（`table_cell: 'paragraph block*'`），粘贴进单元格的整表确实变成嵌套表；但**嵌套表不被宽度上限处理**（`capTableWidths` 的 `descendants` 见到外层 `table` 就 `return false`），也没有列宽把手/整行选择条（`chrome.ts` 的 decorations 同样在单元格处停止下探）。实测内层 400+400 在 500px 版心里 `capTableWidths → null` | 实测 `p11-nested.mjs`；读码 `schema/schema.ts:478`、`table/widths.ts:260`、`table/chrome.ts:150`（外层 `descendants` 见到 `table` 就 `return false`，内层见到单元格也 `return false`，`:152-158`） | C | M |
| 14 | ⇧Tab 在表格首格（Word：回到表格前的那一段） | `goToNextCell(-1)` 在首格返回 false，`manuscriptKeymap` 也没有别的绑定，`baseKeymap` 不用 Tab —— 按键不 preventDefault，Chromium 会把焦点移出编辑器（工具栏抢焦点）。状态级只能确认「没有任何一层认领」 | 实测 `p10-lastchecks.mjs` C（`handled:false`，库也 false）+ 读码 `keymap.ts:258`、`index.ts:211` | B | S |
| 15 | 跨页重复标题行（Word：表头行可设「在各页顶端重复」） | 完全没有：schema 没有属性、没有命令、导出也没有（`grep -r 'repeatHeader\|toggleHeaderRow' src/` 无结果）。第一行只是 `table_header` 节点，跨页断了就没了 | 读码 `schema/schema.ts:466`、`table/menus.ts:87`（只有八个行/列/合并项，没有表头项） | B | L |
| 16 | 插入表格的尺寸（Word：8×8 网格 + 「插入表格…」对话框，行列数任意） | picker 上限写死 8×8，没有对话框，超过 8 列的表只能用「右侧插入列」一列一列加（每加一列还踩 #9） | 读码 `table/grid.ts:17`（`PICKER_MAX`）、`table/picker.ts` | C | M |
| 17 | 用鼠标拖动整张表换位置（Word：可以拖） | 不支持：`table_block` 不是 `draggable`，也没有 `moveTableRow`/`moveTableColumn` 的入口（库里有，没接） | 读码 `schema/schema.ts:415`（无 `draggable`）、`table/menus.ts` 无移动项 | C | L |
| 18 | 旧的 3×3 插表命令（`commands.insertTable`） | 还在，插完光标留在表**前**的段落里（老审计的缺陷），和 picker 的「光标落在 A1」两套行为并存。界面上够不到（`runAction('table')` 被 `tableExtension.barActions.table` 先接走），只有 `editor/dev/main.ts:101` 用 | 读码 `commands.ts:566`（`objectPosition`，不设选区）、`editor/index.ts:659`、`table/index.ts:150`（`barActions.table` 抢在 `runAction` 之前） | C | S |
| 19 | 单击单元格时整行/整列选择条的位置（Word：选择条在表格**外侧**，表外左侧一行一条） | 选择条在格**内**：距表格左沿 ≤9px（第一列）或距顶沿 ≤9px 按下就变成整行/整列选择。点在第一个格文字左侧 9px 内会误选整行 | 读码 `table/chrome.ts:120`（`EDGE=9`）、`:174`；命中区是否误触需真窗口 | C | S |
| 20 | 选中整张表再按删除（Word：可选中整表后一次删掉） | `tableEditing()` 用默认 `allowTableNodeSelection:false`，整表只能靠覆盖全部单元格的 `CellSelection`；这条路径没验证成功（我的探针选区构造错了），不列结论 | 未验证；读码 `editor/index.ts:215` | — | — |

## 已核对、行为正确

- **删最后一行 / 最后一列 → 删整张表块**：1×1、1×2（删行）、2×1（删列）三种形状都实测为整块删除（表题一起走），光标落在表前的段落，后面的段落仍在。`p4-delete.mjs` 1。
- **删除表格（多行多列）**：整块删除，撤销能恢复原表（含 `table_caption`、`id`、合并属性）。`p8-last.mjs` 撤销段。
- **表格在列表项里被删除**：`0:bullet_list 1:paragraph`，列表项内容保留，光标回到列表项里的段落。`p7-tab-caption.mjs` E。
- **删除行/列后的光标位置**：落在删除处最近的可放光标处（同行同列的下一格或上一格），不会掉出表格。`p4-delete.mjs`。
- **删除表头行**：剩下的第一行不会自动变成 `table_header`（Word 也不提升）。`p4-delete.mjs` 1（2×2 删行）。
- **Tab 在末格加一行**：加在末尾，光标在**新行的第一格**；撤销一步只撤掉这一行，之前的输入还在（`appendRowAtEnd` 没有 `closeHistory`，与 `appendColumnAtEnd` 不对称，但实测未与打字合并——只覆盖「打字后立刻 Tab」这一种顺序）。`p7-tab-caption.mjs` A。
- **Tab 在 1×1 表的唯一格里**：加一行，不是删表，与 Word 一致。`p10-lastchecks.mjs` B。
- **插入表格后光标在 A1**，接着输入的字落进 A1；表在文档末尾时 `trailingParagraphPlugin` 补出一段，能继续在表后写。`p1-insert.mjs` P1.2。
- **有选区时插表**：单段选区被表替换（`"abcdef"` 选 `bcd` → `a` + 表 + `ef`），光标在 A1；跨段选区的顺序问题见发现 #12。`p1-insert.mjs` P1.5。
- **合并 2×2**：得到一个 `colspan=2 rowspan=2` 的格子，四格文字按文档顺序变成四段，与 Word 一致；`CellSelection` 只能是矩形，所以 Word 的「Ctrl 点选多块非矩形合并」在这里不可达（不是 bug，是模型差异）。
- **拆分单元格**：内容全部留在第一格（Word 同），列宽按原比例拆回（`[2:100,150]` → `[1:100]`、`[1:150]`，`tableColumnWidths` 仍是 `[100,150,200]`）。`p6-merged.mjs` C。
- **删列后剩余列的宽度**：保持各自像素宽，表整体变窄，不重新分配比例（与 Word 一致）。实测 `[100,150,200]` 删中间列 → `[100,200]`，每格 `colwidth` 同步更新。`p12-coldel.mjs`。
- **单元格里的块**：`bullet_list`、`table_block` 都能放进 `table_cell`（`paragraph block*`），粘贴/导入不会被 schema 悄悄丢掉。`p7-tab-caption.mjs` G。
- **单元格里按 Enter**：新段落留在格内，不会把表拆开。`p1-insert.mjs` P1.7。
- **悬空交叉引用的渲染**：`crossRefText` 对找不到的目标返回 `??` 而不是抛错（这是正确的一半，坏的一半见发现 #3）。
- **表题末尾 Enter**：走到对象之后的新段落（`keymap.ts:225-226` 的 caption 分支），不会把新段落塞进表格里。读码，未跑。

## 需真窗口确认（不下结论）

1. **表后空段的 Backspace / 表前段落的 Delete**（发现 #1、#2）：状态级已确认按键被 `baseKeymap` 接走、整表被选中；屏幕上是否真的高亮、用户是否会以为「只是选中了一点内容」，要真窗口看。
2. **表题里的 Backspace / Delete**（发现 #10）：两层 keymap 都不接，Chromium 自己的 contenteditable 删除会做什么（吃掉表题？吞掉整张表？）只能真窗口确认。
3. **⇧Tab 在首格 / Tab 在非表格段落**（发现 #14）：确认焦点是不是真的跑到工具栏。
4. **格内 9px 整行/整列选择条**（发现 #19）：单击第一个格文字左侧是否误触整行选择；`e2e/writing-table.e2e.mjs` 里已有整行选择的覆盖，可以加一条「点在格内左侧 5px 只应放光标」。
5. **拖列宽**（`declareWidths`、zoom 换算、`capTableWidths`）：本轮不测，`e2e/writing-table.e2e.mjs` 现有覆盖之外，建议补一条「在已声明宽度的表上插一列后总宽是否仍 ≤ 版心」（发现 #9）。
6. **悬停表底/表右的 ⊕ 加行加列按钮**：`chrome.ts` 的 `run()` 会在插完后恢复原选区，未在状态级验证恢复位置是否正确。
7. **复制整表 / 整行再粘贴**：`ownCopy` + `tableEditing` 的 `handlePaste` 路径需要真实剪贴板；只做了读码，未跑。
8. **表格里的 `Delete` 与 `CellSelection` 交互**（发现 #20）：整表选择后按删除是否删表，探针构造失败，留待真窗口。

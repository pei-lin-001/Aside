# 文字与块 · 只读审计

审了「文字与块」这一片：列表 / 引用 / 标题 / 段落的 Enter·Backspace·Delete·Tab·⇧Tab，全选后输入与删除，行内格式（加粗/斜体/上下标）的混合选区开关与 stored mark，多段样式切换，撤销分组，查找替换，粘贴落点。状态级探针 4 个脚本、60 个断言场景（全部先断言前置光标位置），发现 14 条：A 级 2 条、B 级 6 条、C 级 6 条（其中 1 条读码）。未改任何源码。

探针脚本（一次性，不在仓库里）：

- `/tmp/aside-audit-text/lib.mjs` — 共用构造与派发。`press()` 按真实视图的顺序走 `plugin.props.handleKeyDown`，`endOfTextblock` 用选区本身回答（真视图是测量，LTR 下等价）。
- `/tmp/aside-audit-text/probe1-keys.mjs` — 23 条键盘场景（列表 / 引用 / 标题 / 段落 / 全选）。
- `/tmp/aside-audit-text/probe2-marks.mjs` — 16 条格式、多段样式、列表编号。
- `/tmp/aside-audit-text/probe3-undo-find.mjs` — 撤销分组 + 查找替换。
- `/tmp/aside-audit-text/probe4-paste.mjs` — 粘贴落点（单元格、标题行）。
- 跑法：`cd /tmp/aside-audit-text && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON probe1-keys.mjs`（目录里有指向项目 `node_modules` 的符号链接）。

## 发现

| # | 场景（Word 里会怎样） | 本编辑器实际 | 证据级别与出处 | 严重度 | 难度 |
|---|---|---|---|---|---|
| 1 | 空列表项上回车（有序列表 1.2.3. 中间的那一项）：原地多一个空项，列表不断、编号不变 | 列表被劈成两个 `ordered_list`，空项变成正文段落。后面那项**重新从 1 编号**（`三` 显示成 `1.`） | 实测 `probe2-marks.mjs` A：`ordered_list(一) paragraph() ordered_list{"order":1}(三)`（项目符号列表同样：`probe1-keys.mjs` 4） | A | M |
| 2 | 非首项的行首退格：先把该项的列表属性去掉（变成正文段），再按一次才并进上一段 | 该项被**并进上一项里面**，成为同一 `list_item` 的第二段；两项并作一项，第二项的编号/项目符号消失 | 实测 `probe1-keys.mjs` 5：`bullet_list(list_item(paragraph 一, paragraph 二))` | A | M |
| 3 | 段首退格并入上一列表项时，文字接在同一段里（`一正文`） | 变成该项内的**第二段**：列表项里多出一个段落，视觉上多一行 | 实测 `probe1-keys.mjs` 19：`bullet_list(list_item(paragraph 一, paragraph 正文))` | B | S |
| 4 | 空列表项行首退格：空项被退成正文（或并掉），列表里不留空行 | 空项被吸收进上一项，成为该项内的**尾随空段**（列表项里多一个空行） | 实测 `probe1-keys.mjs` 7：`bullet_list(list_item(paragraph 一, paragraph()))` | B | S |
| 5 | 全选后输入一个字：正文被替换，仍是正文段 | 整篇变成一个**标题行**：`doc(title("甲"))`，没有正文块，输入的字进了 H1；导出时它是文稿标题 | 实测 `probe1-keys.mjs` 21：`doc(title("甲"))` | B | M |
| 6 | 部分加粗的选区按加粗：整个选区变粗（Word 的规则是「有一处没粗就全粗」） | 整个选区**变细**：粗的那半被去掉，没粗的仍是细的（`rangeHasMark` 命中就 `removeMark`）。第一次按看似无效，再按一次才全粗 | 实测 `probe2-marks.mjs` D/F：`"ab"[]`；`commands.ts:333 toggleMark` | B | S |
| 7 | 顶级列表项按 ⇧Tab：没有上级可退，什么都不做 | 该项被 `liftListItem` **整条提出列表**，后面的项留在原列表里（列表被劈开） | 实测 `probe1-keys.mjs` 8：`bullet_list(一) paragraph(二)` | B | S |
| 8 | 正文段里按 Tab：首行缩进（或插入制表符） | 键被 `listTabPlugin` 认领（`return true`）但**什么也不发生**；⇧Tab 同样 | 实测 `probe1-keys.mjs` 9/10：文档与光标不变，`claimed=true`；`text/keys.ts:45` 起的注释承认这是取舍 | B | M |
| 9 | 多段选区选「标题 1」/⌥⌘1：选区里所有段落都变成标题 | 只有光标所在的那一段变，其余段仍是正文（`setHeading` 只看 `currentBlock`） | 实测 `probe2-marks.mjs` K：`heading(甲) paragraph(乙)`；`commands.ts:391` | B | S |
| 10 | 同一段文字先上标再下标：后一个替换前一个 | `sup` 与 `sub` 两个 mark 同时存在（`"x"[sup+sub]`） | 实测 `probe2-marks.mjs` G | C | S |
| 11 | 引用块后正文段的行首退格：文字并进引用块最后一段（同一段） | 变成引用块里的**第三个引用段**，引用块变长一行 | 实测 `probe2-marks.mjs` C：`blockquote(引一 引二 正文)` | C | S |
| 12 | 从 Word 粘带下划线的文字：下划线保留 | `<u>` 在 `UNWRAPPED_TAGS` 里被剥掉，加粗/斜体保留，下划线**静默丢失**（schema 也没有 `underline` mark） | 读码 `text/paste.ts:72`、`shared/writing/schema/schema.ts` marks 列表 | C | M |
| 13 | 查找：有「区分大小写」「全字匹配」开关 | 永远不区分大小写，没有开关（`giu` 写死） | 实测 `probe3-undo-find.mjs`：`paper` 与 `PAPER` 命中相同；读码 `text/find.ts:55` | C | S |
| 14 | 纯文本粘到标题行末：粘进标题（多行仍是标题的行） | 段落落在标题**之后**，标题本身不变；粘进空表格单元格时末尾多留一个空段 | 实测 `probe4-paste.mjs`：`heading(标题) paragraph(甲) paragraph(乙)`；单元格 `甲 乙 paragraph()` | C | M |
| 15 | 有「清除格式」命令 | 整条链路没有清除格式的入口（不是禁用，是不存在）；对齐/缩进只能逐项恢复 | 读码 `formatBar.ts` 的 `BarAction` 全表、`index.ts:634-684` 的 `runAction` | C | S |

## 已核对、行为正确

- 列表末项（非空）回车：生成新的空项，列表不劈开（`probe1-keys.mjs` 1）。
- 列表**最后**一个空项回车：结束列表，留一个正文段——与 Word 一致（2）。
- 只有一个空项时回车：列表消失，留一个正文段（3）。
- 首个列表项行首退格：整条退成正文段，文字不丢（6）。
- 列表项里非空段落的行首退格（`probe1` 5 之外的位置）与段末 Delete 的普通段落合并不受影响（16）。
- 标题行末回车：后面多一个**正文**空段（`splitBlockAs` 生效），不会造出第二个标题（13）。
- 标题行末 Delete：下一段文字并进标题，标题保留（14，与 Word 相同）。
- 正文段末 Delete、下一块是标题：合出来的段落是**正文**，标题被降级——与 Word 的「保前一段格式」一致（15）。
- 两段合并保留前一段的对齐（`乙` 的居中丢失，`甲` 的格式胜出）（16）。
- 正文段末 Delete、下一块是列表：列表首项被拉成正文段（Word 也是合并进前一段，项目符号消失）——一致（probe2 B）。
- 段首退格并入上一列表项、引用块后的正文段行首退格之外，普通段落的边界合并都正常（19）。
- 空引用段回车：退出引用块（11）；正文中间回车：在引用块内分段（12）。
- 段首退格在文首、段末 Delete 在文末：什么都不做，不报错（22/23）。
- 全选后退格：整篇清空但保留一个空标题（schema 合法形状），光标落在标题里（20）。
- 无选区设加粗再打字：stored mark 生效；再关掉后打的字是细体（probe2 H）。
- 全粗选区按加粗：去掉加粗（probe2 E）。跨两段的加粗：两段都加（probe2 J）。
- 撤销：连续输入三个字是一步（probe3 L）；格式修改与随后的输入是两步（N）；列表包裹与随后的输入是两步（O）；「回车结束列表」与「退格合并列表项」各自一步撤销后都**完整还原**原结构（P/Q）。
- 查找：跨 mark 边界（`关键`+`词`）能命中（`{from:1,to:4}`）；标题里的字能命中；命中互不重叠；位置映射正确。
- 全部替换：一次 ⌘Z 全部还原；替换文本继承命中首字符的 mark（`xy[strong]`）——与 Word 一致。
- 粘一个 figure 块进空的单元格段落：不抛错，单元格仍是 `paragraph block*` 合法形状（probe4）。

## 需真窗口确认（不下结论）

- 发现 1/2/3/4 之外，**键盘落到浏览器**的路径：`manuscriptKeymap` 与 `baseKeymap` 都不认领某些位置时，Chromium 自己的 DOM 编辑会不会真的动文档（尤其列表项行首退格、标题行末 Delete）。状态层只证明「我们的命令没做」，不证明「屏幕上没变」。
- `Tab` 被认领却不做事，是否真的挡住了焦点跳出编辑器（真实焦点遍历）。
- 输入法：`composition.ts` 与 `text/keys.ts` 里 `footnoteKeysPlugin` 的组字修补（`pin拼` 那一类），只有真 IME 能看。
- 全选后由真实按键/`beforeinput` 输入的落点（本文用的是 `replaceSelectionWith`，与 PM 的默认路径一致但未在真窗口走一遍）。
- 混合格式选区的工具条按下态（`isMarkActive` 在粗/细边界报 true，是否与 Word 的显示一致，需要看真实按钮状态）。
- ⇧⌘V 走 `navigator.clipboard.readText()`，剪贴板权限与真实粘贴事件只在真窗口可验。

## 推断（未实测，不进上表）

- Word 在光标位于词中时按 ⌘B 会加粗**整个词**；本编辑器只设 stored mark 给下一个字符。是否要跟 Word 一致是产品选择，未验证。
- 嵌套有序列表的编号显示（`shared/writing/schema/numbering.ts` 与 CSS 计数器）未审：本次只到「列表结构」这一层。
- 列表里放表格 / 图 / 脚注：schema 允许（`list_item: 'paragraph block*'`），插入命令走 `objectPosition`（`$from.after(1)`），推测会落在列表项之外；未实测。

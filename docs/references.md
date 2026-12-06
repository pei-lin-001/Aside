# 参考实现对照表

写作编辑器的每块功能，对应本地开源参考库（`~/Dev/aside-refs/`，仓库外、浅克隆、只读）里的哪个实现文件和哪个测试文件。改行为之前先在这里找到那一行，读实现、读测试，再动手。规则（许可证、禁止打开的目录、怎么用测试用例）见 `.pi/skills/aside-references/SKILL.md`。

「参考测试」这一列比「参考实现」更重要：实现告诉我们它怎么想，测试告诉我们它被哪些边界咬过。以后把这些用例翻成我们的单测（我们的 schema、我们的期望），就是那一块的验收。

`node_modules/prosemirror-*` 指本项目自己的依赖（同版本、MIT）。

## 1. 回车、退格、Delete、段落合并与拆分

- 我们的文件：`src/renderer/src/writing/editor/keymap.ts`
- 参考实现：
  - `~/Dev/aside-refs/ProseMirror_prosemirror-commands/src/commands.ts` — `joinBackward`/`joinForward`/`deleteBarrier`：块首退格时合并、提升、或删除相邻可选节点
  - `~/Dev/aside-refs/ProseMirror_prosemirror-commands/src/commands.ts` — `splitBlockAs`、`liftEmptyBlock`、`createParagraphNear`：回车拆分、空块提升、在块旁建段落
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-paragraph/src/paragraph.ts` — 段落节点的 spec 与 `Mod-Alt-0` 退回段落的写法（Enter/Backspace 本身在 `baseKeymap`，不在这个包里）
  - `node_modules/prosemirror-view/src/capturekeys.ts` — 按键在什么时候算「块的边缘」（`endOfTextblock`，bidi 安全）才交给 `joinBackward`
- 参考测试：
  - `~/Dev/aside-refs/ProseMirror_prosemirror-commands/test/test-commands.ts`（`joinBackward`、`joinForward`、`splitBlock`、`splitBlockAs`、`liftEmptyBlock`、`createParagraphNear` 各节）
- 它处理的边界：
  - 光标在文档第一个段落开头按退格：不合并、什么都不做（`does nothing at start of doc`）。
  - 上一个块是叶子节点（如分隔线）时删掉它，而不是把段落合进它（`deletes leaf nodes before`）。
  - 下方块在 blockquote 里、上方块在文档顶层：把块挪进相邻容器，或把内容提出来（`can join out of a nested node` / `moves a block into an adjacent wrapper`）。
  - 上方是列表、下方是普通段落：段落并进列表变成新的一项（`moves a block into a list item`）。
  - 两个列表相邻、或两个列表项相邻：前者合并成一个列表，后者合并成一个项里的两段（`joins lists` / `joins list items`）。
  - 相邻但类型不同的块（`ul` 与 `ol`）：不合并，只把光标提到上方列表末尾（`doesn't join surrounding nodes of different types`）。
  - 空段落回车：块内还能拆就在原位拆，否则把整块 lift 出去（`liftEmptyBlock`）。
  - 整块被 NodeSelection 选中时回车：在块的位置拆开，而不是复制出一个块（`splitBlockAs` 的 `NodeSelection` 分支）。

## 2. 文档标题、段落与标题的 schema

- 我们的文件：`src/shared/writing/schema/schema.ts`（`title`、`paragraph`、`heading`）；`src/shared/writing/schema/json.ts`
- 参考实现：
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-heading/src/heading.ts` — 标题节点的 `levels`、输入规则与 `toggleHeading` 语义
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-paragraph/src/paragraph.ts` — 段落作为 `block` 组默认块的写法（`priority`、`defining`）
  - `~/Dev/aside-refs/curvenote_editor/packages/schema/src/nodes/heading.ts` — 学术文稿里带编号/枚举属性的标题节点
  - `~/Dev/aside-refs/curvenote_editor/packages/schema/src/nodes/basic.ts` — 段落、文本与 mark 的基础 spec
  - `~/Dev/aside-refs/ProseMirror_prosemirror-commands/src/commands.ts` — `defaultBlockAt`：块被拆开时新块取哪种（`block` 组的第一项）
- 参考测试：
  - 无（tiptap 的 heading/paragraph 包没有单测；curvenote 的 schema 测试集中在 TeX/Markdown 序列化，见 `~/Dev/aside-refs/curvenote_editor/packages/schema/test/`）
- 它处理的边界：
  - 标题层级只取 `levels` 里列出的值：越界的 `level`（粘贴或旧文档带来的）回退到 `levels[0]`，不是报错或保留原值（tiptap `heading.ts`）。
  - 解析 HTML 时只认 `levels` 里的 `h1`…`h6`，其余标签不产生标题节点（`parseHTML` 的 `getAttrs` 返回 false）。
  - 段落是 `block` 组的第一项：块被拆开时默认新块是段落，不是标题（`defaultBlockAt` 取内容匹配里的第一个块）。
  - 标题带编号/枚举属性时，编号是渲染期算的，不进 JSON（curvenote `heading.ts` 的 attrs）。

## 3. 列表（拆分、提升、下沉、空项回车）

- 我们的文件：`src/renderer/src/writing/editor/keymap.ts`（Enter/Backspace 里的列表分支、`Mod-[`/`Mod-]`）；`src/renderer/src/writing/editor/commands.ts`（`toggleList`、`splitItem`、`sinkOrLiftItem`）；`src/renderer/src/writing/editor/text/listNumbering.ts`
- 参考实现：
  - `~/Dev/aside-refs/ProseMirror_prosemirror-schema-list/src/schema-list.ts` — `splitListItem`、`liftListItem`、`sinkListItem`、`wrapInList` 的全部边界；空项、嵌套项都在这里
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-list/src/keymap/list-keymap.ts` — Tab/Shift-Tab、删除键在列表里的接线
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-list/src/item/list-item.ts` — 列表项内容表达式与「前导空段」处理
  - `~/Dev/aside-refs/ProseMirror_prosemirror-commands/src/commands.ts` — `baseKeymap` 的 Enter 顺序（`newlineInCode` → `createParagraphNear` → `liftEmptyBlock` → `splitBlock`），列表拆分要插在它前面
- 参考测试：
  - `~/Dev/aside-refs/ProseMirror_prosemirror-schema-list/test/test-commands.ts`
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-list/tests/integration/listKeymapTab.test.ts`、`listKeymapIsolatingDelete.test.ts`、`listKeymapPartialJoin.test.ts`、`listKeymapSelectionDelete.test.ts`
- 它处理的边界：
  - 空列表项回车：顶层返回 false（交给 lift 结束列表），嵌套时把外层的 item 拆出一个空的同构结构（`splitListItem` 的 `depthBefore`/`depthAfter`）。
  - `liftListItem` 在父层还是列表项时 `liftToOuterList`（只升一级），在顶层列表里 `liftOutOfList`（变成段落）。
  - `sinkListItem` 在没有上一个兄弟项、或已经是最深层时返回 false。
  - Tab 在 gap cursor 上什么都不做（`listKeymapTab`）。
  - 列表类型串联（bullet 里套 ordered）时 Tab 只下沉一次，不下沉两层（`sinks a paragraph only once when list types are chained`）。
  - 删除列表项边界时，后面的段落先进列表再合并，且不改动下一帧（`listKeymapIsolatingDelete`）。
  - 整段选中后按删除，列表结构不残留在空 item 里（`listKeymapSelectionDelete`）。

## 4. 表格（选区、合并、表格前后退格、Tab）

- 我们的文件：`src/renderer/src/writing/editor/table/`（`index.ts`、`edits.ts`、`paste.ts`、`widths.ts`、`grid.ts`、`chrome.ts`、`menus.ts`、`picker.ts`）；`src/renderer/src/writing/editor/commands.ts`（`deleteTableCommand`、`deleteTableBlock`、`tableCommands`）
- 参考实现：
  - `~/Dev/aside-refs/ProseMirror_prosemirror-tables/src/commands.ts` — 加/删行列、合并、拆分、`goToNextCell`；colspan/rowspan 的落点计算
  - `~/Dev/aside-refs/ProseMirror_prosemirror-tables/src/cellselection.ts` — `CellSelection`、`normalizeSelection`（节点选中 → 全表单元格选中）
  - `~/Dev/aside-refs/ProseMirror_prosemirror-tables/src/input.ts` — 方向键在单元格边缘的移动、Backspace/Delete 删整片选区
  - `~/Dev/aside-refs/ProseMirror_prosemirror-tables/src/copypaste.ts` — 复制粘贴单元格时按 span 裁剪/补齐（`clipCells`、`fitSlice`）
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-table/src/table/table.ts` — 表格扩展的键位与 `resizable` 选项接线
- 参考测试：
  - `~/Dev/aside-refs/ProseMirror_prosemirror-tables/test/commands.test.ts`
  - `~/Dev/aside-refs/ProseMirror_prosemirror-tables/test/cellselection.test.ts`、`input.test.ts`、`copypaste.test.ts`、`tablemap.test.ts`
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-table/tests/integration/deleteSelection.test.ts`、`tableClipboard.test.ts`、`tableCellEmptyContent.test.ts`
- 它处理的边界：
  - 在有 rowspan/colspan 的表里插入列，新单元格要落在「下一行的同一个逻辑列」，不能只看网格坐标（`places new cells in the right spot when there's row spans`）。
  - 插入列时表头列仍生成表头、表体列仍生成普通单元格（`preserves header rows` / `creates regular cells when only next to a header column`）。
  - 插入列/行保留已有列宽（`preserves column widths`）。
  - 选区是单个单元格 vs 一片单元格时，插入位置的参照边不同（`will use the right side of a bigger cell selection`）。
  - 光标不在表格里时所有表格命令返回 false（`does nothing outside of a table`）。
  - 单元格选区里含跨行跨列的单元格时，`CellSelection.content()` 取出的是完整覆盖的矩形，横向/纵向伸出去的部分被裁掉（`cuts off cells sticking out horizontally` / `vertically`）。
  - 表格整体被 NodeSelection 选中：默认转换成全表单元格选区，除非显式允许表格节点选中（`allowTableNodeSelection`）。
  - 方向键走到单元格边缘时才跳到相邻单元格；有非空选区时纵向移动不接管（`input.ts` 的 `axis != 'horiz' && !sel.empty` 分支）。

## 5. 行内格式（toggleMark、上下标）

- 我们的文件：`src/renderer/src/writing/editor/commands.ts`（`toggleMark`、`isMarkActive`）；`src/renderer/src/writing/editor/formatBar.ts`；`src/renderer/src/writing/editor/keymap.ts`（`Mod-b`/`Mod-i`/`` Mod-` ``）
- 参考实现：
  - `~/Dev/aside-refs/ProseMirror_prosemirror-commands/src/commands.ts` — `toggleMark`、`markApplies`（空选区时用 storedMarks）、`setBlockType` 里 mark 的处理
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-bold/src/bold.tsx` — mark 的 `parseHTML`/`renderHTML` 与输入规则、`Mod-b` 键位
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-subscript/src/subscript.ts`、`extension-superscript/src/superscript.ts` — 上下标的解析（`vertical-align: sub`）与 `toggleSubscript`/`Mod-,` 键位
- 参考测试：
  - `~/Dev/aside-refs/ProseMirror_prosemirror-commands/test/test-commands.ts`（`toggleMark` 一节）
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-bold/src/bold.test.ts`、`extension-subscript/src/subscript.test.ts`
- 它处理的边界：
  - 上下标的解析只看 `vertical-align: sub|super`，别的行内样式必须被忽略（`omits inline style with a different vertical-align`）。
  - 同一个 toggle 连按两次回到原样（`toggleSubscript twice removes the sub tag`）。
  - 空选区（光标）上 toggle 应写进 `storedMarks`，而不是给零长度文本加 mark（`markApplies`）。
  - 混合选区（一半有 mark、一半没有）是「全部加上」，不是逐段翻转；默认不把选区首尾的空白加进 mark（`add = !ranges.some(...)` 与 `includeWhitespace`）。
  - 选区里有节点不支持这个 mark（`marks` 不含它）时，命令返回 false 而不是部分应用。
  - `Mod-,` 只是转发 `toggleSubscript`：键位与工具栏按钮走同一条命令，行为不会分叉。
  - 光标落在 mark 边界上时，`isMarkActive` 的判定要跟「再打字会得到什么」一致。

## 6. 粘贴

- 我们的文件：`src/renderer/src/writing/editor/text/paste.ts`（清洗 HTML + 落点）；`src/renderer/src/writing/editor/table/paste.ts`（TSV/HTML 表格转表格块）
- 参考实现：
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-body-editor/src/clipboard.ts` — 学术文稿的粘贴清洗与「保留哪些 mark」
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-body-editor/src/lib/__tests__/paste.test.ts` — 同一套规则的用例（Word/网页剪贴板样本）
  - `node_modules/prosemirror-view/src/input.ts` — 粘贴/拖放事件什么时候调用解析，`transformPastedHTML`/`transformPasted` 在其中被调用
  - `node_modules/prosemirror-view/src/clipboard.ts` — `parseFromClipboard`（文本/HTML 两条路径、`preferPlain`）与 `serializeForClipboard`
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-table/tests/integration/tableClipboard.test.ts` — 表格粘贴的裁剪与落点（与我们 `table/paste.ts` 同一件事）
- 参考测试：
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-body-editor/src/lib/__tests__/paste.test.ts`（含快照 `__snapshots__/paste.test.ts.snap`）
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-table/tests/integration/tableClipboard.test.ts`
- 它处理的边界：
  - 剪贴板里的字体、字号、颜色、行距、`mso-*`、空 `<span>` 落地前被丢掉，只留 schema 有 mark 的部分（`clipboard.ts`）。
  - 粘贴块内容到一行文字里时，ProseMirror 会把它塞进第一个能包容 inline 的节点（我们的 schema 里是 `footnote`），要自己改成按 Word 的分行行为处理。
  - 粘贴进空表格单元格、粘贴覆盖一片单元格选区时，内容按 span 裁剪/补齐后再落。
  - 从 Word 复制的一段列表要还原成 `bullet_list`/`ordered_list`，而不是一串以项目符号开头的段落。

## 7. 撤销重做

- 我们的文件：`src/renderer/src/writing/editor/keymap.ts`（`Mod-z`/`Mod-Shift-z`/`Mod-y`）；`src/renderer/src/writing/editor/history.ts`（`isolatedStep`）
- 参考实现：
  - `node_modules/prosemirror-history/src/history.ts` — `history`/`undo`/`redo`、`closeHistory`、`isHistoryTransaction`、分组规则（`newGroupDelay` 默认 500ms + 是否相邻）
- 参考测试：
  - 无（prosemirror-history 的 npm 包不带测试）
- 它处理的边界：
  - 相邻位置、时间间隔小于 `newGroupDelay` 的连续输入合成一个 undo 事件；位置不相邻时一定新开一组（`isAdjacentTo`）。
  - `closeHistory(tr)` 让当前事务自成一个事件，不被上一次或下一次合并（`closeHistoryKey`）。
  - 重做栈在新改动后清空。
  - `isHistoryTransaction(tr)` 可以区分「用户的历史操作」与普通事务——修订模式下必须跳过历史事务，否则 undo 本身会被记成修订。

## 8. 修订记录、接受、拒绝

- 我们的文件：`src/renderer/src/writing/editor/recording.ts`；`src/renderer/src/writing/editor/review.ts`；`src/renderer/src/writing/editor/commands.ts`（`markDeleted`、`extendDeletion`、`resolveSuggestion(s)`、`pendingSuggestions`、`suggestReplacement`）；`src/renderer/src/writing/editor/history.ts`
- 参考实现：
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-track-changes-plugin/src/tracking/steps-trackers/trackReplaceStep.ts` — 把一次 replace step 拆成「标记删除」+「标记插入」两步
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-track-changes-plugin/src/ChangeSet.ts` — 变更集的合并、重复 id、接受/拒绝时的取舍
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-track-changes-plugin/src/actions.ts` — 接受/拒绝一个或多个 change 的 step 生成
  - `~/Dev/aside-refs/handlewithcarecollective_prosemirror-suggest-changes/src/replaceStep.ts` — 另一条路线：在已有插入标记内部再删是真删；块边界跨块的标记；相邻标记合并 id
  - `~/Dev/aside-refs/carsonhung_track-changes/packages/track-changes-core/src/rewrite.ts` — 第三种做法：把 step 改写成 mark/attr step
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/prosemirror/plugins/suggestionMode/` — 类 Word 的修订模式（含粘贴、IME、删除三个 handler）
- 参考测试：
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-track-changes-plugin/test/text/text.test.ts`、`marks/marks.test.ts`、`nodes/nodes.test.ts`、`replace-around-steps/replace-around-steps.test.ts`
  - `~/Dev/aside-refs/handlewithcarecollective_prosemirror-suggest-changes/src/__tests__/replaceStep.test.ts`、`replaceAroundStep.test.ts`、`withSuggestChanges.test.ts`
  - `~/Dev/aside-refs/carsonhung_track-changes/packages/track-changes-core/src/rewrite.test.ts`、`clean.test.ts`、`multiNode.test.ts`
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/prosemirror/plugins/suggestionMode/ime-composition.test.ts`、`catch-all-marks.test.ts`
- 它处理的边界：
  - 连续按 400 次退格跨很多段落：删除标记合并成少数几个，而不是几百个（`should continue delete content when backspace is pressed repeatedly`）。
  - 同一用户相邻的插入/删除合并成一个标记，但「删自己刚插的字」不留删除标记（`should join adjacent text inserts and deletes by same user`）。
  - 任何时刻 `changeSet.hasDuplicateIds` 必须为 false——标记 id 不能重复（每个用例都断言）。
  - 在已有的插入标记范围里删除：真删，不再套一层删除标记（`suggestReplaceStep` 的文档注释与测试）。
  - 一次跨块的删除/插入：在除最后一块之外的块上补「块边界」标记。
  - 新标记与已有标记相邻/相接时继承它的 id，而不是新开一个（`suggestReplaceStep` 开头的 `markBefore`/`markAfter`）。
  - IME 组合期间的输入也要进修订，且不打断候选窗（`ime-composition.test.ts`）。
  - 修订模式下粘贴走 `handlers/paste.ts`，而不是普通粘贴路径。

## 9. 脚注

- 我们的文件：`src/shared/writing/schema/schema.ts`（`footnote` 节点）；`src/renderer/src/writing/editor/commands.ts`（`insertFootnote`）；`src/shared/writing/schema/numbering.ts`（脚注编号）；`src/renderer/src/writing/editor/decorations.ts`
- 参考实现：
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-body-editor/src/plugins/footnotes.ts` — 正文内 `inline_footnote` 与末尾 `footnotes_element` 两份数据如何对齐、编号、排序
  - `~/Dev/aside-refs/curvenote_editor/packages/schema/src/nodes/footnote.ts` — 行内脚注节点的 schema 写法
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/footnoteParser.ts` — docx 里脚注/尾注 XML 的读法
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/layout-bridge/footnoteLayout.ts` — 脚注区高度预留与分页
- 参考测试：
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-body-editor/src/plugins/__tests__/footnotes.test.ts`
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/footnote-roundtrip.test.ts`、`note-block-fidelity.test.ts`
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/layout-bridge/__tests__/footnoteLayout.test.ts`、`footnote-columns-distribute.test.ts`
- 它处理的边界：
  - 有脚注节点但正文里没有对应的引用（孤儿）：排到脚注列表末尾，不丢。
  - 编号按引用在正文里的出现顺序，而不是按节点 id 或插入顺序（`footnotes.ts` 里的 `orderedIds`）。
  - 脚注列表被整体替换后，编辑器选区仍要有效（`selection remains valid` 的处理）。
  - docx 的 `w:footnoteReference` 指向 `footnotes.xml` 里的 `w:footnote`，`type="separator"`/`continuationSeparator` 不是内容（`notes-reader` 里被过滤）。
  - 脚注文本自身可能有多段，编号只算引用、不算段落数。

## 10. 引文、交叉引用、图表编号

- 我们的文件：`src/renderer/src/writing/editor/commands.ts`（`insertCitation`、`insertCrossRef`）；`src/renderer/src/writing/editor/bibliography.ts`；`src/renderer/src/writing/editor/headingIds.ts`；`src/shared/writing/schema/numbering.ts`、`manualNumber.ts`；`src/renderer/src/writing/references/`
- 参考实现：
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-body-editor/src/plugins/cross-references.ts` — 交叉引用节点的目标解析、编号文本回填、目标被删后的占位
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-body-editor/src/plugins/bibliography.ts` — 文献列表与正文引用的对应关系（孤儿文献、重复 key）
  - `~/Dev/aside-refs/curvenote_editor/packages/schema/src/nodes/cite.ts` — 引文节点（`label`/`identifier`、kind）的 schema
  - `~/Dev/aside-refs/curvenote_editor/packages/schema/src/nodes/cite-group.ts` — 多个引用合成一个括号组、分组边界
  - `~/Dev/aside-refs/curvenote_editor/packages/schema/src/nodes/figure.ts` — 图/表节点与 caption、`identifier`、编号
- 参考测试：
  - `~/Dev/aside-refs/curvenote_editor/packages/schema/test/tex.figures.spec.ts`、`tex.spec.ts`、`myst.spec.ts`（引用/图表在导出侧的序列化；编辑器内的交叉引用没有专门测试）
  - `~/Dev/aside-refs/Atypon-OpenSource_manuscripts-body-editor/src/lib/__tests__/plugins.test.ts`
- 它处理的边界：
  - 删除被引用的节点时，事务被拦下、列出会断的交叉引用，作者确认后才连同引用一起删（`deletedIds` + 确认流程）。
  - 一次删多个引用时按位置倒序处理，否则前面的删除会把后面的位置挪错（`xrefPositions` 的注释）。
  - 文档里本来就有的孤儿引用（目标早已不存在）不阻断后续编辑（`Orphaned rids were already broken before this transaction`）。
  - 相邻的多个引用合并成一个括号组，中间隔着文字时不合（cite-group）。
  - 图/表编号按文档顺序，导出与屏幕用同一套计数。
  - 引用/图表是否编号是节点属性（`numbered`/`enumerated`），从源文档读入时按布尔解析，而不是按「正文里有没有编号文本」推断（curvenote `heading.ts` 的 `readBooleanAttr`）。
  - 有 caption 和没 caption 的图都算一个图，编号连续（`tex.figures.spec.ts` 里带 caption 与不带 caption 两组用例）。

## 11. 公式

- 我们的文件：`src/renderer/src/writing/editor/mathPanel.ts`；`src/shared/writing/schema/schema.ts`（`math_inline`、`math_display`）；`src/renderer/src/writing/editor/commands.ts`（`setMathLatex`、`insertDisplayMath`、`insertInlineMath`）；`src/main/writing/export/word/omml.ts`；`src/main/writing/import/docx/omml.ts`
- 参考实现：
  - `~/Dev/aside-refs/curvenote_editor/packages/schema/src/nodes/math.ts` — 行内/独立公式节点（`latex` 属性、渲染与序列化）
  - `~/Dev/aside-refs/curvenote_editor/packages/schema/src/nodes/equation.ts` — 带编号/`identifier` 的独立公式（可被交叉引用）
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/prosemirror/extensions/nodes/MathExtension.ts` — OMML ↔ 内部公式表示的节点
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/prosemirror/conversion/toProseDoc/runs.ts`（及同目录 `fromProseDoc/runs.ts`）— 公式在 docx 读入/写出时的转换位置
  - `~/Dev/aside-refs/ueberdosis_tiptap/packages/extension-mathematics/src/mathematics.ts` — `$...$` 输入规则与行内公式 node view
- 参考测试：
  - `~/Dev/aside-refs/curvenote_editor/packages/schema/test/tex.math.spec.ts`
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/__tests__/sdt-content-roundtrip.test.ts`（含 OMML 往返）
- 它处理的边界：
  - LaTeX 里的 `<`、`>`、`~` 在 TeX 输出时必须转义或包进数学模式（`serializes <>`、`serializes \~}`）。
  - 连续符号与希腊字母按输入顺序输出，不重排（`serializes symbolds in paragraphs`、`serializes greek`）。
  - 行内公式与独立公式是两种节点，独立公式可有编号并被交叉引用（`equation.ts`）。
  - docx 里的公式是 `m:oMath`，读入/写出都要经过 LaTeX 之间的转换。
  - 公式节点保留 `ommlXml` 和一份纯文本兜底，转换失败时编辑器里仍要有可读内容（`MathExtension.ts` 的 attrs）。

## 12. Word 导入

- 我们的文件：`src/main/writing/import/docx/`（`document.ts`、`styles.ts`、`numbering.ts`、`bibliography.ts`、`package.ts`、`dom.ts`）；`src/main/writing/importDocx.ts`
- 参考实现：
  - `~/Dev/aside-refs/mwilliamson_mammoth.js/lib/docx/body-reader.js` — 元素分发、样式到语义的映射、无法识别的元素怎么处理
  - `~/Dev/aside-refs/mwilliamson_mammoth.js/lib/docx/numbering-xml.js` — `w:numPr`/`w:ilvl` 到列表层级的解析与回退
  - `~/Dev/aside-refs/mwilliamson_mammoth.js/lib/docx/styles-reader.js`、`style-map.js` — `styles.xml` 里的样式与段落/字符样式映射
  - `~/Dev/aside-refs/mwilliamson_mammoth.js/lib/docx/notes-reader.js` — 脚注/尾注（`w:footnote`、`w:endnote`）的读取
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/paragraphParser.ts`、`fieldParser.ts` — 段落属性与域（`w:fldSimple`/`w:instrText`，页码、交叉引用）的解析
- 参考测试：
  - `~/Dev/aside-refs/mwilliamson_mammoth.js/test/docx/body-reader.tests.js`、`numbering-xml.tests.js`、`styles-reader.tests.js`、`style-map.tests.js`、`notes-reader.tests.js`、`document-xml-reader.tests.js`
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/paragraphParser.test.ts`、`footnote-roundtrip.test.ts`
- 它处理的边界：
  - 不认识的元素：跳过并留下 warning，不中断整篇导入（`An unrecognised element was ignored`）。
  - 编号定义里缺 `w:ilvl`（畸形文档）：回退到级别 0（`findLevel(numId, "0")`）。
  - 段落没有 `w:numPr` 但样式本身带编号：按 `styleId` 反查编号定义（`findLevelByParagraphStyleId`）。
  - 脚注/尾注里 `type="separator"`、`continuationSeparator` 不是正文，过滤掉。
  - 图片找不到关系 id 或文件时只丢这张图，段落仍导入。
  - 不支持的换行类型（`w:br` 的某些 `type`）只留 warning。
  - 超链接、域代码、书签各自是独立的读取分支，不能当作普通 run 文本。

## 13. Word 导出

- 我们的文件：`src/main/writing/export/word/`（`index.ts`、`styles.ts`、`assets.ts`、`omml.ts`）
- 参考实现：
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/serializer/documentSerializer.ts` — `document.xml` 的整体结构与节属性
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/serializer/paragraphSerializer.ts` — `w:p`/`w:pPr`：对齐、缩进、编号引用、keepNext
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/serializer/runSerializer.ts` — `w:r`/`w:rPr`：字体、字号、上下标、图片尺寸必须写整数
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/serializer/noteSerializer.ts` — 脚注/尾注 XML、引用标记、分隔符
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/serializer/numberingSerializer.ts` — 列表编号定义（`abstractNum`/`num`）的写出
- 参考测试：
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/serializer/documentSerializer.test.ts`、`paragraphSerializer.test.ts`、`runSerializer.test.ts`、`noteSerializer.test.ts`
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/export-validation.test.ts`
- 它处理的边界：
  - 图片的 `cx`/`cy`/`effectExtent` 是整数 EMU：浮点尺寸必须先取整，否则 Word 打不开（`serializes integer cx/cy`）。
  - 负偏移、四舍五入边界（`.5`）在 `w:position`/floating 属性上要一致取整。
  - 脚注 id 与分隔符 id（`-1`/`0`）不能混淆，`footnoteRef`/`endnoteRef` 自动编号标记要保留（`preserves negative separator id distinct from continuationSeparator id=0`）。
  - 修订痕迹（`w:ins`/`w:del`）在脚注正文里也要能写出。
  - 被删的文本用 `w:delText`/`w:delInstrText` 写出，而不是普通 `w:t`（`serializes deletion runs using delText and delInstrText`）。
  - 修订元数据不完整/不合法时，在序列化阶段就被归一化，不能写出坏 XML（`normalizes invalid tracked-change metadata while serializing`）。
  - 字体、字号、字距、缩放写成整数（`font size, character spacing, scale, kern, position render as integers`）。

## 14. 分页

- 我们的文件：`src/renderer/src/writing/editor/pagination/`（`index.ts`、`breaks.ts`、`measure.ts`、`geometry.ts`、`sheets.ts`）
- 参考实现：
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/layout-engine/paginator.ts` — 页面状态、可用高度、放不下时开新页；超大片段（比整页还高）的处理
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/layout-engine/keep-together.ts` — `keepNext` 链与 `keepLines`：链首到锚点必须在同一页
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/layout-engine/tableRowBreak.ts` — 表格行跨页时从哪里断
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/layout-engine/section-breaks.ts` — 分节符/强制分页的位置语义
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/layout-bridge/footnoteLayout.ts` — 每页脚注区高度预留（影响该页可放多少正文）
- 参考测试：
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/layout-engine/paginator.test.ts`、`layout-engine/__tests__/force-page-break-empty.test.ts`、`layout-engine/integration/section-breaks.test.ts`
  - `~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/layout-bridge/__tests__/footnoteLayout.test.ts`、`footnote-columns-distribute.test.ts`
- 它处理的边界：
  - 一个片段比整页还高（超大行/大图）：仍要能放下，不死循环、不无限开新页（`Paginator oversized fragment handling`）。
  - `keepNext` 链跨页时整链跟着锚段落的首行走（`computeKeepNextChains` 的 `startIndex`/`anchorIndex`）。
  - 表格行太高放不进剩余空间：整行移到下一页，而不是把行内容拆开（`tableRowBreak`）。
  - 一页的脚注区变大时，同一页正文要重新排、可能挤到下一页。
  - 连续两次强制分页（空页上再按一次）只产生一页，不多出空白页（`paginator forcePageBreak idempotency`）。

# 写作区审计 · 对象与引用（图 / 公式 / 脚注 / 引用 / 参考文献 / 交叉引用 / 链接）

总览：只读状态级探针审完本片 7 类对象，确认 10 处与 Word 不一致的地方，其中 5 处属于 A 级（引用/脚注编号静默错、图题与图不可逆丢失、悬空引用把整篇文档拖成不可保存）；另有 2 处只有真窗口才能定性，单列在末尾。**未改任何源码或测试。**

探针（一次性脚本，留在 /tmp，`node_modules` 指向本仓库以便解析依赖）：

```
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON /tmp/aside-audit-objects/probe.mjs
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON /tmp/aside-audit-objects/probe2.mjs
```

两条命令都能干净跑完并打印下文引用的输出。

## 发现

| # | 场景（Word 里会怎样） | 本编辑器实际 | 证据级别与出处 | 严重度 | 修复难度 |
|---|---|---|---|---|---|
| 1 | 删除被交叉引用的图/表/公式后仍能保存，引用处显示「错误！未找到引用源。」，作者按需删改 | 引用处显示 `??`（正确），但 `validate` 产生 error，`store.ts:345` 拒绝保存整篇文档：`文稿有 1 处错误，先修好再保存：cross_ref points at missing id "f1"` | 实测 `probe.mjs P7`；读码 `src/main/writing/store.ts:345-346`、`src/shared/writing/schema/json.ts:200-202` | A | S（把 dangling cross_ref 降为 warning，或删除目标时同时清掉引用） |
| 2 | 脚注里插入的引用与正文引用一起顺序编号，并进参考文献表 | 脚注体内的引用**完全不参与编号**：编辑器显示 `[?]`，参考文献表缺这一条，正文引用因此整体前移一位（`ref2` 成了 `[1]`），保存不报错 | 实测 `probe.mjs P1`（`citationOrder = ["ref2"]`、`markers = {"ref2":"[1]"}`、脚注内 marker `[?]`）；读码 `numbering.ts:68-71`（遇到 `footnote` 直接 `return false`，不再下降） | A | M（脚注体内要收引用、但不能计图/表/公式号） |
| 3 | 复制含脚注的区段再粘贴，粘贴出的脚注带新编号，全文顺延 | 粘贴出的脚注 `id: null`（`text/paste.ts` 的 `ID_PREFIX` 只有 figure/table_block/math_display，且脚注走 ProseMirror 的内联粘贴，不经 `withIds`）。**两个 id 为 null 的脚注都显示编号 1**（decoration 用 `find(note.id === attrs.id)` 取首个匹配），`validate` 不报错；而 docx 导出按行走计数器，导出成 1、2 → 屏幕与导出不一致 | 实测 `probe.mjs P10`、`probe2.mjs a`（`["1","1"]`）；读码 `src/renderer/src/writing/editor/text/paste.ts:372-399`、`decorations.ts:198-204`、`src/main/writing/export/plan.ts:501-505` | A | S（给 footnote 也补 id，或在 `numberDocument` 里按出现顺序编号而不按 id 查） |
| 4 | 删掉被引用的文献后，文稿里的引用显示为明确的错误提示，文献表更新，文件仍可保存 | 引用显示 `[?]`、文献表删掉该条（合理），但 `validate` 报 `citation references missing item "gone"` → 整篇**不能保存** | 实测 `probe.mjs P11`；读码 `json.ts:110-114`、`store.ts:345` | A | S（同上：悬空引用降级为 warning，或在库里删除文献时清掉/提示文档内的引用） |
| 5 | 图题段落永远存在；删掉图题文字只留一个空编号段，随时可以再写 | `figure_caption` 是可选子节点，可以整块删掉；此后再无「插入题注」命令（`grep -rn insertCaption` 无命中，`image/` 下只有 align/replace/delete），图仍然占一个编号，但屏幕上既没有「图 N」也没有可写题注的地方，只能删图重插 | 实测 `probe.mjs P5`（删后 `{"type":"figure",…,"content":[{"type":"image",…}]}`，`objects` 仍是 `number:"1"`）；读码 `schema.ts:figure.content = 'image figure_caption?'`、`image/actions.ts` | A | M（题注必填 + 一次 `insertCaption` 入口） |
| 6 | 在图题开头按 Backspace 是把题注并入上一段；删掉图片则整张图（含题注）一起走 | 删除 `image` 那一段范围时，schema 把 figure 的必需首子节点**静默补成一张空图**：`{"type":"image","attrs":{"src":"","alt":"","width":0,"height":0}}` —— 图还在、编号还在、题注还在，但图片没了，屏幕上是一张坏图，且看不出发生过什么。（UI 菜单的删除走 `image/actions.ts` 删整块，这条只影响键盘路径） | 实测 `probe.mjs P5`（「delete the image range instead」）；键位是否走到这条路见「需真窗口确认」 | A | S（`filterTransaction` 拦掉删除 figure 首子节点的 step，改走整块删除） |
| 7 | 光标在表格单元格 / 列表项里插入图片或独立公式，对象落在单元格 / 列表项内 | 落在**整个 `table_block` / `bullet_list` 之后的顶级块**（`objectPosition` = `$from.after(1)`）。`probe.mjs P8`：单元格内插图 → 顶级块 `["0:table_block","1:figure",…]`；`probe2.mjs e`：列表项内插公式 → `["0:bullet_list","1:math_display"]`。光标留在单元格里，作者看不到刚插的对象 | 实测 `probe.mjs P8`、`probe2.mjs e`；读码 `commands.ts:553-556` | B | M |
| 8 | 相邻两个引用合成一个 `[1,2]`（Word 插件与 Zotero 都这么做） | 两个 `citation` 节点各显示一个括号：`["[1]","[2]"]`；没有任何合并命令（`insertCitation` 只 `replaceSelectionWith`，`commands.ts:611-614`） | 实测 `probe.mjs P9` | B | M |
| 9 | 脚注里不能插脚注（Word 直接拒绝并提示） | 静默接受：内层脚注进文档，但不被 `numberDocument` 计入（外层 `return false` → 内层不在 `footnotes` 里，decoration 给 `data-number="?"`），正文变成「注注二一正文」式的嵌套 | 实测 `probe.mjs P2`（`footnotes = [{…"number":1}]`，内层「注二」在文本里） | B | S（`insertFootnote` 里判断 `$from` 祖先有 footnote 时不返回事务） |
| 10 | 没有 id 的图/表/公式不可能出现在文档里 | 图/表/公式没有「补 id」的 pass（只有 heading 有，`headingIds.ts` + `decorations.ts:514-530`）。`id: null` 的图不显示「图 N」，但计数器照走，于是第二张图打印成「图 2」，而第一张什么编号都没有；保存时才报 `figure has no id` | 实测 `probe.mjs P3`；读码 `headingIds.ts:19-25` | B | S（把补 id 的 pass 扩到 `REQUIRED_ID_NODES`） |
| 11 | 交叉引用列表里有「摘要」这类不编号标题，指向时显示标题文字（`crossRefText` 本身支持：`numbering.ts:198-203`） | 插入交叉引用的选择器把没有编号的对象全部过滤掉（`.filter(object => object.number)`），不编号标题根本不出现在列表里，而渲染端其实能显示它 | 读码 `editor/index.ts:718-727` vs `numbering.ts:192-210` | C | S（去掉 filter 里对 heading 的限制） |
| 12 | 两个对象不可能共用一个 id | 一旦共用（粘贴/拖拽/手改文件），`objects` 只留最后一个：两张图都打印同一个编号（`图 2`、`图 2`），交叉引用指向后一张；保存在 `validate` 处被拒 | 实测 `probe.mjs P4` | C | S（同上 #10 的 pass 顺带查重，已有 error 只是太晚） |

### 推断（未实测，不下结论）

- **内部 alt-drag 复制图/表保留原 id**：`withIds` 只在 `id == null` 时补新 id（`text/paste.ts:372-399`），而同一编辑器内的拖动用的是真实 slice（带 attrs），DOM 往返只发生在剪贴板粘贴上。若成立，#12 的重复 id 可以由一次 alt-drag 造出来。需要真窗口验证。
- **图题开头 Backspace 的落点**：#6 的事务层结论已实测；Chromium 原生退格在 `figure`（`isolating: true`）里的 reconcile 结果未验证。

## 已核对、行为正确

- 「删除列/行到最后一栏/行删掉整个表格」已在 `deleteColumnOrTable` / `deleteRowOrTable` / `deleteTableBlock` 里按 `TableMap` 修正（`commands.ts:786-826`，读码；本片未展开实测）。
- 删图走 UI（对齐条 / 右键菜单 / 双击）时删的是整个 `figure`，含题注，一条 undo（`image/actions.ts:66`，读码）。
- 替换图片保留原宽度并按栏宽封顶（`image/actions.ts:21-50`，读码）。
- 题注编号、公式 `(2)`、交叉引用文字都是 decoration，由 `numberDocument` 每次重算：插入/删除对象后顺延，没有可失同步的存储副本（`decorations.ts:118-150`）。
- 交叉引用目标缺失时渲染 `??` 而不抛错（`numbering.ts:192-210`，实测 `probe.mjs P7` 的第一行）——问题只在保存策略，不在渲染。
- 没有可引用对象时选择器给出空态「无可引用对象」（`formatBar.ts:978-985`，读码）。
- 同一文献被引两次：一个文献条目、同一个编号（`formatCitations` 的 marker 以 `ids.join(',')` 为键，`citations/index.ts:74-82`，读码）。
- 链接 mark `inclusive: false`：在链接末尾打字不继续进链接（`schema.ts` marks.link，读码）。
- 脚注在有选区时插入：标记落在选区末尾、原文字保留（Word 一致）；光标随后进入注文（`commands.ts:595-609`，实测 `probe2.mjs c`）。
- 脚注编号按出现顺序顺延，正文/标题/表格单元格里的引用都正常入 `citationOrder`（`probe.mjs P1` 的正文引用 `[1]`）。
- 跨两段选区插入引用会合并两段——与 Word 里「用字段替换跨段选区」的结果一致，不算缺陷（`probe2.mjs b`）。
- 引用节点带 locator 时 `[4]42` 由 `withLocator` 统一拼，编辑器与导出同一函数（`citations/index.ts:120-124`，读码）。

## 需真窗口确认

1. 图题开头按 Backspace、选中图片按 Delete 的真实键位链路（`keymap.ts:171-195` 未接管 → 落到 ProseMirror / Chromium），是否走到 #6 的「静默换成空图」。
2. 复制/粘贴含脚注的区段（真实剪贴板事件）：粘贴出的脚注是否确实 `id: null`，编辑器中是否真的显示成与源脚注相同的编号。
3. 同一编辑器内 alt-drag 复制图/表后是否出现重复 id（见「推断」）。
4. 把图片文件拖/粘到表格单元格或列表项里的落点（`text/paste.ts` 的 `blockPosition` 分支）。
5. 脚注与分页：脚注跨页、脚注区溢出、脚注被挤到下一页时的表现（`pagination/` 未在本片审计）。
6. 带脚注/引用/题注的区段被拖动后，编号与引用是否在真实拖放事务里也顺延。

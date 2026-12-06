# 修订漏记：spike（只调研，不改产品代码）

问题一句话：我们的修订有**两个入口**——`recording.ts` 的 `appendTransaction`
（只给插入打标记）和 keymap 拦下的 Backspace/Delete（`commands.extendDeletion`）。
凡是既不走这两个键、又只由「slice 为空的 `ReplaceStep`」表达的删除，修订开着也会
把字真删掉、不留划线。两个参考实现都**在 step 层改写事务**，没有这个缺口。

证据见 `tests/writing/trackChangesGaps.test.mjs`（7 条 `todo` = 确认漏记，2 条通过）。
运行：

```
perl -e 'alarm 60; exec @ARGV' node --max-old-space-size=1024 \
  --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/writing/trackChangesGaps.test.mjs
```

## 1. 每条路径现在发生什么

| 路径 | 现在的实际结果（测出来的） | 参考实现怎么处理（文件:行） |
|---|---|---|
| ⌘X 剪切（同一个事务也是「剪切」菜单行的 `execCommand('cut')`） | `一二三四` 选中「二三」剪切 → 文档 `一四`，`pendingSuggestions` 为空。字没了 | MIT：`withSuggestChanges.ts:99` 的 `transformToSuggestionTransaction` 把每个 step 交给 `suggestReplaceStep`（`replaceStep.ts:38`），删除变成 `addMark(deletion)`（`replaceStep.ts:209`）。Atypon：`trackReplaceStep.ts:38` 反转 step，删除只打 `dataTracked`；`transactionProcessing.ts:57` 连 `uiEvent` 都原样带过去，`:64` 还给 `cut` 单独放宽了迭代上限，说明他们确实把 cut 当普通事务处理 |
| 拖动选中的字挪位置（drop，移动） | 原处「三四」消失，落点标成插入：文档 `一四五三四六`，一条建议 `{deleted:'', inserted:'三四'}`。原处没有划线 | MIT：drop 就是「删 + 插」两个 step，删的那步照常变成删除标记；插入落在删除范围内时还会被挪到删除标记之后（`replaceStep.ts:273` 的 `findSuggestionMarkEnd`）。Atypon：`transactionProcessing.ts:81` 的 `getMoveOperationsSteps` 识别「删的节点和插的节点内容相同」，记成一次 move 变更 |
| 选区跨段落后直接打字 | 删掉「三」「四」，文档 `一二甲五六`，只有插入标了：`{deleted:'', inserted:'甲'}` | MIT：`replaceStep.ts:122-208` 在跨块时给除最后一块外的块加 `blockBoundarySuggestion` 节点标记，删除本身照常 addMark；测试 `replaceStep.test.ts:201` `should handle replacements across blocks`、`:736` `should mark deletions that only include block boundaries` |
| 选区跨段落后粘贴 | 同上，删掉「三」「四」，文档 `一二甲乙五六`，`{deleted:'', inserted:'甲乙'}` | 同上一行（MIT 的 step 改写不区分打字和粘贴） |
| 删除整张图（菜单「删除图」→ `image/actions.ts:68` 的 `tr.delete`） | 图真的没了，文档只剩段落，`pendingSuggestions` 为空 | MIT：整块删除走节点标记 `addNodeMark`（`replaceStep.ts:220`）；Atypon：`tracking/lib/deleteNode.ts:56` 的 `deleteOrSetNodeDeleted` 给节点写 `dataTracked: deleted`（`:99` `setNodeMarkup`） |
| 删除整个表格（工具栏「删除表格」→ `commands.ts:916` 的 `deleteTableBlock`，也是 `tr.delete`） | 表格块真的没了，没有任何标记 | 同上 |
| 选中整个公式块按 Delete（`extendDeletion` → `markDeleted`） | **什么都没发生**：文档不变、也没有建议。`markDeleted` 给范围 `addMark`，mark 只落在行内内容上，原子块没有可标的字 | MIT：`addNodeMark`（同上）；Atypon：`dataTracked` 属性（同上） |
| 输入法替换选区（对照，**没漏**） | 被替换的字留在页上并带 `suggestion_delete`，一次建议，接受/拒绝都成对。走 `composition.ts` 的块文本快照 + diff | — |
| Backspace 一个字（对照，**没漏**） | 字留在页上并带 `suggestion_delete` | — |

结论：确认漏记 7 条（剪切、拖动挪位、跨块打字、跨块粘贴、删图、删表、删公式块），
没漏 2 条（输入法、Backspace）。跨块与整块这两类目前**没有任何表达方式**：
`suggestion_delete` 只是 mark，schema 里没有节点级 marks，`pendingSuggestions`
也只看 mark。

## 2. 两条修法

### A. 在 `recording.ts` 里补 step 层删除改写

按 MIT `replaceStep.ts` 的思路重写 `recordedEdits`：不再「先放行再补标记」，
而是把每个 `ReplaceStep` 翻译成「删除 → addMark(deletion) / addNodeMark」+
「插入 → addMark(insertion)」，返回**一个自己构造的事务**。

要改的文件：

- `src/renderer/src/writing/editor/recording.ts`（主体：`recordedEdits`、
  `struckOriginal` 换成 step 改写；跨块要引入块边界表达、整块要引入节点标记）
- `src/shared/writing/schema/schema.ts`（若是走节点标记路线：`suggestion_delete`
  加 `marks` 到节点，或新增一个 `suggestion_deleted` 节点属性；这是**接口变更**，
  会牵动 `json.ts`、导出器、导入器）
- `src/renderer/src/writing/editor/commands.ts`（`extendDeletion`/`markDeleted`
  变成 step 改写的特例或保留；`pendingSuggestions` 要能报节点标记）
- `src/renderer/src/writing/editor/keymap.ts`（Backspace/Delete 不再需要自己
  拦删除，可以只留 title/table 那些结构边界规则）
- 测试：`tests/writing/fix-doc-recording.test.mjs` 的「形状五」会从「预期真删」
  变成「预期划线」，`editor.test.mjs` 的 Backspace 段落可能重复

对既有机制的影响：

- **mark 结构**：不动 `suggestion_insert` / `suggestion_delete` 的 spec（如果
  整块删除改用「节点属性 + 一个占位标记」就不必改 schema）；但跨块删除一定会让
  `suggestion_delete` 出现在多个块里、甚至同一 id 跨块 —— `pendingSuggestions`
  已经是按 id 聚合的（`deleted` 拼接），所以侧栏与接受/拒绝大体成立。
- `resolveSuggestions`：`fullyRemoved`/按 range 倒序删除的逻辑对「整块一个 id」
  已经处理了（`block: true` 分支），跨块多 range 也能删。风险在于**块边界标记**
  没有语义对应物：拒绝时要把两段还原成一段、接受时要把两段并成一段。
- `src/renderer/src/writing/rewriteLanding.ts`（AI 改写落地）不走 `suggestReplacement`：
  它自己用 `suggestionMark` 造「新句在前 + 原句划线」两侧，最后 `isolatedStep(tr)`。
  它**没有**设 `suggestionSynthetic`，所以它的 `tr.insert` 今天还会被
  `recording.ts` 再看一遍（只影响插入侧拿到的 id）。改成 step 层改写后这条路径
  必须显式跳过（`suggestionSynthetic` 或 `skip`），否则一次改写会被记两次。
- 审阅侧栏：数据源是 `pendingSuggestions(doc)`，跨块没问题；整块删除需要
  节点上的 `suggestion_delete` 才能在栏里出现。
- 撤销：`history.ts` 的 `suggestionHistoryPlugin` + `addToHistory:false` 规则不变，
  但现在「删除不再真删」，撤销一个删除动作应当撤掉标记 —— 需要保留
  `isolatedStep`/`closeHistory` 语义。
- IME：`composition.ts` 已经自己造事务（`suggestionSynthetic`），step 层改写要
  继续尊重这个 meta，否则输入法会一次进两条建议。
- 键位：Backspace 现在被 keymap 抢先拦下，改成 step 改写后两边都会记 —— 必须删掉
  一处，不然一次退格两条建议。

风险：中高。跨块的「拒绝/接受」语义（把两段还原/并成一段）是这个方案里唯一
真正的新设计，参考实现用 `blockBoundarySuggestion` 节点标记表达它，我们得自己
想清楚它和 `resolveSuggestions`、导出（Word 的 `w:del` 跨段）怎么对应。
工作量：约 2–4 天（step 改写 1 天、跨块 + 整块表达 1 天、接受拒绝与导出对齐 1 天、
测试与回归 1 天）。

### B. 直接依赖 `prosemirror-suggest-changes`（MIT）

在创建 EditorView 的地方用它的 `withSuggestChanges` 包一层 `dispatchTransaction`，
把我们的 `recording.ts` 换成它的插件。

要改的文件：

- `package.json`（**新依赖，需要负责人批准**）
- `src/renderer/src/writing/editor/index.ts` 或视图创建处（`dispatchTransaction`）
- 删/改：`recording.ts` 几乎整篇、`commands.ts` 的 `extendDeletion`/`markDeleted`、
  `keymap.ts` 的 Backspace/Delete 分支、`composition.ts`（它有 `skip` meta 可以绕过）
- `schema.ts`：它的 mark 叫 `insertion`/`deletion`（还有 `modification`、
  `blockBoundarySuggestion`），要与我们现有的 `suggestion_insert`/`suggestion_delete`
  对齐（改它的 spec 或改我们的名字 + 迁移旧文档），这是**接口变更**

对既有机制的影响：

- mark：名字与语义都要迁移；它的 `deletion` 用 `excludes: "insertion modification deletion"`，
  我们是靠 `commands.ts` 里的规则维持互斥，迁过去要重新核对。
- `resolveSuggestions` / 审阅侧栏：要改写（它自己的 `commands.ts` 有 accept/reject，
  但只针对它的 mark 结构；侧栏、AI 改写落地、导出都要跟着换）。
- `src/renderer/src/writing/rewriteLanding.ts`：它自己造 mark 与 `isolatedStep`，
  换成它的 `skip` meta 才能避开它的事务改写。
- 撤销：它自己也检查 `history$` meta，与我们的 `suggestionHistoryPlugin` 需要合并一套规则。
- IME：它没有 composition 处理，`composition.ts` 的价值（一次输入法 = 一条建议）
  要保留就得自己继续维护并调它的 `skip`。

风险：高。等于换掉修订实现的底座，schema、命令、接受拒绝、导出、已有测试全动；
还要处理旧文档里已有 mark 的迁移。工作量：约 3–5 天，且是「一次性大改」。

## 3. 推荐

**推荐 A（自己在 `recording.ts` 里补 step 层删除改写），但分两步走。**

1. 先补「文本删除」这一类（剪切、拖动、跨块文本），只改 `recording.ts` 与一个
   schema 侧的块边界表达，不动 `suggestion_insert`/`suggestion_delete` 的名字与
   接受拒绝语义。这一步就能消掉 4 条漏记，且不碰导出与旧文档。
2. 再补「整块删除」（图、表、公式）：需要 schema 增加节点级修订表达，属于接口
   变更，单独一轮，先和负责人确认形状（节点属性 `suggestion` 还是 `marks` 上节点）。

理由：漏记的根因是「删除只在 keymap 里被拦」，不是「我们的 mark 结构不行」。
A 保留我们已有的 mark 契约（`SuggestionOptions`、id 共享、`resolveSuggestions`、
`suggestionSynthetic`/`isolatedStep`）与已经覆盖的接受/拒绝/撤销测试，
改动面集中在 `recording.ts` 一个文件；B 会把 schema、命令、导出、旧文档迁移全部
卷进来，收益（参考实现的边界处理）在第二步补整块删除时才能拿到，而那时照样要
自己设计节点级表达——因为我们的 schema 里没有 `dataTracked` 那样的节点属性。

## 4. 参考了什么

读了（都是 MIT / Apache-2.0 之外无问题许可；Wax 的 `track-changes/` 目录（AGPL）
没有打开）：

- `handlewithcarecollective_prosemirror-suggest-changes`（MIT）：
  `src/withSuggestChanges.ts`（`transformToSuggestionTransaction:99`、
  `withSuggestChanges:189`，以及它对 `history$`/`collab$` 跳过的判断）、
  `src/replaceStep.ts`（`suggestReplaceStep:38` 全文：相邻 mark 的 id 复用、
  已有的插入范围内再删是真删 `:95`、跨块 `blockBoundarySuggestion` `:122-208`、
  整块 `addNodeMark` `:220`、被删范围内插入挪到删除之后 `:273`）、
  `src/findSuggestionMarkEnd.ts`、`src/__tests__/replaceStep.test.ts`
  （重点 `should handle replacements across blocks`、`should mark deletions that only
  include block boundaries`、`should shift insertions to the end of deletions`）、
  `src/__tests__/withSuggestChanges.test.ts`。
- `Atypon-OpenSource_manuscripts-track-changes-plugin`（Apache-2.0）：
  `src/tracking/steps-trackers/trackReplaceStep.ts`（反转 step、`deleteAndMergeSplitNodes`）、
  `src/tracking/lib/deleteNode.ts`（`deleteOrSetNodeDeleted:56` 用节点属性记删除）、
  `src/tracking/transactionProcessing.ts`（`:57` 透传 `uiEvent`、`:64` 对 `cut` 的
  特殊处理、`:81` `getMoveOperationsSteps` 识别拖动）、`test/nodes/nodes.test.ts`、
  `test/text/text.test.ts`。
- 我们自己的 `node_modules/prosemirror-view/src/input.ts`：`:761` 是 cut 发出的事务、
  `:902-928` 是 drop 移动发出的事务形状（用例照这个写的）。

没有搬代码：这一轮只调研，`src/` 下一行未改。测试是照参考的用例翻译的
（`tests/writing/trackChangesGaps.test.mjs`），不是搬实现。

## 5. 未确认 / 范围外

- 「输入法替换跨块选区」没写成用例：`composition.ts` 的 diff 只覆盖
  `selection.$from` 所在的一个块，理论上跨块会漏，未验证。
- `keymap.ts:430` 那段 `deleteSelection`（表格里换行时先删选区）也走纯删除，
  可能同样漏记，未验证。
- 修订开着时「接受/拒绝」之后再撤销的交互（`suggestionHistoryPlugin`）在
  删除变成标记之后需要重看，本轮没测。

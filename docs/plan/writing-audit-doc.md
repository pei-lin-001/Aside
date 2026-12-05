# 文稿级行为审计：保存、历史、修订、切换、页面

总览：文档级（保存 / 历史 / AI 建议 / 切换文稿 / 页面）最严重的一类是**建议模式与保存失败路径上的静默丢字**——前者在「选中一段直接改写」时根本不记录修订，后者在一次失败写入撞上「离开这篇文稿」时把队列里的字连同出错信息一起丢掉；其余是 Word 会对齐而这里没对齐的行为（字数、页设置、末尾分页符、外部改文件）。

方法：读码 + 状态级探针（真实 schema、真实命令与插件栈，无 DOM、无窗口）。探针在 `/tmp/aside-audit-doc/`，用
`node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test /tmp/aside-audit-doc/<file>`
运行（该目录里有指向仓库 `node_modules` 的符号链接，所以裸模块名能解析）。每条探针先断言前置状态再下结论。

## 发现表

严重度：A 丢数据 / 卡死 / 文档损坏 / 静默失败；B 与 Word 不一致但可绕过；C 小瑕疵。
难度：S 几行，M 半天内，L 需设计。

| # | 场景（Word 里会怎样）| 本编辑器实际 | 证据级别与出处 | 严重度 | 难度 |
|---|---|---|---|---|---|
| 1 | 修订模式下选中一句、直接键入或粘贴替换它：Word 保留原句（划掉）+ 新句（下划线），拒绝可还原 | **完全不留修订**。`recording.ts` 记插入范围用 `map(step.from,-1)…map(step.from,+1)`，只要这一步**同时删了东西**（ReplaceStep 的 `to > from`），两个 assoc 都落在替换区起点，范围塌成空区间 → 不加标记、也不生成建议。原句彻底消失，拒绝/全部拒绝无从恢复 | 实测：`mapping.mjs`（`deleted=2 inserted=2 recorded=2..2 EMPTY`，六种形状里只有「光标处纯插入」有范围）；`suggestions.mjs` 第 1 条（`pending suggestions: []`，文档变成 `新的要被改写。` 且无任何标记）。出处 `recording.ts:133-146`（`insertedRanges`）、`recording.ts:97-110`（`if (!ranges.length) return null`） | A | M |
| 2 | 保存失败（磁盘满 / 文件夹被删）后读者切走文稿或关掉文稿页：Word 会拦住、让你另存 | **失败的那段字静默消失**。离开时 `void live.flush()`（没有 await）、随后 `release()` + `dispose()`；写入失败把 payload 放回这个实例的 `pending`，同时 `onState({state:'failed'})` 打给一个正在卸载的组件，`live` 已指向下一篇的 writer，`flushAutosave()` 再也够不到它。切文稿还会把 `manuscriptSave` 重置成 `idle` | 实测：`autosave.mjs`「leaving the view while the write fails」（`states.at(-1).state === 'failed'` 且 `dirty === true`，且 dispose 后 `change()` 被丢弃）。出处 `src/renderer/src/writing/autosave.ts:101-112`（`dispose`）、`114-152`（失败把 payload 放回 `pending`）、`src/renderer/src/ManuscriptView.tsx:337-345`、`src/renderer/src/store/manuscripts.ts:150-157` | A | S |
| 3 | 在一条「删除」修订里再打字：Word 记为「删除里的插入」，接受删除时新字保留 | 新字**继承** `suggestion_delete` 标记，于是「接受」把读者自己刚写的字一起删掉；面板里它显示成被删内容的一部分 | 实测：`suggestions.mjs` 第 2 条（`一二补三四[suggestion_delete#sg…]` → 接受后 `五六。`，`补` 没了）。出处 `commands.ts:163-221`（`resolveSuggestions` 按标记区间整段删除） | A | M |
| 4 | 打开一份 schema 不合法的文稿：Word 能打开并允许修好再存 | 以 `status:'invalid'` 仍创建编辑器（可编辑），但 `saveManuscript` 在 `validateFile` 失败时抛错 → 每次击键都进 `failed`，读者在这页上打的字**永远存不进去**，关窗即丢 | 读码：`src/renderer/src/ManuscriptView.tsx:347-357`（`status !== 'invalid'` 才不建编辑器）+ `src/main/writing/store.ts:344-346`（有 error 就 throw）。未做真窗口验证 | A | M |
| 5 | 一段里既有图/表又有文字，整段被改写：接受后旧图/旧表随旧文字一起消失 | 块级修订只给**文本节点**加 `suggestion_delete`（`addMark` 不碰 figure/table 节点），接受时旧图/旧表一个标记也没有，于是**留在原地**，新内容另起一块 → 接受后内容重复 | 实测：`suggestions.mjs` 第 4 条（接受后块类型仍是 `paragraph, figure, bullet_list`）。出处 `src/renderer/src/writing/rewriteLanding.ts:150-186`；该文件 21-26 行的注释把「接受后留空块」写成已知取舍（该说法已不成立，见「已核对」末条），而图/表残留从未被覆盖 | B | L |
| 6 | 恢复一个历史版本：Word 里这步可撤销，撤销栈连续 | 恢复不可撤销（编辑器按 `restored` 重建），撤销栈与选区一起丢。另外「恢复前」那次写入用的是**打开比较视图时快照的 `view.current`**，不是屏幕上的最新文本：先 `flush()` 写最新、再用这份旧文本覆盖一次。比较视图期间编辑器是否完全不可聚焦决定了这个窗口是否可达——**推断**，未在真窗口确认 | 读码：`src/renderer/src/ManuscriptView.tsx:512-540`（第 2 步 `view.current.document`）、`ManuscriptView.tsx:347-357`（重建编辑器 → 撤销栈丢失）；覆盖窗口为推断 | B | L |
| 7 | 字数：Word 一处数字，全文一致 | **两处不一致**：文稿列表按「去掉空白后的字符数」数（英文按字母），历史面板按「中文按字、西文按词」数。真实 fixture：`zh-proposal` 列表 676 字 / 历史 612 字；`en-paper` 列表 770 字 / 历史 **138** 字（差 5.6 倍） | 实测：`words.mjs`（两行输出即数字）。出处 `src/shared/writing/manuscripts.ts:89-102` 对 `src/main/writing/history/index.ts:521-573`（两套计数器） | B | S |
| 8 | 文件在应用外被改过（Finder 里换了一份、同步盘覆盖）：Word 提示「文件已被其他程序修改」，让你选 | 没有监听、`saveManuscript` 只比 `schemaVersion`，下次自动保存**直接覆盖**外部改动，无提示 | 读码：`src/main/writing/store.ts:315-346`（无 mtime/内容比对），全仓无 `watch` 文稿路径 | B | M |
| 9 | 页面设置：纸张、页边距、页眉页脚、页码起始 | **完全没有**。A4、2.5cm、12pt/1.5 倍行高是常量，没有设置界面也没有对应属性；页眉页脚与页码不进入文档 | 读码：`src/renderer/src/writing/pageLayout.ts:15-33`（`SHEET` 常量），renderer 全局无 `页边距/纸张/页眉/页脚` 字符串 | B | L |
| 10 | 文末的分页符：Word 会多出一张空白页 | 不产生任何分页（`breakAfter && index + 1 < blocks.length` 才排），末尾的 page_break 等于不存在；导出时会不会多一页另说 | 实测：`pages-words-perf.mjs` 第 1 条（`computeBreaks` → `[]`）。出处 `pagination/breaks.ts:139-146` | B | S |
| 11 | 历史版本越多越慢：Word 的版本不拖慢打字 | 每次保存都调 `takeAutoSnapshot` → 先 `listSnapshots()`，而它**解压 .history 里的每一个快照**；40 个版本时 `listSnapshots` 10.9 ms，`takeAutoSnapshot` 29.5 ms（线性外推 200 个版本 ≈ 55 ms / 次保存，且真写版本时 `takeSnapshotNow` 再全量扫一遍） | 实测：`history-cost.mjs`（40 个快照，zh-proposal fixture）。出处 `src/main/writing/history/index.ts:157-166`（`takeAutoSnapshot` 先 `listSnapshots`）、`168-176`（列表逐文件 `readPayload`→gunzip）、`scanSnapshots` 内 `readPayload` 逐文件 gunzip | B | M |
| 12 | 恢复一个版本后，版本列表里能看到「恢复」这件事 | 恢复时写回的那次保存走 `auto`，被 3 分钟节流挡掉，于是列表里**没有**恢复点那一行；读者看到的最新版本可能比屏幕上的文件旧 | 读码：`ManuscriptView.tsx:528-536`（第三次 save 不带 snapshot reason）+ `history/index.ts:136-148`（`shouldSnapshot`） | C | S |
| 13 | — | 面板里 `改写前`（`before-suggestions`）、`导出`（`export`）两种版本名是死代码：`RequestedSnapshotReason` 不含它们，没有任何调用者写这两种快照 | 读码：`src/main/writing/history/index.ts:46-52`（`RequestedSnapshotReason`） 对 `historyGroups.ts:135-146` | C | S |
| 14 | 版本保留：Word 不删 | `auto` 快照 30 天以上每个 ISO 周只留一个、总数上限 200；`manual`/`before-restore` 等永不清理（无上限，但量小） | 读码：`history/index.ts:207-262`（`pruneSnapshots`） | C | S |

## 已核对、行为正确

- 自动保存去抖：一次连打只写一次；写入进行中到来新文本会等前一次写完再写最新一份，不丢（`autosave.mjs` 最后一条，实测）。
- 保存失败会把文本放回队列并给出 `failed` + 消息，重试写同一份文本；两次不同原因的失败**各自**带自己的消息（`autosave.mjs` 第 3 条，实测；`announce` 的去重键是状态名，`change()` 会先把它重置成 `saving`）。
- 关闭文稿页 / 隐藏窗口 / 退出应用都会先 flush（`ManuscriptView.tsx:452-461` 的 `visibilitychange` + `beforeunload`；主进程 `before-quit` 还经 `askRenderer` 拦一次，`src/main/index.ts:1189-1204`）。应用是单窗口（`BrowserWindow.getAllWindows()[0]`），模块级 `live` 只有一个 writer 的假设成立。
- 切换文稿：编辑器按文稿重建，撤销栈、选区不串到另一篇；缩放按 `manuscript:project:folder` 分键并跨重建保留（`nav/zoom.ts:130-160`、`ManuscriptView.tsx:149`）；历史比较视图与 `restored` 在 `open?.key` 变化时清空（`ManuscriptView.tsx:308-314`）。
- 一篇文稿的建议在块被整块删掉后再「全部接受」：不崩溃、不改文档、不留半成品事件（`suggestions.mjs` 第 3 条）。
- 同一段里两条建议（一条替换 + 一条相邻替换）「全部接受」= 一个事务，位置不会错、结果正确（`suggestions.mjs` 第 5 条）。
- 块级改写（段落 → 列表）接受后旧段落被整块删除，`bullet_list` 与原段之间没有多余空段（`blockstep.mjs`，实测）。注：`rewriteLanding.ts:21-26` 的注释仍写着「接受后会留下空块」，与实际不符，属过时注释。
- 建议位置不靠 `anchor` 漂移：位置即标记所在的文本，文档别处增删会随映射搬移；块被删则建议一起消失（同上第 3 条）。
- 接受/拒绝一条或多条各是一个撤销步、且与相邻键入分属不同事件（既有 `tests/writing/suggestionUndo.test.mjs` 覆盖；本次未重复）。
- 分页：空文档无分页；文首分页符让正文从第 2 页开始；高于一页且不可分割的图独占页并溢出；表格按行分页、表头行不孤立（`pages-words-perf.mjs`，实测 `computeBreaks` 的返回值）。
- 快照写入原子（临时文件 + rename）、同内容不重复写、并发写串行、损坏快照在列表里被跳过、路径式 id 被拒（既有 `tests/writing/history.test.mjs` 覆盖）。
- 缩放下限/上限 0.5–4，`clampZoom` 对 NaN 回落 1（`src/renderer/src/zoom.ts:12-45`）。

## 需真窗口确认

1. 关窗 / ⌘Q 时 `beforeunload` 里 `void flush()` 的 IPC 是否真的写完（异步 flush 在渲染进程销毁后可能被打断），以及主进程 `before-quit` 那次 `askRenderer` 与它谁先完成。
2. 「磁盘写失败」在真实界面上的可见性：`failed` 状态是否在切走前被 `manuscriptSave: idle` 覆盖掉、重试按钮是否够得着（本报告只证明了 writer 层会丢文本）。
3. 输入法组合串稿：切换文稿时若有未提交的组合，是否丢字（`composition.ts` 的组合态随编辑器销毁）。
4. 外部改文件：Finder 里替换 `document.json` 后，编辑器是否仍静默覆盖（读码结论，未在真窗口确认提示缺失的实际观感）。
5. 极值缩放（0.5 / 4）下分页 widget 与选区滚动是否稳定（`measure.ts` 要把 transform 除掉，这次没量 DOM）。
6. 末尾分页符是否在 Word/PDF 导出里也消失，还是只在屏幕分页里消失。

## 性能数字（一次，仅记录）

约 300 段 / 20 表 / 20 图（`document.json` 97 KB，23 512 个位置）：**打一个字的事务 + `numberDocument` 0.09 ms**；`numberDocument` 单独 0.05 ms；每击键都跑的 `doc.toJSON()`（`onChange` 的代价）0.14 ms；`nodeFromJSON`（打开文稿）0.33 ms。未测量：保存链路（`validateFile` + 写 JSON + 快照 gunzip），其随版本数增长的部分见发现 11（40 版本 29.5 ms / 次保存）。

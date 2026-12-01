---
name: aside-contracts
description: 旁问写作编辑器的冻结合同清单与改动流程：schema、citations、export types、编辑器 api、样例 fixture。准备改这些接口文件、怀疑自己的改动会波及别人、或不确定某个改动算不算接口变更时读它。
---

# aside-contracts

冻结合同来自 `docs/plan/writing-build.md`「冻结的接口」一节。改动合同必须先 `ask_lead`，即使只是加一个可选字段。

## 冻结清单

| 文件 | 冻的是什么 |
| --- | --- |
| `src/shared/writing/schema/schema.ts` | 文档节点、属性、内容模型（ProseMirror schema） |
| `src/shared/writing/schema/json.ts` | `ManuscriptFile` 磁盘格式、`parseManuscript` / `serializeManuscript` / `validate` 的签名与语义、`SCHEMA_VERSION` |
| `src/shared/writing/schema/numbering.ts` | 编号与交叉引用的产物形状（`numberDocument` 等） |
| `src/shared/writing/citations/index.ts` | `formatCitations` / `FormattedCitation` / `anchorName` / `bibKey` 的签名（函数体可由 cite 重写，签名不动） |
| `src/main/writing/export/types.ts` | `Exporter` / `ExportInput` / `ExportOutput`：导出器与调用方之间的唯一接口 |
| `src/renderer/src/writing/editor/api.ts` | `createWritingEditor` 的选项与返回句柄；壳层与编辑器之间的唯一接口 |

另外，这些样例是共享输入，改结构等于改合同：

- `tests/fixtures/writing/{zh-proposal,en-paper,stress,long}.json`
- `tests/fixtures/writing/references-{zh,en}.json`
- `tests/fixtures/writing/assets/`

## 改之前

1. 先读 `docs/plan/writing-build.md` 的冻结合同一节和当前文件注释；注释里常写着「frozen; changes need the lead's approval」。
2. 用 `ask_lead` 问，一次说清：
   - 哪个文件、哪一行/哪个签名；
   - 为什么非改不可，能不能用不改接口的方式达到同样结果；
   - 谁在消费它（`grep` 出调用方和测试）；
   - 迁移方式（默认值、兼容期、要一起改的文件）。
3. 得到同意后才动；报告里单列一条「合同变更（已获批准）」。

## 什么算合同变化

算：

- 给 `ExportInput` / `ExportOutput` / `ExportOptions` 加字段、改字段含义、改「第一个文件是主文件」的约定。
- 改 `createWritingEditor` 的选项名、句柄方法名、返回时机。
- 改 schema 的节点名、属性名、必填性、`content` 表达式；改 `ManuscriptFile` 的外层字段。
- 改 `formatCitations` / `anchorName` / `bibKey` 的参数、返回结构或编号规则。
- 改共享 fixture 的形状或删掉某个 fixture 里的节点（其他 worker 的测试用它当输入）。

不算（自己定，写进报告）：

- 导出器内部实现：`word/**`、`typst/**`、`text/**` 的私有函数、排版细节、错误文案。
- 不动 `api.ts` 的壳层代码、样式、交互细节、CSS 类名。
- 新增只在你自己的模块内使用的类型/辅助函数；新增你自己的测试文件。

判断方法：`grep -rn "符号名" src tests` 看有没有别人的目录在消费它；`tests/writing/contract.test.mjs` 是合同的可执行守卫，它失败通常意味着你改了合同，而不是测试写错了——不要靠改这个测试来让 CI 变绿。

## 拿不准时

宁可问。`ask_lead` 问题写成二选一：

> 我需要在 `ExportInput` 加 `foo?: string`，只给 word 用，其它导出器忽略。这算合同变更吗？选项：(a) 直接加，我同步写默认值；(b) 先只把值塞进现有字段；(c) 你改合同并同步其他人。

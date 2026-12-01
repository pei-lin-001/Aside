# AI 改写建议的呈现与交互

调研日期：2026-12-01　｜　时间盒：40 分钟（实际含中断，分两轮）

> 证据来源的限制，先说清楚：本轮网络环境里 `web_fetch` 对所有网址都返回 "private address"（本机代理把域名解析到内网段），只能打开搜索工具返回的页面摘录。因此标题为「引自搜索摘录」的引文，是从搜索结果里该页面的摘要中逐字复制的，正文可能还有更多内容没读到；链接指向原页面，但下面的摘录**不代表**已读全文。第二轮起 `web_search` 本身也开始 60 秒超时，故条目数量到此为止。

## 看了哪些项目

| 项目 | 链接 | 读的版本/提交 | 看的是 |
| --- | --- | --- | --- |
| Microsoft 365 Copilot in Word | https://support.microsoft.com/en-us/accessibility/copilot/use-copilot-in-word-with-a-screen-reader | 2026-12-01 搜索摘录 | 改写怎么出、几个候选、按钮是什么 |
| Google Docs + Gemini | https://support.google.com/docs/answer/14206696 | 2026-12-01 搜索摘录（Android 版帮助页） | 单条/全部接受拒绝的交互 |
| Notion AI | https://www.notion.com/releases/2024-07-29 ；https://www.notion.com/help/guides/notion-ai-for-docs | 2026-12-01 搜索摘录 | 建议是全页功能还是 AI 改写专有；AI 改写落在哪 |
| Notion AI（第三方评测） | https://erikchristiansen.net/2024/09/09/this-is-the-way-notion-ai-integration | 2026-12-01 搜索摘录 | 改写结果的 DOM 形态与四个按钮 |
| Grammarly | https://support.grammarly.com/hc/en-us/articles/42141090078861-AI-Rewriter-user-guide | 2026-12-01 搜索摘录 | 逐条接受还是批量 |
| Writefull for Overleaf | https://help.writefull.com/writefull-for-overleaf--user-guide | 2026-12-01 搜索摘录 | 句级接受、track changes 开关 |
| Overleaf track changes | https://docs.overleaf.com/collaborating/track-changes | 2026-12-01 搜索摘录 | 区间选择接受/拒绝 |
| Cursor | https://keyshortcuts.net/cursor-shortcuts ；https://keyboardcontrols.com/shortcuts/software/cursor-editor ；https://forum.cursor.com/t/bring-back-per-change-apply-inline-diff-review-you-re-throwing-away-your-best-ux-advantage/160856 | 2026-12-01 搜索摘录 | 内联 diff 的接受/拒绝与「按 hunk」回退的抱怨 |
| Tiptap Tracked Changes（Pro） | https://github.com/ueberdosis/tiptap-docs/blob/main/src/content/tracked-changes/api-reference/types.mdx | tiptap-docs 当前 master（经 context7 取回，带 GitHub 源链接） | 建议的类型枚举、属性名、findSuggestions |
| Tiptap AI Toolkit | https://github.com/ueberdosis/tiptap-docs/blob/main/src/content/ai/ai-toolkit/client/api-reference/review-options.mdx ；https://github.com/ueberdosis/tiptap-docs/blob/main/src/content/ai/ai-toolkit/client/agents/review-changes/index.mdx | 同上 | reviewOptions 的四种模式、短暂 decoration 与持久修订的取舍 |
| Tiptap Diff Utility | https://github.com/ueberdosis/tiptap-docs/blob/main/src/content/ai/ai-toolkit/client/api-reference/diff-utility.mdx | 同上 | diff 粒度参数与默认值 |
| BlockNote `@blocknote/xl-ai` | https://github.com/TypeCellOS/BlockNote（packages/xl-ai/src/AIExtension.ts、changeset.ts） | deepwiki 索引版本，2026-12-01 | 流式改写怎么落成建议、接受后如何保住 undo |
| prosemirror-changeset | https://github.com/prosemirror/prosemirror-changeset/blob/master/_autodocs/api-reference/changeset.md | master autodocs（经 context7） | 变更集的数据模型 |
| Liveblocks | https://github.com/liveblocks/liveblocks | deepwiki 索引版本 | 有没有内建 track changes（结论：没有） |
| Outline | https://github.com/outline/outline | deepwiki 索引版本 | 是「版本对比 diff」还是「待决定的建议」（结论：前者） |

## 关键结论

### 1. 主流的「AI 改写」在 Word 里是对话框里的候选，不是内联修订标记

> Copilot will generate the rewrite suggestions (usually three) in the Draft with Copilot dialog.（引自搜索摘录）

链接：https://support.microsoft.com/en-us/accessibility/copilot/use-copilot-in-word-with-a-screen-reader

二手评测描述同一流程的按钮：

> Click “Keep it” to accept a suggestion or “Try again” to generate alternative versions with different tones or structures.（引自搜索摘录，二手教程）

链接：https://www.easytweaks.com/rewrite-word-documents-with-copilot

对我们的意思：Word 最成熟的改写入口把「挑一个候选」和「审阅改动」分成了两步——候选在对话框里选，落进正文后才交给 Word 的修订功能。旁问没有「三个候选」这一步的必要（模型一次给一条，读者不满意就再要一条），但**「挑完才落到正文」这一点值得注意**：它意味着读者在落定前看不到正文会变成什么样，也就无从拒绝局部。

### 2. 只有 Google Docs 明确提供「逐条接受 / 逐条拒绝 + 全部」

> To apply a single edit, tap Accept. To apply all changes, tap Accept all. - To reject a single edit, tap Reject. To reject all changes, tap Reject all.（引自搜索摘录）

链接：https://support.google.com/docs/answer/14206696

对我们的意思：这是本轮唯一找到的、官方文档明确写出「单个编辑」与「全部」两级的交互。旁问现在有逐条（气泡、审阅卡片）和「全部接受 / 全部拒绝」（`review.ts` 的 `resolveAll`），与它对等；差别在 Gemini 的粒度是「edit」而不是「一次请求」——一次提示可能产生多个可分别接受的编辑段。

### 3. Notion AI 的改写是内联的「新文在上、旧文划线」，带四个决定

> It shows the AI's rewritten text below the (now crossed-out) original text. Under the prompt menu, the user select the following options: accept, discard, insert below, or try again.（引自搜索摘录，二手评测）

链接：https://erikchristiansen.net/2024/09/09/this-is-the-way-notion-ai-integration

官方 help 只说入口，不说形态：

> To improve existing content, highlight the text and select `Edit with AI`.（引自搜索摘录）

链接：https://www.notion.com/help/guides/notion-ai-for-docs

注意 Notion 另有一个**人类**的「suggested edits」功能，容易和 AI 改写混为一谈：

> Now any collaborator can make suggestions, and you or a teammate can quickly accept or reject.（引自搜索摘录）

链接：https://www.notion.com/releases/2024-07-29

对我们的意思：形态与我们一致（新文与旧文同时可见、逐条决定），但 Notion 多一个 `insert below`——不替换、并列保留。这是个便宜且好用的第三选择，值得考虑（见「对我们的影响」）。

### 4. Grammarly 明确不做「全文一键接受」，理由是怕改坏排版

> The AI Rewriter agent will suggest several options, which you can either accept or dismiss.（引自搜索摘录）

链接：https://support.grammarly.com/hc/en-us/articles/42141090078861-AI-Rewriter-user-guide

二手教程对批量按钮的说明：

> Grammarly does not have a single universal accept all button for the entire document.（引自搜索摘录，二手视频教程）

链接：https://www.youtube.com/watch?v=ksLaElKfs8

对我们的意思：Grammarly 的取舍是「逐条才安全」。旁问已经有「全部接受」，风险不在于有，而在于**它是不是默认路径**；建议保留但在视觉上降级（我们当前就在审阅面板头部，位置合适）。

### 5. 学术写作工具把「句」当成接受单位

Writefull（Overleaf 插件）：

> You can accept or reject each suggestion by clicking on the yellow highlighted bit within the sentence on the card, or use the `Accept` or `Reject` button if you want to accept or dismiss all suggestions in a given sentence.（引自搜索摘录）

> Click the strike-through S (~~S~~) at the bottom of the card to show or hide track changes, making Writefull's language edits, paraphrases, rewrites, or other suggestions easier to read.（引自搜索摘录）

链接：https://help.writefull.com/writefull-for-overleaf--user-guide

Overleaf 自己的修订则按选区决定：

> Select the section of text containing the set of tracked changes you want to accept or reject. To accept or reject all tracked changes, select the entire document text using `ctrl+A` (Windows) or `cmd+A` (Mac).（引自搜索摘录）

链接：https://docs.overleaf.com/collaborating/track-changes

对我们的意思：两条正交的可借之处——(a) 接受单位是**句**，而一条提示产生的多个句级建议要能分别决定；(b) 「按选区接受」是个不需要新数据结构的能力：选区里没有别的东西时，等于「接受这些建议」。另外 Writefull 把 track changes 做成**可开关的显示**（关掉就看干净文本），我们目前没有这个显示开关。

### 6. Cursor 的内联 diff：整块接受/拒绝 + 逐 hunk 导航，而「不能按块接受」被用户当成倒退

> Select the code you want to change, then press Ctrl+K (Cmd+K on Mac) to open the inline AI edit bar. ... Cursor will rewrite the selection and show a diff for you to accept or reject.（引自搜索摘录，二手快捷键站）

> Accept AI Diff (Save Changes) | Ctrl + Enter ；Reject AI Diff | Ctrl + Backspace（引自搜索摘录，二手快捷键站）

链接：https://keyshortcuts.net/cursor-shortcuts ；https://keyboardcontrols.com/shortcuts/software/cursor-editor

用户对「失去逐块接受」的抱怨（官方论坛，用户原话）：

> a simple Apply (or Accept) control for each change / each location. I could review this feature's edits, accept what I wanted, and reject what I didn't — file by file, chunk by chunk.（引自搜索摘录）

链接：https://forum.cursor.com/t/bring-back-per-change-apply-inline-diff-review-you-re-throwing-away-your-best-ux-advantage/160856

对我们的意思：一个产品把粒度从「chunk」放大到「session」后被用户明确反对，是本章最直接的一条负面证据——**粒度放大省的是实现成本，付的是信任成本**。旁问若把一次改写合并成一条建议，会重演这个抱怨。

### 7. Tiptap 把「短暂建议」和「持久修订」当成两种模式，并给 AI 提供了四种

> Use the **Tracked Changes** extension to render the review UI. Changes persist as part of the document and are visible to other users.

> **AI Toolkit suggestions**: a decoration-based UI that's ephemeral and only visible to the current user of the document.（引自搜索摘录）

链接：https://github.com/ueberdosis/tiptap-docs/blob/main/src/content/ai/ai-toolkit/client/agents/review-changes/index.mdx

`reviewOptions.mode` 的四种取值，原文逐条：

> `'disabled'`: No review UI is displayed.
> `'review'`: Changes are applied first, then a review UI allows the user to undo them.
> `'preview'`: A preview UI is displayed before applying changes, allowing acceptance or rejection.
> `'trackedChanges'`: AI-generated changes are encoded as tracked changes using the Tracked Changes extension.（引自搜索摘录）

链接：https://github.com/ueberdosis/tiptap-docs/blob/main/src/content/ai/ai-toolkit/client/api-reference/review-options.mdx

对我们的意思：这是本轮**最有用的一条结构判断**——「建议是不是文档的一部分」和「建议对谁可见」是两个独立选择。旁问的语义（模型建议必须以修订标记写进文档、能被 Word 互转、能被别人看到）对应 `trackedChanges`，正好是四者里语义最重、也最需要 undo 设计的那一个（见结论 9）。

### 8. Tiptap 的修订建议存在**节点属性**里，类型枚举比我们多得多

> `data-suggestion-id` → `suggestionId`；`data-suggestion-type` → `suggestionType`；`data-suggestion-user` → `suggestionUserId`；`data-suggestion-created` → `suggestionCreatedAt`（引自搜索摘录）

链接：https://github.com/ueberdosis/tiptap-docs/blob/main/src/content/tracked-changes/api-reference/utilities.mdx

类型集合：

> `SUGGESTION_TYPES` provides constants for add, delete, replaceDeletion, replaceInsertion, markChange, attributeChange, sink, lift, blockSplit, and split.（引自搜索摘录）

链接：https://github.com/ueberdosis/tiptap-docs/blob/main/src/content/tracked-changes/api-reference/types.mdx

接受时的行为：

> For insertions, the suggestion mark is removed and text is kept. For deletions, the marked text is removed. For replacements, the old text is removed and the new text is kept.（引自搜索摘录）

链接：https://github.com/ueberdosis/tiptap-docs/blob/main/src/content/tracked-changes/api-reference/commands.mdx

对我们的意思：我们的 `suggestion_insert` / `suggestion_delete` 是 mark（`schema.ts:415`、`:425`），Tiptap 用节点属性，二者都能被导出器读到，但 mark 方案天然无法表达 `markChange`（把「加粗」本身当成建议）和结构变更（`sink`/`lift`/`blockSplit`）。**我们不需要这些**——旁问的改写只改文字。这是个「不用学」的结论，但要写下来，免得以后有人以为我们缺功能。

### 9. BlockNote 的流式改写：不要把「还没流到的文本」当成删除，接受后要让 undo 跳过中间态

流式期间的差集处理（代码注释原文）：

> // we need to add back the content that was removed at the end of the block.
> // because maybe this content will not actually be removed by the LLM, but instead,
> // it simply hasn't been streamed in yet.

接受时保住 undo 的手法（代码注释原文）：

> // But we want the undo history to skip all of the intermediate states and go straight from `C` to `A`

两段都出自 `packages/xl-ai/src/AIExtension.ts` 与 `packages/xl-ai/src/changeset.ts`，经 deepwiki 取回：https://deepwiki.com/search/768f1bb4-c4b0-4cbe-821f-c206544a5dd8

对我们的意思：两件事。(a) 如果改写是流式的，任何「前 N 个字符 vs 原文」的差集都会把未到达的尾巴判为删除——必须显式豁免。(b) 「接受」应该是一步 undo 就回到改写前，而不是把 3 个中间 tr 都塞进历史。我们 `resolveSuggestion` 每次调用产生一个新 tr（`commands.ts:135`），这一段需要单独核对。

### 10. 差集粒度是可调参数，而且默认值就是为了「读得动」而选的

> `changeMergeDistance?` (`number | null`): Minimum length for an unchanged range to be considered significant. Unchanged ranges shorter than this value will be absorbed into adjacent changes, merging them into a single change. ... Default: `10`

> `simplifyChanges?` (`boolean`): Whether to simplify the changes so that if there are multiple changes in the same word, they are merged into one change. ... Default: `true`

> `mode?` (`'smart' | 'inline' | 'block'`): ... `'smart'` (default) balances block-level and inline-level output for readable review suggestions.（引自搜索摘录）

链接：https://github.com/ueberdosis/tiptap-docs/blob/main/src/content/ai/ai-toolkit/client/api-reference/diff-utility.mdx

对我们的意思：成熟实现都没有把「纯词级 diff」直接给人看，而是**把相邻小改动合并到「读得动」为止**（默认把短于 10 个字符的未变片段吸进相邻改动）。这正面回答了「词级还是整段」：原始词级 diff 不适合直接审阅，需要合并。

### 11. 变更集的正统做法：区间 + 每步的元数据

> Adds new steps to the change set, computing a new change set that includes the changes described by the provided step maps and metadata.

> `set = set.addSteps(tr.doc, tr.mapping.maps, {user: "alice", at: Date.now()})`（引自搜索摘录）

链接：https://github.com/prosemirror/prosemirror-changeset/blob/master/_autodocs/api-reference/changeset.md

对我们的意思：`prosemirror-changeset` 的模型（区间 + 附带数据 + 自动最小化）正是我们「按 id 分组、按 id 决定」的通用版本。我们的做法更简单，因为建议次数少、有明确生命周期；**不建议**为改写引入 changeset——它解决的是「很多小步连续变化的合并与追踪」，与本任务是两个问题。

### 12. 反面样本：协作编辑器不一定有「待决定的建议」

Liveblocks 的编辑器集成有评论和 AI 生成，但 deepwiki 的检索结论是：

> comments and AI-generated editor content are supported, but a built-in tracked-suggestion mode with explicit accept/reject is not evidenced.

https://deepwiki.com/search/ca52e633-a68b-4f4b-86d9-73a220b0eb06

Outline 只有版本对比：

> Outline's available change review in the provided code is revision comparison, not a tracked-changes workflow

https://deepwiki.com/search/4a730f34-3c2a-4312-89cb-72b446b23f95

对我们的意思：说明「AI 改写 = 建议」不是行业默认，很多产品选择了「直接改 + 可撤销」。旁问选建议模式，与 Word/Notion/Writefull 一路，而**撤销体验必须因此补齐**（因为读者放弃了「直接改」换来的简单 undo）。

## 许可证

以仓库里的 LICENSE / package.json 原文为准；未读到原文的一律写「未核实」。

| 项目 | 许可证 | 能否借鉴代码 | 依据 |
| --- | --- | --- | --- |
| ProseMirror（prosemirror-changeset 等） | MIT（未核实：未读 `LICENSE` 原文） | 可以（按 MIT 推定，需核原文） | 未读 LICENSE；MIT 是 ProseMirror 全系惯例 |
| Tiptap 核心（`@tiptap/*`） | MIT | 可以 | context7 摘录 README：「the repository's Tiptap Editor is MIT-licensed」 |
| Tiptap Tracked Changes（`@tiptap-pro/extension-tracked-changes`） | 未公开源码，商业授权（Pro） | 不可以 | 官方 Callout：「Tracked Changes is a separate Tiptap product from the AI Toolkit, sold separately.」 |
| Tiptap AI Toolkit | 商业授权（Pro/Cloud） | 不可以 | 官方文档：「A Tiptap account is required to access Pro extensions. ... You install them from Tiptap's private NPM registry」 |
| BlockNote `@blocknote/xl-ai` | `GPL-3.0 OR PROPRIETARY` | 不可以 | `packages/xl-ai/package.json` 原文：`"license": "GPL-3.0 OR PROPRIETARY",` |
| BlockNote 核心 | 未核实 | 未核实 | 未读 LICENSE 原文 |
| Liveblocks | 未核实 | 未核实 | 未读 LICENSE 原文 |
| Outline | 未核实 | 未核实 | 未读 LICENSE 原文 |

规则复述：MIT / BSD / Apache-2.0 / ISC 可以借鉴代码（Apache-2.0 保留 NOTICE 与版权声明）；GPL / AGPL / CPAL 不可以；许可证不明或双许可按「不可以」处理。**BlockNote 的 xl-ai 是双许可，按规则写「不可以」**——它的流式建议与 undo 技巧只能读思路、照着重写，不能复制代码。Tiptap 的 Pro 包同理，且源码根本不在公开仓库里。

## 对我们的影响

### 粒度

- **建议：句级成条，词级成段。** 一条提示改一段话时，模型返回的是整段新文本；写入文档时按句子边界切成若干条 `suggestion_*`（共享一次请求的批号，各自有 id），这样「逐条接受」才有意义。反面证据：Cursor 用户明确要求「per change / per location」而不是整块（结论 6）；正面证据：Writefull 以句为单位接受（结论 5）。
- **不要直接给人看原始词级 diff。** 如果最终决定在客户端做 diff，必须带合并参数（Tiptap 的 `changeMergeDistance` 默认 10、`simplifyChanges` 默认 true，结论 10）。整段替换一条建议，与「审阅负担」相悖。
- 我们的 `suggestReplacement` 现在**一个 id 包一次替换**（`commands.ts:203`），并且已经拒绝了跨段落的范围（`$from.parent !== $to.parent` → null）。这个约束在句级方案下依然成立，不用动。

### 呈现

- 保留现状（内联 `ins`/`del` + 页边气泡 + 审阅列表），这是 Word / Notion 共同形态，且我们和 Word 修订可互转，没有理由换。
- **值得加一个「显示干净文本」开关**（Writefull 的 `~~S~~`，结论 5）：学术写作时读者需要读成稿效果，而不是一直看划线。
- **值得考虑 Notion 的 `insert below`**（结论 3）：不替换、并列保留，作为第三种决定。成本低（拒绝插入 + 保留删除，或反之），但要先确认 `PendingSuggestion` 表达得下。这条**改的是交互不是接口**，可以后做。

### 交互与 undo

- 「全部接受 / 全部拒绝」保留但要确认它是**二级**动作（Grammarly 干脆没有，结论 4）。
- **一次模型改写的落定必须是一步 undo。** BlockNote 为此重建文档历史（结论 9）。我们这一块**没有验证**：`resolveSuggestion` 每次产生新 tr，连续接受 N 条会产生 N 步历史，`Cmd+Z` 要按 N 次。这是本章最该先修的一条。
- 若要支持流式改写，先读结论 9 的第一段注释：**未流到的尾部不是删除**。我们目前的 `suggestReplacement` 是一次性整段写入，没有这个问题；一旦改成流式就会立刻踩到。

### 设计要不要改

**小改。** 不动冻结合同：`schema.ts` 的 mark、`json.ts` 的磁盘格式、`api.ts` 的 `suggest(from, to, text)` 签名都够用——句级拆分可以在 `commands.ts` 内部先对一个范围连续调用 `suggestReplacement`（或加一个同签名的批处理辅助函数），每条自带 id，接受/拒绝沿用现有的 `resolveSuggestion`。需要新增的是**显示开关**和**undo 合并**，两者都在编辑器壳层，不碰合同。

### 要避的坑

1. **把一次改写做成一条巨大建议**——Cursor 的倒退案例（结论 6）。
2. **流式时把未到达的尾部当删除**——BlockNote 的注释就是为了这个（结论 9）。
3. **接受 N 条要按 N 次撤销**——同上。
4. **直接展示词级 diff 不合并**——Tiptap 的默认参数说明这不可读（结论 10）。
5. **照抄 Tiptap/BlockNote 的代码**——前者是商业包、后者是 GPL/双许可（许可证表）。只能读思路。
6. **以为「协作编辑器都会做建议」**——Liveblocks、Outline 都不做（结论 12），我们是在做更难的那条路，别按简单路径排期。

### 把握多大

**中。**
- 开源实现部分：读了带代码引用的实现级细节（BlockNote 注释原文、Tiptap 参数默认值、属性名），把握高。
- 产品 UX 部分：**只有搜索摘录，没有一篇官方文档全文**（`web_fetch` 全站不可用），Word 与 Cursor 的形态描述主要来自二手教程，把握低到中。
- 能把把握提到「高」的一条证据：拿到 Microsoft 365 与 Google Docs 官方帮助页的正文（尤其是「Accept all / Reject all」在桌面端是否同样存在），以及 Cursor 官方文档对 inline diff 逐 hunk 接受的描述。

## 没查到的

- **`web_fetch` 完全不可用**（代理把所有域名解析到内网段）；第二轮起 `web_search` 也开始 60 秒超时。所有「引自搜索摘录」的引文只覆盖该页面在搜索结果里的摘要片段，正文未读。
- **Word Copilot 落进正文后是不是变成 Track Changes**：二手资料互相矛盾（有说"通常用修订模式"，有说"Keep it 直接替换"），未核实。
- **Google Docs 桌面版是否也有 Accept all / Reject all**：只读到 Android 版帮助页，未核实。
- **Cursor 官方文档**对 inline diff（逐 hunk 接受、`Cmd+Enter` 语义）的原文：未读到，只有二手快捷键站与论坛。
- **diff 粒度的人因研究**：没有找到任何公开的用户研究或论文比较「整段 / 句 / 词」对审阅负担的影响；Tiptap 的默认值看起来是经验值而非实验结论。这一条建议在文档里不要写成「研究表明」。
- **Notion AI 改写是否会写进 Notion 的 suggested edits 系统**（即 AI 改写与人类建议是否共用同一套标记）：未核实，两条功能在官方叙述里是分开的。
- **需要负责人拍板**：句级拆分后，一次提示产生的 N 条建议在「全部拒绝」时是否算一次 undo 还是 N 次；以及是否引入 `insert below` 作为第三种决定。

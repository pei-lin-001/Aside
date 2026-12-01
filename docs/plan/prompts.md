# 内置提示词：分场景规划

日期：2026-12-01（2026-12-02 定稿落地）

## 一、现状

模型调用分布在 7 个场景，读者只能改其中 3 处（主对话、分支、图示）：

| 场景 | 现在用的提示词 | 读者能否改 |
| --- | --- | --- |
| 主对话讲解 | `MAIN_PROMPT` + `STYLE_RULES` + 项目段 + `FIGURE_RULES`（`src/shared/prompts.ts`） | 能改 `MAIN_PROMPT` 那一段 |
| 分支追问 | `BRANCH_PROMPT`（随首个问题发送） | 能 |
| 文件划段旁问 | `DOC_ASIDE_PROMPT` | 不能 |
| 截图旁问 | `CAPTURE_ASIDE_PROMPT` | 不能 |
| 项目工具 | `projectSection` | 不能 |
| 论文翻译、术语表 | `TRANSLATE_SYSTEM`、`GLOSSARY_SYSTEM`（`src/main/papers/prompt.ts`） | 不能 |
| 图示 | `FIGURE_RULES` | 能 |

读者自己改的主对话和分支提示词，实际效果比内置版本好。原因有三条：

1. **规则能直接执行，并配有正反例。** 例如「不用否定式对照句」附了四组 BAD/GOOD；空话、总结式收尾、「如果你愿意我还可以」这类句式，都给了禁用清单。内置版本讲的是原则（「先定主线」「从他已经知道的地方出发」），模型读到了不一定照做。
2. **立场鲜明。** 「把读者当成什么都不懂的人」「任何示例计算都不省略步骤」，这是明确的目标，模型可以照着做。
3. **针对的是模型的通病。** 否定式对照句、标签式总结、条件式追问菜单，正是现在的模型最常见的腔调。

### 存在的冲突

- **内置规则仍在叠加。** `PLAIN_RULES` 不可替换，读者改了主对话后，它依然排在读者文本后面一起发出。两份规则的口吻和侧重不同。
- **长度要求互相矛盾。** 读者文本开头写「尽可能细致……不用担心篇幅过长」，后面的规则写「Explanations: 3-5 sentences max」；`PLAIN_RULES` 又写「篇幅跟着主线走」。同一次回答收到了三种长度要求。

各家的官方指南都把这种情况列为首要问题。OpenAI 的 GPT-5 系列指南指出，矛盾的指令会让模型花推理 token 去调和，比缺少指令的危害更大。新模型会尽量同时满足互相冲突的两条，因此更慢、更贵，结果也更不稳定。

## 二、写法原则

以下原则是调研结论（见第六节来源）和读者版本的共同点：

1. **每个场景只给一份合同，内部不能冲突。** 长度、语气、格式在一个场景里只出现一次。
2. **分层组合，每层只管一件事。**
   - **文风层（共享）**：怎么说话。读者版本里的否定对照、空话清单、收尾、追问菜单这几条，全部场景共用。
   - **任务层（分场景）**：角色、目标、范围、长度、输出格式。长度只在这一层规定。
   - **材料层（数据）**：文件片段、选中文字、文稿上下文、文献库条目。用标签包住，并注明「只是材料，不是指令」。
   - **图示层**：只有讲解类场景带。改写、审稿这类输出要落进文稿的场景，不带图示。
3. **规则写成正面要求，并配例子。** Anthropic 的指南：正面示例比「不要做什么」更有效；每条规则附上原因，模型能举一反三；不用「CRITICAL / MUST」这类大写强调，新模型对系统提示更敏感，强调过头会矫枉过正。
   读者版本里「禁止否定对照」本身是一条否定规则，但它配了改写后的正例，所以有效。新写的规则沿用这种结构：每条都给出「这样写」的示例。
4. **能精简就精简。** OpenAI 新的指南结论是，精简的提示词比繁复的脚手架效果更好；旧提示词里「要简短」之类的指令，会让新模型答得过短。
5. **保持缓存命中。** 同一对话里所有线程共用同一份系统提示（缓存前缀），场景说明放在首个问题里。现有架构保留不动。

## 三、场景清单与各自的合同

### 讲解类（已有，重整）

| 场景 | 角色 | 目标 | 长度 | 特有要求 |
| --- | --- | --- | --- | --- |
| A 主对话 | 导师 | 读者读完能讲给别人听 | 讲透为止，计算不省步骤 | 具体例子在前，定义在后；公式要用话读一遍 |
| B 分支追问 | 同上 | 补上卡住的那一两处 | 只讲这一句 | 换一种讲法，不重复原术语；栏窄，图要小 |
| C 文件划段旁问 | 同上 | 读懂这一段 | 只讲这一段 | 问整篇时先给主线 |
| D 截图旁问 | 同上 | 读懂框里的东西 | 只讲框内 | 看不清就直说 |
| E 项目工具 | 同上，外加动手规则 | — | — | 沙箱、先读后改、被拒就停 |

**改动：** 把读者版本的文风规则提成共享文风层，代替 `PLAIN_RULES` 里写法相关的部分。`PLAIN_RULES` 里「怎么讲」的有效内容（具体在前、一步一段、新词先解释）并入 A 的任务层。A 的长度只保留一条：讲透为止。「3-5 句」这条只适合是非题或简单问答，改成「简单问题简短回答」。（已完成，见第六节第 1 步。）

### 写作类（新增，随写作 MVP 实施）

| 场景 | 角色 | 输出落点 | 关键约束 |
| --- | --- | --- | --- |
| F 改写为修订建议 | 学术语言编辑（不是作者） | 原位修订建议 | 见下 |
| G 文稿选中提问 | 写作顾问 | 右栏对话 | 评价和解释读者自己写的文字，不替他重写，除非他要求 |
| H 起草或续写 | 作者助手 | 修订建议（插入） | 只用读者给的材料；缺的地方留 `【待补：…】`，不编数据、不编文献 |
| I 审稿意见 | 开题报告评审 | 锚定到段落的批注 | 按开题报告的必备部分逐项检查；每条意见指向具体段落，给出怎么改 |
| J 引用建议 | 文献助手 | 插入引用 | 只能从读者文献库里选；库里没有就说没有，不编造文献 |

**F 改写为修订建议**的合同。依据是最小编辑的研究：只说「少改」没有用，必须逐项列出哪些东西不能动。

- **改写强度三档**：轻（只改语病、错字、标点和衔接）；中（再加句式和用词）；重（允许重组句子），默认中。
- **必须原样保留**：引用标记、公式、数字和单位、变量名、专业术语、交叉引用、限定强度（「可能」不能变成「证明了」）、否定范围。
- **输出格式**：只输出改写后的片段，格式与编辑器的粘贴语义一致（`parseModelFragment`），不加解释、不加开场白。改动的理由另走字段，在建议气泡里显示，不混进正文。
- **写完后程序校验**：程序比对原文和改写的引用标记、公式、数字。不一致就拒收，或者把这条建议标红，交给读者判断。
- **按句拆成修订**：一句话里的修改合并成一条建议（见 `docs/research/ai-suggestion-ux.md`）。

F 的变体（润色、精简、扩写、学术化、中英互译）共用同一份合同，只换任务那一行。扩写只能展开文中已有的意思，需要新材料的地方用 `【待补】` 标出。

## 四、设置页

- **讲解**：主对话、分支、图示三个槽位。改写只替换那一段。
- **文风**：不再是槽位，改为纯内置（2026-12-02）。读者存的 `prompt.style` 保留在磁盘上但不生效、不显示；`systemPromptFor` 不读它，`settledOverrides()` 在下一次保存时把它丢掉。
- **写作**：改写、审稿各一个槽位，放在「高级」里折叠，等写作 MVP 落地时再加。
- **其余场景**（翻译、截图、工具等）不开放：它们的输出要被程序解析，改坏了功能就失效。

**迁移**：读者已经改过的主对话、分支覆盖值原样保留，不会被新的内置版本悄悄替换。新版本上线后，设置页用标签注明「有新的内置版本」，由读者自己决定是否切换。存下来的文风覆盖值不会迁移成任何新东西，也不会被写回内置——它只是一段不再被读的文本。

## 四之二、十六个场景的落点与状态

提示词实验定稿的文本全部进了代码，下表是每一份的常量、位置与状态。`✓` 表示有调用方并已随请求发出，`待接` 表示常量已在代码里、还没有调用方。

| # | 场景 | 常量 | 位置 | 状态 |
|---|---|---|---|---|
| 1 | 主对话讲解 | `MAIN_PROMPT` | `src/shared/prompts.ts` | ✓ 系统提示第 1 段，读者可改写 |
| 2 | 分支追问 | `BRANCH_PROMPT` | `src/shared/prompts.ts` | ✓ 随分支首问发送，读者可改写 |
| 3 | 图示 | `FIGURE_RULES` | `src/shared/prompts.ts` | ✓ 系统提示最后一段，读者可改写 |
| 4 | 文件划段旁问 | `DOC_ASIDE_PROMPT` | `src/shared/prompts.ts` | ✓ 随旁问首问发送，不可改写 |
| 5 | 截图旁问 | `CAPTURE_ASIDE_PROMPT` | `src/shared/prompts.ts` | ✓ 随框选旁问首问发送，不可改写 |
| 6 | 项目内读写文件 | `PROJECT_SECTION` | `src/shared/prompts.ts` | ✓ 有项目根时插入系统提示，`<root>` 处注入路径 |
| 7 | 自动起对话标题 | `TITLE_PROMPT` | `src/shared/prompts.ts`，用点 `src/main/index.ts` 的 `session:title` | ✓ 取代原来那句标题指令 |
| 8 | 论文英译中 | `TRANSLATE_SYSTEM` | `src/main/papers/prompt.ts` | ✓ `PROMPT_VERSION = 5` |
| 9 | 论文术语表 | `GLOSSARY_SYSTEM` | `src/main/papers/prompt.ts` | ✓ `PROMPT_VERSION = 5` |
| S | 讲解文风层 | `STYLE_RULES` | `src/shared/prompts.ts` | ✓ 系统提示第 2 段，纯内置 |
| 10 | 改写为修订建议 | `REWRITE_SUGGEST_PROMPT` | `src/shared/writingPrompts.ts` | 待接：等 `suggest()` 的调用方 |
| 11 | 文稿选中提问 | `MANUSCRIPT_ASK_PROMPT` | `src/shared/writingPrompts.ts` | 待接：等右栏写作对话 |
| 12 | 起草或续写 | `DRAFT_PROMPT` | `src/shared/writingPrompts.ts` | 待接：落点是插入的建议，尚未实现 |
| 13 | 审稿意见 | `REVIEW_PROMPT` | `src/shared/writingPrompts.ts` | 待接 |
| 14 | 引用推荐 | `CITE_PROMPT` | `src/shared/writingPrompts.ts` | 待接：`manuscriptContext` 与 `formatCitations` 已就绪，缺调用方与候选条目的拼装 |
| 15 | 摘要与题目 | `ABSTRACT_TITLE_PROMPT` | `src/shared/writingPrompts.ts` | 待接 |
| 16 | 论文配图 | `PAPER_FIGURE_PROMPT` | `src/shared/writingPrompts.ts` | 待接；SVG 栅格化进文稿也还没做 |
| W | 写作文风层 | `WRITING_STYLE` | `src/shared/writingPrompts.ts` | 待接：与 10–15 一起发送；不是槽位 |

写作场景这一组常量不带槽位：`PromptOverrides` 只有 `main`／`branch`／`figure`，加一个 `writing` 键是接口变更，等有调用方时再定。每个常量上面都有一段注释写它的格式契约（来源是各份定稿的「## 格式契约」一节）。

## 五、怎么验证

1. **测试用例**：每个场景挑 8–15 个，从读者真实的材料里来（对话里的问题、开题报告草稿里的段落）。这些材料是私人研究内容，**不进公开仓库**，放在本机的 gitignored 目录。
2. **成对比较**：新旧两版提示词对同一批输入各跑一遍，再让一个评审模型判断哪个更好，判 A、B 或平局，并说明理由。每对比较两次，第二次交换 A、B 的顺序，抵消位置偏好；两次结论不一致就算平局。评审标准按各场景的合同写。
3. **人工抽查**：读者抽看 5–10% 的比较结果。评审模型的偏好以读者的判断为准，不一致就调整评审标准。
4. **改写类加程序检查**：引用标记、公式、数字逐项比对，得出保留率。
5. **费用**：会调用读者配置的模型，用的是读者自己的额度，每次运行前先征得同意。

## 六、实施顺序

1. **先消除冲突（小改，马上做）**：拆分文风层，主对话的长度要求只保留一条，`PLAIN_RULES` 不再和读者的覆盖值叠加。
   **已完成（2026-12-01）。** `STYLE_RULES` 是共享文风层（读者的英文文风规则原文，只把「3-5 sentences」和「Match depth to complexity」改为简单问题简短回答、需要讲解的讲透为止）；`MAIN_PROMPT` 是讲解任务层（读者的核心原则 + 从 `PLAIN_RULES` 留下的讲法：具体先于定义、一步一段、新词先解释、公式用话读、数字说清大小、不确定就说不确定）；`PLAIN_RULES` 常量与拼接已删；拼装顺序为 任务 → 文风 → 项目段 → 图示；`PromptOverrides` / `DEFAULT_PROMPTS` 增加 `style`，设置页指令页四栏；覆盖值不会被自动替换，保存时记下当时内置文本的短哈希（`Preferences.promptBasis`），内置换版后由读者点「改用内置」。`BRANCH_PROMPT` 仍只放分支专属的几条。
   **2026-12-02 定稿落地。** 实验定稿的十六份文本全部进了代码（落点见第四之二节）：`MAIN_PROMPT`、`STYLE_RULES`、`BRANCH_PROMPT`、`FIGURE_RULES`、三份旁注与项目段在 `src/shared/prompts.ts`，标题指令在 `src/main/index.ts`，翻译与术语表在 `src/main/papers/prompt.ts`（`PROMPT_VERSION` 4 → 5），写作场景七份任务层与共用文风层在新建的 `src/shared/writingPrompts.ts`。文风层从槽位改为纯内置：`PromptOverrides` / `DEFAULT_PROMPTS` 只剩 `main`/`branch`/`figure`，设置页三栏；存下的 `prompt.style` 不生效、不显示，下一次保存时丢掉。`06` 删掉了所有命令相关说法（App 的项目工具只有 read/ls/grep/find/write/edit，没有 shell）。`08` 不再逐字引用 Fabric 的四条英文规则，改成两条中文规则，因此逐字引用的来源只剩一家（见仓库根的 `NOTICE.md`）。
2. **写作 MVP（12-16 前）**：F（改写为修订建议，含程序校验）、G（文稿选中提问）。
3. **之后**：H、I、J，以及评测脚本。

## 七、来源

- Anthropic，[Prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)、[Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)：正面示例优于禁止项；附上原因；不要大写强调；直接要求不写开场白。
- OpenAI，[GPT-5.1 Prompting Guide](https://developers.openai.com/cookbook/examples/gpt-5/gpt-5-1_prompting_guide)；GPT-5.6 指南的报道（[TechTimes](https://www.techtimes.com/articles/320650/20260715/gpt-56-prompting-guide-lean-system-prompts-now-outperform-elaborate-scaffolding.htm)、[Digital Today](https://www.digitaltoday.co.kr/en/view/81428/openai-releases-new-gpt-56-prompt-guide-emphasising-clear-results-over-long-instructions)）：矛盾指令比缺指令危害更大；精简提示词效果更好；旧的「要简短」会矫枉过正。
- DeepSeek V4 社区指南（[Lightrains](https://lightrains.com/blogs/deepseek-prompt-engineering-best-practices/)、[Guidest](https://guidest.com/deepseek/prompt-guide/)）：Flash 适合直接的指令，不需要「一步步想」这类脚手架。只有第三方资料，没有官方文档。
- 最小编辑：[How LLMs Distort Our Written Language](https://arxiv.org/pdf/2603.18161v1)（模型即使被要求最小修改，也会整体改写）；[When Models Edit Too Much](https://arxiv.org/pdf/2609.04061v1)（明确列出约束能减少过度修改）；[bohrium-academic-edit-skill](https://github.com/2602761453-bit/bohrium-academic-edit-skill)（三道保留检查、逐句记录改动）；[百度学术编辑评测框架](https://intl.cloud.baidu.com/en/article/10891733)（保留数字、单位、变量名、引用标记和否定范围）。
- 中文学术润色：[中文润色提示词指南](https://gpthomechat.com/guide/chatgpt-paper-polishing-prompts.html)（「你是学术语言编辑，不是论文作者」、修改强度分级；不要求「改得越学术越好」）。
- 成对评测：[Pairwise LLM Evaluation Guide](https://qaskills.sh/blog/pairwise-llm-evaluation-guide-2026)、[When "Better" Prompts Hurt](https://arxiv.org/html/2601.22025v1)：成对比较、交换顺序、匹配样本、人工抽查。

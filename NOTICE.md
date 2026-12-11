# NOTICE

旁问（Study-Chat）内置提示词中**逐字引用**了下列开源作品的原文。每节写明：仓库、文件、许可证、署名文字，以及引用到的原文用在哪一份提示词里。

只借了结构、规则和思路而没有复制句子的来源**不在**本文里（「改编自」「思路来自」另行记在各份提示词的「来源与改编」一节，不构成署名义务）。CC BY-NC 的来源没有引用原文，也不在本文里。

本文只列一处：`11-manuscript-ask`。这一处把原句放进了提示词正文；其余场景的措辞是自己写的。

（`10-rewrite-suggest` 曾逐字引用 dengzhe-hou/Research-Writing-Prompts 的两句。该仓库自述其 §3.1 改编自 Leey21/awesome-ai-research-writing，而后者没有 LICENSE，原句的权利可能属于 Leey21，故这两句已改写成本项目自己的措辞，不再是逐字引用，也不再列入本文。）

---

## 1. Apprenticew/academic-writing

- 仓库：https://github.com/Apprenticew/academic-writing
- 文件：`SKILL.md`
- 许可证：MIT
- 版权行：`Copyright (c) 2026 Honghan Wang`
- 署名文字：Includes text from the academic-writing skill by Honghan Wang (https://github.com/Apprenticew/academic-writing), MIT License.

| 原文 | 用在哪 |
| --- | --- |
| `先确定具体问题，再动笔。` | `MANUSCRIPT_ASK_PROMPT`（`src/shared/writingPrompts.ts`） |
| `无法明确判断改后更好时，保留原文。` | `MANUSCRIPT_ASK_PROMPT`（`src/shared/writingPrompts.ts`） |
| `研究事实以提供的稿件及支持材料为依据，不编造数据、文献或研究结果。` | `MANUSCRIPT_ASK_PROMPT`（`src/shared/writingPrompts.ts`） |
| `撤回没有明确收益的改写。` | `MANUSCRIPT_ASK_PROMPT`（`src/shared/writingPrompts.ts`） |

---

## 代码移植

下列开源项目的代码片段被移植进本项目源码，移植处顶上有「改自」注释。参考库与使用规则见 `.pi/skills/aside-references/SKILL.md`。

### 2. handlewithcarecollective/prosemirror-suggest-changes

- 仓库：https://github.com/handlewithcarecollective/prosemirror-suggest-changes
- 许可证：MIT
- 版权行：`Copyright (c) 2025 Handle with Care Collective`

| 原文件 | 移植到 |
| --- | --- |
| `src/rebasePos.ts` | `rebasePos`（`src/renderer/src/writing/editor/recording.ts`） |
| `src/withSuggestChanges.ts`（step 重映射默认分支；原事务 meta、滚动、storedMarks 的继承） | `suggestTransaction`（`src/renderer/src/writing/editor/recording.ts`） |

许可证全文：

```
MIT License

Copyright (c) 2025 Handle with Care Collective

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 测试用例翻译

下列项目的测试用例被翻译成本项目的单元测试：按我们的 schema 和 API 重写，没有复制实现代码。每个测试名带原用例名，文件头注明来源与许可证。

### 3. mwilliamson/mammoth.js

- 仓库：https://github.com/mwilliamson/mammoth.js
- 许可证：BSD-2-Clause
- 版权行：`Copyright (c) 2013, Michael Williamson`
- 原文件：`test/docx/body-reader.tests.js`、`numbering-xml.tests.js`、`styles-reader.tests.js`、`notes-reader.tests.js`
- 翻译到：`tests/writing/refDocxImport.test.mjs`

许可证全文：

```
Copyright (c) 2013, Michael Williamson
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### 4. chitwitgit/docx-editor

- 仓库：https://github.com/chitwitgit/docx-editor
- 许可证：Apache-2.0（http://www.apache.org/licenses/LICENSE-2.0）
- 原文件：`packages/core/src/docx/paragraphParser.test.ts`；`packages/core/src/layout-engine/` 下的 `paginator.test.ts`、`__tests__/force-page-break-empty.test.ts`、`integration/section-breaks.test.ts`、`integration/table-row-break.test.ts`；`packages/core/src/layout-bridge/__tests__/footnoteLayout.test.ts`
- 翻译到：`tests/writing/refDocxImport.test.mjs`、`tests/writing/refPagination.test.mjs`

### 5. ProseMirror/prosemirror-tables

- 仓库：https://github.com/ProseMirror/prosemirror-tables
- 许可证：MIT
- 版权行：`Copyright (C) 2015-2016 by Marijn Haverbeke <marijnh@gmail.com> and others`
- 原文件：`test/commands.test.ts`、`test/input.test.ts`、`test/copypaste.test.ts`、`test/cellselection.test.ts`
- 翻译到：`tests/writing/refTables.test.mjs`

### 6. ueberdosis/tiptap

- 仓库：https://github.com/ueberdosis/tiptap
- 许可证：MIT
- 版权行：`Copyright (c) 2025, Tiptap GmbH`
- 原文件：`packages/extension-table/tests/integration/deleteSelection.test.ts`、`tableClipboard.test.ts`、`tableCellEmptyContent.test.ts`；`packages/extension-list/tests/integration/listKeymapTab.test.ts`、`listKeymapIsolatingDelete.test.ts`、`listKeymapPartialJoin.test.ts`、`listKeymapSelectionDelete.test.ts`
- 翻译到：`tests/writing/refTables.test.mjs`、`tests/writing/refLists.test.mjs`

### 7. ProseMirror/prosemirror-schema-list

- 仓库：https://github.com/ProseMirror/prosemirror-schema-list
- 许可证：MIT
- 版权行：`Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others`
- 原文件：`test/test-commands.ts`
- 翻译到：`tests/writing/refLists.test.mjs`

---

## 一次性汇总的署名段落（可直接粘贴）

App 内置提示词的部分内容逐字引用了下列开源作品：

- academic-writing — Honghan Wang, MIT, © 2026, https://github.com/Apprenticew/academic-writing（逐字引用，见上）

思路另有来源（未复制文字，不构成署名义务）：NousResearch/hermes-agent（MIT）、davila7/claude-code-templates（MIT）、LehengTHU/humanize-ml-paper（MIT）、Alto-R/nature-figure-craft（CC BY 4.0）、jing1312/nature-figure-skill（MIT）、xuhangc/ChatGPT-Academic-Prompt（MIT）、blader/humanizer（MIT）、Haimbeau1o/thesis-optimizer（MIT）、danielmiessler/Fabric（MIT）、Leey21/awesome-ai-research-writing（无 LICENSE）、ahmetbersoz/chatgpt-prompts-for-academic-writing（无 LICENSE）、binary-husky/gpt_academic（GPL-3.0）、anthropics/prompt-eng-interactive-tutorial（无 LICENSE），以及 `0xeb_TheBigPromptLibrary`、`dontriskit_awesome-ai-system-prompts` 收录的各家产品提示词。

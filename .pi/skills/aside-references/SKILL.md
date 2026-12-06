---
name: aside-references
description: 本地开源参考库（~/Dev/aside-refs）的位置、许可证和用法。改写作编辑器的任何行为（回车、退格、列表、标题、表格、脚注、修订、Word 导入导出、引文）之前，先在这里找到成熟实现读一遍，再动手；搬代码前看许可证这一节。
---

# aside-references：先读成熟实现，再写自己的

逻辑错误测不出来：测试只验证我们想到的情形，没想到的边界（空段落里回车、整块选中后打字、表格前退格、修订里替换）要靠已经被大量用户用过的实现来补。所以动编辑器行为之前，先在参考库里找到同一个行为是怎么做的，读它的实现**和它的测试**。

## 位置

`~/Dev/aside-refs/`，仓库外，浅克隆，只读。目录名是 `作者_仓库`。功能到文件的对照表在 `docs/references.md`。

| 目录 | 许可证 | 看什么 |
|---|---|---|
| `ProseMirror_prosemirror-commands` | MIT | 回车、退格、合并、拆分的基础命令和测试；我们直接依赖它 |
| `ProseMirror_prosemirror-schema-list` | MIT | 列表的拆分、提升、下沉 |
| `ProseMirror_prosemirror-tables` | MIT | 表格选区、合并单元格、表格键位；我们直接依赖它 |
| `ProseMirror_prosemirror-transform` | MIT | replace 的 fitting（内容怎么被塞进 schema）、step 映射 |
| `ueberdosis_tiptap` | MIT | 各扩展的键位边界处理（keyboardShortcuts）、标题/段落 schema 写法、列表键位 |
| `curvenote_editor` | MIT | 学术文稿：引用、交叉引用、公式、图表编号 |
| `Atypon-OpenSource_manuscripts-body-editor` | Apache-2.0 | 学术文稿编辑器：标题、脚注、图表、引用、章节 |
| `Atypon-OpenSource_manuscripts-track-changes-plugin` | Apache-2.0 | 修订（插入/删除/格式/节点）的记录、接受、拒绝 |
| `handlewithcarecollective_prosemirror-suggest-changes` | MIT | 修订模式下 step 的改写方式 |
| `carsonhung_track-changes` | Apache-2.0 | 修订的另一种做法 |
| `chitwitgit_docx-editor` | Apache-2.0 | 类 Word 编辑器：docx 读写、分页排版、Word 兼容细节 |
| `mwilliamson_mammoth.js` | BSD-2-Clause | docx 解析（域、超链接、编号、样式）；我们直接依赖它 |
| `Coko-Foundation_wax-prosemirror` | MIT，**例外见下** | 学术出版编辑器的各种服务 |

## 许可证规则

- **禁止打开**：`Coko-Foundation_wax-prosemirror/wax-prosemirror-core/src/utilities/track-changes/` 整个目录是 AGPL-3.0（目录里有自己的 LICENCE）。不读、不搬、不引用。以后发现别的 AGPL/GPL 文件，同样处理，并写进报告。
- **可以照搬**（MIT、Apache-2.0、BSD）：搬过来的函数或片段，顶上写一行注释说明来源：`// 改自 <仓库>/<文件路径>（<许可证>）`。在报告里列出每一处搬运，由负责人统一记进第三方声明。
- **只学逻辑**是最常见的用法：读懂它处理了哪些边界，用我们自己的写法实现，测试里把这些边界都写上。
- 提交进仓库的文件里只写 `~/Dev/aside-refs/...` 这种路径，不写绝对路径。

## 怎么用

1. 先找对照表 `docs/references.md` 里本功能对应的文件；表里没有就 `grep -rn` 参考库（关键词：命令名、键名 `Enter`/`Backspace`、节点名）。
2. 读实现，列出它处理的每一种边界情形。
3. **读它的测试**，把和我们相关的测试用例翻成我们的单测（我们的 schema、我们的期望）。这些用例就是验收的一部分。
4. 我们的行为和参考实现不一样时，要么是我们的 schema 本来就不同（写清楚哪里不同），要么是我们错了。不要默认我们是对的。
5. Word 行为以 Word 为准；参考实现和 Word 不一致时，在报告里写出来，由负责人决定。

报告里加一节「参考了什么」：读了哪些文件，从中翻译了哪些测试用例，搬了哪些代码。

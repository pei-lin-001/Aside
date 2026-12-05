# 导出台账：导出 / 导入 / 往返（只读审计）

总览：docx 导出本体（样式、编号、脚注、三线表、长表跨页、OMML、字体）抽查未发现丢数据；问题集中在**导入**——Word 自己的横向合并、目录内容控件、段落内分页符、域结果、HYPERLINK 域，以及**往返**时标题编号与交叉引用退化为纯文本；导出侧只剩「公式转换失败时把 LaTeX 源码印进正文」「悬空引用直接印 `??`」两类可见瑕疵。

未修任何代码。探针：`/tmp/aside-audit-io/{build,roundtrip,foreign,hmerge,pdf}.mjs`；产物：`/tmp/aside-audit-io/out/*.docx`、`/tmp/aside-audit-io/xml/`（解开后的各 part）、`/tmp/aside-audit-io/pdf/`（LibreOffice 渲染）、`/tmp/aside-audit-io/pdf-typst/`（typst 真 PDF）。

## 发现

| # | 场景（Word 里会怎样） | 实际产物 | 证据级别与出处 | 严重度 | 难度 |
|---|---|---|---|---|---|
| 1 | 用户的 Word 稿里表头横向合并了两列。导入后应当是「一格跨两列」，Word 里再导出仍是一格 | 合并被拆成 2 个单元格：`合并两列`（colspan=1）+ 一个空单元格，表格多出可见的空列、整行右移一格；无警告。只有 `w:vMerge` 有处理，`w:hMerge` 全文没有分支 | 实测 `/tmp/aside-audit-io/out/hmerge.docx` → `hmerge.import.json`：`grid [2000,2000,2000]`，row0 `colspan [1,1,1]`、cells 3 个；读码 `src/main/writing/import/docx/document.ts:617-650`（只判 `vMerge`，无 `hMerge`） | A（内容错位） | M |
| 2 | 用户的 Word 稿里有自动目录（Word 2013+ 写成 `w:sdt` 内容控件）。导入后目录应当被识别为目录（或丢弃并告知） | 目录条目被摊平成正文段落：`目录内容一`、`目录内容二` 直接排在正文里，页码/制表位一起变文字；`warnings` 里没有这一项。真实开题报告几乎都有目录，导入后正文多出几十段目录文字 | 实测 `/tmp/aside-audit-io/out/foreign.docx` → `foreign.import.json` 中该段为两个 `paragraph`；`warnings` 仅 `["1 条批注已丢弃","1 处交叉引用已转为文字","1 个尾注已丢弃","保留了 2 处修订作为修改建议"]`；读码 `document.ts:354-360`（`sdt` 只取 `sdtContent` 继续读，不区分 `docPartGallery="Table of Contents"`） | A（内容错位） | M |
| 3 | Word 里在句中按 Ctrl+Enter 插入的分页符（同一段落内的 `w:br w:type="page"`） | 静默丢弃，前后文字直接连成一句（`硬回车之前硬回车之后`），没有 `page_break` 节点，也没有警告。只有「整段只有一个分页符」那种写法才被识别为 `pageBreak` | 实测同上 `foreign.import.json`；读码 `document.ts:840-845`（`page`/`column` 直接 `break`，不告警）+ `document.ts:440-461`（`onlyBreak` 只认整段仅含分页符） | B（分页丢失） | S |
| 4 | 稿里用 PAGE / NUMPAGES 等域显示页码，用 `fldSimple` 的 HYPERLINK 做链接 | 域**结果**被当普通文字导入：PAGE 域变成正文里一个写死的 `7`；`REF` 域变成写死的 `3`；HYPERLINK 域只剩文字，`link` mark 丢失（同一文件里 `w:hyperlink` 形式的链接能正确还原成 `{link}`） | 实测 `foreign.import.json`：`"7"`、`"3"`、`"字段链接"`（无 mark） | B（内容错位 / 链接丢失） | M |
| 5 | 导出 → 再导入自己的 docx（往返）。标题的自动编号应当仍是编号 | 编号被读成标题文字：`第 13 节` → `1.2　第 13 节`（`numbered=false`），`headingNumbering` 仍是 true。文字被污染（大纲、搜索、目录文本里带编号），作者无法再关掉编号；往返一次正文长 67 字符 | 实测 `/tmp/aside-audit-io/roundtrip.mjs`，`long` 夹具：`out/long.roundtrip.json` 中 `heading(level 2, numbered=false, text="1.2　第 13 节")`；导出侧写编号的位置 `src/main/writing/export/word/index.ts:404-414` | B（与 Word 不一致） | M |
| 6 | 往返：交叉引用「图 3」、目录节点 | 交叉引用退化为纯文字（`cross_ref` 3→0），再也不会跟着编号走；`toc` 节点消失（`toc` 1→0）。两者都有 warning：「3 处交叉引用已转为文字」「1 处目录已丢弃」，属于**告知后**的损失 | 实测 `long`/`zh-proposal` 的 roundtrip 输出与 `warnings` | B（可手工补） | L（要认 REF/TOC 域） |
| 7 | 公式的 LaTeX 无法转换成 OMML（如不支持的 `\begin{unknownenv}`） | LaTeX 源码原文印在正文里：`$\begin{unknownenv} x \end{unknownenv}$`（PDF 导出同样印原文）。有 warning「1 条公式未能转换」，但交付件里是可见的乱码 | 实测 `out/edge-notes.docx`、`pdf/edge-notes.pdf`、`pdf-typst/` 同结构；读码 `export/word/index.ts:617-635`、`:688` | B（交付件含源码） | M |
| 8 | 交叉引用指向已删除的图/表/式；引用指向已删除的文献 | 交叉引用印 `??`（`如图 9 所示??`）；悬空文献印 `[?]`，混合引用印上标 `[1,?]`。导出**不产生**任何 warning（`warnings: []`） | 实测 `out/edge-citations.docx`（`XML` 里该 run 的 `w:t` 为 `??`）、`pdf/edge-citations.pdf`；编辑器里显示什么**未确认** | B（交付件里有 `??`） | S（补 warning） |
| 9 | 段落内的软回车（Shift+Enter，`w:br` 无 type）、`w:tab` | 都变成一个空格，视觉换行/对齐消失；正文不丢字 | 实测 `foreign.import.json`（`软回车之前 软回车之后`、`制表符 之后`）；读码 `document.ts:832-846` | C | S |
| 10 | 稿里的下划线、字色、突出显示、直接字号 | 全部静默丢弃（只有加粗/斜体/上下标/code 存活），无任何 warning；schema 没有这些 mark，所以是「不报就丢」 | 实测 `foreign.import.json`：`下划线` 无 mark、`普通红色高亮小四` 无 mark | C（丢格式不丢字） | M（要扩 schema） |
| 11 | 导出的 docx 在 Word 里打开 | 目录是 `TOC \h \o "1-3"` 域，缓存条目已填文字、**页码留空**；`features.updateFields` 让 Word 打开时刷新，所以 Word 里最终有页码，但 WPS / LibreOffice / Pages 打开时目录页码是空的（LibreOffice 渲染实见：`摘要........` 后面没有数字） | 实测 `xml/zh-proposal__word_document.xml`（`w:instrText ... TOC \h \o "1-3"`）、`pdf/zh-proposal.pdf` 第 2 页 | C（已知设计） | S |
| 12 | 空文稿（0 个块）导出 | 生成的 `document.xml` 是 `<w:body><w:sectPr>…</w:sectPr></w:body>`，没有任何段落。LibreOffice 能打开成 1 页空文档；Word 是否报「内容有错误」未验证 | 实测 `out/edge-empty.docx`、`xml/edge-empty__word_document.xml` 末尾；`pdf/edge-empty.pdf` 1 页 | 待确认（推断 Word 可能修复提示） | S |
| 13 | 正文里的制表符 `\t`（粘贴进来的） | `w:t` 里是原始 `\t` 字符，不是 `<w:tab/>`。Word/LO 实际怎么排未确认（LO 渲染成了一串空格，可能是提取假象） | 实测 `xml/edge-text__word_document.xml`（`<w:t xml:space="preserve">制表符\t和换行</w:t>`） | 待确认 | S |

## 已核对、行为正确

每条都用真实导出代码产出产物后核对（`/tmp/aside-audit-io/out/*.docx`、`xml/*`）。

- **标题层级与样式**：`Heading1/2/3` + `w:outlineLvl`，`keepNext`；`level>3` 被夹到 3（`index.ts:409`）。标题编号作为书签内文字写出，`REF` 只取编号。
- **有序 / 无序 / 嵌套列表**：每个顶层列表一个 `w:num`，`w:start` 跟随 `order`（`order:5` → `start=5`）；嵌套项落在 `ilvl=1`（`lowerLetter`）；列表缩进 0.74 cm/级、悬挂 0.74 cm，两位数字不挤。实测 `edge-lists`。
- **表格**：`w:tblGrid` 列数与最宽行一致（合并行不多算列）；`w:gridSpan` / `w:vMerge restart+continue` 正确；表头行 `w:tblHeader`、其余行显式 `val="off"`；每行 `w:cantSplit`；三线表 = 表级上下粗线 + 表头单元格下细线 + 内部无框；**表题在表上方且 `TableCaption` 带 `keepNext`**（不会被分页切开）；单元格里的多段落、嵌套表、公式都能写。
- **长表跨页**（LibreOffice 渲染）：40 行表跨 2 页，第 2 页表头重复，行未被切半；表题留在表前。
- **图**：`keepNext` 把图和图题绑在一起；超宽图按文本宽等比缩放（4000×800 → `cx=5753100 cy=2400300` emu，正好 16 cm 宽）；图题在下方，`图 ` + `SEQ 图` 域 + 全角空格 + 文字；图片文件缺失时降级为斜体 alt/文件名并 warning（实测 `1 张图片未能读取`）。
- **脚注**：真 `w:footnote`（`word/footnotes.xml` 里 `w:footnoteRef` + `FootnoteReference` 样式），脚注正文的第二段不带引用标记，与 Word 一致。
- **特殊字符**：`& < > " '` 正确转义为实体；emoji、全角标点、`∑ ∫ α` 原样；连续空格与首尾空格都有 `xml:space="preserve"`；空段落写成 `<w:p/>` 保留。
- **超链接**：`w:hyperlink` + `Hyperlink` 字符样式，且 `styles.xml` 里该样式有定义（蓝 `0563C1` + 下划线）。
- **公式**：`m:oMath` 由 temml 生成并作为 `ImportedXmlComponent` 插入；显示公式「Tab → 公式 → Tab → (n)」，编号是 `SEQ` 域放在括号内，书签只包 `(n)`，`REF` 缓存值与书签名一致。
- **页眉页脚/纸张**：A4 11906×16838 twip、四边 1417 twip（2.5 cm）、页脚居中页码；无页眉。
- **中英文字体字号**：`w:rFonts` 同时给 `ascii/hAnsi/eastAsia/hint`（宋体 + Times 新罗马、标题黑体），字号 `w:sz` 由 layout 推导；首行缩进同时写 `firstLineChars=200` 与 `firstLine`（LO 这类忽略字符单位的读得到 twip）。
- **PDF 导出**：不依赖命令行 typst，用 `@myriaddreamin/typst-ts-node-compiler` 进程内编译（`export/typst/index.ts`）。实测 4 个夹具都能编出 PDF；`pdffonts` 显示 Noto Serif/Sans SC、Libertinus、NewCMMath **全部嵌入**（`pdf-typst/zh-proposal.pdf`）；中文、公式、脚注、目录、表格都在。字形缺失会让导出直接失败，不会静默回退。
- **导入**：纵向合并（`vMerge`）、`gridSpan`、表头行、脚注、修订（`w:ins`/`w:del` → suggestion）、外部 `w:hyperlink`、图片（落 `assets/`）、文本框（`wps:txbx` / `w:pict` 文字按正文导入，不丢字）、批注与尾注（丢弃但**有** warning）都符合预期。

## 需 Word 实机确认

1. 空文稿导出的无段落 docx（第 12 条）Word 是否提示修复。
2. 正文里原始 `\t` 字符（第 13 条）Word 排成一个制表位还是空格。
3. 悬空交叉引用 `??` / 悬空文献 `[?]` 在编辑器里显示什么（如果编辑器显示「图 ?」而导出 `??`，就是两处不一致）。
4. 表头行 `w:tblHeader` 与 `w:cantSplit` 同时存在时，Word 对「表头行自己很高、超过一页」的处理。
5. 第 3 条修好之后 Word 里分页是否与编辑器一致（当前导入侧的分页符本来就丢，无法对比）。

## 探针与产物

- `build.mjs`：4 个夹具 + 7 个自造边界文稿 → `out/*.docx`、`xml/*`
- `roundtrip.mjs`：夹具 → docx → `importDocx` → `out/*.roundtrip.json`（节点/标记计数与文字差异）
- `foreign.mjs`：手写「像 Word 写的」docx（合并、sdt 目录、域、尾注、批注、修订、文本框、嵌套表、hMerge）→ `out/foreign.docx`、`out/foreign.import.json`
- `hmerge.mjs`：只含 Word 原生 `w:hMerge` 的三列表 → `out/hmerge.docx`、`out/hmerge.import.json`
- `pdf.mjs`：真 PDF 导出 → `pdf-typst/*.pdf` + `.bib`
- `pdf/`：`soffice --headless`（LibreOffice，非 Word）渲染的 docx，用于目检分页/表头重复/图表不分离

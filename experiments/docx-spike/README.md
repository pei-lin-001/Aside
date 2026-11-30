# docx spike（试做，不进产品）

回答 `docs/plan/writing.md` 第二节的四个问题，结论写在那一节第三节。
这里只放试做代码和测试文件，正式实现时把 `lib/` 里需要的模块搬进 `src/main/`。

## 跑一遍

```bash
# 全部：fixture、对照页、写回样例、PDF、风险矩阵、测试
bash lib/all.sh

# 只跑测试（Node 26 的目录模式只认 package.json 的 main）
node --test experiments/docx-spike/
node --test "tests/*.test.mjs"

# 重新生成 fixture（python-docx 与手写 OOXML）
python3 fixtures/make_fixtures.py
```

产物在 `out/`（被 `out/.gitignore` 忽略）：

| 文件 | 是什么 |
|---|---|
| `out/compare.html` | 自绘阅读视图与 mammoth 并排对照，左栏带段落号 |
| `out/compare.json` | 上面的数字：段数、标题数、单元格数、公式、图片 |
| `out/*.docx` | 9 个写回样例 |
| `out/pdf/*.pdf` | 每个样例经 LibreOffice 转出的 PDF |
| `out/acceptance.json` | 每个样例的四项验收：重新解析、python-docx、PDF、其他条目逐字节不变 |
| `out/risks.json` | 20 行风险矩阵，每行是真实写过的结果 |

## 模块

| 文件 | 作用 |
|---|---|
| `lib/xmlScan.ts` | 带源码偏移的 XML 扫描器；不做 DOM 序列化，写回才能只动被改的区间 |
| `lib/docxZip.ts` | 拆包/打包（fflate），以及"只有这些区间变了"的断言 |
| `lib/readDocument.ts` | `document.xml` → 段落列表（索引、样式、run 范围、表格、脚注、公式、图片、修订、风险） |
| `lib/media.ts` | 图片关系 id → data URI |
| `lib/render.ts` | 段落列表 → 阅读视图 HTML 与对照页 |
| `lib/anchor.ts` | 锚点：段落序号 + 段落哈希 + 原句哈希；外部改动后按哈希找回 |
| `lib/revisions.ts` | 三种写入：段内替换、段后插段、参考文献追加；都是 `w:ins`/`w:del` 修订 |
| `lib/policy.ts` | 哪些段落能写、哪些拒绝，以及整份文档的写入门禁 |
| `lib/lock.ts` | `~$` 锁文件检测、"写到副本"路径 |
| `lib/editSession.ts` | 上面几层的组合：读 → 检查 → 定位 → 写 → 复读校验 |
| `lib/acceptance.ts` | 生成样例并验证四条硬指标 |
| `lib/risks.ts` | 风险矩阵，逐项真实写入 |
| `lib/compare.ts` | 生成对照页 |
| `lib/soffice.sh` / `lib/run.sh` | 带超时的 LibreOffice 转换 / 任意命令 |
| `lib/deps.ts` | 三个第三方包（fflate、mammoth），只在 spike 里用 |

## fixture

`fixtures/make_fixtures.py` 生成全部测试文件，脚本与产物都提交。
`thesis.docx` 是基线（中文正文、多级标题、有序/无序列表、表格、脚注、OMML 公式、图片、多 run 混合格式、参考文献）；其余文件在它上面加一种风险结构：
`tracked`（别人的修订）、`fields`（域）、`controls`（内容控件）、`comments`（批注）、
`textbox`（文本框）、`sections`（分节符）、`nested`（嵌套表格）、`protected`（强制保护）。

`.docx` 里带时间戳，重复生成的文件字节不同，但内容一致；测试只比较内容。

## 边界

- 只在 LibreOffice 与 python-docx 上验证过，没有在真 Word 里打开过（见第三节"仍有的风险"）。
- 读取是宽松的（显示一切），写入是窄的（只写能安全写的地方）。
- 不在 `src/` 里，不参与 `pnpm typecheck`，不新增依赖。

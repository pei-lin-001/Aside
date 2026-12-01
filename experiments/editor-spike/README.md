# 结构化文稿编辑器 · 选型试做

一次性实验，不在产品里。目的是在决定“写作模式该怎么做”之前，把三个问题用代码回答掉：

1. 一份 ProseMirror schema 能不能**同时**喂饱 Word、PDF、LaTeX、Markdown 四个导出器而不丢信息；
2. 建议模式（输入变标记、逐条接受/拒绝、模型给定选区替换）在 ProseMirror 里靠**事务**而不是按键来实现，够不够；
3. 4.6 万字的长文，打字、滚动、全量重编号各要多久。

## 跑起来

```bash
node --experimental-strip-types samples/build.ts   # 生成样例与图
node --test .                                      # 全部单测（目录入口走 package.json main）
node --experimental-strip-types scripts/exportAll.ts   # 四格式导出 + 截图 → out/
```

编辑器页面需要先起 vite，再让隐藏窗口的 Electron 通过 CDP 驱动：

```bash
../../node_modules/.bin/vite --config vite.config.mjs   # http://localhost:5199
node --experimental-strip-types scripts/editorPerf.ts   # 截图 + 性能数字 → out/editor-perf.json
```

`exportAll.ts` 依赖本机工具：`soffice`（Word→PDF）、`xelatex`（LaTeX）、`pandoc`（Markdown→PDF）、
`pdftoppm`/`pdfinfo`（截图）、`python3` + `python-docx`（验证 .docx）。缺哪个就跳过哪一项，
`out/acceptance.json` 里会写 `skipped`。

## 目录

```
schema/
  schema.ts      ProseMirror schema：节点、marks、属性、toDOM/parseDOM
  json.ts        序列化版本号、parse/serialize、validate（引用完整性、表格网格、重复 id）
  numbering.ts   单趟遍历得出全部编号、交叉引用文本、引文标记、脚注序号
editor/
  commands.ts    所有编辑命令：标题/列表/表格/图表/公式/脚注/引用/交叉引用、建议接受拒绝
  keymap.ts      输入规则（`# ` → 标题、`1. ` → 列表）与快捷键
  recording.ts   建议模式：appendTransaction 把插入打上 suggestion_insert
  decorations.ts 题注前缀、公式号、引文标记、脚注展开——全部由文档推导，从不存储
  mathEditor.ts  MathLive + KaTeX 双向同步的公式面板
  shell.ts       工具条、评审面板、状态栏
  main.ts        装配 + window.manuscriptEditor（给模型与测试用的 API）
export/
  plan.ts        中间表示：文档 → 与格式无关的 block/run 序列
  word.ts        docx 库：样式、SEQ/REF 域、真脚注、三线表、OMML
  omml.ts        Temml MathML → mathml2omml → 修补 bug
  typst.ts       Typst 源码 + 字体 + 图片影子文件
  latex.ts       ctexart .tex + .bib
  latexMath.ts   LaTeX → Typst 数学翻译
  markdown.ts    Pandoc 风格 Markdown
  csl.ts         citeproc 包装：引文标记与书目条目
  bibtex.ts      CSL-JSON → BibTeX
samples/
  build.ts       生成器（确定性，无随机）
  *.json         三份样例 + 一份长文；references-*.json 是 CSL-JSON
  images.ts      确定性 PNG 生成（deflate + CRC32，不依赖任何图片库）
tests/
  *.test.mjs     node:test，直接 import .ts
scripts/
  exportAll.ts   四格式端到端导出与验收记录
  editorPerf.ts  隐藏窗口 Electron + CDP 驱动编辑器，测性能、截屏
```

## 结论

见 `docs/plan/writing.md` 第六节。实测数字在 `out/acceptance.json`、`out/editor-perf.json`、
`out/licensing.md`、`out/fonts.md`，截图在 `out/shots/`。

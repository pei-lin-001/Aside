---
name: aside-export-verify
description: 检查旁问导出的 Word（.docx）和 PDF 是否真的能打开、内容对、字体嵌入：用 soffice --headless 转 PDF、python-docx 读结构、pdftoppm 出图、pdffonts 查嵌入。改完导出器需要目检产物、或怀疑导出的文件打不开/缺字/字体没带上时读它。
---

# aside-export-verify

本机这些工具都在（2026-12-01 验证）：`soffice`（LibreOffice）、`python3` + `python-docx 1.2.0`、`pdfinfo` / `pdftoppm` / `pdffonts`（poppler）、`unzip`。缺了就在报告里写明跳过了哪项，别假装跑过。

## 一、先生成一份真实产物（不用启动应用）

把下面的脚本放 `/tmp/export-verify/make.mjs`，用仓库里的 zh-proposal 样例：

```js
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const REPO = process.cwd() // run from the repo root
const { parseManuscript } = await import(`${REPO}/src/shared/writing/schema/json.ts`)
const { exportDocx } = await import(`${REPO}/src/main/writing/export/word/index.ts`)
const { exportPdf } = await import(`${REPO}/src/main/writing/export/typst/index.ts`)

const fixture = JSON.parse(readFileSync(join(REPO, 'tests/fixtures/writing/zh-proposal.json'), 'utf8'))
const references = JSON.parse(readFileSync(join(REPO, 'tests/fixtures/writing/references-zh.json'), 'utf8'))
const { doc } = parseManuscript(fixture, references)
const input = { doc, references, assetsDir: join(REPO, 'tests/fixtures/writing/assets'), baseName: 'zh-proposal' }

for (const [name, exporter] of [['docx', exportDocx], ['pdf', exportPdf]]) {
  const out = await exporter(input)
  for (const file of out.files) {
    const path = join('/tmp/export-verify', name, file.path)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, file.data)
    console.log(path)
  }
  if (out.warnings.length) console.log(name, 'warnings:', out.warnings.join('；'))
}
```

```sh
cd "$(git rev-parse --show-toplevel)"
perl -e 'alarm 120; exec @ARGV' node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON /tmp/export-verify/make.mjs
```

产物：`/tmp/export-verify/docx/zh-proposal.docx`、`/tmp/export-verify/pdf/zh-proposal.{pdf,bib}`。PDF 用仓库 `resources/fonts`，不依赖系统字体。

## 二、Word（.docx）

```sh
# 1. 是 zip，有正文和图片部件
unzip -l /tmp/export-verify/docx/zh-proposal.docx | grep -E 'word/(document.xml|styles.xml|media/)'

# 2. 结构和文字（样式名、表格数、图片数）
python3 - <<'PY'
import docx
d = docx.Document('/tmp/export-verify/docx/zh-proposal.docx')
print('paragraphs', len(d.paragraphs), 'tables', len(d.tables), 'images', len(d.inline_shapes))
for p in d.paragraphs[:8]:
    if p.text.strip():
        print(p.style.name, '|', p.text[:60])
PY

# 3. 用 LibreOffice 排版成 PDF，看出图和分页
mkdir -p /tmp/export-verify/lo
perl -e 'alarm 120; exec @ARGV' soffice --headless \
  -env:UserInstallation=file:///tmp/export-verify/lo-profile \
  --convert-to pdf --outdir /tmp/export-verify/lo \
  /tmp/export-verify/docx/zh-proposal.docx
pdfinfo /tmp/export-verify/lo/zh-proposal.pdf | grep -E 'Pages|Page size'
pdftoppm -png -r 100 -f 1 -l 1 /tmp/export-verify/lo/zh-proposal.pdf /tmp/export-verify/lo/page
# 用 read 工具看 page-1.png（多页就改 -l）
```

看什么：

- 标题是 `Title` 样式，一级/二级标题有编号（`1　研究背景与意义`、`1.1　…`），正文没有占位符或未解析的 `{{…}}`。
- 图片数 = 文稿里的图数；表格数对得上；`word/media/` 里有实际图片。
- LO 渲染的页面：版心/页边距、标题居中、图不越界、表格三线、公式不是乱码、中文不是方框、没有半行被裁掉、页数合理。
- **字体注意**：LibreOffice 会把 docx 里的字体名换成本机可用的近似字体（本机看到 TimesNewRomanPSMT / ArialUnicodeMS / SIL-Hei-Med-Jian）。这是 LO 的替换，不代表 Word 里的样子，也不代表字体没设置；字体是否带上是 PDF 导出那边用 `pdffonts` 看的。

## 三、PDF（Typst）

```sh
p=/tmp/export-verify/pdf/zh-proposal.pdf
head -c 5 "$p"; echo                 # 必须是 %PDF-
pdfinfo "$p" | grep -E 'Pages|Page size'   # 页数 >= 1，A4
pdffonts "$p"                        # 每一行 emb 必须是 yes
pdftoppm -png -r 150 -f 1 -l 1 "$p" /tmp/export-verify/pdf/page
# 用 read 工具看 page-1.png
```

看什么：

- `emb` 全是 `yes`，字体名应是 `NotoSerifSC`、`NotoSansSC`、`LibertinusSerif` 这些随应用附带的字体。出现 PingFang / Arial / Songti 之类的系统字体，说明捆绑字体没生效，中文在别的机器上会变豆腐。
- 页面图：中文正文、标题、公式、图、图题都在；没有空白页；页边距与分页正常；图和表没有被切断。
- `.bib` 和 PDF 同目录；中文文件名照常写出（引用路径时加引号）。

## 四、收尾

```sh
pgrep -fal "[/]tmp/export-verify"     # 空 = 没有残留
```

`soffice` 只以 `--headless` 加独立 `-env:UserInstallation` 运行；整条命令用 perl alarm 封顶；需要杀时按 PID，别 `pkill soffice`（用户可能开着 LibreOffice）。产物只写 `/tmp`。

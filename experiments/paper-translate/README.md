# 论文翻译实验

把 MinerU 解析出的英文论文重新排成中文：保留标题、作者、摘要、章节层级、段落顺序、图表与公式，但不保留页面坐标。文字按新的版面自然流动，页数可以变化；正文不缩小字号，也不压缩行距。

## 用法

已有 MinerU 结果（例如 `data/liang2023/`）可以直接跑：

```bash
node experiments/paper-translate/src/cli.mjs --paper liang2023 --translator mock
```

新论文先从 PDF 调 MinerU 解析：

```bash
MINERU_API_KEY=... node experiments/paper-translate/src/cli.mjs parse \
  --pdf /path/to/paper.pdf --paper my-paper
```

`parse` 会把 `content_list`、`layout.json`、`full.md`、图片和源 PDF 写进 `data/my-paper/`。PDF 需不超过 200 MB、200 页；上传后每 5 秒查询一次，最长等 15 分钟。密钥只从 `MINERU_API_KEY` 读取，不写文件、不打印。

真实翻译使用 OpenAI-compatible 接口：

```bash
TRANSLATE_BASE_URL=http://127.0.0.1:3425/v1 \
TRANSLATE_MODEL=ollama-cloud/gemma4:31b \
node experiments/paper-translate/src/cli.mjs --paper my-paper --translator openai
```

本地 magpie 不需要真实 key；如果要带 `TRANSLATE_API_KEY`，任意占位值即可。

`--translator mock` 不联网，返回 `【译】` 加原文并保留占位符，用于跑通整条流水线。它保留英文长度，所以 mock 的页数只用于验证结构；mock 的术语表调用也不会产生真实术语。翻译结果按内容哈希缓存在 `.cache/`，重跑同一篇不会再次调用模型。

## 产物

`out/<paper>/` 下有：

- `translated.html`：自包含的中文排版稿
- `translated.pdf`：同样的排版，用无头 Chrome 打印
- `bilingual.html`：每段中文后附英文原文，便于核对
- `metrics.json`：页数、块数、占位符失败、图表是否落单

## 测试

```bash
node --test experiments/paper-translate/test/*.test.mjs
```

测试不访问网络；MinerU 的状态机、失败和超时路径都用假响应覆盖。

## 排版取舍

- 从 `layout.json` 的正文行框和基线间隔推断原文字号/行距，正文统一 10pt、行距 1.55；栏宽、栏距和页边距沿用原文。
- 图表题、脚注和参考文献用较小字号；图表题左对齐，避免单行中文被两端对齐拉开。
- 原图宽度超过一栏时跨两栏；单栏图留在栏内。图题在下，表题在上；三线表。
- 宽图/宽表会把正文切成若干分栏段；每段用 `column-fill: balance`，避免宽表后的短正文只占左栏、右栏留白。
- 摘要以行内粗体 `摘要——` 开头，关键词以行内粗体 `关键词——` 开头，不另设标题；章节号只保留一份。
- 术语只在正文第一次出现时加一次 `（English, ABBR）`；标题、章节名和图表题不加注，模型自行加的术语括号会被清除。
- 参考文献、作者/单位、脚注和公式不翻译；公式用 KaTeX 重排。

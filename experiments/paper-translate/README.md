# 论文翻译实验

把 MinerU 解析出的英文论文重新排成中文：保留标题、作者、摘要、章节层级、段落顺序、图表与公式，但不保留页面坐标。默认产物是一份连续的单栏阅读页——没有页、没有栏，也就没有分页和分栏把图和正文推开留下的空白。页面离线可开，图片和公式字体都是相对路径，后续放进旁问里读。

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

`--translator mock` 不联网，返回 `【译】` 加原文并保留占位符，用于跑通整条流水线。翻译结果按内容哈希缓存在 `.cache/`，重跑同一篇不会再次调用模型。

## 只从缓存重排

`render` 只读 `data/<paper>/` 和 `.cache/<paper>/`，不连网，也不创建翻译器：

```bash
node experiments/paper-translate/src/cli.mjs render --paper liang2023
```

缓存键是「内容哈希 + 提示词版本」，模型名也在键里，所以重排要知道当初是哪个模型译的：`--model`（或 `TRANSLATE_MODEL`）指定模型名，不指定时按已知的模型名依次尝试。缺任何一条都直接报错退出，不会去问模型，重排也就不会改动读到的译文。

打印仍然可用，默认关闭：

```bash
node experiments/paper-translate/src/cli.mjs render --paper liang2023 --pdf
```

## 产物

`out/<paper>/` 下有：

- `index.html`：默认产物，单栏阅读页。`images/` 是正文里的图，`katex/` 是公式用的样式表和字体，全部相对路径，双击就能打开；点击任意一段译文、章节标题或图表题，会在它下面展开英文原文
- 加 `--pdf` 时另有 `translated.pdf`（双栏分页打印）、`translated.html`（打印用的中间稿）和 `metrics.json`（页数、块数、占位符失败、图表是否落单）

`bilingual.html` 不再生成，它的作用已经由 `index.html` 里的原文展开代替。

## 测试

```bash
node --test experiments/paper-translate/test/*.test.mjs
```

测试不访问网络；MinerU 的状态机、失败和超时路径都用假响应覆盖，离线重排用临时缓存目录覆盖缓存缺失的路径。

## 排版取舍

- 纸是纯白的：`--paper #ffffff`，深色换成 `#16181b`。颜色只在 `:root` 里定义，别处一律用变量，测试会检查 `:root` 外没有色值。
- 正文字体是衬线（Charter → Georgia → 宋体），一切附件——作者、图表题、表格、参考文献、公式编号、脚注——用无衬线，正文和附件一眼分得开。
- 单栏居中，栏宽 36em（正文 17px 时约 612px），左右留 `clamp(20px, 5vw, 56px)`；正文 17px、行距 1.85，段间距 0.9em。
- 字号：标题 30px、章节 21px、小节 17.5px、摘要 15.5px、图表题 14px、表格 13.5px、参考文献 14px、原文 15px；600px 以下正文 16px/1.8、标题 24px、章节 19px。
- 正文左对齐（`text-align: start`），不两端对齐：窄栏里中文遇到 `Bi-3DQRNN` 这类不可断的长拉丁词，会被拉开字距。
- 1100px 及以上，章节号（`I.`、`A.`）拆进 `<span>` 挂到左边距，和标题文字留 0.6em，标题文字因此和正文左边对齐；更窄的屏幕上章节号就留在行内。这是页面上唯一一处版式花活。
- 每个译文块自己就是开关：`tabindex="0" role="button" aria-expanded`，点击、回车、空格都能展开；悬停时左侧沟槽里浮出 2px 墨绿细条（40% 不透明），焦点或展开时实心。原文紧贴在译文下面，`lang="en"`、衬线 15px、颜色比译文淡，和译文同一条左边——展开的块只靠沟槽里那一根竖条做标记，原文不再自带竖线；160ms 高度/透明度过渡，`prefers-reduced-motion` 下不做过渡。没有按钮、图标或提示文字。
- 图表按解析出的正文顺序就地排版，不浮动、不分栏、也不为了填空把东西搬走。原图跨两栏的图可以比正文栏宽，最宽 `min(100vw - 2×边距, 760px)`；图题、表题留在正文栏宽里。图片铺在 `--figure-bg` 上（浅色下就是白纸，看不见边界）；深色下是一张 12px 内边距、6px 圆角的白卡，免得白图直接贴在夜色上。
- 表格三线用墨色：上下 1.5px、表头下 0.75px，表头 600，单元格 `6px 10px`，比栏宽时在自己的容器里横向滚动；公式居中，编号靠右、无衬线，太长时横向滚动。
- 图表题里的行内公式和正文一样用 KaTeX 排。MinerU 有时会把图表题里的下标吞掉（例如 `k₁` 只剩 `k`，几个 Loss 只剩裸的 `Loss`），原文里没有的东西重排补不回来，这类空档会留在题注里。
- MinerU 有时把图里的文字（图例那一行、轴标签）切成独立的短段落。贴着图、只有一行、不成句的短字按图内标签处理：不再混进正文，而是挂到那张图下面排成一行，按它在原图里的横向位置摆放，用原文不译。这一行压在图的同一张白底上、和图底边连着，字号取标签行在原图里的行高占图宽的比例（`cqw`），跟着图一起缩放；标签挤在一起时只缩到不重叠为止。
- 公式用 KaTeX 在构建时排成 HTML；行内公式放到 1.05em（KaTeX 默认 1.21em，比正文大一圈），展示公式 1.1em，表格里的公式跟表格字号一致。页面里唯一的脚本只管展开原文，不联网。
- 摘要以行内粗体 `摘要——` 开头，关键词以行内粗体 `关键词——` 开头，不另设标题；章节号只保留一份。
- 术语只在正文第一次出现时加一次 `（English, ABBR）`；标题、章节名和图表题不加注，模型自行加的术语括号会被清除。
- 参考文献、作者/单位、脚注和公式不翻译。
- `--pdf` 用的仍是原来的双栏排版规则：正文分成若干分栏段，宽图宽表跨栏，正文统一 10pt、行距 1.55。

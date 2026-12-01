# 图示

图示是正文里的一句话，不是插进来的插图：没有外框、标题栏、底色、阴影。做到这一点靠的是**它根本不在另一个文档里**。

`FIGURE_RULES`（`src/shared/prompts.ts`）告诉模型什么时候画、怎么放、能用什么；这份文档讲实现。

## 围栏

| 写法 | 什么时候用 | 落在哪 |
|---|---|---|
| `html` 围栏 | 默认。布局、表格、SVG、颜色、联动、滑块、分步，都写在里面 | 正文 DOM 里的 `div.figure[data-fig]` |
| `widget` 围栏 | 只有必须写脚本时（canvas、动画循环、拖拽计算） | 沙箱 iframe，透明、自动高度 |
| `html` 围栏里带 `<script>` | 模型把脚本写错了语言 | 同上，按 `widget` 渲染 |
| `svg` / `xml` 围栏 | 兼容写法；提示词只教模型用 `html` | 同 `html` |
| `latex` / `tex` / `math` / `katex` / `amsmath` 围栏 | 公式 | KaTeX |
| 其他围栏 | 代码 | shiki 代码块 |

围栏之外裸写的 `<svg>` 仍由 `richText.ts` 的白名单兜住，但已不是推荐写法。

`html` 围栏里出现 `<script>` 时，`figureFence.ts` 把围栏语言改写成 `widget`，交给原来的沙箱路径渲染，脚本原样运行。理由是模型常把该写成 `widget` 的交互写进 `html` 围栏（实验里 8 次中有 2 到 3 次）：`html` 路径会把 `<script>` 连内容一起丢掉，读者看到的就是一块空白。改判之后沙箱规则不变——`sandbox="allow-scripts"`、没有同源、CSP 只放行内联脚本——所以它拿到的能力不比 `widget` 多。围栏仍占一个编号位，同一块正文里其它图的 `data-fig` 不会因为这次改判而错位。

模型写的 `\[...\]` / `\(...\)` 会先由 `normalizeMath()` 换成 `$` / `$$`；独立公式由 `displayMath.ts` 扶正。

## 同一棵 DOM + `@layer` / `@scope`

`figureFence.ts` 把围栏里的 HTML 解析成 hast，直接替换掉原来的 `pre`，根节点是 `div.figure[data-fig="<scope>-<序号>"]`。它和正文在同一棵 DOM 里，所以字体、字号、行高、墨色、链接、`.katex` 全部是**继承**来的——模型什么都不写，读起来就和正文一样；它要主动覆盖才会显得是外来的。

模型的 `<style>` 由 `figureCss.ts` 交给浏览器自己的 `CSSStyleSheet` 解析，再包进 `@layer figure { @scope ([data-fig="…"]) { … } }`：

- `figure` 是 `@layer reset, prose, figure` 里最后一层，模型的规则能盖过 prose 的默认样式，却盖不过应用自己未分层的规则；
- `@scope` 让选择器只在这一张图内生效，写 `body{…}` / `:root{…}` 会被改成图自己的根；`@keyframes` 名字按图编号，两张图都写 `spin` 也不会互相覆盖；`id` 和 `url(#…)`、`for`、`aria-*` 引用一起加前缀；
- 不用 CSS 选择器正则去读 CSS：字符串、注释、转义、嵌套都交给解析器。`@font-face` / `@property` 这类不能放进 `@scope` 的规则会被提到外面。

**流式期间就地长出来**：围栏每一帧都重新解析，半截标签由 parse5 补全；图的 `id` 只由位置决定（`scope` + 围栏序号），所以元素身份跨帧稳定，React 只补差量，滑块、动画和已展开的状态不会重置。正文里的 `$…$` 也会在图里排成公式；`style` / `code` / `pre` / `textarea` / `svg` 里的 `$` 不当公式。

## 色调、零件

**色调**：`:root` 里 `--tone-1 … --tone-5`（陶红、赭、苔绿、石板蓝、梅紫）各配一个 12% 的浅底 `--tone-N-wash`，与纸色、墨色、墨绿 accent 同一家族，低饱和、色相彼此可分，作为文字放在 `--paper` 上都 ≥ 4.5:1。`.t1`…`.t5` 给文字和 SVG（`currentColor` 的描边与填充）上色，`.w1`…`.w5` 是浅底；正文里的 `span/mark/strong/em`、KaTeX 公式项、图里的元素用同一套 class，同一个概念在三处同色。色调不是涂装：只给需要区分的词和形状上色。

**零件**（`.figure` 内，`@layer prose`）：`.cols` 自动换行的等宽列、`.compare` 左右对照（中间一道细线）、`.steps` 分步、`.flow` 横向流程（节点间带箭头）、`.kv` 键值、`.timeline` 竖向时间线、`.note` 旁注、`.chip` 小标签（正文里也能用）。它们和页面同一套语言：细线分隔、浅底强调，没有阴影、外框、圆角卡片。

`.prose` 是 `container-type: inline-size`，零件按**所在栏**的宽度折叠（分支面板比主栏窄，视口查询不知道这件事）：`.compare` 变纵向、`.flow` 变纵向并把箭头改成向下。图里的 range / checkbox / radio / button / select / output 都按页面风格重画，用 accent 色，不保留浏览器默认外观。

块级 SVG、图片、canvas 居中；句子里的小图标保持行内。驱动图的滑块由 `figureFence` 归成一行 `.figure-controls`，跟着居中，周围文字照常左对齐。表格用 `.table-wrap` 横滚，GFM 任务列表用 `accent-color` 对齐，KaTeX 显示公式自带横滚。

## 运行时

`figureKit.ts` 在启动时 `install` 一次，全部事件委托；模型的标记不能带脚本，交互靠属性声明：

- `data-link="x"`：悬停或聚焦任一个，同一条消息（`[data-msg]`）里所有 `data-link="x"` 的元素（正文、公式、SVG）得到 `data-linked`，CSS 负责高亮（文字给浅底，SVG 描边加粗）。公式里写 `\htmlData{link=x}{…}` / `\htmlClass{t1}{…}`，KaTeX 的 `trust` 只放行这两个命令。
- `data-var="k"`：`input` / `select` 的值写到最近 `[data-fig]` 的 `--k`，并填充同图里的 `[data-show="k"]`。
- `data-plot="sin(k*x)"` + `data-x` / `data-y`：按 `viewBox` 映射采样约 200 点算出 `d`，NaN、Infinity 和越界很远的点处断开；变量是 `x` 和同图 `data-var` 的当前值，变化即重算；`data-axes` 画坐标轴。表达式由 `expr.ts` 递归下降编译成闭包再反复求值，不用 `eval` / `new Function`。
- `.steps`：直接子元素是各步，运行时维护 `data-at` 和 `data-current`，CSS 只显示当前步并淡入；所有步叠在同一个格子里，图和按钮的位置不随步数变化。上一步 / 下一步 / `2 / 5` 由 `figureFence` 以 hast 追加，React 持有，运行时只处理点击和填计数。

运行时状态只放在 `data-*` 属性（和 `--k` 变量）上，不往 React 管理的元素加 class——React 更新 `className` 会把它冲掉。因为图是流式长出来的，一个按帧节流的 `MutationObserver` 负责给后来出现的控件、步骤和曲线做初始化；所有同步都是幂等的。

`<input value>` / `checked` 在 `figureFence` 里改成 `defaultValue` / `defaultChecked`，否则 React 会把控件当成受控的，滑块拖不动。图里的 `<a href="#x">`：`Markdown.tsx` 的 `Link` 对 `#` 开头的地址在页内平滑滚动到该元素，不改 `location.hash`；其他地址仍交给系统浏览器。

## widget 的定位

`widget` 用于需要脚本的交互（模拟、动画、拖拽、随机试验）；`data-var` / `data-plot` 能做的仍优先用它们，因为更轻。它是 `sandbox="allow-scripts"` 的 iframe（没有 `allow-same-origin`，拿不到本文档和 `window.api`），`referrerPolicy="no-referrer"`、CSP `default-src 'none'`（只放行内联样式、内联脚本与 `data:` / `blob:` 资源），高度通过 `postMessage` 上报并核对 `event.source`，上限 1400px。

为了不像一扇窗：挂载时对 iframe 自身 `getComputedStyle`，把最初的 `--ink*` / `--accent*` / `--tone-*` / `--rule*` / `--paper*` / `--margin*` / `--r-*` / `--read` / `--ui` / `--mono` / 实际字号、行高、字体写进 `srcdoc`，所以 widget 里的 `var(--accent)` 和正文是同一个值，分支面板里也跟着衬线；没有硬编码的色板。沙箱文档加载不到应用打包的 woff2，字体退回系统字体（原因和以后的修法在 `Figure.tsx`）。第一次高度上报之前 `opacity: 0`，之后淡入，不会先闪一块 150px 的空白再跳。

**换主题不重建文档。** `srcdoc` 每张图只构建一次。换主题时页面把新的 token 值 `postMessage` 进 iframe（iframe 里只接受 `event.source === parent` 的消息），引导脚本把它们设成 `document.documentElement` 上的内联自定义属性，更新 `data-theme` 和 `color-scheme`，然后在 `window` 上派发 `themechange` 事件。iframe 的脚本不会重跑，滑块位置、模拟进度、动画时间都留着；`getComputedStyle` 读到的已经是新值，所以照旧读变量的 widget 不用改。画在 canvas 上的东西要在 `themechange` 里重新读变量再重画；不监听这个事件的 widget 会保留旧颜色，直到它下一次自己重画——用 CSS 变量画的部件仍然会自己更新。

iframe 还在加载时收到的主题消息可能赶在监听脚本安装之前；每份文档在开始和 `load` 时都会报一次 ready，页面收到后按**当时**正在用的调色板再发一遍。所以加载中的图、以及因为屏幕外而还没加载的图，都会在加载后追上当前主题。消息只走 `postMessage`，目标 origin 仍是 `'*'`（沙箱是不透明源），监听方核对 `event.source`；沙箱和 CSP 与以前完全一样，没有新权限。iframe 自己的 `prefers-color-scheme` 跟随应用的主题，不是另一套 OS 设置：主进程把 `nativeTheme.themeSource` 设成同一个外观偏好。

## 安全

图示是模型写的标记，却生活在拥有 `window.api`（能批准磁盘写入）的渲染进程里，所以按不可信输入处理。规则集中在 `figureHtml.ts`，`figureFence` 和 `figureCss` 都调用它，避免标记和 CSS 两套判断漂移：

- **标签**：`script`、`iframe`、`object`、`embed`、`link`、`meta`、`base` 连内容丢掉；所有 `on*` 属性丢掉。
- **地址**：`url()` / `href` / `src` 等只允许同文档 `#…`、`data:image/…`、`mailto:`、`tel:`；链接另外允许 `http(s)://`，因为点链接交给系统浏览器；`javascript:`、`file:`、`//host` 一律去掉。
- **样式**：`style` 属性和 `<style>` 里的普通规则、动画关键帧不能含 `@import`、`expression()`、`behavior:`、`position: fixed | sticky`，每个 `url()` 按上面的地址规则逐个检查。
- **提升的规则**：`@font-face` / `@property` 必须放在 `@scope` 外面；当前这条提升路径没有经过 `cssIsSafe`，外部字体地址仍可能被请求。重建隔离边界时应先补这里。
- **id 与引用**：`id` 按图加前缀，`url(#…)`、`for`、`aria-*` 跟着改；两张图不会互相串。
- **裸 HTML**：围栏之外的模型标记仍走 `richText.ts` 的白名单；`sanitizeFigures` 只保留 Markdown 自己的标签、绘图原语和少量行内排版标签，`<svg>` 要有 `viewBox`、不能嵌套、不能超过大小和节点上限，流式期间还不渲染裸图；`<script>` / `<style>` / `foreignObject` / `iframe` / 表单控件等连内容丢弃。
- **公式**：KaTeX 只信任 `\htmlData` 和 `\htmlClass`，`\href` / `\url` / `\includegraphics` 不放行。
- **widget**：沙箱没有同源权限、没有网络、拿不到父页面；高度消息核对来源。

`figureHtml.ts` 的规则是当前接在渲染链路里的，不是留给以后的备用件；测试在 `tests/figureHtml.test.mjs`、`tests/richText.test.mjs` 和 `tests/figureFence.test.mjs`。

## 流式与选区

- 流式期间 `html` 图就地长出来；`widget` 拥有一个 iframe，重挂会重播，所以等整条回答结束才挂。
- 图就在回答的 DOM 里，所以划选图里的文字再开分支，与选正文没有区别（`body.contains(range.commonAncestorContainer)`）。
- 图示的 id 只由位置决定，半截围栏每一帧重新解析也不会把已经展开的步骤或滑块状态重置。

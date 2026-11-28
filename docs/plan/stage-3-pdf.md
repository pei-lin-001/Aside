# 第三阶段：PDF 与图片（技术设计）

> 2026-11-28 定稿，待实施。本文只写设计，不改源码。
>
> 对象是第二阶段的文件阅读页（`FileView.tsx`）。这一阶段不换阅读页的骨架：中栏仍是「页眉 + 纸面」，右栏仍是同一场对话，`✕` / `Esc` 仍关文件；只是纸面多两种东西——PDF 的页，和图片。PDF 的文字层、框选、锚点、摘录和会话格式是本文的重点。

---

## 一、范围

| 做 | 不做 |
|---|---|
| PDF 在 `FileView` 里按页读：一页一张纸，纵向滚动，fit-width 起步，可缩放 0.5–4 | PDF 大纲、页缩略图、页内搜索、批注、表单、链接跳转 |
| 文字层可选中；选中 → `旁问` → 以 `{ page, 页内文本偏移 }` 为锚点开旁问 | 跨页选择一个锚点；整篇 PDF 一个旁问 |
| 文字层上画 `--pdf-wash` 浅底；点浅底聚焦最新那条旁问 | 高亮持久化到 PDF 文件本身（不写回 PDF） |
| `框选` 模式或 `Alt` / `Option` 拖拽 → PNG → 以 `{ page, rect }` 为锚点开旁问，图片作为首问附件 | PDF 页面编辑、OCR、扫描件文字识别 |
| 图片（png / jpg / jpeg / gif / webp / svg）在纸面里看；栅格图支持框选；与 PDF 共用缩放 | 图片编辑、图片批注 |
| 其它二进制仍是 `不是文本文件` | 视频、音频、Office 文档 |

---

## 二、场景与决定

先按 `vision.md` 六.2 把会遇到的情况列出来，再看每一处怎么处理。

### 2.1 打开、关闭与切换

| 场景 | 处理 |
|---|---|
| 从路径、工具行、弹出层、⌘P 打开一份 PDF | 与文本文件同一条路：`doc:probe` 确认文件 → `doc:read` 读元数据 → `openFile()`。中栏换成 PDF，会话、流、右栏焦点都不动 |
| 打开一张图片 | 同上。`doc:read` 只返回 MIME、字节数、哈希和受限 URL，不返回字节数组 |
| 打开另一个文件 | `openFile()` 先清旧快照；旧的 PDF 文档、文字层、canvas 和协议 token 在 PDF 视图卸载时释放。旧文件的滚动位置仍在 `scrollMemory` |
| 同一份文件再点一次 | 直接返回；快照、页位置、选区都还在 |
| 关文件（`✕` / `Esc`） | 中栏回对话；右栏焦点保留（第二阶段已有规则）。PDF 销毁当前 loadingTask / `PDFWorker` 代理，底层 Worker 保留复用 |
| 切会话 / 新建对话 / 移除项目 | 关文件；移除项目时，若开着的文件属于它，一并关掉 |
| 文件在磁盘上变了（`doc:changed` / 窗口重新聚焦） | `reloadDoc()` → `doc:read`。哈希相同什么都不换；不同才重建 PDF / 图片。PDF 保留当前页，重新解析锚点 |
| 文件被删 | 页眉写 `文件不在了`，纸面只有一句错误；PDF 文档销毁 |
| 打开时读取失败 / PDF 损坏 / 有密码 | 页眉保留文件名，纸面一句错误；不弹全局提示 |
| 在 PDF 加载中切走 | 卸载时取消渲染、销毁 loadingTask；迟到的事件只写进已经作废的代次，不写当前快照 |
| 右栏正在流式回答时打开 PDF | 不停流；`openFile()` 不碰 `session` / `stream` / `focusThreadId` |
| 窄窗口（< 1040） | 右栏默认收起，页眉给 `对话`；页宽跟着中栏缩小；页眉动作不换行 |
| 旧会话（`schema` 1–3） | 照常读；新的 locator kind 在旧构建里被当作未知 kind 保留，`resolveAnchor()` 返回 `lost`，不会丢线程 |

### 2.2 右栏：仍然是同一场对话

右栏的规则完全沿用第二阶段（`rightPane()`）：

| 情况 | 右栏 |
|---|---|
| 有焦点 | 那条旁问（`layer: 'aside'`） |
| 没焦点，中栏是 PDF / 图片，`convoOpen` | 主对话 |
| 没焦点，其余 | 收起 |

PDF 不产生新的栏、不产生新的会话。PDF 里的旁问和文本文件里的旁问是同一个对象：`Anchor.kind === 'doc'`，`doc` 是那份 PDF，`locator` 是新的 PDF 定位。新旁问仍挂在右栏此刻显示的那条线程下，`after` 仍是创建那一刻父线程的最后一条消息。嵌套旁问、面包屑、`⑂` 树、输入框占位、`继承 N 条` 全部不用改。

### 2.3 中栏：PDF 的页

```
页眉：目录 / attention.pdf          3 / 12   框选   ✕
──────────────────────────────────────────────────────
        ┌──────────────────────────────┐
        │                              │
        │       第 1 页的纸             │  ← 一页一张纸
        │                              │
        └──────────────────────────────┘
                    24px
        ┌──────────────────────────────┐
        │       第 2 页的纸             │
        └──────────────────────────────┘
```

- 页眉沿用现有 `FileView` 的页眉：滚动区外，读者感觉上是固定的；内容从下面经 `.page-head::after` 淡出，不加分隔线。页眉动作与文件名同一基线。
- 页眉右侧：`3 / 12`（当前页 / 总页数，数据）、`框选`（模式）、`对话`（右栏收起时）、`✕`。
- 纸面区域是 PDF 页的堆栈。每页是一张 `--pdf-paper` 的纸，`--r-md` 圆角，`--shadow-sheet` 阴影（与 `.file-sheet` 同一浮起纸面），页与页之间 24px。页本身不带内边距：PDF 自己的页边距就是内容的一部分。
- 页的宽度是 `min(纸面可用宽度, var(--col))`；和文本纸面的内文宽度对齐。fit-width：页宽定了，页高按视口比例算。
- 页眉的 `3 / 12` 随滚动更新；只有一页时写 `1 页`。加载完成前不显示页数。
- 页堆栈里没有页脚、没有页码条、没有缩略图栏。读者要知道在哪一页，看页眉。

### 2.4 文字选择 → 锚点

一条 PDF 文字旁问的完整路径：

1. 页挂载后，用 `page.getTextContent({ includeMarkedContent: true, disableNormalization: true })` 取一次 `TextContent`。
2. 同一份 `TextContent` 同时交给 `TextLayer` 和本地的 `buildPageText()`。这样文字层里 `textDivs[i]` 的字符串、`textContentItemsStr[i]` 和页文本的偏移是同一份数据，不会因为两次提取的归一化不同而错位。
3. 读者划选。`watchSelection()` 已经能给出 `Range`；PDF 这边把 `Range` 的两端换算成「第几个文字项 + 项内偏移」，再换算成页文本偏移。
4. 同一页、非空选区 → 浮出 `⑂ 旁问`。两端不在同一页 → 不出现按钮（跨页不是这个阶段的锚点形状）。
5. 点 `旁问` → `buildPdfTextLocator()` 生成 locator，`forkDoc()` 以它开旁问。摘录用 `planPdfExcerpt()`：整页放得下就给整页，否则给锚点前后一窗。
6. 右栏显示引文；页上文字层里对应的字符区间画 `--pdf-wash`。
7. 点浅底 → 聚焦覆盖该处的最新旁问，并把右栏叫开。

锚点的形状见 4.1；解析见 4.4；摘录见 4.5。

### 2.5 框选 → 图片旁问

**进入方式**

- 页眉的 `框选` 是一个开关：按下后鼠标变十字，拖动就是框选；再按一次或 `Esc` 退出。`框选` 是标签，激活状态用底色 `--fill-hover` + `--ink`，不画彩色描边。
- `Alt`（macOS 上是 `Option`）+ 拖动随时可以框选，不必先按开关。
- `框选` 打开时，文字层暂时 `pointer-events: none` / `user-select: none`，拖动不会选中文字。

**一次框选**

1. `pointerdown` 在页上记下起点；`pointermove` 画临时选框：1px `--aside` 边 + `--pdf-wash` 半透明底，`--r-xs` 圆角。选框只是过程，松手就消失。
2. `pointerup` 时把起点和终点换算成页内归一化矩形 `{ x, y, width, height }`（0–1，以页面左上角为原点，按当前显示方向）。小于 4×4 CSS px 的拖动忽略。
3. 选框右下角浮出 `⑂ 旁问`，和文字选区的按钮是同一个 `.fork-pick`。点它才真正截图、存附件、开旁问——避免误拖产生旁问。
4. 截图成功后：`saveAttachment()` 存 PNG，`forkDoc()` 以 `{ kind: 'pdfRegion', page, rect, docHash }` 为锚点开旁问，`Thread.capture` 记住这个附件；右栏聚焦新旁问，`框选` 自动关掉。
5. 首问的输入框里预置这张图（不可移除），读者打字后发送；图作为首问附件走现有附件管线。模型不收图片时，缩略图降透明度、发送被现有 `attachmentRefusal()` 拦下并说明。
6. 旁问在右栏顶部显示 56px 的截图缩略图（`--thumb`）代替文字引文；点缩略图打开现有 `AttachmentViewer`。首问发出后，消息里还会按现有规则显示同一张图——顶部是锚点，消息里是真正发出去的东西，这份重复是诚实的，不额外藏。

**坐标为什么存归一化值**

页宽随窗口、右栏宽度和阅读栏宽变化；存 CSS px 会在窗口一变就错位。归一化矩形只依赖「这一页的显示方向」，不依赖缩放。PDF 页面旋转时，归一化坐标按 pdf.js 的 viewport（默认带页面旋转）计算，所以旋转页也能用。

**截图分辨率**

- 不截当前 canvas 的像素，而是按需要重新渲染这块 PDF：矢量内容重新渲染比放大已有 canvas 清楚。
- 目标：输出长边约 1600px，最少 2× 当前 CSS 尺寸，最多 8×；再受 2048px 长边、4 MP 面积、5 MB PNG 上限约束。
- 具体的 `captureScale` 计算放在纯函数 `pdfCrop.ts`，可测。
- PNG 超过 5 MB 时改用 JPEG q0.85；仍超过就按 0.75 递减尺寸。上限与现有 `IMAGE_MAX_EDGE` / `IMAGE_MAX_BYTES` 一致。
- 页面的背景按 `--pdf-paper` 渲染（从 :root 读，不在 TS 里写颜色），不带应用主题色；图表和照片的颜色不被深色主题改掉。

### 2.6 图片

- png / jpg / jpeg / gif / webp / svg 在 `FileView` 的纸面里看，`<img>` 铺在 `.file-sheet` 上，`max-width: 100%`，宽度跟着纸面；高度超过纸面可用高度时由滚动区接住，小图按原尺寸居中，不放大。
- 透明图放在 `--pdf-paper` 上，不放棋盘格；`<img>` 不执行 SVG 里的脚本。
- GIF 照常动；框选截到的是当前帧。
- 页眉右侧：`1200 × 800`（图片自然尺寸，数据）、`框选`（仅栅格图）、`对话`、`✕`；SVG 不显示 `框选`。
- 栅格图支持框选：矩形按图片自然像素裁剪，输出分辨率不超过原图；`drawImage` 从当前 `<img>` 画到 canvas，带透明度；存 PNG。锚点是 `{ kind: 'imageRegion', rect, docHash }`，`Thread.capture` 与 PDF 框选共用。
- SVG 只读：`<img>` 的外部引用、字体、脚本行为受浏览器限制；把 SVG 光栅化再框选会引入 taint / 外部资源问题，收益也不大，所以这一版不做。
- 图片区域旁问的右栏顶部同样显示截图缩略图；首问带图。

### 2.7 空、坏、大、怪

| 情况 | 处理 |
|---|---|
| 扫描件（没有文字层） | 页照常显示；划选不出现 `旁问`；框选仍可用。不加「没有文字」的说明句 |
| 加密 PDF | `PasswordException` → `PDF 有密码：先解除密码再打开`；不做密码输入框。`doc:read` 仍成功，错误由 `PdfView` 自己的状态显示，页眉保留文件名 |
| 损坏 PDF | `PDF 读不出来：文件可能已损坏`；同上，`PdfView` 错误状态，不把 `openDoc` 打成读取失败 |
| 0 页 / 解析失败 | 同上；页眉不显示页数 |
| 页面尺寸不一 | 先按第一页比例占位；每页挂载后按自己的比例修正。滚动位置以页锚点保存，修正时尽量保持当前页 |
| 旋转页 | 文字层、选框、截图都用 pdf.js 的 viewport（含页面旋转）；纯矩形换算测试覆盖 0 / 90 / 180 / 270 |
| 大页面 / 高 DPR | canvas 面积封顶 16 MP、单边 8192；超了自动降 DPR，不报错 |
| 300 页的书 | 只挂载视口附近 ±1 屏的页；远页只留占位和页代理；文字层只给挂载页 |
| 超大文件 | PDF > 512 MB、图片 > 64 MB 在 `doc:read` 拒绝，写 `文件太大，换个小一点的`；图片像素 > 80 MP 在渲染层拒绝 |
| 二进制但不是 PDF / 图片 | 保持 `不是文本文件：<path>` |
| 空 PDF 页 / 空白页 | 空白纸；没有文字层就没有选区 |
| 旧会话里的未知 locator | 保留，不丢线程；标记不画，`原文已改动` 不瞎写 |

---

## 三、pdf.js 集成（Electron + Vite）

### 3.1 包里有什么（6.5.438）

已安装的 `pdfjs-dist@6.5.438`：

| 文件 / 目录 | 大小 | 用途 |
|---|---|---|
| `build/pdf.mjs` / `pdf.min.mjs` | 872 KB / 464 KB | 显示层；导出 `getDocument`、`GlobalWorkerOptions`、`TextLayer`、`OutputScale`、`PDFWorker` 等 |
| `build/pdf.worker.min.mjs` | 1.2 MB | worker；单独加载，不进入口 chunk |
| `web/pdf_viewer.mjs` | 316 KB | 完整 viewer（`PDFViewer` / `PDFPageView` / `TextLayerBuilder`）；**不用** |
| `web/pdf_viewer.css` | 168 KB | viewer 的样式；**不整份引**，只拷 `.textLayer` 的结构规则 |
| `cmaps/` | 1.6 MB | CJK 等预定义 CMap（`.bcmap`） |
| `standard_fonts/` | 816 KB | 非嵌入标准字体（`.pfb`） |
| `wasm/` | 1.4 MB | JPX / JBIG2 / QCMS 等 |
| `iccs/` | 20 KB | ICC 颜色配置 |

关键点：`TextLayer` 从 `pdf.mjs` 就能拿到，不需要 `web/pdf_viewer.mjs`。本设计只用显示层 + 自己写的页堆栈，节省 316 KB viewer 代码和 168 KB CSS。

`TextLayer` 的接口（`types/src/display/text_layer.d.ts`）：

```ts
new TextLayer({
  textContentSource: TextContent | ReadableStream,
  container: HTMLElement,
  viewport: PageViewport
})
textLayer.render(): Promise<void>
textLayer.update({ viewport }): void
textLayer.cancel(): void
textLayer.textDivs: HTMLElement[]        // 和 textContentItemsStr 一一对应
textLayer.textContentItemsStr: string[]
```

`TextLayer` 的内部用 CSS 变量 `--total-scale-factor`、`--scale-round-x/y`、`--font-height` 定位；这些规则从 `web/pdf_viewer.css` 的 `.textLayer` 块里拷最小一份到 `styles.css`，颜色改成应用的 token。不要整份引 `pdf_viewer.css`：它带着 viewer、annotation、editor 的样式和写死的颜色。

### 3.2 懒加载与 chunk

- 入口不 import `pdfjs-dist`。`FileView` 只静态 import 一个很小的 `PdfView`；`pdfjs-dist` 和 worker 都在第一次打开 PDF 时动态加载：

```ts
// src/renderer/src/pdf.ts
let pdfjs: typeof import('pdfjs-dist') | undefined
let worker: Worker | undefined

export async function loadPdfjs() {
  pdfjs ??= await import('pdfjs-dist')
  if (!worker) {
    const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
    try {
      // workerPort：避开 pdf.js 在 file:// 下把 workerSrc 包成 blob 再 import 的路径。
      worker = new Worker(workerUrl, { type: 'module', name: 'pdfjs' })
      pdfjs.GlobalWorkerOptions.workerPort = worker
    } catch {
      // 兜底：交给 pdf.js 自己处理；失败时它有 fake worker。
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
    }
  }
  return pdfjs
}
```

- `?url` 是 Vite 的静态资源导入：开发时是 `/@fs/...`，构建时是带哈希的 `assets/pdf.worker-*.mjs`。worker 本身不进入口 chunk。
- 生产窗口是 `file://`（`index.ts` 的 `win.loadFile`）。`workerSrc` 在 `file://` 下会走 pdf.js 的 `getWorkerSrc()`：`isSameOrigin(file://…)` 为假，它会用 Blob 包一层再 `import("file://…")`。这条路径在 Chromium 里不可靠，所以优先 `workerPort`，直接把 Vite 给的 URL 交给 `new Worker(..., { type: 'module' })`。若 Electron 版本不接受 file:// worker，`catch` 后仍能退回 pdf.js 的 fake worker；性能目标会掉，功能还在。
- 一个 worker 复用整场应用：打开下一份 PDF 不重新建 worker；关闭或换文件时销毁当前 loadingTask / `PDFWorker` 代理，底层 `Worker` 保留（`PDFWorker.destroy()` 不 terminate 外部 `workerPort`）。打开新 PDF 前先 `await` 旧文档的销毁，避免同一个 `workerPort` 上同时有两个 `PDFWorker`。worker 在应用退出时随进程结束。
- 入口 chunk 目标：不增加，或只增加 `PdfView` / `pdf.ts` 的几十 KB。构建后看 `out/renderer/assets/index-*.js`，和现在测得的 1.18 MB 比；pdf.js 应出现在独立的 `assets/pdf-*.js` 和 worker 文件里。
- 不给 pdf.js 加 `optimizeDeps.exclude`：默认预打包更利于开发时的重复打开；它只在第一次动态 import 时发生。

### 3.3 CMaps、标准字体、wasm 的打包路径

这三样是文件，不是 JS，不能靠 Vite 的 `?url` 逐个列——CMap 有上百个，PDF 用哪一个在运行时才知道。做法：

1. `electron.vite.config.ts` 里加一个本地小插件 `pdfjsAssets()`（不引新依赖）：
   - `writeBundle(options)` 时把 `pdfjs-dist/{cmaps,standard_fonts,wasm,iccs}` 递归复制到 `out/renderer/pdfjs/` 下；
   - 目录从 `pdfjs-dist` 包解析，不写死 `node_modules` 路径；
   - `out/**` 已经在 `electron-builder.yml` 的 `files` 里，打包会带上；`asar` 内 `fs.readFile` 可读，不需要 `asarUnpack`。
2. 主进程注册自定义协议 `aside://pdfjs/...`，从 `out/renderer/pdfjs/`（打包后）或 `node_modules/pdfjs-dist/`（开发时）读取。见 3.4。
3. `getDocument()` 的参数：

```ts
getDocument({
  url,                                   // aside://doc/<token>?v=<hash>
  cMapUrl: 'aside://pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: 'aside://pdfjs/standard_fonts/',
  wasmUrl: 'aside://pdfjs/wasm/',
  iccUrl: 'aside://pdfjs/iccs/',
  useSystemFonts: true,
  // 自定义 scheme 不是 http(s)，pdf.js 的 useWorkerFetch 会算成 false；
  // 它在主线程 fetch 这些文件再交给 worker，功能不受影响。
})
```

- CJK：CMap 是嵌入了 CID 字体但没有 ToUnicode 的 PDF 能不能选出字、复制出字的关键；标准字体覆盖没有嵌入的 Helvetica / Times；wasm 覆盖 JPX / JBIG2 扫描图。
- 路径都以 `/` 结尾：`getFactoryUrlProp()` 会检查，缺尾斜杠直接抛错。
- `aside://` 的响应要带正确 MIME：`.wasm` 用 `application/wasm`，`.bcmap` / `.pfb` / `.icc` 用 `application/octet-stream`。

### 3.4 字节怎么到渲染层：自定义协议，不走 IPC

| | ArrayBuffer over IPC | 自定义协议（选定） |
|---|---|---|
| 300 页 / 100 MB 的书 | 主进程读全量 → 结构化克隆 → 渲染层；PDF worker 再持一份；峰值内存 2–3 倍 | pdf.js 按 Range 取块；主进程流式读；只有用到的页和块进内存 |
| 图片 | 需要 Blob URL，关闭时 `revokeObjectURL`；大图仍要全量 | `<img src="aside://…">` 直接由 Chromium 取；不用管 URL 生命周期 |
| 刷新 | 每次重新拷全量 | URL 带 `?v=<hash>`；`Cache-Control: no-store`；重新打开即可 |
| 哈希 | 可以在同一次 IPC 里带回 | 主进程 `doc:read` 流式算哈希，单独返回 |
| 安全边界 | 主进程校验后把字节交给渲染层 | 每次 Range 请求都重新校验 token + `existingInside`；渲染层拿不到任意路径 |
| 复杂度 | 低 | 多一个协议注册、Range 解析、CORS 头；但都是纯函数 + 主进程几行 |

**决定：PDF 和图片的字节走自定义协议 `aside://doc/...`；IPC 只传元数据（MIME、字节数、哈希、URL、token）。**

理由：

1. PDF 是唯一真正需要 Range 的正文；把 100 MB 拷进渲染层再解析，和「读论文」这个场景不匹配。
2. 协议 URL 让 pdf.js 的 `getDocument({ url })` 和图片的 `<img>` 都用同一条路；不需要 Blob 生命周期。
3. 主进程每次请求都重新做 containment，比「IPC 时校验一次、之后字节在渲染层」更接近 `doc:read` 现在的边界。
4. 文件变了，换 `?v=<hash>` 就能让 Chromium 的缓存失效；不需要自己实现缓存层。

IPC 仍负责：`doc:read` 的元数据和哈希、`doc:release`、`doc:watch` / `doc:changed`。字节**不**经过 `ipcRenderer.invoke`。

### 3.5 自定义协议 `aside://`

```ts
// app.whenReady() 之前
protocol.registerSchemesAsPrivileged([{
  scheme: 'aside',
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true
  }
}])
```

两个 host：

| URL | 作用 |
|---|---|
| `aside://doc/<token>?v=<hash>` | 一份打开着的项目文件（PDF / 图片） |
| `aside://pdfjs/<相对路径>` | pdf.js 的 cmaps / standard_fonts / wasm / iccs |

`aside://doc`：

- `doc:read` 为这次打开生成一个随机 128-bit token，保存在主进程的 `Map<token, { projectId, path, mime, expires }>` 里。同一份文件在打开期间复用同一个 token；`doc:release` 删除；过期时间兜底。
- 请求进来：token 查表 → `projectRootOf(projects, projectId)` → `existingInside(root, path)` → `stat().isFile()`。任何一步失败返回 404 / 403，不泄漏路径。
- 只服务 `doc:read` 已经认作 PDF / 图片的文件；不服务目录、不支持列目录。
- `GET` 支持单段 `Range: bytes=start-end`（含 `bytes=-N`），返回 `206` + `Content-Range` + `Accept-Ranges: bytes`；没有 Range 返回 `200` 全量；`HEAD` 只回头。
- `Content-Type` 取 token 记录里的 MIME（没有扩展名的 PDF 也正确）；`Cache-Control: no-store`；`X-Content-Type-Options: nosniff`；`Cross-Origin-Resource-Policy: cross-origin`；`Access-Control-Allow-Origin: *`（pdf.js 的 fetch 从 `file://` 页面发出，是跨源）。
- 文件名不进响应头；URL 里只有 token，没有路径。

`aside://pdfjs`：

- 只读；路径 `resolve` 后必须落在 pdf.js 资源根内；拒绝 `..`、绝对路径、符号链接出去。
- 开发时根是 `node_modules/pdfjs-dist`；打包后根是 `out/renderer/pdfjs`。
- 不需要 Range；文件小。

**CSP**：应用现在没有 CSP，这一阶段不新增。将来如果加，至少要允许：`worker-src 'self' blob:`（worker）、`img-src 'self' data: blob: aside:`（图片与 PDF 缩略图）、`connect-src 'self' aside: https:`（pdf.js 的 CMap/font/wasm fetch 与模型请求）、`font-src 'self' data: aside:`（pdf.js 字体）。在 `file://` 下 `'self'` 对自定义 scheme 的语义要实测，所以不要把 CSP 和这一阶段捆在一起。

### 3.6 页渲染、DPR 与虚拟化

- `PdfView` 拿到的 PDF 文档是 `PDFDocumentProxy`；页是 `PDFPageProxy`。
- 页宽：`pageWidthCss = min(scrollerInnerWidth, var(--col))`；`scale = pageWidthCss / page.getViewport({ scale: 1 }).width`。
- canvas 像素：`OutputScale` 按 `devicePixelRatio`；用 `outputScale.limitCanvas(width, height, MAX_CANVAS_PIXELS, MAX_CANVAS_EDGE)` 封顶（16 MP / 8192 px）。`canvas.width = floor(cssWidth * sx)`，`canvas.style.width = cssWidth + 'px'`；`page.render({ canvas, viewport, transform: [sx,0,0,sy,0,0] })`。
- canvas 的背景色从 `getComputedStyle(document.documentElement).getPropertyValue('--pdf-paper')` 读一次，传给 `page.render({ background })`；这样 canvas 和页纸边缘是同一个暖白，不在 TS 里再写一个颜色常量。框选截图用同一个背景色。
- 文字层：同一份 `TextContent` → `new TextLayer({ textContentSource, container, viewport })`；页容器是 `position: relative`，文字层 `inset: 0`。把 `--scale-factor` 设在页容器上，CSS 里 `--total-scale-factor: calc(var(--scale-factor) * var(--user-unit))`，`--user-unit: 1`，`--scale-round-x/y: 1px`。
- 文字层还补 `TextLayerBuilder` 的选区守卫：容器底部一个 `.endOfContent`，在页上 mousedown 时给文字层加 `.selecting`，mouseup 去掉；否则从页面空白处拖动会把整页选进去。只抄这一小段行为和 CSS，不 import `web/pdf_viewer.mjs`。
- 页渲染时 `annotationMode: AnnotationMode.DISABLE`：这一阶段不画批注 / 表单，页面内容照常渲染，避免表单控件画在 canvas 上却不能交互。
- 虚拟化：
  - `IntersectionObserver`，根是 `file-scroll`，`rootMargin: '100% 0px'`；只挂载视口上下各一屏的页。
  - 未挂载的页是占位 `div`，高度按第一页比例估；挂载后按真实比例修正。
  - 离开范围的页：`renderTask.cancel()`、移除 canvas、`textLayer.cancel()`、清文字层 DOM；页代理保留。`PDFPageProxy.cleanup()` 只对已远离且没有被锚点引用的页调用，避免反复解析。
  - 页文本缓存最多 48 页（LRU）；锚点页超出缓存时按需重取。
- 缩放：读者可以缩放，倍数相对 fit-width：`1` 就是这一版的页宽，范围 `0.5–4`。所有尺寸只有一个来源：有效页宽 = fit 宽 × zoom；页高、页间距、canvas 分辨率、文字层的 `--scale-factor` 和框选坐标都从这个数来，没有第二条尺寸路径。
  - 输入：触控板捏合（`wheel` + `ctrlKey`，`passive: false`），以指针为锚点；⌘= / ⌘- / ⌘0 走离散档位 `0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4`，以视口中心为锚点；页眉 `− 100% +`，百分比相对 fit，点数字回到 fit。快捷键只在 PDF / 图片文件视图可见、焦点不在输入框时生效；应用菜单不再保留 `zoomIn` / `zoomOut` / `resetZoom` 角色，否则整窗缩放会和文件缩放同时发生。
  - 捏合时只给页栈加 CSS transform，不重渲染 canvas；约 150 ms 静止后才提交真实页宽并重渲染。新位图完成前旧位图拉伸占位，canvas 的尺寸切换和绘制在同一次任务里，不出现空白页。
  - 缩放后保持读者位置：捏合锚在指针下的文档点，键盘和页眉锚在视口中心；纵向仍用「页号 + 页内比例」恢复，横向按新旧页宽的比例。
  - `zoom < 1` 页窄于阅读栏，居中；`zoom > 1` 页以阅读栏中心为心继续向左右长，左沿到滚动区左内边距（`--page-pad`）后钉住，只向右溢出；超过中栏宽度后整个页栈横向滚动，页眉和渐隐不动。
  - 左沿在 `scrollLeft: 0` 处就是页的左沿（左内边距之外没有第二层居中留白）；滚动宽度在页的右端补同样的 `--page-pad`（`.doc-tail`），最右端与最左端的留白一致。缩放锚点和页的左沿用同一个 `pageOrigin` 计算，连续，不在阅读栏宽 / 中栏宽处跳。
  - 缩放按文件记在内存里（本窗口会话）；另一个文件用自己的记忆值，没记过就是 fit。
  - 图片共用同一套：档位、锚点、页眉百分比、横向滚动；小于阅读栏的图片在 fit 时保持原始尺寸，不放大。页眉仍显示图片像素尺寸。
- 页跳转：页眉的 `3 / 12` 点数字变成输入框，Enter 跳到该页顶部，Esc / 失焦取消，越界夹到 `1..numPages`。
- fit-width 变化（窗口或右栏宽度）时，可见页重新渲染 canvas **和文字层**；`TextLayer.update({ viewport })` 只更新内部 scale，容器尺寸仍是构造时 `setLayerDimensions()` 设的，不能只调 update 就以为页宽变了。重挂载前记下当前页和页内比例，重排后恢复。
- 页眉页数：`PDFDocumentProxy.numPages`；当前页由 `pageTops` + `scrollTop` 算，滚动时用 `requestAnimationFrame` 节流。

---

## 四、数据与锚点

### 4.1 `DocLocator` 增加三种

```ts
export interface DocRect {
  /** 0–1，相对当前显示页的左上角。 */
  x: number
  y: number
  width: number
  height: number
}

export type DocLocator =
  | { kind: 'whole' }
  | {
      kind: 'text'
      start: number
      end: number
      lineStart: number
      lineEnd: number
      text: string
      before: string
      after: string
      docHash: string
    }
  | {
      kind: 'pdfText'
      /** 1-based 页号。 */
      page: number
      /** 页文本偏移，UTF-16 code units；页文本由 buildPageText() 定义。 */
      start: number
      end: number
      /** 1-based，页文本内的行号；只用于摘录和调试。 */
      lineStart: number
      lineEnd: number
      /** 选中的页文本，截到 SELECTION_MAX；定位时按它搜索。 */
      text: string
      before: string
      after: string
      /** PDF 原始字节的 SHA-256。 */
      docHash: string
    }
  | {
      kind: 'pdfRegion'
      page: number
      rect: DocRect
      docHash: string
    }
  | {
      kind: 'imageRegion'
      rect: DocRect
      docHash: string
    }
```

- `pdfText` 的 `text` / `before` / `after` 与 `text` 版同义，只是文本域从整份文件换成一页；`before` / `after` 各 48 字符。
- `pdfRegion` / `imageRegion` 没有 `text`；它们靠 `rect` 和页存在性定位。
- 页文本的定义（必须和渲染、测试一致）：

```ts
/** 一个页的文字项，按 TextLayer 的同一顺序。 */
export interface PageText {
  text: string
  /** starts[i] = 第 i 项在 text 里的起始偏移；和 textDivs 一一对应。 */
  starts: number[]
  /** 每项自己的文本，长度用于项内偏移。 */
  items: string[]
  /** 是否在项后补一个换行（TextItem.hasEOL）。 */
  eol: boolean[]
}

export function buildPageText(items: readonly TextItem[]): PageText
```

规则：

1. 只取 `typeof item.str === 'string'` 的项，顺序与 `TextLayer.textContentItemsStr` 完全一致（包括空字符串项）。
2. 项与项之间**不额外插空格**；只有 `item.hasEOL` 为真时补一个 `\n`。PDF 的文字项本身带着该有的空格；凭空插空格会让 CJK 文本和 `locator.text` 的搜索失真。
3. 页文本偏移是 UTF-16 code units；行号从 1 开始，只数 `\n`。

### 4.2 选择 → 页文本偏移

```ts
/** 选区一端：第几项、项内第几个 UTF-16 code unit。 */
export interface PagePoint {
  item: number
  offset: number
}

/** 把 DOM 选区两端落到页文本上；同页才返回。 */
export function pageRangeOf(input: {
  start: PagePoint
  end: PagePoint
  pageText: PageText
}): { start: number; end: number } | null

/** 选中的页文本 → locator；空选区 / 越界退成 whole（和文本文件的 buildTextLocator 一致）。 */
export function buildPdfTextLocator(input: {
  page: number
  pageText: PageText
  start: number
  end: number
  docHash: string
}): DocLocator
```

DOM 一侧（在 `PdfView` 里，不进纯模块）：

- 文字层渲染完后，给每个 `textDivs[i]` 写 `data-text-index="i"`（只用于调试和查找；选择换算优先用数组下标）。
- 选区端点若是文字节点：`span = node.parentElement.closest('[data-text-index]')`，`i = Number(span.dataset.textIndex)`，`offset = range.startOffset / endOffset`。
- 端点若是元素：取端点所在的子节点，落在某个 span 前就是该 span 的 `offset = 0`；落在 span 后就是前一项的末尾。
- 两端都换算成 `PagePoint`，再按 `pageText.starts` 变成页文本偏移；反向选择在 `pageRangeOf()` 里排序。
- 两端页号不同 → 不出现 `旁问`。
- `locator.text = pageText.text.slice(start, end)` 再截到 `SELECTION_MAX`（4000）；`thread.quote` 用同一份字符串剪出来的文本，保证右栏引文和搜索文本逐字一致。

### 4.3 为什么 `textDivs` 与 `textContentItemsStr` 能对齐

`pdf.mjs` 的 `TextLayer.#processItems()` 对每个有 `str` 的 item 都 `textContentItemsStr.push(item.str)` 并 `#appendText(item)`，后者无条件 `#textDivs.push(textDiv)`；空字符串项也会进 `textDivs`，只是 `hasText: false` 不 append 到 DOM。所以：

- `textDivs.length === textContentItemsStr.length`；
- 下标就是 `TextContent.items` 过滤掉 marked-content 后的顺序；
- 页文本也用同一份过滤顺序构建，三者的下标一致。

这条是硬约束：以后如果换 pdf.js 版本，先跑 `tests/pdfText.test.mjs` 的「数组对齐」用例，再改渲染。

### 4.4 解析锚点

`anchor.ts` 现在的 `resolveAnchor()` 只认 `whole` / `text`；PDF 新增一个纯模块 `pdfAnchor.ts`，不把 pdf.js 拖进纯逻辑。把 `anchor.ts` 里的 `findAll()` / `contextMatches()` 抽成可复用的 `findTextAnchor()`，`text` 和 `pdfText` 共用同一套「全篇找、上下文筛、取最近」规则，不复制两份。

```ts
export type PdfAnchorState = 'exact' | 'moved' | 'lost'

/** 页文本还没取到：不是 lost，只是现在不能判断；界面先不画、不写 `原文已改动`。 */
export interface PdfTextResolution {
  state: PdfAnchorState | 'unknown'
  range?: { start: number; end: number }
}

export function resolvePdfTextAnchor(
  locator: Extract<DocLocator, { kind: 'pdfText' }>,
  pageText: PageText | undefined,
  pageCount: number
): PdfTextResolution

export function resolvePdfRegionAnchor(
  locator: Extract<DocLocator, { kind: 'pdfRegion' }>,
  pageCount: number,
  docHash: string
): PdfAnchorState

export function resolveImageRegionAnchor(
  locator: Extract<DocLocator, { kind: 'imageRegion' }>,
  docHash: string
): PdfAnchorState
```

`resolvePdfTextAnchor` 的规则，按「越确定越先」：

1. `page < 1 || page > pageCount` → `lost`。
2. `pageText === undefined`（这一页还没提取）→ `unknown`；不画标记，也不写 `原文已改动`。
3. 页文本为空（扫描页 / 这一页确实没有文字）→ `lost`。
4. `locator.text` 为空 → `lost`。
5. 当前页文本在 `start..end` 的切片等于 `locator.text` → `exact`（即使 `docHash` 变了，文本没变就是没变）。
6. 否则在当前页文本里找 `locator.text`；用去空白差异的 `before` / `after` 筛重复；筛到多处或一处不剩时取离原 `start` 最近的一处 → `moved`。
7. 当前页里找不到 → `lost`。**不跨页搜索**：一句话在 300 页的书里可能出现在别处，跨页找会把旁问标到不相干的地方；页号本身也是锚点的一部分。
8. 结果不写回 locator；同一份输入每次算同样的结果。

`resolvePdfRegionAnchor`：

- 页不存在 → `lost`；
- 页存在 → `exact` if `docHash` 相同，否则 `moved`。`rect` 是位置，不是内容；文件变了，位置仍然画得出来，缩略图仍是当时那一块，所以不因为哈希不同就藏掉。
- 页眉的 `原文已改动` 只在 `lost` 时出现；`moved` 的矩形旁问不写这句话。

`resolveImageRegionAnchor`：哈希相同 `exact`，不同 `moved`；图片还在就画框。

`resolveAnchor()` 保持现状：`whole` / `text` 照旧，未知 kind 一律 `lost`。旧构建读新 locator 时就是这条路径，不会崩。

页文本按需提取：某页挂载时提取；某条 PDF 文字旁问在右栏被聚焦时，提取它那一页。不在一打开 PDF 时批量提取所有锚点页——一本 300 页的书如果有几十条旁问，批量提取会在打开时卡住。还没提取的锚点返回 `unknown`，界面先不画；页挂载或聚焦后再画，不会把 `unknown` 误写成 `lost`。

### 4.5 摘录：PDF 文字旁问

`DocumentExcerpt` 加一个可选页号：

```ts
export interface DocumentExcerpt {
  title: string
  text: string
  mode: 'whole' | 'lines'
  fromLine?: number
  toLine?: number
  /** PDF 专用：这些文本来自第几页（1-based）。 */
  page?: number
}
```

`excerptText()` 的输出：

```
文件：papers/attention.pdf
第 3 页：
<整页文本>

文件：papers/attention.pdf
第 3 页 · 第 12–131 行：
<页文本窗口>
```

旧数据没有 `page` 时输出保持不变；`normalizeExcerpt()` 只多做一条：`page` 存在时必须是 ≥1 的整数，否则丢掉整个 excerpt（线程其余部分保留）。

`planPdfExcerpt()`（`src/renderer/src/documentContext.ts`，和 `planExcerpt()` 并列）：

```ts
export function planPdfExcerpt(input: {
  title: string          // normalizeDocPath(doc.path)
  page: number           // 1-based
  pageText: string       // buildPageText().text
  locator: Extract<DocLocator, { kind: 'pdfText' }>
}): DocumentExcerpt | undefined
```

规则：

1. 页文本为空 → `undefined`（扫描页没有可带的文字；这种页也不可能有文字旁问）。
2. 整页（含 `文件：…` / `第 N 页：` 两行）`estimateTokens ≤ EXCERPT_TOKENS` → `mode: 'whole'`，`text` 是整页。
3. 否则取锚点前后 `WINDOW_LINES / 2` 行、总价不超过 `WINDOW_TOKENS`、再硬截到 `EXCERPT_MAX_CHARS`；`mode: 'lines'`，`fromLine` / `toLine` 是页内行号。
4. 页文本没有 Markdown 标题，所以不做 `headingLines()` 吸附；只按行窗口和 token 预算收。
5. 结果在创建旁问时算好、存进 `thread.excerpt`，之后逐字节重放。文件后来改了，旁问仍按当时的这一页回答。

**为什么不是整份 PDF**：300 页的书放不进 2000 token；而整份 PDF 作为附件发给模型是另一条路（现有附件管线），会按协议受限、按页收费，且首问字节不稳定。这一阶段 PDF 文字旁问只带「这一页的一窗」。

### 4.6 框选旁问的首问

- 锚点：`{ kind: 'pdfRegion', page, rect, docHash }` 或 `{ kind: 'imageRegion', rect, docHash }`。
- 文件名用 `<文件名去扩展名>-p<页>.png`（图片用 `-crop.png`），读者和模型都能从名字看出是哪一页 / 哪一块；名字只是标签，不参与定位。
- 没有 `DocumentExcerpt`；材料是图片附件。
- `Thread.capture?: AttachmentRef` 存这张 PNG 的引用；创建旁问时写入，首问的附件从它来。
- 首问的提示词不能再写「读者在文件里划出了这一段」：新增 `CAPTURE_ASIDE_PROMPT`，大意是「读者在文件里框出了一块来问你；先看清这块图里是什么（公式 / 图 / 表 / 版式），再针对它回答；不要复述整篇」。`walk()` 按 locator kind 选 `documentNote` / `captureNote`。
- 首问的图片附件走 `saveAttachment()` → `node.attachments`；视觉闸门、5 MB 图片上限、20 MB 总上限、模型不收图片时的降透明度与拒绝文案都沿用现有 `attachments.ts` / `Composer` / `admit`。
- `entryCost()` / `contextSize()` 已经用 `attachmentsTokens(node.attachments)` 计图片；框选旁问的首问附件和普通图片附件同价。
- 首问可以只有图没有字：`withQuote()` 在 `content` 为空时不要留末尾的空行；图片附件本身就是材料。

### 4.7 附件 GC 与持久化

- 附件存储是内容寻址的 `userData/attachments/<sha256>.<ext>`；`saveAttachment()` 已经能把 PNG 存进去；`SentAttachments` / `AttachmentThumb` / `AttachmentViewer` 已经能按 `AttachmentRef` 读回并显示。**不需要新的存储格式。**
- 现有 `referencedAttachmentIds(session)` 只扫 `node.attachments`。框选旁问在「已创建、还没发首问」时只有 `thread.capture` 引用这张图；如果不改它，下一次 GC 会删掉正在草稿里的截图。必须把 `thread.capture` 也算进去：

```ts
for (const thread of Object.values(session.threads ?? {}))
  if (thread.capture?.id) out.add(thread.capture.id)
```

- `sessionIndex` 的 `attachmentIds` 来自同一个函数，索引版本不用动（条目字段形状没变；旧会话没有 capture）。`settleAttachments()` 也会因此把 capture 从 pending 里释放。
- 会话文件只存 `AttachmentRef`，不存字节；截图和普通图片附件同一条生命周期。
- 读者在首问发送前不能从托盘移除 capture（它是这条旁问的锚点材料）；要换一块就关掉旁问重新框。这样不需要「删除 capture」的会话写回，也不会出现「锚点还在、图没了」的半条旁问。

---

## 五、会话格式

### 5.1 `SESSION_SCHEMA = 4`

- 写：`storedSession()` 写 `schema: 4`；`anchor` 原样写；`forkFromNodeId` 仍按旧规则派生（PDF 锚点是 doc 锚点，写 `null`）。
- 读：`normalizeSession()` 继续不看版本号；三种新 locator 逐个校验；未知 kind 照现有规则保留（`anchorFrom()` 的兜底），不丢线程。
- 老构建读到 `schema: 4`：它本来就不看版本号；新 locator kind 被当作未知 kind 保留，`resolveAnchor()` 返回 `lost`；`thread.capture` 作为未知字段随线程读写，不会丢。新构建读到 1–3 也照常。
- `INDEX_VERSION` 不动（2）：会话索引条目只读 `doc` / `usage` / `attachments`；PDF locator 不进索引。

### 5.2 校验

| 字段 | 规则 | 坏值 |
|---|---|---|
| `pdfText.page` | 整数 ≥ 1 | 丢 locator（线程、引文保留） |
| `pdfText.start/end` | 整数，0 ≤ start < end | 丢 locator |
| `pdfText.lineStart/lineEnd` | 整数，1 ≤ start ≤ end | 丢 locator |
| `pdfText.text` | 非空字符串 | 丢 locator |
| `pdfText.before/after` | 字符串（可为空） | 丢 locator |
| `pdfText.docHash` | 字符串 | 丢 locator |
| `rect.x/y` | 有限数，0 ≤ x/y ≤ 1 | 丢 locator |
| `rect.width/height` | 有限数，0 < width/height ≤ 1，x+width ≤ 1，y+height ≤ 1 | 丢 locator |
| `page`（region） | 整数 ≥ 1 | 丢 locator |
| `excerpt.page` | 整数 ≥ 1 | 丢整个 excerpt |
| `thread.capture` | 对象；`id` 为 64 位小写 hex，`kind === 'image'`，`mime` 是图片 MIME，`size` 有限 ≥ 0 | 丢 capture；锚点、线程、消息保留 |

`capture` 的校验和 `normalizeExcerpt()` 一样，只丢自己，不连累线程。

### 5.3 `Thread` 与 `forkDocThread`

```ts
export interface Thread {
  // …
  /** 框选旁问的截图；首问的附件和右栏顶部的缩略图都读它。 */
  capture?: AttachmentRef
}

export function forkDocThread(
  session: Session,
  parentThreadId: string,
  anchor: Omit<Extract<Anchor, { kind: 'doc' }>, 'kind'>,
  presetId: string | undefined,
  extras?: {
    quote?: string
    excerpt?: DocumentExcerpt
    capture?: AttachmentRef
  }
): { session: Session; threadId: string }
```

- 把 `quote` / `excerpt` / `capture` 收进 `extras`，避免继续加位置参数；`addFork()` 相应收 `extras`。
- `forkDoc()`（store）在文本分支仍自己算 `planExcerpt()`；PDF / 图片分支由视图把 `excerpt` / `capture` 传进来，store 不 import pdf.js。
- `threadLabel()`：无消息时先取 `quote` 第一行；没有 quote 但有 capture 时，PDF 给 `第 N 页`，图片给 `框选`；再退到 `新分支`。
- `threadOutline()` 不变；capture 旁问只是普通线程。
- `docAnchorOf()` / `asidesForDoc()` 不变：按 `docKey(anchor.doc)` 过滤，PDF 和文本共用。

---

## 六、接口

### 6.1 `DocFile` 与 `doc:read`

`DocFile` 变成可辨识联合（只在内存里，不落盘）：

```ts
export type DocFile = DocTextFile | DocBinaryFile

export interface DocTextFile {
  kind: 'text'
  text: string
  encoding: TextEncoding
  hash: string
  bytes: number
  truncated: boolean
}

export interface DocBinaryFile {
  kind: 'pdf' | 'image'
  mime: string
  hash: string
  bytes: number
  /** aside://doc/<token>?v=<hash>；不落盘，不写进会话。 */
  url: string
}
```

- 文本分支保持现在的解码、CRLF 归一、240 000 字符截断和文本哈希。
- PDF / 图片分支：`stat` 大小检查 → 流式 SHA-256（原始字节）→ 生成 token / URL；不把字节读进渲染层。
- 分类（`src/main/docKind.ts`，纯函数 + 薄 fs）：
  - `%PDF-` 或 `.pdf` → PDF；
  - `.png` / `.jpg` / `.jpeg` / `.gif` / `.webp` / `.svg` → 图片；
  - 其它先按现有 `firstChunkIsText()` / `decodeBytes()` 判断文本；不是文本 → `不是文本文件：<path>`。
- 大小上限：

```ts
export const MAX_PDF_BYTES = 512 * 1024 * 1024
export const MAX_IMAGE_BYTES = 64 * 1024 * 1024
export const MAX_IMAGE_PIXELS = 80_000_000   // 渲染层再检查一次
```

- containment 完全沿用 `existingInside()`：项目根来自 `listProjects()`，路径规范化后必须是项目内真实文件，符号链接解析后再检查。
- `doc:read` 仍然是「先读再换中栏」：打不开就保持原处，不闪空页。

### 6.2 IPC 表

| 频道 | 入参 | 返回 |
|---|---|---|
| `doc:read` | `{ projectId, path }` | `DocFile`（文本 / 二进制联合） |
| `doc:release` | `{ projectId, path }` | `void`；释放 token，可重复调用 |
| `doc:watch` / `doc:changed` | 不变 | 不变 |
| `doc:probe` / `doc:list` / `doc:index` | 不变 | 不变 |

preload 加 `releaseDoc()`；`Api` 加一行。`doc:read` 的文本返回形状变了，`FileView` / `openProjectPath` 按 `kind` 分支，类型检查会找出所有旧假设。

### 6.3 store

```ts
// store/file.ts
openProjectPath(...)      // 读 DocFile；kind 为 text / pdf / image 都 openFile()
openFile(doc, file?)      // 快照里放 DocFile 联合
reloadDoc()               // 哈希相同不动；不同换快照
forkDoc(doc, locator, quote?, extras?)  // extras: { excerpt?, capture? }
```

```ts
// 不落盘：PdfView 解析出的 PDF 锚点状态，Margin 用它决定是否写 `原文已改动`。
pdfAnchorStates: Record<string, 'exact' | 'moved' | 'lost' | 'unknown'>
```

- `openDoc.file` 的类型换成联合；`FileView` 的文本分支先 `file.kind === 'text'` 再读 `text`。
- `forkDoc()` 不再对 PDF 调 `planExcerpt()`：`extras.excerpt` 由 `PdfView` 用 `planPdfExcerpt()` 算好；`extras.capture` 由框选流程存好附件后传入。
- `openFile()` 换文件时调用 `window.api.releaseDoc(old)`；卸载时也调用。释放失败不影响界面。
- `pdfAnchorStates` 在打开 / 关闭 / 重载文件时清空；`unknown` 和没有记录都不写 `原文已改动`。

### 6.4 渲染层模块

| 模块 | 职责 |
|---|---|
| `pdf.ts` | 动态加载 pdfjs、worker、`getDocument` 参数；worker 复用与销毁 |
| `pdfText.ts` | `buildPageText` / `pageRangeOf` / `buildPdfTextLocator`（纯） |
| `pdfAnchor.ts` | `resolvePdfTextAnchor` / `resolvePdfRegionAnchor` / `resolveImageRegionAnchor`（纯） |
| `pdfMarks.ts` | `asidesForDoc` → 每页的文字区间 / 矩形；合并文字区间（纯） |
| `pdfCrop.ts` | `rectFromPoints` / `clampRect` / `captureScale` / `cropCanvasSize`（纯） |
| `pdfTextCache.ts` | `(hash, page) → PageText + TextContent` 的 LRU；重载时清空 |
| `pdfScroll.ts` | `placeFromScroll` / `scrollForPlace` / `pageAtScroll`（纯） |
| `PdfView.tsx` | 页堆栈、虚拟化、canvas、文字层、框选、浅底、点击 |
| `ImageView.tsx` | 图片、尺寸、框选、截图 |
| `pdfjsAssets`（Vite 插件） | 复制 cmaps / standard_fonts / wasm / iccs |

---

## 七、界面与视觉

### 7.1 新 token（先改 `docs/design.md` 再写 CSS）

PDF 页在深色主题下仍然是浅色纸。如果直接复用 `--aside-wash`，深色主题下会在白纸上盖一块深棕，像挖了一个洞。因此加三个只给 PDF / 图片纸面用的 token，两个主题取同一组值：

| token | 值 | 用途 |
|---|---|---|
| `--pdf-paper` | 暖白（如 `#fffdf8`） | PDF 页、图片纸面、透明图的底 |
| `--pdf-wash` | 浅朱底色（与浅色主题的 `--aside-wash` 同值） | 文字浅底、框选矩形、框选过程的填充 |
| `--pdf-selection` | 浅墨绿（与浅色主题的 `--accent-wash` 同值） | PDF 文字层的 `::selection` |

- 这三个是「纸面上的纸」和「纸面上的标记」，不随应用深色主题反转；PDF 里的照片、图表、颜色不能被主题改掉。
- 框选过程框的 1px 边用 `--aside`；这是朱色的一次新用途（标记「从这里旁问」），要写进 `design.md` 的朱色清单。
- 其余全部用现有 token：页阴影 `--shadow-sheet`，圆角 `--r-md`（图片纸面同），页间距 24px（4px 网格），缩略图 `--thumb`，浅底文字 `--pdf-wash`，页眉页数 `--fs-2xs` + `--ink-3` + `tabular-nums`。

### 7.2 布局

```html
<header class="page-head file-head">
  <div class="file-head-row">
    <div class="file-titles">
      <div class="file-dir-row">papers/</div>
      <h1 class="file-name">attention.pdf</h1>
    </div>
    <div class="file-meta">
      <span>3 / 12</span>
      <button class="file-act" aria-pressed="true">框选</button>
      <button class="file-act">对话</button>
    </div>
    <button class="close"><Icon name="close" /></button>
  </div>
</header>

<div class="pane-scroll page-scroll file-scroll">
  <div class="pdf-pages">
    <div class="pdf-page" style="--scale-factor: 1.02; width: 700px; height: 990px">
      <canvas />
      <div class="pdf-washes" aria-hidden="true">…</div>
      <div class="pdf-text-layer" />
      <div class="pdf-marquee" />
    </div>
    …
  </div>
</div>
```

- 页眉和纸面的左边缘对齐规则沿用 `.file-head-row` / `.file-sheet`：页眉内层 `max-width: calc(var(--col) + 64px)`、`padding-inline: 32px`；PDF 页宽 `var(--col)` 时页的左边缘和文本纸面的第一行字对齐。放大后页以阅读栏中心为心向左右长，左沿到滚动区左内边距后钉住（`pageOrigin`），不再整页居中于中栏。
- 页堆栈外层 `padding: 24px … var(--note-dock-clear)`；左右内边距是 `--page-pad: clamp(24px, 5vw, 56px)`。页与页 `margin-top: 24px`。
- 页纸：`background: var(--pdf-paper)`、`border-radius: var(--r-md)`、`box-shadow: var(--shadow-sheet)`（与 `.file-sheet` 同一浮起纸面；canvas 仍是 `--pdf-paper`，不染色）、`overflow: hidden`。页内没有额外 padding。
- 图片纸面：`.file-sheet.file-image`，padding 32px，与页纸同一半径和阴影；图片 `display: block; max-width: 100%; width: auto; height: auto; margin-inline: auto;`。图片宽度跟着纸面；高度超过纸面可用高度时由滚动区接住。不要写 `100vh - 260px` 这种魔数：整张图在首屏内的上限用纸面现有的高度变量算，实在需要新变量就先写进 `:root` 和 `design.md`。
- 栅格图的 `<img>` 要带 `crossOrigin="anonymous"`：图片从 `aside://doc`（和 `file://` 页面不同源）取，不加这个属性 `drawImage()` 会把 canvas 标成 tainted，框选截图就 `toBlob()` 不出来。`aside://doc` 已经返回 `Access-Control-Allow-Origin: *`，两条一起才成立；CORS 失败时框选不出现，图片本身仍能看。
- 文字层 z-index：canvas 0、wash 1、文字层 2。wash `pointer-events: none`，文字仍可选中；点击由页容器统一命中。
- 页眉的 `3 / 12` 只在页数已知时出现；只有一页写 `1 页`。
- 图片页眉：`1200 × 800`、`框选`（仅栅格）、`对话`、`✕`。SVG 不显示 `框选`。
- 文件不在了 / 解析失败：页眉保留名字，纸面一句错误；错误句用 `--danger`，不加第二行说明。

### 7.3 浅底与点击

- 文字浅底不是直接改 pdf.js 的 span 样式：把每条旁问的页文本区间换算成 DOM `Range`，取 `range.getClientRects()`，在 `.pdf-washes` 里画对应的小块。这样不用拆文字层的 DOM，也不会破坏选择偏移。
- 每个文字区间先用 `mergeRanges()` 合并；同一块被多条旁问覆盖时画一块，`data-aside` 按旧到新写，点击取最后一个。
- 矩形旁问直接画 `rect * pageSize` 的块；不合并。
- 点击页容器：如果当前选区非空（读者刚拖选完），不抢；如果目标是链接 / 按钮，不抢；否则用 `clientX/Y` 命中 wash 块，聚焦最新旁问并 `setConvoOpen(true)`。点在空白处什么都不做。
- 文字层被 pdf.js 生成在 React 之外；每次页挂载 / 缩放 / 重排后重新计算 wash 矩形。计算是 `requestAnimationFrame` 里的布局工作，不放进滚动事件。

### 7.4 右栏的变化

- 旁问的 `branch-doc` 行：`paper.pdf` + `第 3 页`（PDF 文字 / 矩形都写页号；图片区域只写路径）。`原文已改动` 仅在 locator 解析为 `lost` 时出现。
- 文字旁问的 `branch-quote` 照旧；PDF 文字引文就是页文本，Markdown 渲染，超过高度截断。
- 矩形旁问没有文字引文：`branch-quote` 的位置换成 `.branch-capture`：`--thumb` 大小的截图缩略图 + `第 3 页` 小字；点击打开 `AttachmentViewer`。缩略图加载失败时只显示空的纸色块，不写错误句。
- 首问消息里的图片仍由 `SentAttachments` 显示；右栏顶部是锚点，消息里是实际发送的材料，二者都保留。
- 分支树、面包屑、`继承 N 条`、输入框预设不变。

### 7.5 Esc 的所有权

顺序从内到外：

1. `AttachmentViewer` / 设置 / 确认框 / `⑂` 树 / 笔记卡（现有 `aria-modal` 等守卫）；
2. 正在输入的 `input` / `textarea` / `select`（现有规则）；
3. 框选进行中：取消这次框选，停在 `框选` 模式或退出模式；
4. 有 `旁问` 浮钮：收起浮钮；
5. 有非空文字选区：清掉选区（可选，但比直接关文件好）；
6. 最后才是关文件。

`✕` 不受这个顺序影响：它总是关文件。

### 7.6 屏幕上允许出现的字

全部是标签 / 数据 / 状态 / 错误：

| 位置 | 文案 |
|---|---|
| 页眉 | 文件名、目录、`3 / 12`、`1 页`、`1200 × 800`、`框选`、`对话`、`✕`、`文件不在了` |
| 错误 | `PDF 读不出来：文件可能已损坏`、`PDF 有密码：先解除密码再打开`、`图片读不出来：换一张试试`、`文件太大，换个小一点的`、`不是文本文件` |
| 旁问 | 文件路径、`第 3 页`、`原文已改动`、`旁问` |
| 其余 | 沿用第二阶段的标签 |

不放「拖动框选」「框选一块区域来提问」「PDF 页面已加载」之类解释句。`框选` 是标签，按下状态由底色表示。

---

## 八、性能目标与测量

### 8.1 目标

| 场景 | 目标 |
|---|---|
| 打开 30 页论文 | 页眉出现文件名 ≤ 100ms；`getDocument` 完成 ≤ 500ms；第一页 canvas 可见 ≤ 700ms；第一页文字层 ≤ 900ms |
| 滚动 30 页 | 60fps；滚动时不同时渲染超过 1 页；文字层不重排 |
| 打开 300 页书 | `getDocument` ≤ 1.5s；第一页可见 ≤ 2s；不因页数而一次性提取全部文字 |
| 300 页滚动 | 同时存在的 canvas ≤ 5；单页渲染 ≤ 100ms；长任务 ≤ 50ms |
| 内存 | 30 页论文渲染进程 ≤ 250 MB；300 页书 ≤ 500 MB；关文件后回到打开前的 ±50 MB |
| 选中到浮钮 | ≤ 100ms（页已挂载、文字层已就绪） |
| 框选到旁问出现 | ≤ 500ms（含 PNG 编码、附件写入、会话落盘） |
| 入口 chunk | 不超过当前 1.18 MB + 30 KB；pdf.js 在独立的懒加载 chunk |

### 8.2 怎么测

- `pdf.ts` / `PdfView` 里用 `performance.mark` / `performance.measure`（只在 `import.meta.env.DEV` 或一个开发开关下写 console）：
  - `pdf:open`、`pdf:document`、`pdf:page:render:start` / `end`、`pdf:text:ready`、`pdf:first-paint`；
  - `pdf:select`、`pdf:capture:encode`、`pdf:capture:save`。
- 用 DevTools Performance 录一次「打开 → 滚 10 页 → 选一段 → 框一块」，看长任务和 GC。
- 用 DevTools Memory 拍两次 heap snapshot：打开后、关文件后；确认 canvas / `TextContent` / `TextLayer` 没有留在 detached DOM。
- 入口大小：`pnpm -s build`，看 `out/renderer/assets/index-*.js` 和新增的 `pdf-*.js`、`pdf.worker-*.mjs`。
- 真实文件用本地 30 页论文和 300 页书（项目内测试文件，不发网络请求）；也测一份 CJK 论文、一份扫描件、一份旋转页 PDF。
- 不新增性能 IPC；需要进程内存时在一次性 Electron harness 里用 `webContents.getProcessMemoryInfo()`，harness 遵守 `pi-worker.md` 的窗口 / 退出规则。

---

## 九、测试

### 9.1 纯逻辑（node:test 直接 import `.ts`）

| 文件 | 测什么 |
|---|---|
| `tests/pdfText.test.mjs`（新） | `buildPageText`：空页、单页多行、`hasEOL`、空字符串项、marked content 过滤、`starts` 与 `items` 对齐；`pageRangeOf`：正向 / 反向 / 同项 / 跨项 / 空选区；`buildPdfTextLocator`：偏移、行号、`before/after` 48 字符、4000 截断、空选区 → `whole` |
| `tests/pdfAnchor.test.mjs`（新） | `resolvePdfTextAnchor`：哈希相同 exact、哈希不同但原位置切片相同 exact、移到同页另一处 moved、重复出现按上下文筛、上下文全变但句子还在取最近、句不在本页 lost、页不存在 lost、页文本还没取到 unknown、页文本为空 lost；`resolvePdfRegionAnchor` / `resolveImageRegionAnchor` 的 exact / moved / lost |
| `tests/pdfCrop.test.mjs`（新） | `rectFromPoints`（正向 / 反向 / 越界 / 最小尺寸）、`clampRect`、`captureScale` 的 2× / 1600px / 8× / 2048px / 4MP / 5MB 边界、旋转页矩形换算；图片自然像素裁剪尺寸 |
| `tests/pdfScroll.test.mjs`（新） | `placeFromScroll` / `scrollForPlace`：页顶、页中、页底、最后一页、页数变少时钳制 |
| `tests/docKind.test.mjs`（新） | PDF 扩展名 / magic、图片扩展名、SVG、未知二进制、大文件错误选择、大小上限；路径规范化与符号链接边界（复用现有临时目录写法） |
| `tests/docProtocol.test.mjs`（新） | `parseRange`：单段、后缀、越界、非法、空；`contentType`；token 过期 / 未知；`aside://pdfjs` 路径 containment |
| `tests/session.test.mjs`（改） | `forkDocThread` 的 `extras`（quote / excerpt / capture）；`threadLabel` 的 PDF / 图片 capture 回退；`walk` 对 `pdfText` / region 选择 `documentNote` / `captureNote`；首问字节稳定；`entryCost` 仍算摘录、附件仍算图片 |
| `tests/sessionSchema.test.mjs`（改） | 三种新 locator 往返；坏 rect / page / 偏移丢 locator 保留线程；`Thread.capture` 校验；`excerpt.page`；`schema: 4`；旧 1–3 仍可读；未知 locator kind 保留 |
| `tests/attachments.test.mjs`（改） | `referencedAttachmentIds` 扫到 `thread.capture`；GC 不删未发送的截图；删会话后截图可回收 |
| `tests/docExcerpt.test.mjs`（改） | `excerptText` 的 `第 N 页` / `第 N 页 · 第 a–b 行` 字节；旧格式不变；`normalizeExcerpt` 的 page 接受与拒绝 |
| `tests/panes.test.mjs`（改） | `FileView` 仍不 import `Conversation` / `Composer` / `Thread`；PDF 分支只通过 `PdfView` / `ImageView`；`pdfjs-dist` 只出现在 `pdf.ts` 的动态 import 里；`FileView` 的文本分支仍只在 `file.kind === 'text'` 时读 `text` |

### 9.2 手工验收

| 看什么 | 文件 |
|---|---|
| 页数、fit-width、滚动、窗口缩放、右栏宽度变化 | 30 页论文 |
| CJK 文字层、复制、选中、浅底 | 中文 PDF（CMap 命中） |
| 扫描件、无文字层、框选 | 扫描 PDF |
| 旋转页、不同页尺寸 | 旋转 / 混合尺寸 PDF |
| 加密、损坏 | 密码 PDF、截断 PDF |
| 300 页滚动、内存、页数 | 书 |
| 文字旁问：引文、摘录、右栏页号、浅底、点击 | 任意 PDF |
| 文件改了：exact / moved / lost、`原文已改动` | 编辑后的 PDF |
| 框选：模式、Alt 拖拽、PNG、托盘、视觉闸门、首问、缩略图、重开 | PDF / PNG / JPEG / WebP |
| 图片：fit、小图、透明、GIF、SVG 只读 | 各一张 |
| 两个主题、窄窗口、右栏收起 / 叫回 | 任意文件 |
| 打包后：worker 真的在 worker 里、CMap / 标准字体 / wasm 能取到 | 打包构建 |

---

## 十、实施步骤

每一步之后都跑 `pnpm -s typecheck` 和 `pnpm -s test`；每一步列出另外要手工看的东西。

1. **纯数据与锚点**
   - `DocLocator` 三种新 kind、`DocRect`、`DocumentExcerpt.page`、`Thread.capture`、`SESSION_SCHEMA = 4` 与读时校验；
   - `pdfText.ts` / `pdfAnchor.ts` / `pdfCrop.ts` / `pdfScroll.ts` 和对应测试；
   - `session.ts` 的 `forkDocThread` extras、`threadLabel`；`attachments.ts` 的 capture 引用。
   - 验收：`pdfText` / `pdfAnchor` / `pdfCrop` / `pdfScroll` / `session` / `sessionSchema` / `attachments` / `docExcerpt` 测试。
   - 手工：无（还没有界面）。

2. **读字节与协议**
   - `DocFile` 联合、`doc:read` 的 PDF / 图片分支、`docKind.ts`、`hashing.ts` 的流式哈希、`doc:release`；
   - `aside://` 注册、`doc` / `pdfjs` 两个 host、Range、CORS、containment、token；`electron.vite.config.ts` 的 `pdfjsAssets()`；
   - `panes.test.mjs` 的类型钉子先跟上。
   - 验收：`docKind` / `docProtocol` / `docRead` 测试；`pnpm -s build` 后 `out/renderer/pdfjs/{cmaps,standard_fonts,wasm,iccs}` 存在，入口大小没涨。
   - 手工：在 DevTools 里 `fetch('aside://pdfjs/cmaps/…')` / `fetch('aside://doc/…')` 能取到（开发窗口）；打开一份 PDF 的 URL 能下载 / 预览头正确；关文件后 token 失效。

3. **PDF 页堆栈**
   - `pdf.ts` 懒加载、worker、`PdfView` 的占位 / IntersectionObserver / canvas / DPR / fit-width / 缩放 / 页眉页数 / 页跳转；
   - 先不做文字层和框选。
   - 验收：`panes` / `pdfScroll` 测试；入口 chunk 检查。
   - 手工：30 页论文和 300 页书各开一次；滚到底再回来；DevTools 里确认 pdf.js 在独立 chunk、worker 不在主线程、同时 canvas 数 ≤ 5；打包构建里 worker 仍是真的 worker（不是 `Setting up fake worker`）；CJK 页能显示。

4. **文字层与文字旁问**
   - `TextContent` 共用、`TextLayer`、最小 `.text-layer` CSS、`buildPageText` / 选择换算、`旁问` 浮钮、`pdfText` locator、`planPdfExcerpt`；
   - `pdfMarks`、DOM Range → wash 矩形、点击 wash、右栏 `branch-doc` 的页号、`lost` 状态写回 store；
   - `forkDoc` 的 extras。
   - 验收：`pdfText` / `pdfAnchor` / `docExcerpt` / `session` / `sessionSchema` 测试。
   - 手工：选一行 / 跨行 / 中文 / 公式附近；引文和摘录对得上；洗底和文字对齐；点洗底聚焦；文件改后 exact / moved / lost；滚走再滚回来洗底还在；窗口缩放后洗底跟着文字。

5. **PDF 框选**
   - `框选` 开关、Alt/Option 拖拽、marquee、`pdfCrop`、重新渲染截图、PNG / JPEG 回退、`saveAttachment`、`Thread.capture`、Composer 预置附件、`CAPTURE_ASIDE_PROMPT`、右栏缩略图、视觉闸门；
   - `referencedAttachmentIds` 的 capture 扫描。
   - 验收：`pdfCrop` / `attachments` / `session` 测试。
   - 手工：框公式 / 图 / 表；框选模式与文字选择互斥；Alt 拖拽不选字；截图清晰度；5 MB 回退；模型不收图片时降透明度和拒绝；发送后重开会话缩略图还在；草稿截图不被 GC 删。

6. **图片**
   - `ImageView`、`DocFile` image 分支、图片 fit / 尺寸 / SVG 只读、栅格图框选与 `imageRegion`、右栏缩略图；
   - `docKind` / `panes` 测试。
   - 手工：大图 / 小图 / 透明 PNG / GIF / SVG；框选 PNG / JPEG / WebP；SVG 没有 `框选`；框选后的图片附件能发。

7. **重载、旧数据与收尾**
   - `doc:changed` / 窗口聚焦对 PDF / 图片的重载；页位置恢复；schema 4；旧会话打开；GC；`docs/architecture.md` / `docs/vision.md` / `docs/design.md` 更新（lead 写）；
   - 删掉临时开关和开发日志。
   - 验收：全套测试；`pnpm -s build`。
   - 手工：打开 PDF 后在外部替换文件，看页位置和 `原文已改动`；关闭再打开，看位置；打开旧会话；删除会话后附件 GC；两个主题、窄窗口各看一次。

---

## 十一、风险

1. **`file://` 下的 worker**：生产窗口用 `loadFile`，pdf.js 的 `workerSrc` 会走 Blob 包装。优先 `workerPort`，并保留 fake worker 兜底；第 3 步必须在打包构建里确认不是 fake worker。如果 Electron 版本不允许 file:// worker，备选是把 renderer 迁到自定义 scheme——但那会改 `localStorage` 的 origin，现有最近文件 / 草稿会丢，不能顺手做；要先设计迁移。
2. **CMap / 标准字体 / wasm 的 fetch**：`file://` 下 `fetch(file://…)` 不可靠，所以走 `aside://pdfjs`；`useWorkerFetch` 会是 false，主线程取文件再交给 worker。若 `aside://` 的 CORS 在 `file://` 页面下不放行，CJK 和 JPX 会退化；第 2 步先用手工 fetch 验证。
3. **pdf.js 小版本漂移**：文字层 DOM、CSS 变量、`getTextContent` 归一化都可能变。`package.json` 现在是 `^6.5.438`；实施时建议钉到精确版本，并在升级时先跑 `pdfText` / `pdfAnchor` 测试和「数组对齐」用例。
4. **文字层与页文本错位**：必须共用同一份 `TextContent`；如果为了省事分别 `getTextContent()` 两次，归一化差异会让偏移漂。`buildPageText` 的「不额外插空格」和数组对齐是硬约束，测试钉住。
5. **内存**：300 页的书不能一次性建 300 个 canvas / 文字层 / `TextContent`。虚拟化、LRU、`renderTask.cancel()`、`textLayer.cancel()`、`page.cleanup()` 一个都不能省；关文件后要回到打开前。
6. **滚动锚点**：fit-width 下窗口一变页高就变；用「页号 + 页内比例」而不是 `scrollTop`。页尺寸修正时也要尽量保持当前页；否则读者会跳。
7. **框选坐标**：rect 必须归一化到「显示页」，不能存 CSS px；旋转页、`userUnit`、DPR 都要在 `pdfCrop` 测试里覆盖。截图和 wash 用同一套换算，不能各写一份。
8. **附件 GC**：capture 在首问之前只被 `thread.capture` 引用；忘了扫它，下一轮 GC 会把正在草稿里的截图删掉。`referencedAttachmentIds` 和 `sessionIndex` 都读同一个函数，测试钉住。
9. **协议安全**：`aside://doc` 的 token 只是入口，真正的边界仍是每次请求的 `existingInside()`；token 不能变成「任意路径读取」，`aside://pdfjs` 也不能被 `..` 带出资源根。Range 解析要拒绝多段 / 负长度 / 超出文件。
10. **深色主题的纸**：PDF 页保持浅色，wash 不能复用深色主题的 `--aside-wash`；否则白纸上的浅底变成深块。新增 `--pdf-*` token 并写进 `design.md`。
11. **框选与文字选择互斥**：`框选` 模式必须让文字层不接指针，否则拖动会变成选字；Alt 拖拽也要 `preventDefault()` 并清掉现有选区。
12. **Esc 抢键**：框选、浮钮、文字选区、附件查看层、设置、分支树、笔记卡都有自己的 Esc；关文件必须最后判。否则读者在框选或输入时会丢掉阅读位置。
13. **PDF 链接 / 批注 / 表单**：这一版不渲染 annotation layer，PDF 里的链接不可点、表单不可填。这是范围取舍，不是 bug；如果读者需要，下一阶段再加。
14. **跨页选择**：只支持同页。跨页选区的 `旁问` 不出现；读者要么分两次，要么用框选。设计上不为跨页发明第四种 locator。
15. **扫描件**：没有 OCR。框选仍能问图，文字选择没有；不写「没有文字层」的解释句，避免把限制变成一段说明。
16. **文件变了但页文本提取失败**：`pageText === undefined` 是 `unknown`，不画标记、不写 `原文已改动`；页文本取到了但找不到原句才是 `lost`。`unknown` 不能当成 `lost`，否则一打开 PDF 就会把还没挂载的页全标成「原文已改动」。
17. **打包体积**：cmaps + standard_fonts + wasm + iccs 约 3.8 MB，随应用走；它们不进 JS chunk，但安装包会变大。可接受；如果以后要减，先按实际 PDF 统计常用的 CMap，而不是删整套。
18. **没有 CSP**：现在没有，这一阶段也不加。以后加 CSP 时要一次把 worker、图片、PDF 资源、字体和模型请求都列进去，不能只加一条 `default-src 'self'` 把 PDF 打死。

---

## 十二、产品问题与推荐（已定 2026-11-28）

> 已定（2026-11-28）：以下十条全部按推荐执行。

下面这些都是产品判断，给出推荐；没有一条会改变「同一个 FileView + 右栏对话」的骨架。

| # | 问题 | 推荐 | 理由 |
|---|---|---|---|
| 1 | 框选完成后，截图是立即作为首问发出去，还是放进输入框等读者打字？ | **放进输入框，等读者发送。** 截图在托盘里不可移除，读者写字后按发送 | 读者框一块通常是因为有问题要问；自动发一张没有问题的图只会换来一段描述。预置附件仍然满足「首问带图」，视觉闸门也在发送时照常生效 |
| 2 | 要不要缩放控件？ | **做，倍数相对 fit-width，0.5–4，离散档位 + 捏合。** | 小字论文需要；所有尺寸仍从一个有效页宽出发，锚点用页号 + 页内比例，文字层和框选跟着这个宽度走，不新增第二条尺寸路径 |
| 3 | 深色主题下 PDF 页反色还是保持浅色？ | **保持浅色纸，不反色。** | 反色会毁掉照片、图表和彩色标注；PDF 是纸的复印件，应该像纸一样待在暖色桌面上。用 `--pdf-paper` 降低纯白刺眼 |
| 4 | 跨页选择文字能不能开一条旁问？ | **这一版只支持同页。** | locator 是「页 + 页内偏移」，摘录也是页窗口；跨页要另一种锚点和更长的上下文，先不为少数情况加第四种形状 |
| 5 | 图片也支持框选吗？ | **栅格图（png / jpg / jpeg / gif / webp）支持；SVG 只读。** | canvas 裁剪栅格图很便宜，和 PDF 共用一套矩形 / 附件；SVG 光栅化会碰到外部资源和 taint，收益不抵成本 |
| 6 | 页眉显示总页数还是当前页 / 总页数？ | **`3 / 12`；只有一页时 `1 页`。** | 300 页的书只看 `12 页` 不知道自己在哪；当前页是数据，不是解释 |
| 7 | 加密 PDF 要不要做密码输入？ | **这一版不做，只报错让人解除密码。** | 密码输入是另一套对话框、重试和会话状态；先让读者用系统工具去掉密码，范围更干净 |
| 8 | 扫描件没有文字层，要不要写「没有文字层」？ | **不写。** 空白页就是空白页；框选仍然可用 | 这是状态说明，不是读者此刻要做的动作；写了反而像在解释功能限制。若以后 OCR 进来，再用「识别文字」这样的动作代替说明 |
| 9 | 矩形旁问的首图要不要在右栏顶部和首问消息里各显示一次？ | **都显示。** 顶部是锚点缩略图，消息里是实际发出去的材料 | 两处含义不同；藏掉消息里的图会让「我到底发了什么」变得不清楚。缩略图只有 `--thumb` 大小，不占多少 |
| 10 | PDF 里的链接 / 批注 / 表单这一版要不要支持？ | **不做。** 只渲染页面和文字层 | 每一类都要 annotation layer、权限和交互状态；先把「读、选、问、框」四件事做稳 |

---

## 十三、改动文件清单（实施时用）

### 新增

| 文件 | 内容 |
|---|---|
| `src/main/docKind.ts` | PDF / 图片 / 文本分类、扩展名与 magic、大小上限 |
| `src/main/docProtocol.ts` | `aside://` 的 range / MIME / token / 路径校验；不 import Electron 的纯部分 |
| `src/renderer/src/pdf.ts` | 动态加载 pdfjs、worker、`getDocument` 参数 |
| `src/renderer/src/PdfView.tsx` | 页堆栈、虚拟化、canvas、文字层、框选、浅底、点击 |
| `src/renderer/src/ImageView.tsx` | 图片、尺寸、栅格图框选 |
| `src/renderer/src/pdfText.ts` | `buildPageText` / `pageRangeOf` / `buildPdfTextLocator` |
| `src/renderer/src/pdfAnchor.ts` | `resolvePdfTextAnchor` / `resolvePdfRegionAnchor` / `resolveImageRegionAnchor` |
| `src/renderer/src/pdfMarks.ts` | 每页文字区间 / 矩形、合并、状态 |
| `src/renderer/src/pdfCrop.ts` | 矩形与截图尺寸的纯函数 |
| `src/renderer/src/pdfScroll.ts` | 页位置与滚动位置的纯函数 |
| `tests/pdfText.test.mjs` / `pdfAnchor.test.mjs` / `pdfCrop.test.mjs` / `pdfScroll.test.mjs` / `docKind.test.mjs` / `docProtocol.test.mjs` | 见第九节 |

### 修改

| 文件 | 改动 |
|---|---|
| `electron.vite.config.ts` | `pdfjsAssets()`：构建时复制 cmaps / standard_fonts / wasm / iccs |
| `src/main/index.ts` | `protocol.registerSchemesAsPrivileged`、`protocol.handle('aside', …)`、`doc:read` 联合返回、`doc:release`、流式哈希 |
| `src/main/docRead.ts` | PDF / 图片元数据、分类、大小上限、token |
| `src/main/hashing.ts` | `sha256File()` 流式哈希 |
| `src/main/sessionIndex.ts` | 不需要改形状；`attachmentIds` 自动包含 capture |
| `src/preload/index.ts` | `releaseDoc()` |
| `src/shared/types.ts` | `DocLocator` 三种新 kind、`DocRect`、`DocFile` 联合、`Thread.capture`、`Api.releaseDoc` |
| `src/shared/sessionSchema.ts` | `SESSION_SCHEMA = 4`、新 locator / capture 校验 |
| `src/shared/docExcerpt.ts` | `page?`、`excerptText()` 的页行、`normalizeExcerpt` |
| `src/shared/attachments.ts` | `referencedAttachmentIds` 扫 `thread.capture` |
| `src/shared/prompts.ts` | `CAPTURE_ASIDE_PROMPT`、`docAsideNote` / `captureNote` |
| `src/renderer/src/FileView.tsx` | `DocFile` 分支、页眉页数 / 尺寸 / `框选`、PDF / 图片视图、重载 / 释放 |
| `src/renderer/src/documentContext.ts` | `planPdfExcerpt()`；`requestPlan` 加 `captureNote` |
| `src/renderer/src/session.ts` | `forkDocThread` extras、`threadLabel`、`walk` 的 note 选择 |
| `src/renderer/src/store/file.ts` | 联合快照、`forkDoc` extras、`releaseDoc` |
| `src/renderer/src/store/types.ts` / `index.ts` | 需要的类型 / 状态 |
| `src/renderer/src/Margin.tsx` | PDF 页号行、矩形缩略图、`lost` 状态来源 |
| `src/renderer/src/Composer.tsx` / `Conversation.tsx` | capture 预置附件（不可移除） |
| `src/renderer/src/styles.css` | `--pdf-*`、`.pdf-pages` / `.pdf-page` / `.pdf-text-layer` / `.pdf-washes` / `.pdf-marquee` / `.branch-capture`、文字层最小 CSS |
| `docs/design.md` | 新 token、`框选`、朱色清单加框选框 |
| `docs/architecture.md` | PDF / 图片、`aside://`、pdf.js 集成 |
| `docs/vision.md` | 路线表第三阶段完成后更新 |

### 不新增依赖

`pdfjs-dist` 已经由 lead 装好；不引入 viewer、不引入复制插件、不引入图片处理库。资源复制插件写在 `electron.vite.config.ts` 里，用 `node:fs`。

---

## 十四、决策摘要

1. PDF / 图片打开在现有 `FileView`：页眉 + 纸面，右栏仍是同一场对话；关文件 / Esc 规则不变。
2. PDF 一页一张纸，纵向滚动，fit-width 起步、0.5–4 缩放（档位 + 捏合 + 页眉 `− 100% +`）、页跳转；只挂载视口附近 ±1 屏的页；canvas 按 DPR 渲染并封顶；页眉 `3 / 12` + `框选` + `✕`。
3. 用 `pdfjs-dist` 的显示层（`pdf.mjs` 的 `TextLayer`），不引 `web/pdf_viewer.mjs`；pdf.js 和 worker 懒加载；worker 用 Vite `?url` + `workerPort`，避开 `file://` 的 `workerSrc` Blob 包装。
4. CMaps / standard fonts / wasm / iccs 由本地 Vite 插件复制到 `out/renderer/pdfjs`，由 `aside://pdfjs` 提供；CSP 这一阶段不加。
5. 字节不走 IPC：`aside://doc/<token>` 流式 + Range 提供 PDF / 图片；IPC 只传元数据、哈希和 token；containment 每次请求都用 `existingInside()`。
6. `DocLocator` 增 `pdfText` / `pdfRegion` / `imageRegion`；页文本由 `buildPageText()` 定义；`SESSION_SCHEMA = 4`，读时容忍，未知 kind 保留。
7. 文字旁问：同一份 `TextContent` 同时喂 `TextLayer` 和页文本；选区 → 页文本偏移 → locator；摘录是页窗口（`DocumentExcerpt.page`）；wash 用 DOM Range 的 client rects 画，不拆文字层；点 wash 聚焦最新旁问。
8. 框选：`框选` 开关或 Alt/Option 拖拽；归一化 rect；重新渲染截图，2×–8×、1600px、2048px / 4MP / 5MB；`Thread.capture` 持久化附件；首问预置图片，视觉闸门沿用；右栏顶部显示 56px 缩略图。
9. 图片：png / jpg / jpeg / gif / webp / svg 只读；栅格图支持框选；SVG 不支持。
10. 深色主题下 PDF 页保持浅色纸；新增 `--pdf-paper` / `--pdf-wash` / `--pdf-selection`，不反色。
11. 其它二进制仍是 `不是文本文件`；PDF / 图片超过上限是 `文件太大`。
12. 性能目标：30 页论文第一页 ≤ 700ms，300 页书第一页 ≤ 2s、同时 canvas ≤ 5、入口 chunk 不超 1.18 MB + 30 KB。

# 对位 · Study Chat

一场对话里，主线程保持干净，看不懂的地方开到右侧的**分支面板**里追问。分支自动继承开分支之前的全部上下文，用单独指定的模型回答，主线程的上下文不会被撑长，也不会被支线问题带偏。

名字取复调里的对位：同一条主题，第二条声部继承全部和声，走自己的旋律。产品图标就是这件事——两栏字，右栏更短。

## 名字与图标

`对位`（duìwèi / counterpoint）：复调里两个声部共用一个主题，第二个声部继承全部和声、走自己的旋律——就是主对话与分支的关系。

图标 `build/icon.png`（1024，源文件 `build/icon.svg`）：墨绿底 `#144a3d` 上两栏纸白竖条，右栏更短。就是界面本身：正文一栏、右边一栏，右栏说得更少。不用圆角方框——那正是「边注」的语病，把产品说成一个框。

- 打包时的应用名是 `electron-builder.yml` 的 `productName: 对位`
- 数据目录仍然叫 `study-chat`（`app.setName('study-chat')`），改名不会让已有会话消失
- dev 运行时 `app.dock.setIcon()` 会临时换上这张图标，否则 Dock 里显示的是 Electron 自己

## 跑起来

```bash
pnpm install
pnpm dev          # 开发模式；监听 main/preload，并在改动后重启 Electron
pnpm test         # Node 内置测试，不连接供应商
pnpm typecheck    # TypeScript 检查
pnpm build        # 构建到 out/
pnpm dist         # 打包 dmg / nsis / AppImage
```

首次使用请点左下角齿轮选择供应商；云服务通常需要填 API key，局域网自托管接口若无需认证可以不填。

## 数据在哪

`app.getPath('userData')` 下：

- `sessions/<id>.json` —— 每个会话一棵消息树
- `settings.json` —— 供应商、预设、当前会话，以及 `preferences`（可改的提示词、阅读三项）
- `projects.json` —— 打开过的文件夹：`{id,name,root,createdAt}`，`root` 存的是 `realpath` 解析后的真实路径
- `secrets.json` —— key 经 `safeStorage` 加密（macOS 走钥匙串），不写进对话文件；在支持文件权限的平台以 `0600` 创建
- `model-capabilities.json` —— 确认过的模型思考档位；只保存作用域哈希和 metadata，不含接口地址、模型名或 key

设置、会话和能力缓存保存都会按调用顺序排队；JSON 写入使用独立的临时文件、`rename` 替换，同路径并发保存不会互相覆盖临时文件。文件不存在时读取调用方给的默认值；设置或会话文件存在但 JSON 损坏时直接显示带路径的错误，不会静默当成空配置。能力缓存是可选数据，损坏或不可写时退化为本次重新探测，不影响设置和对话。

> shortcut: 没有全文搜索，会话多到上千条时会变慢；到那时换成 SQLite（FTS5）。升级时机：会话数 > 500 或需要跨会话搜索。

## 界面文案

只放控件标签、数据状态（`4 条消息` / `继承 2 条` / `已保存`）和错误信息。不写解释功能、解释用法、解释原理的句子；需要解释的地方，改控件本身而不是加一段话。

唯一的例外是空对话：还没有任何内容时，屏幕上除了一个输入框什么都没有，所以那里放一句产品主张（`主对话保持一列；随便哪条回答都可以拉到右边单独追问。`）和三个可直接点击的示例问题。第一句话说出口之后它就不再出现。

分支一多，面包屑只能往上退、到不了隔壁兄弟。所以分支面板右上角有个 `⑂ n`：点开是整棵分支树（深度缩进、按分叉时间排序、当前条目高亮、空分支带一个绿点、右侧是消息数），点一行就跳过去；上下方向键移动、Esc 关闭，打开时焦点落在当前分支上。

其余几条界面规则：侧栏与正文之间用底色 + 1px 线分开（和右侧分支面板同一套语言）；标题、正文、输入框共用 `--col` 一个宽度，三条左边缘必须重合；一次工具来回折叠成一行（`64 次调用 列目录 ×38 · 读取 ×19 · 搜索 ×7 2 失败`），点开才是逐个调用，等待审批的那一条永远单独一行；用户气泡上的复制按钮只在 hover 或聚焦时出现。

## 结构

```
src/main/       Electron 主进程
  index.ts      窗口 + IPC + 请求取消 + 项目根目录二次校验
  store.ts      设置、项目、会话和 key 的持久化
  atomicJson.ts 原子 JSON 写入、排队删除与损坏文件报错
  modelCapabilityCache.ts 思考档位的内存去重、刷新与磁盘缓存
  openaiCapability.ts OpenAI 兼容端点的档位探测与错误文案解析
  models.ts     能力解析（声明的档位 → /api/show → 探测）与模型列表、云端额度
  protocol.ts   请求体拼装：三种协议 + 五种思考写法
  providers.ts  OpenAI 兼容 / Anthropic / Ollama 三种请求与流
  secretRecord.ts  key 的加密记录与绑定校验
  agent.ts      ReAct 工具循环、写前审批、轮次上限
  tools.ts      项目内的文件工具、写前预览和安全边界
  streamParsers.ts NDJSON / SSE 增量解析
src/preload/    contextBridge，只暴露 src/shared/types.ts 里的 Api
src/renderer/src/  React 界面
  Conversation.tsx 一个面板的全部骨架：头 + 滚动区 + 输入框（主对话和分支共用）
  session.ts    纯函数：会话树、上下文继承、开分支、token 估算
  store.ts      zustand：状态 + 流式增量按帧合并
  Margin.tsx    右侧分支面板（含继承条、面包屑、分支树、拖拽宽度）
src/shared/     共用类型和供应商地址、认证、思考写法规则
tests/          Node 内置测试（含 127.0.0.1 模拟服务）
```

### 思考等级与上下文上限

思考档位**不内置**，按这个顺序拿：**供应商声明的 `thinking.levels` → Ollama `/api/show` → 探测 → 无控件**。声明了就直接显示，一个请求都不发：

- 声明：设置里每个 OpenAI 兼容供应商有一行「思考写法 + 思考档位」，写进 `provider.thinking`
- Ollama：`POST {baseURL}/api/show` 带 `{model}`，取 `thinking.values` 与 `thinking.default`
- OpenAI 兼容：`/models` 不公布思考能力；用一次 `reasoning_effort: "__probe__"` 的短请求读取服务端拒绝信息里给出的合法值。只有写法是 `reasoning_effort` 或 `deepseek` 才探测——别的写法下服务端拒绝的是另一个字段名，探出来的"不支持"是错的
- Anthropic：协议里没有可查询的档位，`thinkingFormatOf()` 永远返回 `none`，不显示控件也不发字段

拿到能力声明后：

- OpenAI 兼容和 Ollama 成功返回明确档位后，会按 `供应商 id + 协议 + 规范化地址 + 模型 + key 摘要` 的 SHA-256 作用域写入 `model-capabilities.json`，下次启动直接读取，不再重复探测
- 只有非空 `values` 会跨启动保存；临时失败、无法解析的响应、明确“无思考能力”和只在本次进程有效的 `null` 都不落盘
- OpenAI 兼容探测返回 HTTP 200 只说明请求被接受，不能证明服务应用或支持了 `reasoning_effort`；这种情况报告“无法确认”，手动刷新时保留已有成功档位
- Ollama 的 `/api/show` 只返回 `context_length` 时，更新上下文窗口但保留之前确认过的思考档位；只有 `thinking.values: [false]` 或服务端明确拒绝参数才算确定不支持
- `values` 可以是 `true/false`，也可以是模型自定义的名字（如 `low` / `medium` / `high`）
- `values: [false]` 表示该模型不能思考 → 界面显示 `—`，输入框里不出现思考开关
- 没有这段 metadata → 一律不显示档位，也不发 `think`

发的档位原样使用声明或探测到的值（`"true"`/`"false"` 转成布尔，其余转字符串）；留空表示交给模型默认。`false` 一律表示关闭：`deepseek` 发 `thinking:{type:"disabled"}`，`qwen`/`openrouter` 什么都不发——不会被翻译成"开启"。

`上下文` 是该预设的 token 上限：留空或 0 表示按模型公布的上下文长度，本机 Ollama 封顶 32k，模型没公布长度、又不是本机 Ollama 时才不裁。超出时从最旧的消息开始整条丢弃，最新一条永远保留——不做摘要。页眉的用量和真正发送给模型的消息都由同一组 `contextMessages()` / `contextSize()` 计算；只有存在有效上限时才显示 `used / limit`，没有上限时不显示 `used / 0`。

### 三种协议

| kind | 端点 | 流格式 | 思考 |
|---|---|---|---|
| `openai` | `{base}/chat/completions` | SSE | 按 `provider.thinking.format` 发，见上表 |
| `anthropic` | `{base}/messages` | SSE | 不发（要 `{type, budget_tokens}`，暂不支持） |
| `ollama` | `{base}/api/chat` | NDJSON | `think` 字段；`message.thinking` / `message.content` 分流 |

### 地址、凭据与流错误

接口地址会先 trim，并去掉路径末尾的 `/`；只接受 `http://` 和 `https://`，不允许用户名/密码、query 或 hash。应用不会强制非 loopback 地址使用 HTTPS：RFC1918、link-local、局域网 hostname 和公网 hostname 的 HTTP 地址都合法，设置界面会对非规范 loopback 的 HTTP 显示“API key 与对话内容会明文经过网络”的警告。`localhost`、`127.0.0.1`、`[::1]` 是三个明确的 loopback host；`localhost.` 等其他写法不会被自动视为本机。

新保存的 API key 只经系统 `safeStorage` 加密后写入 `secrets.json`，明文不落盘。记录绑定 `kind + 规范化 baseURL`；改协议或地址后旧 key 会被标为不可用，必须重新保存。读取 key 状态是纯读取，不会清理或迁移记录；只有用户显式移除 key 或删除供应商时才删除对应记录。

旧版本保存的裸 `safeStorage` 密文会在第一次实际请求时兼容读取：密文保持不变，只补充当前 `kind + 规范化 baseURL` 绑定并原子写回。旧版没有历史地址信息，所以第一次只能绑定读取时的当前地址；迁移完成后若再修改协议或地址，仍需重新保存。旧版 `plain:` 回退格式会在系统安全存储可用时重新加密，不再保留明文；安全存储不可用时保持原记录不变并明确提示。`null`、空字符串、缺字段、version 不匹配或无法解密的记录也会原样保留，但不会发送。Anthropic 使用 `x-api-key`，OpenAI 兼容与 Ollama 使用 `Authorization: Bearer`；没有 key 时请求不带认证头，由自托管服务决定是否允许，云服务通常会返回 401。

模型能力、模型列表和 Ollama Cloud 额度请求都有 12 秒超时。非本机供应商没有 key 仍会发起不带认证头的请求，让自托管服务自行决定是否允许。界面只把精确 origin `https://ollama.com` 识别为 Ollama Cloud，例如 `https://ollama.com.evil.example` 不会命中。网页打开请求只在协议为 `http:` 或 `https:` 时交给系统浏览器，其他协议直接拒绝。

SSE 支持 CRLF、一个事件内多行 `data:`、跨 chunk 的 UTF-8 和最后一个没有尾随空行的事件。NDJSON 按行增量解析，损坏行会带上行号报错，非对象 JSON 也会拒绝。解析器不会吞掉回调里抛出的协议错误。连接在尚未收到任何字节时遇到 `UND_ERR_SOCKET` 会换新连接重试一次；已经输出内容后断流则直接报错，避免重复回答。

渲染侧：`remark-gfm` + `remark-math` + `rehype-katex` + shiki。**流式输出边到边排**：不再先裸文本、结束才排版，delta 每帧合并后就地重排 markdown，公式、表格、列表都是长出来的；代价是每帧重新解析，所以 shiki 高亮在流式期间退化成纯 `<pre>`（`live` 开关），写完才上色。滚动跟随由**尺寸变化**驱动，不是每次渲染后滚一下：markdown、KaTeX、高亮代码、图示都是在 React 画完之后才把高度撑开的，所以在 effect 里滚一次总是差一截。`Thread` 给内容和滚动容器各挂一个 `ResizeObserver`，只要内容长高就补一次；是否补由滚动事件决定（阈值 96px，往上翻就停，翻回底部恢复）。两个例外：**刚发出问题时强制贴底**（发送是一个动作，不是漂移的滚动，从历史中段发问也会落到新消息上）；**新消息流开始时不重新测量**，以免拽走正在读历史的视角。思考区有自己的 40vh 滚动条，跟着自己的 `stick` 走，主滚动区够不到它。

提问框右侧是一个圆形按钮：箭头 = 发送，方块 = 停止（都是图标，没有文字）。

答案靠左、`提问` 靠右成一枚圆角气泡（最大宽度 78%）；每条消息下面有 `复制` 图标（复制原始 markdown），最后一条回答在没有后代分支时还有 `重试` 图标。重试会清空该节点的正文、思考**和工具记录**，原地重发，不追加新的提问节点；发送上下文排除目标节点和它在同线程中的后代。已有分支的答案会隐藏重试，避免悄悄改变分支继承点。两个按钮**等这条回答流完**才出现——流式过程中没有可复制或可重试的东西。

图标按钮曾经都偏右 2px：`button` 的 UA 默认内边距是 `1px 6px`，22px 的按钮内容区只剩 10px，比 14px 的图标还窄，grid 的 `justify-items: center` 对超宽子项按"靠左对齐"处理，于是图标整体右移 (14−10)/2 = 2px。reset 里统一 `button { padding: 0 }` 后，按钮中心与图标中心完全重合（实测 `btnC == svgC`）。

设置面板曾经有个 macOS 专有的坑：`.page-head` / `.margin-head` 是拖拽区，设置面板盖在它们上面时，表头的关闭按钮会落进拖拽区里被系统吃掉，只有全屏（拖拽区失效）才点得动。现在 `.scrim` 显式 `-webkit-app-region: no-drag`。

`terminated` 这类报错不是我们抛的，是 undici 的 `UND_ERR_SOCKET`——对端把连接关了。现在错误框会带上原因（`terminated（UND_ERR_SOCKET）`），并且在**一个字节都还没收到**时对 `UND_ERR_SOCKET` 自动换新连接重试一次（连接池里的旧 keep-alive 套接字常这样死掉）；已经吐字之后再断就不重试了，免得重复输出。

对话命名不单独配模型：主对话第一次答完，用**设置里「分支与命名所用」那个预设**（`branchPresetId`，默认「速答」）发一次非流式短请求拿标题，`streamChat` 复用、25 秒超时，取首行、去引号标点、截 24 字。命名一次就记 `session.named = true` 落盘，失败不重试；在它返回之前，首条提问的前 40 字充当标题（`session.ts` 的 `appendNode`）。

左栏不再是一条常驻的细边：收起按钮在栏头（`对位` 右边），收起后同一个方框图标落到页面左上角，再点展开。

收起是有动画的：`.rail` 用 `margin-left: -220px` 滑出去（不是 `display:none`，那样没法过渡），正文区跟着从 1001px 平滑长到 1221px；`visibility` 延迟到动画结束才隐藏，配合 `inert` 把按钮移出 Tab 序。展开时那个 `›` 按钮自己有个 `unfold` 淡入位移。模型爱写 `\[...\]` / `\(...\)`，而 `remark-math` 只认 `$` / `$$`，所以 `Markdown.tsx` 的 `normalizeMath()` 先把这两种定界符换算过去——只改围栏代码段和行内代码**之外**的部分。模型还常把独立公式写成一行的 `$$E=mc^2$$`，或让一个 `$…$` 单独成段——remark-math 都当成行内公式，于是靠左。`displayMath.ts` 在 KaTeX 之前把它们扶正：**一段里只有一个公式就是独立公式**；句中用 `$$` 写的公式按源码位置识别，原地按独立公式排。提示词同时要求 `$$` 各自单独占一行。图示也照这个规矩：块级的 SVG、图片、canvas 居中，句子里的小图标保持行内；驱动它的滑块由 `figureFence` 归成一行 `.figure-controls`，跟着居中，周围文字照常左对齐。表格用 `.table-wrap` 横滚，GFM 任务列表用 `accent-color` 对齐，KaTeX 显示公式自带横滚。

Ollama Cloud 就是 `kind: 'ollama'` + `baseURL: https://ollama.com` + Bearer key，与本机 `http://localhost:11434` 同一套代码。

### 接进来的 Ollama 接口

| 接口 | 用途 | 落在哪 |
|---|---|---|
| `POST /api/chat` | 对话，NDJSON 流，`think` 原样透传 | 主流程 |
| `POST /api/show` | `thinking.values` → 思考档位 | `ThinkSelect` |
| `GET /api/tags` | 云端模型清单 → 模型下拉 | `ModelField` |
| `GET /api/balance` | 额度余额（`included` / 旧版 `session`+`weekly` / `purchased`） | 设置·供应商行 |
| `GET /api/usage?range=24h` | 24 小时请求数、花费 | 同上 |

`balance` / `usage` 限流 10 次/分钟，所以只在打开设置时取一次，不轮询；非 `ollama` 供应商直接返回 `null`，不显示这一行。

其余接口（`/api/generate`、`/api/embed`、`/v1/systemone`、web search/fetch、`pull`/`push`/`create`/`copy`/`delete`/`ps`）是推理模式与模型管理，聊天客户端用不上，没有实现。

### 上下文预算从哪来

Ollama 的 `/api/show` 一次拿两样东西：`thinking.values`（思考档位）和 `model_info["<arch>.context_length"]`（模型自报的窗口，arch 前缀因模型而异，按后缀匹配）。页眉的 `142 / 131.1k` 里，上限由 `effectiveContextLimit()` 定：预设里填了数字就以预设为准，填 0 / 留空就按模型自报的窗口，本机 Ollama 再封顶 32k（自报 128k 的模型在本机也只要 32k 的 `num_ctx`）。OpenAI / Anthropic 的 `/v1/models` 不公布窗口，只能靠预设手填；模型没公布长度、又不是本机 Ollama 时没有上限，页眉只显示消息数，不显示 `/ 0`。

### 怎么开分支

在任意一条**回答里选中一段话**，选区末尾会浮出 `⑂ 分支`；点它就是从这个节点开一条分支，选中的那段话会作为出处留在面板顶部（`Thread.quote`，4 行截断）。每条回答右侧的 `⑂` 按钮是整条开分支的快捷方式。

### 上下文继承怎么算

会话是 `threads` 的树，每个分支记住 `parentThreadId` 和 `forkFromNodeId`。取上下文时沿着链往上走，每条祖先线程只取到「下一层分叉点的那个节点（含）」，再拼上自己的消息：

```
主对话   u1 a1 u2 a2
            └─⑂ 分支 1:  forkFromNodeId = a1  →  上下文 = u1 a1 + 分支 1 自己的消息
                  └─⑂ 分支 2:  从分支 1 的某节点 fork
                                      →  上下文 = u1 a1 + 分支 1 到分叉点 + 分支 2 自己的
```

见 `src/renderer/src/session.ts` 的 `walk()`。继承来的这一段和主对话自己的请求逐字节相同（系统提示词也一样），所以分支的第一条提问之前就是一个现成的缓存前缀；分支的旁注、引文和问题都在它后面。空内容的节点（被停止、报错的回答）不会回放给模型。重试时额外传入 `excludeNodeId`，当前线程只取目标节点之前的消息；预算裁剪在这段实际前缀上重新执行。

## 图示：同一棵 DOM

图示是正文里的一句话，不是插进来的插图：没有外框、标题栏、底色、阴影。做到这一点靠的是**它根本不在另一个文档里**。

| 写法 | 什么时候用 | 落在哪 |
|---|---|---|
| ` ```html ` 围栏 | 默认。布局、表格、SVG、颜色、联动、滑块、分步，都写在里面 | 正文 DOM 里的 `div.figure[data-fig]` |
| ` ```widget ` 围栏 | 只有必须写脚本时（canvas、动画循环、拖拽计算） | 沙箱 iframe，透明、自动高度 |

`svg` / `xml` 围栏同样按图示处理，但提示词只教模型用 `html`，SVG 写在里面；围栏之外裸写的 `<svg>` 仍由 `richText.ts` 兜住，不再是推荐写法。`latex` / `tex` / `math` / `katex` 围栏走 KaTeX，其余才是代码块。

### 为什么不割裂：同一棵 DOM + `@layer` / `@scope`

`figureFence.ts` 把围栏里的 HTML 解析成 hast，直接替换掉原来的 `pre`，根节点是 `div.figure[data-fig="<scope>-<序号>"]`。它和正文在同一棵 DOM 里，所以字体、字号、行高、墨色、链接、`.katex` 全部是**继承**来的——模型什么都不写，读起来就和正文一样；它要主动覆盖才会显得是外来的。

模型的 `<style>` 由 `figureCss.ts` 交给浏览器自己的 `CSSStyleSheet` 解析，再包进 `@layer figure { @scope ([data-fig="…"]) { … } }`：

- `figure` 是 `@layer reset, prose, figure` 里最后一层，模型的规则能盖过 prose 的默认样式，却盖不过应用自己未分层的规则；
- `@scope` 让选择器只在这一张图内生效，写 `body{…}` / `:root{…}` 会被改成图自己的根；`@keyframes` 名字按图编号，两张图都写 `spin` 也不会互相覆盖；`id` 和 `url(#…)`、`for`、`aria-*` 引用一起加前缀；
- 不用 CSS 选择器正则去读 CSS：字符串、注释、转义、嵌套都交给解析器。

**流式期间就地长出来**：围栏每一帧都重新解析，半截标签由 parse5 补全；图的 `id` 只由位置决定（`scope` + 围栏序号），所以元素身份跨帧稳定，React 只补差量，滑块、动画和已展开的状态不会重置。正文里的 `$…$` 也会在图里排成公式。`widget` 例外：它拥有一个 iframe，重挂会重播，所以等整条回答结束才挂。

### 色调、零件、运行时

**色调**：`:root` 里 `--tone-1 … --tone-5`（陶红、赭、苔绿、石板蓝、梅紫）各配一个 12% 的浅底 `--tone-N-wash`，与纸色、墨色、墨绿 accent 同一家族，低饱和、色相彼此可分，作为文字放在 `--paper` 上都 ≥ 4.5:1。`.t1`…`.t5` 给文字和 SVG（`currentColor` 的描边与填充）上色，`.w1`…`.w5` 是浅底；正文里的 `span/mark/strong/em`、KaTeX 公式项、图里的元素用同一套 class，同一个概念在三处同色。

**零件**（`.figure` 内，`@layer prose`）：`.cols` 自动换行的等宽列、`.compare` 左右对照（中间一道细线）、`.steps` 分步、`.flow` 横向流程（节点间带箭头）、`.kv` 键值、`.timeline` 竖向时间线、`.note` 旁注、`.chip` 小标签（正文里也能用）。它们和页面同一套语言：细线分隔、浅底强调，没有阴影、外框、圆角卡片。`.prose` 是 `container-type: inline-size`，零件按**所在栏**的宽度折叠（分支面板比主栏窄，视口查询不知道这件事）：`.compare` 变纵向、`.flow` 变纵向并把箭头改成向下。图里的 range / checkbox / radio / button / select / output 都按页面风格重画，用 accent 色，不保留浏览器默认外观。

**运行时**（`figureKit.ts`，启动时 `install` 一次，全部事件委托；模型的标记不能带脚本，交互靠属性声明）：

- `data-link="x"`：悬停或聚焦任一个，同一条消息（`[data-msg]`）里所有 `data-link="x"` 的元素（正文、公式、SVG）得到 `data-linked`，CSS 负责高亮（文字给浅底，SVG 描边加粗）。公式里写 `\htmlData{link=x}{…}` / `\htmlClass{t1}{…}`，KaTeX 的 `trust` 只放行这两个命令。
- `data-var="k"`：`input` / `select` 的值写到最近 `[data-fig]` 的 `--k`，并填充同图里的 `[data-show="k"]`。
- `data-plot="sin(k*x)"` + `data-x` / `data-y`：按 `viewBox` 映射采样约 200 点算出 `d`，NaN、Infinity 和越界很远的点处断开；变量是 `x` 和同图 `data-var` 的当前值，变化即重算；`data-axes` 画坐标轴。表达式由 `expr.ts` 递归下降编译成闭包再反复求值，不用 `eval` / `new Function`。
- `.steps`：直接子元素是各步，运行时维护 `data-at` 和 `data-current`，CSS 只显示当前步并淡入；所有步叠在同一个格子里，图和按钮的位置不随步数变化。上一步 / 下一步 / `2 / 5` 由 `figureFence` 以 hast 追加，React 持有，运行时只处理点击和填计数。

运行时状态只放在 `data-*` 属性（和 `--k` 变量）上，不往 React 管理的元素加 class——React 更新 `className` 会把它冲掉。因为图是流式长出来的，一个按帧节流的 `MutationObserver` 负责给后来出现的控件、步骤和曲线做初始化；所有同步都是幂等的。`<input value>` / `checked` 在 `figureFence` 里改成 `defaultValue` / `defaultChecked`，否则 React 会把控件当成受控的，滑块拖不动。

图里的 `<a href="#x">`：`Markdown.tsx` 的 `Link` 对 `#` 开头的地址在页内平滑滚动到该元素，不改 `location.hash`；其他地址仍交给系统浏览器。

### widget 的定位

`widget` 是逃生口，不是默认：它是 `sandbox="allow-scripts"` 的 iframe（没有 `allow-same-origin`，拿不到本文档和 `window.api`），`referrerPolicy="no-referrer"`、CSP `default-src 'none'`，高度通过 `postMessage` 上报并核对 `event.source`。为了不像一扇窗：挂载时对 iframe 自身 `getComputedStyle`，把 `--ink*` / `--accent*` / `--tone-*` / `--rule*` / `--paper*` / `--r-*` / `--sans` / `--mono` 以及实际的字号、行高、字体写进 srcdoc，所以 widget 里的 `var(--accent)` 和正文是同一个值，分支面板里也跟着衬线；没有硬编码的色板。第一次高度上报之前 `opacity: 0`，之后淡入，不会先闪一块 150px 的空白再跳。

### 安全

本轮明确**不为安全加限制**：围栏内容只去掉 `<script>`、`iframe`、`object`、`embed` 和 `on*` / `javascript:`，其余保留。`figureHtml.ts`（六条禁令：脚本与 `on*`、嵌入类标签、外链 `href/src`、CSS 里的 `@import` 与外部 `url()`、`position: fixed | sticky`、`target`）目前没有接进渲染链路，只保留它和测试，留给以后重建隔离边界时使用。围栏之外的裸 HTML 仍然走 `richText.ts` 的白名单。

### 流式与选区

- 流式期间图就地长出来；`widget` 等回答结束才挂。
- 图就在回答的 DOM 里，所以划选图里的文字再开分支，与选正文没有区别（`body.contains(range.commonAncestorContainer)`）。

## 设置：五页

设置不是一张长列表，是五页（`Settings.tsx` 只负责外壳：900×700 的 sheet、172px 左栏、右侧独立滚动）：模型 / 指令 / 阅读 / 用量 / 数据。**高度是固定的**：一页一高度会让每次点击都像闪一下，而外框是唯一不该动的东西。

页面里没有卡片。一个 section 是「小标题 + 一组行」，行之间一条 hairline，外面没有边框；每个设置项的写法是**左边一行字，右边一个控件**，代价或说明作为第二行灰字跟在名字下面。输入框是无边框的填充块（`--margin`，不是 `--paper-raise`——后者和纸面差得太小，字段会读成标签）。这套词汇叫 `.set-rows / .set-row / .set-label / .set-desc / .set-control`，四页共用；`模型` 页在纸面外仍然用 `.group`，但 `@layer` 之下被 `.sheet .group` 压平成无框、行间一条线。

预设是**两行**：上行是名字 + 供应商 + 模型 + 删除，下行是「温度 0.3 · 上下文 按模型 · 思考 默认」这种带小标签的行内字段。七列挤一行时，思考控件的刷新按钮会溢出到删除按钮那一格——这不是样式问题，是放不下。

| 页 | 内容 |
|---|---|
| 模型 | 预设（模型、温度、上下文预算、思考档位）、默认主/分支预设、供应商（地址、key、思考声明、连接测试、拉模型） |
| 指令 | 两段系统提示词（主对话、图示）和分支首问前的那段说明 |
| 阅读 | 字号、行距、栏宽，下方是同一套排版管道的实时预览 |
| 用量 | 本对话与全部会话的 token 数、能力缓存条目与体积、会话文件数量与体积 |
| 数据 | 数据目录与「在 Finder 中显示」、导出全部对话、清空全部对话；底部是版本 |

设置项分两类落点：

- **模型相关的留在预设里**，不进全局默认。同一件事只有一个地方能改，否则两处必然打架。
- **其余都进 `settings.preferences`**，每个字段可选，缺省就是内置默认值，所以旧 profile 不需要迁移代码，只是读起来像默认。主进程读取时对阅读三项做范围钳制（字号 0.85–1.25、行距 1.5–2.1、栏宽 560–880），手改坏的文件不会把正文变成 2px。

阅读三项是三个 CSS 变量（`--reader-scale` / `--reader-leading` / `--col`），由 `App.tsx` 写进 `:root`，两个面板同时生效，不需要重渲染散文。分支面板的字号是 `calc(14.7px * var(--reader-scale))`，行高在 `--reader-leading` 上加 0.07，保持它一贯的稍小稍松。

**深色主题没有做**：读起来不是加一组变量，KaTeX、shiki、图示里允许的 `style`、`#`/`data:` 图片都要逐个过对比度，工作量接近其余所有设置之和。阅读页因此没有留一个死控件。

## 用量与缓存

**token 数来自供应商，不估算。** `Usage = {input?, output?, cached?}`，三个字段各自独立：供应商没说的字段就是没有，界面显示 `—`，不拿一个像样的数字顶上。

| 协议 | 输入/输出从哪来 | 缓存命中 |
|---|---|---|
| OpenAI 兼容 | 请求带 `stream_options.include_usage`，最后一个 chunk 的 `usage` | `prompt_tokens_details.cached_tokens` |
| Anthropic | `message_start.usage.input_tokens`、`message_delta.usage.output_tokens` | `cache_read_input_tokens` |
| Ollama | 终止对象的 `prompt_eval_count` / `eval_count` | 没有 |

`streamChat` 返回 `{calls, usage}`；每一轮结束就发一条 `usage` 事件（调用了工具的轮次也算钱），渲染层把它加到当前节点上。**会话总额是推导出来的**（遍历节点求和），不是累加的——重试会替换节点的 usage，累加会把上一轮永久算进去。

**缓存分成三类，只有第三类是真的省钱：**

1. 进程内：`modelMeta` / 模型列表 / 账号信息的 Map，加上 in-flight 去重（同一个模型不会并发探测两次）；`nodeCosts` 是 WeakMap，节点不可变所以成本只算一次；`MarkdownView` 是 `memo`，流式时不会重新解析整段历史。
2. 磁盘：`model-capabilities.json`，键是「地址+模型」的哈希，不含明文。设置里能看到条数与体积，可清空。
3. 供应商侧的 prompt 缓存：**我们不做请求缓存**，每轮把完整上下文整段重发。前缀不变时由供应商自己命中——OpenAI、DeepSeek 是自动的；Anthropic 必须显式打断点，所以 `system` 写成 `[{type:'text', text, cache_control:{type:'ephemeral'}}]`，并且 400 提到 `cache_control` 时退回纯字符串重试一次。断点落在 system 块上，工具 schema 在它前面，一起被缓存。

Ollama 请求带 `keep_alive: '10m'`：默认空闲五分钟就把模型卸载，一个 20GB 的模型在对话中途重载比一直驻留贵得多。

## 提示词：一套系统提示，分支的说明跟着首问

`src/shared/prompts.ts`（渲染层也要读默认文本，所以放在 shared）。**系统提示词只有一套，主对话和分支发的是同一串字节**：供应商按前缀缓存，分支继承的正好是主对话那一大段历史，system prompt 一变就整段缓存作废。所以系统提示词依次是：主对话那一段（`MAIN_PROMPT`，角色 + 怎么讲）、`PLAIN_RULES`（说人话：默认读者聪明但不是行家、术语第一次出现就解释、先具体例子后一般结论、一句一事、公式前说要算什么、不写「显然」）、项目对话才有的沙箱与工具段、`FIGURE_RULES`——分开写一定会漂。

分支自己的话（`BRANCH_PROMPT`：不复述、不重新介绍、短比长好、追问多半是没看懂要换更朴素的说法）不放在 system prompt 里，而是作为一段括号里的旁注，加在**这条分支第一条提问的前面**，排在它继承的全部历史之后（`withQuote()` 里，有引文就接「针对这段：> …」）。它只在首问出现一次，此后每轮都原样重放，所以分支自己的缓存前缀也稳定；嵌套分支继承父分支的首问时，带的就是父分支那条旁注。

`FIGURE_RULES` 先讲**什么时候画**（文字说不清的关系才画：几何、结构、状态变化、多维对比、随参数变化；能行内上色解决就不画），再讲怎么画。方向是：**图是句子，不是插图**。默认 ` ```html `（SVG 写在里面），` ```widget ` 只用于必须写脚本；不加标题、编号、图注、外框、底色、阴影；紧挨着需要它的那句话放，宁可两张小图不要一张仪表盘；正文用颜色和 `data-link` 指向图里的元素，不写"如下图所示"；能行内就行内（给术语、公式项上色）；窄栏要能读（分支的旁注另外要求图更小、viewBox 宽不超过 360）；**色调是标记不是涂装**——只给要区分的词和形状上色，同一概念全程同一色调，一条回答两三个色调；`data-var` 只在同一个围栏里有效；widget 没有网络，只能用原生 JS。它列出了模型可以用的全部东西——色调 class、零件 class、`data-link`、`data-var` + `[data-show]`、`data-plot`、`.steps`、公式里的 `\htmlData` / `\htmlClass`、CSS 变量清单——并给三个短而完整的例子（联动、参数驱动、零件版式）。

### 怎么注入

`promptReserve()` 和主进程的 `runTurn` 用同一个 `systemPromptFor({ root, prompts })`：渲染层用它估预算，主进程用它拼真正发出的 system 消息。请求里不再有「哪个声音」这个字段。注入点在 `runTurn`：`history = [system, ...req.messages]`，之后每一轮工具调用都往同一个 `history` 里 push，所以 system 始终是第一条，位置稳定。

分支的旁注走消息：`contextMessages()` 给**每条非主线程的第一条提问**挂上 `branchNote(prompts)`（读者改写的分支那一段，否则内置文本），有引文再接上引文。旁注不存进节点，只在拼请求时加，所以界面里看到的还是读者自己打的字。它按实际发送的字节计入 `contextSize()`，和引文一样算进预算。

协议各自的写法不同：OpenAI 兼容和 Ollama 是 `messages[0]`；Anthropic 必须放在顶层 `system`（它不接受 role=system 的消息），由 `anthropicMessages()` 过滤掉。

**上下文预算必须算上它。** `promptReserve()` 用同一套估算量出 system prompt 加工具 schema（`TOOL_SCHEMA_TOKENS = 520`，实测的 JSON 大小），裁剪和页头的「已用 / 上限」都用扣掉 reserve 之后的额度。此前 reserve 被当成 0：预算 8k 的模型实际发出 8k + 2.5k，页头显示的数字也偏小。

三个已知缺口：
- 系统提示词约 2.3k token（中文按字算），小窗口模型（4k）几乎吃满预算，裁剪会很激进。
- 工具调用的 `tool_calls` 与结果只在同一轮里有效：下一轮用户提问时 `contextMessages` 只回放 `{role, content}`，模型会忘记上一轮读过什么。
- 会话文件列表（`listSessions`）每次全量解析所有会话，只为了 id / 标题 / 更新时间。会话多到几百条时这是启动最慢的一步。`ChatRequest.prompts` 带读者改写的三段：**改写只替换那一段**，`PLAIN_RULES`、项目沙箱、以及另外两段照旧——共享的规矩是契约，不是性格。空白覆盖等于内置（`slot()` 里 `trim() || fallback`），所以删光文本框不会删掉规矩。

设置页的编辑框显示的是**此刻真正发给模型的文本**（不是 placeholder），所以不需要解释「空着」和「默认」的差别；点「恢复默认」是把那个键删掉，内置文本立刻回到框里。

## 主对话与分支是同一个面板

主对话列和右侧分支面板**不是两套界面**，都通过 `Conversation` 渲染：传进去的只有头（页眉 / 面包屑）、`prefix`（引用 + 继承条，仅分支）和输入框占位文字。滚动区、输入框、空状态、工具行折叠、复制/重试按钮全在共用代码里。

代价是多一个组件；换来的是「改一处，两个面板同时生效」。之前吃过亏：空状态只做了主对话，分支面板同样空着却没人发现。

两条机械约束，用 `tests/panes.test.mjs` 钉住（源码级断言，跑一次就知道有没有绕过去）：

- `App.tsx` 和 `Margin.tsx` 只能通过 `<Conversation>` 渲染，不许自己组合 `<Thread>` / `<Composer>`
- 滚动容器只有一个类名 `.pane-scroll`（`Thread.tsx` 里的 `SCROLLER`）。以前是 `.page-scroll, .margin-scroll` 两个字符串，加第三个面板时滚动跟随会静默失效

## 思考怎么发出去：由供应商声明，不由 kind 猜

`Provider.thinking = { format, levels? }`（设置里每个 OpenAI 兼容供应商多一行「思考写法 + 思考档位」）。档位是**声明**的，声明了就不发任何探测请求：

| format | 写进请求的样子 |
|---|---|
| `reasoning_effort` | `reasoning_effort: "high"` |
| `deepseek` | `thinking: {type:"enabled"}` + `reasoning_effort` |
| `qwen` | `enable_thinking: true` + `reasoning_effort` |
| `openrouter` | `reasoning: {effort:"high"}` |
| `think` | `think: "high"`（Ollama 方言） |
| `none` | 什么都不发 |

`thinkingFormatOf()` 在 `shared/providerConfig.ts`，缺省按 kind 推：ollama→think、anthropic→none、openai→reasoning_effort。`buildProtocolBody` 只认 `format`，不再用 `kind` 决定写法——这正是 DeepSeek / Qwen / OpenRouter / 中转各家差异所在。

解析顺序：**声明的 `levels` → Ollama `/api/show` → 探测（仅 OpenAI 兼容）→ 无控件**。400 且报错点名 `reasoning_effort` / `reasoning` / `enable_thinking` / `thinking` 中任一字段时，删掉它们重试一次。

## 模型能力缓存与设置联动

- Ollama：`/api/show` 给 `thinking.values` 和 `context_length`，照抄，不硬编码。
- OpenAI 兼容：协议里没有公告能力的文档，所以只在服务端拒绝探测值并明确列出合法档位时采用。支持 `supported / allowed / valid / accepted values`、`must / should be one of`、`expected one of` 等常见校验文案；静默忽略未知值就不显示档位，也不按模型名或地址猜测。
- 服务端明确表示完全不支持 `reasoning_effort` 时返回“无思考档位”，只在本次运行内缓存这个确定结果；错误提到该参数但没有列出可解析的档位时视为不确定，不缓存。
- HTTP 200、网络错误、认证错误和无法解析的校验错误都属于不确定结果；刷新失败不会删除上次成功档位，只显示可重试错误。
- 主进程只把成功取得明确档位的结果写入磁盘；超时、5xx、断网、401/403、无法解析的错误等临时或不确定失败会抛给渲染层，显示「读取思考能力失败 · 重试」，不会当成“这个模型没有能力”缓存。
- 设置里的思考控件旁有“重新读取”按钮，会绕过内存和磁盘缓存重新探测；刷新失败时保留上次可用档位并显示提示，刷新成功返回“无档位”时才移除旧记录。
- Ollama 只返回 `contextLength` 是部分成功：缓存会合并新的窗口信息并保留旧档位；没有旧档位时只把窗口用于本次进程，不把它当成思考能力写入磁盘。
- 请求里如果对方 400 且报错点名 `reasoning_effort`，就删掉这个字段重试一次，不会因为一个可选参数整轮失败。
- Anthropic：没有可查的等级，只能自己填上下文。
- 模型列表取不到时（没 key、地址错、离线），字段下面会出现一行「取不到模型列表 · 重试」，而不是悄悄退化成输入框让人猜。
- 缓存作用域使用规范化后的协议和地址，并对包含凭据摘要在内的完整范围再做 SHA-256；磁盘上没有明文 key，也不能用旧地址或旧 key 的成功结果命中新配置。同一请求在途时去重。改供应商名字或预设名不会让缓存失效；`id` / `kind` / `baseURL` 变化或 key 更新才清对应供应商的能力、模型列表和额度缓存。
- 预设里切换供应商会清空 `model` 和 `thinking`；切换模型会清空 `thinking`；新预设的 `thinking` 为空。线程切换预设时清掉该线程的显式思考覆盖，让新预设自己的默认值生效。

## 项目与文件工具

项目根目录加入时先做 `realpath`，聊天请求还会再次确认它仍在 `projects.json` 中；模型只能看到这个根目录内的文件。现有工具是 `ls`、`read`、`grep`、`write`、`edit`，没有 `bash` 或 `find`。

- `ls` 列目录，`read` 按行号和 offset/limit 读取文本，`grep` 用大小写不敏感正则搜索；`grep` 跳过常见依赖/构建目录、二进制和大文件，并限制命中数。
- `write` 可创建父目录并整文件覆盖，`edit` 只替换唯一原文；两者都需要用户批准。
- 写前审批行展示统一 diff 预览。预览还会生成覆盖完整规范化路径、目标是否存在、完整修改前内容和完整修改后内容的 SHA-256 fingerprint；批准后执行前会重新预览并比对。审批期间目标被修改、创建或删除时取消写入，要求重新读取。16k 预览截断不影响 fingerprint。参数非法、路径越界、目标位于项目外或是指向项目外的符号链接时，工具失败且不会改动文件。
- 工具参数按 schema 校验：`read.path`、`grep.pattern`，以及 `write` 的 `path/content`、`edit` 的 `path/old/new` 都必须是字符串。缺失的 `content` / `new` 会报参数错误，不会被当成空串或字符串 `"undefined"` 写入。
- 本机没有 shell 注入面；文件路径统一相对项目根目录解析，绝对路径、`..` 越界和 Windows 盘符绝对路径都会被拒绝。

## 测试

`pnpm test` 使用 Node 内置的 `node:test`，不新增测试框架。当前测试覆盖：

- 会话树分叉、空回答过滤、预算裁剪、`contextSize` 与发送上下文一致，以及既有回答重试时的目标排除。
- 文件工具的读写/搜索、参数类型、写前预览、审批 fingerprint、预览后目标变化取消、绝对路径与 `..` 拒绝、符号链接逃逸拒绝、非 UTF-8 文件拒绝写回、`offset`/`limit` 校验、写入不留临时文件。
- 供应商 URL 规范化、HTTP/loopback 边界、凭据/query/hash 拒绝、协议与 key binding。
- 旧版 Key 的裸密文与 `plain:` 回退迁移、已绑定记录读取、异常记录拒绝，以及旧 Key 到本地兼容服务的探测链路。
- OpenAI 兼容错误文案解析、确定结果缓存、无法解析/认证失败/网络中断不缓存，以及换 Key 后重新探测。
- 思考档位跨实例持久化、HTTP 200 与明确不支持的区分、Ollama `contextLength` 部分刷新、空结果/失败不落盘、手动刷新、损坏缓存修复、写失败降级，以及地址/协议/模型/凭据隔离。
- NDJSON/SSE 的跨 chunk 解析、损坏数据与回调错误传播。
- 流式请求本身：SSE 增量按 `thinking`/`answer` 分流、并行工具调用按槽位累积（缺 `index` 也不会并成一个）、Ollama NDJSON 的工具参数、400 点名 `reasoning_effort` 时重试一次、中断后不再发第二次请求。
- 五种思考写法各自产出的字段、`false` 不等于开启、Anthropic 永远不发档位、`normalizeProvider` 保留并校验声明。
- 面板架构：两个面板都走 `Conversation`、滚动类名唯一、空状态两个面板都有（防止「只改主对话」再次发生）。
- 围栏分类与图示 hast：`html/svg/xml` 围栏变成 `div.figure[data-fig]`（id 由位置决定、跨帧稳定）、`$…$` 变成 KaTeX 节点、`id`/`for`/`aria-*`/`url(#…)` 加前缀、`<input value>` 与 `<option selected>` 改成初始值、`data-link`/`data-plot`/class 原样保留、每个 `.steps` 追加上一步/下一步和计数、半截 HTML 不抛错。
- 表达式求值器 `expr.ts`：优先级、右结合的 `^`、一元负号、函数与常量、变量、错误输入抛出带原因的错误、不会取到原型上的名字、不是 `eval`。
- `figureHtml.ts` 的六条禁令（保留的规则集，当前未接入渲染）：CSS 里的 `@import`/外链/`expression`/`position:fixed` 判为不安全、`url()` 按值逐个裁决。
- 正文标记：`span/mark/strong/em` 可带 `data-link`（只留 `[\w-]`）和 `t1–t5`、`w1–w5`、`chip`，其他标签与其他 class、`data-*` 照旧剥掉。
- 内联 SVG 清洗器：合法图保留几何与 `data-figure`、`script`/`style`/`iframe` 连内容丢弃、`foreignObject` 不漏 HTML、`on*` 与外来 `href` 去掉、`class` 不活、`id` 改名后 `marker-end` 跟着改、`style` 只留绘图属性、无 `viewBox`/超大/嵌套整块丢、流式期间不出图、陌生标签拆壳留内容、损坏输入不抛错。
- 图示居中：连续的 `data-var` 控件归成一行控件条（只装着控件的外层容器自己变成控件条），图形留在外面，流式中控件条位置不变。
- 独立公式扶正：单独成段的公式变独立公式、句中 `$$` 按源码位置识别、`$` 保持行内、多个公式或带文字的段落不动。
- 提示词：主对话与分支共用同一套系统提示词（分支那一段只是首问前的旁注）、带同一份说人话规则和图形契约、契约列出全部可用的色调/零件/属性/公式写法和求值器支持的函数、不再提内联 svg、三个例子且总长受控、项目段只在有根目录时出现、不对模型提产品名。
- 缓存前缀：分支请求以主对话到分叉点为止的消息为逐条相同的前缀（带引文、不带引文各一），旁注只挂在首问上，分支第二轮里首问一字不变，旁注计入 `contextSize`。
- `threadOutline()` 的分支树：深度优先顺序、兄弟按分叉时间排、空分支标记，以及父线程缺失时的孤儿线程仍然出现。
- JSON 缺失 fallback、损坏文件报错、`0600` 写入，以及同路径并发写的顺序和临时文件清理。

这些测试只使用合成流、系统临时目录和 `127.0.0.1` 回环模拟服务，不连接真实供应商 API；Electron `app.getPath()` / `safeStorage` 相关路径不做进程内伪造。

## 已知取舍

- 一个面板装所有层级，用面包屑往上退；没有做并排的深层小面板
- 只有「开分支」，没有消息编辑 / 兄弟回答切换 / 导出 / 搜索
- 设置页只有五个真控件页；没有语言切换、自动更新、主题市场，也没有每模型的 top_p 一类装饰性参数。判据：**每个设置项都要能回答「改了之后立刻发生什么」**，答不上来的就不该是设置。
- 删除确认是应用自己的对话框（`Confirm.tsx`，`role="alertdialog"`），不是系统 `confirm()`：标题写删什么、副标题写代价，Esc 或点遮罩取消，焦点落在对话框本身（Enter 不会误删），z-index 在设置面板之上。
- 项目可以整体移除：**项目和它的对话一起删**，磁盘上的文件夹一个字节都不动；确认文案写清会删几个对话。当前打开的对话如果正被删掉，会切到列表里的下一条。
- 删预设、删供应商都会弹确认；删预设会把默认预设改指第一个剩下的，删供应商会清对应 key，并把用它预设的 `providerId` 改成第一个剩下的（`model` 和 `thinking` 清空）
- 流式期间只有正在生成的那条消息重排 Markdown 与公式（`MarkdownView` 有 memo，已完成的回答不重解析；shiki 高亮仍延到结束），长回答 + 多公式时吃 CPU
- 每条消息各挂一份 `mouseup`/`keyup`/`scroll` 监听来识别划选；消息很多时是线性开销，还没合并成每线程一份
- 模型目录与上下文窗口不内置，只认服务端或用户声明的值；所以 `contextLength` 往往为空，要靠预设里的「上下文」手动给预算
- 工具只有 `ls/read/grep/write/edit`，没有 `bash`、`find` 或按 hunk 选择；写入审批展示整个变更预览

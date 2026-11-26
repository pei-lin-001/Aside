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
- `settings.json` —— 供应商、预设和当前会话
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

`上下文` 是该预设的 token 预算，0 表示不限。超出时从最旧的消息开始整条丢弃，最新一条永远保留——不做摘要。页眉的用量和真正发送给模型的消息都由同一组 `contextMessages()` / `contextSize()` 计算；只有存在有效上限时才显示 `used / limit`，不限时不显示 `used / 0`。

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

渲染侧：`remark-gfm` + `remark-math` + `rehype-katex` + shiki。**流式输出边到边排**：不再先裸文本、结束才排版，delta 每帧合并后就地重排 markdown，公式、表格、列表都是长出来的；代价是每帧重新解析，所以 shiki 高亮在流式期间退化成纯 `<pre>`（`live` 开关），写完才上色。滚动跟随只在「你本来就在尾巴上」时发生：`Thread` 挂载时按当前位置记一次是否贴底（阈值 96px），之后完全由滚动事件决定——往上翻就停，翻回底部恢复。开始输出时不再重新测量，所以从历史里往上读的时候发问，视角不会被拽下去。

提问框右侧是一个圆形按钮：箭头 = 发送，方块 = 停止（都是图标，没有文字）。

答案靠左、`提问` 靠右成一枚圆角气泡（最大宽度 78%）；每条消息下面有 `复制` 图标（复制原始 markdown），最后一条回答在没有后代分支时还有 `重试` 图标。重试会清空该节点的正文、思考**和工具记录**，原地重发，不追加新的提问节点；发送上下文排除目标节点和它在同线程中的后代。已有分支的答案会隐藏重试，避免悄悄改变分支继承点。两个按钮**等这条回答流完**才出现——流式过程中没有可复制或可重试的东西。

图标按钮曾经都偏右 2px：`button` 的 UA 默认内边距是 `1px 6px`，22px 的按钮内容区只剩 10px，比 14px 的图标还窄，grid 的 `justify-items: center` 对超宽子项按"靠左对齐"处理，于是图标整体右移 (14−10)/2 = 2px。reset 里统一 `button { padding: 0 }` 后，按钮中心与图标中心完全重合（实测 `btnC == svgC`）。

设置面板曾经有个 macOS 专有的坑：`.page-head` / `.margin-head` 是拖拽区，设置面板盖在它们上面时，表头的关闭按钮会落进拖拽区里被系统吃掉，只有全屏（拖拽区失效）才点得动。现在 `.scrim` 显式 `-webkit-app-region: no-drag`。

`terminated` 这类报错不是我们抛的，是 undici 的 `UND_ERR_SOCKET`——对端把连接关了。现在错误框会带上原因（`terminated（UND_ERR_SOCKET）`），并且在**一个字节都还没收到**时对 `UND_ERR_SOCKET` 自动换新连接重试一次（连接池里的旧 keep-alive 套接字常这样死掉）；已经吐字之后再断就不重试了，免得重复输出。

对话命名不单独配模型：主对话第一次答完，用**设置里「分支与命名所用」那个预设**（`branchPresetId`，默认「速答」）发一次非流式短请求拿标题，`streamChat` 复用、25 秒超时，取首行、去引号标点、截 24 字。命名一次就记 `session.named = true` 落盘，失败不重试；在它返回之前，首条提问的前 40 字充当标题（`session.ts` 的 `appendNode`）。

左栏不再是一条常驻的细边：收起按钮在栏头（`对位` 右边），收起后同一个方框图标落到页面左上角，再点展开。

收起是有动画的：`.rail` 用 `margin-left: -220px` 滑出去（不是 `display:none`，那样没法过渡），正文区跟着从 1001px 平滑长到 1221px；`visibility` 延迟到动画结束才隐藏，配合 `inert` 把按钮移出 Tab 序。展开时那个 `›` 按钮自己有个 `unfold` 淡入位移。模型爱写 `\[...\]` / `\(...\)`，而 `remark-math` 只认 `$` / `$$`，所以 `Markdown.tsx` 的 `normalizeMath()` 先把这两种定界符换算过去——只改围栏代码段和行内代码**之外**的部分。表格用 `.table-wrap` 横滚，GFM 任务列表用 `accent-color` 对齐，KaTeX 显示公式自带横滚。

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

Ollama 的 `/api/show` 一次拿两样东西：`thinking.values`（思考档位）和 `model_info["<arch>.context_length"]`（模型自报的窗口，arch 前缀因模型而异，按后缀匹配）。页眉的 `142 / 131.1k` 里，上限取 `preset.contextLimit || 模型自报窗口`——预设里填了数字就以预设为准，填 0 就跟着模型走。OpenAI / Anthropic 的 `/v1/models` 不公布窗口，只能靠预设手填；没有有效上限时页眉只显示消息数，不显示 `/ 0`。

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

见 `src/renderer/src/session.ts` 的 `walk()`。空内容的节点（被停止、报错的回答）不会回放给模型。重试时额外传入 `excludeNodeId`，当前线程只取目标节点之前的消息；预算裁剪在这段实际前缀上重新执行。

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
- `threadOutline()` 的分支树：深度优先顺序、兄弟按分叉时间排、空分支标记，以及父线程缺失时的孤儿线程仍然出现。
- JSON 缺失 fallback、损坏文件报错、`0600` 写入，以及同路径并发写的顺序和临时文件清理。

这些测试只使用合成流、系统临时目录和 `127.0.0.1` 回环模拟服务，不连接真实供应商 API；Electron `app.getPath()` / `safeStorage` 相关路径不做进程内伪造。

## 已知取舍

- 一个面板装所有层级，用面包屑往上退；没有做并排的深层小面板
- 只有「开分支」，没有消息编辑 / 兄弟回答切换 / 导出 / 搜索
- 删预设、删供应商都会弹确认；删预设会把默认预设改指第一个剩下的，删供应商会清对应 key，并把用它预设的 `providerId` 改成第一个剩下的（`model` 和 `thinking` 清空）
- 流式期间只有正在生成的那条消息重排 Markdown 与公式（`MarkdownView` 有 memo，已完成的回答不重解析；shiki 高亮仍延到结束），长回答 + 多公式时吃 CPU
- 每条消息各挂一份 `mouseup`/`keyup`/`scroll` 监听来识别划选；消息很多时是线性开销，还没合并成每线程一份
- 模型目录与上下文窗口不内置，只认服务端或用户声明的值；所以 `contextLength` 往往为空，要靠预设里的「上下文」手动给预算
- 工具只有 `ls/read/grep/write/edit`，没有 `bash`、`find` 或按 hunk 选择；写入审批展示整个变更预览

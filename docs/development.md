# 开发

## 跑起来

```bash
pnpm install
pnpm dev          # 开发模式；监听 main/preload，改动后重启 Electron
pnpm build        # 构建到 out/
pnpm dist         # 构建并打包 dmg / nsis / AppImage
pnpm test         # Node 内置测试，不连接供应商
pnpm typecheck    # TypeScript 检查
```

`pnpm dev` 会同时启动渲染层的 vite 服务和 Electron；只改样式或组件时热更新，改 `main/` 或 `preload/` 会重启窗口。首次使用点左下角齿轮配置供应商；仓库里没有预编译的安装包。

## 打包与名字

- `electron-builder.yml` 的 `productName` 是 `旁问`，appId `ai.local.study-chat`；macOS 出 dmg、Windows 出 nsis、Linux 出 AppImage。
- 应用数据目录仍叫 `study-chat`（`main/index.ts` 里 `app.setName('study-chat')`）。改名不会让已有会话消失；**不要**把它改成 `旁问`，否则旧数据找不到。
- 图标源文件是 `build/icon.svg`，`build/icon.png` 是 1024 的成品；dev 运行时 `app.dock.setIcon()` 会临时换上这张图标，否则 Dock 里显示的是 Electron 自己的。
- `pnpm build` 的输出在 `out/`；`pnpm dist` 的安装包在 `dist/`。
- 打包后 `out/` 在 `app.asar` 里，但 grep 的 worker 用 `node:worker_threads` 直接读文件，看不到 asar。worker 由 electron-vite 的 `?modulePath` 单独打成自包含文件；`electron-builder.yml` 的 `asarUnpack` 只解出 `out/main/chunks/grepWorker-*.js`，`grepRunner.ts` 把路径改到 `app.asar.unpacked`。所以升级 electron-vite 后如果 worker 的产物名或目录变了，要同步改这条 glob；改错了表现为搜索返回「搜索失败」，不会退回主线程跑正则。

## 测试

测试用 Node 内置的 `node:test`，不新增测试框架。`tests/*.test.mjs` 直接 `import '../src/...ts'`，由 Node 自己处理 TypeScript，没有构建步骤；因此测试文件用 `.mjs`，被测源码保持 `.ts`。

```bash
pnpm -s test                       # 全部
pnpm -s test tests/session.test.mjs   # 单个文件
pnpm -s typecheck                  # 类型检查
```

测试只使用合成流、系统临时目录和 `127.0.0.1` 回环模拟服务，不连接真实供应商 API。Electron 的 `app.getPath()` / `safeStorage` 相关路径不做进程内伪造；`agent.ts` 和 `store.ts` 直接 import Electron，测试不加载它们，纯逻辑都拆在可 import 的模块里。

覆盖范围：

- **会话与上下文**：分叉树、空回答过滤、预算裁剪（含 60% 滞回）、`contextSize()` 与发送上下文一致、重试时排除目标节点、缓存前缀、分支旁注只挂在首问、`wire` 的工具轮次逐字节回放、连续用户消息的合成占位。
- **提示词**：主对话与分支共用同一套系统提示词、带同一份文风层和图示契约、文风层不是槽位（存下的覆盖值不生效、不发送）、契约列出全部可用的色调 / 零件 / 属性 / 公式写法和求值器支持的函数、项目段只在有根目录时出现且不提 shell 与 git 子命令、三个例子且总长受控、不对模型提产品名。实验定稿的写作场景提示词（`src/shared/writingPrompts.ts`）还没有调用方，只断言它们与定稿逐字一致。
- **供应商**：URL 规范化与 loopback 边界、凭据 / query / hash 拒绝、协议与 key binding、旧版 Key 的裸密文与 `plain:` 迁移、思考格式与 `false` 语义、统一报错规则（五种协议信封、状态、`code` / `type`）、能力缓存持久化 / 隔离 / 部分刷新 / 损坏修复、供应商目录（id 与地址规范、窗口与输出上限、思考方言与档位、认证头、请求体里的方言和上限、模型级协议覆盖、线上模型列表合并、零数据保留头）、key 状态。
- **流**：SSE 跨 chunk、CRLF、多行 `data:`、NDJSON 行号报错、`thinking` / `answer` 分流、并行工具调用按槽位累积、400 点名字段时重试、中断后不再发第二次请求、`UND_ERR_SOCKET` 在未收到字节时重连。
- **文件工具**：读写 / 搜索 / `find` glob、参数类型、`offset` / `limit`、写前预览与审批 fingerprint、预览后目标变化取消、绝对路径与 `..` 拒绝、符号链接逃逸、GB18030 与 UTF-16 的读取和按原编码写回、GBK 不可逆字符的拒绝、worker 里的搜索超时 / 停止 / worker 起不来、写入不留临时文件。
- **图示与正文**：围栏分类与 hast（id 由位置决定、`id` / `for` / `aria-*` / `url(#…)` 加前缀、`<input value>` / `<option selected>` 改成初始值、`.steps` 追加导航、半截 HTML 不抛错）、独立公式扶正、表达式求值器、`figureHtml` 的安全规则、内联 SVG 清洗、正文标记的 class / `data-link` 白名单、控件条居中。
- **界面纯逻辑**：两个面板都走 `Conversation`、滚动类名唯一、空状态两个面板都有、跳转栏轮次、统计行的速度与用量、用量页的聚合与图表刻度、阅读项的范围钳制、供应商目录的分组与搜索、key 状态、笔记的可见范围 / 引文 / 布局、流式事件归属。
- **存储**：JSON 缺失 fallback、损坏文件报错、`0600` 写入、同路径并发写的顺序与临时文件清理。

`scripts/seed.mjs` 写开发数据目录 `study-chat-dev`，不碰安装版的数据。`scripts/figure-fixtures.mjs` 只在开发时构造内存里的示例会话，用来检查图示外观，不落盘。改完供应商目录（`src/shared/providerCatalogData.ts`）要运行 `node scripts/gen-catalog-index.mjs`，重新生成渲染层首屏用的两份投影（`providerCatalogIndexData.ts`、`providerCatalogModelData.ts`）；忘了跑，`tests/providerCatalogIndex.test.mjs` 会失败。

## 数据在哪

`app.getPath('userData')` 下：

- macOS：`~/Library/Application Support/study-chat/`
- Windows：`%APPDATA%\study-chat\`
- Linux：`~/.config/study-chat/`

这是安装版的目录。未打包的运行（`pnpm dev`、`pnpm start`）用同级的 `study-chat-dev/`，开发数据不会混进正在使用的数据；e2e 用 `ASIDE_USER_DATA` 指到 `/tmp/aside-e2e/` 下。

| 路径 | 内容 |
|---|---|
| `sessions/<id>.json` | 每个会话一棵消息树（`nodes` + `threads`），以及标题、时间、项目 id、命名标记、推导出的 `usage` |
| `notes/<id>.json` | 每条笔记一个文件；`sessionId` 记录写在哪场对话里，可以为空 |
| `settings.json` | 供应商、预设、当前会话，以及 `preferences`（三段可改写的提示词及 `promptBasis`、阅读四项） |
| `projects.json` | 打开过的文件夹：`{id,name,root,createdAt}`，`root` 存的是 `realpath` 解析后的真实路径 |
| `secrets.json` | key 经 `safeStorage` 加密（macOS 走钥匙串），以 `0600` 创建，不写进对话文件 |
| `model-capabilities.json` | 确认过的模型思考档位与上下文长度；只保存作用域哈希和 metadata，不含接口地址、模型名或 key |

笔记的旧版本把 `notes` 存在会话文件里；现在读取会话或笔记时会自动把它们迁到 `notes/`，迁完从会话文件里删掉旧字段，已经迁过的 id 不会重复写。迁移失败不影响会话本身打开。

设置、会话、笔记和能力缓存保存都会按调用顺序排队；JSON 写入使用独立的临时文件、`rename` 替换，同路径并发保存不会互相覆盖临时文件。文件不存在时读取调用方给的默认值；设置或会话文件存在但 JSON 损坏时直接显示带路径的错误，不会静默当成空配置。能力缓存是可选数据，损坏或不可写时退化为本次重新探测，不影响设置和对话。用量历史没有单独的文件，由各会话里的 `usage` 推导出来。

## 仓库约定

- **注释用英文，解释为什么，不解释是什么。** 中文只出现在界面文案、文档和给用户看的错误信息里。
- **界面文案一律中文，简短**：名词或动词短语，不写完整句子解释功能；错误信息说清发生了什么、接下来能做什么。视觉与文案规则先看 [`design.md`](design.md)。
- **纯逻辑放在可 import 的模块里，并配测试。** 不能测的代码尽量薄：Electron 只出现在 `main/` 的必要模块，React 组件只做渲染和事件绑定，计算放进 `session.ts`、`usageStats.ts`、`shared/*` 这类文件。
- **共用类型和纯规则放 `src/shared/`**，主进程、preload、渲染层和测试都能直接 import。
- **不引入新依赖**，除非确实省掉大量自维护代码；不新增测试框架，用 `node:test`。
- **匹配周围的风格**，不要重排没有改动的代码；一个改动只解决一件事。
- **每轮开发提交一次，提交信息用中文**，写清这一轮做了什么、为什么。
- 改完跑 `pnpm -s typecheck` 和 `pnpm -s test`。界面改动再按 design.md 的要求在真实窗口里看一眼。

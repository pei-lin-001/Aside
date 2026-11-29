# 工程约定

这份文档写代码时守什么：仓库怎么分、语言和注释、样式、界面构件、状态、依赖、命名、报错、检查。产品方向见 [vision.md](vision.md)，结构见 [architecture.md](architecture.md)，跑起来见 [development.md](development.md)。两边冲突时以本文为准，并回来改另一份。

每条规则标出它今天是否成立：

- **现状**：代码里已经在这么做。
- **平台化后**：目标，拆核心时落地。今天写新代码尽量向它靠，但不为了它去改现存代码。

---

## 一、仓库结构

### 平台化后：pnpm 多包

| 包 | 放什么 | 今天的对应 |
|---|---|---|
| `packages/shared` | 纯类型与规则 | `src/shared` |
| `packages/core` | 模型与工具循环、存储、后台任务、索引；不 import Electron，不碰 DOM | `src/main` 里与 Electron 无关的部分 |
| `apps/desktop` | Electron 外壳 + 内嵌核心 | `src/main/index.ts`、`src/preload` |
| `apps/server` | HTTP/WebSocket 服务、鉴权、Docker | 今天没有 |
| `apps/web` | 界面，桌面与浏览器共用 | `src/renderer` |
| `e2e/` | 自动操作测试，覆盖两种客户端 | 根目录 `e2e/` |
| `experiments/` | 实验，不进产品构建 | 根目录 `experiments/` |

今天的仓库是单包：`src/main`、`src/preload`、`src/renderer/src`、`src/shared`、`tests`、`e2e`、`scripts`、`experiments` 分目录，不分包；`pnpm-workspace.yaml` 只用来关掉一个 Windows 打包依赖。

### 依赖方向

| 包 | 可以 import | 不能 import |
|---|---|---|
| `shared` | 无 | 其他包、`node:*`、React、Electron |
| `core` | `shared`、`node:*` | Electron、DOM、`web` |
| `web` | `shared`、React、DOM | `node:*`、`core`、`desktop`、`server` |
| `desktop` | `core`、`shared`、Electron | `web` 的内部模块 |
| `server` | `core`、`shared`、`node:*` | Electron、`web` 的内部模块 |

- **web → shared；core → shared；desktop / server → core + shared；永不反向。** 现状的方向已经成立：`src/shared` 里没有 `from 'node:`，也没有 React；`src/renderer` 里没有 `from 'node:`。
- **web 不用 Node API。** 需要文件、哈希、时间戳的地方都通过接口问核心。现状成立：渲染层只用 `window.api`、`localStorage` 和浏览器 API。
- **Electron 只出现在外壳里。** `safeStorage`、`dialog`、`app.getPath` 留在 desktop，通过接口交给 core。现状：`src/main` 里 import Electron 的只有 `index.ts`、`store.ts`、`attachmentStore.ts`、`models.ts` 四个，其余都可以脱离 Electron 跑。
- **测试只 import 不碰 Electron 的模块。** 现状：`tests/*.test.mjs` 直接 import `.ts`，Node 自己剥类型。`agent.ts` 自己不 import Electron，但它 import 的 `store.ts` 有，所以同样进不了测试；能测的纯逻辑都拆在 `turn.ts`、`approvals.ts` 这类文件里。

---

## 二、语言与注释

- **TypeScript strict，ESM。** 现状：`tsconfig.json` 里 `target: ES2022`、`module: ESNext`、`moduleResolution: Bundler`、`jsx: react-jsx`、`strict`、`noUnusedLocals`、`noEmit`；`include` 是 `src` 和 `electron.vite.config.ts`。具体版本以 `package.json` 为准（TypeScript 7.0.2、React 19.3.1、Electron 45.4.1），本文不复制。
- **包内声明 ESM。** 现状：源码全用 `import` / `export`，但 `package.json` 没有 `"type": "module"`，测试脚本靠 `--disable-warning=MODULE_TYPELESS_PACKAGE_JSON` 压掉 Node 的警告。平台化后：每个包显式声明，测试不再需要那个开关。
- **注释用英文，解释为什么，不解释是什么。** 现状成立。`src/` 里少数几处中文注释都是引用界面用词（`已保存`、`用时`）或文档里的决定编号（`已定 Q2`），不是解释。
- **界面文字一律中文，只从一份文案表来**（2026-11-29 定）。现状：文案仍直接写在组件里，43 个 `.tsx` 里有 35 个带着中文字面量。平台化后：一份文案表，组件里不出现中文字面量；加英文只是加一张表。表的归属见第十节的「待定」。
- 中文与西文之间的空格、全角标点、数字与单位之间的空格属于文案本身，规则在 [design.md](design.md) 第七节，不在代码里校正。

---

## 三、样式

- **纯 CSS。** 不用 Tailwind，不用 CSS-in-JS，不加 CSS 预处理器。现状成立。
- **变量是唯一取值来源**：颜色、圆角、间距、字号、阴影、动效。现状：颜色、圆角（`--r-xs` … `--r-xl`）、阴影（`--shadow-1` / `--shadow-pop` / `--shadow-sheet`）、动效（`--ease`、`--fast`、`--slow`）、字号（`--fs-*`）、控件高度（`--ctl*`）都是变量；间距还没有变量，直接写 4 的倍数。
- **颜色只能出现在两个 token 块里**：`:root` 和 `:root[data-theme='dark']`，两块的变量一一对应。现状成立：两块之外的样式里没有一处颜色字面量；`tests/icons.test.mjs` 拒绝图标里的写死颜色，`tests/themeContrast.test.mjs` 守住两套主题的对比度。
- **样式按组件拆开、和组件放在一起。** 平台化后：一个组件一个 `.css`，与 `.tsx` 同目录。现状：一份 `styles.css` 加 `fonts.css`。
- **级联分层**：`@layer tokens, base, components, utilities`。现状：只有 `@layer reset, prose, figure;`。
- **写死的数值让测试失败。** 现状：只有颜色有测试。圆角、间距、字号、阴影、动效直接写在样式表里（`styles.css` 里 614 处 `px` 在 token 块之外），靠评审。平台化后：每一类都有测试。
- **图示的样式自成一界**：`@layer figure` 低于应用自己的规则，`@scope` 限制它能匹配到哪。现状成立，见 [figures.md](figures.md)。

---

## 四、界面构件

| 一层 | 平台化后 | 现状 |
|---|---|---|
| 行为（键盘、焦点、按压、浮层定位、无障碍） | React Aria Components 1.22（Apache-2.0），样式全来自我们的变量 | 自己写：`transient.ts` 记登记表与 Esc 归属，`dismiss.ts` 是唯一的监听处 |
| 动效 | Motion 14（MIT），弹簧用 `visualDuration` + `bounce`，与 Apple 的预设一一对应 | CSS 过渡，`--fast` / `--slow` |
| 数字滚动 | Number Flow 0.6（MIT） | 没有 |
| 颜色计算 | Radix Colors 3.0 + culori 4.0，生成我们自己的变量 | 手写十六进制 |

- **关闭与短暂表面只有一套。** 开关、外面按下、Esc、焦点交回谁，只由 `useDismiss` 回答；组件自己的键盘监听只处理它独有的键。现状成立，`tests/transient.test.mjs` 钉住规则，规则在 [interaction.md](interaction.md) 第二节。平台化后换成 React Aria 里对应的那一套，规则不变。
- **图标只有一个来源**：`icons/icons.ts` 存名字到 SVG 内容，`Icon.tsx` 渲染，界面里不内联 SVG 图标。现状成立，`tests/icons.test.mjs` 检查网格、描边与颜色。
- 图标之外的 SVG 只有三处：`Spinner.tsx` 的转圈、`StatsLine.tsx` 的上下文圆环、模型在图示里自己画的（走 `richText.ts` 的白名单）。
- **组件只做渲染和事件绑定，计算放进可测试的模块。** 现状：`rightPane()`、`partitionAnswer()`、`scrollFollow()`、`noteGeometry.ts` 都是这样；`tests/panes.test.mjs` 检查两个对话面板都经过 `<Conversation>`、中栏的文件不借用对话的壳。

---

## 五、状态

- **zustand，一个职责一个 slice。** 现状：`src/renderer/src/store/` 下 10 个 slice（`sessions`、`stream`、`threads`、`settings`、`models`、`projects`、`boot`、`notice`、`file`、`browse`），加 `persist.ts`（落盘队列）、`index.ts`（初始 state 与组合）、`types.ts`（每个 slice 的类型）。新加一个 slice 要写它的 `StoreXxx` 类型、进 `initialState`、进 `index.ts` 的组合。
- **进行中的事情属于它自己的对象。** 一次请求属于 `requestId → 对话、线程、消息`；打开的文件属于项目；草稿和引文属于输入框。屏幕显示什么不决定写到哪。规则和表格在 [interaction.md](interaction.md) 第四节，现状成立。
- **只落读者自己的选择。** `view`、`focusThreadId`、正在跑的请求都在内存里；读者拖过的宽度、笔记卡的位置、最近打开的文件在 `localStorage`。现状成立。
- **写盘走一条路**：`store/persist.ts` 按 id 排队、400 ms 合并、已经删掉的 id 不再写回。现状成立；笔记 400 ms、设置 350 ms 各自在调用处合并。
- **纯逻辑抽成模块并配测试。** 现状：`session.ts`、`anchor.ts`、`usageStats.ts`、`composerStats.ts`、`rightPane.ts`、`figureFence.ts` 等大多数纯逻辑模块各有一份同名测试，文件名与被测模块一致。

---

## 六、依赖准入

- **新依赖要写理由**：省掉什么、为什么不能自己写。理由写在提交信息或 PR 里，代码里不再重复。
- **先过资源清单**：新依赖必须在 [plan/design-system.md](plan/design-system.md) 第三节的清单里；不在就先改那份文档，再改 `package.json`。现状：清单里的 React Aria、Motion、Number Flow、Radix Colors、culori 都还没装。
- **优先用平台，不引库。** 现状：测试用 `node:test` 不引框架；`glob.ts` 自己写匹配；`atomicJson.ts` 自己写原子写；`grepRunner.ts` 用 `node:worker_threads`；没有 uuid、dayjs、lodash、clsx。
- **许可证只允许 MIT、Apache-2.0、ISC、BSD、OFL。** 现状：22 个运行时依赖和 10 个开发依赖全部在此范围。
- **不新增测试框架。** `node:test` 是唯一的一层。

---

## 七、命名、文件与模块大小

| 东西 | 规则 | 例子 |
|---|---|---|
| 组件文件 | 大驼峰 `.tsx`，一个文件一个导出的组件 | `Message.tsx`、`Margin.tsx` |
| 模块文件 | 小驼峰 `.ts`，名字是它管的那个名词或动词 | `anchor.ts`、`docSource.ts` |
| 纯逻辑 | 和界面文件分开，`xxx.ts` 配 `tests/xxx.test.mjs` | `rightPane.ts` / `rightPane.test.mjs` |
| store slice | `store/<职责>.ts`，导出 `xxxSlice` | `store/stream.ts` |
| 测试 | `tests/<模块>.test.mjs`；场景在 `e2e/<场景>.e2e.mjs` | `tests/session.test.mjs`、`e2e/generation.e2e.mjs` |
| 变量、函数 | 小驼峰 | `openFile`、`docMarkers` |
| 类型、接口、组件 | 大驼峰 | `DocLocator`、`AttachmentRef` |
| 常量 | 全大写加下划线 | `TOOL_RESULT_TOKENS` |
| 布尔 | 读起来像一句话 | `canOpenProjectFile`、`isLocalEndpoint` |
| 导出 | 只用具名导出 | 全仓只有 `grepWorkerPath.ts` 一个 `export default` |

- **import 用相对路径，没有别名。** 现状成立：渲染层写 `../../shared/types`。
- **由 Node 直接加载的模块写 `.ts` 后缀**（测试 import 的、worker 入口），经过打包器的不写。现状：四十来个文件写了，大多数值导入没写，两种并存；统一成哪一种见第十节的「待定」。
- **按职责拆，不按行数拆。** 现状：纯逻辑模块多在 100–700 行，store slice 都在 400 行以下；上千行的只有样式表、`Notebook.tsx` 和 `session.ts`，主进程 `index.ts` 也接近一千。
- **一个文件有两种以上的理由要改，就该拆。** 上一次这样拆的是 `store.ts`（1181 行拆成 slice），理由写在 [plan/stage-1-documents.md](plan/stage-1-documents.md)。

---

## 八、报错与日志

- **给读者看的错误是一句中文**：发生了什么、下一步做什么，不道歉、不卖萌。原始文本收进 `详情`（等宽、可选中、可复制）。现状：唯一入口是 `src/shared/errors.ts` 的 `describeError()`，五种协议的信封、HTTP 状态、Node 的 error code 都在那里归类；界面不直接印 `error.message`。
- **主进程抛的错本身就是中文。** 现状：`src/main` 里 66 处 `throw new Error`，写进消息的内容全是「项目文件夹不在了，重新加入项目」这种一句话；没有给读者看的英文原文，界面层也不再翻译一次。跨 IPC 之后它就是一段字符串。
- **错误规则按状态码，不按供应商。** 现状：`tests/errors.test.mjs` 拒绝 `errors.ts` 和 `providers.ts` 里出现供应商名字面量。
- **提示条只有一条**，寿命在 `shared/notice.ts`：状态 2.5 秒、错误 6 秒、带动作的错误 12 秒。答案里的错误内联在那条消息里，不弹全局提示。
- **不该打断读者的失败一律吞掉**：GC、文件监视、缓存写入都 `.catch(() => undefined)`，成功不出声。现状：主进程里 24 处。
- **日志。** 现状：全仓只有一处 `console.warn`（能力缓存不可用），没有日志模块、没有级别、不落盘、没有遥测。平台化后：服务端一行一条结构化日志（请求、任务、错误），另有一份审计日志（登录、令牌、执行的命令），审计内容见 [security.md](security.md)；格式、级别与保留期见第十节的「待定」。

---

## 九、格式与检查

- 两个空格缩进、单引号、语句行末不写分号、多行结构带尾逗号。现状：手写，没有格式化工具；行末分号只出现在注释与 CSS 里。
- 一行写到 100 列左右，超出的多半是数据表（`providerCatalogData.ts`）或长字符串。
- **没有 linter，没有 formatter，也没有 CI 配置。** 检查只有三条命令：`pnpm -s typecheck`、`pnpm -s test`、`pnpm -s e2e`。
- `typecheck` 只看 `src` 和 `electron.vite.config.ts`；`tests/`、`e2e/` 是 `.mjs`，不进类型检查。
- 改完跑 typecheck 和 test；界面改动再在真实窗口里看一遍（[design.md](design.md) 第九节）。
- 提交一轮一次，提交信息中文，写清做了什么、为什么。流程见 [process.md](process.md)。

---

## 十、待定

1. **linter 与格式化**：引哪一套（ESLint + Prettier、Biome、oxlint + Biome format），要不要在 `typecheck` 之外加一条 `lint`。今天靠手写和评审。
2. **测试进不进类型检查**：`tests/`、`e2e/` 现在是 `.mjs` 直接 import `.ts`；要进检查就换后缀或加一份 `tsconfig`。
3. **import 后缀统一成哪一种**：带 `.ts`（Node 直接跑、不经过打包器）还是不带（打包器解析）。
4. **模块行数上限**：要不要设一条（例如单文件 600 行）作为评审信号。
5. **文案表放在哪个包、键怎么命名**（`composer.placeholder` 这种扁平键，还是按页面分组），以及桌面与浏览器怎么共用同一份。
6. **服务端日志的格式、级别、轮转与保留期**。

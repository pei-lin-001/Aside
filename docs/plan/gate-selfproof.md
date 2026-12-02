# 守门检查的反向自证：清点与运行

debug-harness 第四阶段验收项「守门测试的反向自证逐条复核：注入缺陷后必须变红」。
本文件只清点与运行，不改任何测试。

- 基线：`ca02420`（工作树另有负责人未提交的 `e2e/branches.e2e.mjs`、`e2e/*Shots.mjs`、`uiTour.mjs`、`walk-fixes.e2e.mjs` 改动，未触碰）。
- 构建：`pnpm -s exec electron-vite build --outDir out-e2e-polish`，一次，`✓ built in 834ms`。
- 运行环境：macOS，全部 e2e 用 `ASIDE_E2E_OUT=out-e2e-polish`，每条命令 `perl -e 'alarm N; exec @ARGV'` 封顶。
- 工作树里另一人的未提交改动（`e2e/branches.e2e.mjs`、`e2e/*Shots.mjs`、`uiTour.mjs`、`walk-fixes.e2e.mjs`、`src/renderer/src/debug/settle.ts`）本次未触碰；`out-e2e-polish` 的构建包含它们（bundle 里能读到 `settle.ts` 的新条件 `manuscriptImport && !error`）。
- 判据分两类：**注入后变红并点名注入物** = 有自证且有效；**无注入** = 只有「干净时零违例」正例，不能证明检查会红。
- 运行完 `pgrep -fal "[/]tmp/aside-e2e"` 里没有我起的进程（文末有最后一次的原始列表：残留 4 行属于另一个 worker）。
- **先看第四节**：「仍绿 / 空操作 / 量不到的」按严重度排在最前（这是本任务的主要产出），表在前后文。

## 一、e2e 守门检查

「自证」一列写现有的注入方式；「运行」一列是本次实测（`out-e2e-polish`）。红 = 断言失败，绿 = 通过。

| 文件:测试名 | 守的规则 | 反向自证（现有） | 本次运行结果 | 失败信息点名注入物？ |
|---|---|---|---|---|
| `e2e/dragRegions.e2e.mjs` › 每个可交互控件都必须是 no-drag | 计算样式里任何控件都不能是 `drag`；每个视图至少要找到拖窗区（否则守卫空过） | `ASIDE_DRAG_NEGATIVE=control`（`.rail-new` 加 `drag !important`）、`=noregion`（隐藏 `.drag-strip`）；注入前先读回事实证明生效（f0414ac） | 绿 ~3.4s；两种注入都**红** | 是：`control` 逐视图点名 `button.rail-new「新对话」`；`noregion` 列出 11 个没有拖窗区的视图 |
| `e2e/dragRegions.e2e.mjs` › 只有 `.drag-strip` 能拖，且它不压在控件上 | 拖窗口的元素只有 `.drag-strip`；它无子元素、压在控件上即违例 | `ASIDE_DRAG_NEGATIVE=1`（给 `.page-head` 加 `drag !important`） | 绿 1968ms；`=1` **红** | 是：`对话：除 .drag-strip 外还有元素在拖窗口`，actual `['header.page-head', 'header.page-head::after']` |
| `e2e/dragRegions.e2e.mjs` › 每个控件的整个盒子都不在窗口的拖动区里 | 用 Electron 自己的拖窗区命中计数（`ELECTRON_DEBUG_DRAGGABLE_REGIONS`）判断九点采样，控件任何一点在拖动区即违例 | `ASIDE_DRAG_NEGATIVE=1`（渐隐带 `drag` + 工具条不自减）、`ASIDE_DRAG_NEGATIVE=edge`（加粗右半边 `::after` 可拖） | 绿 32899ms；`=1` **红**；`=edge` **红** | 是：`=1` 点名 `branch-bar-toggle 分支栏` 与工具条 `we-bar` 及 `加粗/斜体/…/更多` 与「按钮之间的缝」；`=edge` 只点名 `button.we-bar-button「加粗 ⌘B」6 个采样点在拖动区（436,83 448,83 436,95 448,95 …）`（文稿编辑 + 吸顶两视图） |
| 同上测试内的采样自检（`distinct` 去重像素数断言） | 九点采样不能塌成一点：`distinct >= 控件数 × 5` | 无独立注入；`ca02420` 修 `push()` 夹取后由断言自身守 | 绿（随上一行）；`=edge` 的 6 个不同坐标即采样的活证 | — |
| `e2e/hitTargets.e2e.mjs` › 看得见的控件，中心点必须命中它自己 | 每个可见控件的中心 `elementFromPoint` 必须是它自己（27 个页面/悬停态） | **无**（靠测试 2 的注入证明扫描有效） | 绿 20026ms；打印每页控件数：对话 37、论文库 31、论文 28、文稿 44、设置·阅读 20 … | — |
| `e2e/hitTargets.e2e.mjs` › 把 `.library-tail` 的修复覆盖回去 | 同一条命中规则，注入 12-02 的旧状态 | 常开（无环境变量）：`addStyleTag` 把 `.library-tail-idle` 复原成 `pointer-events: auto`、操作行复原成 `position: static` | 绿 1187ms，注入后确实报出 | 是：`覆盖回去之后报出 2 处：button.library-act「所属项目」、button.library-act「删除论文」`；取回后断言再次为空 |
| `e2e/hitTargets.e2e.mjs` › 引用卡与附件托盘的 × 都是扫得着的 | 悬停出现的两个 × 能被命中扫描扫到 | `ASIDE_HIT_NEGATIVE=1`：悬停画出后给每个 × 盖同尺寸透明框，先断言中心点已命中盖层（f0414ac） | 绿 2757ms；注入**红** | 是：`附件的 × 按不到、引用卡的 × 按不到`，点名命中的 `div.e2e-negative-cover` 与坐标 |
| `e2e/audit-selfcheck.e2e.mjs` › `hit` | 可见控件中心必须命中自身 | 常开：透明 `div` 盖住「新对话」 | 绿（测试 11277ms 内含全部 10 条） | 是：`hit rail › button[aria-label="新对话"]`（实测含 `div`） |
| 同上 › `occlusion` | 笔记按钮不得压在正文列上 | 常开：把笔记钮停靠点挪到正文里一处无控件的点 | 同上 | 是：`occlusion note-button`（实测点名 `text-col`） |
| 同上 › `overflow` | 不得有横向可滚动量 | 常开：中栏塞 3000px 空 div | 同上 | 是：`overflow middle`（实测含 `scrollWidth`） |
| 同上 › `truncation` | 标签不得被截断 | 常开：把「论文库」标签压到 20px | 同上 | 是：`truncation rail-entry › span「论文库」` |
| 同上 › `dragRegion` | 拖窗区里的可点控件必须 `no-drag` | 常开：`page-head` 设 `drag`、其中「分支栏」按钮设 `initial` | 同上 | 是：`dragRegion page-head › button[aria-label="分支栏"]` |
| 同上 › `alignment` | 同组地标左沿一致 | 常开：正文列 `margin-left: 30px` | 同上 | 是：`alignment text-col`（实测含 `text-col=`） |
| 同上 › `railSelection` | 左栏实心选中恰好一处 | 常开：给第二行加 `is-here` | 同上 | 是：`railSelection rail-row`（并点名该行标题） |
| 同上 › `name-title` | 图标按钮不得用原生 `title` | 常开：给「新对话」加 `title` | 同上 | 是：`name rail › button[aria-label="新对话"]`（实测含「测试提示」） |
| 同上 › `name-label` | 图标按钮必须有 `aria-label` | 常开：删掉「新对话」的 `aria-label` | 同上 | 是：`name rail › button[data-name="新对话"]`（实测含「aria-label 没有」） |
| 同上 › `unregistered` | 每个可见控件必须落在已声明地标内 | 常开：往 `body` 塞一个游离 `button` | 同上 | 是：`unregistered button「未登记」` |
| 同上 › 六个地方零误报 + 每页 audit 预算 | 干净界面除 `KNOWN` 外零违例；一页 `audit()` ≤ `BUDGET_MS.audit`（2000ms） | **无注入**（`KNOWN` 是冻结的产品问题白名单，不是注入） | 绿；实测每页 2.6–17.7ms（对话 17.7、项目文件 6.1、论文库 3.0、论文 3.0、文稿列表 2.6、文稿 9.9），1600 宽 15.2ms | — |
| 同上 › `settle` 等动画 | 注入 400ms 动画后 `settle` 必须等到它 | 常开：`rail-mark.animate(400ms)` | 绿 | 是：`settle 等动画：414.9ms，waitedFor animations`（断言 `>= 380ms`） |
| 同上 › `settle` 等字体 | 正在加载的字面必须等到 | 常开：找一个 `unloaded` 字面并 `fonts.load()` | 绿，未跳过 | 是：`settle 等字体（Noto Serif SC）：59.6ms` |
| 同上 › `settle` 等慢请求 | 进行中的 IPC 必须等到 | 常开：`window.api.e2e.slow(400)` | 绿 | 是：`settle 等慢请求：403.4ms`（断言 `>= 380ms`） |
| `e2e/audit-selfcheck.e2e.mjs` › 监控不改变被测对象：观察器不改变渲染次数 | 开/关观察器渲染次数相同（关 vs 关 先证可复现） | **无注入**（对比同一工作负载的两个文档；开关本身读回断言，拼错的键在运行时与启动两条路都报 `TypeError`） | 绿 33–36s / 3 次全绿；关 vs 关 与 开 三次计数逐字段相同：`{"markdown.live":11,"markdown.view":11,"message.margin":12,"message.page":10,"thread.margin":9,"thread.page":2}` | — |
| `e2e/perf/observer-overhead.e2e.mjs` › 观察器开销（按需基准，**不在 `pnpm e2e` 里**） | 主线程任务时间总份额 ≤ 2%，且每项观察器的份额；噪声底 > 1% 时报「量不准」并非零退出 | `ASIDE_OVERHEAD_NEGATIVE=1` 给开侧注入约 5% | 2 次空闲/半忙机器：噪声底 2.19% / 3.68% → **两次都红（量不准）**，总份额 -0.02% / 0.33%；负向 1 次噪声底 0.60%、总份额 **10.17%** → 红并点名 `store 3.20%` | 负向是：`观察器让主线程任务时间多了 10.17%，超过 2% 的目标（开 618ms / 关 561ms，噪声底 0.60%）` |
| `e2e/ui-polish.e2e.mjs` › 工具条/页眉/纸面同一条左沿 | 对齐规则（左沿相等、纸不被裁、900 收图标） | **无** | 绿 1214ms | — |
| 同上 › 文稿列表：页眉标题、筛选词、行内标题同一条左沿 | 对齐规则 | **无** | 绿 1143ms | — |
| 同上 › 改写操作带不盖住选段的行 | 浮层不盖内容、Esc 后不移位 | **无** | 绿 1366ms | — |
| 同上 › 比较页：标题是标题块，编号与目录来自文档 | 结构与对齐同源 | **无** | 绿 2136ms | — |
| 同上 › 导入失败行危险色左沿、拖放点亮纸边 | 状态色与拖放反馈 | **无** | 绿 1604ms | — |
| 同上 › 建议数同源（芯片、徽标、导出菜单） | 同一个数只有一个来源 | **无** | 绿 1459ms | — |
| 同上 › 未配置模型：没有可按的盘 | 空态下不可发出 | **无** | 绿 1777ms | — |
| 同上 › 同名两行：末段是时刻 | 列表行可区分 | **无** | 绿 1003ms | — |
| 同上 › 文稿列表行与论文库行同一规则：等距内缩、同心圆角、一个槽位 | 列表行几何 + 同心圆角 | **无** | 绿 1104ms | — |
| `e2e/ui-review.e2e.mjs` › 对话页三栏同一条左沿 | 对齐规则 | **无** | 绿 2746ms | — |
| 同上 › 对话页页头不透明，消息不穿出标题行 | 滚动容器不裁出不透明硬边 | **无** | 绿 2977ms | — |
| 同上 › 位置标记只在悬停/滚动时出现且不压正文 | 浮层不盖内容 | **无** | 绿 3826ms | — |
| 同上 › 文稿页笔记按钮落在纸外、纸让出槽 | 浮钮不盖内容 | **无** | 绿 2588ms | — |
| 同上 › 开分支栏时笔记按钮不压正文列 | 同上 | **无** | 绿 3750ms | — |
| 同上 › 文件页「引用」浮钮完全落在纸内 | 同上 | **无** | 绿 1668ms | — |
| 同上 › 右栏预设与权限：完整名称或只剩图标 | 溢出/截断规则 | **无** | 绿 3534ms | — |
| 同上 › 历史面板每行单行、数字列右沿对齐 | 单行不折行 + 数字列对齐 | **无** | 绿 1558ms | — |
| 同上 › 笔记面板搜索框与悬停行不同灰、筛选项等距 | 层级色差 + 光学对齐 | **无** | 绿 1976ms | — |
| 同上 › 论文库与文稿筛选项文字等距、选中底色只向外出血 | 光学对齐 | **无** | 绿 1317ms | — |
| 同上 › 页头动作按钮同一种形状高度内边距边框 | 控件规格统一 | **无** | 绿 1318ms | — |
| 同上 › 左栏只有一处实心选中，属于中栏当前显示的东西 | 与 `audit` 的 `railSelection` 同一条规则，独立实现 | **无** | 绿 2922ms | — |
| 同上 › 中栏滚动容器与中栏同宽 | 滚动容器不窄于中栏（阴影不被裁） | **无** | 绿 2833ms | — |
| `e2e/network-guard.e2e.mjs` › E2E 不连外网 | E2E 下 `model:catalog` 必须立刻失败，主进程点名挡下谁 | 反向自证测试（常开）：同一 `example.invalid` 地址守卫开 → `ERR_BLOCKED_BY_CLIENT` + 拦截行，`releaseNetworkGuard` 后 → `ERR_CONNECTION_CLOSED`、无拦截行；`ASIDE_E2E_NETWORK_GUARD=0` 整轮卸下（f0414ac） | 绿 2/2；卸下守卫 2/2 **红** | 是（点名主机与错误码） |
| `e2e/diagnostics.e2e.mjs` › 诊断日志四种事件齐全、正文一个字也不进 | 诊断日志不落正文（哨兵文字） | 正面自检 + `ASIDE_DIAG_NEGATIVE=1`：页面抛出带哨兵正文的错误（f0414ac） | 绿；注入**红** | 是：`正文进了诊断日志：哨兵「…」里的一段「SENTINEL」出现在这里` |
| `e2e/debug-bridge.e2e.mjs` › 每个地方都走到表里的那一行 | `docs/model.md` §四 的每一处都能 `goto`，快照三列与 `PLACE_TABLE` 一致；`settle` 后 1 秒再拍必须相同；单格 ≤ `BUDGET_MS.cell`；`LANDMARKS` 无装饰项 | **无注入**（「1 秒后再拍相同」是自证式不变式，不是缺陷注入） | 绿 26235ms；单格 99–771ms（预算 1000ms），最慢「项目文件」771ms / settle 732ms | — |
|  ↳ 反向自证（f0414ac） | 同上 | `ASIDE_BRIDGE_NEGATIVE=landmark`（左栏地标改名）、`=late`（settle 返回后起 300ms transition） | 两种注入都**红** | 是：`这些地标一次都没有出现在快照里：rail（注入…）`；`对话：settle 之后一秒，快照变了——静止判定有漏洞（注入…）` |
| `e2e/dbg-session.e2e.mjs` › 一条命令查一次 | `start ≤ 15s`、`reload ≤ 5s`、每格 `≤ 1s`；`act` 的 hover / select 真的发出并读回 `:hover` 与选区 | `ASIDE_DBG_NEGATIVE=budget`（文件内 `start` 预算改 1ms）（f0414ac） | 绿；注入**红** | 是：`start 用了 813ms，预算 1ms（注入 ASIDE_DBG_NEGATIVE=budget）` |
| 同上 › 分片：两个片、一份 ASIDE_TEST_RUN | 分片记录能合成一轮 | **无注入** | 绿 13211ms | — |
| 同上 › 故意失败的 e2e 在预算内留下现场 | 失败必须留下截图/快照/事件/两边控制台/错误，且 `bundleMs ≤ 2000ms` | **有**：故意失败的子场景（本身就是反例） | 绿 9396ms，record `ok:false` 与六件现场齐全 | 是（错误原文 `这条失败是故意的`） |

## 二、单测里的守门

单测的「反向自证」形态不同：输入是构造的，用例本身就是反例，通常不需要再注入。
下表只标出**没有**反例的那几条。

| 文件:测试名 | 守的规则 | 反向自证（现有） | 本次运行结果 | 失败信息点名？ |
|---|---|---|---|---|
| `tests/e2eWaits.test.mjs` › e2e 里没有新增的固定等待（棘轮） | e2e 不许新增/变大固定等待 | 基线比较（`tests/e2eWaits.baseline.json`） | 绿；实测 `固定等待：31 处（基线 341），8 个文件`（基线偏松，见第四节） | — |
| `tests/e2eWaits.test.mjs` › 棘轮能咬：新增、变大、豁免行、注释行 | 棘轮本身会红 | **有**：临时文件造 `新增 / 变大 / 变小 / 豁免 / 注释 / 非 sleep 的 setTimeout` | 绿 1.7ms | 是（`变大和新增都要失败`、`基线里没有的文件算新增`） |
| `tests/e2eReap.test.mjs`（9 条，含 `leftoverLines` 清单拼接 3 条：三层树、活父进程、坏行） | 只回收 ppid=1 的 e2e Electron，Helper 跟随主进程，自己的 PID、用户应用、dev 实例、非 Electron 遗孤都不碰 | **有**：每条用构造的 `pid ppid command` 行给出正反例 | 绿，6/6 | 是（`deepEqual` 列出该杀/不该杀） |
| `tests/e2eNetwork.test.mjs`（9 条） | E2E 只允许回环/`file:`/`aside:`/`data:`/`blob:`；其余立刻失败并报主机名；`localhost.evil.com` 不算本机；带凭据按真主机判 | **有**：放行与拦截两半各自成对，含 `fetch` 不真调用、`webRequest` 两条通道、`globalThis.fetch` 唯一出口 | 绿，9/9 | 是 |
| `tests/diagnosticsIpc.test.mjs` › 每一条 `ipcMain.handle`/`on` 都在包装之后执行 | 全 app 的通道都经过诊断包装 | **有**：扫描 `src/main/**` 里所有注册点，逐条断言可达性与同一份 `ipcMain` | 绿（12/12 文件全过） | 是（`x 在包装之前注册了通道` / `用的不是共享的 ipcMain`） |
| `tests/diagnostics.test.mjs` › 哨兵文字进不了日志 | 每种 entry 的文字字段都不落正文 | **有**：哨兵文字逐个字段试 | 绿（14/14） | 是 |
| `tests/motionTokens.test.mjs`（13 条） | 全 app 的时长/曲线只能来自 `--motion-*` / `--ease-*`；生成的块与 `motion.ts` 同源；TS 里不得写自己的时长/曲线 | **有**：正例 + 「旧名字已消失」「重新生成幂等」 | 绿，13/13 | 是 |
| `tests/icons.test.mjs`（6 条） | 图标清单与绘制原语；没有 tsx 直接画字形；不再引用退役的 `Icons.tsx` | **有**：`no tsx still paints a bare icon glyph` 就是反例扫描 | 绿，6/6 | 是 |
| `tests/themeContrast.test.mjs`（5 条） | 两套主题墨色达 WCAG AA；图形标记达 3:1；启动色等于 `--paper` | **有**：两套主题 × 三种底色的成对断言 | 绿，5/5 | 是（对比度数值） |
| `tests/harnessHelpers.test.mjs`（36 条） | `known` 前缀匹配、`settle` 失败信息、`act` 简写、分片估算与预算文案 | **有**：`known` 的「前缀不是子串」「空 known 不放行」等成对用例；`summaryText` 超预算用例 | 绿，36/36 | 是 |
| `tests/testStats.test.mjs`（16 条） | 单文件中位 ≤ 30s、整轮 ≤ 8min 判为失败；单文件运行不与整轮比；失败率与最近失败原因 | **有**：构造三条 run，其中一条超单文件预算、一轮超整轮预算 | 绿，16/16 | 是（`超预算的文件：…`） |
| `tests/diagSummary.test.mjs` › 汇总 20MB 日志在 3000ms 预算内 | `BUDGET_MS.diagSummary` | **无注入**（真实 20MB 数据 + 计时） | 绿；实测 `20.0MB，235716 条，366.9ms（预算 3000ms）` | — |

## 三、`BUDGET_MS` 逐项：谁在守，谁没守

| 预算 | 在哪被判 | 反向自证 | 本次结果 |
|---|---|---|---|
| `start` 15000 | `e2e/dbg-session.e2e.mjs` | 无（真实计时） | 绿 |
| `cell` 1000 | `e2e/dbg-session.e2e.mjs`、`e2e/debug-bridge.e2e.mjs` | 无 | 绿（99–771ms） |
| `audit` 2000 | `e2e/audit-selfcheck.e2e.mjs` | 无 | 绿（2.6–17.7ms） |
| `reload` 5000 | `e2e/dbg-session.e2e.mjs` | 无 | 绿 |
| `failBundle` 2000 | `e2e/dbg-session.e2e.mjs` › 故意失败的现场打包 | 有（子场景必失败） | 绿 |
| `tour` 180000 | 只有 `scripts/debug/tour.mjs`（`pnpm dbg tour` 超预算 `exitCode=1`） | 无，且**没有任何测试**覆盖这条路径 | 未运行（跑整轮导览需 3 分钟预算 + 分片，超出本任务范围） |
| `e2eFileMedian` 30000 / `e2eAll` 480000 | `tests/testStats.test.mjs`、`tests/harnessHelpers.test.mjs` | **有**（构造超预算 run） | 绿 |
| `diagSummary` 3000 | `tests/diagSummary.test.mjs` | 无 | 绿（366.9ms） |
| `SETTLE_LAG_FRAMES` 2 | `e2e/settle-lag.e2e.mjs`：页面内独立计帧，动画 / 布局 / 定时器三种变化各 5 次 | `ASIDE_SETTLE_NEGATIVE=1`（测试侧多等 4 帧） | 正常三种都是 2 帧（恰好用满）；注入后 6 帧，红 |

---

## 四、仍绿 / 空操作 / 量不到的（先看这些）

按「像 dragRegions 那样看着在量、其实量不到」的严重度排序，每条附我看到的证据。

1. ~~**`SETTLE_LAG_FRAMES` 是一条没人执行的预算。**~~ **已补上：`e2e/settle-lag.e2e.mjs`。** 计划写「`settle()` 在界面真正静止之后返回的延迟 ≤ 2 帧」，常量在 `src/shared/debug.ts:385`，此前除 `settle.ts` 的一句注释外没有任何导入者。新文件在真实页面里用**自己的一套 rAF 计帧**（不读 settle 的账：每帧记 `document.timeline.currentTime`，把「变化上屏的那一帧」与「settle 的 promise 解决的那一帧」都换算成帧号），量三种已知结束时刻的变化，每种 5 次，断言帧差 ≤ `SETTLE_LAG_FRAMES`（从 `src/shared/debug.ts` 导入，测试里不另写 2）：300ms 的 CSS transition（可见 = 首次没有运行中的动画；事件 = `transitionend`）、不带动画的布局变化（在帧回调里改一个 `data-landmark` 盒子的宽度，那一帧即上屏帧）、400ms 的 `setTimeout` 改 DOM（可见 = 首次读到新宽度）。每种还断言这次变化确实进了 settle 的 `waitedFor`（`animations` / `layout` / `timers`），否则「没看见变化」会伪装成「很快返回」。
   实测（`out-e2e-main`，`motion: 'real'`）：三种各 5 次帧差全部为 **2**（预算 2 帧，无余量），settle 自报帧数分别 38 / 3 / 51 帧；`settle.ts` 未改（现状「静止两帧后立刻返回」正好用满预算，语义不需要放松）。反向自证 `ASIDE_SETTLE_NEGATIVE=1`（只在测试侧给 settle 包一层「返回前多等 4 帧」）：三种各 2 次全红，帧差均为 6（2+4），失败信息逐次给出可见帧、事件帧、返回帧与 settle 自报帧数。
2. ~~**审计的 `name` 检查实际上被 `KNOWN` 白名单包住了 19 处。**~~ **已收窄：匹配改为结构地址完全相等。** 原文：`KNOWN` 共 21 条（`name` 19、`alignment` 1、`overflow` 1），匹配规则是「地方相同 + 检查相同 + **目标前缀**」（`audit-selfcheck.e2e.mjs:105-115`），所以 `rail-row` 一条会吸收**任意**对话行的任何 `name` 违例——新增一行带原生 `title` 的对话行仍然全绿。这不是误报，是覆盖率的洞。

   改法与证据：
   - 规则只剩一份，在 `scripts/debug/harnessHelpers.mjs`：`isKnownViolation` 比「place + check + 结构地址」三者**完全相等**，新导出的 `targetStructure` 把每级地址里「…」的标签去掉（`rail-row[1] › button「为什么不能直接双三次3 小时前」` → `rail-row[1] › button`），`[aria-label=…]` 保留（它是控件的地址，不是名字）。标签不进地址的原因：对话行的标签带着相对时间戳，条目若写死「39 分钟前」，慢机器上约 46 秒后、或本地午夜时，白名单自己会变红——那是亲手放进守门的 flake。`e2e/audit-selfcheck.e2e.mjs` 删掉了自己的 `known()`，改用这两个导出。
   - `KNOWN` 由 21 条展开为今天实测的 43 条（`name` 41、`alignment` 1、`overflow` 1）：六个地方逐页列出每一行、每一个控件的地址，每条保留 reason 并引用 `docs/plan/ui-review-2026-12-02.md` 的 U 编号（U18 原生 `title`、U19 `.msg-acts` 溢出、U20 页头对齐）。改后六个地方的 audit 仍报出 44 项违例（`msg-row[6]` 的引文卡与附件行是同一个地址的两项），逐项都能在 `KNOWN` 里找到唯一一条。
   - 新注入（常开，不需要环境变量）：`rail-row-unlisted` 在左栏末尾追加一行真实的对话行（`Rail.tsx` 的标记，带产品自己写的原生 `title`），`rail-row[4]` 不在 `KNOWN` 里，断言 audit 把它报成**意外**违例并点名那一行；`rail-row-listed` 把第 2 行（分支对话，在 `KNOWN` 里）的原生 `title` 改成同一句话，断言它被报告且被放过。两半都断言两件事（既有点名、又有意外与否），所以「规则过宽」和「规则过窄」各红一半。
   - 旧规则的反证：临时副本把 `KNOWN` 与匹配规则换回前缀版（副本跑完即删，未提交），同一份注入的失败信息是 `rail-row-unlisted：注入的缺陷被 KNOWN 吞掉了（没有被当成意外违例）——[name] rail-row[4] › button「未命名的钻研2 天前」（原生 title="未命名的钻研"）`。
   - 单测（`tests/harnessHelpers.test.mjs`，文件内 39/39 通过）：结构相同、标签不同（含相对时间、换成另一个标题）仍匹配；索引不同（`rail-row[2]`、`rail-row[10]`）、同地标下的别的控件（`span`）、只写地标的条目（`rail-row`）、前缀（`rail-project`）都不匹配；另有 `targetStructure` 的直接用例。
   - 这一条只覆盖「白名单不会吸收它没点名的地址」；`rail-row[4]` 之后再有新行仍会有新洞，但那会是新地址被报出来，而不是被吞掉。
3. ~~**观察器开销的判据分辨不出 2% 的回归。**~~ **已移出套件：套件只留确定性的那一半，定量移到按需基准。** 原文：实测 开 8.40ms / 关 8.60ms，开销 **-2.33%**（断言只查 `overhead <= 2`）。中位帧时间的噪声本身就有 ±2–3% 的量级，所以注入一个真实的 2% 开销也很可能仍绿。要变成真守门，得先固定比较对象（例如同一窗口前后两段、或按帧预算而不是相对百分比）。

   这一轮把指标换成 CDP `Performance.getMetrics` 的 `TaskDuration`（主线程任务时间，不是帧间隔——vsync 把帧间隔量化到 8.3/8.4ms，连 5% 的每帧负载都能藏在中位里），工作负载改成「读者的五个入口 + 每步固定 30 帧」（不是 `goto`：`goto` 末尾的 `settle()` 等的正是只有观察器看得见的信号，两边做的工作量不同）。结论仍然是一个测试留不住：

   - 噪声底（关 vs 关，同一工作负载）**0.63–3.81%**，正常并发负载下 5 轮有 4 轮超过 1% 的判据；「量不准」出现 2 次里 1–2 次。
   - 负向 5% 注入在空闲时判红（本轮 `10.17%`，判据可用时），但在噪声底本身就 > 1% 的轮次里，它与「量不准」二选一，谁先触发取决于这一轮漂了多少。
   - 一个在正常并发负载下 2/3 红的测试不能留在套件里（第四阶段要求套件失败率 0）。

   改法（按负责人的决定）：

   - `e2e/audit-selfcheck.e2e.mjs` 只留**确定性**的一半：关 vs 关 先证渲染计数可复现，再证开 = 关。本轮 3 次全绿，三次计数逐字段相同；开关本身读回断言（`console/performance/store/timers/ipc` 五个），拼错的键在运行时 `__asideObservers.set` 与启动配置 `window.__asideDebugObservers` 两条路都 `TypeError`，桥不会带着错配置装上。
   - 定量的 ≤ 2% 移到 `e2e/perf/observer-overhead.e2e.mjs`。`e2e/perf/` 不在 `pnpm e2e` 的分片里（`scripts/debug/shard.mjs` 只扫 `e2e/*.e2e.mjs`），只在空闲机器上按需跑。它报总份额、每项份额、噪声底，噪声底 > 1% 时明确报「量不准」并**非零退出**——不悄悄通过。
   - 逐项消融：`src/renderer/src/debug/index.ts` 的 `__asideDebugObservers` 现在也接受 `{ console, performance, store, timers, ipc }` 的对象（`true`/`false` 语义不变，未知键 `TypeError`）。`console/performance/store/timers` 四项可以在同一份文档里运行时切换（`window.__asideObservers.set`），消融的基线与每一项在同一文档内交替，避开重载漂移；`ipc` 只能在启动时决定——preload 的记录器没有运行时停止入口，所以它按启动配置测，且基线与对照**两边都经过重载**，公平。本轮逐项：`console +0.78%`、`performance -1.72%`、`store +0.89%`、`timers +1.98%`（3 对，全在同一份文档里），全部小于噪声底，没有一项能单独解释 2%。

   判据没有为过而改：两次基准跑都因为噪声底超 1% 而红，如实报告「本次不判通过」；负向一次红并点名份额。

4. ~~**`hitTargets` 的「引用卡与附件托盘的 ×」没有注入。**~~ **已补上：`ASIDE_HIT_NEGATIVE=1`（f0414ac）。** 测试自己的注释写明「Nothing is put back in the page here」。它断言的是 `drawnInside`（悬停后 × 真的画出来了）+ 那一扫零违例；它证明的是「这一扫走到了按钮」，不是「按钮被盖住时会红」。若把 `.attach-remove`/`.quote-remove` 盖住，它会红——但没有证据，只能算推断。
5. ~~**`dragRegions` 测试 1 没有注入，且它只读计算样式。**~~ **已补上注入：`ASIDE_DRAG_NEGATIVE=control|noregion`（f0414ac）；只读计算样式仍是它的分工，盒子级由测试 3 负责。** 文件自己的注释已经说清：计算样式查不出 `.page-head::after` 那种「祖先伪元素盖住按钮上半」的失败——那正是测试 3 存在的理由。所以测试 1 今天只证明「没有元素继承到 `drag`」，注入一个能红的形状（能压过全局 `no-drag` 的 `!important`）尚未存在。
6. **`e2eWaits` 棘轮是松的，豁免标记是自由文本。** 实测 `固定等待：31 处（基线 341），8 个文件`——基线比现状大 11 倍，棘轮此刻没有张力：33 个文件的基线仍写着迁移前的数字（`hitTargets 23`、`ui-review 30`、`uiTour 44`、`writingShots 56 → 1`…），断言只按「变大/新增」失败，变小只打印一句「请把基线改小」。豁免共 3 处 `// settle-self-proof`、14 处 `// time-is-the-subject:`，都是纯文本标记：任何一行加上就豁免，没有任何东西核对「这一行真的在等时间」。单测 `棘轮能咬` 只证明「带标记的行不计」，没有证明「标记名副其实」。
7. ~~**`e2eReap` 只证明「决定」，没证明「清单」。**~~ **已补上：`leftoverLines` 导出并单测（f0414ac）。** 单测直接喂 `leftoverTargets(listing)` 构造行；真正把 `pgrep` 输出拼成 `pid ppid command` 的 `leftoverLines`（`e2e/harness.mjs:120-155`）没有测试。解析写错（例如 `-lf` 前缀顺序变化）时，单测仍全绿，回收则安静失效。
8. **`settle` 等字体可以静默跳过。** 找不到 `unloaded` 字面、或字面在 settle 第一帧前就加载完时，测试只 `console.log('跳过——…')` 并继续，不失败。本次跑到了（`Noto Serif SC 59.6ms`），但那是运气，不是保证。
9. **`hitTargets` 测试 1 的「可见」与「命中」都只看 `elementFromPoint`。** 与 dragRegions 的教训同源：Playwright/`elementFromPoint` 看不见 macOS 拖窗区。这条已被测试 2（dragRegions 用窗口自己的命中计数）补上，但 hitTargets 自身不再重复证明，属已知分工，不算洞。
10. **`audit` 的 10 条注入是「一条缺陷 → 正好一项违例」的强判据，但注入全部来自测试进程的 `page.evaluate`。** 如果某人把 `audit` 改成只读缓存/只读首帧，注入仍会被抓到（每次注入都会重新 audit），这一点是稳的；风险只在 `KNOWN`（见第 2 条）。

## 五、没有自证的：最小注入建议

> 2026-12-03：本节 e2e 表里 dragRegions 测试 1 两行、hitTargets 测试 3、network-guard、diagnostics、debug-bridge 两行、dbg-session，以及单测表的 `e2eReap leftoverLines`，均已按建议实现（f0414ac），结果见第一、二节。

按上面的表，逐个给出「注入什么、在哪、预期哪个断言红」。都只需一处 `addStyleTag`/`page.evaluate`，与现有 `INJECTIONS` 同形。

**e2e（可直接照 dragRegions 的做法加环境变量）**

| 守门 | 最小注入 | 预期的红 |
|---|---|---|
| dragRegions 测试 1（no-drag） | `ASIDE_DRAG_NEGATIVE=control` 时 `addStyleTag`：`[data-platform='darwin'] .rail-new { -webkit-app-region: drag !important }`（`!important` 才能压过全局 `:is(button,…)` no-drag） | `这些视图里没有…` 之前的 `violations` 断言，点名 `button.rail-new「新对话」` |
| dragRegions 测试 1（空过保护） | `ASIDE_DRAG_NEGATIVE=noregion` 时 `document.querySelectorAll('.drag-strip').forEach(n => n.remove())` | `这些视图里没有找到拖窗区域，守卫会空过：对话、…` |
| hitTargets 测试 3（两个 ×） | 悬停后用 `addStyleTag` 给 `.attach-remove, .quote-remove` 加 `pointer-events: none !important`，或加一层同尺寸 `position:absolute` 透明覆盖 | `附件的 × 按不到` / `引用卡的 × 按不到`（`sweep` 的零违例断言） |
| audit 零误报（`KNOWN` 前缀洞） | 给**另一行**对话行加原生 `title`（不是「新对话」）：`document.querySelectorAll('.rail-item')[3].querySelector('.rail-title').setAttribute('title','x')`，**不加入 KNOWN** | 期望红；今天大概率仍绿——这正是要补的洞，补法是让 `KNOWN` 的 `target` 精确到地址而不是前缀 |
| audit 开销 2% | 已实现：`e2e/perf/observer-overhead.e2e.mjs` 的 `ASIDE_OVERHEAD_NEGATIVE=1`，给开侧每帧多烧约 5% 主线程时间 | `观察器让主线程任务时间多了 x%，超过 2% 的目标`（本轮 10.17%，噪声底 0.60%）；噪声底 > 1% 时改报「量不准」 |
| ui-polish 对齐（工具条/页眉/纸） | `addStyleTag`：`.manuscript-head-title { margin-left: 30px !important }` | 该测试的左沿相等断言，点名标题 |
| ui-polish 列表行几何（等距内缩/同心圆角/一个槽位） | `.manuscript-row .library-act { margin-right: -12px !important }` 或 `.library-row-acts { position: static !important }` | `四边等距内缩`/`右端一个槽位` 那几条断言 |
| ui-polish 其他 7 条 | 逐条注入其对象：改写带 → `.rewrite-bar { transform: translateY(24px) !important }`；比较页 → 删 `h2` 的标题块类；导入失败行 → 去掉 `.is-failed` 的左边框；建议数 → 改 `.rewrite-state` 文案；未配置模型 → 让 `.send` 不禁用；同名两行 → 让两行 `meta` 同文 | 各自那条断言 |
| ui-review 13 条 | 与 ui-polish 同法：`中栏滚动容器与中栏同宽` → `.manuscript-body { width: calc(100% - 24px) !important }`；`只有一处实心选中` → 同 `railSelection` 注入（加第二个 `is-here`）；`页头按钮同一种形状` → 给其中一个 `.manuscript-act` 加 `padding: 2px 4px !important`；其余按标题里的那条几何量注入 | 各自的断言；`只有一处实心选中` 与 audit 的 `railSelection` 重复，注入可复用 |
| network-guard | 关掉守卫再跑：`ASIDE_E2E_NETWORK_GUARD=0` 让 `model:catalog` 真的出去，或用 `addInitScript` 把 `globalThis.fetch` 换成真 fetch | `被挡下的目录请求不该算成功` 或 `model:catalog 用了 x ms`；同时证明「18ms + ok=false」不是「没有网」造成的 |
| diagnostics.e2e | 在哨兵字符串里塞一段真正文并让某个 entry 带它出来（例如把 `error.message` 直接写进 `message` 字段而不脱敏） | `正文一个字也不进` |
| debug-bridge（place 表） | `page.evaluate` 把某个地标的 `data-landmark` 改名，再快照 | `PLACE_TABLE` 三列比较断言 |
| debug-bridge（settle 自证） | `settle()` 之后注入一段 300ms 延迟的 transition，再 1 秒后快照 | `两次快照必须相同` |
| dbg-session（预算） | 在 `dbg start` 前注入 16s 的启动延迟（种子写大文件 / 打桩），或把 `BUDGET_MS.start` 临时调 0 | `start 用了 xms，预算 15000ms` |

**单测（一行反例即可）**

| 守门 | 最小注入 |
|---|---|
| `settle` 2 帧预算（`SETTLE_LAG_FRAMES`） | 在 `settle.ts` 读它并在超帧时返回 `lateFrames`，单测造一个「静止后还要 3 帧才返回」的假页面，断言它报出来 |
| `e2eWaits` 豁免标记 | 加一条反例：把 `// settle-self-proof` 贴到一行明显是「等页面」的 `waitForTimeout` 上，断言棘轮应当仍然报（需要一个核对豁免的规则，例如标记必须与 `document.getAnimations` 或计时断言同文件出现） |
| `e2eReap` 的 `leftoverLines` | 喂一段真实形状的 `pgrep -lf` 输出（含 `-P 1` 前缀、Helper 行、`--user-data-dir=/tmp/aside-e2e/...`），断言解析出的 pid/ppid 与 `leftoverTargets` 期望一致；再喂一条 pid 非数字、一条命令行被空格截断的坏行 |
| `BUDGET_MS.tour` | 单测调 `runTour` 的汇总函数（或抽出的纯函数），喂 `totalMs = 180001`，断言 `overBudget: true` 且 `pnpm dbg tour` 的出口码为 1 |
| 观察器开销判据 | 已实现：基准每轮量 关 / 开 / 关，两段「无注入」之差就是噪声底；噪声底 > 1% 报「量不准」，≤ 1% 才按 2% 判定 |

## 六、计划里要求、但今天找不到任何守门的

（只登记，不实现。）

- ~~**覆盖率**~~ **已补上：`scripts/debug/matrix.mjs` 的 `PLACE_STATES` / `statesOf` / `enumerateCells` / `summarizeCoverage` + `tests/dbgTourCoverage.test.mjs`。** 导览先按 地方 × 宽度 × 主题 × 状态 枚举「应有」的格子（状态声明在 `PLACE_STATES`，单测逐键对齐 `src/shared/debug.ts` 的 `PLACE_TABLE`，多一种少一种都红），每格记 `shot` / `unreachable`（带具体原因）/ `error`；`report.json` 与 `report.md` 给出总格数、拍到数、覆盖率、逐条到不了的原因，既没拍到又没原因的格子进 `coverage.missing` 并让导览以非零退出码结束（单测反向自证：漏掉一格、原因为空、`error` 没有错误文字、状态不认识，都必须点名）。实测（`out-e2e-tourcov`，`pnpm dbg tour --audit`）：**810 格，拍到 592、到不了 212、失败 6、没有原因 0，用时 98.9s（预算 180s），退出码 0**。到不了的部分是事实而不是跳过的（逐条原因在 `report.md` 的「到不了的格子」里，共 20 种）：拖动把手（`.margin-grip` / `.note-head-grip`）没有 `data-landmark`，`planAct` 的 drag 只能按地标取点（96 格，其中 24 格的笔记标题栏根本没画出来）；选中文字只能按地标可见中心双击，中心常落在 ToC 条目、行间空白或只有 canvas 的 PDF 页上（40 格）；笔记面板压住左栏三行，悬停点被它接住（12 格）；《综述》项目没有自己的对话，`places.mjs` 退到别的项目的对话上，文件不出现（42 格 = 7 个状态 × 6）。6 格失败是「未命名文稿」的引用浮层 15 秒内没有出现，带错误原文。
- ~~**`settle()` 的 2 帧延迟**~~（见第四节第 1 条）：已由 `e2e/settle-lag.e2e.mjs` 守门（正例 3 种 × 5 次，反向自证 3 种 × 2 次）。
- **`BUDGET_MS.tour`**（只有 `pnpm dbg tour` 的出口码，无测试）。
- **`dbg act --os`（cliclick 系统级点击）**：计划要求「自检测试里要有一个它能抓到、而 Playwright 抓不到的缺陷」。`grep -rn "cliclick" e2e tests scripts` 只命中 `scripts/debug/commands.mjs:64`，原文是「`--os` (system-level cliclick) is reserved and not built」——这一层根本还没实现，自然也没有自检。

---

## 七、grep 命令与命中文件（没漏的证明）

```sh
# 1) 注入/自证开关：全仓只有 dragRegions 有环境变量形式的注入
grep -rn "process.env.ASIDE_[A-Z_]*" e2e/*.mjs tests/*.test.mjs scripts/debug/*.mjs | grep -o "ASIDE_[A-Z_]*" | sort -u
# → ASIDE_DEBUG ASIDE_DBG_DIR ASIDE_DRAG_NEGATIVE ASIDE_E2E* ASIDE_MEASURE ASIDE_ONLY
#   ASIDE_PROJECT_ROOT ASIDE_REFERENCE_SHOTS ASIDE_SHOT_PASS ASIDE_SHOTS_DIR ASIDE_TEST_RUNS_DIR
#   ASIDE_TOUR_* ASIDE_USER_DATA ASIDE_WAITS_BASELINE_WRITE
grep -rn "ASIDE_[A-Z_]*" e2e/*.mjs | grep -E "if \(|===|!==|\?" | grep -v OUT
# → 只有 e2e/dragRegions.e2e.mjs 三处（700、798、824）

# 2) 自证/白名单/反例的记号
grep -rln "NEGATIVE\|selfcheck\|selfCheck\|self-check\|KNOWN" e2e tests scripts src docs
# → docs/plan/debug-harness.md docs/plan/performance.md docs/plan/ui-review-2026-12-02.md
#   e2e/README.md e2e/audit-selfcheck.e2e.mjs e2e/dragRegions.e2e.mjs
#   scripts/debug/harnessHelpers.mjs src/main/papers/{normalize,tables}.ts
#   src/main/writing/export/typst/latexMath.ts src/renderer/src/debug/{audit,index}.ts
#   src/renderer/src/usageStats.ts tests/harnessHelpers.test.mjs tests/usageStats.test.mjs tests/zoom.test.mjs
#   （业务词，不是守门的：normalize/tables/latexMath 的 "KNOWN" 是排版表，usageStats 两份是 usage 词表，
#     zoom 的是 Number.NEGATIVE_INFINITY；harnessHelpers.test.mjs 是守门，见第二节。）

# 3) 注入的其它写法：addStyleTag / 恢复旧状态 / 故意失败
grep -rn "addStyleTag" e2e/*.mjs
# → e2e/dragRegions.e2e.mjs（700、799、825） e2e/hitTargets.e2e.mjs（752）
grep -rn "注入\|negative\|proof\|自证" e2e/*.mjs
# → audit-selfcheck、dbg-session、debug-bridge、dragRegions、hitTargets 命中（守门）
#   harness.mjs:478、writing-import.e2e.mjs:471 只是英文行文里的 "proof"（不是自证）

# 4) 预算
grep -rn "BUDGET_MS" e2e/ tests/ scripts/ src/ | grep -v node_modules
# → src/shared/debug.ts(363) e2e/{dbg-session,debug-bridge,audit-selfcheck}.e2e.mjs
#   tests/{diagSummary,harnessHelpers,testStats}.test.mjs scripts/{diag,test-stats}.mjs
#   scripts/debug/{cli,render,shard,stats,testHook,tour}.mjs src/main/diagnostics/summary.ts
grep -rn "SETTLE_LAG_FRAMES" src scripts e2e tests docs | grep -v node_modules
# → 只有 src/shared/debug.ts:385 与 src/renderer/src/debug/settle.ts:28（注释）

# 5) 跨文件的规则性单测（守「全 app」而不是一个流程）
grep -rln "readdirSync\|readFileSync(join(ROOT" tests/*.test.mjs tests/**/*.test.mjs
# → tests/e2eWaits.test.mjs tests/icons.test.mjs tests/writing/import-docx.test.mjs
#   （第三个是 docx 导入夹具，不是守门）
grep -rln "aria-label" tests/*.test.mjs
# → tests/figureFence.test.mjs tests/harnessHelpers.test.mjs（命名规则在 audit 的 name 检查里，
#   其反例是 audit-selfcheck 的 name-title / name-label 两条注入）

# 6) 计划要求但无守门的记号
grep -rn "skip\|covered\|coverage" scripts/debug/tour.mjs scripts/debug/matrix.mjs   # → 无输出
grep -rn "cliclick" e2e tests scripts      # → 只有 scripts/debug/commands.mjs:64（写着 reserved and not built）
```

跑完的残留检查（最后一次，清点结束时）：

```sh
pgrep -fal "out-e2e-polish"        # → 只有这条 pgrep 自己，没有我起的 Electron
pgrep -fal "[/]tmp/aside-e2e"      # → 有 4 行，但全属于另一个 worker：
#   1635 … out-e2e-main/main/index.js --user-data-dir=/tmp/aside-e2e/import-broken-rl9cbE/chromium
#   （1635 主进程 + 1644/1645/1646 三个 Helper；标签 import-broken，构建目录 out-e2e-main）
#   不是我的 out-e2e-polish，所以按「只清自己的」没动。
```

本任务自己的 14 次 e2e 运行全部由 harness 的 `t.after(() => app.close())` 关掉；中途各次 `pgrep` 为空。

## 八、本次运行清单（便于复跑）

```sh
# 构建
pnpm -s exec electron-vite build --outDir out-e2e-polish

# 有注入的两处（红是预期）
ASIDE_E2E_OUT=out-e2e-polish ASIDE_DRAG_NEGATIVE=1    node --test --test-name-pattern "整个盒子" e2e/dragRegions.e2e.mjs   # 红
ASIDE_E2E_OUT=out-e2e-polish ASIDE_DRAG_NEGATIVE=edge node --test --test-name-pattern "整个盒子" e2e/dragRegions.e2e.mjs   # 红
ASIDE_E2E_OUT=out-e2e-polish ASIDE_DRAG_NEGATIVE=1    node --test --test-name-pattern "只有 .drag-strip 能拖" e2e/dragRegions.e2e.mjs  # 红

# 正常（绿）
ASIDE_E2E_OUT=out-e2e-polish node --test e2e/dragRegions.e2e.mjs        # 3/3
ASIDE_E2E_OUT=out-e2e-polish node --test e2e/hitTargets.e2e.mjs         # 3/3（含 1 条常开注入）
ASIDE_E2E_OUT=out-e2e-polish node --test e2e/audit-selfcheck.e2e.mjs    # 2/2（含 10 条常开注入）
ASIDE_E2E_OUT=out-e2e-polish node --test e2e/ui-polish.e2e.mjs          # 9/9
ASIDE_E2E_OUT=out-e2e-polish node --test e2e/ui-review.e2e.mjs          # 13/13
ASIDE_E2E_OUT=out-e2e-polish node --test e2e/network-guard.e2e.mjs e2e/diagnostics.e2e.mjs  # 2/2
ASIDE_E2E_OUT=out-e2e-polish node --test e2e/debug-bridge.e2e.mjs       # 1/1
ASIDE_E2E_OUT=out-e2e-polish node --test e2e/dbg-session.e2e.mjs        # 3/3

# 单测
node --test tests/e2eWaits.test.mjs tests/e2eReap.test.mjs tests/e2eNetwork.test.mjs   # 17
node --test tests/diagnosticsIpc.test.mjs      # 12
node --test tests/diagnostics.test.mjs         # 14
node --test tests/motionTokens.test.mjs        # 13
node --test tests/icons.test.mjs               # 6
node --test tests/themeContrast.test.mjs       # 5
node --test tests/harnessHelpers.test.mjs      # 36
node --test tests/testStats.test.mjs           # 16
node --test tests/diagSummary.test.mjs         # 14
```

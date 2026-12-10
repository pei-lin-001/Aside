---
name: aside-pitfalls
description: main 上已确认的机制与陷阱（macOS 拖窗区、替身缺口、去抖与动画的过渡态、共享进程与依赖、可见几何），按工作原则归类。开工前读一遍；要验证交互、动页面顶部、起 Electron、碰共享资源或做界面截图时再对照。
---

# aside-pitfalls：main 上的已知机制

工作原则写在系统提示里（证据、共享、传播、几何、完成、报告）。这里只收 main 代码里确认过的机制，以及每个机制背后的一次事故。遇到新问题时先判断它属于哪条原则，不要只在这里找原文；确认了新机制，写进报告，由负责人决定要不要收进来。

## 1. 证据与替身

| 替身 | 它看不到的东西 | 用什么判据 |
|---|---|---|
| Playwright 的 `click` / `hover` / `elementFromPoint` | macOS 的拖窗区。测试里点得到，读者那里是把窗口拖走 | 在 e2e 里读控件和祖先的 `getComputedStyle(el).getPropertyValue('-webkit-app-region')`；新控件进页头时同时看 `styles.css` 的 no-drag 规则 |
| 单测全过 | 模块有没有调用方。2026-12-01 有三个模块各带几十条测试，界面上却没有入口 | 从界面入口出发的 e2e：入口 → preload → ipcMain → 模块 → 磁盘，最后读回写出的文件 |
| 干净的夹具 | 真实数据长什么样：论文标题很长、作者是一整串、分支树有三层、文件路径很深 | 照 `e2e/fixtures.mjs` 和真实记录造形状，递归结构至少到三层 |
| 某一刻的截图 | 过渡态。面板靠负 margin 把宽度还回去要三分之一秒，文件监听把一次保存合并 250 ms | 等状态：`settled()` 等列宽不再变，`getAnimations()` 看动画存在与时长，不用固定 sleep |
| `fs.watch` | 盘到底写没写。编辑器原子保存是写临时文件再 rename，事件按目录名过滤、再合并 250 ms | 直接观测磁盘和界面：动作后轮询 stat 或等界面真的换了，不拿「事件没来」当结论 |
| 旧的 e2e 构建 | 新代码。harness 只检查目标目录存在，不检查新旧 | 改了 `src/**` 先重建自己的 `out-e2e-<名字>`，再跑场景 |

隐藏窗口在 main 上关掉了 `backgroundThrottling`，计时器和 rAF 照常跑；但动画仍按真实时间走，截图落在哪一帧是运气，所以要么等稳定，要么把动画暂停在指定进度。

## 2. 共享的机器：会越界的动作

- 依赖：`pnpm install`（哪怕带 `--offline`）在 2026-12-01 删掉过 `node_modules/electron/dist`，读者的开发窗口和全部 e2e 一起挂掉。装依赖、恢复依赖都是负责人的事。
- 进程：读者自己的应用也是 Electron。2026-11-28 一次按模式 `pkill` 把它关掉了。清理只按自己启动的 PID，或按只属于你的路径（例如 `out-e2e-<名字>`）；不按 `Electron`、`node` 这种名字成批杀。
- e2e 并发：harness 每次启动前都会杀掉命令行带 `/tmp/aside-e2e` 的 Electron（`leftoverTargets()`，见 `tests/e2eReap.test.mjs`），读者正在用的应用和 dev 实例不在其中，但别的 worker 正在跑的场景在。自己的 `out-e2e-<名字>` 只隔离构建，不隔离进程，所以两个 e2e 不要同时跑。看到残留先看是不是自己的，不要另写清理逻辑。
- 开发进程：不要碰读者的 `electron-vite dev`，也不要自己起 `--watch`；它每次改 `src/main` 都重启，留下一串进程。
- 共享文件：`src/renderer/src/styles.css`、`src/main/index.ts`、`src/preload/index.ts`、`src/shared/types.ts`，同时只有一个 worker 负责。编辑前重新读一遍，按块改，不要用旧内容整个覆盖。
- 路径：启动后的 cwd 不可依赖（打包应用从 Finder 启动时不是项目根），脚本里一律用绝对路径。

## 3. 传播路径：看不见的耦合

- `-webkit-app-region` 会继承，伪元素和溢出的子元素都算；盖在拖窗区上面的兄弟元素挡不住拖窗区。main 的规则在 `styles.css` 的 `data-platform='darwin'` 段：`.rail-mac`、`.page-head`、`.margin-head` 是 drag；`.rail-mac .rail-head`、`.rail-list`、`.rail-foot` 与 `.page-head button`、`.margin-head button` 是 no-drag。往页头加非 button 的控件（链接、输入框、自定义可点块）时，把它加进 no-drag 规则，否则读者点不动，还会把窗口拖走。
- 依赖 DOM 的测试：`e2e/motion-*.e2e.mjs` 按选择器、类名和动画名找东西，`e2e/toggles.e2e.mjs` 按 `aria-expanded` 判断开合。改了结构或动画名，同一次改动里同步这些场景。
- 注释和文档：12-02 核查时好几处注释说的和代码相反。行为变了，`docs/interaction.md`、`docs/ui-assets.md`、`docs/design.md` 和相关注释在同一次改动里跟着改。

## 4. 几何约束：视觉规则怎么量

- 同一列的左沿相等：页头、正文、输入框共用一条线。
- 同心圆角：悬停底色内缩 d，圆角半径 = 外层半径 − d。用 token（`--r-xs` 到 `--r-xl`），不写死像素。
- 浮层、气泡、名称提示不盖住正文或标题；提示在页头和工具栏里朝下开。
- 先量再看图：在 e2e 里用 `getBoundingClientRect` / `getComputedStyle` 断言对齐、不重叠、单行不折行、浮层不压字；截图只负责量不到的部分。`e2e/motion-thread.e2e.mjs` 用计算样式和动画属性而不是截图，是这类判据的样子。
- 窗口自己的外框不在页面里：红绿灯、全屏按钮，截图和 DOM 都看不到。标题栏这一行的控件从 `src/shared/windowChrome.ts` 的 `TRAFFIC_LIGHTS_END`（CSS `--lights-end`）往后排，主进程放红绿灯用的也是这组数。
- `position: fixed` 只在没有祖先带 `transform`/`filter`/`perspective`/`contain` 时才按窗口定位；有了就按那个祖先的盒子算。浮层要么 portal 到 body，要么像 `Select` 那样用 `.select-frame` 量出真正的定位框。
- 把一个元素挪进另一行、另一层或另一个坐标系（移进顶栏、用 transform 抬起、套进动画容器）时，先搜出所有按旧位置写的定位（`left`/`top` 常量、fixed 浮层、按窗口算的坐标），一起改。再把新状态加进 `e2e/uiLayout.e2e.mjs` 的 chrome 用例：它在几种窗口宽度 × 左栏开合 × 长对话、空对话、文件页下，量红绿灯下面有没有控件，以及有没有控件被另一个控件盖住。
- 量位置前等页面静止：按墙钟隔一段时间采样，两次相同才量（同一文件里的 `settle()`）。隐藏窗口的帧不是可靠的时钟，按帧数等会量到动画半路。
- 新写的几何测试先在旧代码上跑，看到它失败再算数：只在修好的代码上通过的测试，什么也没证明。

## 5. 完成与停下

- 动画定格、像素级微调属于负责人判断的范围，效果出来就停。曾经有人在动画的定格帧上来回调了一个小时。
- 模型请求在任务允许时，参数原样照用。2026-12-01 有人自己压低了 `max_tokens`，思考模型把额度全花在思考上，返回了 `finish_reason: length` 和空的正文。
- 报告格式见 `aside-gate`。

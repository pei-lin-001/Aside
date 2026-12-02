# 端到端场景（e2e）

单元测试验证函数，这一层验证**点下去之后真的发生了什么**：真实的 Electron 主进程、真实的
渲染器、真实的 IPC、真实的鼠标事件。每个场景都是用户报过的那类问题的复现——生成中途切对话、
选中文字后 chip 不该还在、开关关不掉、文件被踢出中栏、引用回到原文。

## 怎么跑

```sh
pnpm e2e          # 构建一次，再把 e2e/*.e2e.mjs 分片并行跑（默认 2–4 片）
pnpm e2e:serial   # 和以前一样：构建一次，一个进程顺序跑全部
pnpm e2e:build    # 只构建 e2e 用的产物
node e2e/smoke.mjs  # 只启动一次、打印窗口状态；排查"起不来"时用
```

`pnpm test` 不含 e2e。

### 按需基准（`e2e/perf/`）

`e2e/perf/` 不在 `pnpm e2e` 的分片里（分片只扫 `e2e/*.e2e.mjs`）。那里的文件量的是**时间和开销**，
在和别人共用、还在跑别的测试的机器上没有分辨力，只在空闲机器上按需跑：

```sh
ASIDE_E2E_OUT=out-e2e-<名字> perl -e 'alarm 900; exec @ARGV' \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test e2e/perf/observer-overhead.e2e.mjs
# 反向自证：开那一侧故意多烧 5% 主线程时间，判据必须红
ASIDE_E2E_OUT=out-e2e-<名字> ASIDE_OVERHEAD_NEGATIVE=1 perl -e 'alarm 900; exec @ARGV' \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test e2e/perf/observer-overhead.e2e.mjs
```

`observer-overhead` 报总份额、每项观察器的份额、噪声底（关 vs 关 同一工作负载）。噪声底超过 1%
时它报「量不准」并以非零退出码结束——那是「这次量不出来」，不是「开销超标」，但也不是通过。
逐项开关见 `src/renderer/src/debug/index.ts` 的 `OBSERVERS`：`console / performance / store / timers`
可以在同一份文档里运行时切换（`window.__asideObservers.set`），`ipc` 只能在启动配置
`window.__asideDebugObservers` 里决定（preload 的记录器没有运行时停止入口，改它要重载）。

### 只有负责人跑（`e2e/os/`）

`e2e/os/` 不进日常分片（`pnpm e2e` 只扫 `e2e/*.e2e.mjs`，不扫子目录）。这里的场景会显示真实窗口、移动用户的鼠标、用 cliclick 真点，只在验收时运行，运行前先告诉用户。

```sh
ASIDE_OS_CLICK=1 ASIDE_E2E_OUT=out-e2e-<名字> perl -e 'alarm 600; exec @ARGV' \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test e2e/os/dbg-os-click.e2e.mjs
```

不设 `ASIDE_OS_CLICK=1` 时，三个场景整体 skip。`dbg-os-click` 证明的是 Playwright 的盲区：在按钮上注入一层 `pointer-events:none` + `-webkit-app-region: drag` 的透明盖层后，`elementFromPoint` 仍命中按钮，按钮自己的计算值仍是 `no-drag`，Playwright 的点击照样能打开新对话；而同一位置的系统点击会被窗口服务器吞掉，`act --os` 必须报 `delivered:false` 并点名。

### 分片（`scripts/debug/shard.mjs`）

`pnpm e2e` 是一个脚本，不是一条命令行：

1. 先构建一次（`out-e2e`，或 `ASIDE_E2E_OUT` 指的目录）。四个进程不能一起构建同一个目录。
2. 按 `.test-runs/runs.jsonl` 里每个文件的中位用时切分片（`scripts/debug/stats.mjs` 用同一份
   数字算文件预算）。切法是「最重的先放，放进当前最轻的一片」；没有历史的文件按已知文件的中位
   估，完全没有历史时退化成轮流分配。片数默认是核数的一半、最多 4，`--shards N` 可以改。
3. 片用**同一个** `ASIDE_TEST_RUN` 并行跑，每片一个 `node --test` 进程、同一套 `--import` 与
   reporter，输出各写一份到 `.test-runs/shards/<轮次>-<片号>.log`。
4. 最后打一份合并摘要（每片的文件数、用时、通过与失败的条数、失败清单），任何一片失败就以非零
   退出码结束。

```sh
node scripts/debug/shard.mjs                       # 全部文件
node scripts/debug/shard.mjs rail copy toggles      # 只跑名字匹配的这几个
node scripts/debug/shard.mjs --shards 2 --no-build  # 指定片数、复用已有构建
```

`pnpm test:stats` 仍然把整轮分片当成一轮（同一个 `ASIDE_TEST_RUN`），墙钟和
`BUDGET_MS.e2eAll`（8 分钟）比。

每个 harness 启动都用 `mkdtemp` 在 `/tmp/aside-e2e/` 下建**自己的**目录，`ASIDE_USER_DATA`
和 `--user-data-dir` 都指进去，假模型 / MinerU / DOI 各起一个随机端口。所以分片之间不共享任何
用户数据目录、端口或构建产物；harness 的 `reapLeftovers()` 只会清父进程已经死掉的、命令行里带
那个 profile 的 Electron（`leftoverTargets`），别的片的进程父进程还活着，不会被碰。

## 它是怎么工作的

### 隔离

- `e2e/harness.mjs` 每次运行都在 `/tmp/aside-e2e/` 下建一个全新的目录，把应用的数据目录
  指到其中的 `data/`（`ASIDE_USER_DATA`）。
- 主进程 `src/main/index.ts` 在 `app.setName('study-chat')` 之后、任何代码读路径之前，用
  `realpath` 校验这个变量：必须是绝对路径，且**不能**解析到应用自己的数据目录
  （`~/Library/Application Support/study-chat`）。不合格就直接抛错，应用不会起来。
- harness 自己也会先断言 userData 在 `/tmp/aside-e2e/` 之下，两道门。
- 截图写在 `/tmp/aside-e2e/shots/`，运行数据留在 `/tmp/aside-e2e/<label>-xxxx/`，好排查。

### 不打扰用户

- `ASIDE_E2E=1` 时主进程创建窗口用 `show: false`、`skipTaskbar`、不可聚焦，并关掉
  `backgroundThrottling`：窗口不出现、不抢键盘，但计时器、rAF、合成照常跑，测出来的时序和
  真窗口一致。
- 构建产物在 `out-e2e/`（已 gitignore），**不碰** `out/`——那是 `pnpm dev` 正在用的。
- 启动时 `reapLeftovers()` 会清掉上一次崩溃残留的进程，**只清真正的遗孤**。判据是纯函数
  `leftoverTargets()`（`tests/e2eReap.test.mjs` 里测过，拼清单的 `leftoverLines()` 也测过）：进程是 Electron 主进程、命令行带
  `/tmp/aside-e2e` 下的 profile，且 **ppid 为 1**（启动它的测试进程死了，被 launchd 收养）；
  它的 Helper 跟着一起清，ppid 为 1 的 Helper 也清。父进程还活着的一律不碰——那是别的
  worker 正在跑的测试，所以两个人可以同时跑 e2e。用户正在用的应用和 `pnpm dev` 的实例
  命令行里没有那个 profile，所以永远不会被选中；也绝不用 `Electron`、`node` 这种宽泛的名字。
  列表来自 `pgrep -P 1 -lf /tmp/aside-e2e`（沙箱里 `ps` 被拒），再按 pid 取遗孤的子进程。
- 每个场景在 `finally`/`t.after` 里关闭应用和假服务器；启动中途失败也会关掉已经起的那一半。

### 假模型

`e2e/fakeModel.mjs` 起一个本地 HTTP 服务（随机端口），说 OpenAI 兼容的
`chat/completions` SSE，也支持 Anthropic 的 `messages`。按需脚本化：

```js
fake.plan({ text: '一二三', chunks: 8, delay: 550, reasoning: '想一想', usage: { prompt_tokens: 10 } })
fake.default({ text: '收到。' })          // 没脚本化的请求用它
fake.requests                             // 每一个请求的 method / url / headers / body
fake.turns()                              // 只有带 system 提示词的真实回合（排除起标题）
fake.chats()                              // 所有 chat 请求
```

`delay` 是每片之间的间隔，用来造"慢流"；`error: { status, body }` 造失败；`toolCalls` 可造
工具调用。所有请求连同 body 都留着，所以"引用是否真的发到了模型"这种断言是看 wire。

### 播种

`e2e/fixtures.mjs` 直接写应用自己读的文件：`settings.json`（供应商指向假服务器、预设已选好）、
`projects.json`、`sessions/<id>.json`、`notes/<id>.json`。API key 是唯一没法直接写的（它经
`safeStorage` 加密），`ASIDE_E2E_KEY` 在主进程里顶替它；假服务器也不校验凭据。

`launchApp({ seed })` 在应用启动前调用 `seed({ userData, folder, fake, root })`，返回的
`{ app, page, fake, userData, folder, seed, root, close, screenshot }` 就是场景手里的全部东西。
`folder` 是一个预先建好的项目文件夹（`notes.md` 带行内与行间公式、`second.md`、`code.ts`）。

### 种子（`e2e/seeds/`）

常用的几种局面写成了有名字的种子，`launchApp({ seed: '名字' })` 和 `pnpm dbg start --seed 名字`
用的是同一份代码：

| 名字 | 内容 |
| --- | --- |
| `tour` | 导览用的那一套：五篇论文（各种状态）、三篇文稿、四段对话、笔记、项目文件 |
| `empty` | 新读者的空档案：没有论文、没有文稿、一段空对话 |
| `long` | 一段 200 轮的对话（400 个节点） |
| `many` | 300 篇论文、60 篇文稿、3 个项目 |
| `narrow` | `tour` 的内容，窗口 900×800（应用允许的最窄宽度） |

一个种子是 `{ name, launch?, write(context) }`：`write` 就是原来那个 `seed` 函数，`launch`
（宽度、高度、主题）在第一条断言之前应用。场景自己构造数据的写法没变，仍然直接传函数：

```js
const app = await launchApp({ seed: 'tour' })              // 一个名字
const app = await launchApp({ seed: async (context) => { … } }) // 自己的函数
```

`e2e/tourFixtures.mjs` 现在只是 `e2e/seeds/tour.mjs` 的转发，`seedTour` 和 `TOUR` 的引用不用改。

### 常用助手（`e2e/harness.mjs`）

**调试桥的助手**（迁移后的 e2e 用这一套；实现在 `scripts/debug/harnessHelpers.mjs`，`pnpm dbg`
调的是同一份代码，所以会话和测试不会各等各的）：

| 助手 | 作用 |
| --- | --- |
| `settle(page, { timeoutMs })` | 等页面真正静止，返回 `SettleResult`（`waitedFor`、`quietAt` 说它等到了什么、等了多久）。只有 `ok: false` 时抛错，错误里带 `pending`、`quietAt` 和最近 20 条事件 |
| `goto(page, place, state?)` | 直达一个地方（`docs/model.md` §四），再做和 `settle` 一样的静止检查 |
| `act(page, spec)` | 悬停 / 点击 / 选字 / 拖动 / 按键，先用 `planAct` 做命中检查，被盖住就报违例、不发输入；动了之后 `settle` |
| `snapshot(page)` | 一次拿到地方、右栏、左栏选中、浮层、焦点、所有可见地标的盒子 |
| `audit(page, { checks, known })` | 跑内置检查；`known` 里的（冻结的已知产品问题）放过，其余抛错 |
| `speedMotion(page, rate)` | 整页动画按 `rate` 倍速播放（`1` 恢复），返回 `{ playbackRate, cdp, motion }` |

`act` 的 `spec` 是 `src/shared/debug.ts` 的 `Act`，或者 dbg 的简写：
`'hover:rail-row[1]'`、`'click:page-head control=导出'`、`'select:text-col'`、
`'drag:rail[2]:40,0'`、`'key:Meta+Enter'`。`control=` 指地标里 `aria-label` 是那个名字的控件。

`settle` 花掉的时间会累加进这条记录的 `settleMs`（`.test-runs/runs.jsonl`），所以迁移前后能直接
比一个文件慢在哪里。

`speedMotion` 是两半：CDP 的 `Animation.setPlaybackRate`（CSS / WAAPI），加调试桥的 `instantMotion`（Motion 的主线程弹簧）。两半都生效才返回 `motion: 'on'`。它加速不了 JS 定时器，定时器照真实时间跑，这是对的。

### 动画速度（`launchApp({ motion })`）

`launchApp` 默认 `motion: 'fast'`：在第一条断言之前把整页动画调到十倍速，每一步都是同一段代码、同一个终态。需要常速的文件传 `motion: 'real'`。

用 `real` 的四种情况：

- 被测的就是动画本身（哪个元素在动、动的什么属性、时长是不是 token）；
- 要在动画中途的一帧上断言（退场中的透明度、淡入的起点）；
- 用时就是结论（某个操作真的在多少秒内完成）；
- 要拍过渡中的一帧。

`fast` 下这些都读不到真东西：十倍速的一段 160ms 淡入只剩 16ms，正好落在两帧之间。

排查只在常速下出现的失败时，用 `ASIDE_E2E_MOTION=real` 让每一次启动都走 `real`，不用改文件。它只能强制 `real`，不能强制 `fast`。每条记录会写上这次实际用的模式（`motion`，两个应用时是 `fast,real`），`pnpm test:stats` 报告顶部按条数分 fast / real，最慢测试表里 `real` 的会标出来。

**以前就有的助手**（没迁移的文件还在用，行为没变）：

| 助手 | 作用 |
| --- | --- |
| `ask(page, text)` | 在主输入框输入并回车，等输入框清空 |
| `waitForReply(page)` | 等第一段输出出现（刚发出的空节点不算） |
| `waitForIdle(page)` | 等回答流结束（没有 caret、没有停止按钮）→ 迁移时用 `waitForReply` + `settle` |
| `switchTo(page, sessionId)` | 点侧栏切对话，等中栏真的换了 |
| `railRow(page, sessionId)` | 侧栏某一行（用 id，标题会被自动命名改掉） |
| `pressElsewhere(page)` | 在空白处按下（不等于点击选中文字） |
| `frames(page, n)` | 等 n 帧 → 迁移时用 `settle` |
| `gone(page, selector)` | 等某个浮层的退场动画跑完 → 迁移时用 `settle`（或 `locator.waitFor({state:'detached'})`） |
| `settled(page)` | 等几栏不再改变宽度 → 迁移时用 `settle` |
| `copyWith(app, page, action)` | 复制并等剪贴板真的被换掉（复制是异步的） |
| `hasJumpWash(page)` | 当前是否有 `jump-wash` 高亮 |
| `waitForApp(page)` | 应用首帧已经渲染完（`#root` 里有东西、启动屏没了） |
| `setWindowSize(page, w, h)` | 改窗口尺寸，等页面的 `innerWidth/innerHeight` 真的变成这个值 |

每个旧助手的第一行注释都写着它的替代品。旧助手暂时都还在导出，因为没迁移的文件仍然调用它们；
一个文件迁移完就可以删它最后的那一行旧调用，全部迁移完之后再删这些导出。

## 固定的等待换成什么（迁移指南）

一句话：**等状态，不等时间**。固定的 `waitForTimeout(n)` 要么太短（偶发失败），要么太长（白等），
而且它没说自己等的是什么。迁移就是把「我觉得要 500ms」换成「页面说它停了」。

| 原来 | 换成 | 为什么 |
| --- | --- | --- |
| 点一下按钮之后等 300ms | `await act(page, 'click:page-head control=导出')`；需要多点一步时，点完 `await settle(page)` | 点击和随后的动画、请求都由 `settle` 一起等；`act` 还顺手做了命中检查 |
| 等模型回答 | `await waitForReply(page)` 然后 `await settle(page)` | `waitForReply` 等第一段输出出现（一个条件），`settle` 等流结束、光标停下、布局不再动 |
| 等一个元素出现 | `await page.locator(sel).waitFor({ timeout: 5000 })` | 这是条件等待，本来就对；不需要 `settle` 再等一次，除非紧接着要量几何 |
| 等动画 / 过渡跑完 | `await settle(page)` | 它读 `document.getAnimations()`，动画不跑完不会返回；比猜时长准，也比猜时长快 |
| 等去抖或自动保存落盘 | 等**能看见的结果**：磁盘上的文件、界面上的保存状态。用 `waitUntil` 轮询，**不要 sleep** | 去抖的时间里界面看起来是静止的，`settle` 等不到它；真正的事实是文件变了 |

去抖与自动保存的三种写法，按优先顺序：

```js
// 1. 磁盘是唯一的事实：等文件真的变了（waitUntil 在 e2e/harness.mjs）
await waitUntil(
  async () => (await readFile(join(app.userData, '文稿/开题报告/document.json'), 'utf8')).includes('新增的那一句'),
  { timeoutMs: 5000, what: '文稿落盘' }
)

// 2. 界面上的保存状态自己会说话（「已保存」vs「保存中」）
await page.locator('.manuscript-saved-state').filter({ hasText: '已保存' }).waitFor({ timeout: 5000 })

// 3. 主进程日志、别的进程写的记录：同样用 waitUntil，条件写成「看得见的事实」
await waitUntil(() => app.mainLines.some((line) => line.includes('[e2e] network blocked')), { what: '断网日志' })
```

时间本身就是被测对象时（动画中途的一帧、「去抖窗口内什么都不该发生」），固定等待可以留下，行尾标 `// time-is-the-subject: <理由>`，理由必填，单测按它豁免。

**不要**写 `await page.waitForTimeout(800)` 然后假设保存完了：去抖的实现一改，测试就开始
偶发失败，而失败信息不会说「等短了」。

迁移一个文件的做法：

1. `pnpm dbg start`，用 `dbg goto <地方> --snapshot --md` 先看清那个地方的地标，别靠类名。
2. 逐个 `waitForTimeout` 按上面的表换掉；换完删掉那一行，不要留着「保险」。
3. 点击换成 `act`：它会告诉你目标是不是被盖住了——那正是用户会遇到而旧写法看不见的问题。
4. 需要断言「页面没坏」时用 `audit(page, { known })`；`known` 抄 `e2e/audit-selfcheck.e2e.mjs`
   的 `KNOWN`，新出现的违例属于这一轮改动，不是可选项。
5. 跑 `node --test e2e/<文件>` 连跑 5 次；再跑 `pnpm test:stats`，看这个文件的中位用时和
   `settleMs` 有没有变。
6. 基线里的数字跟着改：`tests/e2eWaits.baseline.json`（`ASIDE_WAITS_BASELINE_WRITE=1` 会重写，
   但只在这个文件确实变少时才重写）。

## 调试会话（`pnpm dbg`）

一个常驻的应用实例、一个本地 socket，命令一条条发过去：`goto`、`snapshot`、`audit`、`act`、
`shot`、`eval`、`size`、`theme`、`reload`、`events`，`--widths` / `--themes` 一次跑完一个矩阵。
`pnpm dbg tour --audit --baseline <目录>` 是一轮界面验收，`pnpm dbg repeat <e2e 文件> -n 10`
是查一个偶发失败。命令、协议与预算见 `docs/plan/debug-harness.md` 与 `src/shared/debug.ts`。

## 怎么写一个新场景

新建 `e2e/<主题>.e2e.mjs`，`pnpm e2e` 会自动带上（分片跑，一个文件整体落在一个片里）。
新文件里**不许有固定的等待**：`tests/e2eWaits.test.mjs` 会拦下来。

```js
import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { act, audit, goto, launchApp, settle, snapshot, waitForReply } from './harness.mjs'

test('一句话说清用户看到的现象', { timeout: 60_000 }, async (t) => {
  const app = await launchApp({
    label: 'my-scenario',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '甲' }))
    }
  })
  t.after(() => app.close())          // 无论成败都关
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20_000 })
    await goto(page, { kind: 'conversation', sessionId: 'conv-a' })   // 直达，不用点进去
    app.fake.default({ text: '一个回答', chunks: 3, delay: 0 })
    await act(page, 'click:composer')                                 // 命中检查 + 真实点击
    await page.keyboard.type('问题')
    await page.keyboard.press('Enter')
    await waitForReply(page)                                          // 条件等待
    const view = await settle(page)                                    // 页面真的静止
    assert.ok(view.ok, `界面没有静止：${view.pending.join('、')}`)
    assert.match(await page.locator('.msg-reply .prose').last().innerText(), /回答/)
    // 页面这一处不该有 KNOWN 以外的违例。
    await audit(page, { known: [] })
    assert.ok((await snapshot(page)).landmarks.length > 0)
  } catch (error) {
    console.log(await app.screenshot('my-scenario-fail'))  // 失败留证据
    throw error
  }
})
```

几条经验：

1. **用地标，不用类名**：`goto` 和 `snapshot` 只认 `data-landmark`（清单在
   `src/shared/debug.ts` 的 `LANDMARKS`）。类名和文字都不是地址——标题发送后会被模型改写。
2. **等状态，别等时间**：能写的条件（元素出现、回答开始）用 `locator.waitFor` /
   `waitForReply`；剩下的用 `settle`。只有「被测的就是时间」才允许等时间，并且要标
   `// settle-self-proof` 说明理由。
3. **真实输入**：`act` 走的是 `page.mouse` / `page.keyboard` 和真实坐标，而且动手前先做命中
   检查。直接改 DOM 或调 store 会跳过这次要验证的那条管线。
4. **看 wire 断言模型收到了什么**：`app.fake.turns().at(-1).body.messages`。
5. **失败要能自己解释**：断言消息写清"应该是什么"，catch 里截屏；`settle` 失败时它的错误里
   已经有 `pending`、`quietAt` 和最近 20 条事件。
6. 新场景先跑单个文件：`node --test e2e/my-scenario.e2e.mjs`。

## 它测不到什么

- 真模型的行为、真实网络。
- 窗口可见时的绘制/遮挡（窗口是隐藏的）。
- 菜单栏、系统对话框、Dock 图标交互。

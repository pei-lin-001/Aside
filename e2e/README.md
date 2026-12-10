# 端到端场景（e2e）

单元测试验证函数，这一层验证**点下去之后真的发生了什么**：真实的 Electron 主进程、真实的
渲染器、真实的 IPC、真实的鼠标事件。每个场景都是用户报过的那类问题的复现——生成中途切对话、
选中文字后 chip 不该还在、开关关不掉、文件被踢出中栏、引用回到原文。

## 怎么跑

```sh
pnpm e2e          # 先构建 out-e2e，再顺序跑 e2e/*.e2e.mjs
pnpm e2e:build    # 只构建 e2e 用的产物
node e2e/smoke.mjs  # 只启动一次、打印窗口状态；排查"起不来"时用
```

`pnpm test` 不含 e2e。整套约 55 秒，17 个场景（`generation` 的三条各要 5–8 秒，因为慢流
本身就是被测对象；其余的都在 1–7 秒）。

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
- 原生对话框和 Finder 在 e2e 里不出现：`ASIDE_E2E_OPEN_PATH` / `ASIDE_E2E_SAVE_PATH`
  分别顶替打开、保存对话框（没设就当取消），`打开日志文件夹` 只往 userData 的
  `e2e-calls.log` 记一行。
- 启动时 `reapLeftovers()` 会清掉上一次崩溃残留的进程，但只清**自己这份构建**留下的：
  判据是纯函数 `leftoverTargets()`（`tests/e2eReap.test.mjs` 里测过），进程必须同时是
  Electron（或它的 Helper）、命令行带本次 `ASIDE_E2E_OUT` 指向的构建目录的完整路径
  （`<root>/<ASIDE_E2E_OUT>/main`，主进程的脚本路径和渲染进程的 `--app-path` 都带着它）、
  且 profile 在 `/tmp/aside-e2e` 下。别的 worker 用 `out-e2e-<别的名字>` 起的应用不会被
  选中，前缀相同的目录也不会（按完整路径比较，不是按模式）。用户正在用的应用和 `pnpm dev`
  的实例三条都不满足，所以永远不会被选中；也绝不用 `Electron`、`node` 这种宽泛的名字。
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

### 常用助手（`e2e/harness.mjs`）

| 助手 | 作用 |
| --- | --- |
| `ask(page, text)` | 在主输入框输入并回车，等输入框清空 |
| `waitForIdle(page)` | 等回答流结束（没有 caret、没有停止按钮） |
| `waitForReply(page)` | 等第一段输出出现（刚发出的空节点不算） |
| `switchTo(page, sessionId)` | 点侧栏切对话，等中栏真的换了 |
| `railRow(page, sessionId)` | 侧栏某一行（用 id，标题会被自动命名改掉） |
| `selectText(page, locator)` / 直接 `page.mouse` | 真实鼠标拖选，走的是和用户一样的选择管线 |
| `pressElsewhere(page)` | 在空白处按下（不等于点击选中文字） |
| `frames(page, n)` | 等 n 帧，给只在下一帧发生的收尾留时间 |
| `copyWith(app, page, action)` | 复制并等剪贴板真的被换掉（复制是异步的） |
| `hasJumpWash(page)` | 当前是否有 `jump-wash` 高亮 |

## 怎么写一个新场景

新建 `e2e/<主题>.e2e.mjs`，`pnpm e2e` 会自动带上（`--test-concurrency=1`，串行）。

```js
import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, launchApp, switchTo, waitForIdle } from './harness.mjs'

test('一句话说清用户看到的现象', async (t) => {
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
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'conv-a')
    app.fake.default({ text: '一个回答', chunks: 3, delay: 0 })
    await ask(page, '问题')
    await waitForIdle(page)
    assert.match(await page.locator('.msg-reply .prose').last().innerText(), /回答/)
  } catch (error) {
    console.log(await app.screenshot('my-scenario-fail'))  // 失败留证据
    throw error
  }
})
```

几条经验：

1. **用 DOM 里稳定的钩子**：`data-session-id`、`aria-label`、结构类名（`.msg-reply .prose`、
   `.send-stop`、`.caret`）。别用文字内容定位对话——发送后标题会被模型改写。
2. **等状态，别等时间**：`waitForFunction` 等"中栏真的换了/流真的结束了"，只有测时序本身
   （chip 该在 500 ms 内消失）才用 `waitForTimeout`。
3. **真实输入**：选择用 `page.mouse`，快捷键用 `page.keyboard`。直接改 DOM 或调 store 会
   跳过这次要验证的那条管线。
4. **看 wire 断言模型收到了什么**：`app.fake.turns().at(-1).body.messages`。
5. **失败要能自己解释**：断言消息写清"应该是什么"，catch 里截屏。
6. 新场景先跑单个文件：`node --test e2e/my-scenario.e2e.mjs`。

## 它测不到什么

- 真模型的行为、真实网络。
- 窗口可见时的绘制/遮挡（窗口是隐藏的）。
- 菜单栏、系统对话框、Dock 图标交互。

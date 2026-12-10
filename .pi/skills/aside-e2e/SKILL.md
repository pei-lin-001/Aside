---
name: aside-e2e
description: 跑或改旁问 main 的端到端场景（e2e/*.e2e.mjs）：构建自己的 out-e2e-<名字>、只跑一个文件、给整条命令和每个等待设超时、读真实写出的文件、失败截屏、确认并清理残留 Electron。任务要求验证「点下去之后真实发生了什么」时读它。
---

# aside-e2e

真实的 Electron 主进程、真实渲染器、真实 IPC。断言优先落在磁盘和计算样式上，不是「界面看起来对」。harness 的入口是 `e2e/harness.mjs`，整体说明见 `e2e/README.md` 和 `docs/testing.md`。

## 构建

```sh
cd "$(git rev-parse --show-toplevel)"

# 构建到自己的目录。ASIDE_E2E_OUT 只告诉 harness 启动哪份构建，
# 不控制构建目录；pnpm -s e2e:build 永远写共享的 out-e2e。
./node_modules/.bin/electron-vite build --outDir out-e2e-<名字>
```

- 第一次跑之前先构建，改了 `src/**` 之后重新构建：harness 只检查目标目录存在，不检查新旧，旧构建会安静地跑旧代码。
- 每个 worker 用自己的 `out-e2e-<名字>`；不要覆盖别人的目录，也不要删。
- 在共享 `node_modules`（软链到项目根）的工作树里，`pnpm` 会先检查依赖并报 `ERR_PNPM_UNSAFE_MODULES_DIR`。直接调 `./node_modules/.bin/` 下的二进制可以避开这一步；不要为了让它通过而跑 `pnpm install`，那是负责人的事。

## 跑

```sh
# 一个文件，整条命令 600 秒封顶（macOS 没有 timeout，用 perl alarm）
ASIDE_E2E_OUT=out-e2e-<名字> perl -e 'alarm 600; exec @ARGV' \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test e2e/toggles.e2e.mjs
```

- `pnpm e2e` 的脚本是 `pnpm -s e2e:build && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test --test-concurrency=1 e2e/*.e2e.mjs`：它重建共享的 `out-e2e` 再顺序跑全部场景，只在需要全量时跑。平时跑相关文件。共享 `node_modules` 的工作树里，`pnpm` 会先检查依赖；用上面的直接构建加 `node --test` 绕开。
- 两个 e2e 不要同时跑：harness 每次启动前会杀掉所有命令行带 `/tmp/aside-e2e` 的 Electron，包括别的 worker 正在跑的场景。自己的构建目录只隔离构建，不隔离进程。
- 单个测试文件直接调 `node --test`。`pnpm test` 里没有 glob，`node --test` 走默认发现，收 `*.test.mjs`（本仓库 119 个），不会带上 e2e。
- 起不来时先用同一份构建跑一次 `ASIDE_E2E_OUT=out-e2e-<名字> node e2e/smoke.mjs`：它启动一次、打印窗口可见性和输入框数量，然后关掉。

## 超时

每个 test 和每个等待都显式传 timeout：

```js
test('一句话说清现象', { timeout: 60_000 }, async (t) => {
  const app = await launchApp({ label: 'my-scenario', seed })
  t.after(() => app.close())            // 成败都关
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.waitForFunction(fn, arg, { timeout: 15000 })
  await page.locator('.msg-reply .prose').last().innerText({ timeout: 5000 })
})
```

`waitForTimeout` 只用于「被测的就是时间」（动画、去抖、慢流）的情况。状态提示几秒后消失，要读就立刻读，或者先用 `MutationObserver` 记下来。

## 怎么写

- 用 DOM 里稳定的钩子：`data-session-id`、`aria-label`、结构类名（`.msg-reply .prose`、`.send-stop`、`.caret`）。别用文字内容定位对话——发送后标题会被模型改写。
- 等状态，别等时间：`waitForIdle` 等流结束，`switchTo` 等中栏真的换了，`gone` 等退场节点消失，`settled` 等列宽停住，`frames` 给下一帧的收尾留时间。
- 真实输入：选择用 `page.mouse`，快捷键用 `page.keyboard`。直接改 DOM 或调 store 会跳过这次要验证的那条管线。
- 看 wire 断言模型收到了什么：`app.fake.turns().at(-1).body.messages`，脚本用 `fake.plan()` / `fake.default()`，请求都留在 `fake.requests`。
- 失败要能自己解释：断言消息写清「应该是什么」，catch 里 `await app.screenshot('label-fail')`（落在 `/tmp/aside-e2e/shots/`），并打印 `app.consoleLines`。
- 只碰 `/tmp/aside-e2e` 下的播种数据；不读写 `~/Library/Application Support/study-chat`，不跑 `tests/seed.mjs`。模型请求全部走 harness 的本地假服务器；不发真实请求。
- 临时脚本放 `/tmp`；不改别人的场景来让自己的测试变绿。

## 跑完确认没有残留

```sh
# 空输出 = 干净。本沙箱禁止 ps，pgrep 可用。
pgrep -fal "[/]tmp/aside-e2e"
```

- harness 在下次启动时会自己清理「命令行带 /tmp/aside-e2e 的 Electron」，但这次跑完仍要确认。
- 需要手动杀时只按 PID 或按自己脚本的独特路径（例如 `pkill -f "$PWD/out-e2e-<名字>"` 里的 Electron），不按 `Electron`、`node` 这种名字成批杀：VS Code 自己也是 Electron，会被一起关掉。

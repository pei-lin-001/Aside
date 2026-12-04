---
name: aside-e2e
description: 跑或改旁问的端到端场景（e2e/*.e2e.mjs）：构建自己的 out-e2e-<名字>、只跑一个文件、给整条命令和每个等待设超时、使用对话框替身、读取真实写出的文件、失败截屏、确认并清理残留 Electron。任务要求验证「点下去之后真实发生了什么」时读它。
---

# aside-e2e

真实的 Electron 主进程、真实渲染器、真实 IPC。断言优先落在磁盘上（document.json、导出的 .docx/.pdf/.tex/.md），不是「界面看起来对」。

## 构建

```sh
cd "$(git rev-parse --show-toplevel)"

# 构建到自己的目录。ASIDE_E2E_OUT 只告诉 harness 启动哪份构建，
# 不控制构建目录；pnpm -s e2e:build 永远写共享的 out-e2e。
pnpm -s exec electron-vite build --outDir out-e2e-<名字>
```

- 第一次跑之前必须构建；改了 `src/**` 之后必须重建。harness 只检查目标目录存在，不检查新旧——旧构建会安静地跑旧代码（本机踩过：旧 bundle 里 PDF 导出还是占位桩，报「PDF 导出尚未初始化」）。
- 每个 worker 用自己的 `out-e2e-<名字>`；不要覆盖别人的目录，也不要删。

## 跑

```sh
# 一个文件，整条命令 600 秒封顶（macOS 没有 timeout，用 perl alarm）
ASIDE_E2E_OUT=out-e2e-<名字> perl -e 'alarm 600; exec @ARGV' \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test e2e/writing-io.e2e.mjs

# 只跑一个 scenario
ASIDE_E2E_OUT=out-e2e-<名字> perl -e 'alarm 300; exec @ARGV' \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test \
  --test-name-pattern "导出四种格式" e2e/writing-io.e2e.mjs
```

- 平时只跑相关文件；`pnpm -s e2e` 会重建共享 `out-e2e` 再跑全部场景，只在需要时跑。
- 不要用 `pnpm -s test <file>` 跑单个测试文件：脚本里已有 `tests/**/*.test.mjs`，参数是追加，会把全量 1700 多个测试一起跑。用上面的 `node --test <file>`。

## 超时

每个 test 和每个等待都显式传 timeout：

```js
test('一句话说清现象', { timeout: 60_000 }, async (t) => {
  const app = await launchApp({ label: 'my-scenario', seed })
  t.after(() => app.close())            // 成败都关
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.waitForSelector('.we-page', { timeout: 5000 })
  await page.waitForFunction(fn, arg, { timeout: 15000 })
  await page.locator('.manuscript-export').click({ timeout: 5000 })
  await page.locator('.notice').innerText({ timeout: 5000 })
})
```

`waitForTimeout` 只用于「被测的就是时间」（动画、去抖）的情况。状态通知 2.5 秒消失、错误通知 6 秒，读它要立刻；更早的可以先用 `MutationObserver` 记下来。

## 对话框替身

原生保存/打开框在 e2e 里被替身接管，答案是一个队列，FIFO，一次对话框消费一个：

```js
// 保存框
await page.evaluate((file) => window.api.e2e.dialog({ filePath: file }), target)
// 打开框
await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), bib)
```

先用 `evaluate` 排队，再点触发按钮。队列空了会抛 `e2e：没有排队中的对话框答案（先调用 window.api.e2e.dialog）`——那是场景自己的 bug，不是产品问题。

## 读结果

- 测试进程直接读磁盘（二进制也能读）：`readFile(join(app.userData, 'exports', '开题报告.docx'))`。`app.userData`、`app.seed` 都在 `/tmp/aside-e2e/` 下，测试进程有权限。
- 页面内：`window.api.e2e.dir(dir)` 列一层，目录不存在返回 `[]`；`window.api.e2e.readFile` 只按 UTF-8 读文本；`window.api.e2e.trash()` 列出替身废纸篓。
- 失败时留证据：`await app.screenshot('label-fail')` → `/tmp/aside-e2e/shots/label-fail.png`；catch 里打印 `app.consoleLines`。

## 跑完确认没有残留

```sh
# 空输出 = 干净。本沙箱禁止 ps，pgrep 可用。
pgrep -fal "[/]tmp/aside-e2e"
```

- harness 在下次启动时会自己清理「命令行带 /tmp/aside-e2e 的 Electron」，但这次跑完仍要确认。
- 需要手动杀时只按 PID 或按自己脚本的独特路径（例如 `pkill -f "$PWD/out-e2e-<名字>"` 里的 Electron），**绝不** `pkill Electron` / `pkill node`：VS Code 自己也是 Electron，会被一起关掉。

## 卫生

- 只碰 `/tmp/aside-e2e` 下的播种数据；绝不读写 `~/Library/Application Support/study-chat`，不跑 `tests/seed.mjs`。
- 模型请求全部走 harness 的本地假服务器；不向真实供应商发请求。
- 临时脚本放 `/tmp`；不改别人的场景来让自己的测试变绿。

## 探查用 dbg，不自建 harness

- 沙箱里会话随命令结束被回收：用 `pnpm dbg run -`（stdin 给步骤数组，一个进程里 start→步骤→stop，失败即停），不要分几条命令 start / goto / stop。
- 读文档用 `dbg doc --compact`，量几何用 `dbg geom <地标[i]|css>`；`eval` 只在这两者不够时用（`--file` 读脚本、`--await` 等 Promise）。
- 打中文 `act type:<文字>`，右键 `act rclick:<地标>`；视口外的地标会先滚进来。用法全表在 `docs/testing.md` §1.7。
- 不顺手就 `pnpm dbg note "<事实>" --kind clumsy|wrong|missing --cmd <子命令>`，不要只写在报告里。

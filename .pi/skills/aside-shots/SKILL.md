---
name: aside-shots
description: 给旁问 main 拍隐藏窗口截图并自查：真实应用里的浮层、左栏、笔记、设置页与分支栏的入场、静止、退场帧。任务要「看看现在长什么样」、改完界面需要目检、或要交截图证据时读它。
---

# aside-shots

窗口永远隐藏，进程自己退出，产物只落在 `/tmp/aside-e2e/shots/`。不跑 `pnpm dev`，不启动会出现在读者屏幕上的应用。

## 拍

```sh
cd "$(git rev-parse --show-toplevel)"

# 先按 aside-e2e 的步骤构建自己的 out-e2e-<名字>
ASIDE_E2E_OUT=out-e2e-<名字> perl -e 'alarm 300; exec @ARGV' \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON e2e/motionShots.mjs
```

三个脚本都是同一个套路：通过 `launchApp()` 起隐藏窗口（`ASIDE_E2E=1` 时 `show: false`、`skipTaskbar`、不可聚焦，`backgroundThrottling: false`），驱动界面，截完在 `finally` 里关掉应用。

| 脚本 | 拍什么 | 产物 |
|---|---|---|
| `e2e/motionShots.mjs` | 模型浮层、分支栏、提示条，入场中途与稳定帧，各拍一遍常态与减少动效 | `/tmp/aside-e2e/shots/foundation/` |
| `e2e/motionAreaShots.mjs` | 左栏、笔记、设置页、文件页的入场、稳定与退场 | `/tmp/aside-e2e/shots/areas/` |
| `e2e/motionOverlayShots.mjs` | 主要浮层的入场中途、稳定，有退场的再拍退场中途 | `/tmp/aside-e2e/shots/overlays/` |

- 中途帧不是靠 sleep 撞运气：`motionAreaShots.mjs` 的 `freezeAt()` 在交互前挂上监听，把新出现的动画暂停在指定进度；没有时长的弹簧交给稳定等待。要拍新的中途帧，用同一套办法。
- 脚本不是测试：退出码 0 只说明跑完了，图要一一看过。

要拍脚本里没有的界面，写一个一次性的 `e2e/` 脚本（或放 `/tmp`，用绝对路径 import harness），用同一份构建和同样的收尾：

```js
import { launchApp } from './harness.mjs'

const app = await launchApp({ label: 'my-shots' })
try {
  await app.page.waitForSelector('.rail-mark', { timeout: 20000 })
  await app.screenshot('my-surface')       // /tmp/aside-e2e/shots/my-surface.png
} finally {
  await app.close()
}
```

`launchApp()` 给子进程设 `ASIDE_E2E=1`，主进程据此建隐藏窗口；不要改成显示窗口，也不要在脚本里起 `pnpm dev`。

## 收尾

```sh
pgrep -fal "[/]tmp/aside-e2e"
```

应为空。需要手动杀时只按 PID 或自己脚本的独特路径；不按 `Electron`、`node` 这种名字成批杀——VS Code 也是 Electron。

## 看图自查

每一张都要过一遍；脚本按当前主题拍，要看另一套就在 seed 的 settings 里设 `preferences.theme` 再跑一次。

1. 浮层不能压字：气泡、菜单、下拉贴在锚点上方或下方，不盖住正在读的那一行；不出边、不被裁掉半行；Esc 后原位置不留空。
2. 深色模式：层次靠表面明度和柔和阴影分开，不靠描边；没有白底闪烁或浅色残留；正文、次要文字、占位符对比够读；朱红只出现在「旁问」这一件事上。
3. 文字截断：标题、字数、菜单项、按钮在最长内容下不半截、不压字距；省略号只出现在该省略的地方；中英文混排基线不跳；工具栏不折行、不溢出。
4. 文案：画面上只有标签、数据、状态、错误。没有解释功能、原理、数据从哪来的句子；发现就删，改标签或结构。
5. 层次与对齐：同一行的标题、状态、操作按钮垂直居中；同一列的左沿相等；滚动条不盖住正文。
6. 空态与溢出：空列表、空搜索、超长内容都看；面板开合前后页宽稳定。
7. 窗口外框：截图里没有红绿灯。拍顶栏、左栏收起这些靠左上角的画面时，先在页面里按 `src/shared/windowChrome.ts` 的位置画出红绿灯再拍，看控件有没有压上去、间距是否和右边的按钮一致。

看过之后在报告里写清看了哪几张、发现了什么（或「无问题」），不要只写「截图已生成」。

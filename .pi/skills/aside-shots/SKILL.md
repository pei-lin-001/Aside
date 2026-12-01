---
name: aside-shots
description: 给旁问拍截图并自查：写作编辑器的开发页（浅色/深色成对），以及真实应用里的文稿列表、文稿视图、导出菜单、文献浮层。任务要「看看现在长什么样」、改完界面需要目检、或要交截图证据时读它。
---

# aside-shots

窗口永远隐藏，进程必须自己退出，产物只落在 `out-dev-*/` 和 `/tmp/aside-e2e/shots/`。绝不 `pnpm dev`、绝不启动用户屏幕上的应用。

## 一、编辑器开发页

```sh
cd "$(git rev-parse --show-toplevel)"

# 1. 起开发页（5210 被占用会换端口，但脚本写死 5210，先确认端口空着）
lsof -nP -iTCP:5210 -sTCP:LISTEN          # 应无输出
node_modules/.bin/vite --config src/renderer/src/writing/editor/dev/vite.config.mts \
  > /tmp/vite-editor.log 2>&1 &
VITE_PID=$!
sleep 3
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5210/   # 200

# 2. 截图（脚本自己起隐藏 Electron，走 CDP 9340，截完杀掉子进程退出）
perl -e 'alarm 300; exec @ARGV' \
  node --experimental-strip-types src/renderer/src/writing/editor/dev/shots.mjs

# 3. 关开发页
kill $VITE_PID
```

- 产物：`out-dev-editor/shots/<名字>.png`。`shots.mjs` 顶部的 `shots` 数组就是清单，成对出现：`bubble` / `bubble-dark` 等。
- 脚本结束会打印 `no page errors` 或列出页面错误；有错误先修再看图。
- 窗口来自 `dev/.harness/main.cjs`：`show: false`、`HARNESS_TTL_MS` 到点自退、未捕获异常直接 `app.exit`。不要改成显示窗口。
- 另一个成本脚本 `dev/perf.mjs` 用同样的隐藏窗口方式，产物是 `out-dev-editor/editor-perf.json`。

## 二、真实应用截图

```sh
# 先按 aside-e2e 的构建步骤构建自己的 out-e2e-<名字>
ASIDE_E2E_OUT=out-e2e-<名字> perl -e 'alarm 300; exec @ARGV' \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON e2e/writingShots.mjs
```

- 产物：`/tmp/aside-e2e/shots/writing/` 下 `<surface>-light.png` 和 `<surface>-dark.png`。一次跑同时出两套主题（浅色/深色各启动一次应用，靠 `settings.preferences.theme`）。
- 现有场景：`manuscripts`（列表）、`manuscript`（文稿视图）、`export-menu`（导出菜单）、`reference-picker`（文献浮层）。
- 其他截图脚本同一套路：`e2e/railShots.mjs`（左栏）、`e2e/motionShots.mjs` / `motionOverlayShots.mjs` / `motionAreaShots.mjs`（动画中途帧）、`scripts/icon-sheet.mjs`（图标样张）。
- 截图脚本不是测试：退出码 0 只说明跑完了，图必须一一看过。

## 三、截完必须收尾

```sh
pgrep -fal "[/]tmp/aside-e2e"        # e2e 截图遗留
pgrep -fal "[.]harness/main.cjs"     # 开发页遗留
```

两者都应为空。需要手动杀时只按 PID 或独特路径；**绝不** `pkill Electron`（VS Code 也是 Electron）。

## 四、看图自查清单

每一张、浅色和深色都要过一遍：

1. **浮层不能压字**：气泡、公式面板、建议卡、菜单、下拉都要贴在锚点上方或下方，不盖住正在读的那一行；不出纸边、不被裁掉半行；箭头指向正确；Esc 后的位置不留空。
2. **深色模式**：层次靠表面明度和柔和阴影分开，不靠描边；没有白底闪烁或浅色残留；正文、次要文字、占位符对比够读；朱红只出现在「旁问」这一件事上，没有变成装饰色。
3. **文字截断**：标题、字数、菜单项、按钮在最长内容下不半截、不压字距；省略号只出现在该省略的地方；中文与西文混排的基线不跳；工具栏不折行、不溢出。
4. **文案**：画面上只有标签、数据、状态、错误。没有解释功能、原理、图表怎么读、数据从哪来的句子。发现就删，改标签或结构，不要加说明。
5. **层次与对齐**：纸面与背景的阴影柔和；同一行的标题、保存状态、导出按钮垂直居中；图题、表题与图表对齐；页边距没有被浮层挤动。
6. **空态与溢出**：空列表、空搜索、超长文档三种状态都看；滚动条不盖住正文；长文档翻页时页宽稳定。

看过之后在报告里写清看了哪几张、发现了什么（或「无问题」），不要只写「截图已生成」。

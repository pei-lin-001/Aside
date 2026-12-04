# 调试接口评估（2026-12-04，第一批提效）

## 数据来源与口径

- 记录：`.test-runs/dbg-calls.jsonl`（每次 `pnpm dbg` 一行，`dbg note` 一句话）。
- 时间窗口：本轮结束前，`ts < 2026-12-04T08:10Z`。**574 次命令调用 + 33 条备注 = 607 条记录**（`pnpm dbg usage --since 12h` 的「607 次调用」按记录条数算，含备注）。
- p50 / p95 按命令的 `ms`（最近排名法，`scripts/debug/usage.mjs` 的 `quantile`）；失败按 `ok:false`。
- eval 里的关键词按**含该词的 eval 调用数**数，不是出现次数。
- 表里的数字可以用 `pnpm -s dbg usage --since 12h --md` 复算（窗口会随时间移动，口径以本节为准）。

## 一、按命令

| 命令 | 次数 | 失败 | 超预算 | p50 ms | p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| `eval` | 157 | 0 | 0 | 32 | 48 |
| `act` | 93 | 15 | 0 | 170 | 1009 |
| `start` | 86 | 1 | 0 | 1035 | 2756 |
| `goto` | 83 | 11 | 0 | 407 | 445 |
| `stop` | 70 | 2 | 0 | 80 | 87 |
| `note` | 33 | 0 | 0 | 3 | 4 |
| `shot` | 17 | 0 | 0 | 112 | 141 |
| `ls` | 12 | 0 | 0 | 29 | 36 |
| `size` | 11 | 0 | 0 | 63 | 144 |
| `help` | 6 | 3 | 0 | 1 | 2 |
| `usage` | 3 | 0 | 0 | 13 | 15 |
| `audit` | 2 | 0 | 0 | 43 | 50 |
| `snapshot` | 1 | 0 | 0 | 35 | 35 |

读法：

- `eval` 占 27%（157 / 574），是所有「现有命令回答不了」的兜底口。它自己的 p50 只有 32ms：贵的不是执行，是**写那段 JS 和穿两层引号**。
- `start` 86 次、`stop` 70 次。会话本该常驻，实际每个 worker 都在一条 bash 里串 `start … stop`：沙箱在命令结束时收掉会话。这 156 次里 1035ms × 86 ≈ 89 秒纯启动开销，还没算每次的构建检查。
- `act` 的 p95 是 1009ms：失败的那几次（`planAct` 抛错前的等待）把尾部拉长了。
- 0 次超预算：预算是「一个矩阵格 ≤ 1 秒」，没有一次被记成超预算，说明超预算是按单条命令判的，而真正的浪费在「一次任务要发十几条」。

## 二、按 worker

| 谁 | 调用 | 失败 | 备注 |
| --- | ---: | ---: | ---: |
| table | 214 | 7 | 5 |
| layout | 170 | 8 | 15 |
| main | 105 | 9 | 5 |
| paging | 54 | 5 | 4 |
| image | 27 | 3 | 2 |
| lead | 4 | 0 | 2 |

五个 worker 的调用量都在几十到两百之间，没有人只用一两次：这不是某个人写法的问题，是接口缺东西。

## 三、失败归类（32 次）

| 归类 | 次数 | 命令 | 例子 |
| --- | ---: | --- | --- |
| 会话不在（沙箱回收 / 另一条命令里 start 过） | 9 | goto 7、stop 2 | `没有正在运行的调试会话，先运行 pnpm dbg start` |
| 按键名不认识 | 9 | act 9 | `keyboard.press: Unknown key: "Shift-ArrowDown"`、`"Meta-a"`、`"脚注内容"`、`"甲"` |
| 目标不在视口内 | 6 | act 6 | `planAct：hover we-table 没有可见的部分` |
| `help` 不是命令 | 3 | help 3 | `不认识的命令 help`（想看的其实是 usage） |
| socket 已被回收（会话刚死） | 2 | goto 2 | `connect ENOENT /tmp/aside-dbg/<id>.sock` |
| 构建失败 | 1 | start 1 | 别人进行中的 `pagination/index.ts` 语法错 |
| 参数写错 | 1 | goto 1 | `不认识的地方 reference-picker` |
| 浮层入口控件找不到（改版后） | 1 | goto 1 | `.we-bar-button[aria-label="引用文献"]` 不在页面上 |

## 四、备注归类（33 条）

| 归类 | 条数 | kind | 主要诉求 |
| --- | ---: | --- | --- |
| 会话生命周期 | 3 | clumsy 1 / wrong 1 / missing 0 | start 的会话随命令结束被回收，一条命令里串 start…stop |
| `ls` 看不到会话 id | 1 | wrong | 有会话时返回空数组 |
| eval 的引号与异步 | 3 | clumsy 3 | 两层引号；不 await Promise；不 settle |
| 读不到编辑器文档 | 2 | missing 2 | `getManuscript()` 只能自己拼 |
| 读不到分页内部计数 | 1 | missing 1 | 只在 ASIDE_E2E 构建里有 `window.__asidePagination` |
| 视口外地标 | 2 | clumsy 2 | 没有「先把地标滚进视口」 |
| 按键打不出中文 | 1 | missing 1 | `act key:` 只认按键名 |
| 没有右键 | 9 | missing 9（layout 同一句话 ×9） | `act` 没有 rclick |
| 右键菜单/菜单行的两步路径 | 2 | missing 2 | 「插入 → 分页符」、`--state overlay:referencePicker` 只认一个控件 |
| 菜单行没有 aria-label | +1 | missing 1 | 导出菜单的行只能 `eval` 里 `.click()` |
| 导出没有一条命令 | 1 | clumsy 1 | 保存框 + 菜单 + Word 行三步 |
| `select:` 静默成功 | 2 | clumsy 1 / wrong 1 | 返回 `ok:true`，实际 `getSelection()` 长度 0 |
| `size` 立即返回、布局还是旧的 | 1 | clumsy 1 | 拖列宽按旧尺寸算 |
| `goto` 之后还在过渡态 | 1 | clumsy 1 | 工具条 536 → 656，紧接着量到的是过渡态 |
| 分页外观看不出来 | 1 | clumsy 1 | 矩阵只有 `we-page` 的 x/w，没有页数、页高、缝、页码 |
| 相对地标的坐标点击（表格边缘 + 按钮） | 1 | missing 1 | 「靠近才出现」的控件没有坐标入口 |

## 五、eval 的 157 次在问什么

| 内容 | 调用数 |
| --- | ---: |
| `getBoundingClientRect` | 85 |
| `__asideWritingEditor.getManuscript()` | 43 |
| `scrollTop` | 26 |
| `getSelection` | 17 |
| `scrollIntoView` | 9 |
| `--file` 读脚本 | 0（当时没有这个入口） |
| 出现 `await ` | 0（不 await，也就不写） |

`act` 的 93 次里：`click` 32、`key` 32、`drag` 21、`hover` 6、`select` 2。

## 六、本次 P0 解决了哪几条

| 数据/备注 | 改动 | 证据 |
| --- | --- | --- |
| 86 start / 70 stop、会话随命令回收（wrong ×1、clumsy ×1） | `pnpm dbg run <脚本.json|->`：一次进程内 start → 步骤 → stop，失败也 stop；每步照常写一行 `dbg-calls.jsonl`；步骤就是现有子命令的参数数组，另有 `{"eval"}` / `{"evalFile"}` | `tests/dbgRun.test.mjs`；真实跑一次见下 |
| eval 两层引号（clumsy ×1）、eval 不 await（clumsy ×2） | `eval --file <路径>`、`eval --await`；脚本模式里的 eval 默认 await | 同上；`--await` 只在新参数下生效，默认行为不变 |
| 43 次 `getManuscript()` 自己拼、2 条 missing | `dbg doc [--compact]`：`--compact` 每块一行（type / 非默认 attrs / 文字前 40 字）加选区 from/to | `tests/dbgRun.test.mjs` 的 `compactManuscript` 用例；真实输出见下 |
| 85 次 `getBoundingClientRect`、26 次 `scrollTop` | `dbg geom <landmark[idx]|css>`：rect、是否在视口内、所在滚动容器的 scrollTop/clientHeight、编辑器根的 `data-zoom` | 真实输出见下 |
| 按键名不认识 9 次、打不出中文 1 条 | `act key:` 同时接受 `Shift-ArrowDown` 与 `Shift+ArrowDown`；新增 `act type:<文字>`（`insertText`） | `tests/dbgRun.test.mjs` 的 `normalizeKeys` / `parseAct` 用例 |
| 没有右键 9 条 | `act rclick:<地标>[i]`，与 click 同一套命中检查 | `tests/dbgRun.test.mjs`；`Act` 的成员由负责人加入 |
| 目标不在视口内 6 次、2 条 clumsy | click / hover / drag / rclick 前若目标不可见，先 `scrollIntoView({block:'center'})`，再取点；滚动期间把 scroller 的 `scroll-behavior` 临时改成 `auto`（否则 `.we-scroll` 的 smooth 是动画，取到的是旧位置） | `src/renderer/src/debug/act.ts`；报错现在只在滚动后仍不可见时出现 |
| `select:` 静默成功（wrong ×1、clumsy ×1） | 双击后检查页面选区或编辑器选区非空，否则这一步失败 | `scripts/debug/commands.mjs` |
| `ls` 有会话时返回空数组（wrong ×1） | 见下节「ls 的机制」 | 真跑一次 `ls`，见下 |

### 验收用的真实运行

```
echo '[["goto","manuscript:HSISR-方法"],["act","click:sheet-text"],["act","type:中文测试"],["doc","--compact"],["geom","we-page[0]"]]' | pnpm dbg run -
```

（比验收原文多一步 `click:sheet-text`：光标不在正文里时 `insertText` 什么都不会打进去，先点正文。）

结果（`ok:true`，`session` 起停一次，`stoppedAt:null`，进程不残留）：

- `act type:中文测试` → `typed: "中文测试"`；
- 紧随其后的 `doc --compact` 里出现了 `"text": "中文测试耦合非负矩阵分解"`（打进了标题那一块，因为点击落在标题上）；
- `geom we-page[0]` → `rect {left:302, top:-1369, right:1095.7, bottom:-246.5, width:793.7, height:1122.5}`、`inViewport:false`、`scroller {scrollTop:1517, clientHeight:702, scrollHeight:4761}`、`zoom:1`。

rect 的宽度归那一时刻的构建所有：分页正在被另一个 worker 改（工作树里 `pagination/index.ts` 有未提交改动），同一份文稿两次会话量到的页宽不同（536 / 793.7）。这一行证明的是命令能给出 rect，不是版面的基线。

顺带一条同一次会话里量到的：`we-image[0]` 原本在视口外（`top:2571.3, inViewport:false`），`act click:we-image[0]` 成功后在视口内（`top:324.8`）——这就是「先滚进视口再取点」修掉的那 6 次失败。`act rclick:we-table[0]` 之后 `we-context-menu` 在页面上；`act select:sheet-text` 回报 `selection {length:5, text:"39.87", source:"dom"}`；`key:Shift-ArrowDown` 与 `key:Shift+ArrowDown` 都成功。

### `ls` 的机制

不是「有会话时返回空数组」的实现问题，是**两个 worker 的命令撞在一起**：`ls` 只要一次 500ms 内 socket 不应答，就把那个会话的 `<id>.json` 和 `<id>.sock` 删掉；而 server 的启动顺序是 **先写 meta、后 listen**，另一条命令的 `ls` 正好落在这个窗口里，就会删掉一个马上要应答的会话。meta 又是 `writeFileSync` 直接截断写，读者还能读到半个文件，旧代码读到就删。

改法（`scripts/debug/session.mjs`）：

- meta 写临时文件再 `rename`，读的人看不到半个文件；
- 读到解析不了的文件**跳过**，不再删除（读不了不等于死了）；
- socket 不应答时先看 pid：**进程还在就列出来并标 `reachable:false`**，只有进程也不在了才清文件、收残骸；
- `ls` 因此永远给出 id；`dbg stop --id <id>` 能结束一个 `reachable:false` 的会话；
- 会话在但连不上时，命令报的是「会话 X 的进程 N 还在，但它的 socket 连不上；用 pnpm dbg stop --id X 结束它」，不再说「没有正在运行的调试会话」。

## 七、留给 P1

不在这次 P0 里，按数据里的次数从多到少：

1. **等待「安静」的统一接口**：各子系统登记自己的 pending 工作，`act` / `goto` / `size` 之后等两帧稳定且没有 pending。对应备注：「`size` 之后布局还是旧的」「`goto` 之后工具条还在变宽」（2 条 clumsy）、以及 eval 里 17 次 `getSelection`、9 次 `scrollIntoView` 这类手工等待。
2. **子系统 probe 注册**：分页的耗时、事务次数、断点 offset 在 ASIDE_DEBUG 构建里也可读（现在只有 ASIDE_E2E 的 `window.__asidePagination`）。
3. **`act menu:插入>分页符` 菜单路径**：备注里「两步操作表达不出来」「浮层入口只认一个控件」共 3 条 missing / 1 条 clumsy。
4. **剪贴板写入 `clip:`**：1 条 missing（`act` 没有写剪贴板的命令），与 eval 的 `--await` 一起才成立。
5. **相对地标的坐标点击**：表格边缘「靠近才出现」的 + 按钮（1 条 missing）、以及 6 次「没有可见的部分」里靠滚动仍到不了的那类。
6. **`goto` opener 选择器的静态契约测试**：改版后 `--state overlay:referencePicker` 静默失效（1 次失败 + 1 条 missing）。
7. **每个 worker 自动独立 out 目录**：现在靠每个人记得设 `ASIDE_E2E_OUT`；本轮出现过一次「在别人的构建上重建」的失败（build 报错混进 start 的失败里）。
8. **`dbg tour --only <cellId>`（或 `--place` / `--state` 过滤）**：导览里 14 格「双击后没有选中文字」只在整跑的先后顺序里出现，单会话复现全绿；没有按格过滤，一格红只能整跑 100 秒去撞（12-04 main 25 分钟未定位，尝试的换点修法让聊天列 6 格变红，已回退）。先做过滤，再查这 14 格。

## 八、未做/未验证

- P0 没有改 `src/renderer/src/debug/goto.ts`（别组未提交的改动在里面）。
- `dbg doc` 的 `selection` 在光标折叠时是 `null`：`WritingEditor.selection()` 只在非空选区时回答，句柄没有暴露折叠光标的位置。
- `select:` 的新检查只加在 `dbg act select:`（`scripts/debug/commands.mjs`）；`goto --state select:…` 与 e2e 直接调 `planAct` 的路径不变。
- 新命令没有接 e2e 场景：它们的用例是单测（`tests/dbgRun.test.mjs`）加本节这次真实运行。
